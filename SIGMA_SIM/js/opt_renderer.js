/**
 * opt_renderer.js - 교차로 운영통계 요약/SVG 다이어그램/템플릿 패널 렌더링 모듈
 */

function renderOptimizerStats() {
    const mainDirs = ['N', 'E', 'S', 'W'];
    const targetDirs = opt_statsExpanded ? OPT_DIRS : OPT_DIRS.filter(d => mainDirs.includes(d.id));

    // op-stats-container 렌더링 (메타데이터 활용)
    const opStatsRows = OPT_SUMMARY_ROWS.map(r => ({
        cells: [
            { content: r.label, style: 'padding:4px; background:rgba(0,0,0,0.3); color:#888; border:1px solid #444; font-size:9px;' },
            ...targetDirs.map(d => ({
                content: r.fn(d.id),
                style: `border:1px solid #444; background:${opt_state[d.id].active ? 'transparent' : 'rgba(0,0,0,0.3)'}`
            }))
        ]
    }));

    SigmaUI.renderTable('op-stats-container', {
        tableId: 'op-stats-table',
        className: 'sigma-table',
        style: 'width: 100%; border-collapse: collapse; font-size: 10.5px; text-align: center;',
        head: [
            { label: '운영항목', style: 'width:80px; padding:5px; border:1px solid #444;' },
            ...targetDirs.map(d => ({
                label: d.label,
                style: `padding:5px; border:1px solid #444; color:${opt_state[d.id].active ? '#fff' : '#555'}`
            }))
        ],
        rows: opStatsRows
    });

    // j-stats-container 렌더링
    const activeCount = OPT_DIRS.filter(d => opt_state[d.id].active).length;
    const accessMap = { 2: '단일로', 3: '3지', 4: '4지', 5: '5지' };
    const activeDirs = OPT_DIRS.filter(d => opt_state[d.id].active).map(d => d.id);

    const getActiveSafety = () => {
        const m = { children: '어린이', elderly: '노인', disabled: '장애인', adjacent: '인접' };
        return Object.keys(m).filter(k => activeDirs.some(id => opt_state[id][k])).map(k => m[k]).join(', ') || '-';
    };

    const getActivePedSig = () => {
        const list = [];
        if (activeDirs.some(id => opt_state[id].diagonal)) list.push('대각선');
        const opMap = {
            pedEarly: '보행전', spd07: '0.7m/s', pedMulti: '다회보행', autoExt: '자동연장',
            pedLpi: 'LPI', pedExt: '보행연장', pedSimul: '동시보행', pedLagActive: '보행시차'
        };
        Object.entries(opMap).forEach(([k, l]) => {
            if (activeDirs.some(id => opt_state[id].op[k])) list.push(l);
        });
        return list.join(', ') || '-';
    };

    const getActiveLeftRight = (type) => {
        const list = [];
        const map = type === 'left' ? { leftProt: '보호', leftUnprot: '비보호', leftPplt: 'PPLT', leftPdlt: 'PDLT', leftTurnSimul: '동시', leftLeadLag: '선/후', uTurnSig: '유턴' }
            : { rightOnly: '우회전전용', rightChannel: '도류로신호' };
        Object.entries(map).forEach(([k, l]) => {
            if (activeDirs.some(id => opt_state[id].op[k])) list.push(l);
        });
        return list.join(', ') || '-';
    };

    const getActiveAux = () => {
        const auxDefs = [
            { label: '보행자 작동 신호기', check: s => !!(s.op && (s.op.pedPushBtn || (s.op.act?.ped?.sType > 0 && s.op.act?.ped?.sType !== 'none'))) },
            { label: '잔여녹색', check: s => !!(s.op && s.op.residGreen) },
            { label: '잔여적색', check: s => !!(s.op && s.op.residRed) },
            { label: '바닥신호', check: s => !!(s.op && s.op.floorSig) }
        ];
        const activeList = auxDefs
            .map(item => {
                const dirs = activeDirs.filter(id => opt_state[id] && item.check(opt_state[id]));
                return dirs.length > 0 ? `${item.label}(${dirs.join(',')})` : null;
            })
            .filter(Boolean);
        return activeList.length > 0 ? activeList.join(', ') : '-';
    };

    const jidForKhcm = (typeof STATE !== 'undefined' && STATE.activeJid) ? STATE.activeJid : window._currentOverlayJid;
    const khcmAnalysis = (jidForKhcm && typeof window.KHCM !== 'undefined' && typeof window.KHCM.calculate === 'function')
        ? window.KHCM.calculate(jidForKhcm)
        : null;

    let approachDelayHtml = '-';
    let intersectionSummaryHtml = '-';

    if (khcmAnalysis && khcmAnalysis.intersection) {
        const dirOrder = [
            { opt: 'N', khcm: 'SB', label: '북(N)' },
            { opt: 'E', khcm: 'WB', label: '동(E)' },
            { opt: 'S', khcm: 'NB', label: '남(S)' },
            { opt: 'W', khcm: 'EB', label: '서(W)' },
            { opt: 'NE', khcm: 'SWB', label: '북동(NE)' },
            { opt: 'SE', khcm: 'NWB', label: '동남(SE)' },
            { opt: 'SW', khcm: 'NEB', label: '서남(SW)' },
            { opt: 'NW', khcm: 'SEB', label: '서북(NW)' }
        ];
        const isKhcmDirActive = (item) => {
            if (window.KHCM && typeof window.KHCM.isApproachActive === 'function') {
                return window.KHCM.isApproachActive(jidForKhcm, item.khcm);
            }
            return !!(opt_state[item.opt] && opt_state[item.opt].active);
        };
        const appParts = dirOrder
            .filter(item => isKhcmDirActive(item) && khcmAnalysis.approaches && khcmAnalysis.approaches[item.khcm])
            .map(item => {
                const res = khcmAnalysis.approaches[item.khcm];
                const col = (typeof window.KHCM.getLOSColor === 'function') ? window.KHCM.getLOSColor(res.los) : '#38bdf8';
                return `<span style="white-space:nowrap;">${item.label} <b style="color:${col};">${res.averageDelay}s(${res.los})</b></span>`;
            });
        if (appParts.length > 0) {
            approachDelayHtml = `<div style="display:flex; flex-wrap:wrap; gap:3px 8px; line-height:1.35;">${appParts.join('')}</div>`;
        }

        const intDelay = khcmAnalysis.intersection.weightedDelay;
        const intLos = khcmAnalysis.intersection.los;
        const losColor = (typeof window.KHCM.getLOSColor === 'function') ? window.KHCM.getLOSColor(intLos) : '#38bdf8';
        intersectionSummaryHtml = `
            <span style="color:#fff; font-weight:700;">${intDelay} 초/대</span>
            <span style="display:inline-block; margin-left:6px; padding:1px 6px; border-radius:3px; font-size:10px; font-weight:800; background:${losColor}; color:#fff;">LOS ${intLos}</span>
        `;
    }

    const jStatsRows = [
        { cells: [{ content: '제어기', style: 'color:#999; width:108px; white-space:nowrap;' }, { content: opt_junctionState.controller || '-', style: 'color:#fff; font-weight:bold;' }] },
        { cells: [{ content: '접근로', style: 'color:#999;' }, { content: activeCount >= 6 ? `${activeCount}지` : (accessMap[activeCount] || (activeCount === 1 ? '단일' : '-')), style: 'color:var(--accent); font-weight:bold;' }] },
        { cells: [{ content: '보호구역', style: 'color:#999;' }, { content: getActiveSafety(), style: 'color:#f1c40f;' }] },
        { cells: [{ content: '보행신호', style: 'color:#999;' }, { content: getActivePedSig(), style: 'color:#2ecc71;' }] },
        { cells: [{ content: '보행신호 보조장치', style: 'color:#999; white-space:nowrap;' }, { content: getActiveAux(), style: 'color:#2ecc71;' }] },
        { cells: [{ content: '좌회전신호', style: 'color:#999;' }, { content: getActiveLeftRight('left'), style: 'color:var(--accent);' }] },
        { cells: [{ content: '우회전신호', style: 'color:#999;' }, { content: getActiveLeftRight('right'), style: 'color:#e67e22;' }] },
        { cells: [{ content: '접근로별 지체', style: 'color:#999; vertical-align:top; white-space:nowrap;' }, { content: approachDelayHtml, style: 'color:#e2e8f0; font-size:10.5px;' }] },
        { cells: [{ content: '교차로 평균 / LOS', style: 'color:#999; white-space:nowrap;' }, { content: intersectionSummaryHtml }] }
    ];

    SigmaUI.renderTable('j-stats-container', {
        className: 'j-table',
        rows: jStatsRows
    });
}

/**
 * [GUI 개선] SVG 클릭 시 값 업데이트 함수
 */

function renderOptimizer() {
    const rl = document.getElementById('road-layer');
    const cl = document.getElementById('cw-layer');
    const nl = document.getElementById('node-layer');
    if (!rl || !cl || !nl) return;

    rl.innerHTML = ''; cl.innerHTML = ''; nl.innerHTML = '';

    // 접근로 노드(선택 원) 복구 및 렌더링
    OPT_DIRS.forEach(d => {
        const c = document.createElementNS("http://www.w3.org/2000/svg", "circle");
        const isSelected = opt_selectedIds.includes(d.id);
        Object.entries({
            cx: d.x, cy: d.y, r: 7,
            class: 'node' + (isSelected ? ' selected' : '')
        }).forEach(([k, v]) => c.setAttribute(k, v));

        c.onclick = (e) => selectOptDir(d.id, e.shiftKey);
        c.ondblclick = () => toggleOptActive(d.id);
        nl.appendChild(c);
    });

    let activeNodes = 0;

    OPT_DIRS.forEach(d => {
        const s = opt_state[d.id];
        const isSelected = opt_selectedIds.includes(d.id);
        
        // [수정] 비활성(active:false) 상태면 렌더링 제외 (선택 여부와 관계없이 도로 삭제)
        if (!s.active) return;
        activeNodes++;


        const gRoad = document.createElementNS("http://www.w3.org/2000/svg", "g");
        gRoad.setAttribute("transform", `translate(125,125) rotate(${d.a})`);
        const gCW = document.createElementNS("http://www.w3.org/2000/svg", "g");
        gCW.setAttribute("transform", `translate(125,125) rotate(${d.a})`);

        const isDiag = ['NE', 'SE', 'SW', 'NW'].includes(d.id);
        const isSafety = s.children || s.elderly || s.disabled;

        let laneIdxTotal = 0;
        let centralRows = 0;

        // [GUI 개선] 클릭 핸들러 추가
        const addInteraction = (el, type, col) => {
            el.style.cursor = 'pointer';
            el.onmousedown = (e) => {
                e.preventDefault();
                const delta = (e.button === 2) ? -1 : 1; // 우클릭:-1, 좌클릭:+1
                updateOptValue(d.id, col, type, delta);
            };
            el.oncontextmenu = (e) => e.preventDefault();
        };

        // 렌더링할 차로 시퀀스 결정 (현재 설정된 것 + 선택된 경우 고유 타입들)
        const activeTypes = OPT_SEQ.filter(m => s[m.c][m.t] > 0);
        const sequenceToRender = [...activeTypes];

        // 선택된 방향인 경우, 주요 타입(L, T, R, CW)이 없으면 고스트 차로로 추가
        if (isSelected) {
            ['L', 'T', 'R'].forEach(t => {
                if (!activeTypes.some(m => m.t === t)) {
                    sequenceToRender.push({ c: 'A', t: t, isGhost: true });
                }
            });
            if (s.A.CW === 0 && s.B.CW === 0) {
                sequenceToRender.push({ c: 'A', t: 'CW', isGhost: true });
            }
        }

        sequenceToRender.forEach(m => {
            const count = s[m.c][m.t];
            const isGhost = m.isGhost && count === 0;
            const y = -(++laneIdxTotal * 8);
            if (m.t === 'C' || m.t === 'C_LT' || m.t === 'C_TR') centralRows++;

            const grp = document.createElementNS("http://www.w3.org/2000/svg", "g");
            if (m.c === 'B') grp.classList.add('b-opacity');
            if (isGhost) {
                grp.style.opacity = '0.12'; // 투명도 약간 상향 (0.05 -> 0.12)
                grp.classList.add('ghost-grp');
            }

            // 차로 배경 (x:22 ~ 107)
            const r = document.createElementNS("http://www.w3.org/2000/svg", "rect");
            Object.entries({ x: 22, y: y, width: 85, height: 8, class: 'lane-rect' }).forEach(([k, v]) => r.setAttribute(k, v));
            if (isGhost) r.setAttribute("stroke-dasharray", "1,1"); // 고스트 영역 점선 표시로 가독성 확보
            addInteraction(r, m.t, m.c);
            grp.appendChild(r);

            const cwX = 22 + (85 * 0.2);    // 39
            const arrowX = 22 + (85 * 0.4); // 56
            const numX = 22 + (85 * 0.6);   // 73

            // 1. 횡단보도 기호표시
            if (m.t === 'CW' || m.t === 'CW_D' || s.trafficIsland) {
                const cwX_final = (s.twoStage && (laneIdxTotal % 2 === 0)) ? cwX - 12 : cwX;
                const cw = document.createElementNS("http://www.w3.org/2000/svg", "text");
                Object.entries({
                    x: cwX_final, y: y + 4,
                    class: `cw-pipe ${isSafety ? 'safety' : ''}`,
                    'font-size': '10px',
                    'text-anchor': 'middle',
                    'dominant-baseline': 'middle',
                    transform: `rotate(90, ${cwX_final}, ${y + 4})`
                }).forEach(([k, v]) => cw.setAttribute(k, v));

                const isEven = laneIdxTotal % 2 === 0;
                if (s.trafficIsland && isEven) {
                    cw.textContent = "⊠";
                } else {
                    cw.textContent = "≡";
                }
                addInteraction(cw, m.t, m.c);
                grp.appendChild(cw);
            }

            // 2. 화살표 표시
            const charMap = {
                T: "↑", L: "↰", R: "↱", U: "↶",
                LU: ["↶", "↰"], LT: ["↰", "↑"], TR: ["↑", "↱"], LR: ["↰", "↱"],
                UT: ["↶", "↑"], UR: ["↶", "↱"],
                ULT: ["↶", "↰", "↑"], ULR: ["↶", "↰", "↱"], LTR: ["↰", "↑", "↱"], UTR: ["↶", "↑", "↱"],
                ULTR: ["↶", "↰", "↑", "↱"],
                C: "↑", C_LT: ["↰", "↑"], C_TR: ["↑", "↱"], CW: "🚶", SPD: "V"
            };
            if (m.t !== 'CW_D') {
                const symbols = Array.isArray(charMap[m.t]) ? charMap[m.t] : [charMap[m.t] || "↑"];
                const isShared = symbols.length > 1;

                symbols.forEach((char, idx) => {
                    const txt = document.createElementNS("http://www.w3.org/2000/svg", "text");
                    const span = isShared ? (6.4 / symbols.length) : 0;
                    const sy = isShared ? (y + 4 - ((symbols.length - 1) * span) / 2 + idx * span) : (y + 4);
                    const sSize = symbols.length >= 3 ? '4.8px' : (isShared ? '6px' : '9px');
                    const sRot = (m.t === 'CW' || m.t === 'SPD') ? 0 : -90;

                    Object.entries({
                        x: arrowX, y: sy,
                        class: `symbol ${isSafety ? 'safety' : ''}`,
                        'font-size': sSize,
                        'dominant-baseline': 'middle',
                        'text-anchor': 'middle',
                        transform: `rotate(${sRot}, ${arrowX}, ${sy})`
                    }).forEach(([k, v]) => txt.setAttribute(k, v));
                    txt.textContent = char;
                    addInteraction(txt, m.t, m.c);
                    grp.appendChild(txt);
                });
            }

            // 3. 차로수 숫자 표시
            const num = document.createElementNS("http://www.w3.org/2000/svg", "text");
            const textRot = -d.a;
            Object.entries({
                x: numX, y: y + 4,
                fill: ((m.t === 'C' || m.t === 'C_LT' || m.t === 'C_TR') ? '#3498db' : (isSafety ? '#f1c40f' : '#ffffff')),
                'font-size': '10px',
                'font-weight': 'bold',
                'text-anchor': 'middle',
                'dominant-baseline': 'middle',
                transform: `rotate(${textRot}, ${numX}, ${y + 4})`
            }).forEach(([k, v]) => num.setAttribute(k, v));
            num.textContent = isGhost ? "+" : ((m.t === "C" || m.t === "C_LT" || m.t === "C_TR") ? `C${count}` : count);
            addInteraction(num, m.t, m.c);
            grp.appendChild(num);

            gRoad.appendChild(grp);
        });

        // 차선 렌더링
        for (let i = 0; i <= laneIdxTotal; i++) {
            const line = document.createElementNS("http://www.w3.org/2000/svg", "line");
            let lc = 'lane-divider';
            if (i === 0) {
                lc = (centralRows > 0 ? 'center-line blue' : 'center-line');
            } else if (i === laneIdxTotal) {
                lc = 'road-border';
            } else if (i <= centralRows) {
                lc = 'lane-divider blue';
            }

            const isGhostLine = (i > 0 && i <= laneIdxTotal) && 
                               sequenceToRender[i-1] && sequenceToRender[i-1].isGhost;
            
            Object.entries({ x1: 22, y1: -i * 8, x2: 107, y2: -i * 8, class: lc }).forEach(([k, v]) => line.setAttribute(k, v));
            if (isGhostLine) line.style.opacity = '0.07'; // 차선 투명도 강화 (0.1 -> 0.07)
            gRoad.appendChild(line);
        }

        // 우회전 도류로 시각화
        const rdCount = (s.A.R_D || 0) + (s.B.R_D || 0);
        if (rdCount > 0 || s.op.rightChannel || s.A.CW_D > 0 || s.B.CW_D > 0) {
            const gSlip = document.createElementNS("http://www.w3.org/2000/svg", "g");
            const lastY = -(laneIdxTotal * 8);
            const slipX1 = 100, slipY1 = lastY + 4;
            const slipX2 = 35, slipY2 = lastY - 45;

            const slipLine = document.createElementNS("http://www.w3.org/2000/svg", "line");
            Object.entries({ x1: slipX1, y1: slipY1, x2: slipX2, y2: slipY2, class: 'lane-divider' }).forEach(([k, v]) => slipLine.setAttribute(k, v));
            gSlip.appendChild(slipLine);

            if ((s.A.CW_D || 0) + (s.B.CW_D || 0) > 0) {
                const ratio = 0.40, cwX = slipX1 + (slipX2 - slipX1) * ratio, cwY = slipY1 + (slipY2 - slipY1) * ratio;
                const cwD = document.createElementNS("http://www.w3.org/2000/svg", "text");
                Object.entries({ x: cwX, y: cwY + 3, class: `cw-pipe ${isSafety ? 'safety' : ''}`, 'text-anchor': 'middle', transform: `rotate(120, ${cwX}, ${cwY})` }).forEach(([k, v]) => cwD.setAttribute(k, v));
                cwD.textContent = "≡";
                addInteraction(cwD, 'CW_D', 'A');
                gSlip.appendChild(cwD);
            }

            if (rdCount > 0) {
                const ratio = 0.60, numX = slipX1 + (slipX2 - slipX1) * ratio, numY = slipY1 + (slipY2 - slipY1) * ratio;
                const rdNum = document.createElementNS("http://www.w3.org/2000/svg", "text");
                Object.entries({ x: numX, y: numY + 4, fill: isSafety ? '#f1c40f' : '#ffffff', 'font-size': '10px', 'font-weight': 'bold', 'text-anchor': 'middle', transform: `rotate(${-d.a}, ${numX}, ${numY + 4})` }).forEach(([k, v]) => rdNum.setAttribute(k, v));
                rdNum.textContent = rdCount;
                addInteraction(rdNum, 'R_D', 'A');
                gSlip.appendChild(rdNum);
            }
            gRoad.appendChild(gSlip);
        }

        rl.appendChild(gRoad); cl.appendChild(gCW);
    });

    // 중앙 노드 & 라벨 처리
    const lbl = document.getElementById('junction-label');

    if (lbl) {
        // 중앙 노드 원형 배경
        let centralNode = document.createElementNS("http://www.w3.org/2000/svg", "circle");
        centralNode.id = 'junction-central-node';
        centralNode.setAttribute("cx", "125");
        centralNode.setAttribute("cy", "125");
        centralNode.setAttribute("r", "22");
        centralNode.setAttribute("fill", "#2d3436");
        centralNode.setAttribute("stroke", "#444");
        nl.appendChild(centralNode);

        // 대각선 횡단보도 (노드 위에 표시)
        if (activeNodes > 0 && OPT_DIRS.some(d => opt_state[d.id].active && opt_state[d.id].diagonal)) {
            const g = document.createElementNS("http://www.w3.org/2000/svg", "g");
            const l1 = document.createElementNS("http://www.w3.org/2000/svg", "line");
            const l2 = document.createElementNS("http://www.w3.org/2000/svg", "line");
            Object.entries({ x1: 110, y1: 110, x2: 140, y2: 140, class: 'diag-cw' }).forEach(([k, v]) => l1.setAttribute(k, v));
            Object.entries({ x1: 140, y1: 110, x2: 110, y2: 140, class: 'diag-cw' }).forEach(([k, v]) => l2.setAttribute(k, v));
            g.appendChild(l1); g.appendChild(l2);
            nl.appendChild(g);
        }

        // 4지/단일 텍스트를 가장 상단으로
        lbl.textContent = activeNodes === 2 ? "단일" : (activeNodes >= 3 ? `${activeNodes}지` : "-");
        lbl.parentNode.appendChild(lbl); // DOM 순서상 가장 뒤로(위로) 보냄
    }

    // 현시 정보 테이블 연동 (main app의 phaseState와는 별개로 Optimizer 전용일 수도 있으나, 여기서는 dashboard의 active j 데이터 활용 유도)
    renderOptimizerPhaseTable();
}

function renderOptimizerPhaseTable() {
    const container = document.getElementById('opt-mov-combined-container');
    if (!container) return;

    // dashboard의 STATE.activeJid 참조
    const jid = (typeof STATE !== 'undefined' && STATE.activeJid && STATE.junctions && STATE.junctions[STATE.activeJid]) ? STATE.activeJid : null;
    const j = (jid && STATE.junctions[jid]) ? STATE.junctions[jid] : {
        movA: [0, 0, 0, 0, 0, 0, 0, 0],
        movB: [0, 0, 0, 0, 0, 0, 0, 0]
    };

    const rows = [
        { label: 'Ring_A (Mov)', data: j.movA || [0, 0, 0, 0, 0, 0, 0, 0], type: 'val' },
        { label: 'Ring_A (Dir)', data: j.movA || [0, 0, 0, 0, 0, 0, 0, 0], type: 'arrow' },
        { label: 'Ring_B (Mov)', data: j.movB || [0, 0, 0, 0, 0, 0, 0, 0], type: 'val' },
        { label: 'Ring_B (Dir)', data: j.movB || [0, 0, 0, 0, 0, 0, 0, 0], type: 'arrow' }
    ];

    const optRows = rows.map(r => ({
        cells: [
            { content: r.label, className: 'row-label', style: 'background:rgba(255,255,255,0.05); color:#888; border:1px solid #333; padding:4px;' },
            ...r.data.map(v => {
                if (r.type === 'arrow') {
                    const a = typeof getVisualArrow === 'function' ? getVisualArrow(v) : { type: '•', ang: 0 };
                    return {
                        content: `<div style="transform:rotate(${a.ang}deg)">${a.type}</div>`,
                        style: 'color:#f1c40f; font-size:14px; text-shadow:0 0 5px rgba(0,0,0,0.5); border:1px solid #333; text-align:center;'
                    };
                }
                return {
                    content: v,
                    className: 'phase-val',
                    style: 'border:1px solid #333; text-align:center; color:#fff;'
                };
            })
        ]
    }));

    SigmaUI.renderTable('opt-mov-combined-container', {
        className: 'opt-mov-combined-table',
        style: 'width:100%; border-collapse:collapse; font-size:11px; color:#ddd; background:rgba(0,0,0,0.4);',
        rows: optRows
    });
}

/**
 * Active Junction 데이터에서 Optimizer State 로드
 */

function ensureOptUnifiedStyles() {
    if (document.getElementById('khcm-unified-styles') || document.getElementById('opt-unified-styles')) return;
    const style = document.createElement('style');
    style.id = 'opt-unified-styles';
    style.textContent = `
        .khcm-unified-table {
            width: 100%;
            min-width: 900px;
            border-collapse: collapse;
            background: rgba(0, 0, 0, 0.2);
            border: 1px solid #333;
            font-size: 11px;
            color: #f1f5f9;
            margin-bottom: 5px;
        }
        .khcm-unified-table th {
            border: 1px solid #444;
            padding: 6px 4px;
            background: rgba(255, 255, 255, 0.05);
            color: #888;
            font-size: 10.5px;
            font-weight: normal;
            text-align: center;
        }
        .khcm-unified-table th.col-app-header {
            background: rgba(0, 0, 0, 0.3);
            color: #38bdf8;
            font-size: 12px;
            font-weight: bold;
            padding: 6px 4px;
        }
        .khcm-unified-table td {
            border: 1px solid #444;
            padding: 4px;
            text-align: center;
            background: rgba(0, 0, 0, 0.1);
        }
        .khcm-unified-table td.sec-label {
            background: rgba(0, 0, 0, 0.3);
            color: #38bdf8;
            font-weight: bold;
            font-size: 11px;
            padding: 4px 8px;
            text-align: center;
        }
        .khcm-unified-table td.th-sub-label {
            background: rgba(0, 0, 0, 0.2);
            color: #cbd5e1;
            font-weight: 600;
            font-size: 11px;
            padding: 4px 8px;
            text-align: left;
            width: 110px;
        }
        .khcm-unified-input {
            height: 22px;
            font-size: 11px;
            background: #333;
            color: #fff;
            border: 1px solid #555;
            border-radius: 3px;
            outline: none;
            text-align: center;
            padding: 2px 4px;
            box-sizing: border-box;
            width: 100%;
            max-width: 75px;
        }
        .khcm-unified-input:focus {
            border-color: #38bdf8;
            box-shadow: 0 0 5px rgba(56, 189, 248, 0.4);
        }
    `;
    document.head.appendChild(style);
}

function renderTemplatePanel() {
    const container = document.getElementById('opt-template-container');
    if (!container) return;
    ensureOptUnifiedStyles();

    const btnStyle = "flex:1; height:28px; background:rgba(0,0,0,0.4); color:#fff; border:1px solid #444; border-radius:4px; font-size:14px; cursor:pointer; display:flex; justify-content:center; align-items:center; transition:0.2s;";
    
    // 템플릿 버튼
    const templateHtml = `
        <div class="sector-header-opt flex-row-between gap-10 mb-5 pb-5 border-b-1" style="color:#2ecc71; border-bottom-color:#444;">
            <span class="fs-12 fw-800">📋 교차로 기하구조</span>
        </div>
        <div style="display: flex; gap: 4px; margin-bottom: 12px; padding: 5px; background:rgba(255,255,255,0.02); border-radius:4px;">
            <button style="${btnStyle}" onclick="applyJunctionTemplate(['N','E','S','W'])" title="4지 교차로">┼</button>
            <button style="${btnStyle}" onclick="applyJunctionTemplate(['E','S','W'])" title="3지 (T자 하단)">ㅗ</button>
            <button style="${btnStyle}" onclick="applyJunctionTemplate(['N','E','S'])" title="3지 (T자 우측)">ㅏ</button>
            <button style="${btnStyle}" onclick="applyJunctionTemplate(['N','E','W'])" title="3지 (T자 상단)">ㅜ</button>
            <button style="${btnStyle}" onclick="applyJunctionTemplate(['N','S','W'])" title="3지 (T자 좌측)">ㅓ</button>
            <button style="${btnStyle}" onclick="applyJunctionTemplate(['E','W'])" title="단일로 (가로)">ㅡ</button>
            <button style="${btnStyle}" onclick="applyJunctionTemplate(['N','S'])" title="단일로 (세로)">ㅣ</button>
        </div>
    `;

    const movLabels = [
        { key: 'u', label: '유' },
        { key: 'l', label: '좌' },
        { key: 't', label: '직' },
        { key: 'r', label: '우' }
    ];

    const mainDirIds = ['N', 'E', 'S', 'W'];
    const hasActiveDiag = OPT_DIRS.some(d => !mainDirIds.includes(d.id) && opt_state[d.id] && opt_state[d.id].active);
    const showAllDirs = !!opt_statsExpanded || hasActiveDiag;
    const targetDirs = showAllDirs ? OPT_DIRS : OPT_DIRS.filter(d => mainDirIds.includes(d.id));
    const boundHintMap = {
        N: '남향', E: '서향', S: '북향', W: '동향',
        NE: '서남향', SE: '서북향', SW: '북동향', NW: '동남향'
    };

    let theadRow = `<th colspan="2" style="${showAllDirs ? 'width:136px; min-width:136px;' : 'width:140px;'} text-align:center;">구분</th>`;
    let rowSpd = `<tr><td rowspan="6" class="sec-label" style="width:28px; min-width:28px; padding:4px 2px;">차<br>로<br>설<br>정</td><td class="th-sub-label" style="width:112px;">제한속도 / 보호구역</td>`;
    let rowLanes = `<tr><td class="th-sub-label" style="width:112px;">차로수 <span style="font-size:9px; color:#64748b; font-weight:normal;">(자동)</span></td>`;
    let rowMatrix = `<tr><td class="th-sub-label" style="width:112px;">차로 진행방향</td>`;
    let rowChan = `<tr><td class="th-sub-label" style="width:112px;">도류화시설</td>`;
    let rowCw = `<tr><td class="th-sub-label" style="width:112px;">횡단보도</td>`;
    let rowAux = `<tr><td class="th-sub-label" style="width:112px; line-height:1.25;">보행신호<br>보조장치</td>`;

    targetDirs.forEach(d => {
        if (!opt_state[d.id]) return;
        if (!opt_state[d.id].laneMatrix) {
            opt_state[d.id].laneMatrix = buildLaneMatrixFromOptDir(opt_state[d.id]);
        }
        const lm = opt_state[d.id].laneMatrix;
        lm.lanes = countActiveMatrixLanes(lm);
        const ch = lm.channelization || {};
        const uOn = !!(ch.uTurnAuxEnabled || ch.uTurnAuxLength > 0);
        const rOn = !!(ch.rightTurnAuxEnabled || ch.rightTurnAuxLanes > 0 || ch.rightTurnAuxLength > 0);
        const islOn = !!(ch.hasIsland || opt_state[d.id].trafficIsland);
        const boundHint = boundHintMap[d.id] ? ` <span style="font-size:10px; color:#94a3b8; font-weight:normal;">(${boundHintMap[d.id]})</span>` : '';

        theadRow += `<th class="col-app-header" ${showAllDirs ? 'style="width:186px;"' : ''}>
            <label style="cursor:pointer; display:inline-flex; flex-direction:row; align-items:center; justify-content:center; gap:5px;">
                <input type="checkbox" id="chk-preset-${d.id}" style="accent-color:#38bdf8;" onchange="toggleOptActiveFromPanel('${d.id}')">
                ${d.label} (${d.id})${boundHint}
            </label>
        </th>`;

        rowSpd += `
            <td>
                <div style="display:inline-flex; align-items:center; gap:5px; justify-content:center; flex-wrap:nowrap;">
                    <div style="display:inline-flex; align-items:center; gap:2px;">
                        <input type="number" id="preset-spd-${d.id}" class="preset-spd-input khcm-unified-input" data-dir="${d.id}" onchange="applySpdToDir('${d.id}')" style="width:40px;" min="0" step="10" placeholder="50">
                        <span style="font-size:10px; color:#aaa;">km/h</span>
                    </div>
                    <select id="preset-protect-${d.id}" class="protect-dropdown khcm-unified-input" data-dir="${d.id}" style="width:68px; font-size:10px; cursor:pointer;">
                        <option value="none">해당없음</option>
                        <option value="children">어린이</option>
                        <option value="elderly">노인</option>
                        <option value="disabled">장애인</option>
                        <option value="adjacent">인접</option>
                    </select>
                </div>
            </td>`;

        rowLanes += `
            <td id="opt-cell-lanes-${d.id}">
                <div style="display:inline-flex; align-items:center; gap:4px; justify-content:center;">
                    <input type="number" min="0" max="7" id="opt-lanes-${d.id}" class="khcm-unified-input" readonly
                        style="width:42px; background:rgba(56,189,248,0.1); border-color:rgba(56,189,248,0.35); color:#38bdf8; font-weight:700; cursor:default;"
                        value="${lm.lanes}" title="아래 차로 진행방향 설정에 따라 자동 집계됩니다">
                    <span style="font-size:10px; color:#94a3b8;">차로</span>
                </div>
            </td>`;

        rowMatrix += `
            <td id="opt-cell-matrix-${d.id}">
                ${(typeof window.SIGMA_LANE_DRAW !== 'undefined' && typeof window.SIGMA_LANE_DRAW.renderGridHtml === 'function')
                    ? window.SIGMA_LANE_DRAW.renderGridHtml({
                        gridId: `opt-${d.id}`,
                        dirId: d.id,
                        movements: lm.movements,
                        disabled: !opt_state[d.id].active,
                        rowLabels: movLabels
                    })
                    : ''}
            </td>`;

        rowChan += `
            <td id="opt-cell-chan-${d.id}" style="text-align:left; padding:4px 6px; font-size:10.5px;">
                <div style="margin-bottom:3px; display:flex; align-items:center; gap:3px;">
                    <label style="display:inline-flex; align-items:center; gap:3px; cursor:pointer;">
                        <input type="checkbox" id="opt-ch-uturn-${d.id}" style="accent-color:#38bdf8;" ${uOn ? 'checked' : ''}
                            onchange="updateOptChannelization('${d.id}', 'uTurnAuxEnabled', this.checked)"> 유턴부가
                    </label>
                    <input type="number" min="0" id="opt-ch-uturn-len-${d.id}" class="khcm-unified-input" style="width:40px;" value="${ch.uTurnAuxLength || ''}" placeholder="0"
                        onchange="updateOptChannelization('${d.id}', 'uTurnAuxLength', parseFloat(this.value) || 0)"> m
                </div>
                <div style="margin-bottom:3px; display:flex; align-items:center; gap:2px; flex-wrap:wrap;">
                    <label style="display:inline-flex; align-items:center; gap:3px; cursor:pointer;">
                        <input type="checkbox" id="opt-ch-right-${d.id}" style="accent-color:#38bdf8;" ${rOn ? 'checked' : ''}
                            onchange="updateOptChannelization('${d.id}', 'rightTurnAuxEnabled', this.checked)"> 우회전부가
                    </label>
                    <input type="number" min="0" max="3" id="opt-ch-right-lanes-${d.id}" class="khcm-unified-input" style="width:28px;" value="${ch.rightTurnAuxLanes || ''}" placeholder="0"
                        onchange="updateOptChannelization('${d.id}', 'rightTurnAuxLanes', parseInt(this.value, 10) || 0)"> 차로/
                    <input type="number" min="0" id="opt-ch-right-len-${d.id}" class="khcm-unified-input" style="width:38px;" value="${ch.rightTurnAuxLength || ''}" placeholder="0"
                        onchange="updateOptChannelization('${d.id}', 'rightTurnAuxLength', parseFloat(this.value) || 0)"> m
                </div>
                <div style="display:flex; align-items:center; gap:3px;">
                    <label style="display:inline-flex; align-items:center; gap:3px; cursor:pointer;">
                        <input type="checkbox" id="opt-ch-island-${d.id}" style="accent-color:#38bdf8;" ${islOn ? 'checked' : ''}
                            onchange="updateOptChannelization('${d.id}', 'hasIsland', this.checked)"> 교통섬
                    </label>
                    (대기: <input type="number" min="0" id="opt-ch-island-len-${d.id}" class="khcm-unified-input" style="width:38px;" value="${ch.islandPocketLength || ''}" placeholder="0"
                        onchange="updateOptChannelization('${d.id}', 'islandPocketLength', parseFloat(this.value) || 0)"> m)
                </div>
            </td>`;

        rowCw += `
            <td>
                <div style="display:inline-flex; align-items:center; gap:3px 6px; justify-content:center; flex-wrap:wrap;">
                    <span style="display:inline-flex; align-items:center; gap:2px; white-space:nowrap;">
                        <span style="font-size:10px; color:#888;">횡단_1</span>
                        <input type="number" id="preset-cw-t-${d.id}" class="preset-cw-input khcm-unified-input" data-dir="${d.id}" onchange="applyCwLengthToDir('${d.id}', 'T')" style="width:28px; padding:1px;" min="0" placeholder="0"><span style="font-size:9.5px; color:#aaa;">m</span>
                    </span>
                    <span style="display:inline-flex; align-items:center; gap:2px; white-space:nowrap;">
                        <span style="font-size:10px; color:#888;">횡단_2</span>
                        <input type="number" id="preset-cw-l-${d.id}" class="preset-cw-input khcm-unified-input" data-dir="${d.id}" onchange="applyCwLengthToDir('${d.id}', 'L')" style="width:28px; padding:1px;" min="0" placeholder="0"><span style="font-size:9.5px; color:#aaa;">m</span>
                    </span>
                    <span style="display:inline-flex; align-items:center; gap:2px; white-space:nowrap;">
                        <span style="font-size:10px; color:#888;">횡단_도류</span>
                        <input type="number" id="preset-cw-r-${d.id}" class="preset-cw-input khcm-unified-input" data-dir="${d.id}" onchange="applyCwLengthToDir('${d.id}', 'R')" style="width:28px; padding:1px;" min="0" placeholder="0"><span style="font-size:9.5px; color:#aaa;">m</span>
                    </span>
                </div>
            </td>`;

        const opObj = opt_state[d.id].op || {};
        const isPushBtn = !!(opObj.pedPushBtn || (opObj.act?.ped?.sType > 0 && opObj.act?.ped?.sType !== 'none'));
        const auxItems = [
            { id: `opt-pushbtn-${d.id}`, key: 'pedPushBtn', label: '보행자 작동 신호기', checked: isPushBtn, color: '#2ecc71' },
            { id: `opt-resid-green-${d.id}`, key: 'residGreen', label: '잔여시간 표시_녹색', checked: !!opObj.residGreen, color: '#10b981' },
            { id: `opt-resid-red-${d.id}`, key: 'residRed', label: '잔여시간표시_적색', checked: !!opObj.residRed, color: '#ef4444' },
            { id: `opt-floorsig-${d.id}`, key: 'floorSig', label: '바닥신호', checked: !!opObj.floorSig, color: '#38bdf8' }
        ];
        rowAux += `
            <td id="opt-cell-aux-${d.id}" style="padding:4px;">
                <div style="display:grid; grid-template-columns:max-content max-content; justify-content:center; gap:3px ${showAllDirs ? '5px' : '10px'}; text-align:left; font-size:${showAllDirs ? '9.5px' : '10.5px'};">
                    ${auxItems.map(item => `
                        <label style="display:inline-flex; align-items:center; gap:3px; cursor:pointer; color:#e2e8f0; white-space:nowrap;">
                            <input type="checkbox" id="${item.id}" style="accent-color:${item.color}; cursor:pointer; margin:0;"
                                ${item.checked ? 'checked' : ''}
                                onchange="toggleOptAuxDevice('${d.id}', '${item.key}', this.checked)">
                            <span>${item.label}</span>
                        </label>
                    `).join('')}
                </div>
            </td>`;
    });

    const tableHtml = `
        <div class="sector-header-opt flex-row-between gap-10 mb-5 pb-5 border-b-1 mt-10" style="color:#38bdf8; border-bottom-color:#444;">
            <span class="fs-12 fw-800">🛣️ 접근로별 차로 설정 (도로조건 동일 인터페이스 · 실시간 연동)</span>
            <div style="display:flex; align-items:center; gap:8px;">
                <button type="button" class="btn-neon magenta" style="height:24px; padding:0 12px; font-size:10.5px; font-weight:700; cursor:pointer;" onclick="updateActiveJunctionToDB();">☁️ 클라우드 저장</button>
                <button type="button" onclick="toggleStatsExpand()" style="height:24px; background:rgba(56,189,248,0.12); color:#38bdf8; border:1px solid rgba(56,189,248,0.35); border-radius:4px; padding:2px 8px; font-size:10.5px; cursor:pointer; font-weight:600;">
                    ${showAllDirs ? '➖ 4지 기본 보기' : '➕ 8지 확장 (대각)'}
                </button>
            </div>
        </div>
        <div style="width: 100%; overflow-x: auto; padding-bottom: 5px;" class="custom-scroll">
            <table class="khcm-unified-table" style="${showAllDirs ? 'width:1620px; min-width:1620px; table-layout:fixed;' : 'width:100%; min-width:0; table-layout:fixed;'}">
                <thead>
                    <tr>${theadRow}</tr>
                </thead>
                <tbody>
                    ${rowSpd}</tr>
                    ${rowLanes}</tr>
                    ${rowMatrix}</tr>
                    ${rowChan}</tr>
                    ${rowCw}</tr>
                    ${rowAux}</tr>
                </tbody>
            </table>
        </div>
    `;

    const scrollHost = document.getElementById('overlay-tab-optstats');
    const prevScrollTop = scrollHost ? scrollHost.scrollTop : 0;
    container.innerHTML = templateHtml + tableHtml;
    registerOptMatrixGrids(targetDirs);
    if (scrollHost) scrollHost.scrollTop = prevScrollTop;
}

function registerOptMatrixGrids(targetDirs) {
    if (typeof window.SIGMA_LANE_DRAW === 'undefined' || typeof window.SIGMA_LANE_DRAW.registerGrid !== 'function') return;
    (targetDirs || OPT_DIRS).forEach(d => {
        window.SIGMA_LANE_DRAW.registerGrid(`opt-${d.id}`, {
            dirId: d.id,
            getMovements: () => (ensureOptLaneMatrix(d.id)?.movements || []),
            isDisabled: () => !(opt_state[d.id] && opt_state[d.id].active),
            onApplyBatch: (dir, changes) => window.updateOptMovementBatch(dir, changes)
        });
    });
}


window.renderOptimizerStats = renderOptimizerStats;
