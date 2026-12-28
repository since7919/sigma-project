// sigmap_tab.js
// ─────────────────────────────────────────────
// 시뮬레이터 내 시그널맵 (Signal Map) 표출 및 외부 데이터(UTIC, Excel) 복사 기능


function renderSignalMapTab() {
    const jid = STATE.activeJid;
    const container = document.getElementById('sigmap-table-container');
    if (!container) return;

    if (!jid || !STATE.junctions[jid]) {
        container.innerHTML = `<div style="padding:30px; text-align:center; color:#f59e0b;">편집할 교차로를 지도나 사이드바에서 선택하세요.</div>`;
        return;
    }

    const j = STATE.junctions[jid];
    const mIdx = parseInt(document.getElementById('sigmap-index-select').value) || 0;

    if (!j.signalMaps) {
        // Initialize signalMaps if not present
        const refP = (j.dayPlans && j.dayPlans[0]) ? j.dayPlans[0][0] : DEFAULT_PLAN_CACHE.dayPlans[0][0];
        j.signalMaps = Array.from({ length: 6 }, () => ({
            movA: [0, 0, 0, 0, 0, 0, 0, 0],
            movB: [0, 0, 0, 0, 0, 0, 0, 0],
            pedMovA: [0, 0, 0, 0, 0, 0, 0, 0],
            pedMovB: [0, 0, 0, 0, 0, 0, 0, 0],
            yellowA: [...(refP.yellowA || [3, 3, 3, 3, 0, 0, 0, 0])],
            yellowB: [...(refP.yellowB || [3, 3, 3, 3, 0, 0, 0, 0])],
            allredA: [...(refP.allredA || [2, 2, 2, 2, 0, 0, 0, 0])],
            allredB: [...(refP.allredB || [2, 2, 2, 2, 0, 0, 0, 0])],
            pedA: [...(refP.pedA || [0, 15, 0, 15, 0, 0, 0, 0])],
            pedB: [...(refP.pedB || [0, 15, 0, 15, 0, 0, 0, 0])],
            pedDelayA: [...(refP.pedDelayA || [0, 2, 0, 2, 0, 0, 0, 0])],
            pedDelayB: [...(refP.pedDelayB || [0, 2, 0, 2, 0, 0, 0, 0])],
            mainMovements: ['A0', 'B0']
        }));
        j.signalMaps[0].movA = [...(j.movA || [0, 0, 0, 0, 0, 0, 0, 0])];
        j.signalMaps[0].movB = [...(j.movB || [0, 0, 0, 0, 0, 0, 0, 0])];
        j.signalMaps[0].pedMovA = [...(j.pedMovA || [0, 0, 0, 0, 0, 0, 0, 0])];
        j.signalMaps[0].pedMovB = [...(j.pedMovB || [0, 0, 0, 0, 0, 0, 0, 0])];
    }

    const sm = j.signalMaps[mIdx];
    let ringA = sm.stepsA || [];
    let ringB = sm.stepsB || [];


    if (ringA.length === 0 && ringB.length === 0) {
        container.innerHTML = `<div style="padding:30px; text-align:center; color:#f59e0b;">현재 이 시차맵에 등록된 시그널맵 데이터가 없습니다. 상단의 버튼들을 이용해 로드해주세요.</div>`;
        return;
    }

    const formatDisplayVal = (v) => {
        if (v === 0 || v === '0' || !v) return '00';
        if (v === 16 || v === '16' || v === 22 || v === '22') return '10';
        if (v === 32 || v === '32' || v === 50 || v === '50') return '20';
        return String(v).padStart(2, '0');
    };

    const getCellClass = (val, type) => {
        const v = parseInt(val, 10);
        if (isNaN(v) || v === 0) return 'cell-gray';
        
        let checkVal = v;
        if (v === 16 || v === 22) checkVal = 10;
        if (v === 32 || v === 50) checkVal = 20;

        if (type === 'car') {
            if (checkVal === 1 || checkVal === 10 || checkVal === 11 || checkVal === 4) return 'cell-green';
            if (checkVal === 2 || checkVal === 20) return 'cell-yellow';
            if (checkVal === 8) return 'cell-red';
        } else {
            // [Fix] 보행점멸(5)도 보행녹색과 동일한 녹색으로 표시 (깜빡임 제거)
            if (checkVal === 1 || checkVal === 10 || checkVal === 11 || checkVal === 4 || checkVal === 5) return 'cell-green';
            if (checkVal === 2 || checkVal === 8 || checkVal === 20) return 'cell-red';
        }
        
        return 'cell-gray';
    };

    let html = `
      <h4 style="color: #60a5fa; font-size: 14px; margin-bottom: 10px; font-weight: bold;">플랜 ${mIdx + 1} 시그널맵 (A-RING & B-RING 병렬 표출)</h4>
      <table class="sigmap-ring-table">
        <thead>
          <tr>
            <th rowspan="3" style="width: 40px; background: rgba(255, 255, 255, 0.1);">Step</th>
            <th colspan="19" style="color: #10b981; background: rgba(255, 255, 255, 0.05);">A-RING</th>
            <th colspan="19" style="color: #38bdf8; background: rgba(255, 255, 255, 0.05);">B-RING</th>
          </tr>
          <tr>
            ${[1,2,3,4,5,6,7,8].map(i => `<th colspan="2" style="background: rgba(255, 255, 255, 0.07);">${i}</th>`).join('')}
            <th rowspan="2" style="background: rgba(255, 255, 255, 0.1);">Min</th>
            <th rowspan="2" style="background: rgba(255, 255, 255, 0.1);">Max</th>
            <th rowspan="2" style="background: rgba(255, 255, 255, 0.1);">EOP</th>
            ${[1,2,3,4,5,6,7,8].map(i => `<th colspan="2" style="background: rgba(255, 255, 255, 0.07);">${i}</th>`).join('')}
            <th rowspan="2" style="background: rgba(255, 255, 255, 0.1);">Min</th>
            <th rowspan="2" style="background: rgba(255, 255, 255, 0.1);">Max</th>
            <th rowspan="2" style="background: rgba(255, 255, 255, 0.1);">EOP</th>
          </tr>
          <tr>
            ${[1,2,3,4,5,6,7,8].map(i => `<th style="background: rgba(255, 255, 255, 0.08);">V</th><th style="background: rgba(255, 255, 255, 0.08);">P</th>`).join('')}
            ${[1,2,3,4,5,6,7,8].map(i => `<th style="background: rgba(255, 255, 255, 0.08);">V</th><th style="background: rgba(255, 255, 255, 0.08);">P</th>`).join('')}
          </tr>
        </thead>
        <tbody>
    `;

    for (let n = 1; n <= 32; n++) {
        const stepA = ringA.find(s => s.stepNo === n) || {};
        const stepB = ringB.find(s => s.stepNo === n) || {};
        const isEopRow = stepA.eop === 1 || stepB.eop === 1;

        html += `<tr class="${isEopRow ? 'eop-row' : ''}" style="${isEopRow ? 'border-bottom: 2px solid var(--accent); background: rgba(245, 158, 11, 0.05);' : ''}">
            <td style="font-weight: bold; background: rgba(0,0,0,0.3);">${n}</td>
        `;

        // A-Ring V/P cells
        for (let i = 1; i <= 8; i++) {
            const hasStep = stepA.stepNo !== undefined;
            const carVal = hasStep ? (stepA[`car${i}`] !== undefined ? stepA[`car${i}`] : 0) : undefined;
            const pedVal = hasStep ? (stepA[`ped${i}`] !== undefined ? stepA[`ped${i}`] : 0) : undefined;
            html += `
                <td class="${carVal !== undefined ? getCellClass(carVal, 'car') : 'cell-gray'}">${carVal !== undefined ? formatDisplayVal(carVal) : '-'}</td>
                <td class="${pedVal !== undefined ? getCellClass(pedVal, 'ped') : 'cell-gray'}">${pedVal !== undefined ? formatDisplayVal(pedVal) : '-'}</td>
            `;
        }
        html += `
            <td style="background: rgba(0,0,0,0.3); font-weight: bold; color: #fff;">${stepA.minTm !== undefined ? stepA.minTm : '-'}</td>
            <td style="background: rgba(0,0,0,0.3); color: #ccc;">${stepA.maxTm !== undefined ? stepA.maxTm : '-'}</td>
            <td class="${stepA.eop === 1 ? 'cell-yellow' : ''}">${stepA.eop === 1 ? 'Y' : ''}</td>
        `;

        // B-Ring V/P cells
        for (let i = 1; i <= 8; i++) {
            const hasStep = stepB.stepNo !== undefined;
            const carVal = hasStep ? (stepB[`car${i}`] !== undefined ? stepB[`car${i}`] : 0) : undefined;
            const pedVal = hasStep ? (stepB[`ped${i}`] !== undefined ? stepB[`ped${i}`] : 0) : undefined;
            html += `
                <td class="${carVal !== undefined ? getCellClass(carVal, 'car') : 'cell-gray'}">${carVal !== undefined ? formatDisplayVal(carVal) : '-'}</td>
                <td class="${pedVal !== undefined ? getCellClass(pedVal, 'ped') : 'cell-gray'}">${pedVal !== undefined ? formatDisplayVal(pedVal) : '-'}</td>
            `;
        }
        html += `
            <td style="background: rgba(0,0,0,0.3); font-weight: bold; color: #fff;">${stepB.minTm !== undefined ? stepB.minTm : '-'}</td>
            <td style="background: rgba(0,0,0,0.3); color: #ccc;">${stepB.maxTm !== undefined ? stepB.maxTm : '-'}</td>
            <td class="${stepB.eop === 1 ? 'cell-yellow' : ''}">${stepB.eop === 1 ? 'Y' : ''}</td>
        </tr>`;
    }

    html += `</tbody></table>`;
    container.innerHTML = html;
}

async function fetchAndCopyUTICSignalMap() {
    const jid = STATE.activeJid;
    if (!jid || !STATE.junctions[jid]) return;

    const j = STATE.junctions[jid];
    let regionCode = "L02";
    if (jid.startsWith("L")) {
        regionCode = jid.split("-")[0];
    }
    
    const intName = j.name;
    if (!intName) {
        window.SigmaUX.toast("교차로 명칭이 없습니다. 명칭을 먼저 입력해주세요.", 'warning', 4200);
        return;
    }

    const loader = document.getElementById('sigmap-loading-indicator');
    if (loader) loader.style.display = 'block';

    try {
        const getCandidates = (name) => {
            const set = new Set();
            if (!name) return [];
            set.add(name);
            set.add(name.replace(/4거리/g, '사거리'));
            set.add(name.replace(/3거리/g, '삼거리'));
            set.add(name.replace(/사거리/g, '4거리'));
            set.add(name.replace(/삼거리/g, '3거리'));
            return Array.from(set);
        };

        const candidates = getCandidates(intName);
        let items = [];
        let matchedCand = intName;

        for (const cand of candidates) {
            const sigMapUrl = `http://tsihub.utic.go.kr/tsi/api/SigMapCrossRoadInfoService/getSigMapCRInfo?type=xml&srchCTId=${regionCode}&srchCRNm=${encodeURIComponent(cand)}&pageNo=1&numOfRows=100`;
            const response = await fetch(`/api/proxy/utic?url=${encodeURIComponent(sigMapUrl)}`);
            if (!response.ok) continue;

            const xmlText = await response.text();
            let rawXml = xmlText;
            try {
                const parsed = JSON.parse(xmlText);
                if (typeof parsed === "string") rawXml = parsed;
                else if (parsed.data && typeof parsed.data === "string") rawXml = parsed.data;
            } catch (e) {}

            const parser = new DOMParser();
            const xmlDoc = parser.parseFromString(rawXml, "text/xml");

            let candItems = xmlDoc.getElementsByTagName("SigMapCRInfo");
            if (candItems.length === 0) candItems = xmlDoc.getElementsByTagName("item");

            if (candItems.length > 0) {
                items = candItems;
                matchedCand = cand;
                break;
            }
        }

        if (items.length === 0) {
            window.SigmaUX.toast(`UTIC에서 '${intName}' 교차로에 대한 검색 결과가 0건입니다. (이름이 다르거나 데이터가 없을 수 있습니다.)`, 'info');
            return;
        }

        const plansData = {};
        const targetIntNo = j.apiIntNo || jid;

        const processItem = (item) => {
            const planTpNode = item.getElementsByTagName("PLAN_TP")[0];
            const planNoNode = item.getElementsByTagName("PLAN_NO")[0];
            
            const planNoText = (planNoNode && planNoNode.textContent && planNoNode.textContent !== "0") ? planNoNode.textContent : (planTpNode?.textContent || "0");
            const planNo = parseInt(planNoText, 10);
            const safePlanNo = isNaN(planNo) ? 0 : planNo;
            if (!plansData[safePlanNo]) plansData[safePlanNo] = { ringA: [], ringB: [] };

            const ringNo = parseInt(item.getElementsByTagName("RING_NO")[0]?.textContent || 0, 10);
            const step = {
                stepNo: parseInt(item.getElementsByTagName("STEP_NO")[0]?.textContent || 0, 10),
                minTm: parseInt(item.getElementsByTagName("MIN_TM")[0]?.textContent || 0, 10),
                maxTm: parseInt(item.getElementsByTagName("MAX_TM")[0]?.textContent || 0, 10),
                eop: parseInt(item.getElementsByTagName("EOP")[0]?.textContent || 0, 10),
            };
            for (let k = 1; k <= 8; k++) {
                step[`car${k}`] = parseInt(item.getElementsByTagName(`CAR${k}`)[0]?.textContent || 0, 10);
                step[`ped${k}`] = parseInt(item.getElementsByTagName(`PED${k}`)[0]?.textContent || 0, 10);
            }
            if (ringNo === 0) plansData[safePlanNo].ringA.push(step);
            else if (ringNo === 1) plansData[safePlanNo].ringB.push(step);
        };

        let foundMatch = false;
        const targetStr = String(targetIntNo || "").trim();
        const cleanTarget = targetStr.replace(/[^0-9]/g, '');

        for (let i = 0; i < items.length; i++) {
            const item = items[i];
            const intNoStr = String(item.getElementsByTagName("INT_NO")[0]?.textContent || "").trim();
            const cleanIntNo = intNoStr.replace(/[^0-9]/g, '');
            
            if (intNoStr === targetStr || (cleanIntNo && cleanIntNo === cleanTarget) || intNoStr.endsWith(targetStr)) {
                processItem(item);
                foundMatch = true;
            }
        }

        // Fallback to first INT_NO from results
        if (!foundMatch && items.length > 0) {
            const firstIntNo = items[0].getElementsByTagName("INT_NO")[0]?.textContent;
            for (let i = 0; i < items.length; i++) {
                const item = items[i];
                const intNo = item.getElementsByTagName("INT_NO")[0]?.textContent;
                if (String(intNo) === String(firstIntNo)) {
                    processItem(item);
                }
            }
        }

        const isPlanValid = (p) => {
            if (!p) return false;
            const hasMin = (p.ringA || []).some(s => s.minTm > 0) || (p.ringB || []).some(s => s.minTm > 0);
            const hasLamp = (p.ringA || []).some(s => {
                for (let k = 1; k <= 8; k++) if (s[`car${k}`] > 0 || s[`ped${k}`] > 0) return true;
                return false;
            }) || (p.ringB || []).some(s => {
                for (let k = 1; k <= 8; k++) if (s[`car${k}`] > 0 || s[`ped${k}`] > 0) return true;
                return false;
            });
            return hasMin || hasLamp;
        };

        const planKeys = Object.keys(plansData).map(Number).sort((a, b) => a - b);
        const validPlanKeys = planKeys.filter(k => isPlanValid(plansData[k]));
        if (validPlanKeys.length === 0) {
            window.SigmaUX.toast("조회된 UTIC 시그널맵 데이터 중 유효한 스텝 정보가 없습니다.", 'warning', 4200);
            return;
        }

        const basePlan = isPlanValid(plansData[0]) ? plansData[0] : (isPlanValid(plansData[1]) ? plansData[1] : plansData[validPlanKeys[0]]);

        let appliedPlans = [];
        for (let mIdx = 0; mIdx < 6; mIdx++) {
            const targetPlanNo = mIdx + 1;
            let pData = plansData[targetPlanNo];
            if (!isPlanValid(pData)) {
                pData = (validPlanKeys[mIdx] !== undefined && plansData[validPlanKeys[mIdx]]) ? plansData[validPlanKeys[mIdx]] : basePlan;
            }
            const ringA = (pData.ringA || []).slice().sort((a, b) => a.stepNo - b.stepNo);
            const ringB = (pData.ringB || []).slice().sort((a, b) => a.stepNo - b.stepNo);

            const sm = j.signalMaps[mIdx];
            sm.stepsA = ringA;
            sm.stepsB = ringB;
            parseStepsToSignalMap(sm, ringA, ringB);
            appliedPlans.push(mIdx + 1);
        }

        if (appliedPlans.length > 0) {
            window.SigmaUX.toast(`UTIC 시그널맵 데이터를 성공적으로 가져와 각 맵번호(${appliedPlans.join(', ')}번)에 저장하고 적용했습니다.`, 'success');
        } else {
            window.SigmaUX.toast("UTIC 데이터는 가져왔으나 매칭되는 맵번호(1~6)가 없습니다. (수신된 맵번호: " + planKeys.join(', ') + ")", 'warning', 4200);
        }

        renderSignalMapTab();
        if (typeof renderRingTables === 'function') renderRingTables();
    } catch (e) {
        console.error(e);
        window.SigmaUX.toast("UTIC 데이터를 가져오는데 실패했습니다: " + e.message, 'error', 4200);
    } finally {
        if (loader) loader.style.display = 'none';
    }
}

async function loadSignalMapFromExcel(input) {
    const file = input.files[0];
    if (!file) return;

    if (typeof XLSX === 'undefined') {
        await loadScript('https://cdn.sheetjs.com/xlsx-0.20.0/package/dist/xlsx.full.min.js');
    }

    try {
        const arrayBuffer = await file.arrayBuffer();
        const workbook = XLSX.read(new Uint8Array(arrayBuffer), { type: 'array' });
        const sheet = workbook.Sheets[workbook.SheetNames[0]];
        const sheetData = XLSX.utils.sheet_to_json(sheet, { header: 1, blankrows: true, defval: "" });
        const getVal = (r, c) => (sheetData[r-1] ? sheetData[r-1][c-1] : null);

        const jid = STATE.activeJid;
        if (!jid) {
            window.SigmaUX.toast("먼저 교차로를 선택해주세요.", 'warning', 4200);
            return;
        }
        const j = STATE.junctions[jid];

        // 1) Find the name from Excel and compare
        let excelName = "";
        for(let r = 1; r <= 10; r++) {
            for(let c = 1; c <= 40; c++) {
                const cell = String(getVal(r,c) || "").replace(/\s/g, '');
                if(cell === "교차로명" || cell === "명칭") {
                    for(let offset = 1; offset <= 5; offset++) {
                        const nextCell = String(getVal(r, c+offset) || "").trim();
                        if(nextCell && nextCell !== ":") {
                            excelName = nextCell;
                            break;
                        }
                    }
                    if(excelName) break;
                }
            }
            if(excelName) break;
        }

        if (excelName && j.name) {
            const cleanExcel = excelName.replace(/\s/g, '');
            const cleanJ = j.name.replace(/\s/g, '');
            if (cleanExcel !== cleanJ) {
                const proceed = await window.SigmaUX.confirm(`현재 선택된 교차로("${j.name}")와 엑셀 파일의 교차로명("${excelName}")이 다릅니다.\n계속 진행하시겠습니까?`, { title: "교차로명 불일치", okText: "계속 진행", danger: true });
                if (!proceed) {
                    input.value = "";
                    return;
                }
            }
        }

        // 2) Parse all 6 maps
        if (!j.signalMaps) j.signalMaps = [];
        let loadedCount = 0;
        const baseRowMapStart = 250;

        for (let mIdx = 0; mIdx < 6; mIdx++) {
            const startRowA = baseRowMapStart + (mIdx * 67);
            const startRowB = startRowA + 32;

            // Dynamically find V, P, MIN, EOP columns from header rows
            let vCols = [];
            let pCols = [];
            let minCol = 53;
            let eopCol = 57;
            
            for (let hr of [startRowA - 1, startRowA - 2, startRowA - 3]) {
                const tempV = [];
                const tempP = [];
                for (let c = 1; c <= 70; c++) {
                    const val = String(getVal(hr, c) || "").trim().toUpperCase();
                    if (val === 'V') tempV.push(c);
                    if (val === 'P') tempP.push(c);
                    if (val === 'MIN' || val === 'MIN.') minCol = c;
                    if (val === 'EOP') eopCol = c;
                }
                if (tempV.length >= 8 && tempP.length >= 8) {
                    vCols = tempV;
                    pCols = tempP;
                } else if (tempV.length > vCols.length) {
                    vCols = tempV;
                    pCols = tempP;
                }
            }

            const step1Min = parseInt(getVal(startRowA, minCol));
            if (isNaN(step1Min) || step1Min === 0 && mIdx > 0) {
                // If there's no first step data, skip this plan
                continue;
            }

            const baseMovA = [], baseMovB = [];
            for (let c = 19; c <= 54; c += 5) {
                baseMovA.push(parseInt(getVal(5, c)) || 0);
                baseMovB.push(parseInt(getVal(12, c)) || 0);
            }

            const parseSteps = (startRow, eopSourceRow = null) => {
                const steps = [];
                for (let s = 0; s < 32; s++) {
                    const r = startRow + s;
                    const eopRow = eopSourceRow ? eopSourceRow + s : r;
                    const step = {
                        stepNo: s + 1,
                        minTm: parseInt(getVal(r, minCol)) || 0,
                        maxTm: 0,
                        eop: String(getVal(eopRow, eopCol) || "").toUpperCase() === 'Y' ? 1 : 0
                    };
                    for (let l = 0; l < 8; l++) {
                        const carCol = vCols.length > l ? vCols[l] : (5 + l * 6);
                        const pedCol = pCols.length > l ? pCols[l] : (8 + l * 6);
                        step[`car${l+1}`] = parseInt(String(getVal(r, carCol) || "0").trim()) || 0;
                        step[`ped${l+1}`] = parseInt(String(getVal(r, pedCol) || "0").trim()) || 0;
                    }
                    steps.push(step);
                }
                return steps;
            };

            const ringA = parseSteps(startRowA);
            const ringB = parseSteps(startRowB, startRowA);

            if (!j.signalMaps[mIdx]) {
                j.signalMaps[mIdx] = {
                    yellowA: [3, 3, 3, 3, 0, 0, 0, 0], yellowB: [3, 3, 3, 3, 0, 0, 0, 0],
                    allredA: [2, 2, 2, 2, 0, 0, 0, 0], allredB: [2, 2, 2, 2, 0, 0, 0, 0],
                    pedA: [0, 0, 0, 0, 0, 0, 0, 0], pedB: [0, 0, 0, 0, 0, 0, 0, 0],
                    pedDelayA: [0, 0, 0, 0, 0, 0, 0, 0], pedDelayB: [0, 0, 0, 0, 0, 0, 0, 0]
                };
            }
            
            const sm = j.signalMaps[mIdx];
            sm.stepsA = ringA;
            sm.stepsB = ringB;

            parseStepsToSignalMap(sm, ringA, ringB);
            loadedCount++;
        }

        window.SigmaUX.toast(`엑셀 파일에서 ${loadedCount}개의 시차맵 데이터를 성공적으로 가져와 저장했습니다.`, 'success');
        renderSignalMapTab();
        if (typeof renderRingTables === 'function') renderRingTables();

    } catch (e) {
        console.error(e);
        window.SigmaUX.toast("엑셀 분석 중 오류가 발생했습니다: " + e.message, 'error', 4200);
    } finally {
        input.value = "";
    }
}

function parseStepsToSignalMap(sm, ringA, ringB) {
    const processRing = (steps, isRingB = false) => {
        const phaseData = Array.from({ length: 8 }, () => ({ vId: 0, pId: 0, g: 0, f: 0, yellow: 0, delay: 0 }));
        if (steps.length === 0) return phaseData;

        // Use standard movement configuration if current is empty
        const baseMovs = (isRingB ? sm.movB : sm.movA) || [];
        const hasValidMov = baseMovs.some(x => x > 0);
        // 한국 우측통행 표준: A링(5~8, 13~16), B링(1~4, 9~12)
        const refMovs = hasValidMov ? [...baseMovs] : (isRingB ? [1, 2, 3, 4, 9, 10, 11, 12] : [5, 6, 7, 8, 13, 14, 15, 16]);

        let currentStep = 0;
        for (let pIdx = 0; pIdx < 8; pIdx++) {
            if (currentStep >= steps.length) break;
            const stepsInPhase = [];
            while (currentStep < steps.length) {
                const st = steps[currentStep++];
                stepsInPhase.push(st);
                if (st.eop === 1 || st.eop === true) break;
            }

            if (stepsInPhase.length > 0) {
                let foundYellow = false;
                for (let i = stepsInPhase.length - 1; i >= 0; i--) {
                    let yFlag = false;
                    for (let l = 0; l < 8; l++) {
                        const c = stepsInPhase[i][`car${l+1}`];
                        if (c === 2 || c === 32 || c === 20 || c === 34 || c === 18) yFlag = true;
                    }
                    if (yFlag) {
                        phaseData[pIdx].yellow = stepsInPhase[i].minTm;
                        foundYellow = true;
                        break;
                    }
                }
                
                // Fallback to eop step if yellow wasn't explicitly found (e.g. legacy files)
                if (!foundYellow) {
                    const eopStep = stepsInPhase[stepsInPhase.length - 1];
                    if (eopStep.eop) {
                        phaseData[pIdx].yellow = eopStep.minTm;
                    }
                }
            }

            const currentVId = refMovs[pIdx] || 0;
            phaseData[pIdx].vId = currentVId;

            let pLSU = -1;
            const checkPedActive = (l) => stepsInPhase.some(st => {
                const p = st[`ped${l+1}`];
                return (p === 1 || p === 5 || p === 10 || p === 50);
            });
            for (let l = 0; l < 4; l++) { if (checkPedActive(l)) { pLSU = l; break; } }
            if (pLSU === -1) { for (let l = 4; l < 8; l++) { if (checkPedActive(l)) { pLSU = l; break; } } }

            if (pLSU !== -1) {
                let currentPhaseTime = 0;
                let foundFirstGreen = false;

                stepsInPhase.forEach(st => {
                    const pCode = st[`ped${pLSU+1}`];
                    if (pCode === 1 || pCode === 10) {
                        if (!foundFirstGreen) {
                            phaseData[pIdx].delay = currentPhaseTime;
                            foundFirstGreen = true;
                        }
                        phaseData[pIdx].g += st.minTm;
                    } else if (pCode === 5 || pCode === 50) {
                        phaseData[pIdx].f += st.minTm;
                    }
                    currentPhaseTime += st.minTm;
                });

                if (phaseData[pIdx].g > 0 || phaseData[pIdx].f > 0) {
                    phaseData[pIdx].pId = (currentVId > 0 && currentVId % 2 === 0) ? (currentVId + 100) : (pLSU + 101);
                }
            }
        }
        return phaseData;
    };

    const dataA = processRing(ringA, false);
    const dataB = processRing(ringB, true);

    sm.movA = dataA.map(d => d.vId);
    sm.movB = dataB.map(d => d.vId);
    sm.pedMovA = dataA.map(d => d.pId);
    sm.pedMovB = dataB.map(d => d.pId);
    sm.yellowA = dataA.map(d => d.yellow);
    sm.yellowB = dataB.map(d => d.yellow);
    sm.pedGreenA = dataA.map(d => d.g);
    sm.pedGreenB = dataB.map(d => d.g);
    sm.pedFlashA = dataA.map(d => d.f);
    sm.pedFlashB = dataB.map(d => d.f);
    sm.pedDelayA = dataA.map(d => d.delay || 0);
    sm.pedDelayB = dataB.map(d => d.delay || 0);
    sm.pedA = dataA.map(d => d.g + d.f);
    sm.pedB = dataB.map(d => d.g + d.f);
}
window.parseStepsToSignalMap = parseStepsToSignalMap;

function loadScript(url) {
    return new Promise((resolve, reject) => {
        const script = document.createElement('script');
        script.src = url;
        script.onload = resolve;
        script.onerror = reject;
        document.head.appendChild(script);
    });
}
