/**
 * stats.js
 * ─────────────────────────────────────────────
 * 통계 렌더링, Chart.js 래퍼, 운영통계 테이블,
 * 교차로 통계 테이블
 * 의존: config.js, utils.js, ui.js
 */

let charts = {};

/* ══════════════════════════════════════════
 *  운영통계 확장/축소 토글
 * ══════════════════════════════════════════ */
function toggleOpStatsExpand() {
    STATE.isOpStatsExpanded = !STATE.isOpStatsExpanded;
    const btn = document.getElementById('btn-op-expand');
    if (btn) btn.innerHTML = STATE.isOpStatsExpanded ? '📐 방향 축소 (8→4)' : '📐 방향 확장 (4→8)';
    if (STATE.activeJid) renderOpStatsTable();
}

/* ══════════════════════════════════════════
 *  방향별 운영통계 테이블 렌더링
 * ══════════════════════════════════════════ */
function renderOpStatsTable() {
    const jid = STATE.activeJid;
    const j = jid ? STATE.junctions[jid] : { opStatsDetailed: { directional: {}, global: {} } };
    const opDetailed = j.opStatsDetailed || { directional: {}, global: {} };
    
    // [Auto-Fill] 보행점멸 시간을 이용한 횡단보도 길이 자동 매핑 (Map 0 기준)
    if (j.signalMaps && j.signalMaps[0]) {
        const sm0 = j.signalMaps[0];
        const pedFlashMap = {
            'N': sm0.pedFlashB ? sm0.pedFlashB[0] : 0, // 북측: B링 1현시 점멸
            'S': sm0.pedFlashA ? sm0.pedFlashA[0] : 0, // 남측: A링 1현시 점멸
            'E': sm0.pedFlashA ? sm0.pedFlashA[2] : 0, // 동측: A링 3현시 점멸
            'W': sm0.pedFlashB ? sm0.pedFlashB[2] : 0  // 서측: B링 3현시 점멸
        };

        Object.entries(pedFlashMap).forEach(([dir, val]) => {
            if (val > 0) {
                // 값이 비어있거나 0인 경우에만 자동 채우기
                const key = `cwVA-${dir}`;
                if (!opDetailed.directional[key] || opDetailed.directional[key] == 0) {
                    opDetailed.directional[key] = val;
                }
            }
        });
    }

    const isExpanded = STATE.isOpStatsExpanded;

    const directions = isExpanded
        ? ["N", "L1", "E", "L2", "S", "L3", "W", "L4"]
        : ["N", "E", "S", "W"];
    const dirLabels = { "N": "북", "E": "동", "S": "남", "W": "서", "L1": "북동", "L2": "동남", "L3": "서남", "L4": "서북" };

    const thead = document.getElementById('op-stats-thead');
    const tbody = document.getElementById('op-stats-tbody');
    const table = document.getElementById('op-stats-table');
    const container = document.getElementById('op-stats-container');
    if (!table || !container) return;
    const topScrollCon = document.getElementById('op-stats-top-scroll-container');
    const topScrollContent = document.getElementById('op-stats-top-scroll-content');

    if (isExpanded) {
        table.style.width = '1100px';
        if (topScrollCon) topScrollCon.style.display = 'block';
        if (topScrollContent) topScrollContent.style.width = '1100px';
    } else {
        table.style.width = '100%';
        if (topScrollCon) topScrollCon.style.display = 'none';
    }
    table.style.tableLayout = 'fixed';

    // 스크롤 동기화 및 입력 감지 (한 번만)
    if (!container.dataset.syncInit) {
        if (topScrollCon) {
            container.onscroll = () => { topScrollCon.scrollLeft = container.scrollLeft; };
            topScrollCon.onscroll = () => { container.scrollLeft = topScrollCon.scrollLeft; };
        }

        table.oninput = (e) => {
            if (typeof syncActiveJunctionData === 'function') {
                syncActiveJunctionData();
            }
        };

        container.dataset.syncInit = "true";
    }

    // Head
    let headHtml = `<tr style="background: rgba(30, 39, 46, 0.8); color: #1abc9c;">
        <th style="padding: 6px; border: 1px solid rgba(255,255,255,0.05); width: 85px; font-size:12px; color: #1abc9c;">운영항목</th>`;
    directions.forEach(d => {
        headHtml += `<th style="padding: 4px; border: 1px solid rgba(255,255,255,0.05); font-size:11.5px; width: ${isExpanded ? '125px' : 'auto'}; color: #a5b1be;">${dirLabels[d]}</th>`;
    });
    headHtml += `</tr>`;
    thead.innerHTML = headHtml;

    // Body
    tbody.innerHTML = '';

    // 셀 생성 헬퍼 (createStyledNumInput / createStyledChkInput 대신 로컬 헬퍼 사용)
    const createNumInput = (row, dir, value, label, width) => {
        label = label || ""; width = width || "35px";
        return `
            <div style="display:flex; align-items:center; gap:3px;">
                ${label ? `<span style="font-size:10px; color:#7f8c8d; min-width:21px; text-align:right;">${label}</span>` : ''}
                <input type="number" class="inp-op-det-num" data-row="${row}" data-dir="${dir}" value="${value}" 
                       style="width:${width}; border:none; background:rgba(45, 52, 54, 0.6); color:#ced4da; text-align:center; font-size:11px; height:20px; outline:none; border-radius:3px;">
            </div>`;
    };

    const createChkInput = (row, dir, label, title) => {
        const val = opDetailed.directional[`${row}-${dir}`];
        const isChecked = (val === true || val === 1 || val === "true") ? 'checked' : '';
        return `
            <label title="${title || label}" style="display:flex; align-items:center; gap:4px; white-space:nowrap; font-size:11px; cursor:pointer; color:#95a5a6; padding:2px 4px; border-bottom:1px solid rgba(255,255,255,0.02); transition: color 0.2s;">
                <input type="checkbox" class="inp-op-det-chk" data-row="${row}" data-dir="${dir}" ${isChecked} style="width:13px; height:13px; opacity: 0.7;">${label}
            </label>`;
    };

    // 접기/펼치기 핸들러 (글로벌 함수로 등록)
    const toggleCategory = (catId) => { STATE.opStatsFolded[catId] = !STATE.opStatsFolded[catId]; renderOpStatsTable(); };
    window.toggleOpStatsCategory = toggleCategory;

    const toggleColB = (catId) => { STATE.opStatsColBMap[catId] = !STATE.opStatsColBMap[catId]; renderOpStatsTable(); };
    window.toggleOpStatsColB = toggleColB;

    // 섹션 헤더 렌더링 헬퍼
    const renderSectionHeader = (label, color) => {
        const tr = document.createElement('tr');
        tr.innerHTML = `<td colspan="${directions.length + 1}" style="padding:10px 15px; background:rgba(0, 212, 255, 0.1); color:${color || '#00d4ff'}; font-weight:900; font-size:13px; letter-spacing:1px; border:1px solid rgba(0, 212, 255, 0.2);">${label}</td>`;
        tbody.appendChild(tr);
    };

    const renderDirectionalRow = (rowLabel, catId, type) => {
        const isFolded = STATE.opStatsFolded[catId];
        const showColB = STATE.opStatsColBMap[catId];
        const hasColB = (type === 'lane');

        // Row Header
        const trHeader = document.createElement('tr');
        trHeader.style.cursor = 'pointer';
        trHeader.style.background = 'rgba(47, 53, 66, 0.4)';
        trHeader.innerHTML = `
            <td colspan="${directions.length + 1}" style="padding:6px 10px; text-align:left; border:1px solid rgba(255,255,255,0.03); color:#2ecc71; font-weight:bold; font-size:12px;" onclick="toggleOpStatsCategory('${catId}')">
                <span style="display:inline-block; width:12px; transform:${isFolded ? 'rotate(-90deg)' : 'none'}; transition:0.2s;">▼</span> ${rowLabel}
                ${hasColB ? `<span onclick="event.stopPropagation(); toggleOpStatsColB('${catId}')" style="margin-left:15px; color:#7f8c8d; font-size:10px; font-weight:normal; background:rgba(255,255,255,0.05); padding:2px 6px; border-radius:3px; border: 1px solid rgba(255,255,255,0.1);">
                    ${showColB ? '◀ 기본A만 보기' : '▶ 기본B 포함'}</span>` : ''}
            </td>
        `;
        tbody.appendChild(trHeader);

        if (isFolded) return;

        // Data Row
        const trData = document.createElement('tr');
        trData.style.background = 'rgba(30, 39, 46, 0.2)';
        let html = `<td style="background:rgba(30, 39, 46, 0.5); color:#95a5a6; border:1px solid rgba(255,255,255,0.03); padding:10px; font-weight:bold; font-size:11px; text-align:center;">${rowLabel}</td>`;

        directions.forEach(d => {
            let cellContent = `<div style="display:flex; flex-direction:column; gap:1px; padding:2px;">`;
            if (type === 'lane') {
                const laneItems = [
                    { keyA: 'laneLA', keyB: 'laneLB', lblA: '좌A', lblB: '좌B' },
                    { keyA: 'laneSA', keyB: 'laneSB', lblA: '직A', lblB: '직B' },
                    { keyA: 'laneRA', keyB: 'laneRB', lblA: '우A', lblB: '우B' }
                ];
                laneItems.forEach(item => {
                    cellContent += `<div style="display:flex; gap:4px; margin-bottom:2px;">`;
                    cellContent += createNumInput(item.keyA, d, opDetailed.directional[`${item.keyA}-${d}`] || 0, item.lblA);
                    if (showColB) cellContent += createNumInput(item.keyB, d, opDetailed.directional[`item.keyB}-${d}`] || 0, item.lblB);
                    cellContent += `</div>`;
                });
            } else if (type === 'facility') {
                // 도로시설: 보행(m), 보조 등
                cellContent += `<div style="display:flex; gap:4px; margin-bottom:4px;">`;
                cellContent += createNumInput('cwVA', d, opDetailed.directional[`cwVA-${d}`] || 0, '보행A', '40px');
                cellContent += createNumInput('cwVB', d, opDetailed.directional[`cwVB-${d}`] || 0, '보행B', '40px');
                cellContent += `</div>`;
                [['cwAuxA', '보조등A'], ['cwAuxB', '보조등B'], ['cwDiag', '대각선'], ['cwTwo', '이단(2단)']].forEach(o => cellContent += createChkInput(o[0], d, o[1]));
            } else if (type === 'pedOps') {
                // 신호운영: 보행신호 관련
                [['cwLag', '보행시차'], ['cwLpi', 'LPI'], ['cwMulti', '다회보행'], ['cwSpd10', '1.0m/s'], ['cwSpd07', '0.7m/s'], ['cwChild', '어린이'], ['cwOld', '노인'], ['cwDis', '장애인'], ['cwRes1', '예비1'], ['cwRes2', '예비2']].forEach(o => cellContent += createChkInput(o[0], d, o[1]));
            } else if (type === 'left') {
                [['leftProt', '보호'], ['leftUnprot', '비보호'], ['leftPplt', 'PPLT'], ['leftPdlt', 'PDLT'], ['leftRes1', '예비1'], ['leftRes2', '예비2']].forEach(o => cellContent += createChkInput(o[0], d, o[1]));
            } else if (type === 'right') {
                [['rightSig', '신호등'], ['rightAux', '보조등'], ['rightRes1', '예비1'], ['rightRes2', '예비2']].forEach(o => cellContent += createChkInput(o[0], d, o[1]));
            } else if (type === 'act') {
                // 감응 및 기타 운영
                cellContent += `<div style="color:#bdc3c7; font-size:9px; margin-bottom:3px; border-bottom:1px solid #444;">감응 제어</div>`;
                [['actSkip', '현시생략'], ['actEarly', '조기종결'], ['actMax', '최대시간'], ['actLeadL', '선좌'], ['actLeadS', '선직']].forEach(o => cellContent += createChkInput(o[0], d, o[1]));
                cellContent += `<div style="color:#bdc3c7; font-size:9px; margin-top:5px; margin-bottom:3px; border-bottom:1px solid #444;">기타 제어</div>`;
                [['spaceWait', '대기공간'], ['spaceCongest', '앞막힘']].forEach(o => cellContent += createChkInput(o[0], d, o[1]));
            }
            cellContent += `</div>`;
            html += `<td style="border:1px solid rgba(255,255,255,0.05); vertical-align:top; background:rgba(0,0,0,0.1);">${cellContent}</td>`;
        });
        trData.innerHTML = html;
        tbody.appendChild(trData);
    };

    // [섹션 1] 도로시설
    renderSectionHeader('🏗️ 도로시설 (Road Facilities)');
    renderDirectionalRow('차로수 현황 (기본A/B)', 'laneCount', 'lane');
    renderDirectionalRow('횡단보도 및 보조 시설', 'cwFacility', 'facility');

    // [섹션 2] 신호운영
    renderSectionHeader('🚦 신호운영 (Signal Operations)');
    renderDirectionalRow('보행 신호 운영', 'pedOps', 'pedOps');
    renderDirectionalRow('좌회전 신호 운영', 'leftTurn', 'left');
    renderDirectionalRow('우회전 신호 운영', 'rightTurn', 'right');
    renderDirectionalRow('감응 및 기타 제어', 'actOps', 'act');
}

/* ══════════════════════════════════════════
 *  교차로 통계 테이블
 * ══════════════════════════════════════════ */
function renderJunctionStatsTable() {
    const jid = STATE.activeJid;
    const j = jid ? STATE.junctions[jid] : { controller: '-' };
    const opDetailed = j.opStatsDetailed || { directional: {}, global: {} };
    const tbody = document.getElementById('j-stats-tbody');
    if (!tbody) return;

    tbody.innerHTML = '';
    tbody.oninput = () => {
        if (typeof syncActiveJunctionData === 'function') syncActiveJunctionData();
    };

    const createGlobalChkInput = (key, label) => {
        const isChecked = (opDetailed.global && opDetailed.global[key]) ? 'checked' : '';
        return `
            <label style="display:flex; align-items:center; gap:4px; white-space:nowrap; font-size:11px; cursor:pointer; color:#95a5a6; padding:1px 4px;">
                <input type="checkbox" class="inp-op-global" data-key="${key}" ${isChecked} style="width:13px; height:13px; opacity: 0.8;">${label}
            </label>`;
    };

    const renderJStatsRow = (label, items) => {
        const tr = document.createElement('tr');
        tr.style.borderBottom = '1px solid rgba(255,255,255,0.02)';
        tr.innerHTML = `
            <td style="padding:8px 10px; background:rgba(30, 39, 46, 0.5); color:#a5b1be; font-weight:bold; border:1px solid rgba(255,255,255,0.03); width:85px;">${label}</td>
            <td style="padding:4px; border:1px solid rgba(255,255,255,0.03);">
                <div style="display:grid; grid-template-columns: repeat(5, 1fr); gap:2px;">
                    ${items.map(it => createGlobalChkInput(it[0], it[1])).join('')}
                </div>
            </td>
        `;
        tbody.appendChild(tr);
    };

    const renderJStatsTextRow = (label, value) => {
        const tr = document.createElement('tr');
        tr.style.borderBottom = '1px solid rgba(255,255,255,0.02)';
        tr.innerHTML = `
            <td style="padding:8px 10px; background:rgba(30, 39, 46, 0.5); color:#a5b1be; font-weight:bold; border:1px solid rgba(255,255,255,0.03); width:85px;">${label}</td>
            <td style="padding:4px 10px; border:1px solid rgba(255,255,255,0.03); color:var(--accent); font-size:11.5px; font-weight:bold;">${value || '-'}</td>
        `;
        tbody.appendChild(tr);
    };

    renderJStatsRow('접근로', [['app-1', '단일'], ['app-3', '3지'], ['app-4', '4지'], ['app-5', '5지'], ['app-6plus', '6지+']]);
    renderJStatsRow('보호구역', [['zone-child', '어린이'], ['zone-old', '노인'], ['zone-disabled', '장애인']]);
    renderJStatsTextRow('제어기', j.controller);
    renderJStatsRow('보행신호', [['ped-diagonal', '대각선'], ['ped-full', '동시_전일'], ['ped-time', '동시_시간'], ['ped-two', '이단'], ['ped-lag', '보행시차'], ['ped-lpi', 'LPI'], ['ped-multi', '다회보행']]);
    renderJStatsRow('점멸신호', [['flash-full', '전일'], ['flash-time', '시간'], ['flash-etc', '기타']]);
    renderJStatsRow('긴급신호', [['emg-st', '소방서'], ['emg-tr', '소방차']]);
    renderJStatsRow('기타', [['etc-r1', '운영자개입'], ['etc-r2', '예비1'], ['etc-r3', '예비2']]);
}

/** [추가] 관리청/경찰서 필터 드롭다운 동적 생성 */
function updateStatFilters() {
    const officeSel = document.getElementById('stat-office-filter');
    const policeSel = document.getElementById('stat-police-filter');
    const groupSel = document.getElementById('stat-group-filter');
    if (!officeSel || !policeSel) return;

    const junctions = Object.values(STATE.junctions || {});
    if (junctions.length === 0) return;

    const offices = [...new Set(junctions.map(j => (j.office || "").trim()).filter(Boolean))].sort();
    const polices = [...new Set(junctions.map(j => (j.police || "").trim()).filter(Boolean))].sort();

    // 갱신 로직: 데이터가 있는데 드롭다운이 아직 비어있다면(ALL만 있다면) 갱신
    if (officeSel.options.length <= 1 && offices.length > 0) {
        const currentOffice = officeSel.value;
        officeSel.innerHTML = '<option value="ALL">전체 관리청</option>';
        offices.forEach(o => {
            const opt = document.createElement('option');
            opt.value = o; opt.innerText = o;
            officeSel.appendChild(opt);
        });
        officeSel.value = offices.includes(currentOffice) ? currentOffice : 'ALL';
    }

    if (policeSel.options.length <= 1 && polices.length > 0) {
        const currentPolice = policeSel.value;
        policeSel.innerHTML = '<option value="ALL">전체 경찰서</option>';
        polices.forEach(p => {
            const opt = document.createElement('option');
            opt.value = p; opt.innerText = p;
            policeSel.appendChild(opt);
        });
        policeSel.value = polices.includes(currentPolice) ? currentPolice : 'ALL';
    }

    if (groupSel && groupSel.options.length <= 1) {
        const currentGroup = groupSel.value;
        const groups = [...new Set(junctions.map(j => (j.group !== undefined && j.group !== null && String(j.group).trim() !== '0' && String(j.group).trim() !== '-1') ? String(j.group).trim() : '').filter(Boolean))].sort((a, b) => {
            const numA = parseInt(a, 10);
            const numB = parseInt(b, 10);
            if (!isNaN(numA) && !isNaN(numB)) return numA - numB;
            return a.localeCompare(b);
        });
        if (groups.length > 0) {
            groupSel.innerHTML = '<option value="ALL">전체 그룹</option>';
            groups.forEach(g => {
                const opt = document.createElement('option');
                opt.value = g;
                const gObj = STATE.groups && STATE.groups[g];
                const gName = (gObj && gObj.name && gObj.name !== `그룹 ${g}`) ? `그룹 ${g} (${gObj.name})` : `그룹 ${g}`;
                opt.innerText = gName;
                groupSel.appendChild(opt);
            });
            groupSel.value = groups.includes(currentGroup) ? currentGroup : 'ALL';
        }
    }
}

function _syncChartPendingOverlay(canvasId, isPending) {
    const canvas = document.getElementById(canvasId);
    if (!canvas || !canvas.parentElement) return;
    let overlay = canvas.parentElement.querySelector('.stat-chart-pending-overlay');
    if (isPending) {
        if (!overlay) {
            overlay = document.createElement('div');
            overlay.className = 'stat-chart-pending-overlay';
            overlay.style.cssText = 'position:absolute; inset:0; background:rgba(15,23,42,0.78); backdrop-filter:blur(2px); display:flex; align-items:center; justify-content:center; gap:8px; color:#38bdf8; font-size:12px; font-weight:700; border-radius:8px; z-index:3;';
            overlay.innerHTML = '<span class="sigma-stat-spinner"></span><span>TOD 운영계획 연산 중...</span>';
            canvas.parentElement.appendChild(overlay);
        }
        overlay.style.display = 'flex';
    } else if (overlay) {
        overlay.style.display = 'none';
    }
}

function _syncStatsLoadingBanner(loadStatus) {
    const isComputing = !!(loadStatus && loadStatus.active);
    const hdrBadge = document.getElementById('stat-computing-header-badge');
    const banner = document.getElementById('stat-computing-banner');
    const msgEl = document.getElementById('stat-computing-msg');
    const stepsEl = document.getElementById('stat-computing-steps');

    if (hdrBadge) hdrBadge.style.display = isComputing ? 'inline-flex' : 'none';
    if (banner) banner.style.display = isComputing ? 'flex' : 'none';
    if (!isComputing) return;

    if (msgEl && loadStatus.message) {
        msgEl.textContent = loadStatus.message;
    }
    if (stepsEl) {
        const pill = (label, done) => `<span style="padding:2px 7px; border-radius:999px; font-weight:700; ${done ? 'background:rgba(16,185,129,0.18); color:#34d399; border:1px solid rgba(16,185,129,0.35);' : 'background:rgba(56,189,248,0.12); color:#38bdf8; border:1px solid rgba(56,189,248,0.3);'}">${done ? '✓' : '⋯'} ${label}</span>`;
        stepsEl.innerHTML = [
            pill('교차로', loadStatus.stage !== 'inter'),
            pill('그룹', !!loadStatus.groupsLoaded),
            pill('신호맵', !!loadStatus.mapsLoaded),
            pill('TOD계획', !!loadStatus.plansLoaded),
            pill('운영통계', !!loadStatus.statsLoaded)
        ].join('');
    }
}

/* ══════════════════════════════════════════
 *  전체 통계 렌더링
 * ══════════════════════════════════════════ */
function renderStats() {
    console.log("[Stats] renderStats called");
    try {
        if (!STATE || !STATE.junctions) return;
        const loadStatus = window.SIGMA_LOADING_STATUS || null;
        const isBgComputing = !!(loadStatus && loadStatus.active);
        const isPlanMapPending = !!(isBgComputing && (!loadStatus.mapsLoaded || !loadStatus.plansLoaded));
        const isAssetPending = !!(isBgComputing && !loadStatus.statsLoaded);
        _syncStatsLoadingBanner(loadStatus);

        // [추가] 필터 업데이트 (최초 로드 시나 데이터 변경 시 대응)
        updateStatFilters();

        let junctions = Object.values(STATE.junctions);
        if (junctions.length === 0) {
            const noDataEl = document.getElementById("stat-no-data");
            if (noDataEl) {
                noDataEl.style.display = "block";
                noDataEl.innerHTML = isBgComputing
                    ? `<div style="display:inline-flex; align-items:center; gap:8px; color:#38bdf8; font-weight:700; font-size:13px;"><span class="sigma-stat-spinner"></span> 데이터를 불러와 통계를 연산 중입니다...</div>`
                    : "데이터를 먼저 불러와주세요.";
            }
            if (document.getElementById("stat-content")) document.getElementById("stat-content").style.display = "none";
            return;
        }
    
    // [추가] 필터 적용
    const officeFilter = document.getElementById('stat-office-filter')?.value || 'ALL';
    if (officeFilter !== 'ALL') {
        junctions = junctions.filter(j => (j.office || "").trim() === officeFilter);
    }
    const policeFilter = document.getElementById('stat-police-filter')?.value || 'ALL';
    if (policeFilter !== 'ALL') {
        junctions = junctions.filter(j => (j.police || "").trim() === policeFilter);
    }
    const groupFilter = document.getElementById('stat-group-filter')?.value || 'ALL';
    if (groupFilter !== 'ALL') {
        junctions = junctions.filter(j => String(j.group || "").trim() === groupFilter);
    }

    const timeFilter = document.getElementById('stat-time-filter')?.value || 'ALL';
    window.STAT_VALID_HOURS = [];
    if (timeFilter === 'AM_PEAK') window.STAT_VALID_HOURS = [7, 8];
    else if (timeFilter === 'PM_PEAK') window.STAT_VALID_HOURS = [17, 18];
    else if (timeFilter === 'NORMAL') window.STAT_VALID_HOURS = [9, 10, 11, 12, 13, 14, 15, 16];
    else if (timeFilter === 'NIGHT') window.STAT_VALID_HOURS = [20, 21, 22, 23, 0, 1, 2, 3, 4, 5];
    else window.STAT_VALID_HOURS = Array.from({length:24}, (_, i) => i);


    const jids = junctions.map(j => j.id);
    if (document.getElementById('stat-no-data')) document.getElementById('stat-no-data').style.display = 'none';
    if (document.getElementById('stat-content')) document.getElementById('stat-content').style.display = 'block';
    
    if (document.getElementById('stat-total-count')) document.getElementById('stat-total-count').innerText = jids.length.toLocaleString();

    const totalPlans = jids.length * 10;
    let activePlansCount = 0, yeondeungCount = 0;

    junctions.forEach(j => {
        if (j.schedules) {
            j.schedules.forEach(sched => {
                if (sched && sched[0] && sched[0].h >= 0) activePlansCount++;
            });
        }
    });

    if (document.getElementById('stat-total-plans')) 
        document.getElementById('stat-total-plans').innerText = totalPlans.toLocaleString();
    if (document.getElementById('stat-active-plans')) 
        document.getElementById('stat-active-plans').innerText = activePlansCount.toLocaleString();

    // [추가] 6개 통계 타일을 위한 데이터 계산
    // [수정] 필터링된 교차로들이 속한 그룹 수만 계산
    const totalGroups = new Set(junctions.map(j => j.group).filter(g => g && g !== 0)).size;
    const civilCount = (STATE.civilData && STATE.civilData.length) ? STATE.civilData.length : 0;
    
    let totalComplexity = 0;
    let complexCount = 0;
    junctions.forEach(j => {
        if (j.signalMaps && j.signalMaps[0]) {
            const m = j.signalMaps[0];
            const movements = (m.movA ? m.movA.filter(v => v > 0).length : 0) + 
                            (m.movB ? m.movB.filter(v => v > 0).length : 0);
            // 대략적인 복잡도 산출 (이동류 수 기반)
            totalComplexity += (movements / 4); // 4지 기준 가중치
            complexCount++;
        }
    });
    const avgComplexity = complexCount > 0 ? (totalComplexity / complexCount).toFixed(1) : "0.0";

    if (document.getElementById('stat-total-groups')) 
        document.getElementById('stat-total-groups').innerText = totalGroups.toLocaleString();
    
    // [신규] 심층 통계 렌더링 호출
    renderAdvancedInsights(junctions);
    if (document.getElementById('stat-avg-complexity')) 
        document.getElementById('stat-avg-complexity').innerText = avgComplexity;
    if (document.getElementById('stat-civil-count')) 
        document.getElementById('stat-civil-count').innerText = civilCount.toLocaleString();

    const pIdx = parseInt(UI.planIdx.value) || 0;

    // 선택된 요일 인덱스
    const selectedDayIndices = Array.from(document.querySelectorAll('.stat-day-chk:checked')).map(el => parseInt(el.value));
    if (selectedDayIndices.length === 0) selectedDayIndices.push(0);
    const primaryDayIdx = selectedDayIndices[0];

    if (isPlanMapPending) {
        const avgCon = document.getElementById('stat-cycle-avg-container');
        if (avgCon) {
            avgCon.innerHTML = `<div style="padding:24px; text-align:center; color:#38bdf8; font-size:12px; font-weight:700;"><span class="sigma-stat-spinner" style="margin-right:6px;"></span>TOD 운영계획을 수신하여 시간대별 평균 주기를 연산 중입니다...</div>`;
        }
        _syncChartPendingOverlay('chart-cycle-dist', true);
        _syncChartPendingOverlay('chart-hourly-avg', true);
    } else {
        // 1. 시간대별 데이터 매트릭스 (10일 x 24시간 확장) — 교차로당 getLinkedSchedule 1회 조회 최적화
        const cycleMatrix = Array.from({ length: 10 }, () => Array(24).fill(0));
        const cycleCountMatrix = Array.from({ length: 10 }, () => Array(24).fill(0));
        const findSchedIdxFn = typeof findActiveSchedIdx === 'function' ? findActiveSchedIdx : null;

        for (let dIdx = 0; dIdx < 10; dIdx++) {
            const cRow = cycleMatrix[dIdx];
            const cntRow = cycleCountMatrix[dIdx];
            for (let jIdx = 0; jIdx < junctions.length; jIdx++) {
                const j = junctions[jIdx];
                const sched = getLinkedSchedule(j, dIdx) || (j.schedules ? j.schedules[dIdx] : null);
                const isArr = Array.isArray(sched);
                if (!isArr) continue;
                for (let h = 0; h < 24; h++) {
                    const activeIdx = findSchedIdxFn ? findSchedIdxFn(sched, h * 3600) : 0;
                    const activeSched = sched[activeIdx];
                    if (activeSched) {
                        const c = activeSched.cycle || 100;
                        if (c > 0) { cRow[h] += c; cntRow[h]++; }
                    }
                }
            }
        }

        // 테이블 렌더링 (SigmaUI 사용, 1~10번 일계획 지원 및 선택 일계획 하이라이트)
        const statRows = [];
        for (let dIdx = 0; dIdx < 10; dIdx++) {
            const isSelected = selectedDayIndices.includes(dIdx);
            const cells = [
                { 
                    content: DAY_LABELS[dIdx] || `일계획 ${dIdx + 1}`, 
                    style: `background:${isSelected ? 'rgba(56, 189, 248, 0.22)' : 'rgba(26, 188, 156, 0.08)'}; font-weight:bold; color:${isSelected ? '#38bdf8' : '#aaa'}; white-space: nowrap;` 
                }
            ];
            for (let h = 0; h < 24; h++) {
                const cnt = cycleCountMatrix[dIdx][h];
                const val = cnt > 0 ? Math.round(cycleMatrix[dIdx][h] / cnt) : '-';
                cells.push({
                    content: val,
                    style: `padding: 5px 0; color: ${val === '-' ? '#444' : (isSelected ? 'var(--accent)' : '#888')}; font-weight: ${val === '-' ? 'normal' : 'bold'}; font-size: 11px; white-space: nowrap; text-align: center;`
                });
            }
            statRows.push({ cells });
        }

        SigmaUI.renderTable('stat-cycle-avg-container', {
            tableId: 'stat-cycle-avg-table',
            className: 'sigma-table',
            style: 'font-size: 11px; table-layout: fixed; width: 1100px; min-width: 1100px;',
            head: [
                { label: '구분', style: 'width:80px; padding: 6px 4px; white-space: nowrap; text-align: center; background: rgba(30,39,46,0.8);' },
                ...Array.from({ length: 24 }, (_, i) => ({ 
                    label: i + '시', 
                    style: 'width:42px; padding: 6px 0; white-space: nowrap; text-align: center; background: rgba(30,39,46,0.5);' 
                }))
            ],
            rows: statRows
        });

        // 2. 주기 분포 계산
        const selectedHour = parseInt(document.getElementById('stat-hour-select')?.value) || 12;
        const targetSec = selectedHour * 3600;
        const cycleRangeLabels = Array.from({ length: 21 }, (_, i) => 50 + i * 10);

        const distDatasets = selectedDayIndices.map(dIdx => {
            const cycleCounts = Array(cycleRangeLabels.length).fill(0);
            for (let jIdx = 0; jIdx < junctions.length; jIdx++) {
                const j = junctions[jIdx];
                const sched = getLinkedSchedule(j, dIdx) || (j.schedules ? j.schedules[dIdx] : null);
                const activeIdx = (sched && Array.isArray(sched)) ? findActiveSchedIdx(sched, targetSec) : 0;
                const activeSched = (sched && Array.isArray(sched)) ? sched[activeIdx] : null;
                const c = activeSched ? (activeSched.cycle || 100) : 100;
                if (c >= 50 && c <= 250) {
                    const bucket = Math.round((c - 50) / 10);
                    if (bucket >= 0 && bucket < cycleCounts.length) cycleCounts[bucket]++;
                }
            }
            return { label: DAY_LABELS[dIdx], data: cycleCounts, backgroundColor: DAY_COLORS[dIdx], borderColor: 'transparent', borderWidth: 0 };
        });

        updateChart('chart-cycle-dist', 'bar', { 
            labels: cycleRangeLabels.map(l => l + 's'), 
            datasets: distDatasets 
        }, { 
            paddingBottom: 4,
            legend: { display: selectedDayIndices.length > 1 } 
        });

        // 3. 시간대별 평균 주기 그래프
        const lineDatasets = selectedDayIndices.map(dIdx => {
            const hourlyAvgs = Array(24).fill(0);
            for (let h = 0; h < 24; h++) {
                const cnt = cycleCountMatrix[dIdx][h];
                hourlyAvgs[h] = cnt > 0 ? cycleMatrix[dIdx][h] / cnt : 0;
            }
            return {
                label: DAY_LABELS[dIdx], data: hourlyAvgs, borderColor: DAY_COLORS[dIdx],
                backgroundColor: DAY_COLORS_LIGHT[dIdx], fill: selectedDayIndices.length === 1, tension: 0.3
            };
        });

        updateChart('chart-hourly-avg', 'line', {
            labels: Array(24).fill(0).map((_, i) => i + '시'),
            datasets: lineDatasets
        }, { yMin: 0, yStep: 10, legend: { display: selectedDayIndices.length > 1 } });

        _syncChartPendingOverlay('chart-cycle-dist', false);
        _syncChartPendingOverlay('chart-hourly-avg', false);
    }

    // 4. 지표 계산
    let totalMovs = 0, totalPhases = 0, validIntegrityCount = 0, totalIntegrityCount = 0, offsetDev = 0;
    junctions.forEach(j => {
        const plan = typeof getEffectiveDayPlan === "function" ? getEffectiveDayPlan(j, primaryDayIdx, pIdx) : ((j.dayPlans && j.dayPlans[primaryDayIdx]) ? j.dayPlans[primaryDayIdx][pIdx] : null);
        if (!plan) return;
        const activePhases = (plan.splitA || []).filter(s => s > 0).length;
        const activeMovs = [...new Set([...(j.movA || []), ...(j.movB || [])])].filter(m => m > 0).length;
        totalPhases += activePhases;
        totalMovs += activeMovs;
        const sumA = Array.isArray(plan.splitA) ? plan.splitA.reduce((a, b) => a + b, 0) : 0;
        const sumB = Array.isArray(plan.splitB) ? plan.splitB.reduce((a, b) => a + b, 0) : 0;
        if (sumA > 0) {
            totalIntegrityCount++;
            if (sumB === 0 || sumA === sumB) validIntegrityCount++;
        }
        offsetDev += plan.offset;
    });

    const avgCompVal = (totalMovs / (totalPhases || 1)).toFixed(2);
    if (document.getElementById('stat-avg-complexity')) document.getElementById('stat-avg-complexity').innerText = avgCompVal;

    // 6개 타일 최종 동기화
    if (document.getElementById('stat-total-groups')) 
        document.getElementById('stat-total-groups').innerText = Object.keys(STATE.groups || {}).length.toLocaleString();
    
    // [수정] 특수 보호구역 수 산출 (어린이, 노인, 장애인 보호구역 통합)
    let specialZoneCount = 0;
    junctions.forEach(j => {
        if (j.optimizerState && j.optimizerState.summary) {
            const s = j.optimizerState.summary;
            if (s['zone-child'] || s['zone-old'] || s['zone-disabled']) {
                specialZoneCount++;
            }
        }
    });
    if (document.getElementById('stat-special-zones')) 
        document.getElementById('stat-special-zones').innerText = specialZoneCount.toLocaleString();

    // 5. 운영 통계 요약 (Stats Input 탭의 모든 지표를 포함하도록 업데이트)
    // 5. 운영 통계 요약 (용어 통일 및 분류 조정)
    const summaryData = {
        facilities: [
            { key: 'form_2', label: "단일로" },
            { id: 1, label: "3지 교차로" },
            { id: 2, label: "4지 교차로" },
            { id: 3, label: "5지 교차로" },
            { id: 4, label: "6지 이상" },
            { id: 21, label: "어린이 보호구역" },
            { id: 22, label: "노인 보호구역" },
            { id: 23, label: "장애인 보호구역" },
            { id: 24, label: "대각선 횡단" },
            { id: 25, label: "이단 횡단" },
            { id: 26, label: "교통섬" },
            { id: 31, label: "잔여_적색" },
            { id: 32, label: "잔여_녹색" },
            { id: 33, label: "보조등_좌" },
            { id: 34, label: "보조등_우" },
            { id: 35, label: "바닥신호" }
        ],
        operations: [
            { id: 41, label: "보호 좌회전" },
            { id: 42, label: "비보호 좌회전" },
            { id: 43, label: "PPLT" },
            { id: 44, label: "PDLT" },
            { id: 45, label: "직좌 동시신호" },
            { id: 51, label: "우회전 전용신호" },
            { id: 52, label: "우회전 도류화" },
            { id: 61, label: "보행조기" },
            { id: 62, label: "LPI" },
            { id: 63, label: "0.7m/s" },
            { id: 64, label: "보행연장" },
            { id: 65, label: "다회보행" },
            { id: 66, label: "동시보행" },
            { id: 67, label: "자동연장" },
            { id: 68, label: "보행시차" },
            { id: 12, label: "항시/전일 점멸" },
            { id: 13, label: "시간제 점멸" }
        ]
    };

    const counts = {};
    const controllerCounts = {};
    const assetLists = {};
    const makeAssetEntry = (j, detailText) => ({
        id: j.id,
        name: j.name || j.id,
        group: j.group && j.group !== 0 && j.group !== '0' ? String(j.group) : '-',
        office: j.office || '-',
        police: j.police || '-',
        detail: detailText || (j.controller || '-')
    });

    junctions.forEach(j => {
        const stats = j.opStats || [];
        
        if (j.controller) {
            const c = (j.controller || "").trim();
            if (c) {
                controllerCounts[c] = (controllerCounts[c] || 0) + 1;
                const ctrlKey = `ctrl:${c}`;
                if (!assetLists[ctrlKey]) assetLists[ctrlKey] = [];
                assetLists[ctrlKey].push(makeAssetEntry(j, c));
            }
        }

        // 단일로 판정 (접근로 2개 활성화)
        const activeApproachCount = [...(j.movA || []), ...(j.movB || [])].filter(m => m > 0).length;
        const isSingleRoad = (activeApproachCount === 2);

        summaryData.facilities.forEach(item => {
            if (!counts[item.label]) counts[item.label] = 0;
            const matched = item.key === 'form_2' ? isSingleRoad : (item.id !== undefined && !!stats[item.id]);
            if (matched) {
                counts[item.label]++;
                const key = `fac:${item.label}`;
                if (!assetLists[key]) assetLists[key] = [];
                assetLists[key].push(makeAssetEntry(j, item.label));
            }
        });

        summaryData.operations.forEach(item => {
            if (!counts[item.label]) counts[item.label] = 0;
            if (item.id !== undefined && stats[item.id]) {
                counts[item.label]++;
                const key = `op:${item.label}`;
                if (!assetLists[key]) assetLists[key] = [];
                assetLists[key].push(makeAssetEntry(j, item.label));
            }
        });
    });

    window.LATEST_ASSET_LISTS = {};
    let assetKeyIdx = 0;
    const registerAssetMeta = (key, title, color, categoryLabel) => {
        const token = `asset_${assetKeyIdx++}`;
        window.LATEST_ASSET_LISTS[token] = {
            title,
            category: categoryLabel,
            color,
            items: assetLists[key] || []
        };
        return token;
    };

    const renderGroup = (title, items, color, prefix, pending = false) => `
        <div style="margin-bottom:12px;">
            <div style="font-size:11px; color:${color}; font-weight:bold; margin-bottom:6px; border-bottom:2px solid ${color}33; padding-bottom:2px;">${title}</div>
            <div style="display:grid; grid-template-columns: 1fr 1fr; column-gap: 15px;">
                ${items.map(item => {
                    const token = registerAssetMeta(`${prefix}:${item.label}`, item.label, color, title);
                    const cnt = counts[item.label] || 0;
                    const valHtml = pending
                        ? `<span style="color:#38bdf8; font-size:10px; font-weight:700; margin-left:8px; white-space:nowrap;">연산중...</span>`
                        : `<span style="font-weight:bold; color:${cnt > 0 ? '#fff' : '#64748b'}; font-size:11px; margin-left:8px; white-space:nowrap;">${cnt}<small style="font-weight:normal; color:#666; font-size:9.5px; margin-left:2px;">개 ▸</small></span>`;
                    return `
                    <div ${pending ? '' : `onclick="if(typeof showAssetListDetail==='function') showAssetListDetail('${token}')"`} title="${pending ? '통계 데이터 연산 중입니다' : `클릭하여 '${item.label}' 해당 교차로 목록 보기`}"
                         style="display:flex; justify-content:space-between; border-bottom:1px solid rgba(255,255,255,0.04); padding:4px 4px; align-items:center; cursor:${pending ? 'wait' : 'pointer'}; border-radius:3px; transition:background 0.15s;"
                         ${pending ? '' : `onmouseover="this.style.background='rgba(255,255,255,0.06)'" onmouseout="this.style.background='transparent'"`}>
                        <span style="color:#bbb; font-size:10.5px; white-space:nowrap; overflow:hidden; text-overflow:ellipsis;" title="${item.label}">${item.label}</span>
                        ${valHtml}
                    </div>`;
                }).join('')}
            </div>
        </div>
    `;

    const renderControllerSummary = (cCounts) => {
        const items = Object.entries(cCounts).sort((a, b) => b[1] - a[1]);
        if (items.length === 0) return '';
        return `
            <div style="margin-bottom:10px;">
                <div style="font-size:11px; color:#3498db; font-weight:bold; margin-bottom:6px; border-bottom:2px solid rgba(52,152,219,0.2); padding-bottom:2px;">🤖 제어기 현황 (Controllers)</div>
                <div style="display:grid; grid-template-columns: 1fr 1fr; column-gap: 15px;">
                    ${items.map(([label, count]) => {
                        const token = registerAssetMeta(`ctrl:${label}`, `제어기: ${label}`, '#3498db', '🤖 제어기 현황 (Controllers)');
                        return `
                        <div onclick="if(typeof showAssetListDetail==='function') showAssetListDetail('${token}')" title="클릭하여 '${label}' 제어기 교차로 목록 보기"
                             style="display:flex; justify-content:space-between; border-bottom:1px solid rgba(255,255,255,0.04); padding:4px 4px; cursor:pointer; border-radius:3px; transition:background 0.15s;"
                             onmouseover="this.style.background='rgba(255,255,255,0.06)'" onmouseout="this.style.background='transparent'">
                            <span style="color:#bbb; font-size:10.5px;">${label}</span>
                            <span style="font-weight:bold; color:#fff; font-size:11px; white-space:nowrap;">${count}<small style="font-weight:normal; color:#666; font-size:9.5px; margin-left:2px;">개 ▸</small></span>
                        </div>`;
                    }).join('')}
                </div>
            </div>
        `;
    };

    document.getElementById('stat-op-summary').innerHTML = `
        ${renderGroup('🏗️ 도로시설 (Road Facilities)', summaryData.facilities, '#00d4ff', 'fac', isAssetPending)}
        ${renderGroup('🚦 신호운영 (Signal Operations)', summaryData.operations, '#2ecc71', 'op', isAssetPending)}
        ${renderControllerSummary(controllerCounts)}
    `;

    // 대시보드 동기화 (오버레이가 열려 있는 경우)
    if (typeof updateDashboardStats === 'function') {
        updateDashboardStats();
    }
    } catch (error) {
        console.error("[Stats] renderStats error:", error);
    }
}

/* ══════════════════════════════════════════
 *  Chart.js 래퍼
 * ══════════════════════════════════════════ */
function updateChart(id, type, data, axisOpts) {
    axisOpts = axisOpts || {};
    if (charts[id]) { try { charts[id].destroy(); } catch(e){} }
    const canvas = document.getElementById(id);
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    charts[id] = new Chart(ctx, {
        type: type,
        data: data,
        options: {
            responsive: true,
            maintainAspectRatio: false,
            layout: {
                padding: {
                    top: 4,
                    bottom: axisOpts.paddingBottom !== undefined ? axisOpts.paddingBottom : 4,
                    left: 2,
                    right: 6
                }
            },
            plugins: {
                legend: {
                    display: axisOpts.legend?.display || false,
                    labels: { color: '#ccc', font: { size: 10 }, boxWidth: 10, padding: 8 }
                },
                tooltip: {
                    padding: 8,
                    cornerRadius: 6,
                    titleFont: { size: 11, weight: 'bold' },
                    bodyFont: { size: 11 }
                }
            },
            scales: {
                y: {
                    beginAtZero: axisOpts.yMin === 0,
                    min: axisOpts.yMin !== undefined ? axisOpts.yMin : undefined,
                    max: axisOpts.yMax !== undefined ? axisOpts.yMax : undefined,
                    grid: { color: 'rgba(255, 255, 255, 0.06)' },
                    ticks: {
                        color: '#94a3b8',
                        font: { size: 10 },
                        stepSize: axisOpts.yStep !== undefined ? axisOpts.yStep : undefined
                    }
                },
                x: {
                    grid: { display: false },
                    ticks: {
                        color: '#94a3b8',
                        font: { size: 9 },
                        maxRotation: 45,
                        minRotation: 0,
                        autoSkip: true,
                        maxTicksLimit: 22
                    }
                }
            }
        }
    });
}

/* ══════════════════════════════════════════
 *  sigma_stats.csv 저장 / 불러오기
 * ══════════════════════════════════════════ */

const STATS_DIRS = ['N', 'E', 'S', 'W', 'NE', 'SE', 'SW', 'NW'];
const STATS_PLAN_TYPES = ['일반'];

/** 교차로 전역(Global) Boolean 필드: opt_junctionState 기반 */
const STATS_GLOBAL_MAP = [
    { csv: 'FlashGreen',  key: 'flash',      val: '항시녹색'  },
    { csv: 'FlashAll',    key: 'flash',      val: '항시점멸'  },
    { csv: 'FlashTimed',  key: 'flash',      val: '시간제점멸' },
    { csv: 'EmgFireSt',   key: 'emgFireSt',  val: null },
    { csv: 'EmgFireTr',   key: 'emgFireTr',  val: null },
    { csv: 'EtcOper',     key: 'etcOper',    val: null },
    { csv: 'EtcSpare1',   key: 'etcSpare1',  val: null },
];

const STATS_BOOL_MAP = [
    { csv: 'ZoneChild',     path: 'top', key: 'children'      },
    { csv: 'ZoneOld',       path: 'top', key: 'elderly'        },
    { csv: 'ZoneDis',       path: 'top', key: 'disabled'       },
    { csv: 'cwDiag',        path: 'top', key: 'diagonal'       },
    { csv: 'cwTwo',         path: 'top', key: 'twoStage'       },
    { csv: 'cwIsland',      path: 'top', key: 'trafficIsland'  },
    { csv: 'ResRed',        path: 'op',  key: 'residRed'       },
    { csv: 'ResGreen',      path: 'op',  key: 'residGreen'     },
    { csv: 'AuxLeft',       path: 'op',  key: 'auxA'           },
    { csv: 'AuxRight',      path: 'op',  key: 'auxB'           },
    { csv: 'FloorSignal',   path: 'op',  key: 'floorSig'       },
    { csv: 'leftProt',      path: 'op',  key: 'leftProt'       },
    { csv: 'leftPerm',      path: 'op',  key: 'leftUnprot'     },
    { csv: 'leftPplt',      path: 'op',  key: 'leftPplt'       },
    { csv: 'leftPdlt',      path: 'op',  key: 'leftPdlt'       },
    { csv: 'leftST',        path: 'op',  key: 'leftTurnSimul'  },
    { csv: 'Leadlag',       path: 'op',  key: 'leftLeadLag'    },
    { csv: 'UtSig',         path: 'op',  key: 'uTurnSig'       },
    { csv: 'rightSig',      path: 'op',  key: 'rightOnly'      },
    { csv: 'channelSig',    path: 'op',  key: 'rightChannel'   },
    { csv: 'PedEarly',      path: 'op',  key: 'pedEarly'       },
    { csv: 'pedLpi',        path: 'op',  key: 'pedLpi'         },
    { csv: 'pedSpd07',      path: 'op',  key: 'spd07'          },
    { csv: 'PedExtend',     path: 'op',  key: 'pedExt'         },
    { csv: 'pedMulti',      path: 'op',  key: 'pedMulti'       },
    { csv: 'PedSync',       path: 'op',  key: 'pedSimul'       },
    { csv: 'PedAutoExtend', path: 'op',  key: 'autoExt'        },
    { csv: 'pedLag',        path: 'op',  key: 'pedLagActive'   },
];

const STATS_CSV_HEADERS = [
    'ID', 'Seq', 'PlanType',
    ...STATS_GLOBAL_MAP.map(m => m.csv),
    'lane_N', 'lane_E', 'lane_S', 'lane_W', 'lane_NE', 'lane_SE', 'lane_SW', 'lane_NW',
    ...STATS_BOOL_MAP.map(m => m.csv)
];

let _statsFileName = 'sigma_stats.csv';

const STATS_TYPE_KEYS = ['C','U','LU','L','LT','T','TR','R','R_D','CW','CW_D','SPD','CW_L'];

function _serializeLaneCell(dirState) {
    if (!dirState) return '';
    const act = dirState.active ? 1 : 0;
    const aVals = STATS_TYPE_KEYS.map(k => (dirState.A ? (dirState.A[k] ?? 0) : 0)).join(',');
    const bVals = STATS_TYPE_KEYS.map(k => (dirState.B ? (dirState.B[k] ?? 0) : 0)).join(',');
    let mBlock = '';
    const lm = dirState.laneMatrix;
    if (lm && Array.isArray(lm.movements)) {
        const masks = [];
        for (let i = 0; i < 7; i++) {
            const m = lm.movements[i] || {};
            masks.push((m.u ? 1 : 0) | (m.l ? 2 : 0) | (m.t ? 4 : 0) | (m.r ? 8 : 0));
        }
        const ch = lm.channelization || {};
        const chParts = [
            ch.uTurnAuxEnabled ? 1 : 0, Number(ch.uTurnAuxLength || 0),
            ch.rightTurnAuxEnabled ? 1 : 0, Number(ch.rightTurnAuxLanes || 0), Number(ch.rightTurnAuxLength || 0),
            ch.hasIsland ? 1 : 0, Number(ch.islandPocketLength || 0)
        ];
        mBlock = `|M:${lm.lanes || 1};${masks.join(',')};${chParts.join(',')}`;
    }
    let pBlock = '';
    if (dirState.op && (dirState.op.pedPushBtn || (dirState.op.act && dirState.op.act.ped && dirState.op.act.ped.sType > 0 && dirState.op.act.ped.sType !== 'none'))) {
        pBlock = '|P:1';
    }
    const zBlock = dirState.adjacent ? '|Z:1' : '';
    return `act:${act}|A:${aVals}|B:${bVals}${mBlock}${pBlock}${zBlock}`;
}

function _deserializeLaneCell(cellVal) {
    if (!cellVal) return null;
    const parts = cellVal.split('|');
    const act = (parts[0] || '').split(':')[1] === '1';
    const parseBlock = prefix => {
        const prefixColon = prefix + ':';
        let part = null;
        for (let i = 0; i < parts.length; i++) {
            if (parts[i].startsWith(prefixColon)) {
                part = parts[i];
                break;
            }
        }
        if (!part) return {};
        const vals = part.substring(prefixColon.length).split(',');
        const obj = {};
        for (let i = 0; i < STATS_TYPE_KEYS.length; i++) {
            obj[STATS_TYPE_KEYS[i]] = parseFloat(vals[i]) || 0;
        }
        return obj;
    };
    let laneMatrix = null;
    const mPart = parts.find(p => p.startsWith('M:'));
    if (mPart) {
        const segs = mPart.substring(2).split(';');
        const lanes = Math.max(1, Math.min(7, parseInt(segs[0], 10) || 1));
        const masks = (segs[1] || '').split(',').map(v => parseInt(v, 10) || 0);
        const movements = Array.from({ length: 7 }, (_, i) => {
            const mask = masks[i] || 0;
            return { u: !!(mask & 1), l: !!(mask & 2), t: !!(mask & 4), r: !!(mask & 8) };
        });
        const chV = (segs[2] || '').split(',').map(v => parseFloat(v) || 0);
        laneMatrix = {
            lanes,
            movements,
            channelization: {
                uTurnAuxEnabled: !!chV[0],
                uTurnAuxLength: chV[1] || 0,
                rightTurnAuxEnabled: !!chV[2],
                rightTurnAuxLanes: Math.round(chV[3] || 0),
                rightTurnAuxLength: chV[4] || 0,
                hasIsland: !!chV[5],
                islandPocketLength: chV[6] || 0
            }
        };
    }
    const pPart = parts.find(p => p.startsWith('P:'));
    const pedPushBtn = pPart ? (pPart.substring(2) === '1') : false;
    const zPart = parts.find(p => p.startsWith('Z:'));
    const adjacent = zPart ? (zPart.substring(2) === '1') : false;
    return { active: act, A: parseBlock('A'), B: parseBlock('B'), laneMatrix, pedPushBtn, adjacent };
}

function _junctionsToStatsRows() {
    const rows = [];
    const junctions = (typeof STATE !== 'undefined') ? STATE.junctions : {};
    Object.values(junctions).forEach(j => {
        const optState = j.optimizerState;
        // summary(점멸/긴급) 정보: optimizerState.summary 또는 opt_junctionState 참조
        const summary = (optState && optState.summary) ? optState.summary : {};
        const flashList = summary.flash || [];

        const row = {
            ID: j.id || '',
            Seq: j.seq || '',
            PlanType: '일반'
        };

        // [전역 Boolean 필드] 점멸/긴급/기타
        STATS_GLOBAL_MAP.forEach(mapping => {
            if (mapping.val !== null) {
                // flash 배열에 val 포함 여부
                row[mapping.csv] = flashList.includes(mapping.val) ? '1' : '0';
            } else {
                row[mapping.csv] = summary[mapping.key] ? '1' : '0';
            }
        });

        // [방향별 차로 필드]
        STATS_DIRS.forEach(dir => {
            row[`lane_${dir}`] = optState ? _serializeLaneCell(optState[dir]) : '';
        });

        // [방향별 Boolean 통계 필드]
        STATS_BOOL_MAP.forEach(mapping => {
            if (!optState) { row[mapping.csv] = ''; return; }
            const active = STATS_DIRS.filter(dir => {
                const s = optState[dir];
                if (!s || !s.active) return false;
                const val = mapping.path === 'top' ? s[mapping.key] : (s.op ? s.op[mapping.key] : false);
                return !!val;
            });
            row[mapping.csv] = active.join(';');
        });

        rows.push(row);
    });
    return rows;
}

function _rowsToCsvString(rows) {
    const esc = v => '"' + String(v ?? '').replace(/"/g, '""') + '"';
    const header = STATS_CSV_HEADERS.map(esc).join(',');
    const body = rows.map(r => STATS_CSV_HEADERS.map(h => esc(r[h] ?? '')).join(',')).join('\n');
    return header + '\n' + body;
}

function _loadStatsCsv(csvText) {
    const text = csvText.replace(/^\uFEFF/, '');
    const lines = text.split(/\r?\n/).filter(l => l.trim());
    if (lines.length < 2) return;
    const headers = _parseCsvLine(lines[0]);
    
    // [최적화] 인덱스를 미리 계산하여 매 반복마다 row 객체를 생성하지 않도록 함
    const idIdx = headers.indexOf('ID');
    const globalIndices = STATS_GLOBAL_MAP.map(m => ({ mapping: m, idx: headers.indexOf(m.csv) }));
    const laneIndices = STATS_DIRS.map(dir => ({ dir: dir, idx: headers.indexOf('lane_' + dir) }));
    const boolIndices = STATS_BOOL_MAP.map(m => ({ mapping: m, idx: headers.indexOf(m.csv) }));

    for (let i = 1; i < lines.length; i++) {
        const vals = _parseCsvLine(lines[i]);
        if (vals.length < 3) continue;
        
        const jid = vals[idIdx];
        const j = (typeof STATE !== 'undefined') ? STATE.junctions[jid] : null;
        if (!j) continue;
        if (!j.optimizerState) j.optimizerState = {};
        if (!j.optimizerState.summary) j.optimizerState.summary = {};

        const flashList = [];
        for (let g = 0; g < globalIndices.length; g++) {
            const { mapping, idx } = globalIndices[g];
            const isOn = vals[idx] === '1';
            if (mapping.val !== null) {
                if (isOn) flashList.push(mapping.val);
            } else {
                j.optimizerState.summary[mapping.key] = isOn;
            }
        }
        j.optimizerState.summary.flash = flashList;

        for (let l = 0; l < laneIndices.length; l++) {
            const { dir, idx } = laneIndices[l];
            const cellVal = vals[idx];
            if (!cellVal) continue;
            
            const parsed = _deserializeLaneCell(cellVal);
            if (parsed) {
                if (!j.optimizerState[dir]) j.optimizerState[dir] = {};
                j.optimizerState[dir].active = parsed.active;
                if (!j.optimizerState[dir].A) j.optimizerState[dir].A = {};
                if (!j.optimizerState[dir].B) j.optimizerState[dir].B = {};
                Object.assign(j.optimizerState[dir].A, parsed.A);
                Object.assign(j.optimizerState[dir].B, parsed.B);
                if (parsed.laneMatrix) {
                    j.optimizerState[dir].laneMatrix = parsed.laneMatrix;
                }
                if (!j.optimizerState[dir].op) j.optimizerState[dir].op = {};
                j.optimizerState[dir].op.pedPushBtn = !!parsed.pedPushBtn;
                j.optimizerState[dir].adjacent = !!parsed.adjacent;
            }
        }

        for (let b = 0; b < boolIndices.length; b++) {
            const { mapping, idx } = boolIndices[b];
            if (idx === -1) continue;
            const cellVal = vals[idx] || '';
            const activeDirs = cellVal ? cellVal.split(';') : [];
            const dirMap = {};
            for (let k = 0; k < activeDirs.length; k++) {
                if (activeDirs[k]) dirMap[activeDirs[k]] = true;
            }
            for (let d = 0; d < STATS_DIRS.length; d++) {
                const dir = STATS_DIRS[d];
                if (!j.optimizerState[dir]) j.optimizerState[dir] = {};
                const hasDir = !!dirMap[dir];
                if (mapping.path === 'top') {
                    j.optimizerState[dir][mapping.key] = hasDir;
                } else {
                    if (!j.optimizerState[dir].op) j.optimizerState[dir].op = {};
                    j.optimizerState[dir].op[mapping.key] = hasDir;
                }
            }
        }
    }
    if (typeof loadOptStateFromJunction === 'function' && typeof STATE !== 'undefined' && STATE.activeJid && STATE.junctions && STATE.junctions[STATE.activeJid]) {
        loadOptStateFromJunction(STATE.junctions[STATE.activeJid]);
        const detailModal = document.getElementById('detail-modal');
        if (detailModal && detailModal.style.display !== 'none' && typeof KHCM !== 'undefined' && typeof KHCM.mountToOverlay === 'function') {
            KHCM.mountToOverlay(STATE.activeJid);
        }
    }
}

function _parseCsvLine(line) {
    const result = [];
    let i = 0;
    const len = line.length;
    while (i < len) {
        while (i < len && line[i] === ' ') i++;
        if (i >= len) {
            result.push("");
            break;
        }
        if (line[i] === '"') {
            let j = i + 1;
            while (j < len) {
                if (line[j] === '"') {
                    if (j + 1 < len && line[j + 1] === '"') {
                        j += 2;
                    } else {
                        break;
                    }
                } else {
                    j++;
                }
            }
            let val = line.substring(i + 1, j).replace(/""/g, '"');
            result.push(val);
            i = j + 1;
            while (i < len && line[i] !== ',') i++;
            i++;
        } else {
            let j = line.indexOf(',', i);
            if (j === -1) {
                result.push(line.substring(i).trim());
                break;
            } else {
                result.push(line.substring(i, j).trim());
                i = j + 1;
            }
        }
    }
    if (len > 0 && line[len - 1] === ',') {
        result.push("");
    }
    return result;
}

function generateStatsCSV() {
    const rows = _junctionsToStatsRows();
    if (rows.length === 0) return "";
    return _rowsToCsvString(rows);
}

function generateSingleJunctionStatsCSV(jid) {
    const j = STATE.junctions[jid];
    if (!j) return "";
    const optState = j.optimizerState;
    const summary = (optState && optState.summary) ? optState.summary : {};
    const flashList = summary.flash || [];

    const row = {
        ID: j.id || '',
        Seq: j.seq || '',
        PlanType: '일반'
    };

    STATS_GLOBAL_MAP.forEach(mapping => {
        if (mapping.val !== null) {
            row[mapping.csv] = flashList.includes(mapping.val) ? '1' : '0';
        } else {
            row[mapping.csv] = summary[mapping.key] ? '1' : '0';
        }
    });

    STATS_DIRS.forEach(dir => {
        row[`lane_${dir}`] = optState ? _serializeLaneCell(optState[dir]) : '';
    });

    STATS_BOOL_MAP.forEach(mapping => {
        if (!optState) { row[mapping.csv] = ''; return; }
        const active = STATS_DIRS.filter(dir => {
            const s = optState[dir];
            if (!s || !s.active) return false;
            const val = mapping.path === 'top' ? s[mapping.key] : (s.op ? s.op[mapping.key] : false);
            return !!val;
        });
        row[mapping.csv] = active.join(';');
    });

    const esc = v => '"' + String(v ?? '').replace(/"/g, '""') + '"';
    const header = STATS_CSV_HEADERS.map(esc).join(',');
    const body = STATS_CSV_HEADERS.map(h => esc(row[h] ?? '')).join(',');
    return header + '\n' + body;
}

window.generateStatsCSV = generateStatsCSV;
window.generateSingleJunctionStatsCSV = generateSingleJunctionStatsCSV;
window.processStatsCSV = _loadStatsCsv; // 통합 DB 로더 연동용 노출


/* ══════════════════════════════════════════
 *  심층 통계 및 인사이트 (Advanced Insights)
 * ══════════════════════════════════════════ */
function renderAdvancedInsights(junctions, noRender = false) {
    const container = document.getElementById('stat-unified-dashboard');
    if (!container) return;
    if (!junctions || junctions.length === 0) {
        container.innerHTML = '<div class="text-dim text-center p-20" style="grid-column: 1 / -1;">데이터가 없습니다.</div>';
        return;
    }

    
    window.LATEST_INSIGHT_DYNAMIC = {
        totalJunctions: junctions ? junctions.length : 0,
        coordinatedJunctions: 0,
        numGroups: 0,
        hasSignalMapCount: 0,
        pedWaitJunctionCount: 0,
        maxGroupNodes: 0,
        maxGroupName: '',
        top5Groups: [],
        clearanceAnomalies: [],
        worstPedJunctions: [],
        balanceWorst: []
    };
    let html = '<div class="ambient-aurora"></div>';

    // --- 통계 집계 변수 ---
    const totalJunctions = junctions.length;
    
    // 심층 통계
    let totalMainSplit = 0, totalCycle = 0, mainPhaseCount = 0;
    let totalPhases = 0, maxPhases = 0, ptPhaseCount = 0, hasSignalMapCount = 0;
    let maxPedWaitTime = 0, sumPedWaitTime = 0, pedWaitJunctionCount = 0;
    let shortYellowCount = 0, longAllRedCount = 0;
    let highCycleCount = 0, flashOpCount = 0;

    // 거시 지표
    let coordinatedJunctions = 0;
    const groupCounts = {};
    const groupMembersMap = {};
    const cycleCounts = {};
    const junctionMaxCycles = [];

    // [신규] 통계별 해당 교차로/그룹 전체 목록 수집기 (!noRender일 때만 대시보드 전역에 반영)
    const makeListItem = (j, detail, sortVal = 0) => ({
        id: j.id,
        name: j.name || j.id,
        group: j.group && j.group !== 0 && j.group !== '0' ? String(j.group) : '-',
        office: j.office || '-',
        police: j.police || '-',
        detail: detail || '-',
        sortVal
    });
    const insightLists = !noRender ? {
        basic_total: [],
        basic_yeondeung: [],
        macro_avg_cycle: [],
        macro_max_cycle: [],
        macro_cycle: [],
        macro_coord: [],
        macro_scale: [],
        macro_max_scale: [],
        micro_high_cycle: [],
        micro_flash: [],
        micro_balance: [],
        micro_balance_intact: [],
        move_left_prot: [],
        move_left_unprot: [],
        move_pplt: [],
        move_diagonal: [],
        move_right_sig: [],
        move_lpi: [],
        micro_ped: [],
        micro_clearance: []
    } : null;
    const junctionCycleTracks = !noRender ? [] : null;

    // 기본 지표 (이전의 stat-summary-grid 대체용)
    let activePlansCount = 0, yeondeungCount = 0;
    let validIntegrityCount = 0, totalIntegrityCount = 0;

    junctions.forEach(j => {
        if (insightLists) insightLists.basic_total.push(makeListItem(j, j.controller || '표준형'));
        if (j.name && j.name.includes("연등")) {
            yeondeungCount++;
            if (insightLists) insightLists.basic_yeondeung.push(makeListItem(j, j.group && j.group !== 0 && j.group !== '0' ? `그룹 ${j.group}` : '단독 연등'));
        }
        let hasValidPlan = false;
        if (j.dayPlans && j.dayPlans[0]) {
            hasValidPlan = j.dayPlans[0].some(dp => dp && dp.splitA && dp.splitA.some(v => v > 0));
        }

        if (hasValidPlan && j.schedules) {
            j.schedules.forEach(sched => {
                if (sched && sched[0] && sched[0].h >= 0) activePlansCount++;
            });
        }

        if (j.group && j.group !== 0 && j.group !== '0') {
            groupCounts[j.group] = (groupCounts[j.group] || 0) + 1;
            if (!groupMembersMap[j.group]) groupMembersMap[j.group] = [];
            groupMembersMap[j.group].push(j);
        }

        const sm = j.signalMaps && j.signalMaps[0] ? j.signalMaps[0] : null;
        const sched = j.schedules && j.schedules[0] ? j.schedules[0] : null;
        
        let maxCycleForJ = 0;
        let jDpSum = 0, jDpCount = 0;
        let jMainSplit = 0, jCycleSum = 0, jMainPhaseCount = 0;
        let jValidIntegrity = 0, jTotalIntegrity = 0;
        let jPhases = 0, jPhasesCount = 0;
        let jHasPT = false;
        let aStr = [];
        let hasAnomaly = false;
        let sumAWorst = 0, sumBWorst = 0;
        const jCycleSet = !noRender ? new Set() : null;

        if (sched && hasValidPlan && sm) {
            for (let h of window.STAT_VALID_HOURS) {
                const sec = h * 3600;
                const activeIdx = typeof findActiveSchedIdx === 'function' ? findActiveSchedIdx(sched, sec) : 0;
                const activeSched = sched[activeIdx];
                if (activeSched && activeSched.cycle > 0) {
                    cycleCounts[activeSched.cycle] = (cycleCounts[activeSched.cycle] || 0) + 1;
                    if (jCycleSet) jCycleSet.add(Number(activeSched.cycle));
                    if (Number(activeSched.cycle) > maxCycleForJ) maxCycleForJ = Number(activeSched.cycle);
                    
                    const tpIdx = activeSched.sIdx !== undefined ? activeSched.sIdx : ((activeSched.idx || 1) - 1);
                    const activeDPlan = typeof getEffectiveDayPlan === "function" ? getEffectiveDayPlan(j, 0, tpIdx) : (j.dayPlans && j.dayPlans[0] && j.dayPlans[0][tpIdx] ? j.dayPlans[0][tpIdx] : null);

                    // Always add cycle sum even if activeDPlan doesn't exist
                    jCycleSum += activeSched.cycle || (activeDPlan && activeDPlan.cycle) || 0;
                    jMainPhaseCount++;

                    if (activeDPlan) {
                        const mainA = (activeDPlan.splitA && activeDPlan.splitA[0]) || 0;
                        const mainB = (activeDPlan.splitB && activeDPlan.splitB[0]) || (activeDPlan.splitA && activeDPlan.splitA[1]) || 0; 
                        if (mainA > 0 || mainB > 0) {
                            jMainSplit += (mainA + mainB);
                        }
                        
                        const sumA = activeDPlan.splitA ? activeDPlan.splitA.reduce((a,b)=>a+b, 0) : 0;
                        const sumB = activeDPlan.splitB ? activeDPlan.splitB.reduce((a,b)=>a+b, 0) : 0;
                        if (sumA > 0) {
                            jTotalIntegrity++;
                            if (sumB === 0 || sumA === sumB) {
                                jValidIntegrity++;
                            } else {
                                sumAWorst = sumA; sumBWorst = sumB;
                            }
                        }

                        let activePhases = 0;
                        for(let i=0; i<8; i++) {
                            if (activeDPlan.splitA && activeDPlan.splitA[i] > 0) activePhases++;
                            if (activeDPlan.splitB && activeDPlan.splitB[i] > 0) activePhases++;
                            
                            const mA = sm.movA ? sm.movA[i] : null;
                            const mB = sm.movB ? sm.movB[i] : null;
                            if ([7, 8, 9, 20, 21, 22, 23].includes(mA) || [7, 8, 9, 20, 21, 22, 23].includes(mB)) {
                                jHasPT = true;
                            }
                        }
                        if (activePhases > 0) {
                            jPhases += activePhases;
                            jPhasesCount++;
                            if (activePhases > maxPhases) maxPhases = activePhases;
                        }

                        let dpSum = 0;
                        let pedPhaseCount = 0;
                        for(let i=0; i<8; i++) {
                            if (sm.pedMovA && sm.pedMovA[i] > 0 && activeDPlan.splitA && activeDPlan.splitA[i] > 0) {
                                const g = activeDPlan.splitA[i];
                                if (activeDPlan.cycle > 0) dpSum += Math.pow(activeDPlan.cycle - g, 2) / (2 * activeDPlan.cycle);
                                pedPhaseCount++;
                            }
                            if (sm.pedMovB && sm.pedMovB[i] > 0 && activeDPlan.splitB && activeDPlan.splitB[i] > 0) {
                                const g = activeDPlan.splitB[i];
                                if (activeDPlan.cycle > 0) dpSum += Math.pow(activeDPlan.cycle - g, 2) / (2 * activeDPlan.cycle);
                                pedPhaseCount++;
                            }
                        }
                        if (pedPhaseCount > 0 && activeDPlan.cycle > 0) {
                            jDpSum += (dpSum / pedPhaseCount);
                            jDpCount++;
                        }

                        for(let i=0; i<8; i++) {
                            if (activeDPlan.splitA && activeDPlan.splitA[i] > 0) {
                                if (sm.yellowA && sm.yellowA[i] > 0 && (sm.yellowA[i] < 3 || sm.yellowA[i] >= 6)) { aStr.push(sm.yellowA[i] < 3 ? 'A황색단락' : 'A황색초과'); hasAnomaly=true; }
                            }
                            if (activeDPlan.splitB && activeDPlan.splitB[i] > 0) {
                                if (sm.yellowB && sm.yellowB[i] > 0 && (sm.yellowB[i] < 3 || sm.yellowB[i] >= 6)) { aStr.push(sm.yellowB[i] < 3 ? 'B황색단락' : 'B황색초과'); hasAnomaly=true; }
                            }
                        }
                    }
                }
            }
        }
        
        if (maxCycleForJ > 0) {
            junctionMaxCycles.push({ name: j.name || j.id, cycle: maxCycleForJ });
            if (insightLists) insightLists.macro_max_cycle.push(makeListItem(j, `최대 ${maxCycleForJ}초`, maxCycleForJ));
            if (junctionCycleTracks) junctionCycleTracks.push({ j, cycleSet: jCycleSet, maxCycle: maxCycleForJ });
        }
        
        if (jMainPhaseCount > 0) {
            const avgJCycle = jCycleSum / jMainPhaseCount;
            totalMainSplit += (jMainSplit / jMainPhaseCount);
            totalCycle += avgJCycle;
            mainPhaseCount++;
            if (insightLists) insightLists.macro_avg_cycle.push(makeListItem(j, `평균 ${avgJCycle.toFixed(1)}초 (최대 ${maxCycleForJ}초)`, avgJCycle));
        }
        
        if (jTotalIntegrity > 0) {
            totalIntegrityCount++;
            if (jValidIntegrity === jTotalIntegrity) {
                validIntegrityCount++;
                if (insightLists) insightLists.micro_balance_intact.push(makeListItem(j, 'A/B링 합계 일치'));
            } else {
                window.LATEST_INSIGHT_DYNAMIC.balanceWorst.push({ name: j.name || j.id, sumA: sumAWorst, sumB: sumBWorst });
                if (insightLists) insightLists.micro_balance.push(makeListItem(j, `A링 ${sumAWorst}초 ≠ B링 ${sumBWorst}초`, Math.abs(sumAWorst - sumBWorst)));
            }
        }

        if (jPhasesCount > 0) {
            hasSignalMapCount++;
            totalPhases += (jPhases / jPhasesCount);
        }
        
        if (jHasPT) ptPhaseCount++;

        if (jDpCount > 0) {
            const avgDp = jDpSum / jDpCount;
            sumPedWaitTime += avgDp;
            maxPedWaitTime = Math.max(maxPedWaitTime, avgDp);
            pedWaitJunctionCount++;
            window.LATEST_INSIGHT_DYNAMIC.worstPedJunctions.push({ name: j.name || j.id, val: avgDp });
            if (insightLists) {
                let jLos = 'A';
                if (avgDp > 90) jLos = 'F';
                else if (avgDp > 60) jLos = 'E';
                else if (avgDp > 45) jLos = 'D';
                else if (avgDp > 30) jLos = 'C';
                else if (avgDp >= 15) jLos = 'B';
                insightLists.micro_ped.push(makeListItem(j, `${avgDp.toFixed(1)}초 (LOS ${jLos})`, avgDp));
            }
        }

        if (hasAnomaly) {
            shortYellowCount++;
            const reasonStr = [...new Set(aStr)].join(', ');
            window.LATEST_INSIGHT_DYNAMIC.clearanceAnomalies.push(`${j.name || j.id} (${reasonStr})`);
            if (insightLists) insightLists.micro_clearance.push(makeListItem(j, reasonStr));
        }
        // [사용자 요구] 과포화 운영(고주기): 주기 180초 초과 기준
        if (maxCycleForJ > 180) {
            highCycleCount++;
            if (insightLists) insightLists.micro_high_cycle.push(makeListItem(j, `최대 ${maxCycleForJ}초`, maxCycleForJ));
        }
        if (j.flashEnable) {
            flashOpCount++;
            if (insightLists) insightLists.micro_flash.push(makeListItem(j, '심야 점멸 활성'));
        }
    });

    // [사용자 요구] 전체 망 연동화율: 그룹에 교차로가 1개인 경우 제외 (연동은 2개소 이상일 때 성립)
    let validCoordinatedJunctions = 0;
    let validGroupCount = 0;
    Object.entries(groupCounts).forEach(([gid, cnt]) => {
        if (cnt >= 2) {
            validCoordinatedJunctions += cnt;
            validGroupCount++;
            if (insightLists) {
                const mems = groupMembersMap[gid] || [];
                const gName = (STATE.groups && STATE.groups[gid] && STATE.groups[gid].name) ? STATE.groups[gid].name : `그룹 ${gid}`;
                const preview = mems.slice(0, 4).map(m => m.name || m.id).join(', ') + (mems.length > 4 ? ` 외 ${mems.length - 4}개소` : '');
                insightLists.macro_scale.push({ itemType: 'group', id: gid, name: gName, count: cnt, detail: `${cnt}개소 · ${preview}`, sortVal: cnt });
                mems.forEach(m => insightLists.macro_coord.push(makeListItem(m, `${gName} (${cnt}개소)`)));
            }
        }
    });
    coordinatedJunctions = validCoordinatedJunctions;
        
    window.LATEST_INSIGHT_DYNAMIC.coordinatedJunctions = coordinatedJunctions;
    window.LATEST_INSIGHT_DYNAMIC.hasSignalMapCount = hasSignalMapCount;
    window.LATEST_INSIGHT_DYNAMIC.pedWaitJunctionCount = pedWaitJunctionCount;
    
    window.LATEST_INSIGHT_DYNAMIC.worstPedJunctions.sort((a,b) => b.val - a.val);
    window.LATEST_INSIGHT_DYNAMIC.balanceWorst.sort((a,b) => Math.abs(b.sumA - b.sumB) - Math.abs(a.sumA - a.sumB));
    
    window.LATEST_INSIGHT_DYNAMIC.worstPedJunctions = window.LATEST_INSIGHT_DYNAMIC.worstPedJunctions.slice(0, 5);
    window.LATEST_INSIGHT_DYNAMIC.balanceWorst = window.LATEST_INSIGHT_DYNAMIC.balanceWorst.slice(0, 5);
    
    // --- 거시 지표 계산 ---
    const coordRate = totalJunctions > 0 ? ((coordinatedJunctions / totalJunctions) * 100).toFixed(1) : 0;
    const numGroups = validGroupCount;
    const avgGroupScale = numGroups > 0 ? (coordinatedJunctions / numGroups).toFixed(1) : 0;

    let baseCycle = 0, baseCycleCount = 0;
    let maxCycle = 0, sumCycle = 0, totalCycleCount = 0;
    Object.entries(cycleCounts).forEach(([c, cnt]) => {
        let cycleNum = parseInt(c, 10);
        if (cycleNum > 0) {
            if (cycleNum > maxCycle) maxCycle = cycleNum;
            sumCycle += (cycleNum * cnt);
            totalCycleCount += cnt;
        }
        if (cnt > baseCycleCount) {
            baseCycle = c;
            baseCycleCount = cnt;
        }
    });
    const avgCycle = totalCycleCount > 0 ? (sumCycle / totalCycleCount).toFixed(1) : 0;
    const baseCycleRate = totalJunctions > 0 ? ((baseCycleCount / (totalJunctions * 24)) * 100).toFixed(1) : 0;

    junctionMaxCycles.sort((a, b) => b.cycle - a.cycle);
    window.LATEST_INSIGHT_DYNAMIC.top5MaxCycles = junctionMaxCycles.slice(0, 5);
    
    // 최대 연동축 규모
    const sortedGroups = Object.entries(groupCounts).sort((a, b) => b[1] - a[1]);
    const maxGroupScale = sortedGroups.length > 0 ? sortedGroups[0][1] : 0;
    const maxGroupName = sortedGroups.length > 0 ? sortedGroups[0][0] : '';
    const top5Groups = sortedGroups.slice(0, 5);
    
    window.LATEST_INSIGHT_DYNAMIC.numGroups = numGroups; 
    window.LATEST_INSIGHT_DYNAMIC.maxGroupNodes = maxGroupScale;
    window.LATEST_INSIGHT_DYNAMIC.maxGroupName = maxGroupName;
    window.LATEST_INSIGHT_DYNAMIC.top5Groups = top5Groups;

    if (insightLists) {
        const baseCycleNum = Number(baseCycle);
        if (baseCycleNum > 0 && junctionCycleTracks) {
            junctionCycleTracks.forEach(t => {
                if (t.cycleSet.has(baseCycleNum)) {
                    insightLists.macro_cycle.push(makeListItem(t.j, `최빈 ${baseCycleNum}초 운영 (최대 ${t.maxCycle}초)`, t.maxCycle));
                }
            });
        }
        sortedGroups.forEach(([gid, cnt]) => {
            const mems = groupMembersMap[gid] || [];
            const gName = (STATE.groups && STATE.groups[gid] && STATE.groups[gid].name) ? STATE.groups[gid].name : `그룹 ${gid}`;
            const preview = mems.slice(0, 4).map(m => m.name || m.id).join(', ') + (mems.length > 4 ? ` 외 ${mems.length - 4}개소` : '');
            insightLists.macro_max_scale.push({ itemType: 'group', id: gid, name: gName, count: cnt, detail: `${cnt}개소 · ${preview}`, sortVal: cnt });
        });
        insightLists.macro_avg_cycle.sort((a, b) => b.sortVal - a.sortVal);
        insightLists.macro_max_cycle.sort((a, b) => b.sortVal - a.sortVal);
        insightLists.micro_high_cycle.sort((a, b) => b.sortVal - a.sortVal);
        insightLists.micro_balance.sort((a, b) => b.sortVal - a.sortVal);
        insightLists.micro_ped.sort((a, b) => b.sortVal - a.sortVal);
        insightLists.macro_scale.sort((a, b) => b.sortVal - a.sortVal);
    }

    // --- 심층 지표 계산 ---
    const mainRatio = (totalCycle > 0) ? ((totalMainSplit / totalCycle) * 100).toFixed(1) : 0;
    const avgPhases = (hasSignalMapCount > 0) ? (totalPhases / hasSignalMapCount).toFixed(1) : 0;
    const ptRatio = (hasSignalMapCount > 0) ? ((ptPhaseCount / hasSignalMapCount) * 100).toFixed(1) : 0;
    const highCycleRatio = totalJunctions > 0 ? ((highCycleCount / totalJunctions) * 100).toFixed(1) : 0;
    const flashOpRatio = totalJunctions > 0 ? ((flashOpCount / totalJunctions) * 100).toFixed(1) : 0;
    const avgPedWait = (pedWaitJunctionCount > 0) ? (sumPedWaitTime / pedWaitJunctionCount).toFixed(1) : 0;
    let pedLos = 'A';
    if (avgPedWait > 90) pedLos = 'F';
    else if (avgPedWait > 60) pedLos = 'E';
    else if (avgPedWait > 45) pedLos = 'D';
    else if (avgPedWait > 30) pedLos = 'C';
    else if (avgPedWait >= 15) pedLos = 'B';
    const finalBalance = totalIntegrityCount > 0 ? ((validIntegrityCount / totalIntegrityCount) * 100).toFixed(1) : 0;
    
    // --- 신규 통계: 이동류 및 보호구역 ---
    let cntLeftProt = 0, cntLeftUnprot = 0, cntPplt = 0;

    
    
    const IPD_MAP = {
        1: ['WBL'], 2: ['EBT'], 3: ['NBL'], 4: ['SBT'],
        5: ['EBL'], 6: ['WBT'], 7: ['SBL'], 8: ['NBT'],
        9: ['NEL'], 10: ['SWT'], 11: ['SEL'], 12: ['NWT'],
        13: ['SWL'], 14: ['NET'], 15: ['NWL'], 16: ['SET'],
        22: ['EBR'], 24: ['SBR'], 26: ['WBR'], 28: ['NBR'],
        30: ['SWR'], 32: ['NWR'], 34: ['NER'], 36: ['SER'],
        31: ['WBL-P'], 33: ['NBL-P'], 35: ['EBL-P'], 37: ['SBL-P'],
        39: ['NEL-P'], 41: ['SEL-P'], 43: ['SWL-P'], 45: ['NWL-P'],
        51: ['WDL'], 71: ['WDR'], 53: ['NDL'], 73: ['NDR'],
        55: ['EDL'], 75: ['EDR'], 57: ['SDL'], 77: ['SDR'],
        59: ['NEDL'], 79: ['NEDR'], 61: ['SEDL'], 81: ['SEDR'],
        63: ['SWDL'], 83: ['SWDR'], 65: ['NWDL'], 85: ['NWDR'],
        102: ['PED-S'], 104: ['PED-W'], 106: ['PED-N'], 108: ['PED-E'],
        122: ['PED-S2'], 124: ['PED-W2'], 126: ['PED-N2'], 128: ['PED-E2'],
        110: ['PED-SW'], 130: ['PED-SW2'], 114: ['PED-NE'], 134: ['PED-NE2'],
        116: ['PED-SE'], 136: ['PED-SE2'], 112: ['PED-NW'], 132: ['PED-NW2'],
        };

    let cntRightSig = 0, cntDiagonal = 0, cntLpi = 0;
    let cntChildren = 0, cntElderly = 0, cntPedEarly = 0;

    // [성능 최적화] 68,950회 signalMap 순회 시 Set/Array 생성 제거 — 제로 할당 직접 분류
    const classifyArrowStr = (a, protLefts, unprotLefts, rightDirs, flags) => {
        if (!a) return;
        if (a === 'PED-NWSE' || a === 'PED-NESW') {
            flags.hasDiagonal = true;
        } else if (a.endsWith('L')) {
            protLefts.add(a.slice(0, -1));
        } else if (a.endsWith('L-P')) {
            unprotLefts.add(a.slice(0, -3));
        } else if (a.endsWith('R')) {
            flags.hasRightSig = true;
            if (rightDirs) rightDirs.add(a);
        }
    };

    const smProtLefts = new Set();
    const smUnprotLefts = new Set();
    const flags = { hasDiagonal: false, hasRightSig: false };

    junctions.forEach(j => {
        let hasLeftProt = false, hasLeftUnprot = false, hasPplt = false;
        let hasRightSig = false, hasDiagonal = false, hasLpi = false;
        let hasChildren = false, hasElderly = false, hasPedEarly = false;
        const protDirs = insightLists ? new Set() : null;
        const unprotDirs = insightLists ? new Set() : null;
        const ppltDirs = insightLists ? new Set() : null;
        const rightDirs = insightLists ? new Set() : null;
        
        if (j.optimizerState) {
            for (const dirKey in j.optimizerState) {
                const opt = j.optimizerState[dirKey];
                if (!opt) continue;
                if (opt.children) hasChildren = true;
                if (opt.elderly) hasElderly = true;
                if (opt.op) {
                    if (opt.op.pedLpi) hasLpi = true;
                    if (opt.op.pedEarly) hasPedEarly = true;
                }
            }
        }
        
        if (j.signalMaps) {
            for (let smIdx = 0; smIdx < j.signalMaps.length; smIdx++) {
                const sm = j.signalMaps[smIdx];
                if (!sm) continue;
                smProtLefts.clear();
                smUnprotLefts.clear();
                flags.hasDiagonal = false;
                flags.hasRightSig = false;

                if (sm.ipdCustomArrows) {
                    for (const k in sm.ipdCustomArrows) {
                        const arr = sm.ipdCustomArrows[k];
                        if (Array.isArray(arr)) {
                            for (let x = 0; x < arr.length; x++) {
                                classifyArrowStr(arr[x], smProtLefts, smUnprotLefts, rightDirs, flags);
                            }
                        }
                    }
                } else {
                    const movArrays = [sm.movA, sm.movB, sm.pedMovA, sm.pedMovB];
                    for (let aIdx = 0; aIdx < 4; aIdx++) {
                        const mArr = movArrays[aIdx];
                        if (!mArr) continue;
                        for (let i = 0; i < 8; i++) {
                            const mv = mArr[i];
                            if (!mv) continue;
                            const mapped = IPD_MAP[mv];
                            if (mapped) {
                                for (let k = 0; k < mapped.length; k++) {
                                    classifyArrowStr(mapped[k], smProtLefts, smUnprotLefts, rightDirs, flags);
                                }
                            }
                        }
                    }
                }

                if (flags.hasDiagonal) hasDiagonal = true;
                if (flags.hasRightSig) hasRightSig = true;

                smProtLefts.forEach(dir => {
                    if (smUnprotLefts.has(dir)) {
                        hasPplt = true;
                        if (ppltDirs) ppltDirs.add(dir + 'L');
                    } else {
                        hasLeftProt = true;
                        if (protDirs) protDirs.add(dir + 'L');
                    }
                });
                smUnprotLefts.forEach(dir => {
                    if (!smProtLefts.has(dir)) {
                        hasLeftUnprot = true;
                        if (unprotDirs) unprotDirs.add(dir + 'L-P');
                    }
                });
            }
        }

        if (hasLeftProt) {
            cntLeftProt++;
            if (insightLists) insightLists.move_left_prot.push(makeListItem(j, [...protDirs].join(', ') || '보호 좌회전'));
        }
        if (hasLeftUnprot) {
            cntLeftUnprot++;
            if (insightLists) insightLists.move_left_unprot.push(makeListItem(j, [...unprotDirs].join(', ') || '비보호 좌회전'));
        }
        if (hasPplt) {
            cntPplt++;
            if (insightLists) insightLists.move_pplt.push(makeListItem(j, [...ppltDirs].join(', ') || 'PPLT'));
        }
        if (hasRightSig) {
            cntRightSig++;
            if (insightLists) insightLists.move_right_sig.push(makeListItem(j, [...rightDirs].join(', ') || '우회전 전용'));
        }
        if (hasDiagonal) {
            cntDiagonal++;
            if (insightLists) insightLists.move_diagonal.push(makeListItem(j, '대각선 횡단보도'));
        }
        if (hasLpi) {
            cntLpi++;
            if (insightLists) insightLists.move_lpi.push(makeListItem(j, '보행조기출발(LPI)'));
        }
        if (hasChildren) cntChildren++;
        if (hasElderly) cntElderly++;
        if (hasPedEarly) cntPedEarly++;
    });


    // --- 기본 지표 계산 ---
    const totalPlans = totalJunctions * 10;
    

    // 컴포넌트 생성 유틸
    
    
    

    
    if (noRender) {
        return {
            totalJunctions, yeondeungCount, avgCycle, maxCycle, baseCycle, baseCycleRate, coordRate, avgGroupScale, maxGroupScale,
            highCycleCount, flashOpCount, finalBalance, cntLeftProt, cntLeftUnprot, cntPplt, cntDiagonal, cntRightSig, cntLpi,
            avgPedWait, pedLos, maxPedWaitTime, shortYellowCount
        };
    }

    window.LATEST_INSIGHT_LISTS = insightLists;
    window.LATEST_INSIGHT_DYNAMIC.baseCycle = baseCycle;
    window.LATEST_INSIGHT_DYNAMIC.validIntegrityCount = validIntegrityCount;
    window.LATEST_INSIGHT_DYNAMIC.totalIntegrityCount = totalIntegrityCount;

    const loadStatus = window.SIGMA_LOADING_STATUS || null;
    const isBgComputing = !!(loadStatus && loadStatus.active);
    const isPlanMapPending = !!(isBgComputing && (!loadStatus.mapsLoaded || !loadStatus.plansLoaded));
    const isAssetPending = !!(isBgComputing && !loadStatus.statsLoaded);

    const InsightBox = (id, title, mainVal, subText, desc, icon, color, isPending = false) => {
        const randomDelay = -(Math.random() * 12).toFixed(1);
        const displayMain = isPending
            ? `<span style="font-size:15px; font-weight:800; color:#38bdf8; display:inline-flex; align-items:center; gap:6px;"><span class="sigma-stat-spinner"></span> 연산 중...</span>`
            : mainVal;
        const displaySub = isPending ? '' : subText;
        const displayDesc = isPending ? '신호/운영 데이터를 불러와 통계를 연산 중입니다...' : desc;
        const clickable = id && !isPending;
        return `
        <div class="sigma-panel insight-box" ${clickable ? `onclick="showInsightDetail('${id}')"` : ''}
             style="cursor: ${clickable ? 'pointer' : (isPending ? 'wait' : 'default')}; --box-color: ${color}; padding: 15px; margin: 0; background: rgba(0,0,0,0.3); border-left: 3px solid ${color}; border-radius: 4px; transition: background 0.2s, transform 0.15s;"
             ${clickable ? `onmouseover="this.style.background='rgba(255,255,255,0.06)'" onmouseout="this.style.background='rgba(0,0,0,0.3)'"` : ''}>
            
            <div class="insight-content">
                <div class="flex-row gap-10 align-center mb-8" style="justify-content: space-between;">
                    <div class="flex-row gap-8 align-center">
                        <span class="insight-icon" style="font-size: 20px; animation-delay: ${randomDelay}s;">${icon}</span>
                        <span class="fs-12 fw-800 text-white">${title}</span>
                    </div>
                    ${clickable ? `<span style="font-size:10px; color:#94a3b8; background:rgba(255,255,255,0.06); padding:2px 6px; border-radius:4px; white-space:nowrap;">목록 ▸</span>` : (isPending ? `<span style="font-size:10px; color:#38bdf8; background:rgba(56,189,248,0.12); padding:2px 6px; border-radius:4px; white-space:nowrap;">연산중</span>` : '')}
                </div>
                <div class="flex-row gap-8 align-end mb-8">
                    <span class="fw-900" style="font-size: 24px; color: ${color}; line-height: 1;">${displayMain}</span>
                    <span class="fs-11 text-dim" style="line-height: 1.4;">${displaySub}</span>
                </div>
                <div class="fs-11 flex-row-between" style="color: #999; line-height: 1.4;">
                    <span style="flex:1;">${displayDesc}</span>
                </div>
            </div>
        </div>
        `;
    };

    const pct = (val) => totalJunctions > 0 ? (val / totalJunctions * 100).toFixed(1) : "0.0";

    // 2. 카테고리 1: 기본 통계 및 주기
    html += `<div style="margin-bottom: 10px; padding-bottom: 5px; border-bottom: 1px solid rgba(255,255,255,0.1);">
        <span style="color: #1abc9c; font-size: 13px; font-weight: 700;">⏱️ 기본 통계 및 주기 (Basic & Cycle)</span>
    </div>`;
    html += `<div class="grid-2col gap-15 mb-15">`;
    html += InsightBox("basic_total", "총 교차로 수", `${totalJunctions.toLocaleString()}`, "개소", "데이터베이스 내 교차로 총합", "📊", "var(--accent)");
    html += InsightBox("basic_yeondeung", "연등 교차로 수", `${yeondeungCount.toLocaleString()}개소`, `(${pct(yeondeungCount)}%)`, "교차로에 제어기가 없이 다른 교차로의 제어기와 연결되어 있는 교차로를 의미해", "🔗", "#f1c40f");
    html += `</div>`;
    html += `<div class="grid-3col gap-15 mb-25">`;
    html += InsightBox("macro_avg_cycle", "평균 신호주기", `${avgCycle}초`, "", "전체 교차로의 평균 신호주기", "⏳", "#e67e22", isPlanMapPending);
    html += InsightBox("macro_max_cycle", "최대 신호주기", `${maxCycle}초`, "", "네트워크 내 가장 긴 신호주기", "📈", "#d35400", isPlanMapPending);
    html += InsightBox("macro_cycle", "최빈 신호주기", `${baseCycle}초`, `(점유율 ${baseCycleRate}%)`, "가장 많이 사용되는 신호주기 최빈값", "⏱️", "#f39c12", isPlanMapPending);
    html += `</div>`;

    // 3. 카테고리 2: 연동 및 현시
    html += `<div style="margin-bottom: 10px; padding-bottom: 5px; border-bottom: 1px solid rgba(255,255,255,0.1);">
        <span style="color: #9b59b6; font-size: 13px; font-weight: 700;">🔗 연동 및 현시 (Coordination & Phase)</span>
    </div>`;
    html += `<div class="grid-3col gap-15 mb-15">`;
    html += InsightBox("macro_coord", "전체 망 연동화율", `${coordRate}%`, `(${coordinatedJunctions}개 교차로)`, "유효 연동 그룹(2개소 이상) 소속 비율", "🌐", "#3498db");
    html += InsightBox("macro_scale", "평균 연동 규모", `${avgGroupScale}개`, `(총 ${numGroups}개 연동축)`, "1개 연동 그룹당 묶여있는 교차로 수", "📏", "#9b59b6");
    html += InsightBox("macro_max_scale", "최대 연동축 규모", `${maxGroupScale}개`, "(단일 그룹 최대 교차로 수)", "가장 길게 끊기지 않고 연동되는 거대 간선도로의 규모", "🛣️", "#e74c3c");
    html += `</div>`;
    html += `<div class="grid-3col gap-15 mb-25">`;
    html += InsightBox("micro_high_cycle", "과포화 운영 (고주기)", `${highCycleCount}개소`, `(네트워크 내 ${highCycleRatio}%)`, "최대 주기 180초 초과 운영 교차로", "🚨", "#e74c3c", isPlanMapPending);
    html += InsightBox("micro_flash", "심야 점멸 운영", `${flashOpCount}개소`, `(네트워크 내 ${flashOpRatio}%)`, "심야 시간대 황색/적색 점멸 운영 비율", "🌙", "#f1c40f");
    html += InsightBox("micro_balance", "A/B링 길이 무결성", `${finalBalance}%`, "듀얼 링(Dual-Ring) 분할 합계 일치율", "시간 계획 상의 물리적/구조적 오류 부재 비율", "⚖️", "#8e44ad", isPlanMapPending);
    html += `</div>`;
    
    // 4. 신규 카테고리: 이동류 및 운영 특성
    html += `<div style="margin-bottom: 10px; padding-bottom: 5px; border-bottom: 1px solid rgba(255,255,255,0.1);">
        <span style="color: #f39c12; font-size: 13px; font-weight: 700;">🚥 이동류 및 운영 특성 (Movements & Features)</span>
    </div>`;
    html += `<div class="grid-3col gap-15 mb-15">`;
    html += InsightBox("move_left_prot", "보호 좌회전", `${cntLeftProt.toLocaleString()}개소`, `(${pct(cntLeftProt)}%)`, "좌회전 전용 화살표 신호 적용", "⬅️", "#2ecc71", isPlanMapPending);
    html += InsightBox("move_left_unprot", "비보호 좌회전", `${cntLeftUnprot.toLocaleString()}개소`, `(${pct(cntLeftUnprot)}%)`, "녹색(직진) 신호 시 비보호 좌회전 허용", "⚠️", "#f1c40f", isPlanMapPending);
    html += InsightBox("move_pplt", "PPLT (보호+비보호)", `${cntPplt.toLocaleString()}개소`, `(${pct(cntPplt)}%)`, "좌회전 신호와 직진 시 비보호 좌회전 동시 허용", "🔄", "#e67e22", isPlanMapPending);
    html += `</div>`;
    html += `<div class="grid-3col gap-15 mb-25">`;
    html += InsightBox("move_diagonal", "대각선 횡단보도", `${cntDiagonal.toLocaleString()}개소`, `(${pct(cntDiagonal)}%)`, "모든 차량 신호 적색 시 전 방향 동시 보행", "✖️", "#9b59b6", isPlanMapPending);
    html += InsightBox("move_right_sig", "우회전 전용신호", `${cntRightSig.toLocaleString()}개소`, `(${pct(cntRightSig)}%)`, "우회전 전용 삼색/사색 신호등 설치 운영", "➡️", "#e74c3c", isPlanMapPending);
    html += InsightBox("move_lpi", "LPI (보행조기출발)", `${cntLpi.toLocaleString()}개소`, `(${pct(cntLpi)}%)`, "보행신호를 차량신호보다 3~7초 먼저 부여", "🚶", "#3498db", isAssetPending);
    html += `</div>`;

    // 4. 카테고리 3: 보행, 소거시간 및 특수
    html += `<div style="margin-bottom: 10px; padding-bottom: 5px; border-bottom: 1px solid rgba(255,255,255,0.1);">
        <span style="color: #e74c3c; font-size: 13px; font-weight: 700;">🚶 보행, 황색시간 및 특수 (Pedestrian & Clearance)</span>
    </div>`;
    html += `<div class="grid-2col gap-15 mb-25">`;
    html += InsightBox("micro_ped", "평균 보행자 지체 (LOS)", `${avgPedWait}초 (LOS ${pedLos})`, `최악 교차로: ${maxPedWaitTime.toFixed(1)}초`, "도로용량편람(KHCM) 기준 보행자 평균 지체시간", "🚶", "#f1c40f", isPlanMapPending);
    html += InsightBox("micro_clearance", "황색시간 이상치", `${shortYellowCount}건`, `(< 3초 또는 ≥ 6초)`, "규정(3~5초)을 벗어난 비정상적 황색신호 교차로 건수", "⚠️", "#e67e22", isPlanMapPending);

    html += `</div>`;

    container.innerHTML = html;
}

// [모듈화 리팩토링] 지표 상세 모달 (INSIGHT_DETAILS 및 showInsightDetail)은 js/insight_modal.js 로 분리 이전되었습니다.

