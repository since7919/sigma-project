/* SIGMA_SIM Data Parser Functions */

function serializeFlash(j) { return `${j.flashEnable?1:0}|${(j.flashTimes||[]).map(t=>`${t.s},${t.e}`).join(';')}|${(j.flashYellows||[]).join(';')}|${(j.flashReds||[]).join(';')}`; }

function serializeOpInt(j) { const op = j.opIntervention||{enable:false,rows:[]}; return `${op.enable?1:0}|${(op.rows||[]).map(r=>`${r.s},${r.e},${r.cycle},${r.offset},${(r.splitA||[]).join(';')},${(r.splitB||[]).join(';')}`).join('::')}`; }

function serializeArrows(j) {
    const arrs = Object.entries(j.arrowConfigs || {}).flatMap(([m, configs]) => {
        const list = Array.isArray(configs) ? configs : (configs ? [configs] : []);
        return list.map(c => `${m}:${c.dLat}:${c.dLng}:${c.rot !== undefined ? c.rot : 0}`);
    });
    if (j.customAngles) {
        Object.entries(j.customAngles).forEach(([pfx, angle]) => {
            arrs.push(`_custom_angles:${pfx}:${angle}`);
        });
    }
    // reservations는 독립 컬럼으로 분리되었으므로 화살표 직렬화에서 완전 제외
    return arrs.join(';');
}

function serializeReservations(j) {
    return (j.reservations && Array.isArray(j.reservations)) ? JSON.stringify(j.reservations) : "[]";
}

async function processIntersectionCSV(csv, isAppend = false) {
    const lines = csv.trim().split(/\r?\n/); if (lines.length < 2) return;
    const firstLine = lines[0].replace(/^\ufeff/, '').trim();
    const delimiter = firstLine.includes(';') ? ';' : ',';
    const headers = firstLine.split(delimiter).map(h => h.trim().replace(/^"|"$/g, ''));
    // [성능 개선] 헤더 정규화를 1회만 수행하고 인덱스를 캐싱합니다 (3000개 교차로 로딩 속도 100배 단축)
    const normalize = (s) => String(s||"").replace(/\s+/g,'').toLowerCase();
    const normalizedHeaders = headers.map(normalize);
    const getColIdx = (names) => {
        for (const name of names) {
            const idx = normalizedHeaders.indexOf(normalize(name));
            if (idx !== -1) return idx;
        }
        return -1;
    };
    
    console.log("[DEBUG CSV HEADERS]", headers);
    console.log("[DEBUG CSV NORMALIZED]", normalizedHeaders);
    const colIdx = {
        id: getColIdx(["ID", "교차로번호", "No", "JID"]),
        region: getColIdx(["Region", "지역"]),
        apiIntNo: getColIdx(["API_Int_No", "api_int_no", "apiIntNo"]),
        name: getColIdx(["Name", "이름", "교차로명"]),
        lat: getColIdx(["Lat", "위도"]),
        lng: getColIdx(["Lng", "경도"]),
        seq: getColIdx(["Seq", "연등번호"]),
        police: getColIdx(["Police", "경찰서", "경찰서명", "관할경찰서"]),
        office: getColIdx(["Office", "관리청", "구청", "관할구청", "자치구"]),
        group: getColIdx(["GroupID", "그룹ID"]),
        weeklyPlan: getColIdx(["Weekly_plan"]),
        controller: getColIdx(["Controller", "제어기"]),
        diagramOrder: getColIdx(["DiagramOrder", "Order"])
    };

    console.log("[DEBUG CSV colIdx]", colIdx);
    const getCol = (cols, idx) => idx !== -1 ? cols[idx] : null;

    const newJuncts = {};
    for (let i = 1; i < lines.length; i++) {
        const cols = [], line = lines[i]; let start = 0, inQ = false;
        for (let c = 0; c < line.length; c++) {
            if (line[c] === '"') inQ = !inQ;
            else if (line[c] === delimiter && !inQ) { cols.push(line.substring(start, c).replace(/^"|"$/g,'').trim()); start = c + 1; }
        }
        cols.push(line.substring(start).replace(/^"|"$/g,'').trim());
        if (i % 5000 === 0) await new Promise(r => setTimeout(r, 0));
        let id = getCol(cols, colIdx.id); if (!id) continue;
        const region = getCol(cols, colIdx.region) || (id.startsWith("L02-") ? "L02" : "L01");
        const apiIntNoRaw = getCol(cols, colIdx.apiIntNo);
        const apiIntNo = apiIntNoRaw ? parseInt(apiIntNoRaw, 10) : null;
        newJuncts[id] = {
            id, region, name: getCol(cols, colIdx.name) || "Node",
            lat: parseFloat(getCol(cols, colIdx.lat)) || 37.5, lng: parseFloat(getCol(cols, colIdx.lng)) || 127.0,
            seq: getCol(cols, colIdx.seq), police: getCol(cols, colIdx.police) || "", office: getCol(cols, colIdx.office) || "",
            group: parseInt(getCol(cols, colIdx.group)) || 0, weeklyPlan: getCol(cols, colIdx.weeklyPlan) || "1;1;1;1;1;2;3",
            controller: getCol(cols, colIdx.controller) || "",
            apiIntNo: isNaN(apiIntNo) ? null : apiIntNo,
            signalMaps: Array.from({ length: 10 }, () => createEmptySignalMap()), dayPlans: Array.from({ length: 10 }, () => createEmptyPlans()),
            schedules: Array.from({ length: 10 }, () => createEmptySched()), dayPlanMapIds: new Array(10).fill(0), extra: {}
        };
        headers.forEach((h, idx) => { if (cols[idx] !== undefined) newJuncts[id].extra[h] = cols[idx]; });
        const dOrder = getCol(cols, colIdx.diagramOrder);
        if (dOrder !== null) newJuncts[id].extra.diagramOrder = parseInt(dOrder);
        parseExtraConfigs(newJuncts[id], newJuncts[id].extra);
    }
    if (!isAppend) {
        Object.values(STATE.junctions).forEach(j => { if (j.marker && window.map) window.map.removeLayer(j.marker); });
        STATE.junctions = newJuncts;
    } else {
        Object.keys(newJuncts).forEach(id => {
            if (STATE.junctions[id] && STATE.junctions[id].marker && window.map) {
                window.map.removeLayer(STATE.junctions[id].marker);
            }
            STATE.junctions[id] = newJuncts[id];
        });
    }
    if (typeof STATE !== 'undefined') STATE.sortedJunctions = null;
    
    // [성능 개선] 3000개 마커 렌더링 시 발생하는 브라우저 프리징(10초 지연)을 막기 위해 비동기 청크 렌더링 적용
    if (typeof drawJunction === 'function') {
        const jidsToDraw = Object.keys(STATE.junctions);
        let drawIdx = 0;
        const batchDraw = () => {
            const end = Math.min(drawIdx + 300, jidsToDraw.length);
            while (drawIdx < end) {
                drawJunction(jidsToDraw[drawIdx]);
                drawIdx++;
            }
            if (drawIdx < jidsToDraw.length) {
                requestAnimationFrame(batchDraw);
            }
        };
        requestAnimationFrame(batchDraw);
    }
    
    refreshDBStats();
}

function _hydrateSmSteps(sm) {
    if (!sm || sm._hydratedSteps) return;
    sm._hydratedSteps = true;
    try {
        const rs = sm._rawStepsJson ? JSON.parse(sm._rawStepsJson) : null;
        delete sm.stepsA;
        delete sm.stepsB;
        sm.stepsA = (rs && rs.stepsA) ? rs.stepsA : [];
        sm.stepsB = (rs && rs.stepsB) ? rs.stepsB : [];
        if (rs && rs.ipdCustomArrows && !sm.ipdCustomArrows) sm.ipdCustomArrows = rs.ipdCustomArrows;
        if (rs && rs.reservations && !sm.reservations) sm.reservations = rs.reservations;
    } catch (err) {
        delete sm.stepsA;
        delete sm.stepsB;
        sm.stepsA = [];
        sm.stepsB = [];
    }
    delete sm._rawStepsJson;
}

const _LAZY_STEPS_DESCRIPTORS = {
    stepsA: {
        configurable: true, enumerable: false,
        get() { _hydrateSmSteps(this); return this.stepsA; },
        set(v) { this._hydratedSteps = true; delete this.stepsA; this.stepsA = v; }
    },
    stepsB: {
        configurable: true, enumerable: false,
        get() { _hydrateSmSteps(this); return this.stepsB; },
        set(v) { this._hydratedSteps = true; delete this.stepsB; this.stepsB = v; }
    }
};

async function processSignalMapCSV(csv) {
    return new Promise((resolve, reject) => {
        const worker = new Worker('js/worker_csv.js?v=1797355000000');
        worker.onmessage = async function(e) {
            if (e.data.type === 'signalMaps_done') {
                const results = e.data.data;
                e.data.data = null;
                worker.terminate();

                const CHUNK = 2500;
                for (let i = 0; i < results.length; i++) {
                    const item = results[i];
                    results[i] = null;
                    const { jid, midx, mapData } = item;
                    const j = STATE.junctions[jid];
                    if (!j) continue;
                    if (!j.signalMaps[midx]) j.signalMaps[midx] = createEmptySignalMap();
                    const sm = j.signalMaps[midx];
                    const rawStr = mapData._rawStepsJson;
                    if (rawStr) delete mapData._rawStepsJson;
                    Object.assign(sm, mapData);
                    if (rawStr) {
                        sm._rawStepsJson = rawStr;
                        Object.defineProperties(sm, _LAZY_STEPS_DESCRIPTORS);
                    }
                    if (midx === 0 && mapData.reservations) {
                        j.reservations = mapData.reservations;
                    }
                    if ((i + 1) % CHUNK === 0 && i + 1 < results.length) {
                        await new Promise(r => setTimeout(r, 0));
                    }
                }
                resolve();
            }
        };
        worker.onerror = function(err) {
            console.error("Worker error in processSignalMapCSV:", err);
            worker.terminate();
            reject(err);
        };
        worker.postMessage({ type: 'signalMaps', csv: csv });
    });
}

async function processTodPlanCSV(csv) {
    return new Promise((resolve, reject) => {
        const worker = new Worker('js/worker_csv.js?v=1797355000000');
        worker.onmessage = async function(e) {
            if (e.data.type === 'todPlans_done') {
                const results = e.data.data;
                e.data.data = null;
                worker.terminate();

                const CHUNK = 2500;
                for (let i = 0; i < results.length; i++) {
                    const row = results[i];
                    results[i] = null;
                    const j = STATE.junctions[row.jid];
                    if (!j) continue;

                    j.dayPlanMapIds[row.dIdx] = row.mapId;
                    j._detailLoaded = true;

                    if (row.sparsePlans && row.sparseScheds) {
                        const dayPlans = new Array(16);
                        for (let k = 0; k < 16; k++) {
                            dayPlans[k] = { cycle: 0, offset: 0, splitA: [0,0,0,0,0,0,0,0], splitB: [0,0,0,0,0,0,0,0] };
                        }
                        for (let p = 0; p < row.sparsePlans.length; p++) {
                            const sp = row.sparsePlans[p];
                            dayPlans[sp[0]] = { cycle: sp[1], offset: sp[2], splitA: sp[3], splitB: sp[4] };
                        }
                        const schedules = new Array(16);
                        for (let k = 0; k < 16; k++) {
                            schedules[k] = { sIdx: k, h: -1, m: 0, cycle: 0, idx: k + 1 };
                        }
                        for (let s = 0; s < row.sparseScheds.length; s++) {
                            const ss = row.sparseScheds[s];
                            schedules[ss[0]] = { sIdx: ss[0], h: ss[1], m: ss[2], cycle: ss[3], idx: ss[4] };
                        }
                        j.dayPlans[row.dIdx] = dayPlans;
                        j.schedules[row.dIdx] = schedules;
                    } else if (row.dayPlans && row.schedules) {
                        j.dayPlans[row.dIdx] = row.dayPlans;
                        j.schedules[row.dIdx] = row.schedules;
                    }

                    if ((i + 1) % CHUNK === 0 && i + 1 < results.length) {
                        await new Promise(r => setTimeout(r, 0));
                    }
                }
                resolve();
            }
        };
        worker.onerror = function(err) {
            console.error("Worker error in processTodPlanCSV:", err);
            worker.terminate();
            reject(err);
        };
        worker.postMessage({ type: 'todPlans', csv: csv });
    });
}

function parseCSV(csv) {
    const lines = csv.trim().split(/\r?\n/); 
    if (lines.length < 2) return [];

    const parseLine = (line) => {
        const result = [];
        let start = 0;
        let inQ = false;
        for (let i = 0; i < line.length; i++) {
            if (line[i] === '"') {
                inQ = !inQ;
            } else if (line[i] === ',' && !inQ) {
                let val = line.substring(start, i).trim();
                if (val.length >= 2 && val[0] === '"' && val[val.length - 1] === '"') {
                    val = val.substring(1, val.length - 1).replace(/""/g, '"');
                }
                result.push(val);
                start = i + 1;
            }
        }
        let val = line.substring(start).trim();
        if (val.length >= 2 && val[0] === '"' && val[val.length - 1] === '"') {
            val = val.substring(1, val.length - 1).replace(/""/g, '"');
        }
        result.push(val);
        return result;
    };

    const headers = parseLine(lines[0].replace(/^\ufeff/, ''));
    const res = [];
    for (let i = 1; i < lines.length; i++) {
        if (!lines[i].trim()) continue;
        const cols = parseLine(lines[i]);
        const row = {};
        headers.forEach((h, idx) => { if (cols[idx] !== undefined) row[h] = cols[idx]; });
        res.push(row);
    }
    return res;
}

async function handleExcelSignalLoad(input, isSingle = false) {
    let lastProcessedJid = null;
    const files = Array.from(input.files).slice(0, 50);
    if (files.length === 0) return;

    if (isSingle && files.length > 1) {
        window.SigmaUX.toast("하나의 파일만 선택해 주세요.", 'warning', 4200);
        return;
    }
    
    const suffix = isSingle ? "-phase" : "";
    const chkMaster = document.getElementById('chk-opt-master' + suffix);
    const chkMap = document.getElementById('chk-opt-map' + suffix);
    const chkTod = document.getElementById('chk-opt-tod' + suffix);
    const optMaster = chkMaster ? chkMaster.checked : true;
    const optMap = chkMap ? chkMap.checked : true;
    const optTod = chkTod ? chkTod.checked : true;
    
    if (!optMaster && !optMap && !optTod) {
        window.SigmaUX.toast("업데이트할 옵션을 하나 이상 선택해 주세요.", 'warning', 4200);
        return;
    }

    const infoEl = document.getElementById('xlsx-info-text');
    const progEl = document.getElementById('xlsx-progress-bar');
    const percEl = document.getElementById('xlsx-percent-text');
    const contEl = document.getElementById('xlsx-progress-container');
    const listEl = document.getElementById('xlsx-loaded-list');

    const infoElPh = document.getElementById('xlsx-info-text-phase');
    const progElPh = document.getElementById('xlsx-progress-bar-phase');
    const percElPh = document.getElementById('xlsx-percent-text-phase');
    const contElPh = document.getElementById('xlsx-progress-container-phase');
    const listElPh = document.getElementById('xlsx-loaded-list-phase');

    if (contEl) contEl.style.display = 'block';
    if (contElPh) contElPh.style.display = 'block';

    if (listEl) {
        listEl.style.display = 'block';
        listEl.innerHTML = '<div style="margin-bottom:5px; font-weight:bold; color:#2ecc71;">로드 목록 (최대 50개):</div>';
    }
    if (listElPh) {
        listElPh.style.display = 'block';
        listElPh.innerHTML = '<div style="margin-bottom:5px; font-weight:bold; color:#2ecc71;">로드 목록 (최대 50개):</div>';
    }

    const updateProgress = (pct, msg) => {
        if (progEl) progEl.style.width = pct + '%';
        if (percEl) percEl.textContent = pct + '%';
        if (infoEl) infoEl.textContent = msg;

        if (progElPh) progElPh.style.width = pct + '%';
        if (percElPh) percElPh.textContent = pct + '%';
        if (infoElPh) infoElPh.textContent = msg;
    };

    const addToList = (filename, status, errorMsg = "") => {
        const color = (status === 'success') ? '#2ecc71' : '#e74c3c';
        const icon = (status === 'success') ? '✅' : '❌';
        const html = `<span style="color:${color}">${icon}</span> ${filename}${errorMsg ? `<span style="color:#e74c3c; font-size:10px;"> (${errorMsg})</span>` : ''}`;

        if (listEl) {
            const div = document.createElement('div');
            div.style.marginBottom = '2px';
            div.innerHTML = html;
            listEl.appendChild(div);
            listEl.scrollTop = listEl.scrollHeight;
        }
        if (listElPh) {
            const divPh = document.createElement('div');
            divPh.style.marginBottom = '2px';
            divPh.innerHTML = html;
            listElPh.appendChild(divPh);
            listElPh.scrollTop = listElPh.scrollHeight;
        }
    };

    if (typeof XLSX === 'undefined') {
        updateProgress(0, "라이브러리 로드 중...");
        await loadScript('https://cdn.sheetjs.com/xlsx-0.20.0/package/dist/xlsx.full.min.js');
    }

    let successCount = 0;
    for (let i = 0; i < files.length; i++) {
        const file = files[i];
        const stepPctBase = (i / files.length) * 100;
        const stepSize = 100 / files.length;

        try {
            updateProgress(Math.round(stepPctBase + (stepSize * 0.1)), `[${i+1}/${files.length}] ${file.name} 분석 중...`);
            const arrayBuffer = await file.arrayBuffer();
            const workbook = XLSX.read(new Uint8Array(arrayBuffer), { type: 'array' });
            const sheet = workbook.Sheets[workbook.SheetNames[0]];
            const sheetData = XLSX.utils.sheet_to_json(sheet, { header: 1, blankrows: true, defval: "" });
            const getVal = (r, c) => (sheetData[r-1] ? sheetData[r-1][c-1] : null);

            const jNo = parseInt(getVal(3, 37));
            if (isNaN(jNo)) throw new Error(`[C37] 교차로 번호 누락`);
            
            const expectedSeq = jNo * 10;
            let junction = null;
            
            if (isSingle) {
                if (!STATE.activeJid || !STATE.junctions[STATE.activeJid]) {
                    console.warn(`[Excel Load] STATE.activeJid 가 비어있어 파일 내 교차로 번호(${jNo})로 유추합니다.`);
                    const fallbackJid = `L01-${jNo}0`;
                    if (STATE.junctions[fallbackJid]) {
                        STATE.activeJid = fallbackJid;
                    } else {
                        throw new Error("먼저 교차로를 선택해주세요. (파일에서 교차로 번호도 찾을 수 없습니다.)");
                    }
                }
                const activeSeq = parseInt(STATE.junctions[STATE.activeJid].seq);
                const activeName = String(STATE.junctions[STATE.activeJid].name || "").trim();
                const expectedName = String(getVal(3, 49) || "").trim();

                let nameWarning = (activeName && expectedName && activeName !== expectedName);
                let seqWarning = (!isNaN(activeSeq) && activeSeq !== expectedSeq);

                if (nameWarning) {
                    if (!(await window.SigmaUX.confirm(`현재 선택된 교차로명(${activeName})과 업로드하신 엑셀 파일의 교차로명(${expectedName})이 일치하지 않습니다.\n교차로명이 다른데도 업데이트를 계속하시겠습니까?`, { title: "교차로명 불일치", okText: "계속 업데이트", danger: true }))) {
                        throw new Error(`사용자 취소 (교차로명 불일치)`);
                    }
                } else if (seqWarning) {
                    if (!(await window.SigmaUX.confirm(`현재 선택된 교차로(No. ${activeSeq})와 업로드하신 엑셀 파일의 교차로(No. ${expectedSeq})가 일치하지 않습니다.\n선택된 교차로(No. ${activeSeq})에 이 데이터를 업데이트하시겠습니까?`, { title: "교차로 번호 불일치", okText: "계속 업데이트", danger: true }))) {
                        throw new Error(`사용자 취소 (교차로번호 불일치)`);
                    }
                }
                junction = STATE.junctions[STATE.activeJid];
            } else {
                // L01 또는 L02 접두사를 포함해 매칭
                junction = STATE.junctions[`L01-${expectedSeq}`] || STATE.junctions[`L02-${expectedSeq}`] || Object.values(STATE.junctions).find(j => String(j.seq) === String(expectedSeq));
                if (!junction) throw new Error(`시스템에 교차로(No. ${expectedSeq})가 없습니다.`);
            }

            // [2] 시그널맵 분석 엔진 (사용자 규칙 기반)
            // 사용자 확인: 엑셀에서 시그널맵의 행(Row) 위치와 열(Column) 위치는 항상 고정입니다.
            // 단, 병합된 셀(Merged Cells)이나 숨겨진 열로 인해 실제 값이 들어있는 컬럼 인덱스가 1~2칸 차이날 수 있으므로,
            // 주변 컬럼을 함께 검사하여 값을 추출합니다.
            const baseRowMapStart = 247;
            
            // 행(Row) 밀림 보정값 (기본 위치인 247행 기준이므로 0)
            const rMovA = 5;
            const rMovB = 12;

            // 병합/숨김 열 대비 안전한 값 추출 함수
            const getSafeVal = (r, cStart, cEnd) => {
                for (let c = cStart; c <= cEnd; c++) {
                    const v = getVal(r, c);
                    if (v !== null && String(v).trim() !== "") return v;
                }
                return "";
            };

            // [1] 이동류(Movement) ID 추출 (보정된 행 사용)
            const baseMovA = [], baseMovB = [];
            for (let c = 19; c <= 54; c += 5) {
                // 값이 병합되어 c+1 에 있을 수도 있으므로 확인
                let vA = getSafeVal(rMovA, c, c + 1);
                let vB = getSafeVal(rMovB, c, c + 1);
                baseMovA.push(parseInt(vA) || 0);
                baseMovB.push(parseInt(vB) || 0);
            }

            const minCol = 53, maxCol = 55, eopCol = 57; // 기본값 (기존 넓은 양식)
            const lsuCols = Array(8).fill(null).map((_, i) => ({ v: 5 + i * 6, p: 8 + i * 6 }));

            // [3] 시그널맵 분석 엔진
            const processRingData = (startRow, baseMovs, eopSourceRow = null) => {
                const phaseData = Array.from({ length: 8 }, () => ({ vId: 0, pId: 0, g: 0, f: 0, yellow: 0 }));
                const rawSteps = [];
                
                // 동적 컬럼 탐지 (Auto-detection)
                // startRow-2 (행 인덱스 기준 startRow-3)는 "MIN", "EOP", "LSU 1" 등이 있는 헤더 줄
                // startRow-1 (행 인덱스 기준 startRow-2)는 "V", "P" 가 있는 서브헤더 줄
                let minCol = 53, maxCol = 55, eopCol = 57; // 기본값 (기존 넓은 양식)
                let lsuCols = Array(8).fill(null).map((_, i) => ({ v: 5 + i * 6, p: 8 + i * 6 }));

                // [수정] 엑셀에서 시그널맵의 위치와 열(Column) 구성은 항상 동일하므로, 
                // 동적 컬럼 탐색(findCol) 로직을 제거하고 기존의 안정적인 고정 좌표(Hard-coded index) 방식을 유지합니다.

                // 1. 전체 32스텝 로드
                const allSteps = [];
                for (let s = 0; s < 32; s++) {
                    const r = startRow + s;
                    // B링은 EOP('Y') 정보가 없을 수 있으므로 eopSourceRow(A링 행)를 참조
                    const eopRow = eopSourceRow ? eopSourceRow + s : r;
                    
                    // 빈 행 검사 (MIN, V1, V2 등이 모두 비어있으면 루프 종료 또는 빈값 처리)
                    const minStr = String(getSafeVal(r, minCol, minCol + 1)).trim();
                    const eopStr = String(getSafeVal(eopRow, eopCol, eopCol + 1)).toUpperCase().trim();
                    
                    const info = {
                        min: parseInt(minStr) || 0,
                        eop: eopStr === 'Y',
                        sigsV: [], sigsP: []
                    };
                    const uticStep = {
                        stepNo: s + 1,
                        minTm: parseInt(minStr) || 0,
                        maxTm: parseInt(String(getSafeVal(r, maxCol, maxCol + 1) || "0").trim()) || 0,
                        eop: eopStr === 'Y' ? 1 : 0
                    };
                    for (let l = 0; l < 8; l++) {
                        const vVal = parseInt(String(getSafeVal(r, lsuCols[l].v, lsuCols[l].v + 1) || "0").trim()) || 0;
                        const pVal = parseInt(String(getSafeVal(r, lsuCols[l].p, lsuCols[l].p + 1) || "0").trim()) || 0;
                        info.sigsV.push(vVal);
                        info.sigsP.push(pVal);
                        uticStep[`car${l+1}`] = vVal;
                        uticStep[`ped${l+1}`] = pVal;
                    }
                    allSteps.push(info);
                    rawSteps.push(uticStep);
                }

                // 2. 현시순서에 따라 매핑
                let currentStep = 0;
                for (let pIdx = 0; pIdx < 8; pIdx++) {
                    if (currentStep >= 32) break;
                    const stepsInPhase = [];
                    while (currentStep < 32) {
                        const st = allSteps[currentStep++];
                        stepsInPhase.push(st);
                        if (st.eop) break;
                    }

                    if (stepsInPhase.length > 0) {
                        // 스텝의 총 MIN 합계 산출 (차량 최소녹색 기준)
                        phaseData[pIdx].minGreen = stepsInPhase.reduce((sum, st) => sum + (st.min || 0), 0);

                        let foundYellow = false;
                        for (let i = stepsInPhase.length - 1; i >= 0; i--) {
                            const yFlag = stepsInPhase[i].sigsV.some(v => v === 2 || v === 32 || v === 20 || v === 34 || v === 18);
                            if (yFlag) {
                                phaseData[pIdx].yellow = stepsInPhase[i].min;
                                foundYellow = true;
                                break;
                            }
                        }
                        
                        // Fallback to eop step if yellow wasn't explicitly found
                        if (!foundYellow) {
                            const eopStep = stepsInPhase[stepsInPhase.length - 1];
                            if (eopStep && eopStep.min > 0) {
                                phaseData[pIdx].yellow = eopStep.min;
                            }
                        }
                    }

                    const currentVId = baseMovs[pIdx] || 0;
                    phaseData[pIdx].vId = currentVId;

                    let pLSU = -1;
                    const checkPedActive = (l) => stepsInPhase.some(st => {
                        const p = st.sigsP[l];
                        return [1, 10, 2, 20, 4, 40, 5, 50].includes(p);
                    });
                    
                    for (let l = 0; l < 4; l++) { if (checkPedActive(l)) { pLSU = l; break; } }
                    if (pLSU === -1) { for (let l = 4; l < 8; l++) { if (checkPedActive(l)) { pLSU = l; break; } } }

                    if (pLSU !== -1) {
                        let currentPhaseTime = 0;
                        let foundFirstGreen = false;
                        stepsInPhase.forEach(st => {
                            const pCode = st.sigsP[pLSU];
                            if (pCode === 1 || pCode === 10) {
                                if (!foundFirstGreen) { phaseData[pIdx].delay = currentPhaseTime; foundFirstGreen = true; }
                                phaseData[pIdx].g += st.min;
                            } else if ([2, 20, 4, 40, 5, 50].includes(pCode)) { 
                                phaseData[pIdx].f += st.min; 
                            }
                            currentPhaseTime += st.min;
                        });
                        if (phaseData[pIdx].g > 0 || phaseData[pIdx].f > 0) {
                            const v = phaseData[pIdx].vId;
                            phaseData[pIdx].pId = (v > 0 && v % 2 === 0) ? (v + 100) : (pLSU + 101);
                        }
                    }
                }
                return { phaseData, rawSteps };
            };

            if (optMap) {
                for (let m = 0; m < 6; m++) {
                    if (!junction.signalMaps[m]) junction.signalMaps[m] = createEmptySignalMap();
                    const sm = junction.signalMaps[m];
                    const startRowA = baseRowMapStart + (m * 67) + 3;
                    const startRowB = startRowA + 32;

                    const { phaseData: dataA, rawSteps: stepsA } = processRingData(startRowA, baseMovA);
                    // B링 분석 시 A링의 EOP 행 위치를 함께 전달하여 동기화
                    const { phaseData: dataB, rawSteps: stepsB } = processRingData(startRowB, baseMovB, startRowA);

                    // 엑셀 시그널맵이 완전히 비어있을 경우 (모든 step의 minTm 합이 0), 기존 데이터 덮어쓰기 방지
                    const sumMinA = stepsA.reduce((sum, s) => sum + s.minTm, 0);
                    const sumMinB = stepsB.reduce((sum, s) => sum + s.minTm, 0);
                    if (sumMinA === 0 && sumMinB === 0 && sm.stepsA && sm.stepsA.some(s => s.minTm > 0)) {
                        continue; // 기존 시그널맵 유지
                    }

                    // [보행정보 상호 보완] A/B링 중 한쪽에만 보행신호가 배정된 경우 동일 현시 상호 복사 (단일/통합 횡단보도 채널 지원)
                    const hasPedA = dataA.some(d => d.g > 0 || d.f > 0);
                    const hasPedB = dataB.some(d => d.g > 0 || d.f > 0);
                    if (!hasPedA && hasPedB) {
                        for (let pIdx = 0; pIdx < 8; pIdx++) {
                            if (dataB[pIdx].g > 0 || dataB[pIdx].f > 0) {
                                dataA[pIdx].pId = dataB[pIdx].pId;
                                dataA[pIdx].g = dataB[pIdx].g;
                                dataA[pIdx].f = dataB[pIdx].f;
                                dataA[pIdx].delay = dataB[pIdx].delay;
                            }
                        }
                    } else if (hasPedA && !hasPedB) {
                        for (let pIdx = 0; pIdx < 8; pIdx++) {
                            if (dataA[pIdx].g > 0 || dataA[pIdx].f > 0) {
                                dataB[pIdx].pId = dataA[pIdx].pId;
                                dataB[pIdx].g = dataA[pIdx].g;
                                dataB[pIdx].f = dataA[pIdx].f;
                                dataB[pIdx].delay = dataA[pIdx].delay;
                            }
                        }
                    }

                    sm.stepsA = stepsA;
                    sm.stepsB = stepsB;

                    sm.movA = dataA.map(d => d.vId);
                    sm.movB = dataB.map(d => d.vId);
                    sm.pedMovA = dataA.map(d => d.pId);
                    sm.pedMovB = dataB.map(d => d.pId);
                    sm.yellowA = dataA.map(d => d.yellow);
                    sm.yellowB = dataB.map(d => d.yellow);
                    sm.minGreenA = dataA.map(d => d.minGreen);
                    sm.minGreenB = dataB.map(d => d.minGreen);
                    sm.pedGreenA = dataA.map(d => d.g);
                    sm.pedGreenB = dataB.map(d => d.g);
                    sm.pedFlashA = dataA.map(d => d.f);
                    sm.pedFlashB = dataB.map(d => d.f);
                    sm.pedDelayA = dataA.map(d => d.delay || 0);
                    sm.pedDelayB = dataB.map(d => d.delay || 0);
                    sm.pedA = dataA.map(d => d.g + d.f);
                    sm.pedB = dataB.map(d => d.g + d.f);
                }
            }

            // [3] 일계획 및 시간계획 분석 (1-indexed getVal 오프셋 및 동적 컬럼 탐색 적용)
            const dayPlansFound = {};
            const tpPlansDict = {};
            for (let r = 1; r < sheetData.length; r++) {
                for (let c = 1; c < 60; c++) {
                    const cellVal = String(getVal(r, c) || "");
                    const cleanVal = cellVal.replace(/\s/g, '');
                    if (cleanVal.includes('일계획(')) {
                        const dMatch = cleanVal.match(/일계획\((\d+)\)/);
                        if (dMatch) {
                            const dNo = parseInt(dMatch[1]), slots = [];
                            let timeCol = -1, cycCol = -1, idxCol = -1;
                            for (let colSearch = c; colSearch < c + 12; colSearch++) {
                                const hVal = String(getVal(r + 1, colSearch) || "").toLowerCase();
                                if (hVal.includes("시간") || hVal.includes("time")) timeCol = colSearch;
                                if (hVal.includes("주기") || hVal.includes("cyc")) cycCol = colSearch;
                                if (hVal.includes("index") || hVal.includes("인덱스") || hVal.includes("idx")) idxCol = colSearch;
                            }
                            if (timeCol === -1) timeCol = c + 1;
                            if (cycCol === -1) cycCol = c + 2;
                            if (idxCol === -1) idxCol = c + 3;

                            for (let sr = r + 2; sr < r + 18; sr++) {
                                let vTime = getVal(sr, timeCol), tStr = "-1";
                                if (typeof vTime === 'number') {
                                    const tot = Math.round(vTime * 1440);
                                    tStr = `${String(Math.floor(tot/60)).padStart(2,'0')}:${String(tot%60).padStart(2,'0')}`;
                                } else {
                                    tStr = String(vTime || "-1").trim();
                                }
                                const cyc = parseInt(getVal(sr, cycCol)) || 0;
                                const tIdx = parseInt(getVal(sr, idxCol)) || 0;
                                if (cyc > 0 || (tStr !== "-1" && tStr !== "")) {
                                    slots.push({ time: tStr, cycle: cyc, tpIdx: tIdx });
                                }
                            }
                            dayPlansFound[dNo] = slots;
                        }
                    }
                    if (cleanVal.includes('시간계획(')) {
                        const tMatch = cleanVal.match(/시간계획\((\d+)\)/);
                        if (tMatch) {
                            const tpIdx = parseInt(tMatch[1]), baseR = r + 2;
                            const tpPlans = Array(16).fill(null);
                            
                            // 1. 헤더 행(r + 1)에서 컬럼 위치 자동 탐색
                            const cycCols = [], idxCols = [], offCols = [], spCols = [], noCols = [];
                            for (let col = 1; col <= 80; col++) {
                                const hVal = String(getVal(r + 1, col) || "").toLowerCase().replace(/\s/g, '');
                                if (hVal.includes("cycle") || hVal.includes("주기")) cycCols.push(col);
                                else if (hVal.includes("index") || hVal.includes("인덱스") || hVal === "패턴") idxCols.push(col);
                                else if (hVal.includes("offset") || hVal.includes("옵셋")) offCols.push(col);
                                else if (hVal.includes("split") || hVal.includes("스플릿")) spCols.push(col);
                                else if (hVal === "no") noCols.push(col);
                            }
                            
                            const cycCL = cycCols[0] || 3, cycCR = cycCols[1] || (cycCols[0] ? cycCols[0] + 25 : 28);
                            const offCL = offCols[0] || 7, offCR = offCols[1] || (offCols[0] ? offCols[0] + 22 : 29);
                            const spCL = spCols[0] || 13, spCR = spCols[1] || (spCols[0] ? spCols[0] + 22 : 35);
                            const noCL = noCols[0] || 1, noCR = noCols[1] || (noCols[0] ? noCols[0] + 25 : 26);

                            let lastCycL = 100, lastCycR = 100;

                            // 2. 엑셀 구조 스캔 (최대 30행)
                            let rA = baseR;
                            while (rA < baseR + 30 && rA < sheetData.length) {
                                // 다음 표(예: 시간계획(2)) 시작을 만나면 중단
                                const firstCell = String(getVal(rA, 1) || "").replace(/\s/g, '');
                                if (firstCell.includes('시간계획(') || firstCell.includes('일계획(')) break;

                                const rB = rA + 1;

                                const idxCL = idxCols[0] || 5, idxCR = idxCols[1] || (idxCols[0] ? idxCols[0] + 25 : 30);
                                
                                // [좌측 테이블]
                                const parsedIdxL = parseInt(getVal(rA, idxCL));
                                if (!isNaN(parsedIdxL) && parsedIdxL >= 1 && parsedIdxL <= 16) {
                                    const parsedCycL = parseInt(getVal(rA, cycCL));
                                    if (!isNaN(parsedCycL) && parsedCycL > 0) lastCycL = parsedCycL;
                                    
                                    const offL = parseInt(getVal(rA, offCL)) || 0;
                                    
                                    const splitColsL = [];
                                    const maxL = (noCR > spCL) ? noCR : spCL + 15;
                                    for (let sc = spCL; sc < maxL && splitColsL.length < 8; sc++) {
                                        const v = getVal(rA, sc);
                                        if (v !== null && v !== undefined && String(v).trim() !== '') splitColsL.push(sc);
                                    }
                                    const sAL = splitColsL.map(sc => parseInt(getVal(rA, sc)) || 0);
                                    const sBL = splitColsL.map(sc => parseInt(getVal(rB, sc)) || 0);
                                    while (sAL.length < 8) sAL.push(0);
                                    while (sBL.length < 8) sBL.push(0);

                                    tpPlans[parsedIdxL - 1] = {
                                        cycle: lastCycL,
                                        offset: offL,
                                        splitA: sAL,
                                        splitB: sBL
                                    };
                                }

                                // [우측 테이블]
                                const parsedIdxR = parseInt(getVal(rA, idxCR));
                                if (!isNaN(parsedIdxR) && parsedIdxR >= 1 && parsedIdxR <= 16) {
                                    const parsedCycR = parseInt(getVal(rA, cycCR));
                                    if (!isNaN(parsedCycR) && parsedCycR > 0) lastCycR = parsedCycR;
                                    
                                    const offR = parseInt(getVal(rA, offCR)) || 0;

                                    const splitColsR = [];
                                    const maxR = spCR + 15;
                                    for (let sc = spCR; sc < maxR && splitColsR.length < 8; sc++) {
                                        const v = getVal(rA, sc);
                                        if (v !== null && v !== undefined && String(v).trim() !== '') splitColsR.push(sc);
                                    }
                                    const sAR = splitColsR.map(sc => parseInt(getVal(rA, sc)) || 0);
                                    const sBR = splitColsR.map(sc => parseInt(getVal(rB, sc)) || 0);
                                    while (sAR.length < 8) sAR.push(0);
                                    while (sBR.length < 8) sBR.push(0);

                                    tpPlans[parsedIdxR - 1] = {
                                        cycle: lastCycR,
                                        offset: offR,
                                        splitA: sAR,
                                        splitB: sBR
                                    };
                                }
                                
                                rA += 2; // 다음 패턴 (A, B 두 줄 차지하므로 +2)
                            }

                            tpPlansDict[tpIdx] = tpPlans;
                        }
                    }
                }
            }

            if (optTod) {
                // [4] 스케줄(schedules) 매핑: 일계획(dayPlansFound) 기준 (1~10 지원)
                for (let dK = 1; dK <= 10; dK++) {
                    let daily = dayPlansFound[dK];
                    // 만약 시차맵(6~10)이 엑셀에 없다면 일반맵(1~5)의 스케줄을 하위호환 복사
                    if (!daily && dK > 5) {
                        daily = dayPlansFound[dK - 5];
                    }
                    if (!daily) continue;
                    
                    const dIdx = dK - 1;
                    junction.dayPlanMapIds[dIdx] = (dK > 5 ? dK - 6 : dK - 1);
                    junction.schedules[dIdx] = Array.from({ length: 16 }, (_, sI) => {
                        const s = daily[sI]; if (!s) return { h: -1, m: 0, cycle: 100, idx: sI + 1 };
                        const [h, m] = s.time.split(':').map(Number);
                        return { h: isNaN(h) ? -1 : h, m: isNaN(m) ? 0 : m, cycle: s.cycle, idx: s.tpIdx || (sI + 1) };
                    });
                }

                // [5] 패턴(dayPlans) 매핑: 시간계획(tpPlansDict) 기준, 일계획 존재 여부와 무관하게 항상 매핑
                for (let dIdx = 0; dIdx < 10; dIdx++) {
                    junction.dayPlans[dIdx] = Array.from({ length: 16 }, (_, sI) => {
                        const targetTpIdx = dIdx + 1; // 일반맵(0~4) -> 1~5, 시차맵(5~9) -> 6~10
                        const tPlans = tpPlansDict[targetTpIdx] || [];
                        
                        // TOD 스케줄에서 해당 슬롯(sI)이 사용하는 패턴(idx)을 찾아 매핑 (Flattening)
                        const s = junction.schedules && junction.schedules[dIdx] ? junction.schedules[dIdx][sI] : null; const pIdx = (s && s.idx) ? s.idx - 1 : sI; const pl = tPlans[pIdx];
                        const existingPlan = (junction.dayPlans && junction.dayPlans[dIdx] && junction.dayPlans[dIdx][sI]) 
                            ? junction.dayPlans[dIdx][sI] 
                            : { cycle: 100, offset: 0, splitA: Array(8).fill(0), splitB: Array(8).fill(0) };

                        // [수정] 엑셀에 데이터가 없으면 기존 값을 유지하는게 아니라 공란으로 덮어써서 비워야 함.
                        if (!pl) return { cycle: 0, offset: 0, splitA: Array(8).fill(0), splitB: Array(8).fill(0) };
                        
                        // 엑셀에서 읽어온 패턴의 splitA 합계가 0이면 비어있는 것으로 간주하고 기존 데이터 유지 (덮어쓰기 방지)
                        const sumA = pl.splitA ? pl.splitA.reduce((a,b)=>a+b, 0) : 0;
                        if (sumA === 0) {
                            return { cycle: 0, offset: 0, splitA: Array(8).fill(0), splitB: Array(8).fill(0) };
                        }

                        return { cycle: pl.cycle || existingPlan.cycle, offset: pl.offset !== undefined ? pl.offset : existingPlan.offset, splitA: [...pl.splitA], splitB: [...pl.splitB] };
                    });
                }
            }
            
            // [6] 특수기능 예약계획(10개 항목) 분석 및 적재
            let reservationsFound = null;
            for (let r = 1; r <= Math.min(60, sheetData.length); r++) {
                for (let c = 1; c <= 40; c++) {
                    const cellVal = String(getVal(r, c) || '').replace(/\s/g, '');
                    if (cellVal.includes('예약계획')) {
                        let itemCol = -1, monthCol = -1, dayCol = -1, dowCol = -1, startCol = -1, endCol = -1, funcCol = -1, mapCol = -1;
                        for (let col = c; col <= c + 25; col++) {
                            const h = String(getVal(r + 1, col) || '').replace(/\s/g, '');
                            if (h.includes('항목')) itemCol = col;
                            else if (h.includes('월')) monthCol = col;
                            else if (h.includes('요일')) dowCol = col;
                            else if (h.includes('일')) dayCol = col;
                            else if (h.includes('시작')) startCol = col;
                            else if (h.includes('종료')) endCol = col;
                            else if (h.includes('기능')) funcCol = col;
                            else if (h.includes('시차')) mapCol = col;
                        }

                        if (itemCol === -1) itemCol = c;
                        if (monthCol === -1) monthCol = c + 2;
                        if (dayCol === -1) dayCol = c + 4;
                        if (dowCol === -1) dowCol = c + 6;
                        if (startCol === -1) startCol = c + 8;
                        if (endCol === -1) endCol = c + 10;
                        if (funcCol === -1) funcCol = c + 12;
                        if (mapCol === -1) mapCol = c + 16;

                        const parseTime = (v) => {
                            if (v === null || v === undefined || v === '') return { h: '', m: '' };
                            if (typeof v === 'number') {
                                const tot = Math.round(v * 1440);
                                return { h: Math.floor(tot / 60), m: tot % 60 };
                            }
                            const parts = String(v).trim().split(':');
                            if (parts.length >= 2) {
                                const h = parseInt(parts[0]);
                                const m = parseInt(parts[1]);
                                return { h: isNaN(h) ? '' : h, m: isNaN(m) ? '' : m };
                            }
                            return { h: '', m: '' };
                        };

                        reservationsFound = [];
                        for (let k = 0; k < 10; k++) {
                            const rowIdx = r + 2 + k;
                            const sT = parseTime(getVal(rowIdx, startCol));
                            const eT = parseTime(getVal(rowIdx, endCol));
                            reservationsFound.push({
                                month: parseInt(getVal(rowIdx, monthCol)) || 0,
                                day: parseInt(getVal(rowIdx, dayCol)) || 0,
                                dow: (() => { const d = parseInt(getVal(rowIdx, dowCol)) || 0; return (d >= 0 && d <= 9) ? d : 0; })(),
                                startH: sT.h,
                                startM: sT.m,
                                endH: eT.h,
                                endM: eT.m,
                                func: parseInt(getVal(rowIdx, funcCol)) || 0,
                                mapIdx: parseInt(getVal(rowIdx, mapCol)) || 0
                            });
                        }
                        break;
                    }
                }
                if (reservationsFound) break;
            }

            if (reservationsFound) {
                junction.reservations = reservationsFound;
                console.log(`[Excel Load] 교차로 [${junction.name || junction.id}] 예약계획 10개 적재 완료`);
            }

            junction._isDirty = true;
            junction._detailLoaded = true;
            successCount++;
            addToList(file.name, 'success');
        } catch (err) {
            console.error(file.name, err);
            addToList(file.name, 'fail', err.message);
        }
    }
    updateProgress(100, "분석 완료!");
    setTimeout(() => {
        window.SigmaUX.toast(`분석 완료: 총 ${files.length}개 중 ${successCount}개 성공`, 'success');
        if (typeof renderRingTables === 'function') renderRingTables();
        if (typeof renderSummaryTable === 'function') renderSummaryTable();
        if (typeof refreshDBStats === 'function') refreshDBStats();
        if (typeof renderGroupList === 'function') renderGroupList();
        input.value = '';
    }, 500);
}

function processGeoJSON(json) {
    try {
        const data = typeof json === 'string' ? JSON.parse(json) : json;
        if (typeof STATE !== 'undefined') {
            STATE.coordLinkGeoJson = data;
        }
        if (STATE.geoJsonLayer && window.map) {
            window.map.removeLayer(STATE.geoJsonLayer);
            STATE.geoJsonLayer = null;
        }

        const btn = document.getElementById('btn-road-network-toggle');
        if (btn) btn.classList.add('active');

        // RoadManager가 존재하는 경우 5,285개 SVG/Tooltip 이중 생성 없이 Canvas+Viewport 컬링 엔진으로 직접 주입
        if (window.RoadManager) {
            console.log("[Data] Injecting GeoJSON into RoadManager for editing...");
            window.RoadManager.importJSON(data);
            return;
        }

        // Fallback (RoadManager 미로드 시에만 Canvas 기반 경량 렌더링)
        const canvasRenderer = L.canvas({ padding: 0.5 });
        STATE.geoJsonLayer = L.geoJSON(data, {
            renderer: canvasRenderer,
            interactive: false,
            style: (f) => {
                const props = f.properties;
                const gid = props.group || props.group_id || props.GroupID || props.link_id || props.id;
                const color = getGroupColor(gid);
                return {
                    color: color,
                    weight: (typeof STATE !== 'undefined' && STATE.groupLineWeight) ? STATE.groupLineWeight : 5.5,
                    opacity: 0.4,
                    lineJoin: 'round',
                    lineCap: 'round',
                    fillColor: color,
                    fillOpacity: 0.05,
                    className: 'group-line'
                };
            }
        }).addTo(window.map);
    } catch (e) { console.error("Link GeoJSON Style Error:", e); }
}

function processBoundaryGeoJSON(json) {
    try {
        const data = typeof json === 'string' ? JSON.parse(json) : json;
        STATE.boundaryGeoJson = data;
        if (STATE.boundaryLayer && window.map) window.map.removeLayer(STATE.boundaryLayer);
        STATE.boundaryLayer = L.geoJSON(data, {
            interactive: false,
            style: { color: "#555", weight: 2, fillOpacity: 0.1, dashArray: '5,5' }
        }).addTo(window.map);
    } catch (e) { console.error("Boundary GeoJSON Error:", e); }
}

function createEmptySignalMap() {
    return { movA:Array(8).fill(0), movB:Array(8).fill(0), pedMovA:Array(8).fill(0), pedMovB:Array(8).fill(0), mainMovements:['A0','B0'], yellowA:[3,3,3,3,0,0,0,0], yellowB:[3,3,3,3,0,0,0,0], allredA:[2,2,2,2,0,0,0,0], allredB:[2,2,2,2,0,0,0,0], pedA:[0,15,0,15,0,0,0,0], pedB:[0,15,0,15,0,0,0,0], pedDelayA:[0,2,0,2,0,0,0,0], pedDelayB:[0,2,0,2,0,0,0,0], pedFlashA:Array(8).fill(0), pedFlashB:Array(8).fill(0), pedGreenA:Array(8).fill(0), pedGreenB:Array(8).fill(0), startTime:"", endTime:"" };
}

function parseExtraConfigs(j, row) {
    if (!row) return;
    const fStr = row["FlashCfg"];
    if (fStr && fStr.includes('|')) {
        const p = fStr.split('|'); j.flashEnable = p[0] === '1';
        j.flashTimes = (p[1]||"").split(';').map(s=>{ const b=s.split(','); return b.length>=2?{s:b[0],e:b[1]}:null; }).filter(t=>t);
        j.flashYellows = (p[2]||"").split(';').filter(v=>v).map(Number); j.flashReds = (p[3]||"").split(';').filter(v=>v).map(Number);
    }

    const arrowStr = row["ArrowConfigs"];
    j.arrowConfigs = {};
    j.customAngles = {};
    if (arrowStr) {
        arrowStr.split(';').forEach(conf => {
            const parts = conf.split(':');
            if (parts.length >= 3 && parts[0] === '_custom_angles') {
                j.customAngles[parts[1]] = parseInt(parts[2]) || 0;
            } else if (parts[0] === '_reservations') {
                try { j.reservations = JSON.parse(decodeURIComponent(parts.slice(1).join(':'))); } catch(e){}
            } else if (parts.length >= 4) {
                const mov = parseInt(parts[0]);
                if (!j.arrowConfigs[mov]) j.arrowConfigs[mov] = [];
                j.arrowConfigs[mov].push({
                    dLat: parseFloat(parts[1]) || 0,
                    dLng: parseFloat(parts[2]) || 0,
                    rot: parseInt(parts[3]) || 0
                });
            }
        });
    }

    // 신규 물리 분리 컬럼 reservations 우선 파싱 (문자열 또는 JSON 객체)
    const resRaw = row["Reservations"] || row["reservations"];
    if (resRaw) {
        try {
            j.reservations = typeof resRaw === 'string' ? JSON.parse(resRaw) : resRaw;
        } catch(e) {}
    }
}

