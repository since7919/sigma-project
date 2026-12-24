/**
 * junction_optimizer.js
 * ─────────────────────────────────────────────
 * 8지 교차로 최적화 및 상세 운영 설정 로직
 * Integrated into SIGMA Dashboard
 */

const OPT_DIRS = [
    { id: 'N', a: -90, x: 125, y: 15, label: '북' },
    { id: 'E', a: 0, x: 235, y: 125, label: '동' },
    { id: 'S', a: 90, x: 125, y: 235, label: '남' },
    { id: 'W', a: 180, x: 15, y: 125, label: '서' },
    { id: 'NE', a: -45, x: 205, y: 45, label: '북동' },
    { id: 'SE', a: 45, x: 205, y: 205, label: '동남' },
    { id: 'SW', a: 135, x: 45, y: 205, label: '서남' },
    { id: 'NW', a: -135, x: 45, y: 45, label: '서북' }
];

const OPT_TYPES = { C: '중앙차로', C_LT: '중앙_직좌', C_TR: '중앙_직우', U: '유턴', LU: '좌_유', L: '좌회전', LT: '직_좌', T: '직진', TR: '직_우', LR: '좌_우', R: '우회전', R_D: '우_도류', CW: '횡단보도', CW_D: '횡단_도류', SPD: '제한속도' };

const OPT_SEQ = [
    { c: 'A', t: 'C', g: null }, { c: 'B', t: 'C', g: null },
    { c: 'A', t: 'C_LT', g: null }, { c: 'B', t: 'C_LT', g: null },
    { c: 'A', t: 'C_TR', g: null }, { c: 'B', t: 'C_TR', g: null },
    { c: 'A', t: 'U', g: 0 }, { c: 'B', t: 'U', g: 30 },
    { c: 'A', t: 'LU', g: [0, 90] }, { c: 'B', t: 'LU', g: [30, 60] },
    { c: 'A', t: 'UT', g: null }, { c: 'A', t: 'UR', g: null },
    { c: 'A', t: 'ULT', g: null }, { c: 'A', t: 'ULR', g: null },
    { c: 'B', t: 'L', g: 60 }, { c: 'A', t: 'L', g: 90 }, { c: 'A', t: 'LT', g: [180, 90] }, { c: 'B', t: 'LT', g: [180, 60] },
    { c: 'A', t: 'LR', g: [90, 270] }, { c: 'A', t: 'LTR', g: null },
    { c: 'A', t: 'UTR', g: null }, { c: 'A', t: 'ULTR', g: null },
    { c: 'A', t: 'T', g: 180 }, { c: 'B', t: 'T', g: 210 }, { c: 'A', t: 'TR', g: [180, 270] }, { c: 'B', t: 'TR', g: [180, 300] },
    { c: 'A', t: 'R', g: 270 }, { c: 'B', t: 'R', g: 300 }
];

const OPT_TO_KHCM_DIR = {
    N: 'SB', E: 'WB', S: 'NB', W: 'EB',
    NE: 'SWB', SE: 'NWB', SW: 'NEB', NW: 'SEB'
};
const KHCM_TO_OPT_DIR = {
    SB: 'N', WB: 'E', NB: 'S', EB: 'W',
    SWB: 'NE', NWB: 'SE', NEB: 'SW', SEB: 'NW'
};
const OPT_MATRIX_MOV_KEYS = ['U', 'LU', 'UT', 'UR', 'ULT', 'ULR', 'UTR', 'ULTR', 'L', 'LT', 'LR', 'LTR', 'T', 'TR', 'R'];

function createDefaultLaneMatrix() {
    return {
        lanes: 1,
        movements: Array.from({ length: 7 }, (_, idx) => ({ u: false, l: false, t: idx === 0, r: false })),
        channelization: {
            uTurnAuxEnabled: false,
            uTurnAuxLength: 0,
            rightTurnAuxEnabled: false,
            rightTurnAuxLanes: 0,
            rightTurnAuxLength: 0,
            hasIsland: false,
            islandPocketLength: 0
        }
    };
}

function movFlagsToOptType(m) {
    if (!m) return null;
    const key = (m.u ? 'U' : '') + (m.l ? 'L' : '') + (m.t ? 'T' : '') + (m.r ? 'R' : '');
    if (!key) return null;
    return key === 'UL' ? 'LU' : key;
}

function buildLaneMatrixFromOptDir(s) {
    const def = createDefaultLaneMatrix();
    if (!s) return def;
    const A = s.A || {};
    const B = s.B || {};
    const prevCh = (s.laneMatrix && s.laneMatrix.channelization) ? s.laneMatrix.channelization : {};
    const expandList = [];
    const push = (cnt, flags) => {
        for (let i = 0; i < (Number(cnt) || 0); i++) {
            if (expandList.length < 7) expandList.push({ ...flags });
        }
    };
    push((A.C_LT || 0) + (B.C_LT || 0), { u: false, l: true, t: true, r: false });
    push((A.C || 0) + (B.C || 0), { u: false, l: false, t: true, r: false });
    push((A.C_TR || 0) + (B.C_TR || 0), { u: false, l: false, t: true, r: true });
    push((A.U || 0) + (B.U || 0), { u: true, l: false, t: false, r: false });
    push((A.LU || 0) + (B.LU || 0), { u: true, l: true, t: false, r: false });
    push((A.UT || 0) + (B.UT || 0), { u: true, l: false, t: true, r: false });
    push((A.UR || 0) + (B.UR || 0), { u: true, l: false, t: false, r: true });
    push((A.ULT || 0) + (B.ULT || 0), { u: true, l: true, t: true, r: false });
    push((A.ULR || 0) + (B.ULR || 0), { u: true, l: true, t: false, r: true });
    push((A.UTR || 0) + (B.UTR || 0), { u: true, l: false, t: true, r: true });
    push((A.ULTR || 0) + (B.ULTR || 0), { u: true, l: true, t: true, r: true });
    push((A.L || 0) + (B.L || 0), { u: false, l: true, t: false, r: false });
    push((A.LT || 0) + (B.LT || 0), { u: false, l: true, t: true, r: false });
    push((A.LR || 0) + (B.LR || 0), { u: false, l: true, t: false, r: true });
    push((A.LTR || 0) + (B.LTR || 0), { u: false, l: true, t: true, r: true });
    push((A.T || 0) + (B.T || 0), { u: false, l: false, t: true, r: false });
    push((A.TR || 0) + (B.TR || 0), { u: false, l: false, t: true, r: true });
    push((A.R || 0) + (B.R || 0), { u: false, l: false, t: false, r: true });

    const movements = Array.from({ length: 7 }, (_, i) => expandList[i] || { u: false, l: false, t: false, r: false });
    const lanes = Math.max(1, Math.min(7, expandList.length || 1));
    const rAuxCount = (Number(A.R_D || 0) + Number(B.R_D || 0));
    const rAuxOn = rAuxCount > 0 || !!(s.op && s.op.rightChannel) || !!prevCh.rightTurnAuxEnabled;

    return {
        lanes,
        movements,
        channelization: {
            uTurnAuxEnabled: !!prevCh.uTurnAuxEnabled || (Number(prevCh.uTurnAuxLength || 0) > 0),
            uTurnAuxLength: Number(prevCh.uTurnAuxLength || 0),
            rightTurnAuxEnabled: rAuxOn,
            rightTurnAuxLanes: rAuxOn ? Math.max(rAuxCount, Number(prevCh.rightTurnAuxLanes || 0)) : 0,
            rightTurnAuxLength: rAuxOn ? Number(prevCh.rightTurnAuxLength || 0) : 0,
            hasIsland: !!s.trafficIsland || !!prevCh.hasIsland,
            islandPocketLength: (!!s.trafficIsland || !!prevCh.hasIsland) ? Number(prevCh.islandPocketLength || 0) : 0
        }
    };
}

/** 운영 항목 요약 구성을 메타데이터화하여 확장성 확보 */
const OPT_SUMMARY_ROWS = [
    {
        label: '차로(좌/직/우)',
        fn: d => {
            const s = opt_state[d];
            const num = (v) => `<span style="${v > 0 ? 'color:#fff' : 'color:#555'}">${v}</span>`;
            const rd = (v) => v > 0 ? `<small style="color:var(--accent); margin-left:2px;">(${v})</small>` : '';
            return `${num(s.A.L + s.B.L)} / ${num(s.A.T + s.B.T)} / ${num(s.A.R + s.B.R)}${rd(s.A.R_D + s.B.R_D)}`;
        }
    },
    {
        label: '제한속도(V)',
        fn: d => `<span style="color:var(--accent); font-weight:bold;">${opt_state[d].A.SPD || 50}</span>`
    },
    {
        label: '보행대상(어/노/장)',
        fn: d => {
            const s = opt_state[d];
            const check = (val) => val ? '<span style="color:#2ecc71;">●</span>' : '<span style="color:#444;">○</span>';
            return `${check(s.children)}${check(s.elderly)}${check(s.disabled)}`;
        }
    },
    {
        label: '보행시설(대/2/섬)',
        fn: d => {
            const s = opt_state[d];
            const check = (val) => val ? '<span style="color:#2ecc71;">●</span>' : '<span style="color:#444;">○</span>';
            return `${check(s.diagonal)}${check(s.twoStage)}${check(s.trafficIsland)}`;
        }
    },
    {
        label: '보행운영(시/동/LPI)',
        fn: d => {
            const s = opt_state[d];
            const check = (val) => val ? '<span style="color:#2ecc71;">●</span>' : '<span style="color:#444;">○</span>';
            return `${check(s.op.pedLagActive)}${check(s.op.pedSimul)}${check(s.op.pedLpi)}`;
        }
    },
    {
        label: '좌회전(보/비/P/PD)',
        fn: d => {
            const s = opt_state[d];
            const check = (val) => val ? '<span style="color:#2ecc71;">●</span>' : '<span style="color:#444;">○</span>';
            return `${check(s.op.leftProt)}${check(s.op.leftUnprot)}${check(s.op.leftPplt)}${check(s.op.leftPdlt)}`;
        }
    },
    {
        label: '감응(좌/앞/보)',
        fn: d => {
            const act = opt_state[d].op.act;
            const check = (val) => val ? '<span style="color:#2ecc71;">●</span>' : '<span style="color:#444;">○</span>';
            if (!act) return `${check(false)}${check(false)}${check(false)}`;
            return `${check(act.left?.sType > 0 && act.left?.sType !== 'none')}` +
                `${check(act.grid?.sType > 0 && act.grid?.sType !== 'none')}` +
                `${check(act.ped?.sType > 0 && act.ped?.sType !== 'none')}`;
        }
    }
];

function getDefaultOptState() {
    return Object.fromEntries(OPT_DIRS.map(d => [d.id, {
        active: false,
        diagonal: false, twoStage: false, trafficIsland: false, children: false, elderly: false, disabled: false, adjacent: false,
        A: { C: 0, C_LT: 0, C_TR: 0, U: 0, LU: 0, UT: 0, UR: 0, ULT: 0, ULR: 0, UTR: 0, ULTR: 0, L: 0, LT: 0, LR: 0, LTR: 0, T: 1, TR: 0, R: 0, R_D: 0, CW: 0, CW_L: 0, CW_D: 0, SPD: 50 },
        B: { C: 0, C_LT: 0, C_TR: 0, U: 0, LU: 0, UT: 0, UR: 0, ULT: 0, ULR: 0, UTR: 0, ULTR: 0, L: 0, LT: 0, LR: 0, LTR: 0, T: 0, TR: 0, R: 0, R_D: 0, CW: 0, CW_L: 0, CW_D: 0, SPD: 50 },
        laneMatrix: createDefaultLaneMatrix(),
        op: {
            leftProt: false, leftUnprot: false, leftPplt: false, leftPdlt: false,
            leftTurnSimul: false, leftLeadLag: false, uTurnSig: false,
            rightSig: false, rightAux: false, rightChannel: false, rightOnly: false,
            residRed: false, residGreen: false, auxA: false, auxB: false, floorSig: false,
            spd07: false, pedEarly: false, pedExt: false, pedMulti: false, pedLpi: false, pedSimul: false, autoExt: false, pedPushBtn: false,
            pedLagActive: false, pedLagSS: '', pedLagSE: '', pedLagTS: '', pedLagTE: '',
            actSkip: false, actEarly: false, actMax: false,
            act: {
                left: { sType: 0, tType: 0, memo: '', sS: '', sE: '', tS: '', tE: '' },
                grid: { sType: 0, tType: 0, memo: '', sS: '', sE: '', tS: '', tE: '' },
                ped: { sType: 0, tType: 0, spg: 0, spy: 0, spr: 0, tpg: 0, tpy: 0, tpr: 0, sS: '', sE: '', tS: '', tE: '' }
            }
        }
    }]));
}

let opt_state = getDefaultOptState();

let opt_junctionState = {
    controller: '',
    flash: [],
    emgFireSt: false, emgFireTr: false,
    etcOper: false, etcSpare1: false
};

let opt_curId = null;
let opt_selectedIds = []; // 다중 선택 관리를 위한 배열 추가
let opt_statsExpanded = false;

/**
 * 초기화: UI 생성 및 이벤트 바인딩
 */
function initOptimizer() {
    const fU = document.getElementById('lane-fields-unified');
    const nl = document.getElementById('node-layer');
    if (!fU || !nl) return;

    // 테이블 헤더 생성 (구분, 기본, 확장, 보행, 보조)
    const createHeader = () => `<div style="display:grid; grid-template-columns:55px 40px 40px 85px 85px; gap:8px; margin-bottom:8px; font-size:9px; color:#888; border-bottom:1px solid #333; padding-bottom:3px;">
        <div style="text-align:left; padding-left:5px; border-right:1px solid #333;">구분</div>
        <div style="text-align:center; border-right:1px solid #333;">기본(A)</div>
        <div style="text-align:center; border-right:1px solid #333;">확장(B)</div>
        <div style="text-align:left; padding-left:10px;">보행</div>
        <div style="text-align:left; padding-left:10px;">보조</div>
    </div>`;

    fU.innerHTML = createHeader();
    if (typeof renderTemplatePanel === 'function') renderTemplatePanel();
    if (typeof updateTemplatePanelUI === 'function') updateTemplatePanelUI();

    // 속성 매핑 (행별로 보행/보조 체크박스 분산 배치)
    const propMap = [
        { ped: { k: 'children', l: '어린이' }, aux: { o: 'residRed', l: '잔여적색' } },
        { ped: { k: 'elderly', l: '노인' }, aux: { o: 'residGreen', l: '잔여녹색' } },
        { ped: { k: 'disabled', l: '장애인' }, aux: { o: 'auxA', l: '보조등좌' } },
        { ped: { k: 'adjacent', l: '인접' }, aux: { o: 'auxB', l: '보조등우' } },
        { ped: { k: 'diagonal', l: '대각선' }, aux: { o: 'floorSig', l: '바닥신호' } },
        { ped: { k: 'twoStage', l: '이단횡단' }, aux: null },
        { ped: { k: 'trafficIsland', l: '교통섬' }, aux: null }
    ];

    // 입력 필드 생성 (슬림화 적용)
    Object.entries(OPT_TYPES).forEach(([k, v], idx) => {
        const rowClass = (k === 'C') ? 'blue-label' : '';
        const rowStyle = `display:grid; grid-template-columns:55px 35px 35px 85px 85px; gap:4px; margin-bottom:1px; align-items:center;`; 

        const p = propMap[idx] || { ped: null, aux: null };
        const pedHtml = p.ped ? `<label style="font-size:10px; color:#888; cursor:pointer; display:flex; align-items:center; gap:2px;"><input type="checkbox" data-key="${p.ped.k}" style="width:11px; height:11px;">${p.ped.l}</label>` : '';
        const auxHtml = p.aux ? `<label style="font-size:10px; color:#888; cursor:pointer; display:flex; align-items:center; gap:2px;"><input type="checkbox" data-op="${p.aux.o}" style="width:11px; height:11px;">${p.aux.l}</label>` : '';

        fU.innerHTML += `<div class="input-row-opt ${rowClass}" style="${rowStyle}">
            <label style="color:#aaa; font-size:10.5px; white-space:nowrap; border-right:1px solid #333; height:100%; display:flex; align-items:center;">${v}</label>
            <div style="border-right:1px solid #333; height:100%; display:flex; align-items:center; justify-content:center;">
                <input type="number" data-col="A" data-type="${k}" style="background:#000; color:#fff; border:1px solid #444; border-radius:4px; text-align:center; font-size:11px; height:17px; width:28px;">
            </div>
            <div style="border-right:1px solid #333; height:100%; display:flex; align-items:center; justify-content:center;">
                <input type="number" data-col="B" data-type="${k}" style="background:#000; color:#fff; border:1px solid #444; border-radius:4px; text-align:center; font-size:11px; height:17px; width:28px;">
            </div>
            <div style="display:flex; align-items:center; height:100%; padding-left:4px;">${pedHtml}</div>
            <div style="display:flex; align-items:center; height:100%; padding-left:4px;">${auxHtml}</div>
        </div>`;
    });

    // SVG 노드 생성
    nl.innerHTML = '';
    OPT_DIRS.forEach(d => {
        const c = document.createElementNS("http://www.w3.org/2000/svg", "circle");
        Object.entries({ cx: d.x, cy: d.y, r: 5, class: 'node' }).forEach(([k, v]) => c.setAttribute(k, v));
        c.onclick = () => selectOptDir(d.id);
        c.ondblclick = () => toggleOptActive(d.id);
        nl.appendChild(c);
    });

    // 이벤트 리스너: 입력 변경 시 자동 저장 및 렌더링
    const optControls = document.getElementById('opt-controls');
    if (optControls) {
        optControls.oninput = e => handleOptInput(e);
    }

    const jStatsTable = document.getElementById('j-stats-table');
    if (jStatsTable) {
        jStatsTable.oninput = e => handleJStatsInput(e);
    }

    renderOptimizer();
}

/**
 * 입력 핸들러: UI 변경사항을 opt_state에 반영
 */
function handleOptInput(e) {
    const t = e.target;
    if (!t || (t.closest && t.closest('#opt-template-container'))) return;
    if (opt_selectedIds.length === 0) return;

    // 선택된 모든 ID에 대해 동일한 작업 수행
    opt_selectedIds.forEach(id => {
        const s = opt_state[id];
        if (!s) return;

        if (t.dataset.key) {
            s[t.dataset.key] = t.checked;
            // 어린이, 노인, 장애인 체크 시 제한속도 30으로 자동 변경
            if (['children', 'elderly', 'disabled', 'adjacent'].includes(t.dataset.key) && t.checked) {
                s.A.SPD = 30;
                const spdInp = document.querySelector('input[data-col="A"][data-type="SPD"]');
                if (spdInp) spdInp.value = 30;
            }
        }
        else if (t.dataset.op) {
            s.op[t.dataset.op] = t.checked;
            if (t.checked) {
                if (t.dataset.op === 'rightOnly' && (s.A.R || 0) === 0) {
                    s.A.R = 1;
                    const rInp = document.querySelector('input[data-col="A"][data-type="R"]');
                    if (rInp) rInp.value = 1;
                }
                if (t.dataset.op === 'rightChannel') {
                    if ((s.A.CW_D || 0) === 0) {
                        s.A.CW_D = 4;
                        const cwDInp = document.querySelector('input[data-col="A"][data-type="CW_D"]');
                        if (cwDInp) cwDInp.value = 4;
                    }
                    if ((s.A.R_D || 0) === 0) {
                        s.A.R_D = 1;
                        const rdInp = document.querySelector('input[data-col="A"][data-type="R_D"]');
                        if (rdInp) rdInp.value = 1;
                    }
                }
            } else {
                if (t.dataset.op === 'rightOnly') {
                    s.A.R = 0;
                    const rInp = document.querySelector('input[data-col="A"][data-type="R"]');
                    if (rInp) rInp.value = 0;
                }
                if (t.dataset.op === 'rightChannel') {
                    s.A.CW_D = 0; s.A.R_D = 0;
                    const cwDInp = document.querySelector('input[data-col="A"][data-type="CW_D"]');
                    if (cwDInp) cwDInp.value = 0;
                    const rdInp = document.querySelector('input[data-col="A"][data-type="R_D"]');
                    if (rdInp) rdInp.value = 0;
                }
            }
        }
        else if (t.dataset.opField) s.op[t.dataset.opField] = t.value;
        else if (t.dataset.act) {
            const key = t.dataset.act, period = t.dataset.period, field = t.dataset.field;
            if (t.type === 'radio') {
                const options = (typeof OP_MASTER_KEYS !== 'undefined') ? (OP_MASTER_KEYS.RADIO_MAPS[`actType_${key}`] || []) : [];
                const idx = options.indexOf(t.value);
                s.op.act[key][period + 'Type'] = (idx !== -1 ? idx : 0);
            }
            else if (field) {
                const storeKey = period ? period + field : field;
                s.op.act[key][storeKey] = (t.type === 'number' ? parseInt(t.value) || 0 : t.value);
            }
        }
        else if (t.dataset.col) s[t.dataset.col][t.dataset.type] = parseInt(t.value) || 0;

        // Sync legacy crosswalk bits
        s.op.cwChild = s.children; s.op.cwOld = s.elderly; s.op.cwDis = s.disabled;
        s.op.cwDiag = s.diagonal; s.op.cwTwo = s.twoStage;
    });

    // 라디오 버튼 그룹 등 UI 동기화는 마지막 선택 항목 기준으로 처리하거나 재호출
    if (t.dataset.act) syncOptActUI(t.dataset.act);

    renderOptimizer();
    renderOptimizerStats();
    if (typeof renderTemplatePanel === 'function') renderTemplatePanel();
    if (typeof updateTemplatePanelUI === 'function') updateTemplatePanelUI();
    saveOptToActiveJunction();
}



/**
 * 통계 요약표(제어기, 점멸, 긴급 등) 입력 핸들러
 */
function handleJStatsInput(e) {
    saveOptToActiveJunction();
}

/**
 * 방향 선택
 */
function selectOptDir(id, isShift = false) {
    if (isShift) {
        if (opt_selectedIds.includes(id)) {
            // 이미 선택된 경우 제거 (토글)
            opt_selectedIds = opt_selectedIds.filter(x => x !== id);
        } else {
            opt_selectedIds.push(id);
        }
    } else {
        opt_selectedIds = [id];
    }

    // opt_curId는 마지막 선택된 항목 또는 목록의 마지막 항목으로 유지
    opt_curId = id;

    const banner = document.getElementById('target-name');
    if (banner) {
        if (opt_selectedIds.length > 1) {
            banner.innerText = `다중 선택: ${opt_selectedIds.join(', ')}`;
        } else if (opt_selectedIds.length === 1) {
            const sid = opt_selectedIds[0];
            banner.innerText = `방향: ${sid} ${opt_state[sid].active ? '(활성)' : '(비활성)'}`;
        } else {
            banner.innerText = `방향을 선택하세요`;
        }
    }

    const controls = document.getElementById('opt-controls');
    if (controls) controls.style.display = (opt_selectedIds.length > 0) ? 'block' : 'none';

    // UI 동기화 (마지막 또는 현재 선택된 id 기준)
    const s = opt_state[id];
    if (s && opt_selectedIds.includes(id)) {
        ['diagonal', 'twoStage', 'trafficIsland', 'children', 'elderly', 'disabled'].forEach(k => {
            const input = document.querySelector(`[data-key="${k}"]`);
            if (input) input.checked = !!s[k];
        });

        document.querySelectorAll('[data-op]').forEach(i => i.checked = !!s.op[i.dataset.op]);

        Object.keys(s.op.act).forEach(key => {
            const a = s.op.act[key];
            const options = (typeof OP_MASTER_KEYS !== 'undefined') ? (OP_MASTER_KEYS.RADIO_MAPS[`actType_${key}`] || []) : [];

            ['s', 't'].forEach(p => {
                const val = a[p + 'Type'];
                const radios = document.querySelectorAll(`input[name="act_${key}_${p}"]`);
                radios.forEach(r => {
                    const rIdx = options.indexOf(r.value);
                    r.checked = (rIdx === val || r.value === val);
                });
            });

            document.querySelectorAll(`input[data-act="${key}"][data-field]`).forEach(i => {
                const p = i.dataset.period, f = i.dataset.field;
                const storeKey = p ? p + f : f;
                i.value = a[storeKey] || (i.type === 'number' ? 0 : '');
            });
            syncOptActUI(key);
        });

        document.querySelectorAll('#lane-fields-unified input[type="number"]').forEach(i => {
            if (i.dataset.col) i.value = s[i.dataset.col][i.dataset.type];
        });
    }

    renderOptimizer();
}

/**
 * 감응 UI 보이기/숨기기
 */
function syncOptActUI(key) {
    const s = opt_state[opt_curId];
    if (!s) return;
    const a = s.op.act[key];
    const options = (typeof OP_MASTER_KEYS !== 'undefined') ? (OP_MASTER_KEYS.RADIO_MAPS[`actType_${key}`] || []) : [];

    let isEtc = false;
    if (key === 'left' || key === 'grid') {
        const sVal = a.sType, tVal = a.tType;
        // 인덱스 3 또는 문자열 '기타' 확인
        isEtc = (sVal === 3 || sVal === '기타' || tVal === 3 || tVal === '기타');
    }
    const memo = document.getElementById(`act-${key}-memo`);
    if (memo) memo.style.display = isEtc ? 'block' : 'none';
}

/**
 * 방향 활성/비활성 토글
 */
function toggleOptActive(id) {
    opt_state[id].active = !opt_state[id].active;
    if (opt_curId === id) {
        document.getElementById('target-name').innerText = `방향: ${id} ${opt_state[id].active ? '(활성)' : '(비활성)'}`;
    }
    renderOptimizer();
    renderOptimizerStats();
    if (typeof renderTemplatePanel === 'function') renderTemplatePanel();
    if (typeof updateTemplatePanelUI === 'function') updateTemplatePanelUI();
    saveOptToActiveJunction();
    const khcmDirId = OPT_TO_KHCM_DIR[id];
    if (typeof window.KHCM !== 'undefined' && typeof window.KHCM.clearApproachOverride === 'function') {
        window.KHCM.clearApproachOverride(khcmDirId || null, { syncTabs: true });
    } else if (typeof window.KHCM !== 'undefined' && typeof window.KHCM.syncExpandedTabs === 'function') {
        window.KHCM.syncExpandedTabs();
    }
}

window.isOptDirActive = function(dir) {
    return !!(opt_state && opt_state[dir] && opt_state[dir].active);
};

/**
 * 통계 확장 토글 (운영통계 ↔ 도로·교통·신호조건 8지 확장 일괄 동기화)
 */
window.isOptStatsExpanded = function() {
    const mainDirIds = ['N', 'E', 'S', 'W'];
    const hasActiveDiag = OPT_DIRS.some(d => !mainDirIds.includes(d.id) && opt_state[d.id] && opt_state[d.id].active);
    return !!opt_statsExpanded || hasActiveDiag;
};

function toggleStatsExpand() {
    opt_statsExpanded = !opt_statsExpanded;
    window.opt_statsExpanded = opt_statsExpanded;
    const btn = document.getElementById('btn-expand-stats');
    if (btn) btn.innerText = opt_statsExpanded ? "➖ 방향 축소 (4지)" : "➕ 방향 확장 (8지)";
    renderOptimizerStats();
    if (typeof renderTemplatePanel === 'function') renderTemplatePanel();
    if (typeof updateTemplatePanelUI === 'function') updateTemplatePanelUI();
    if (typeof window.KHCM !== 'undefined' && typeof window.KHCM.syncExpandedTabs === 'function') {
        window.KHCM.syncExpandedTabs();
    }
}


function updateOptValue(dirId, col, type, delta) {
    const s = opt_state[dirId];
    if (!s) return;
    
    // 값 변경
    const curVal = s[col][type] || 0;
    const newVal = Math.max(0, curVal + delta);
    s[col][type] = newVal;
    if (window.SigmaUX && window.SigmaUX.dirty) window.SigmaUX.dirty.mark('opt', '차로/운영');
    
    // 만약 값이 0초과가 되면 해당 방향 자동 활성화
    if (newVal > 0) s.active = true;
    if (type === 'R_D') {
        const rdSum = (s.A.R_D || 0) + (s.B.R_D || 0);
        if (!s.op) s.op = {};
        s.op.rightChannel = rdSum > 0;
    }
    s.laneMatrix = buildLaneMatrixFromOptDir(s);

    // UI 동기화 및 저장
    renderOptimizer();
    renderOptimizerStats();
    if (typeof renderTemplatePanel === 'function') renderTemplatePanel();
    if (typeof updateTemplatePanelUI === 'function') updateTemplatePanelUI();
    saveOptToActiveJunction();
    if (typeof syncOptDirToKhcm === 'function') syncOptDirToKhcm(dirId);
    
    // 사이드바 입력 필드 동기화 (보이는 경우)
    const inp = document.querySelector(`input[data-col="${col}"][data-type="${type}"]`);
    if (inp) inp.value = newVal;
}

/**
 * 시각화 렌더링 (SVG)
 */

/**
 * 차로 프리셋 적용 (드롭다운)
 */
function applyLanePreset(presetValue) {
    if (!presetValue) return;
    if (opt_selectedIds.length === 0) {
        window.SigmaUX.toast("먼저 왼쪽 다이어그램에서 적용할 방향(노드)을 선택해주세요.", 'warning', 4200);
        document.getElementById('lane-preset-select').value = "";
        return;
    }

    const lanes = { L: 0, T: 0, R: 0, U: 0, C: 0, C_LT: 0, C_TR: 0, LU: 0, LT: 0, TR: 0, LR: 0 };
    const parts = presetValue.split(',');
    parts.forEach(p => {
        const type = p.replace(/\d+/g, '');
        const count = parseInt(p.replace(/\D+/g, '')) || 0;
        if (lanes[type] !== undefined) {
            lanes[type] = count;
        }
    });

    opt_selectedIds.forEach(id => {
        if (!opt_state[id]) return;
        opt_state[id].active = true;
        // 기존 직진/좌회전/우회전 초기화
        Object.keys(opt_state[id].A).forEach(k => opt_state[id].A[k] = 0);
        // 프리셋 적용
        Object.keys(lanes).forEach(k => {
            if (opt_state[id].A[k] !== undefined) opt_state[id].A[k] = lanes[k];
        });
        opt_state[id].laneMatrix = buildLaneMatrixFromOptDir(opt_state[id]);
        syncOptDirToKhcm(id);
    });

    document.getElementById('lane-preset-select').value = "";

    renderOptimizer();
    renderOptimizerStats();
    if (typeof renderTemplatePanel === 'function') renderTemplatePanel();
    if (typeof updateTemplatePanelUI === 'function') updateTemplatePanelUI();
    saveOptToActiveJunction();

    // UI 인풋 박스 동기화 (마지막 선택 노드 기준)
    if (opt_curId && opt_state[opt_curId]) {
        const s = opt_state[opt_curId];
        document.querySelectorAll('#lane-fields-unified input[type="number"]').forEach(i => {
            if (i.dataset.col === 'A') {
                i.value = s.A[i.dataset.type] || 0;
            }
        });
    }
}

// Auto-init on load if elements exist
document.addEventListener('DOMContentLoaded', () => {
    if (document.getElementById('lane-fields-unified')) initOptimizer();
});


// Global Exports (core)
window.initOptimizer = initOptimizer;
window.selectOptDir = selectOptDir;
window.toggleOptActive = toggleOptActive;
window.toggleStatsExpand = toggleStatsExpand;
window.handleJStatsInput = handleJStatsInput;
window.applyLanePreset = applyLanePreset;
