self.onmessage = function(e) {
    const { type, csv } = e.data;
    
    if (type === 'signalMaps') {
        const parsed = parseSignalMaps(csv);
        self.postMessage({ type: 'signalMaps_done', data: parsed });
    } else if (type === 'todPlans') {
        const parsed = parseTodPlans(csv);
        self.postMessage({ type: 'todPlans_done', data: parsed });
    }
};

function parseSignalMaps(csv) {
    const lines = csv.trim().split(/\r?\n/);
    if (lines.length < 2) return [];
    
    const headers = lines[0].replace(/^\ufeff/, '').split(',').map(h => h.replace(/^"|"$/g, '').trim());
    
    const idIdx = headers.findIndex(h => h === "ID" || h === "id");
    const mapIdxIdx = headers.findIndex(h => h === "MapIdx");
    
    const fields = ["movA","movB","pedMovA","pedMovB","yellowA","yellowB","allredA","allredB","pedA","pedB","pedDelayA","pedDelayB","pedFlashA","pedFlashB","pedGreenA","pedGreenB"];
    const fieldIndices = fields.map(f => headers.findIndex(h => h === f));
    const mainMovIdx = headers.findIndex(h => h === "mainMovements");
    const rawStepsIdx = headers.findIndex(h => h === "rawSteps");

    const results = [];

    for (let i = 1; i < lines.length; i++) {
        const line = lines[i];
        if (!line) continue;
        const cols = [];
        let start = 0, inQ = false, inBracket = false;
        
        const parseVal = (str) => {
            let v = str.trim();
            if (v.startsWith('"') && v.endsWith('"')) {
                return v.substring(1, v.length - 1).replace(/""/g, '"');
            }
            return v;
        };
        for (let c = 0; c < line.length; c++) {
            const ch = line[c];
            if (ch === '"') inQ = !inQ;
            else if (ch === '[' && !inQ) inBracket = true;
            else if (ch === ']' && !inQ) inBracket = false;
            else if (ch === ',' && !inQ && !inBracket) {
                cols.push(parseVal(line.substring(start, c)));
                start = c + 1;
            }
        }
        cols.push(parseVal(line.substring(start)));

        let jid = cols[idIdx]; 
        if (!jid) continue;
        const midx = parseInt(cols[mapIdxIdx]); 
        if (isNaN(midx) || midx >= 10) continue;
        
        const mapData = {};
        
        for (let f = 0; f < fields.length; f++) {
            const cIdx = fieldIndices[f];
            if (cIdx !== -1 && cols[cIdx] !== undefined) {
                let vStr = String(cols[cIdx]).trim();
                if (vStr.startsWith('[') && vStr.endsWith(']')) {
                    vStr = vStr.slice(1, -1);
                }
                const delim = vStr.includes(';') ? ';' : ',';
                mapData[fields[f]] = vStr ? vStr.split(delim).map(v => parseInt(v.trim()) || 0) : [0, 0, 0, 0, 0, 0, 0, 0];
            }
        }
        
        if (mainMovIdx !== -1 && cols[mainMovIdx]) {
            let mmStr = String(cols[mainMovIdx]).trim();
            if (mmStr.startsWith('[') && mmStr.endsWith(']')) {
                mmStr = mmStr.slice(1, -1);
            }
            const delim = mmStr.includes(';') ? ';' : ',';
            mapData.mainMovements = mmStr.split(delim).map(s => s.replace(/^"|"$/g, '').trim()).filter(Boolean);
        }
        
        if (rawStepsIdx !== -1 && cols[rawStepsIdx]) {
            const rawStr = cols[rawStepsIdx];
            // 통계 및 기본 렌더링에 필요한 ipdCustomArrows / reservations만 선택적 추출하고,
            // 81만여 개 스텝 객체 일괄 생성/복제(OOM 원인)를 막기 위해 rawSteps 문자열을 지연 파싱용으로 보존
            mapData._rawStepsJson = rawStr;
            if (rawStr.indexOf('ipdCustomArrows') !== -1 || rawStr.indexOf('reservations') !== -1) {
                try {
                    const rs = JSON.parse(rawStr);
                    if (rs && rs.ipdCustomArrows) mapData.ipdCustomArrows = rs.ipdCustomArrows;
                    if (rs && rs.reservations) mapData.reservations = rs.reservations;
                } catch(e) {}
            }
        }
        
        results.push({ jid, midx, mapData });
    }
    
    return results;
}

const NO_SLOT_RANGES = [
    [0],
    [1, 2, 3],
    [4, 5, 6],
    [7, 8, 9],
    [10, 11, 12],
    [13, 14, 15]
];

function organizeTodRowInWorker(validItems) {
    // 1. 주기가 낮고, 시작시간이 빠른 순 정렬 (organizeUticTodPlans 1:1 동일)
    if (validItems.length > 1) {
        validItems.sort((a, b) => {
            if (a.cycle !== b.cycle) return a.cycle - b.cycle;
            return a.timeMinutes - b.timeMinutes;
        });
    }

    // 2. 동일 주기별 그룹화
    const cycleGroups = [];
    for (let i = 0; i < validItems.length; i++) {
        const item = validItems[i];
        let lastGroup = cycleGroups[cycleGroups.length - 1];
        if (!lastGroup || lastGroup.cycle !== item.cycle) {
            lastGroup = { cycle: item.cycle, items: [] };
            cycleGroups.push(lastGroup);
        }
        lastGroup.items.push(item);
    }

    // 3. 시간계획 16개 슬롯 초기화
    const dayPlans = new Array(16);
    for (let i = 0; i < 16; i++) {
        dayPlans[i] = {
            cycle: 0,
            offset: 0,
            splitA: [0, 0, 0, 0, 0, 0, 0, 0],
            splitB: [0, 0, 0, 0, 0, 0, 0, 0]
        };
    }

    // 4. NO 1~6에 순서대로 배치
    let currentNoIdx = 0;
    for (let g = 0; g < cycleGroups.length && currentNoIdx < 6; g++) {
        const group = cycleGroups[g];
        let itemIdxInGroup = 0;
        while (itemIdxInGroup < group.items.length && currentNoIdx < 6) {
            const slotsForThisNo = NO_SLOT_RANGES[currentNoIdx];
            let slotPos = 0;
            while (slotPos < slotsForThisNo.length && itemIdxInGroup < group.items.length) {
                const targetSlot = slotsForThisNo[slotPos];
                const planItem = group.items[itemIdxInGroup];
                dayPlans[targetSlot] = {
                    cycle: planItem.cycle,
                    offset: planItem.offset,
                    splitA: planItem.splitA.slice(),
                    splitB: planItem.splitB.slice()
                };
                planItem.assignedIndex = targetSlot + 1;
                slotPos++;
                itemIdxInGroup++;
            }
            currentNoIdx++;
        }
    }

    // 5. 상단 일계획(schedules): 운영 시간 흐름 순 정렬
    const scheduleItems = validItems.slice().sort((a, b) => a.timeMinutes - b.timeMinutes);
    const schedules = new Array(16);
    for (let sIdx = 0; sIdx < 16; sIdx++) {
        if (sIdx < scheduleItems.length) {
            const it = scheduleItems[sIdx];
            schedules[sIdx] = {
                sIdx,
                h: it.h,
                m: it.m,
                cycle: it.cycle,
                idx: it.assignedIndex
            };
        } else {
            schedules[sIdx] = {
                sIdx,
                h: -1,
                m: 0,
                cycle: 0,
                idx: sIdx + 1
            };
        }
    }

    return { dayPlans, schedules };
}

function parseTodPlans(csv) {
    const lines = csv.trim().split(/\r?\n/); 
    if (lines.length < 2) return [];
    
    const headers = lines[0].replace(/^\ufeff/, '').split(',').map(h => h.replace(/^"|"$/g, '').trim());
    
    const idIdx = headers.findIndex(h => h === "ID" || h === "id");
    const dayPlanIdx = headers.findIndex(h => h === "Day_plan");
    const sigMapIdx = headers.findIndex(h => h === "SignalMap");
    
    const tpIndices = [];
    for (let i = 1; i <= 16; i++) {
        tpIndices.push(headers.findIndex(h => h === `Time_plan${i}`));
    }

    const results = [];

    for (let i = 1; i < lines.length; i++) {
        const line = lines[i];
        if (!line) continue;
        const cols = [];
        let start = 0, inQ = false;
        for (let c = 0; c < line.length; c++) {
            const ch = line[c];
            if (ch === '"') inQ = !inQ;
            else if (ch === ',' && !inQ) { cols.push(line.substring(start, c).replace(/^"|"$/g,'').trim()); start = c + 1; }
        }
        cols.push(line.substring(start).replace(/^"|"$/g,'').trim());
        
        let jid = cols[idIdx]; 
        if (!jid) continue;
        const d_plan = parseInt(cols[dayPlanIdx]); 
        if (isNaN(d_plan) || d_plan < 1 || d_plan > 10) continue;
        
        const dIdx = d_plan - 1;
        const mapId = parseInt(cols[sigMapIdx]) || 0;
        const validItems = [];
        
        for (let sIdx = 0; sIdx < 16; sIdx++) {
            const slotIdx = tpIndices[sIdx];
            if (slotIdx === -1) continue;
            const slot = cols[slotIdx]; 
            if (!slot || slot.startsWith('-1|') || slot === '-1') continue;
            
            const p = slot.split('|');
            let h = null, m = 0;
            if (p[0] === "-1" || p[0] === "-1:0") {
                continue;
            } else if (p[0].includes(':')) { 
                const hm = p[0].split(':'); 
                h = parseInt(hm[0]) || 0; 
                m = parseInt(hm[1]) || 0; 
            } else if (p[0] !== "") {
                h = parseInt(p[0]) || 0;
            }

            const spA = [0, 0, 0, 0, 0, 0, 0, 0];
            const spB = [0, 0, 0, 0, 0, 0, 0, 0];
            let sumA = 0, sumB = 0;
            if (p[3]) {
                const rawA = p[3].split(';');
                for (let k = 0; k < 8 && k < rawA.length; k++) {
                    const v = parseInt(rawA[k]) || 0;
                    spA[k] = v;
                    sumA += v;
                }
            }
            if (p[4]) {
                const rawB = p[4].split(';');
                for (let k = 0; k < 8 && k < rawB.length; k++) {
                    const v = parseInt(rawB[k]) || 0;
                    spB[k] = v;
                    sumB += v;
                }
            }
            const rawCycle = p[1] ? (parseInt(p[1]) || 0) : 0;
            const isBlank = (h === -1) || ((h === 0 || h === null) && m === 0 && sumA === 0 && sumB === 0) || (rawCycle === 0 && sumA === 0 && sumB === 0);
            if (isBlank) continue;

            const effH = h !== null ? h : 0;
            const effCycle = rawCycle > 0 ? rawCycle : (sumA > 0 ? sumA : (sumB > 0 ? sumB : 100));
            const effOffset = p[2] ? (parseInt(p[2]) || 0) : 0;

            validItems.push({
                origIdx: validItems.length,
                h: effH,
                m,
                timeMinutes: effH * 60 + m,
                cycle: effCycle,
                offset: effOffset,
                splitA: spA,
                splitB: spB,
                assignedIndex: null
            });
        }

        const organized = organizeTodRowInWorker(validItems);
        results.push({
            jid,
            dIdx,
            mapId,
            dayPlans: organized.dayPlans,
            schedules: organized.schedules
        });
    }
    
    return results;
}
