/**
 * opt_sync.js - 교차로 운영상태 로드/저장 및 KHCM 양방향 동기화 모듈
 */

function loadOptStateFromJunction(j) {
    const defaults = getDefaultOptState();
    if (!j) {
        opt_state = defaults;
        opt_junctionState = { flash: [], emgFireSt: false, emgFireTr: false, etcOper: false, etcSpare1: false, controller: '' };
        renderOptimizer();
        renderOptimizerStats();
        return;
    }
    if (j && j.optimizerState && Object.keys(j.optimizerState).length > 0) {
        const saved = JSON.parse(JSON.stringify(j.optimizerState));
        OPT_DIRS.forEach(d => {
            if (saved[d.id]) {
                const s = saved[d.id];
                // 1단계 머지
                opt_state[d.id] = { ...defaults[d.id], ...s };
                // 2단계 딥 머지 (객체 타입 필드)
                opt_state[d.id].A = { ...defaults[d.id].A, ...(s.A || {}) };
                opt_state[d.id].B = { ...defaults[d.id].B, ...(s.B || {}) };
                opt_state[d.id].op = { ...defaults[d.id].op, ...(s.op || {}) };
                if (s.laneMatrix && Array.isArray(s.laneMatrix.movements)) {
                    const lm = s.laneMatrix;
                    opt_state[d.id].laneMatrix = {
                        lanes: Math.max(1, Math.min(7, parseInt(lm.lanes, 10) || 1)),
                        movements: Array.from({ length: 7 }, (_, i) => ({ u: !!(lm.movements[i]?.u), l: !!(lm.movements[i]?.l), t: !!(lm.movements[i]?.t), r: !!(lm.movements[i]?.r) })),
                        channelization: { ...defaults[d.id].laneMatrix.channelization, ...(lm.channelization || {}) }
                    };
                } else {
                    opt_state[d.id].laneMatrix = buildLaneMatrixFromOptDir(opt_state[d.id]);
                }

                // 감응 설정 딥 머지
                if (s.op && s.op.act) {
                    opt_state[d.id].op.act = {
                        left: { ...defaults[d.id].op.act.left, ...(s.op.act.left || {}) },
                        grid: { ...defaults[d.id].op.act.grid, ...(s.op.act.grid || {}) },
                        ped: { ...defaults[d.id].op.act.ped, ...(s.op.act.ped || {}) }
                    };
                }
                if (s.op && (s.op.pedPushBtn || (s.op.act && s.op.act.ped && s.op.act.ped.sType > 0 && s.op.act.ped.sType !== 'none'))) {
                    opt_state[d.id].op.pedPushBtn = true;
                }
            }
        });

        // 요약 정보 로드
        opt_junctionState = {
            flash: [], emgFireSt: false, emgFireTr: false, etcOper: false, etcSpare1: false,
            controller: j.controller || '',
            ...(j.optimizerState.summary || {})
        };
    } else {
        opt_state = defaults;
        opt_junctionState = { flash: [], emgFireSt: false, emgFireTr: false, etcOper: false, etcSpare1: false, controller: '' };
    }

    // 제어기 정보는 교차로 기본 정보와 동기화
    opt_junctionState.controller = j ? (j.controller || '') : '';

    document.querySelectorAll('input[data-j="flash"]').forEach(c => {
        c.checked = (opt_junctionState.flash || []).includes(c.value);
    });
    ['emgFireSt', 'emgFireTr', 'etcOper', 'etcSpare1'].forEach(k => {
        const c = document.querySelector(`input[data-j="${k}"]`);
        if (c) c.checked = !!opt_junctionState[k];
    });

    renderOptimizer();
    renderOptimizerStats();
    if (typeof renderTemplatePanel === 'function') renderTemplatePanel();
    if (typeof updateTemplatePanelUI === 'function') updateTemplatePanelUI();

    const firstActive = OPT_DIRS.find(d => opt_state[d.id].active);
    if (firstActive) selectOptDir(firstActive.id);
    else selectOptDir('N');
}

/**
 * Optimizer State를 Active Junction 데이터에 저장
 */
function saveOptToActiveJunction() {
    const jid = typeof STATE !== 'undefined' ? STATE.activeJid : null;
    if (!jid || !STATE.junctions[jid]) return;

    // Junction Summary UI -> opt_junctionState
    const j = STATE.junctions[jid];
    opt_junctionState.controller = j.controller || '';

    const flashInputs = document.querySelectorAll('input[data-j="flash"]');
    if (flashInputs.length > 0) {
        opt_junctionState.flash = Array.from(document.querySelectorAll('input[data-j="flash"]:checked')).map(c => c.value);
    }
    ['emgFireSt', 'emgFireTr', 'etcOper', 'etcSpare1'].forEach(k => {
        const c = document.querySelector(`input[data-j="${k}"]`);
        if (c) opt_junctionState[k] = c.checked;
    });

    const finalData = JSON.parse(JSON.stringify(opt_state));
    finalData.summary = JSON.parse(JSON.stringify(opt_junctionState));

    j.optimizerState = finalData;

    // 대시보드 요약 통계(opStats) 동기화
    if (!j.opStats) j.opStats = Array(16).fill(false);
    const activeDirs = OPT_DIRS.filter(d => opt_state[d.id].active).map(d => d.id);
    const count = activeDirs.length;

    // 0:단일, 1:3지, 2:4지, 3:5지, 4:6지+
    [0, 1, 2, 3, 4].forEach(i => j.opStats[i] = false);
    if (count <= 2) j.opStats[0] = true;
    else if (count === 3) j.opStats[1] = true;
    else if (count === 4) j.opStats[2] = true;
    else if (count === 5) j.opStats[3] = true;
    else j.opStats[4] = true;

    // 보호구역: 5:어린이, 6:노인, 7:장애인
    j.opStats[5] = activeDirs.some(id => opt_state[id].children);
    j.opStats[6] = activeDirs.some(id => opt_state[id].elderly);
    j.opStats[7] = activeDirs.some(id => opt_state[id].disabled);

    // 보행/기타: 8:대각선, 9:동시보행, 10:이단, 11:LPI, 12:전일제(항시)점멸, 13:시간제점멸
    j.opStats[8] = activeDirs.some(id => opt_state[id].diagonal);
    j.opStats[9] = activeDirs.some(id => opt_state[id].op.pedSimul);
    j.opStats[10] = activeDirs.some(id => opt_state[id].cwTwo);
    j.opStats[11] = activeDirs.some(id => opt_state[id].op.pedLpi);

    const flashList = opt_junctionState.flash || [];
    j.opStats[12] = flashList.includes('항시점멸');
    j.opStats[13] = flashList.includes('시간제점멸');
}

/**
 * 개별 교차로 일괄 설정 (단일 교차로 타겟)
 */
async function syncOptFromSignals() {
    const jid = typeof STATE !== 'undefined' ? STATE.activeJid : null;
    if (!jid || !STATE.junctions[jid]) { window.SigmaUX.toast("교차로를 먼저 선택하세요.", 'warning', 4200); return; }

    if (!(await window.SigmaUX.confirm("현재 선택된 교차로의 모든 설정이 신호 데이터 기준으로 초기화됩니다. 계속하시겠습니까?", { title: "신호 데이터 기준 초기화", okText: "초기화", danger: true }))) return;

    const j = STATE.junctions[jid];
    
    // [보정] 기존 상태를 전역 변수에서 즉시 제거하여 초기화 보장
    opt_state = getDefaultOptState();
    opt_selectedIds = []; 
    
    // 신규 상태 생성 및 반영
    const newState = _getSyncedOptState(j);
    opt_state = newState;
    
    // UI에 반영
    renderOptimizer();
    renderOptimizerStats();
    if (typeof renderTemplatePanel === 'function') renderTemplatePanel();
    if (typeof updateTemplatePanelUI === 'function') updateTemplatePanelUI();
    saveOptToActiveJunction();
    ['N', 'E', 'S', 'W'].forEach(dir => syncOptDirToKhcm(dir));
    
    // 방향 선택 리셋 (강제로 'N' 또는 첫 번째 활성 방향 선택)
    const firstActive = OPT_DIRS.find(d => opt_state[d.id].active);
    selectOptDir(firstActive ? firstActive.id : 'N');
    
    window.SigmaUX.toast(`[${j.name}] 신호 및 TOD 데이터를 분석하여 상세 운영 속성을 초기화 및 동기화했습니다.`, 'info');
}

/**
 * 전체 교차로 일괄 설정 (Bulk Operation)
 */
async function syncAllOptFromSignals() {
    const junctions = Object.values(STATE.junctions);
    if (junctions.length === 0) { window.SigmaUX.toast("교차로 데이터가 없습니다.", 'warning', 4200); return; }

    const msg = `전체 교차로(${junctions.length}개)의 운영 통계 데이터를 신호 기반으로 일괄 동기화하시겠습니까?\n\n* 기존에 작성된 상세 운영 데이터는 초기화됩니다.`;
    if (!(await window.SigmaUX.confirm(msg, { title: "전체 교차로 일괄 동기화", okText: "동기화 진행" }))) return;

    // 성능을 위해 대규모 업데이트 시 루프 최적화
    junctions.forEach(j => {
        const newState = _getSyncedOptState(j);
        
        // 데이터 직접 반영 (Active Junction UI 동기화는 별도 처리)
        j.optimizerState = newState;
        
        // 대시보드용 요약 속성(opStats) 갱신
        _updateOpStatsSummary(j, newState);
    });

    // 현재 선택된 교차로가 있다면 UI 갱신
    if (STATE.activeJid && STATE.junctions[STATE.activeJid]) {
        const activeJ = STATE.junctions[STATE.activeJid];
        opt_state = JSON.parse(JSON.stringify(activeJ.optimizerState));
        renderOptimizer();
        renderOptimizerStats();
    if (typeof updateTemplatePanelUI === 'function') updateTemplatePanelUI();
        if (opt_curId) selectOptDir(opt_curId);
    }

    // 대시보드 통계 및 맵 가시성 루틴 전체 갱신
    if (typeof renderStats === 'function') renderStats();
    if (typeof updateDashboardStats === 'function') updateDashboardStats();

    window.SigmaUX.toast(`전체 ${junctions.length}개 교차로의 운영 통계 일괄 동기화가 완료되었습니다.`, 'success');
}

/**
 * [Core Logic] 특정 교차로의 신호 정보를 분석하여 OptState 객체 생성
 */
function _getSyncedOptState(j) {
    const newState = getDefaultOptState();
    
    // 1. 신호 맵 데이터 보완
    if (!j.movA || (j.movA && j.movA.every(v => v === 0))) {
        const currentMapIdx = (typeof STATE !== 'undefined') ? STATE.currentSignalMapIdx : 0;
        const curMap = (j.signalMaps && j.signalMaps[currentMapIdx]) ? j.signalMaps[currentMapIdx] : null;
        if (curMap) {
            j.movA = curMap.movA || Array(8).fill(0);
            j.movB = curMap.movB || Array(8).fill(0);
        }
    }

    // 2. 현재 운영 계획 참조
    const dayIdx = (typeof STATE !== 'undefined') ? STATE.currentJunctionDayTypeIdx : 0;
    const planIdxInput = document.getElementById('current-plan-idx');
    const planIdx = planIdxInput ? (parseInt(planIdxInput.value) || 0) : 0;
    const p = (j.dayPlans && j.dayPlans[dayIdx]) ? j.dayPlans[dayIdx][planIdx] : null;

    // 3. 방향 매핑 (NEMA)
    const nemaMap = {
        'N': { L: 7, T: 4 }, 'E': { L: 1, T: 6 }, 'S': { L: 3, T: 8 }, 'W': { L: 5, T: 2 },
        'NE': { L: 9, T: 14 }, 'SE': { L: 11, T: 16 }, 'SW': { L: 13, T: 10 }, 'NW': { L: 15, T: 12 }
    };
    const movs = [...(j.movA || []), ...(j.movB || [])];

    Object.keys(nemaMap).forEach(dirId => {
        const target = nemaMap[dirId];
        const s = newState[dirId];
        const hasL = movs.includes(target.L);
        const hasT = movs.includes(target.T);

        if (hasL || hasT) {
            s.active = true;
            s.A.L = hasL ? 1 : 0;
            s.A.T = hasT ? 1 : 0;
            s.A.SPD = 50;
            if (hasL && [1, 3, 5, 7, 9, 11, 13, 15].includes(target.L)) s.op.leftProt = true;

            let pedTimeVal = 0, pedDlyVal = 0;
            if (p) {
                const idxA = (j.movA || []).indexOf(target.T);
                if (idxA !== -1) {
                    pedTimeVal = Math.max(pedTimeVal, (p.pedA || [])[idxA] || 0);
                    pedDlyVal = Math.max(pedDlyVal, (p.pedDelayA || [])[idxA] || 0);
                }
                const idxB = (j.movB || []).indexOf(target.T);
                if (idxB !== -1) {
                    pedTimeVal = Math.max(pedTimeVal, (p.pedB || [])[idxB] || 0);
                    pedDlyVal = Math.max(pedDlyVal, (p.pedDelayB || [])[idxB] || 0);
                }
            }
            if (pedDlyVal > 0) s.op.pedEarly = true;
            if (pedTimeVal > 0) s.A.CW = Math.max(0, pedTimeVal - 7);
        }
        s.laneMatrix = buildLaneMatrixFromOptDir(s);
    });

    newState.summary = { flash: [], emgFireSt: false, emgFireTr: false, etcOper: false, etcSpare1: false, controller: j.controller || '' };
    return newState;
}

/** 
 * [Helper] 일괄 업데이트 시 개별 교차로의 opStats(대시보드 요약 필드)를 최신화 
 */
function _updateOpStatsSummary(j, stateData) {
    if (!j.opStats) j.opStats = Array(16).fill(false);
    
    const activeDirs = OPT_DIRS.map(d => d.id).filter(id => stateData[id] && stateData[id].active);
    const count = activeDirs.length;

    [0, 1, 2, 3, 4].forEach(i => j.opStats[i] = false);
    if (count <= 2) j.opStats[0] = true;
    else if (count === 3) j.opStats[1] = true;
    else if (count === 4) j.opStats[2] = true;
    else if (count === 5) j.opStats[3] = true;
    else j.opStats[4] = true;

    j.opStats[5] = activeDirs.some(id => stateData[id].children);
    j.opStats[6] = activeDirs.some(id => stateData[id].elderly);
    j.opStats[7] = activeDirs.some(id => stateData[id].disabled);
    j.opStats[8] = activeDirs.some(id => stateData[id].diagonal);
    j.opStats[9] = activeDirs.some(id => stateData[id].op.pedSimul);
    j.opStats[10] = activeDirs.some(id => stateData[id].op.pedLagActive); // cwTwo 대신 실제 op 상태 사용
    j.opStats[11] = activeDirs.some(id => stateData[id].op.pedLpi);
}

// Global Exports

window.loadOptStateFromJunction = loadOptStateFromJunction;
window.syncOptFromSignals = syncOptFromSignals;
window.syncAllOptFromSignals = syncAllOptFromSignals;

window.applyJunctionTemplate = function(activeDirs) {
    OPT_DIRS.forEach(d => {
        if (!opt_state[d.id]) return;
        opt_state[d.id].active = activeDirs.includes(d.id);
    });
    
    // 상태 저장 및 UI 갱신
    renderOptimizer();
    renderOptimizerStats();
    if (typeof renderTemplatePanel === 'function') renderTemplatePanel();
    if (typeof updateTemplatePanelUI === 'function') updateTemplatePanelUI();
    saveOptToActiveJunction();
    if (typeof window.KHCM !== 'undefined' && typeof window.KHCM.clearApproachOverride === 'function') {
        window.KHCM.clearApproachOverride(null, { syncTabs: true });
    } else if (typeof window.KHCM !== 'undefined' && typeof window.KHCM.syncExpandedTabs === 'function') {
        window.KHCM.syncExpandedTabs();
    }

    // 첫 번째 활성화된 노드 선택
    const firstActive = OPT_DIRS.find(d => activeDirs.includes(d.id));
    if (firstActive) {
        selectOptDir(firstActive.id);
    }
};

window.applyLanePresetToDir = function(dir, presetValue) {
    if (!presetValue) return;
    if (!opt_state[dir]) return;

    // 해당 방향 강제 활성화
    opt_state[dir].active = true;

    const lanes = { L: 0, T: 0, R: 0, U: 0, C: 0, C_LT: 0, C_TR: 0, LU: 0, LT: 0, TR: 0, LR: 0, R_D: 0 };
    const parts = presetValue.split(',');
    parts.forEach(p => {
        const type = p.replace(/\d+/g, '');
        const count = parseInt(p.replace(/\D+/g, '')) || 0;
        if (lanes[type] !== undefined) {
            lanes[type] = count;
        }
    });

    // 기존 직진/좌회전/우회전 초기화
    Object.keys(opt_state[dir].A).forEach(k => opt_state[dir].A[k] = 0);
    // 프리셋 적용
    Object.keys(lanes).forEach(k => {
        if (opt_state[dir].A[k] !== undefined) opt_state[dir].A[k] = lanes[k];
    });
    opt_state[dir].laneMatrix = buildLaneMatrixFromOptDir(opt_state[dir]);

    renderOptimizer();
    renderOptimizerStats();
    if (typeof renderTemplatePanel === 'function') renderTemplatePanel();
    if (typeof updateTemplatePanelUI === 'function') updateTemplatePanelUI();
    saveOptToActiveJunction();
    syncOptDirToKhcm(dir);
    
    // 만약 현재 상세 편집 중인 방향이면 입력 필드도 갱신
    if (opt_curId === dir) {
        const s = opt_state[dir];
        document.querySelectorAll('#lane-fields-unified input[type="number"]').forEach(i => {
            if (i.dataset.col === 'A') {
                i.value = s.A[i.dataset.type] || 0;
            }
        });
    }
};

window.toggleOptActiveFromPanel = function(dir) {
    toggleOptActive(dir); // 기존 함수 재사용 (내부에서 UI 갱신 및 KHCM 동기화 수행)
};

function ensureOptLaneMatrix(dir) {
    if (!opt_state[dir]) return null;
    if (!opt_state[dir].laneMatrix || !Array.isArray(opt_state[dir].laneMatrix.movements)) {
        opt_state[dir].laneMatrix = buildLaneMatrixFromOptDir(opt_state[dir]);
    }
    if (!opt_state[dir].laneMatrix.channelization) {
        opt_state[dir].laneMatrix.channelization = createDefaultLaneMatrix().channelization;
    }
    return opt_state[dir].laneMatrix;
}

function countActiveMatrixLanes(lm) {
    if (!lm || !Array.isArray(lm.movements)) return 0;
    return lm.movements.filter(m => m && (m.u || m.l || m.t || m.r)).length;
}

function syncOptCountsFromMatrix(dir) {
    const s = opt_state[dir];
    if (!s) return;
    const lm = ensureOptLaneMatrix(dir);
    if (!lm) return;

    OPT_MATRIX_MOV_KEYS.forEach(k => { s.A[k] = 0; s.B[k] = 0; });
    s.A.C = 0; s.A.C_LT = 0; s.A.C_TR = 0;
    s.B.C = 0; s.B.C_LT = 0; s.B.C_TR = 0;

    let activeCount = 0;
    for (let i = 0; i < 7; i++) {
        const type = movFlagsToOptType(lm.movements[i]);
        if (type && s.A[type] !== undefined) {
            s.A[type] = (s.A[type] || 0) + 1;
            activeCount++;
        }
    }
    lm.lanes = activeCount;

    const ch = lm.channelization;
    const rOn = !!(ch.rightTurnAuxEnabled || ch.rightTurnAuxLanes > 0 || ch.rightTurnAuxLength > 0);
    s.A.R_D = rOn ? Math.max(0, Number(ch.rightTurnAuxLanes || (ch.rightTurnAuxEnabled ? 1 : 0))) : 0;
    s.B.R_D = 0;
    if (!s.op) s.op = {};
    s.op.rightChannel = rOn;
    s.trafficIsland = !!ch.hasIsland;
}

function syncOptDirToKhcm(dir) {
    const khcmDirId = OPT_TO_KHCM_DIR[dir];
    if (!khcmDirId || typeof window.KHCM === 'undefined' || !window.KHCM.getJunctionData) return;
    const jid = (typeof STATE !== 'undefined' && STATE.activeJid) ? STATE.activeJid : window._currentOverlayJid;
    if (!jid) return;

    const kData = window.KHCM.getJunctionData(jid);
    if (!kData || !kData[khcmDirId]) return;
    const lm = ensureOptLaneMatrix(dir);
    if (!lm) return;

    const activeMovs = lm.movements
        .filter(m => m && (m.u || m.l || m.t || m.r))
        .map(m => ({ u: !!m.u, l: !!m.l, t: !!m.t, r: !!m.r }));

    const appGeom = kData[khcmDirId].geom;
    appGeom.lanes = Math.max(1, activeMovs.length);
    appGeom.movements = Array.from({ length: 7 }, (_, i) => activeMovs[i] || { u: false, l: false, t: false, r: false });
    appGeom.channelization = { ...appGeom.channelization, ...lm.channelization };
    const optDir = opt_state[dir];
    const hasCwLen = (typeof window.KHCM !== 'undefined' && typeof window.KHCM.hasOptCrosswalkLength === 'function')
        ? window.KHCM.hasOptCrosswalkLength(optDir)
        : ((Number(optDir.A?.CW || 0) + Number(optDir.A?.CW_L || 0) + Number(optDir.A?.CW_D || 0)
          + Number(optDir.B?.CW || 0) + Number(optDir.B?.CW_L || 0) + Number(optDir.B?.CW_D || 0)) > 0);
    appGeom.crosswalk = hasCwLen;

    window.KHCM.saveJunctionData(jid);
    const roadTabEl = document.getElementById('overlay-tab-khcm-road');
    if (roadTabEl && typeof window.KHCM.renderTab === 'function') {
        window.KHCM.renderTab('khcm-road', jid);
    } else if (typeof window.KHCM.refreshReportOnly === 'function') {
        window.KHCM.refreshReportOnly(jid);
    }
    if (typeof renderOptimizerStats === 'function') renderOptimizerStats();
}

window.syncKhcmApproachToOptimizer = function(khcmDirId, appData) {
    const optDir = KHCM_TO_OPT_DIR[khcmDirId];
    if (!optDir || !opt_state[optDir] || !opt_state[optDir].active || !appData || !appData.geom) return;
    const g = appData.geom;
    const ch = g.channelization || {};

    opt_state[optDir].laneMatrix = {
        lanes: Math.max(1, Math.min(7, parseInt(g.lanes, 10) || 1)),
        movements: Array.from({ length: 7 }, (_, i) => {
            const m = (g.movements && g.movements[i]) || {};
            return { u: !!m.u, l: !!m.l, t: !!m.t, r: !!m.r };
        }),
        channelization: {
            uTurnAuxEnabled: !!(ch.uTurnAuxEnabled || ch.uTurnAuxLength > 0),
            uTurnAuxLength: Number(ch.uTurnAuxLength || 0),
            rightTurnAuxEnabled: !!(ch.rightTurnAuxEnabled || ch.rightTurnAuxLanes > 0 || ch.rightTurnAuxLength > 0),
            rightTurnAuxLanes: Number(ch.rightTurnAuxLanes || 0),
            rightTurnAuxLength: Number(ch.rightTurnAuxLength || 0),
            hasIsland: !!ch.hasIsland,
            islandPocketLength: Number(ch.islandPocketLength || 0)
        }
    };

    if (typeof g.crosswalk === 'boolean') {
        const hasCwLen = (typeof window.KHCM !== 'undefined' && typeof window.KHCM.hasOptCrosswalkLength === 'function')
            ? window.KHCM.hasOptCrosswalkLength(opt_state[optDir])
            : ((Number(opt_state[optDir].A?.CW || 0) + Number(opt_state[optDir].A?.CW_L || 0) + Number(opt_state[optDir].A?.CW_D || 0)) > 0);
        if (!g.crosswalk) {
            opt_state[optDir].A.CW = 0;
            opt_state[optDir].A.CW_L = 0;
            opt_state[optDir].A.CW_D = 0;
            opt_state[optDir].B.CW = 0;
            opt_state[optDir].B.CW_L = 0;
            opt_state[optDir].B.CW_D = 0;
        } else if (!hasCwLen) {
            opt_state[optDir].A.CW = 10;
        }
    }

    syncOptCountsFromMatrix(optDir);
    renderOptimizer();
    renderOptimizerStats();
    if (typeof updateTemplatePanelUI === 'function') updateTemplatePanelUI();
    saveOptToActiveJunction();
};

function commitOptMatrixChange(dir) {
    if (!opt_state[dir]) return;
    opt_state[dir].active = true;
    syncOptCountsFromMatrix(dir);
    renderOptimizer();
    renderOptimizerStats();
    if (typeof updateTemplatePanelUI === 'function') updateTemplatePanelUI();
    saveOptToActiveJunction();
    syncOptDirToKhcm(dir);
}

window.updateOptLaneCount = function(dir, val) {
    const lm = ensureOptLaneMatrix(dir);
    if (!lm) return;
    const prevLanes = lm.lanes || 1;
    const nextLanes = Math.max(1, Math.min(7, parseInt(val, 10) || 1));
    lm.lanes = nextLanes;
    // 새로 늘어난 차로가 비어 있으면 기본 직진 차로로 설정해 SVG에 즉시 반영
    for (let i = prevLanes; i < nextLanes; i++) {
        const m = lm.movements[i];
        if (m && !m.u && !m.l && !m.t && !m.r) {
            m.t = true;
        }
    }
    commitOptMatrixChange(dir);
};

window.updateOptMovementBatch = function(dir, changes) {
    const lm = ensureOptLaneMatrix(dir);
    if (!lm || !Array.isArray(changes)) return;
    changes.forEach(c => {
        if (lm.movements[c.laneIdx] && c.movKey) {
            lm.movements[c.laneIdx][c.movKey] = !!c.checked;
        }
    });
    if (changes.some(c => c.movKey === 't')) {
        let lastThroughIdx = -1;
        for (let i = 0; i < lm.movements.length; i++) {
            if (lm.movements[i] && lm.movements[i].t) lastThroughIdx = i;
        }
        if (lastThroughIdx !== -1) {
            for (let i = 0; i < lm.movements.length; i++) {
                if (lm.movements[i]) lm.movements[i].r = (i === lastThroughIdx);
            }
        }
    }
    commitOptMatrixChange(dir);
};

window.updateOptMovementMatrix = function(dir, laneIdx, movKey, checked) {
    window.updateOptMovementBatch(dir, [{ laneIdx, movKey, checked }]);
};

window.updateOptChannelization = function(dir, key, value) {
    const lm = ensureOptLaneMatrix(dir);
    if (!lm) return;
    const ch = lm.channelization;
    ch[key] = value;

    if (key === 'uTurnAuxEnabled' && !value) ch.uTurnAuxLength = 0;
    if (key === 'uTurnAuxLength' && value > 0) ch.uTurnAuxEnabled = true;

    if (key === 'rightTurnAuxEnabled') {
        if (!value) {
            ch.rightTurnAuxLanes = 0;
            ch.rightTurnAuxLength = 0;
        } else if ((ch.rightTurnAuxLanes || 0) === 0) {
            ch.rightTurnAuxLanes = 1;
        }
    }
    if ((key === 'rightTurnAuxLanes' || key === 'rightTurnAuxLength') && value > 0) {
        ch.rightTurnAuxEnabled = true;
        if (key === 'rightTurnAuxLength' && (ch.rightTurnAuxLanes || 0) === 0) {
            ch.rightTurnAuxLanes = 1;
        }
    }
    if (key === 'hasIsland' && !value) ch.islandPocketLength = 0;
    if (key === 'islandPocketLength' && value > 0) ch.hasIsland = true;

    commitOptMatrixChange(dir);
};

window.updateTemplatePanelUI = function() {
    OPT_DIRS.forEach(d => {
        const chk = document.getElementById(`chk-preset-${d.id}`);
        if (!chk || !opt_state[d.id]) return;

        const s = opt_state[d.id];
        const lm = ensureOptLaneMatrix(d.id);
        const ch = lm.channelization || {};
        const isActive = !!s.active;
        chk.checked = isActive;

        const laneInp = document.getElementById(`opt-lanes-${d.id}`);
        if (laneInp) {
            laneInp.value = countActiveMatrixLanes(lm);
            laneInp.disabled = !isActive;
            const td = laneInp.closest('td');
            if (td) td.style.opacity = isActive ? '1' : '0.4';
        }

        const matrixTd = document.getElementById(`opt-cell-matrix-${d.id}`);
        if (matrixTd) {
            matrixTd.style.opacity = isActive ? '1' : '0.4';
            if (typeof window.SIGMA_LANE_DRAW !== 'undefined' && typeof window.SIGMA_LANE_DRAW.syncGridVisual === 'function') {
                window.SIGMA_LANE_DRAW.syncGridVisual(`opt-${d.id}`, lm.movements, !isActive);
            }
        }

        const chanTd = document.getElementById(`opt-cell-chan-${d.id}`);
        if (chanTd) {
            chanTd.style.opacity = isActive ? '1' : '0.4';
            const uOn = !!(ch.uTurnAuxEnabled || ch.uTurnAuxLength > 0);
            const rOn = !!(ch.rightTurnAuxEnabled || ch.rightTurnAuxLanes > 0 || ch.rightTurnAuxLength > 0);
            const islOn = !!(ch.hasIsland || s.trafficIsland);

            const uChk = document.getElementById(`opt-ch-uturn-${d.id}`);
            const uLen = document.getElementById(`opt-ch-uturn-len-${d.id}`);
            const rChk = document.getElementById(`opt-ch-right-${d.id}`);
            const rLanes = document.getElementById(`opt-ch-right-lanes-${d.id}`);
            const rLen = document.getElementById(`opt-ch-right-len-${d.id}`);
            const iChk = document.getElementById(`opt-ch-island-${d.id}`);
            const iLen = document.getElementById(`opt-ch-island-len-${d.id}`);

            if (uChk) { uChk.checked = uOn; uChk.disabled = !isActive; }
            if (uLen) { uLen.value = ch.uTurnAuxLength || ''; uLen.disabled = !isActive; }
            if (rChk) { rChk.checked = rOn; rChk.disabled = !isActive; }
            if (rLanes) { rLanes.value = ch.rightTurnAuxLanes || ''; rLanes.disabled = !isActive; }
            if (rLen) { rLen.value = ch.rightTurnAuxLength || ''; rLen.disabled = !isActive; }
            if (iChk) { iChk.checked = islOn; iChk.disabled = !isActive; }
            if (iLen) { iLen.value = ch.islandPocketLength || ''; iLen.disabled = !isActive; }
        }

        const cwL = document.getElementById(`preset-cw-l-${d.id}`);
        const cwT = document.getElementById(`preset-cw-t-${d.id}`);
        const cwR = document.getElementById(`preset-cw-r-${d.id}`);
        if (cwL) { if (document.activeElement !== cwL) cwL.value = (s.A && s.A.CW_L) || 0; cwL.disabled = !isActive; cwL.closest('td').style.opacity = isActive ? '1' : '0.4'; }
        if (cwT) { if (document.activeElement !== cwT) cwT.value = (s.A && s.A.CW) || 0; cwT.disabled = !isActive; cwT.closest('td').style.opacity = isActive ? '1' : '0.4'; }
        if (cwR) { if (document.activeElement !== cwR) cwR.value = (s.A && s.A.CW_D) || 0; cwR.disabled = !isActive; cwR.closest('td').style.opacity = isActive ? '1' : '0.4'; }

        const opObj = s.op || {};
        const auxMappings = [
            { id: `opt-pushbtn-${d.id}`, checked: !!(opObj.pedPushBtn || (opObj.act?.ped?.sType > 0 && opObj.act?.ped?.sType !== 'none')) },
            { id: `opt-resid-green-${d.id}`, checked: !!opObj.residGreen },
            { id: `opt-resid-red-${d.id}`, checked: !!opObj.residRed },
            { id: `opt-floorsig-${d.id}`, checked: !!opObj.floorSig }
        ];
        const auxTd = document.getElementById(`opt-cell-aux-${d.id}`);
        if (auxTd) auxTd.style.opacity = isActive ? '1' : '0.4';
        auxMappings.forEach(item => {
            const el = document.getElementById(item.id);
            if (el) {
                el.checked = item.checked;
                el.disabled = !isActive;
            }
        });

        const spd = document.getElementById(`preset-spd-${d.id}`);
        if (spd) { spd.value = (s.A && s.A.SPD) || 50; spd.disabled = !isActive; spd.closest('td').style.opacity = isActive ? '1' : '0.4'; }

        const protect = document.getElementById(`preset-protect-${d.id}`);
        if (protect) {
            if (s.children === true) protect.value = 'children';
            else if (s.elderly === true) protect.value = 'elderly';
            else if (s.disabled === true) protect.value = 'disabled';
            else if (s.adjacent === true) protect.value = 'adjacent';
            else protect.value = 'none';
            protect.disabled = !isActive;
        }
    });
};

window.applyLanePresetComposite = function(dir) {
    commitOptMatrixChange(dir);
};

window.toggleOptAuxDevice = function(dir, key, checked) {
    if (!opt_state[dir]) return;
    if (checked) opt_state[dir].active = true;
    if (!opt_state[dir].op) opt_state[dir].op = {};
    opt_state[dir].op[key] = !!checked;
    if (key === 'pedPushBtn' && opt_state[dir].op.act && opt_state[dir].op.act.ped) {
        opt_state[dir].op.act.ped.sType = checked ? 1 : 0;
    }
    renderOptimizer();
    renderOptimizerStats();
    if (typeof updateTemplatePanelUI === 'function') updateTemplatePanelUI();
    saveOptToActiveJunction();
};

window.toggleOptPushBtn = function(dir, checked) {
    window.toggleOptAuxDevice(dir, 'pedPushBtn', checked);
};

window.applyCwLengthToDir = function(dir, type) {
    if (!opt_state[dir]) return;
    const input = document.getElementById(`preset-cw-${type.toLowerCase()}-${dir}`);
    if (!input) return;
    
    const rawTrim = String(input.value || '').trim();
    const val = rawTrim === '' ? 0 : parseInt(rawTrim, 10);
    if (!isNaN(val) && val >= 0) {
        if (type === 'L') opt_state[dir].A.CW_L = val;
        else if (type === 'T') opt_state[dir].A.CW = val;
        else if (type === 'R') opt_state[dir].A.CW_D = val;
        
        // Optionally activate if length > 0
        if (val > 0) opt_state[dir].active = true;
        
        renderOptimizer();
        renderOptimizerStats();
        if (typeof updateTemplatePanelUI === 'function') updateTemplatePanelUI();
        saveOptToActiveJunction();
        syncOptDirToKhcm(dir);
    }
};


window.applyProtectToDir = function(selOrDir, optionalDir) {
    let sel, dir;
    if (typeof optionalDir === 'string') {
        sel = selOrDir;
        dir = optionalDir;
    } else {
        dir = selOrDir;
        sel = document.getElementById(`preset-protect-${dir}`);
    }

    // Force read the value immediately and also async
    const immediateVal = sel ? sel.value : 'none';
    console.log('[DEBUG] selected val sync:', immediateVal);

    setTimeout(() => {
        console.log('[DEBUG] applyProtectToDir invoked for', dir);
        if (!opt_state || !opt_state[dir]) return;
        if (!sel) return;
        
        const val = sel.value;
        console.log('[DEBUG] selected val async:', val);
        
        opt_state[dir].children = (val === 'children');
        opt_state[dir].elderly = (val === 'elderly');
        opt_state[dir].disabled = (val === 'disabled');
        opt_state[dir].adjacent = (val === 'adjacent');
        
        if (val !== 'none') {
            if (!opt_state[dir].A) opt_state[dir].A = {};
            if (!opt_state[dir].B) opt_state[dir].B = {};
            opt_state[dir].A.SPD = 30;
            opt_state[dir].B.SPD = 30;
            const spdInput = document.getElementById(`preset-spd-${dir}`);
            if (spdInput) spdInput.value = 30;
        }
        
        try {
            if (typeof renderOptimizer === 'function') renderOptimizer();
            if (typeof renderOptimizerStats === 'function') renderOptimizerStats();
            if (typeof saveOptToActiveJunction === 'function') saveOptToActiveJunction();
            
            if (opt_curId === dir) {
                ['children', 'elderly', 'disabled', 'adjacent'].forEach(k => {
                    const chk = document.querySelector(`#lane-fields-unified input[data-key="${k}"]`);
                    if (chk) chk.checked = (val === k);
                });
                if (val !== 'none') {
                    document.querySelectorAll('#lane-fields-unified input[data-type="SPD"]').forEach(i => {
                        i.value = 30;
                    });
                }
            }
        } catch (e) {
            console.error('[DEBUG] applyProtectToDir Error:', e);
        }
    }, 50);
};

window.applySpdToDir = function(dir) {
    if (!opt_state[dir]) return;
    const input = document.getElementById(`preset-spd-${dir}`);
    if (!input) return;
    
    const rawTrim = String(input.value || '').trim();
    const val = rawTrim === '' ? 0 : parseInt(rawTrim, 10);
    if (!isNaN(val) && val >= 0) {
        opt_state[dir].A.SPD = val;
        opt_state[dir].B.SPD = val;
        
        renderOptimizer();
        renderOptimizerStats();
        if (typeof updateTemplatePanelUI === 'function') updateTemplatePanelUI();
        saveOptToActiveJunction();
        
        if (opt_curId === dir) {
            document.querySelectorAll('#lane-fields-unified input[type="number"]').forEach(i => {
                if (i.dataset.type === 'SPD') i.value = val;
            });
        }
    }
};

document.addEventListener('change', (e) => {
    if (e.target && e.target.classList.contains('protect-dropdown')) {
        const dir = e.target.dataset.dir;
        if (dir && typeof window.applyProtectToDir === 'function') {
            window.applyProtectToDir(e.target, dir);
        }
    }
});
