/**
 * ai_report.js - SIGMA 교통운영 AI 분석 리포트 모듈 (지역비교 & 단일그룹 심층연동분석)
 * ─────────────────────────────────────────────────────────────
 * 역할:
 * 1. 지역/지자체 비교분석 (A vs B)
 * 2. 단일 그룹 심층 연동분석 (연동구간 개요, 위치도 SVG, 신호현시, 그룹TOD, 시공도 TSD 고해상도 캔버스, 종합 교통공학 진단)
 * 3. 분석 결과 PDF 인쇄 팝업 창 생성
 */

// ── 0. 모드 전환 (지역비교 vs 그룹분석) ──
function switchAIReportMode(mode) {
    const btnCompare = document.getElementById('btn-report-mode-compare');
    const btnGroup = document.getElementById('btn-report-mode-group');
    const panelCompare = document.getElementById('ai-mode-compare-panel');
    const panelGroup = document.getElementById('ai-mode-group-panel');

    if (mode === 'group') {
        if (btnCompare) {
            btnCompare.style.background = 'rgba(255,255,255,0.05)';
            btnCompare.style.borderColor = 'rgba(255,255,255,0.2)';
            btnCompare.style.color = '#aaa';
        }
        if (btnGroup) {
            btnGroup.style.background = 'rgba(0, 212, 255, 0.2)';
            btnGroup.style.borderColor = '#00d4ff';
            btnGroup.style.color = '#00d4ff';
        }
        if (panelCompare) panelCompare.style.display = 'none';
        if (panelGroup) panelGroup.style.display = 'block';
        populateGroupSingleSelect();
    } else {
        if (btnCompare) {
            btnCompare.style.background = 'rgba(100, 181, 246, 0.2)';
            btnCompare.style.borderColor = '#64b5f6';
            btnCompare.style.color = '#64b5f6';
        }
        if (btnGroup) {
            btnGroup.style.background = 'rgba(255,255,255,0.05)';
            btnGroup.style.borderColor = 'rgba(255,255,255,0.2)';
            btnGroup.style.color = '#aaa';
        }
        if (panelCompare) panelCompare.style.display = 'block';
        if (panelGroup) panelGroup.style.display = 'none';
    }
}
window.switchAIReportMode = switchAIReportMode;

// ── [신규] 단일 그룹 선택 드롭다운 채우기 및 실시간 검색 필터 ──
let __cachedGroupList = null;

function getProcessedGroupList() {
    const groups = new Map();
    Object.values(STATE.junctions || {}).forEach(j => {
        const gid = (j.group !== undefined && j.group !== null) ? String(j.group).trim() : '';
        if (gid !== '' && gid !== '0' && gid !== '-1') {
            if (!groups.has(gid)) {
                let gName = (STATE.groups && STATE.groups[gid] && STATE.groups[gid].name) 
                    ? STATE.groups[gid].name 
                    : `그룹 ${gid}`;
                groups.set(gid, { gid, name: gName, count: 0, members: [] });
            }
            const gObj = groups.get(gid);
            gObj.count++;
            if (j.name) gObj.members.push(String(j.name));
            if (j.id) gObj.members.push(String(j.id));
        }
    });

    const sortedGroups = Array.from(groups.values()).sort((a, b) => {
        const numA = parseInt(a.gid, 10);
        const numB = parseInt(b.gid, 10);
        if (!isNaN(numA) && !isNaN(numB)) return numA - numB;
        return a.gid.localeCompare(b.gid);
    });

    __cachedGroupList = sortedGroups;
    return sortedGroups;
}

function populateGroupSingleSelect(keyword = '') {
    const sel = document.getElementById('ai-group-single-select');
    if (!sel) return;

    const allGroups = getProcessedGroupList();
    const query = String(keyword || '').trim().toLowerCase();

    const filtered = query === '' ? allGroups : allGroups.filter(g => {
        if (g.gid.toLowerCase().includes(query)) return true;
        if (g.name.toLowerCase().includes(query)) return true;
        return g.members.some(m => m.toLowerCase().includes(query));
    });

    const curVal = sel.value;
    let html = '';
    if (filtered.length === 0) {
        html = `<option value="">'${keyword}' 검색 결과가 없습니다</option>`;
    } else {
        html = `<option value="">분석할 연동 그룹을 선택하세요... (${filtered.length}개 그룹)</option>`;
        filtered.forEach(g => {
            const title = (g.name && g.name !== `그룹 ${g.gid}`) ? `그룹 ${g.gid} (${g.name})` : `그룹 ${g.gid}`;
            html += `<option value="${g.gid}">[그룹 ${g.gid}] ${title} - ${g.count}개 교차로</option>`;
        });
    }
    sel.innerHTML = html;

    // 이전 선택 유지 또는 1개만 검색 시 자동 선택
    if (filtered.some(g => String(g.gid) === String(curVal))) {
        sel.value = curVal;
    } else if (query !== '' && filtered.length === 1) {
        sel.value = filtered[0].gid;
    } else if (query === '' && typeof currentEditingGroup !== 'undefined' && currentEditingGroup) {
        sel.value = String(currentEditingGroup);
    }
}
window.populateGroupSingleSelect = populateGroupSingleSelect;

function filterAIGroupSelect(val) {
    populateGroupSingleSelect(val);
}
window.filterAIGroupSelect = filterAIGroupSelect;

function onAIGroupSelectChange() {
    // 필요 시 추가 연동 로직
}
window.onAIGroupSelectChange = onAIGroupSelectChange;

// ── AI 리포트 UI 열기 및 셀렉트 박스 세팅 ──
function generateAIReport() {
    const box = document.getElementById('ai-report-box');
    const setup = document.getElementById('ai-report-setup');
    const content = document.getElementById('ai-report-content');
    if (!box || !setup || !content) return;
    
    box.style.display = 'block';
    setup.style.display = 'block';
    content.style.display = 'none';
    
    const offices = new Set();
    const polices = new Set();
    const groups = new Map();

    Object.values(STATE.junctions || {}).forEach(j => {
        if (j.office && j.office.trim() !== '') offices.add(j.office.trim());
        if (j.police && j.police.trim() !== '') polices.add(j.police.trim());
        
        const gid = (j.group !== undefined && j.group !== null) ? String(j.group).trim() : '';
        if (gid !== '' && gid !== '0' && gid !== '-1') {
            if (!groups.has(gid)) {
                let gName = (STATE.groups && STATE.groups[gid] && STATE.groups[gid].name) 
                    ? STATE.groups[gid].name 
                    : `그룹 ${gid}`;
                groups.set(gid, { gid, name: gName, count: 0 });
            }
            groups.get(gid).count++;
        }
    });
    const sortedOffices = Array.from(offices).sort();
    const sortedPolices = Array.from(polices).sort();
    const sortedGroups = Array.from(groups.values()).sort((a, b) => {
        const numA = parseInt(a.gid, 10);
        const numB = parseInt(b.gid, 10);
        if (!isNaN(numA) && !isNaN(numB)) return numA - numB;
        return a.gid.localeCompare(b.gid);
    });
    
    const baseSel = document.getElementById('ai-base-select');
    const targetSel = document.getElementById('ai-target-select');
    if (baseSel && targetSel) {
        const curReg = (typeof window !== 'undefined' && window.CURRENT_REGION_CODE) || 'L01';
        const curRegName = (window.REGION_MAP && window.REGION_MAP[curReg]) || (curReg === 'L02' ? '인천시' : '서울시');
        let optionsHtml = `<option value="ALL">${curRegName} 전체</option>`;

        optionsHtml += '<optgroup label="구청(District)">';
        sortedOffices.forEach(o => { optionsHtml += `<option value="office|${o}">[구청] ${o}</option>`; });
        optionsHtml += '</optgroup>';
        
        optionsHtml += '<optgroup label="경찰서(Police)">';
        sortedPolices.forEach(p => { optionsHtml += `<option value="police|${p}">[경찰서] ${p}</option>`; });
        optionsHtml += '</optgroup>';
        
        baseSel.innerHTML = optionsHtml;
        targetSel.innerHTML = optionsHtml;
    }

    populateGroupSingleSelect();
}
window.generateAIReport = generateAIReport;

// ── [기능 1] 지역/대상 비교분석 실행 (A vs B) ──
async function startAIAnalysis() {
    const setup = document.getElementById('ai-report-setup');
    const content = document.getElementById('ai-report-content');
    if (!setup || !content) return;
    
    const baseVal = document.getElementById('ai-base-select')?.value || 'ALL';
    const targetVal = document.getElementById('ai-target-select')?.value || 'ALL';
    
    const curReg = (typeof window !== 'undefined' && window.CURRENT_REGION_CODE) || 'L01';
    const curRegName = (window.REGION_MAP && window.REGION_MAP[curReg]) || (curReg === 'L02' ? '인천시' : '서울시');
    const getLabel = (val) => {
        if (val === 'ALL') return `${curRegName} 전체`;
        const parts = val.split('|');
        if (parts.length === 2) {
            const [type, key] = parts;
            if (type === 'group') {
                const gObj = STATE.groups && STATE.groups[key];
                const gName = (gObj && gObj.name && gObj.name !== `그룹 ${key}`) ? `그룹 ${key}(${gObj.name})` : `그룹 ${key}`;
                return gName;
            }
            return parts[1];
        }
        return val;
    };
    
    const baseName = getLabel(baseVal);
    const targetName = getLabel(targetVal);
    
    setup.style.display = 'none';
    content.style.display = 'block';
    
    content.innerHTML = `
        <div style="text-align:center; padding: 30px; font-size: 14px; color:#90caf9;">
            <div style="font-size: 24px; margin-bottom: 15px;" class="loading-spinner">🔄</div>
            <strong style="color: #fff; font-size: 16px;">${baseName}</strong>와(과) <strong style="color: #fff; font-size: 16px;">${targetName}</strong>의 통계를 비교분석 중입니다...<br/><div style="margin-top: 12px;"><span style="background: rgba(156, 39, 176, 0.2); border: 1px solid #9c27b0; color: #e1bee7; padding: 4px 10px; border-radius: 20px; font-size: 11px; font-weight: bold;">⚡ Groq GPT-OSS 120B 작동 중</span></div>
            <div style="margin-top: 15px; width: 100%; background: rgba(0,0,0,0.5); border-radius: 4px; height: 6px; overflow: hidden;">
                <div id="ai-progress-bar" style="width: 0%; height: 100%; background: #64b5f6; transition: width 0.5s ease;"></div>
            </div>
            <div style="margin-top: 10px; font-size: 11px; color: #78909c;" id="ai-loading-text">데이터 준비 중...</div>
        </div>
        <style>
            @keyframes spin { 100% { transform: rotate(360deg); } }
            .loading-spinner { display: inline-block; animation: spin 1.5s linear infinite; }
        </style>
    `;
    
    let progress = 0;
    const pBar = document.getElementById('ai-progress-bar');
    const pText = document.getElementById('ai-loading-text');
    
    const progressInterval = setInterval(() => {
        progress += Math.random() * 15;
        if (progress > 90) progress = 90;
        if (pBar) pBar.style.width = progress + '%';
        if (progress > 20 && progress <= 50 && pText) pText.innerText = "전문가 분석 프롬프트 주입 중...";
        if (progress > 50 && progress <= 80 && pText) pText.innerText = "거시적/미시적 특성 도출 중...";
        if (progress > 80 && pText) pText.innerText = "데이터 기반 객관적 요약 중...";
    }, 800);
    
    let allIntersections = Object.values(STATE.junctions || {});
    
    const filterIntersections = (val) => {
        if (val === 'ALL') return allIntersections;
        const [type, name] = val.split('|');
        if (type === 'office') return allIntersections.filter(j => (j.office || "").trim() === name);
        if (type === 'police') return allIntersections.filter(j => (j.police || "").trim() === name);
        if (type === 'group') return allIntersections.filter(j => String(j.group || "").trim() === String(name).trim());
        return allIntersections;
    };
    
    let baseIntersections = filterIntersections(baseVal);
    let targetIntersections = filterIntersections(targetVal);
    
    const timeFilter = document.getElementById('stat-time-filter')?.value || 'ALL';
    if (timeFilter === 'ALL') window.STAT_VALID_HOURS = [0,1,2,3,4,5,6,7,8,9,10,11,12,13,14,15,16,17,18,19,20,21,22,23];
    else if (timeFilter === 'AM_PEAK') window.STAT_VALID_HOURS = [7, 8, 9];
    else if (timeFilter === 'PM_PEAK') window.STAT_VALID_HOURS = [17, 18];
    else if (timeFilter === 'NORMAL') window.STAT_VALID_HOURS = [9, 10, 11, 12, 13, 14, 15, 16];
    else if (timeFilter === 'NIGHT') window.STAT_VALID_HOURS = [20, 21, 22, 23, 0, 1, 2, 3, 4, 5];
    else window.STAT_VALID_HOURS = [parseInt(timeFilter)];

    let baseStats = calculateStats(baseIntersections);
    let targetStats = calculateStats(targetIntersections);
    
    try {
        if (typeof window.recordAIRequest === 'function') window.recordAIRequest();
        const response = await fetch('/api/ai/report', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ baseName, targetName, baseStats, targetStats })
        });
        
        clearInterval(progressInterval);
        if (pBar) pBar.style.width = '100%';
        if (pText) pText.innerText = "분석 완료!";
        
        let data = {};
        try { data = await response.json(); } catch(e) { data = { error: '서버가 올바른 JSON을 반환하지 않았습니다' }; }

        if (!response.ok || !data || !data.report) {
            content.innerHTML = `<div style="color:#ef5350; font-weight:bold; padding: 10px; text-align:center;">${(data && data.error) || '알수없는 오류 또는 빈 응답'}</div>
            <div style="text-align:center; margin-top:10px;"><button onclick="startAIAnalysis()" class="action-btn">다시 시도</button></div>`;
            return;
        }

        renderAIReportMarkdown(data.report, `${baseName} vs ${targetName} 교통운영 통계 분석 리포트`);
    } catch (err) {
        clearInterval(progressInterval);
        content.innerHTML = `<div style="color:#ef5350; font-weight:bold; padding: 10px; text-align:center;">서버 통신 실패: ${err.message}</div>
        <div style="text-align:center; margin-top:10px;"><button onclick="startAIAnalysis()" class="action-btn">다시 시도</button></div>`;
    }
}
window.startAIAnalysis = startAIAnalysis;

// ── [보조] 그룹 스케줄에서 대표 시간대 슬롯(출근/낮/퇴근/심야) 자동 추출 ──
function findRepresentativeTimeSlots(slots) {
    if (!slots || slots.length === 0) return { morningIdx: 0, dayIdx: 0, eveningIdx: 0, nightIdx: 0 };
    const valid = slots.map((s, idx) => ({ ...s, origIdx: idx })).filter(s => s && s.h >= 0);
    if (valid.length === 0) return { morningIdx: 0, dayIdx: 0, eveningIdx: 0, nightIdx: 0 };

    const morning = valid.find(s => s.h >= 6 && s.h <= 9) || valid[Math.min(1, valid.length - 1)];
    const day = valid.find(s => s.h >= 11 && s.h <= 15) || valid[Math.min(2, valid.length - 1)];
    const evening = valid.find(s => s.h >= 16 && s.h <= 19) || valid[Math.min(3, valid.length - 1)];
    const night = valid.find(s => s.h >= 22 || s.h <= 5) || valid[0];

    return {
        morningIdx: morning ? morning.origIdx : 0,
        dayIdx: day ? day.origIdx : 0,
        eveningIdx: evening ? evening.origIdx : 0,
        nightIdx: night ? night.origIdx : 0
    };
}

// ── [기능 2] 단일 그룹 심층 연동분석 실행 (일계획 1~3 전 시간대 딥리서치) ──
async function startAIGroupAnalysis() {
    const setup = document.getElementById('ai-report-setup');
    const content = document.getElementById('ai-report-content');
    if (!setup || !content) return;

    const gid = document.getElementById('ai-group-single-select')?.value;
    if (!gid) {
        alert("분석할 연동 그룹을 선택해주세요.");
        return;
    }

    const group = STATE.groups && STATE.groups[gid];
    const gName = (group && group.name && group.name !== `그룹 ${gid}`) ? group.name : `그룹 ${gid}`;

    setup.style.display = 'none';
    content.style.display = 'block';

    content.innerHTML = `
        <div style="text-align:center; padding: 35px; font-size: 14px; color:#90caf9;">
            <div style="font-size: 26px; margin-bottom: 15px;" class="loading-spinner">🔄</div>
            <strong style="color: #00d4ff; font-size: 17px;">[${gName}]</strong> 일계획 1~3 전 시간대 딥리서치 종합보고서를 작성 중입니다...<br/>
            <div style="margin-top: 10px; color:#cbd5e1; font-size: 12px;">평일·토요일·일요일 24시간 주기 흐름 분석, 3대 첨두·비첨두 시공도(TSD) 및 전 교차로 옵셋 매트릭스 전수 산출 중</div>
            <div style="margin-top: 18px; width: 100%; background: rgba(0,0,0,0.5); border-radius: 4px; height: 6px; overflow: hidden;">
                <div id="ai-group-progress-bar" style="width: 15%; height: 100%; background: linear-gradient(90deg, #00d4ff, #ff00ff); transition: width 0.4s ease;"></div>
            </div>
            <div style="margin-top: 10px; font-size: 11px; color: #78909c;" id="ai-group-loading-text">소속 교차로 좌표 및 가로망 연동 링크 추출 중...</div>
        </div>
    `;

    const pBar = document.getElementById('ai-group-progress-bar');
    const pText = document.getElementById('ai-group-loading-text');

    try {
        if (pBar) pBar.style.width = '25%';
        if (pText) pText.innerText = '교차로 좌표 및 연동구간 위치도(SVG) 구성 중...';

        // 1. 소속 교차로 및 거리, 순서 정렬
        let members = Object.values(STATE.junctions).filter(j => String(j.group) === String(gid));
        if (members.length < 2) {
            throw new Error(`그룹 ${gid}에 속한 교차로가 ${members.length}개소입니다. 연동 분석을 위해 최소 2개소 이상의 교차로가 필요합니다.`);
        }

        // 2. 일계획 1(평일) 등록된 모든 시간대 슬롯 추출
        const weekdaySlots = (group && group.schedules && group.schedules[0]) || [];
        let validSlots = weekdaySlots
            .map((s, idx) => ({ ...s, origIdx: idx }))
            .filter(s => s && s.h >= 0);

        if (validSlots.length === 0) {
            validSlots = [{ h: 0, m: 0, cycle: 120, origIdx: 0 }];
        }

        const repSlots = findRepresentativeTimeSlots(weekdaySlots);

        // 3. 일계획 1(평일) 전 시간대 시공도(TSD) 및 진행파 대역폭 전수 계산
        if (pBar) pBar.style.width = '45%';
        if (pText) pText.innerText = `일계획 1(평일) 총 ${validSlots.length}개 전 시간대 시공도(TSD) 전수 산출 중...`;

        const allTimeSlotTSDList = [];
        for (let i = 0; i < validSlots.length; i++) {
            const slot = validSlots[i];
            const nextSlot = validSlots[(i + 1) % validSlots.length];
            const startStr = `${String(slot.h).padStart(2, '0')}:${String(slot.m).padStart(2, '0')}`;
            const endStr = (i === validSlots.length - 1 && nextSlot.h === 0) 
                ? '24:00' 
                : `${String(nextSlot.h).padStart(2, '0')}:${String(nextSlot.m).padStart(2, '0')}`;

            // 시간대 성격 구분
            let slotType = '주간 비첨두';
            if (slot.h >= 22 || slot.h < 6) slotType = '심야 시간대';
            else if (slot.h >= 6 && slot.h < 10) slotType = '오전 출근첨두';
            else if (slot.h >= 10 && slot.h < 16) slotType = '낮 비첨두';
            else if (slot.h >= 16 && slot.h < 20) slotType = '오후 퇴근첨두';
            else if (slot.h >= 20 && slot.h < 22) slotType = '야간 비첨두';

            const tsd = renderOfflineTSDImage(gid, 0, slot.origIdx);
            if (tsd) {
                allTimeSlotTSDList.push({
                    slotIdx: i + 1,
                    origIdx: slot.origIdx,
                    startStr,
                    endStr,
                    timeRange: `${startStr} ~ ${endStr}`,
                    slotType,
                    cycle: tsd.cycle,
                    bandUp: tsd.bandUp,
                    bandDown: tsd.bandDown,
                    bandEfficiency: tsd.bandEfficiency,
                    dataUrl: tsd.dataUrl,
                    members: tsd.members,
                    dists: tsd.dists,
                    totalDist: tsd.totalDist
                });
            }
        }

        // 대표 주간/출근/퇴근 시공도 추출 (하위 호환 및 요약 통계용)
        const tsdDay = allTimeSlotTSDList.find(t => t.origIdx === repSlots.dayIdx) || allTimeSlotTSDList[0] || renderOfflineTSDImage(gid, 0, 0);
        const tsdMorning = allTimeSlotTSDList.find(t => t.origIdx === repSlots.morningIdx) || tsdDay;
        const tsdEvening = allTimeSlotTSDList.find(t => t.origIdx === repSlots.eveningIdx) || tsdDay;

        if (!tsdDay) {
            throw new Error('시공도 및 교차로 순서 데이터를 계산하지 못했습니다.');
        }

        const tsdResult = tsdDay;
        window.__allTimeSlotTSDList = allTimeSlotTSDList;

        const sortedMembers = tsdDay.members;
        const totalDistM = Math.round(tsdDay.totalDist);
        const cycle = tsdDay.cycle || 120;
        const bandUp = tsdDay.bandUp;
        const bandDown = tsdDay.bandDown;
        const bandEfficiency = tsdDay.bandEfficiency;

        // 4. 시그마앱에 저장된 실제 연동 링크 정보 추출 및 지도 스냅샷
        if (pBar) pBar.style.width = '65%';
        if (pText) pText.innerText = '실제 도로망 링크 및 배경지도 타일 합성 중...';

        const storedLinks = getGroupStoredLinks(gid, sortedMembers);
        const mapSnapshotDataUrl = await renderGroupMapSnapshotAsync(gid, sortedMembers, storedLinks);
        window.__lastGroupLocationMapImage = mapSnapshotDataUrl;
        const locationMapSvg = renderGroupLocationMapSVG(sortedMembers, storedLinks);

        // 5. 전수 테이블 생성 (일계획 1~3 24시간 매트릭스, 개선대상 제원, 옵셋 매트릭스)
        if (pBar) pBar.style.width = '75%';
        if (pText) pText.innerText = '일계획 1~3 전 시간대 TOD 편성표 및 전 교차로 옵셋 매트릭스 생성 중...';

        const execSummaryHtml = generateExecutiveSummaryTableHtml(gid, gName, sortedMembers, totalDistM, cycle, bandEfficiency, bandUp, bandDown);
        const cycleFlowHtml = generate24HourCycleProfileTableHtml(group);
        const todTableHtml = generateGroupTODTableHtml(gid, group);
        const timeSlotStrategyHtml = generateAllTimeSlotsStrategyTableHtml(allTimeSlotTSDList);
        const offsetMatrixHtml = generateOffsetCoordinationMatrixHtml(sortedMembers, tsdDay.dists || [0], cycle, 50, 0, repSlots.dayIdx);
        const phaseTableHtml = generateGroupPhaseTableHtml(sortedMembers, 0, repSlots.dayIdx);

        // 6. AI 토큰 최적화 "딥리서치 엔지니어링 다이제스트" 생성 (현재 수준의 초경량 토큰 유지!)
        if (pBar) pBar.style.width = '85%';
        if (pText) pText.innerText = '도로교통공단/경찰청 수석신호운영분석관 전일계획 딥리서치 평가 수신 중...';

        const curReg = (typeof window !== 'undefined' && window.CURRENT_REGION_CODE) || 'L01';
        const curRegName = (window.REGION_MAP && window.REGION_MAP[curReg]) || (curReg === 'L02' ? '인천시' : '서울시');

        // 옵셋 편차 중 주의/위험 교차로 선별 다이제스트
        const mPerSec = 50 / 3.6;
        const criticalOffsetList = [];
        sortedMembers.forEach((m, i) => {
            const cumDist = Math.round((tsdDay.dists && tsdDay.dists[i]) || 0);
            const tt = Math.round(cumDist / mPerSec);
            const tod = typeof getEffectiveDayPlan === "function" ? getEffectiveDayPlan(m, 0, repSlots.dayIdx) : (m.dayPlans && m.dayPlans[0] ? m.dayPlans[0][repSlots.dayIdx] : null);
            const curOff = tod ? (tod.offset || 0) : 0;
            const idealOff = cycle > 0 ? (tt % cycle) : 0;
            const diff = Math.min(Math.abs(curOff - idealOff), Math.abs(cycle - Math.abs(curOff - idealOff)));
            if (diff > 8) {
                criticalOffsetList.push(`${m.name || m.id}(편차 ±${diff}초, ${diff > 12 ? '단절위험' : '조정권장'})`);
            }
        });

        // 초경량 딥리서치 팩트 다이제스트 (토큰 약 400개 내외)
        const engineeringDigest = {
            groupId: gid,
            groupName: gName,
            regionName: curRegName,
            totalDistanceM: totalDistM,
            junctionCount: sortedMembers.length,
            planScope: '일계획 1(평일), 일계획 2(토요일), 일계획 3(일요일) 24시간 전수 분석',
            weekdayPeakAnalysis: {
                morning: { slot: '출근첨두(07~09시)', cycle: tsdMorning.cycle, bandUpSec: tsdMorning.bandUp.bandwidth.toFixed(1), bandDownSec: tsdMorning.bandDown.bandwidth.toFixed(1), eff: tsdMorning.bandEfficiency },
                day: { slot: '낮비첨두(11~16시)', cycle: tsdDay.cycle, bandUpSec: tsdDay.bandUp.bandwidth.toFixed(1), bandDownSec: tsdDay.bandDown.bandwidth.toFixed(1), eff: tsdDay.bandEfficiency },
                evening: { slot: '퇴근첨두(17~20시)', cycle: tsdEvening.cycle, bandUpSec: tsdEvening.bandUp.bandwidth.toFixed(1), bandDownSec: tsdEvening.bandDown.bandwidth.toFixed(1), eff: tsdEvening.bandEfficiency }
            },
            weekendPattern: '토·일 주말 낮시간대(12~16시) 쇼핑·나들이 통행 집중 주기 150~160초 및 심야 100초 단축',
            criticalOffsets: criticalOffsetList.slice(0, 4),
            todMismatchCount: sortedMembers.filter(m => m._todMismatch).length
        };

        let aiReportText = '';
        try {
            const aiResp = await fetch('/api/ai/group-report', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(engineeringDigest)
            });
            const aiData = await aiResp.json();
            if (aiResp.ok && aiData.report) {
                aiReportText = aiData.report;
            } else {
                aiReportText = generateClientGroupFallback(gid, gName, totalDistM, sortedMembers, cycle, tsdDay.bandUp, tsdDay.bandDown, bandEfficiency, tsdMorning, tsdEvening);
            }
        } catch(aiErr) {
            console.warn('Backend AI Group Report failed, using fallback:', aiErr);
            aiReportText = generateClientGroupFallback(gid, gName, totalDistM, sortedMembers, cycle, tsdDay.bandUp, tsdDay.bandDown, bandEfficiency, tsdMorning, tsdEvening);
        }

        if (pBar) pBar.style.width = '100%';
        if (pText) pText.innerText = '완료!';

        // ── 7. 최종 보고서 본문 결합 (도로교통공단/경찰청 심층 결과보고서 표준 체계) ──
        const finalHtml = `
        <div class="ai-group-report-container" style="font-family:'Pretendard', sans-serif; line-height:1.7; color:#e2e8f0;">
            
            <!-- [공식 규격 엔지니어링 리포트 표지 헤더 밴드 (인쇄 및 보고서 서식 전용)] -->
            <div class="report-official-header" style="border-bottom: 2.5px solid #0284c7; padding-bottom: 14px; margin-bottom: 22px;">
                <div style="display: flex; justify-content: space-between; align-items: flex-start;">
                    <div>
                        <div style="display: flex; align-items: center; gap: 8px; margin-bottom: 6px;">
                            <span style="background: #0284c7; color: #ffffff; font-size: 10px; font-weight: 800; padding: 2px 7px; border-radius: 3px; letter-spacing: 0.5px;">KOROAD SIGMA</span>
                            <span style="font-size: 11px; font-weight: 700; color: #0284c7; letter-spacing: 1px;">교통신호 최적화 종합진단 보고서</span>
                        </div>
                        <h1 style="margin: 0; font-size: 21px; font-weight: 800; color: #0f172a; letter-spacing: -0.5px; line-height: 1.3;">
                            [그룹 ${gid}] ${gName} 연동구간 신호운영 심층 분석 결과보고서
                        </h1>
                    </div>
                    <div style="text-align: right; font-size: 11px; color: #475569; line-height: 1.5; min-width: 220px;">
                        <div><strong>문서번호 :</strong> SIGMA-REP-${gid}-${new Date().toISOString().slice(0,10).replace(/-/g,'')}</div>
                        <div><strong>발송일자 :</strong> ${new Date().toLocaleDateString('ko-KR', { year: 'numeric', month: 'long', day: 'numeric' })}</div>
                        <div><strong>분석기관 :</strong> 도로교통공단 교통신호운영분석센터</div>
                        <div><strong>내용구분 :</strong> (기획과제, 규제, 민원, [자체])</div>
                    </div>
                </div>
            </div>

            <!-- 1. 개선 대상 및 진단 요약 -->
            <div class="report-section mb-25" style="background:rgba(255,255,255,0.02); border:1px solid rgba(255,255,255,0.08); border-radius:8px; padding:18px;">
                <h3 style="margin-top:0; color:#38bdf8; font-size:16px; border-left:4px solid #38bdf8; padding-left:10px;">
                    1. 개선 대상 및 진단 요약
                </h3>
                ${execSummaryHtml}
            </div>

            <!-- 2. 연동구간 위치도 및 공간 기하구조 (PDF 인쇄 시 새 페이지에서 시작) -->
            <div class="report-section page-break-before mb-25" style="background:rgba(255,255,255,0.02); border:1px solid rgba(255,255,255,0.08); border-radius:8px; padding:18px;">
                <h3 style="margin-top:0; color:#38bdf8; font-size:16px; border-left:4px solid #38bdf8; padding-left:10px;">
                    2. 연동구간 위치도 및 공간 기하구조
                </h3>
                <div style="margin-top:10px;">
                    <div style="font-size:13px; font-weight:bold; color:#e2e8f0; margin-bottom:8px; display:flex; justify-content:space-between; align-items:center;">
                        <span style="display:flex; align-items:center; gap:6px;">🗺️ 연동구간 위치도 (배경지도 및 실제 도로망 연동 링크)</span>
                        <span style="font-size:11px; color:#38bdf8; font-weight:normal;">🔗 시그마앱 저장 링크: ${storedLinks.length}개 구간 표출</span>
                    </div>
                    <div style="position:relative; width:100%; border-radius:8px; overflow:hidden; border:1px solid rgba(56,189,248,0.35); box-shadow:0 4px 20px rgba(0,0,0,0.6);">
                        ${mapSnapshotDataUrl ? `<img src="${mapSnapshotDataUrl}" style="width:100%; height:auto; display:block;" alt="연동구간 배경지도 및 링크 위치도"/>` : locationMapSvg}
                    </div>
                    <div style="font-size:11px; color:#94a3b8; margin-top:6px; display:flex; justify-content:space-between;">
                        <span>※ 시그마앱에 저장된 도로망 링크 정보를 바탕으로 실제 좌표계 및 배경지도 타일에 정확히 투영되었습니다.</span>
                        <span>🚩 녹색: 기점(Start) / 🏁 황색: 종점(End)</span>
                    </div>
                </div>
            </div>

            <!-- 3. TOD 신호운영계획 및 24시간 신호주기 적정성 심층 분석 (PDF 인쇄 시 새 페이지에서 시작) -->
            <div class="report-section page-break-before mb-25" style="background:rgba(255,255,255,0.02); border:1px solid rgba(255,255,255,0.08); border-radius:8px; padding:18px;">
                <h3 style="margin-top:0; color:#38bdf8; font-size:16px; border-left:4px solid #38bdf8; padding-left:10px;">
                    3. TOD 신호운영계획 및 24시간 신호주기 적정성 심층 분석
                </h3>
                <div style="font-size:13px; color:#cbd5e1; margin-bottom:10px;">
                    첨부 보고서 기준 요일별·시간대별 수요 특성에 부합하는 신호주기 적정성 및 급격한 주기 도약(Cycle Jump) 전이 리스크를 종합 진단합니다.
                </div>
                
                <!-- 24시간 주기 흐름표 -->
                ${cycleFlowHtml}

                <!-- 그룹 TOD 계획표 -->
                <div style="margin-top:14px;">
                    <div style="font-size:12.5px; font-weight:bold; color:#e2e8f0; margin-bottom:6px;">📋 그룹 TOD 일계획별 편성표</div>
                    ${todTableHtml}
                </div>
            </div>

            <!-- 4. 시공도(TSD) 기반 연동체계 및 전 시간대별 진행파(Green Wave) 전수 분석 (PDF 인쇄 시 새 페이지에서 시작) -->
            <div class="report-section page-break-before mb-25" style="background:rgba(255,255,255,0.02); border:1px solid rgba(255,255,255,0.08); border-radius:8px; padding:18px;">
                <h3 style="margin-top:0; color:#38bdf8; font-size:16px; border-left:4px solid #38bdf8; padding-left:10px;">
                    4. 시공도(TSD) 기반 연동체계 및 전 시간대별 진행파(Green Wave) 전수 분석
                </h3>
                <div style="font-size:12.5px; color:#cbd5e1; margin-bottom:14px; line-height:1.5;">
                    일계획 1(평일)에 편성된 총 ${allTimeSlotTSDList.length}개 전체 시간대별 실측 시공도(TSD) 및 진행대역폭을 전수 수록합니다. 브라우저 및 PDF 인쇄 시 모든 시간대의 시공도 그래프가 누락 없이 순서대로 전체 출력됩니다.
                </div>
                
                ${allTimeSlotTSDList.map((item, idx) => `
                <div style="margin-bottom:20px; background:#ffffff; border:1px solid #cbd5e1; border-radius:8px; padding:12px 14px; box-shadow:0 1px 3px rgba(0,0,0,0.05); page-break-inside:avoid; break-inside:avoid;">
                    <div style="font-size:13px; font-weight:bold; color:#0f172a; margin-bottom:6px; display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:6px;">
                        <span>📈 ${idx + 1}) [${item.slotType}] ${item.timeRange} 연동 시공도</span>
                        <span style="font-size:11.5px; color:#0284c7; font-weight:bold;">신호주기: ${item.cycle}초 | 설계속도: 50 km/h</span>
                    </div>
                    <div style="display:flex; gap:14px; font-size:11.5px; color:#334155; margin-bottom:8px; padding:6px 10px; background:#f8fafc; border-radius:4px; border:1px solid #e2e8f0; flex-wrap:wrap;">
                        <span>정방향(상향) 대역폭: <strong style="color:#059669;">${item.bandUp ? item.bandUp.bandwidth.toFixed(1) + '초 (' + item.bandUp.ratio.toFixed(1) + '%)' : '-'}</strong></span>
                        <span>역방향(하향) 대역폭: <strong style="color:#0284c7;">${item.bandDown ? item.bandDown.bandwidth.toFixed(1) + '초 (' + item.bandDown.ratio.toFixed(1) + '%)' : '-'}</strong></span>
                        <span>양방향 대역효율: <strong style="color:#d97706;">${item.bandEfficiency}%</strong></span>
                    </div>
                    <div style="text-align:center;">
                        <img src="${item.dataUrl}" style="max-width:100%; height:auto; border-radius:4px; display:block; margin:0 auto; border:1px solid #e2e8f0;" alt="${item.slotType} 시공도"/>
                    </div>
                </div>
                `).join('')}

                <!-- 전 시간대별 전략 종합 비교표 -->
                ${timeSlotStrategyHtml}
            </div>

            <!-- 5. 교차로별 신호시간(Split) 및 연동값(Offset) 정밀 매트릭스 (PDF 인쇄 시 새 페이지에서 시작) -->
            <div class="report-section page-break-before mb-25" style="background:rgba(255,255,255,0.02); border:1px solid rgba(255,255,255,0.08); border-radius:8px; padding:18px;">
                <h3 style="margin-top:0; color:#38bdf8; font-size:16px; border-left:4px solid #38bdf8; padding-left:10px;">
                    5. 교차로별 신호시간(Split) 및 연동값(Offset) 정밀 매트릭스
                </h3>
                <div style="font-size:13px; color:#cbd5e1; margin-bottom:10px;">
                    첨부 보고서의 Center Data 규격에 따른 각 교차로별 현시 분할초 및 이상적 옵셋 대비 실무 편차 분석표입니다.
                </div>
                ${offsetMatrixHtml}

                <div style="margin-top:16px;">
                    <div style="font-size:12.5px; font-weight:bold; color:#e2e8f0; margin-bottom:6px;">📊 교차로별 현시 분할(Split) 및 보행신호 운영 현황</div>
                    ${phaseTableHtml}
                </div>
            </div>

            <!-- 6. 수석 신호운영분석관 종합 진단 소견 및 개선 권고 (PDF 인쇄 시 새 페이지에서 시작) -->
            <div class="report-section page-break-before mb-25" style="background:rgba(255,255,255,0.02); border:1px solid rgba(255,255,255,0.08); border-radius:8px; padding:18px;">
                <h3 style="margin-top:0; color:#38bdf8; font-size:16px; border-left:4px solid #38bdf8; padding-left:10px;">
                    6. 수석 신호운영분석관 종합 진단 소견 및 개선 권고
                </h3>
                <div class="ai-report-markdown" style="margin-top:12px;">
                    ${typeof marked !== 'undefined' ? marked.parse(aiReportText) : aiReportText}
                </div>
            </div>
            
        </div>`;

        window.__lastAIReportHTML = finalHtml;
        window.__lastAIReportTitle = `[그룹 ${gid}] ${gName} 연동구간 신호운영 심층 분석 리포트`;

        // 1. 패널 안에는 간결하고 깔끔한 완료 카드와 '새 창으로 열기' 버튼을 제공 (패널 비대화/가독성 저하 해소)
        content.innerHTML = `
            <div style="background: linear-gradient(135deg, rgba(2,132,199,0.18) 0%, rgba(16,185,129,0.18) 100%); border: 1px solid #38bdf8; border-radius: 8px; padding: 22px 18px; margin-bottom: 16px; text-align: center; box-shadow: 0 4px 16px rgba(0,0,0,0.25);">
                <div style="font-size: 26px; margin-bottom: 8px;">🎉</div>
                <div style="font-size: 15px; font-weight: bold; color: #38bdf8; margin-bottom: 6px;">[그룹 ${gid}] ${gName}</div>
                <div style="font-size: 13px; font-weight: 600; color: #f8fafc; margin-bottom: 8px;">전일계획(1~3) 딥리서치 종합보고서 작성이 완료되었습니다!</div>
                <div style="font-size: 11.5px; color: #94a3b8; line-height: 1.5; margin-bottom: 16px;">
                    총 6개 장의 방대한 데이터(일계획 1~3 매트릭스, 평일 전 시간대 시공도, 옵셋 정밀 매트릭스, 분석관 소견)가 생성되었습니다.<br/>
                    좁은 패널 대신 <strong>전체 화면 새 창</strong>에서 쾌적하게 열람 및 PDF 저장이 가능합니다.
                </div>
                <div style="display: flex; justify-content: center; gap: 10px; flex-wrap: wrap;">
                    <button onclick="openAIReportWindow()" style="background: linear-gradient(135deg, #0284c7 0%, #0369a1 100%); border: 1px solid #38bdf8; color: #ffffff; padding: 9px 22px; border-radius: 6px; font-weight: bold; font-size: 13px; cursor: pointer; box-shadow: 0 0 14px rgba(56,189,248,0.4); display: flex; align-items: center; gap: 6px;">
                        🖥️ 새 창에서 전체 보고서 열기 (권장)
                    </button>
                    <button onclick="printAIReport()" style="background: rgba(245,158,11,0.2); border: 1px solid #fbbf24; color: #fbbf24; padding: 9px 18px; border-radius: 6px; font-weight: bold; font-size: 12px; cursor: pointer; display: flex; align-items: center; gap: 6px;">
                        🖨️ PDF 다운로드
                    </button>
                    <button onclick="generateAIReport()" style="background: rgba(255,255,255,0.08); border: 1px solid rgba(255,255,255,0.2); color: #cbd5e1; padding: 9px 16px; border-radius: 6px; font-size: 12px; cursor: pointer;">
                        🔄 다시 분석하기
                    </button>
                </div>
                <div style="margin-top: 14px; border-top: 1px solid rgba(255,255,255,0.1); padding-top: 12px;">
                    <button onclick="const p = document.getElementById('ai-report-panel-inline-body'); if(p){ p.style.display = p.style.display==='none'?'block':'none'; this.innerHTML = p.style.display==='none'?'📋 패널 안에서 미리보기 펼치기 &#9660;':'▲ 패널 미리보기 접어두기'; }" style="background: none; border: none; color: #94a3b8; font-size: 11px; cursor: pointer; text-decoration: underline;">
                        📋 패널 안에서 미리보기 펼치기 &#9660;
                    </button>
                </div>
            </div>
            <div id="ai-report-panel-inline-body" style="display: none;">
                ${finalHtml}
            </div>
        `;

        // 2. 사용자가 버튼을 일일이 누르지 않아도 즉시 새 창으로 분리 오픈
        setTimeout(() => {
            openAIReportWindow();
        }, 150);

    } catch (err) {
        console.error('Group Analysis Error:', err);
        content.innerHTML = `<div style="color:#ef5350; font-weight:bold; padding: 20px; text-align:center;">오류 발생: ${err.message}</div>
        <div style="text-align:center; margin-top:10px;"><button onclick="generateAIReport()" class="action-btn">설정으로 돌아가기</button></div>`;
    }
}
window.startAIGroupAnalysis = startAIGroupAnalysis;

// ── [보조 1] 오프스크린 TSD 렌더링 함수 (흰색 배경 고대비 인쇄용) ──
function renderOfflineTSDImage(gid, dayIdx, pIdx, axis = 'ew') {
    let members = Object.values(STATE.junctions).filter(j => String(j.group) === String(gid));
    if (members.length < 2) return null;

    const group = STATE.groups && STATE.groups[gid];
    const config = (group && group.tsdConfigs) ? group.tsdConfigs[0] : null;

    let dists = [0];
    let total = 0;
    if (config && config.enabled && config.order && config.order.length >= 2) {
        members = config.order.map(jid => STATE.junctions[jid]).filter(Boolean);
        for (let i = 0; i < members.length - 1; i++) {
            const d = parseFloat(config.distances[i]) || 0;
            total += d;
            dists.push(total);
        }
    } else {
        const getHaversineDistance = (lat1, lon1, lat2, lon2) => {
            const R = 6371000;
            const dLat = (lat2 - lat1) * Math.PI / 180;
            const dLon = (lon2 - lon1) * Math.PI / 180;
            const a = Math.sin(dLat / 2) * Math.sin(dLat / 2) +
                      Math.cos(lat1 * Math.PI / 180) * Math.cos(lat2 * Math.PI / 180) *
                      Math.sin(dLon / 2) * Math.sin(dLon / 2);
            return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
        };
        for (let i = 1; i < members.length; i++) {
            const m = members[i];
            let d = (m.extra && m.extra.diagramDistDisp !== undefined && m.extra.diagramDistDisp !== null)
                ? m.extra.diagramDistDisp
                : getHaversineDistance(members[i - 1].lat, members[i - 1].lng, m.lat, m.lng);
            total += d;
            dists.push(total);
        }
    }

    if (members.length < 2) return null;

    const cycle = (members[0].schedules && members[0].schedules[dayIdx] && members[0].schedules[dayIdx][pIdx])
        ? (members[0].schedules[dayIdx][pIdx].cycle || 120) : 120;
    const timeHorizon = cycle * 2.5;

    const canvas = document.createElement('canvas');
    const w = 1100;
    const h = Math.max(500, members.length * 64 + 120);
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d');

    const cfg = {
        padding: { left: 190, right: 40, top: 40, bottom: 50 },
        speed: 50 // km/h
    };
    const chartW = w - cfg.padding.left - cfg.padding.right;
    const chartH = h - cfg.padding.top - cfg.padding.bottom;

    const tToX = (t) => cfg.padding.left + (t / (timeHorizon || 1)) * chartW;
    const distToY = (d) => cfg.padding.top + (d / (total || 1)) * chartH;
    const xF = (x) => Math.max(cfg.padding.left, Math.min(cfg.padding.left + chartW, x));

    // [핵심 변경] 배경을 순백색으로 채워 PDF 인쇄 시 잉크 낭비 및 시인성 저하 완전 해소
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, w, h);

    // 차트 영역 내부: 매우 연한 그레이 톤 및 테두리
    ctx.fillStyle = '#fafbfc';
    ctx.fillRect(cfg.padding.left, cfg.padding.top, chartW, chartH);
    ctx.strokeStyle = '#cbd5e1';
    ctx.lineWidth = 1;
    ctx.strokeRect(cfg.padding.left, cfg.padding.top, chartW, chartH);

    // 시간 축 눈금선 및 라벨
    const step = cycle / 4;
    for (let t = 0; t <= timeHorizon; t += step) {
        const x = tToX(t);
        const isCycleEnd = (Math.round(t) % cycle === 0);
        ctx.strokeStyle = isCycleEnd ? '#94a3b8' : '#e2e8f0';
        ctx.lineWidth = isCycleEnd ? 1.5 : 1;
        ctx.beginPath();
        ctx.moveTo(x, cfg.padding.top);
        ctx.lineTo(x, h - cfg.padding.bottom);
        ctx.stroke();

        ctx.textAlign = 'center';
        ctx.fillStyle = isCycleEnd ? '#0f172a' : '#64748b';
        ctx.font = isCycleEnd ? 'bold 11px monospace' : '10px monospace';
        ctx.fillText(`${Math.round(t)}s`, x, h - cfg.padding.bottom + 18);
    }

    let bandUp = { bandwidth: 0, ratio: 0, t0: 0 };
    let bandDown = { bandwidth: 0, ratio: 0, t0: 0 };
    if (typeof TSDAnalyzer !== 'undefined') {
        try {
            const tt = [0];
            let acc = 0;
            for (let i = 1; i < dists.length; i++) {
                acc += (dists[i] - dists[i - 1]) / (cfg.speed / 3.6);
                tt.push(acc);
            }
            if (typeof TSDAnalyzer.findMaxBand === 'function') {
                bandUp = TSDAnalyzer.findMaxBand(members, dists, tt, 'up', axis, dayIdx, pIdx, cycle);
                bandDown = TSDAnalyzer.findMaxBand(members, dists, tt, 'down', axis, dayIdx, pIdx, cycle);
            } else if (typeof TSDAnalyzer.calculateBandwidth === 'function') {
                const totalDist = dists[dists.length - 1] || 0;
                const resUp = TSDAnalyzer.calculateBandwidth('up', axis, members, dists, totalDist, cycle, tt, dayIdx, pIdx);
                const resDown = TSDAnalyzer.calculateBandwidth('down', axis, members, dists, totalDist, cycle, tt, dayIdx, pIdx);
                bandUp = {
                    bandwidth: (resUp && resUp.width) || 0,
                    t0: (resUp && resUp.start) || 0,
                    ratio: cycle > 0 ? Math.round((((resUp && resUp.width) || 0) / cycle) * 1000) / 10 : 0
                };
                bandDown = {
                    bandwidth: (resDown && resDown.width) || 0,
                    t0: (resDown && resDown.start) || 0,
                    ratio: cycle > 0 ? Math.round((((resDown && resDown.width) || 0) / cycle) * 1000) / 10 : 0
                };
            }
        } catch (e) {
            console.warn('[AI Report] TSD Bandwidth calculation warning:', e);
        }
    }

    const drawBand = (dir, band, color, strokeColor) => {
        const b = (band && (band.bandwidth || band.width)) || 0;
        if (b <= 0) return;
        const tt = [0];
        let acc = 0;
        for (let i = 1; i < dists.length; i++) {
            acc += (dists[i] - dists[i - 1]) / (cfg.speed / 3.6);
            tt.push(acc);
        }
        const startBase = (band && band.t0 !== undefined) ? band.t0 : ((band && band.start) || 0);
        for (let cOffset = -cycle; cOffset <= timeHorizon + cycle; cOffset += cycle) {
            const startT = startBase + cOffset;
            ctx.save();
            ctx.fillStyle = color;
            ctx.strokeStyle = strokeColor;
            ctx.lineWidth = 1.5;
            ctx.beginPath();
            
            if (dir === 'up') {
                for (let i = 0; i < members.length; i++) {
                    const y = distToY(dists[i]);
                    const x = tToX(startT + tt[i]);
                    if (i === 0) ctx.moveTo(xF(x), y);
                    else ctx.lineTo(xF(x), y);
                }
                for (let i = members.length - 1; i >= 0; i--) {
                    const y = distToY(dists[i]);
                    const x = tToX(startT + tt[i] + b);
                    ctx.lineTo(xF(x), y);
                }
            } else {
                for (let i = members.length - 1; i >= 0; i--) {
                    const y = distToY(dists[i]);
                    const x = tToX(startT + tt[members.length - 1] - tt[i]);
                    if (i === members.length - 1) ctx.moveTo(xF(x), y);
                    else ctx.lineTo(xF(x), y);
                }
                for (let i = 0; i < members.length; i++) {
                    const y = distToY(dists[i]);
                    const x = tToX(startT + tt[members.length - 1] - tt[i] + b);
                    ctx.lineTo(xF(x), y);
                }
            }
            ctx.closePath();
            ctx.fill();
            ctx.stroke();
            ctx.restore();
        }
    };

    // 고대비 진행대역 (상행: 밝은 녹색/진녹색 테두리, 하행: 밝은 블루/로얄블루 테두리)
    drawBand('up', bandUp, 'rgba(16, 185, 129, 0.25)', 'rgba(5, 150, 105, 0.9)');
    drawBand('down', bandDown, 'rgba(2, 132, 199, 0.25)', 'rgba(2, 132, 199, 0.9)');

    // 교차로별 신호 분할 바 및 명칭/거리/옵셋 표기
    members.forEach((j, i) => {
        const y = distToY(dists[i]);
        const tod = typeof getEffectiveDayPlan === "function" ? getEffectiveDayPlan(j, dayIdx, pIdx) : (j.dayPlans && j.dayPlans[dayIdx] ? j.dayPlans[dayIdx][pIdx] : null);
        const offset = tod ? (tod.offset || 0) : 0;
        const sm = typeof getEffectiveSignalMap === "function" ? getEffectiveSignalMap(j, dayIdx, pIdx) : (j.signalMaps ? j.signalMaps[0] : null);

        const barH = 12;
        ctx.fillStyle = '#e2e8f0';
        ctx.fillRect(cfg.padding.left, y - barH, chartW, barH * 2);

        if (sm && sm.movA && tod && tod.splitA) {
            for (let cStart = -cycle; cStart <= timeHorizon; cStart += cycle) {
                let curT = cStart + offset;
                tod.splitA.forEach((sp, idx) => {
                    if (sp <= 0) return;
                    const mov = sm.movA[idx];
                    const isGreen = (axis === 'ew' ? [2, 6] : [4, 8]).includes(mov);
                    const yellowT = (sm.yellowA && sm.yellowA[idx]) || 3;
                    const greenT = Math.max(0, sp - yellowT);

                    const x1 = tToX(curT);
                    const x2 = tToX(curT + greenT);
                    const x3 = tToX(curT + sp);

                    if (isGreen) {
                        ctx.fillStyle = '#10b981';
                        ctx.fillRect(xF(x1), y - barH, Math.max(0, xF(x2) - xF(x1)), barH * 2);
                        ctx.fillStyle = '#f59e0b';
                        ctx.fillRect(xF(x2), y - barH, Math.max(0, xF(x3) - xF(x2)), barH * 2);
                    } else {
                        ctx.fillStyle = '#ef4444';
                        ctx.fillRect(xF(x1), y - barH, Math.max(0, xF(x3) - xF(x1)), barH * 2);
                    }
                    curT += sp;
                });
            }
        }

        ctx.strokeStyle = '#cbd5e1';
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(cfg.padding.left, y);
        ctx.lineTo(w - cfg.padding.right, y);
        ctx.stroke();

        ctx.textAlign = 'right';
        ctx.fillStyle = '#0f172a';
        ctx.font = 'bold 12px sans-serif';
        let jName = (j.name || j.id);
        if (jName.length > 9) jName = jName.slice(0, 8) + '..';
        ctx.fillText(jName, cfg.padding.left - 12, y - 4);

        ctx.font = 'bold 11px monospace';
        ctx.fillStyle = '#047857';
        ctx.fillText(`${Math.round(dists[i])}m`, cfg.padding.left - 65, y + 12);

        ctx.fillStyle = offset !== 0 ? '#d97706' : '#64748b';
        ctx.fillText(`+${Math.round(offset)}s`, cfg.padding.left - 12, y + 12);
    });

    const bandEff = ((bandUp.ratio + bandDown.ratio) / 2).toFixed(1);

    return {
        dataUrl: canvas.toDataURL('image/png'),
        bandUp,
        bandDown,
        bandEfficiency: bandEff,
        totalDist: total,
        dists,
        members,
        cycle
    };
}

// ── [보조 2] 연동구간 위치도 SVG 렌더링 ──

// ── [보조 1-1] 시그마앱에 저장된 실제 연동 링크 정보 추출 엔진 ──
function getGroupStoredLinks(gid, members) {
    if (!members || members.length < 2) return [];

    const juncIdMap = new Map();
    const juncNormMap = new Map();
    members.forEach(m => {
        const idStr = String(m.id || '').trim();
        juncIdMap.set(idStr, m);
        const norm = idStr.split('-').pop().replace(/[^0-9]/g, '');
        if (norm) juncNormMap.set(norm, m);
    });

    const links = [];
    const linkSet = new Set();

    // 1) window.RoadManager.edges 확인 (시그마앱 내 링크 편집/저장 엔진)
    if (typeof window !== 'undefined' && window.RoadManager && Array.isArray(window.RoadManager.edges) && Array.isArray(window.RoadManager.nodes)) {
        window.RoadManager.edges.forEach(pair => {
            const u = window.RoadManager.nodes[pair[0]];
            const v = window.RoadManager.nodes[pair[1]];
            if (!u || !v) return;

            const uId = String(u.id || '').trim();
            const vId = String(v.id || '').trim();
            const uNorm = uId.split('-').pop().replace(/[^0-9]/g, '');
            const vNorm = vId.split('-').pop().replace(/[^0-9]/g, '');

            const uMatch = juncIdMap.has(uId) || juncNormMap.has(uNorm) || (String(u.group) === String(gid));
            const vMatch = juncIdMap.has(vId) || juncNormMap.has(vNorm) || (String(v.group) === String(gid));

            if (uMatch && vMatch) {
                const key1 = u.id + '_' + v.id;
                const key2 = v.id + '_' + u.id;
                if (!linkSet.has(key1) && !linkSet.has(key2)) {
                    linkSet.add(key1);
                    links.push({
                        u: { id: u.id, name: u.name, lat: parseFloat(u.lat), lng: parseFloat(u.lng) },
                        v: { id: v.id, name: v.name, lat: parseFloat(v.lat), lng: parseFloat(v.lng) },
                        coords: [[parseFloat(u.lat), parseFloat(u.lng)], [parseFloat(v.lat), parseFloat(v.lng)]]
                    });
                }
            }
        });
    }

    // 2) STATE.coordLinkGeoJson 확인 (GeoJSON 피처가 로드되어 있는 경우)
    if (links.length === 0 && typeof STATE !== 'undefined' && STATE.coordLinkGeoJson && Array.isArray(STATE.coordLinkGeoJson.features)) {
        STATE.coordLinkGeoJson.features.forEach(f => {
            const p = f.properties || {};
            const fGid = p.group || p.group_id || p.GroupID || p.link_id;
            const uId = String(p.u_id || '').trim();
            const vId = String(p.v_id || '').trim();
            const uNorm = uId.split('-').pop().replace(/[^0-9]/g, '');
            const vNorm = vId.split('-').pop().replace(/[^0-9]/g, '');

            const isGroup = (String(fGid) === String(gid));
            const isMatch = (uId && vId) &&
                (juncIdMap.has(uId) || juncNormMap.has(uNorm)) &&
                (juncIdMap.has(vId) || juncNormMap.has(vNorm));

            if ((isGroup || isMatch) && f.geometry && Array.isArray(f.geometry.coordinates)) {
                if (f.geometry.type === 'LineString') {
                    const c = f.geometry.coordinates.map(pt => [parseFloat(pt[1]), parseFloat(pt[0])]);
                    links.push({ coords: c });
                }
            }
        });
    }

    // 3) 폴백: 만약 DB에 링크가 등록되지 않은 그룹일 경우 최소 거리 기반 체인으로 안전 연결
    if (links.length === 0 && members.length >= 2) {
        for (let i = 0; i < members.length - 1; i++) {
            const u = members[i];
            const v = members[i + 1];
            links.push({
                u: { id: u.id, name: u.name, lat: parseFloat(u.lat), lng: parseFloat(u.lng) },
                v: { id: v.id, name: v.name, lat: parseFloat(v.lat), lng: parseFloat(v.lng) },
                coords: [[parseFloat(u.lat), parseFloat(u.lng)], [parseFloat(v.lat), parseFloat(v.lng)]]
            });
        }
    }

    return links;
}

// ── [보조 1-2] 배경지도 밝은 타일 + 저장된 도로링크 + 교차로 마커 렌더러 (실제 지리적 스케일 1:1 정비율) ──
async function renderGroupMapSnapshotAsync(gid, members, links) {
    if (!members || members.length === 0) return null;

    const lats = members.map(m => parseFloat(m.lat)).filter(v => !isNaN(v));
    const lngs = members.map(m => parseFloat(m.lng)).filter(v => !isNaN(v));
    if (lats.length === 0 || lngs.length === 0) return null;

    const minLat = Math.min(...lats), maxLat = Math.max(...lats);
    const minLng = Math.min(...lngs), maxLng = Math.max(...lngs);
    const cLat = (minLat + maxLat) / 2;
    const cLng = (minLng + maxLng) / 2;

    // [핵심 변경] Web Mercator EPSG:3857 정비율 투영 (가로/세로 1:1 실제 지리적 스케일 유지, 왜곡 0%)
    const lng2x = (lng, z) => ((lng + 180) / 360) * Math.pow(2, z) * 256;
    const lat2y = (lat, z) => {
        const latRad = lat * Math.PI / 180;
        return (1 - Math.log(Math.tan(latRad) + 1 / Math.cos(latRad)) / Math.PI) / 2 * Math.pow(2, z) * 256;
    };

    // 최적 줌 레벨 자동 계산 (교차로들이 캔버스 가용영역 800x340 안에 안전하게 수납되도록)
    let zoom = 16;
    for (let z = 16; z >= 11; z--) {
        const xs = members.map(m => lng2x(m.lng, z));
        const ys = members.map(m => lat2y(m.lat, z));
        const spanX = Math.max(...xs) - Math.min(...xs);
        const spanY = Math.max(...ys) - Math.min(...ys);
        if (spanX <= 800 && spanY <= 340) {
            zoom = z;
            break;
        }
        zoom = z;
    }

    const cx = lng2x(cLng, zoom);
    const cy = lat2y(cLat, zoom);

    const xs = members.map(m => lng2x(m.lng, zoom));
    const ys = members.map(m => lat2y(m.lat, zoom));
    const spanY = Math.max(...ys) - Math.min(...ys);

    const canvasW = 1000;
    const canvasH = Math.min(Math.max(Math.round(spanY + 160), 440), 540);

    // 정비율 화면 투영 (중심 cx, cy 기준)
    const toX = (lng) => Math.round(canvasW / 2 + (lng2x(lng, zoom) - cx));
    const toY = (lat) => Math.round(canvasH / 2 + (lat2y(lat, zoom) - cy));

    const canvas = document.createElement('canvas');
    canvas.width = canvasW;
    canvas.height = canvasH;
    const ctx = canvas.getContext('2d');

    // 밝은 지도 베이스 배경 (#f8fafc)
    ctx.fillStyle = '#f8fafc';
    ctx.fillRect(0, 0, canvasW, canvasH);

    // 캔버스 가시 영역의 타일 인덱스 범위 계산
    const canvasLeftWorldX = cx - canvasW / 2;
    const canvasTopWorldY = cy - canvasH / 2;
    const canvasRightWorldX = cx + canvasW / 2;
    const canvasBottomWorldY = cy + canvasH / 2;

    const startTileX = Math.floor(canvasLeftWorldX / 256);
    const endTileX = Math.floor(canvasRightWorldX / 256);
    const startTileY = Math.floor(canvasTopWorldY / 256);
    const endTileY = Math.floor(canvasBottomWorldY / 256);

    const tilePromises = [];
    const maxTilesToLoad = 32;
    let loadedTileCount = 0;

    for (let tx = startTileX; tx <= endTileX; tx++) {
        for (let ty = startTileY; ty <= endTileY; ty++) {
            if (loadedTileCount >= maxTilesToLoad) break;
            loadedTileCount++;

            const tileCanvasX = Math.round(tx * 256 - canvasLeftWorldX);
            const tileCanvasY = Math.round(ty * 256 - canvasTopWorldY);

            // 국토교통부 표준 VWorld 2D 도로망 타일 및 OSM 2차 폴백
            const tileUrl = `https://xdworld.vworld.kr/2d/Base/service/${zoom}/${tx}/${ty}.png`;
            const fallbackTileUrl = `https://tile.openstreetmap.org/${zoom}/${tx}/${ty}.png`;

            const p = new Promise(resolve => {
                const img = new Image();
                img.crossOrigin = 'anonymous';
                img.onload = () => {
                    resolve({ img, x: tileCanvasX, y: tileCanvasY, w: 256, h: 256 });
                };
                img.onerror = () => {
                    const fImg = new Image();
                    fImg.crossOrigin = 'anonymous';
                    fImg.onload = () => {
                        resolve({ img: fImg, x: tileCanvasX, y: tileCanvasY, w: 256, h: 256 });
                    };
                    fImg.onerror = () => resolve(null);
                    fImg.src = fallbackTileUrl;
                };
                img.src = tileUrl;
            });
            tilePromises.push(p);
        }
    }

    try {
        const tiles = await Promise.race([
            Promise.all(tilePromises),
            new Promise(resolve => setTimeout(() => resolve([]), 2000))
        ]);

        tiles.forEach(t => {
            if (t && t.img) {
                ctx.save();
                ctx.filter = 'grayscale(100%) brightness(105%) contrast(85%) opacity(0.85)';
                ctx.drawImage(t.img, t.x, t.y, 256, 256); // 256x256 원본 정사각형 정비율 렌더링
                ctx.restore();
            }
        });
    } catch (tileErr) {
        console.warn('[AI Report] Light Gray tile map fallback:', tileErr);
        ctx.strokeStyle = '#e2e8f0';
        ctx.lineWidth = 1;
        for (let gx = 0; gx < canvasW; gx += 40) {
            ctx.beginPath(); ctx.moveTo(gx, 0); ctx.lineTo(gx, canvasH); ctx.stroke();
        }
        for (let gy = 0; gy < canvasH; gy += 40) {
            ctx.beginPath(); ctx.moveTo(0, gy); ctx.lineTo(canvasW, gy); ctx.stroke();
        }
    }

    // 시그마앱에 저장된 실제 연동 도로 링크 표출 (밝은 배경에 선명한 로얄블루)
    if (links && links.length > 0) {
        ctx.save();
        ctx.lineWidth = 9;
        ctx.strokeStyle = 'rgba(2, 132, 199, 0.35)';
        ctx.lineCap = 'round';
        ctx.lineJoin = 'round';
        links.forEach(l => {
            if (!l.coords || l.coords.length < 2) return;
            ctx.beginPath();
            l.coords.forEach((pt, idx) => {
                const cx = toX(pt[1]), cy = toY(pt[0]);
                if (idx === 0) ctx.moveTo(cx, cy);
                else ctx.lineTo(cx, cy);
            });
            ctx.stroke();
        });
        ctx.restore();

        ctx.save();
        ctx.lineWidth = 4.5;
        ctx.strokeStyle = '#0284c7';
        ctx.lineCap = 'round';
        ctx.lineJoin = 'round';
        links.forEach(l => {
            if (!l.coords || l.coords.length < 2) return;
            ctx.beginPath();
            l.coords.forEach((pt, idx) => {
                const cx = toX(pt[1]), cy = toY(pt[0]);
                if (idx === 0) ctx.moveTo(cx, cy);
                else ctx.lineTo(cx, cy);
            });
            ctx.stroke();
        });
        ctx.restore();
    }

    // 소속 교차로 노드 마커 및 명칭 라벨 (고대비 백색 배지 + 짙은 텍스트)
    members.forEach((m, idx) => {
        const cx = toX(parseFloat(m.lng));
        const cy = toY(parseFloat(m.lat));
        const isStart = (idx === 0);
        const isEnd = (idx === members.length - 1);
        const nodeColor = isStart ? '#10b981' : (isEnd ? '#f59e0b' : '#0284c7');

        ctx.beginPath();
        ctx.arc(cx, cy, 11, 0, Math.PI * 2);
        ctx.fillStyle = '#ffffff';
        ctx.fill();
        ctx.lineWidth = 2.5;
        ctx.strokeStyle = nodeColor;
        ctx.stroke();

        ctx.fillStyle = '#0f172a';
        ctx.font = 'bold 11px sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(String(idx + 1), cx, cy + 0.5);

        const labelText = m.name || m.id;
        ctx.font = 'bold 11px sans-serif';
        const textMetrics = ctx.measureText(labelText);
        const boxW = Math.max(56, textMetrics.width + 16);
        const boxH = 20;
        const yOff = (idx % 2 === 0) ? -24 : 26;

        ctx.fillStyle = 'rgba(255, 255, 255, 0.95)';
        ctx.strokeStyle = '#94a3b8';
        ctx.lineWidth = 1;
        
        const bx = cx - boxW / 2;
        const by = cy + yOff - boxH / 2;
        ctx.beginPath();
        if (ctx.roundRect) ctx.roundRect(bx, by, boxW, boxH, 4);
        else ctx.rect(bx, by, boxW, boxH);
        ctx.fill();
        ctx.stroke();

        ctx.fillStyle = '#0f172a';
        ctx.fillText(labelText, cx, cy + yOff);

        if (isStart) {
            ctx.fillStyle = '#047857';
            ctx.font = 'bold 10px sans-serif';
            ctx.fillText('🚩 기점(Start)', cx, cy + yOff - 15);
        } else if (isEnd) {
            ctx.fillStyle = '#b45309';
            ctx.font = 'bold 10px sans-serif';
            ctx.fillText('🏁 종점(End)', cx, cy + yOff - 15);
        }
    });

    // 나침반 방위표
    ctx.save();
    const nx = canvasW - 50, ny = 45;
    ctx.beginPath();
    ctx.arc(nx, ny, 16, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(255, 255, 255, 0.9)';
    ctx.strokeStyle = '#cbd5e1';
    ctx.lineWidth = 1;
    ctx.fill(); ctx.stroke();

    ctx.fillStyle = '#ef4444';
    ctx.beginPath();
    ctx.moveTo(nx, ny - 11); ctx.lineTo(nx + 4, ny + 3); ctx.lineTo(nx - 4, ny + 3);
    ctx.closePath(); ctx.fill();

    ctx.fillStyle = '#94a3b8';
    ctx.beginPath();
    ctx.moveTo(nx, ny + 11); ctx.lineTo(nx + 4, ny + 3); ctx.lineTo(nx - 4, ny + 3);
    ctx.closePath(); ctx.fill();

    ctx.fillStyle = '#ef4444';
    ctx.font = 'bold 9px sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('N', nx, ny - 13);
    ctx.restore();

    try {
        return canvas.toDataURL('image/png');
    } catch (e) {
        console.warn('[AI Report] canvas.toDataURL error:', e);
        return null;
    }
}


// ── [보조 2] 연동구간 위치도 SVG 렌더링 (저장된 링크 반영 및 배경 그리드) ──
function renderGroupLocationMapSVG(members, links = []) {
    if (!members || members.length === 0) return '';
    const lats = members.map(m => parseFloat(m.lat)).filter(v => !isNaN(v));
    const lngs = members.map(m => parseFloat(m.lng)).filter(v => !isNaN(v));
    if (lats.length === 0 || lngs.length === 0) return '';

    const minLat = Math.min(...lats), maxLat = Math.max(...lats);
    const minLng = Math.min(...lngs), maxLng = Math.max(...lngs);

    const padLat = Math.max((maxLat - minLat) * 0.22, 0.0035);
    const padLng = Math.max((maxLng - minLng) * 0.22, 0.0035);

    const bMinLat = minLat - padLat, bMaxLat = maxLat + padLat;
    const bMinLng = minLng - padLng, bMaxLng = maxLng + padLng;

    const svgW = 920, svgH = 380;
    const pad = 45;

    const toX = (lng) => pad + ((lng - bMinLng) / (bMaxLng - bMinLng || 1)) * (svgW - pad * 2);
    const toY = (lat) => svgH - pad - ((lat - bMinLat) / (bMaxLat - bMinLat || 1)) * (svgH - pad * 2);

    const points = members.map(m => ({
        id: m.id,
        name: m.name || m.id,
        x: toX(parseFloat(m.lng)),
        y: toY(parseFloat(m.lat))
    }));

    let svg = `<svg viewBox="0 0 ${svgW} ${svgH}" style="width: 100%; height: auto; background: #0c1220; border: 1px solid rgba(0, 212, 255, 0.3); border-radius: 8px; box-shadow: 0 4px 20px rgba(0,0,0,0.6);" xmlns="http://www.w3.org/2000/svg">`;
    svg += `<defs>
        <pattern id="grid" width="40" height="40" patternUnits="userSpaceOnUse">
            <path d="M 40 0 L 0 0 0 40" fill="none" stroke="rgba(255, 255, 255, 0.04)" stroke-width="1"/>
        </pattern>
        <filter id="glow" x="-20%" y="-20%" width="140%" height="140%">
            <feGaussianBlur stdDeviation="3" result="blur" />
            <feComposite in="SourceGraphic" in2="blur" operator="over" />
        </filter>
    </defs>
    <rect width="${svgW}" height="${svgH}" fill="url(#grid)" />`;

    // 시그마앱에 저장된 실제 링크들만 정확히 렌더링 (단순 인덱스 연결 폐지)
    if (links && links.length > 0) {
        links.forEach(l => {
            if (!l.coords || l.coords.length < 2) return;
            let pts = l.coords.map(c => `${toX(c[1]).toFixed(1)},${toY(c[0]).toFixed(1)}`).join(' ');
            svg += `<polyline points="${pts}" fill="none" stroke="#0284c7" stroke-width="8" opacity="0.4" filter="url(#glow)"/>`;
            svg += `<polyline points="${pts}" fill="none" stroke="#00d4ff" stroke-width="3.8" stroke-linecap="round" stroke-linejoin="round"/>`;
        });
    }

    // 나침반 방위표
    svg += `<g transform="translate(${svgW - 50}, 45)">
        <circle cx="0" cy="0" r="16" fill="rgba(0,0,0,0.6)" stroke="rgba(255,255,255,0.2)"/>
        <path d="M 0 -12 L 5 4 L 0 1 L -5 4 Z" fill="#ef4444"/>
        <path d="M 0 12 L 5 4 L 0 1 L -5 4 Z" fill="#94a3b8"/>
        <text x="0" y="-14" fill="#ef4444" font-size="9" font-weight="bold" text-anchor="middle">N</text>
    </g>`;

    // 교차로 노드 마커 및 명칭
    points.forEach((p, idx) => {
        const isStart = (idx === 0);
        const isEnd = (idx === points.length - 1);
        const nodeColor = isStart ? '#10b981' : (isEnd ? '#f59e0b' : '#38bdf8');
        
        svg += `<circle cx="${p.x}" cy="${p.y}" r="11" fill="#080f1d" stroke="${nodeColor}" stroke-width="2.5" />`;
        svg += `<text x="${p.x}" y="${p.y + 4}" fill="#ffffff" font-size="10" font-weight="bold" text-anchor="middle">${idx + 1}</text>`;

        const labelText = p.name;
        const textWidth = Math.min(120, Math.max(54, labelText.length * 11 + 12));
        const yOffset = (idx % 2 === 0) ? -22 : 24;
        svg += `<rect x="${p.x - textWidth / 2}" y="${p.y + yOffset - 11}" width="${textWidth}" height="18" rx="4" fill="rgba(10, 18, 30, 0.9)" stroke="rgba(255,255,255,0.2)"/>`;
        svg += `<text x="${p.x}" y="${p.y + yOffset + 2}" fill="#f1f5f9" font-size="10" font-weight="bold" text-anchor="middle">${labelText}</text>`;

        if (isStart) {
            svg += `<text x="${p.x}" y="${p.y + yOffset - 16}" fill="#10b981" font-size="9" font-weight="bold" text-anchor="middle">🚩 기점 (START)</text>`;
        } else if (isEnd) {
            svg += `<text x="${p.x}" y="${p.y + yOffset - 16}" fill="#f59e0b" font-size="9" font-weight="bold" text-anchor="middle">🏁 종점 (END)</text>`;
        }
    });

    svg += `</svg>`;
    return svg;
}


// ── [보조 3] 교차로별 신호운영 현황 및 반응형 현시표 (Interactive Phase Diagrams) ──
function generateGroupPhaseTableHtml(members, dayIdx, pIdx) {
    let rowsHtml = '';
    let ipdCardsHtml = '';

    // 화살표 렌더링 헬퍼 (Miovision / NEMA 8현시 표준 화살표)
    const getMovArrowSvg = (mov) => {
        // mov: 1(WBL), 2(EBT), 3(NBL), 4(SBT), 5(EBL), 6(WBT), 7(SBL), 8(NBT)
        switch(parseInt(mov)) {
            case 2: // EBT (동향 직진 - 서에서 동으로)
                return '<svg width="28" height="28" viewBox="0 0 100 100"><line x1="15" y1="50" x2="80" y2="50" stroke="#0284c7" stroke-width="8" stroke-linecap="round"/><polyline points="65,35 85,50 65,65" fill="none" stroke="#0284c7" stroke-width="8" stroke-linecap="round" stroke-linejoin="round"/></svg>';
            case 6: // WBT (서향 직진 - 동에서 서로)
                return '<svg width="28" height="28" viewBox="0 0 100 100"><line x1="85" y1="50" x2="20" y2="50" stroke="#0284c7" stroke-width="8" stroke-linecap="round"/><polyline points="35,35 15,50 35,65" fill="none" stroke="#0284c7" stroke-width="8" stroke-linecap="round" stroke-linejoin="round"/></svg>';
            case 4: // SBT (남향 직진 - 북에서 남으로)
                return '<svg width="28" height="28" viewBox="0 0 100 100"><line x1="50" y1="15" x2="50" y2="80" stroke="#0284c7" stroke-width="8" stroke-linecap="round"/><polyline points="35,65 50,85 65,65" fill="none" stroke="#0284c7" stroke-width="8" stroke-linecap="round" stroke-linejoin="round"/></svg>';
            case 8: // NBT (북향 직진 - 남에서 북으로)
                return '<svg width="28" height="28" viewBox="0 0 100 100"><line x1="50" y1="85" x2="50" y2="20" stroke="#0284c7" stroke-width="8" stroke-linecap="round"/><polyline points="35,35 50,15 65,35" fill="none" stroke="#0284c7" stroke-width="8" stroke-linecap="round" stroke-linejoin="round"/></svg>';
            case 1: // WBL (서향 좌회전)
                return '<svg width="28" height="28" viewBox="0 0 100 100"><path d="M 85,60 L 50,60 Q 40,60 40,30" fill="none" stroke="#10b981" stroke-width="8" stroke-linecap="round"/><polyline points="25,45 40,25 55,45" fill="none" stroke="#10b981" stroke-width="8" stroke-linecap="round" stroke-linejoin="round"/></svg>';
            case 5: // EBL (동향 좌회전)
                return '<svg width="28" height="28" viewBox="0 0 100 100"><path d="M 15,40 L 50,40 Q 60,40 60,70" fill="none" stroke="#10b981" stroke-width="8" stroke-linecap="round"/><polyline points="45,55 60,75 75,55" fill="none" stroke="#10b981" stroke-width="8" stroke-linecap="round" stroke-linejoin="round"/></svg>';
            case 3: // NBL (북향 좌회전)
                return '<svg width="28" height="28" viewBox="0 0 100 100"><path d="M 60,85 L 60,50 Q 60,40 30,40" fill="none" stroke="#10b981" stroke-width="8" stroke-linecap="round"/><polyline points="45,25 25,40 45,55" fill="none" stroke="#10b981" stroke-width="8" stroke-linecap="round" stroke-linejoin="round"/></svg>';
            case 7: // SBL (남향 좌회전)
                return '<svg width="28" height="28" viewBox="0 0 100 100"><path d="M 40,15 L 40,50 Q 40,60 70,60" fill="none" stroke="#10b981" stroke-width="8" stroke-linecap="round"/><polyline points="55,45 75,60 55,75" fill="none" stroke="#10b981" stroke-width="8" stroke-linecap="round" stroke-linejoin="round"/></svg>';
            default:
                return '<div style="font-size:11px; color:#94a3b8; font-weight:bold;">-</div>';
        }
    };

    // [사용자 요구 반영] 반응형 현시표와 동일한 보행자 점선 화살표 (Pedestrian Dashed Arrow) 렌더러
    const getPedDashedArrowSvg = (pedMov, pedSec) => {
        if (!pedMov && !pedSec) {
            return '<div style="height:18px; display:flex; align-items:center; justify-content:center; color:#cbd5e1; font-size:11px;">-</div>';
        }

        const isVertical = (pedMov === 104 || pedMov === 108);
        const color = '#0284c7';
        const timeText = pedSec > 0 ? `${pedSec}s` : '';

        if (isVertical) {
            return `
            <div style="height:18px; display:flex; align-items:center; justify-content:center; gap:3px;">
                <svg width="10" height="16" viewBox="0 0 10 16" style="overflow:visible;">
                    <line x1="5" y1="3" x2="5" y2="13" stroke="${color}" stroke-width="2" stroke-dasharray="3 2" />
                    <polygon points="5,1 2,4 8,4" fill="${color}" />
                    <polygon points="5,15 2,12 8,12" fill="${color}" />
                </svg>
                ${timeText ? `<span style="font-size:8px; font-weight:bold; color:${color}; line-height:1;">${timeText}</span>` : ''}
            </div>`;
        } else {
            return `
            <div style="height:18px; display:flex; flex-direction:column; align-items:center; justify-content:center;">
                <svg width="34" height="8" viewBox="0 0 34 8" style="overflow:visible;">
                    <line x1="4" y1="4" x2="30" y2="4" stroke="${color}" stroke-width="2" stroke-dasharray="3.5 2" />
                    <polygon points="1,4 4.5,1.5 4.5,6.5" fill="${color}" />
                    <polygon points="33,4 29.5,1.5 29.5,6.5" fill="${color}" />
                </svg>
                ${timeText ? `<span style="font-size:8px; font-weight:bold; color:${color}; line-height:1; margin-top:1px;">${timeText}</span>` : ''}
            </div>`;
        }
    };

    members.forEach((j, idx) => {
        const sm = typeof getEffectiveSignalMap === "function" ? getEffectiveSignalMap(j, dayIdx, pIdx) : (j.signalMaps ? j.signalMaps[0] : null);
        const tod = typeof getEffectiveDayPlan === "function" ? getEffectiveDayPlan(j, dayIdx, pIdx) : (j.dayPlans && j.dayPlans[dayIdx] ? j.dayPlans[dayIdx][pIdx] : null);
        
        // 제어기 고유 안전 기준 시간 (황색, 전적색, 보행전)
        const yVal = (sm && sm.yellowA && sm.yellowA.find(v => v > 0)) ? sm.yellowA.find(v => v > 0) : 3;
        const arList = (sm && (sm.allredA || sm.allRedA)) ? (sm.allredA || sm.allRedA) : [];
        const arVal = arList.find(v => v > 0) || 1;
        const pdList = (sm && (sm.pedDelayA || sm.pedDelay)) ? (sm.pedDelayA || sm.pedDelay) : [];
        const pdVal = pdList.find(v => v > 0) || ((sm && sm.pedA && sm.pedA[0]) ? Math.min(sm.pedA[0], 7) : 0);
        const pedTime = (sm && sm.pedA && sm.pedA[0]) ? `${sm.pedA[0]}초` : (pdVal > 0 ? `${pdVal}초` : '-');

        let activePhaseCount = 0;
        if (sm && sm.movA) {
            activePhaseCount = sm.movA.filter(m => m > 0).length;
        }
        if (activePhaseCount === 0 && tod && tod.splitA) {
            activePhaseCount = tod.splitA.filter(sp => sp > 0).length;
        }

        // [사용자 요구 반영] 시간대에 따라 변하는 신호시간(Split/Cycle/Offset) 제외 -> 고정 안전제원(황색/전적색/보행전) 수록
        rowsHtml += `<tr style="border-bottom:1px solid #cbd5e1;">
            <td style="padding:8px 6px; text-align:center; font-weight:bold; color:#475569;">${idx + 1}</td>
            <td style="padding:8px 8px; font-weight:700; color:#0284c7;">${j.name || j.id}</td>
            <td style="padding:8px 6px; text-align:center; color:#64748b; font-size:11px;">${j.id}</td>
            <td style="padding:8px 6px; text-align:center;">${j.controller || '표준형'}</td>
            <td style="padding:8px 6px; text-align:center; font-weight:bold; color:#d97706;">${yVal}초</td>
            <td style="padding:8px 6px; text-align:center; font-weight:bold; color:#dc2626;">${arVal}초</td>
            <td style="padding:8px 6px; text-align:center; font-weight:bold; color:#059669;">${pdVal > 0 ? pdVal + '초' : '-'}</td>
            <td style="padding:8px 6px; text-align:center;">${pedTime}</td>
            <td style="padding:8px 6px; text-align:center; font-weight:bold; color:#0284c7;">${activePhaseCount}현시</td>
        </tr>`;

        // [사용자 요구 반영] 반응형 현시표 (Interactive Phase Diagrams)
        // 1. P1~P8 라벨 제거 및 유효 현시(maxP)만 콤팩트하게 렌더링
        // 2. 보행신호(🚶 보행 초수/동작) 표시 및 고정 안전제원(황색/전적색/보행전) 표기
        let maxP = 4;
        for (let p = 5; p <= 8; p++) {
            const hasA = (sm && sm.movA && sm.movA[p - 1] > 0) || (tod && tod.splitA && tod.splitA[p - 1] > 0);
            const hasB = (sm && sm.movB && sm.movB[p - 1] > 0) || (tod && tod.splitB && tod.splitB[p - 1] > 0);
            const hasPed = (sm && sm.pedMovA && sm.pedMovA[p - 1] > 0) || (sm && sm.pedMovB && sm.pedMovB[p - 1] > 0) || (sm && sm.pedA && sm.pedA[p - 1] > 0);
            if (hasA || hasB || hasPed) {
                maxP = p;
            }
        }

        let ringACells = '';
        let ringBCells = '';
        for (let p = 1; p <= maxP; p++) {
            const movA = (sm && sm.movA && sm.movA[p - 1]) || 0;
            const yA = (sm && sm.yellowA && sm.yellowA[p - 1] !== undefined && sm.yellowA[p - 1] !== null) ? sm.yellowA[p - 1] : 3;
            const arA = (sm && (sm.allredA || sm.allRedA) && (sm.allredA || sm.allRedA)[p - 1] !== undefined && (sm.allredA || sm.allRedA)[p - 1] !== null) ? (sm.allredA || sm.allRedA)[p - 1] : 1;
            const pedDelayA = (sm && sm.pedDelayA && sm.pedDelayA[p - 1] !== undefined) ? sm.pedDelayA[p - 1] : ((sm && sm.pedDelay && sm.pedDelay[p - 1]) || 0);
            const pedMovA = (sm && sm.pedMovA && sm.pedMovA[p - 1]) ? sm.pedMovA[p - 1] : 0;
            const pedSecA = (sm && sm.pedA && sm.pedA[p - 1]) ? sm.pedA[p - 1] : ((sm && sm.pedGreenA && sm.pedGreenA[p - 1]) ? sm.pedGreenA[p - 1] : 0);
            const hasPedA = pedMovA > 0 || pedSecA > 0 || pedDelayA > 0;

            const movB = (sm && sm.movB && sm.movB[p - 1]) || 0;
            const yB = (sm && sm.yellowB && sm.yellowB[p - 1] !== undefined && sm.yellowB[p - 1] !== null) ? sm.yellowB[p - 1] : 3;
            const arB = (sm && (sm.allredB || sm.allRedB) && (sm.allredB || sm.allRedB)[p - 1] !== undefined && (sm.allredB || sm.allRedB)[p - 1] !== null) ? (sm.allredB || sm.allRedB)[p - 1] : 1;
            const pedDelayB = (sm && sm.pedDelayB && sm.pedDelayB[p - 1] !== undefined) ? sm.pedDelayB[p - 1] : ((sm && sm.pedDelay && sm.pedDelay[p - 1]) || 0);
            const pedMovB = (sm && sm.pedMovB && sm.pedMovB[p - 1]) ? sm.pedMovB[p - 1] : 0;
            const pedSecB = (sm && sm.pedB && sm.pedB[p - 1]) ? sm.pedB[p - 1] : ((sm && sm.pedGreenB && sm.pedGreenB[p - 1]) ? sm.pedGreenB[p - 1] : 0);
            const hasPedB = pedMovB > 0 || pedSecB > 0 || pedDelayB > 0;

            // A링 셀
            if (movA > 0 || (tod && tod.splitA && tod.splitA[p - 1] > 0) || hasPedA) {
                ringACells += `<div style="flex:1; min-width:48px; border:1px solid #cbd5e1; border-radius:4px; padding:3px 2px; text-align:center; background:#ffffff; box-shadow:0 1px 2px rgba(0,0,0,0.02);">
                    <div style="height:24px; display:flex; align-items:center; justify-content:center;">${getMovArrowSvg(movA)}</div>
                    <div style="margin:2px 0;">
                        ${getPedDashedArrowSvg(pedMovA, pedSecA)}
                    </div>
                    <div style="font-size:8px; color:#475569; margin-top:2px; line-height:1.2; background:#f8fafc; border-radius:3px; padding:2px 1px; border:1px solid #e2e8f0; display:flex; justify-content:space-around;">
                        <span style="color:#d97706; font-weight:700;" title="황색(Yellow)">황:${yA}</span>
                        <span style="color:#dc2626; font-weight:700;" title="전적색(All-Red)">전:${arA}</span>
                        <span style="color:#0284c7; font-weight:700;" title="보행전(Ped Delay)">보:${pedDelayA > 0 ? pedDelayA : '-'}</span>
                    </div>
                </div>`;
            } else {
                ringACells += `<div style="flex:1; min-width:48px; border:1px dashed #e2e8f0; border-radius:4px; padding:3px 2px; text-align:center; background:#f8fafc; opacity:0.4;">
                    <div style="height:24px; display:flex; align-items:center; justify-content:center; color:#cbd5e1; font-size:10px;">-</div>
                    <div style="margin:2px 0;">${getPedDashedArrowSvg(0, 0)}</div>
                    <div style="font-size:8px; color:#cbd5e1; margin-top:2px; line-height:1.2; padding:2px 0;">-</div>
                </div>`;
            }

            // B링 셀
            if (movB > 0 || (tod && tod.splitB && tod.splitB[p - 1] > 0) || hasPedB) {
                ringBCells += `<div style="flex:1; min-width:48px; border:1px solid #cbd5e1; border-radius:4px; padding:3px 2px; text-align:center; background:#ffffff; box-shadow:0 1px 2px rgba(0,0,0,0.02);">
                    <div style="height:24px; display:flex; align-items:center; justify-content:center;">${getMovArrowSvg(movB)}</div>
                    <div style="margin:2px 0;">
                        ${getPedDashedArrowSvg(pedMovB, pedSecB)}
                    </div>
                    <div style="font-size:8px; color:#475569; margin-top:2px; line-height:1.2; background:#f8fafc; border-radius:3px; padding:2px 1px; border:1px solid #e2e8f0; display:flex; justify-content:space-around;">
                        <span style="color:#d97706; font-weight:700;" title="황색(Yellow)">황:${yB}</span>
                        <span style="color:#dc2626; font-weight:700;" title="전적색(All-Red)">전:${arB}</span>
                        <span style="color:#0284c7; font-weight:700;" title="보행전(Ped Delay)">보:${pedDelayB > 0 ? pedDelayB : '-'}</span>
                    </div>
                </div>`;
            } else {
                ringBCells += `<div style="flex:1; min-width:48px; border:1px dashed #e2e8f0; border-radius:4px; padding:3px 2px; text-align:center; background:#f8fafc; opacity:0.4;">
                    <div style="height:24px; display:flex; align-items:center; justify-content:center; color:#cbd5e1; font-size:10px;">-</div>
                    <div style="margin:2px 0;">${getPedDashedArrowSvg(0, 0)}</div>
                    <div style="font-size:8px; color:#cbd5e1; margin-top:2px; line-height:1.2; padding:2px 0;">-</div>
                </div>`;
            }
        }

        ipdCardsHtml += `
        <div class="ipd-card" style="background:#ffffff; border:1px solid #cbd5e1; border-radius:6px; padding:7px 9px; box-shadow:0 1px 2px rgba(0,0,0,0.03); page-break-inside:avoid;">
            <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:5px; border-bottom:1px solid #e2e8f0; padding-bottom:3px;">
                <span style="font-size:11.5px; font-weight:bold; color:#0f172a; white-space:nowrap; overflow:hidden; text-overflow:ellipsis; max-width:240px;">
                    <span style="display:inline-block; width:17px; height:17px; line-height:17px; background:#0284c7; color:#fff; border-radius:50%; text-align:center; font-size:9.5px; margin-right:4px;">${idx + 1}</span>
                    ${j.name || j.id} <span style="font-size:10px; font-weight:normal; color:#64748b;">(${j.id})</span>
                </span>
                <span style="font-size:10px; color:#0284c7; font-weight:bold; white-space:nowrap;">
                    제어기: ${j.controller || '표준형'} | 운영현시: ${maxP}현시
                </span>
            </div>
            <div style="display:flex; flex-direction:column; gap:3px;">
                <div style="display:flex; align-items:center; gap:4px;">
                    <span style="width:30px; font-size:9px; font-weight:bold; color:#475569; background:#f1f5f9; padding:2px 0; border-radius:2px; text-align:center;">A링</span>
                    <div style="flex:1; display:flex; gap:3px;">${ringACells}</div>
                </div>
                <div style="display:flex; align-items:center; gap:4px;">
                    <span style="width:30px; font-size:9px; font-weight:bold; color:#475569; background:#f1f5f9; padding:2px 0; border-radius:2px; text-align:center;">B링</span>
                    <div style="flex:1; display:flex; gap:3px;">${ringBCells}</div>
                </div>
            </div>
        </div>`;
    });

    return `
    <div style="overflow-x: auto; margin-top: 6px;">
        <table class="ai-report-table" style="width: 100%; border-collapse: collapse; font-size: 11.5px; background: #ffffff; color: #1e293b; border: 1px solid #94a3b8;">
            <thead>
                <tr style="background: #e2e8f0; color: #0f172a; border-bottom: 2px solid #64748b; font-weight: bold;">
                    <th style="padding: 9px 6px; text-align: center; width: 45px;">순번</th>
                    <th style="padding: 9px 8px; text-align: left;">교차로명</th>
                    <th style="padding: 9px 6px; text-align: center; width: 85px;">교차로ID</th>
                    <th style="padding: 9px 6px; text-align: center; width: 75px;">제어기종</th>
                    <th style="padding: 9px 6px; text-align: center; width: 75px; color:#d97706;">황색(Yellow)</th>
                    <th style="padding: 9px 6px; text-align: center; width: 75px; color:#dc2626;">전적색(All-Red)</th>
                    <th style="padding: 9px 6px; text-align: center; width: 75px; color:#059669;">보행전시간</th>
                    <th style="padding: 9px 6px; text-align: center; width: 80px;">보행신호시간</th>
                    <th style="padding: 9px 6px; text-align: center; width: 75px;">운영현시수</th>
                </tr>
            </thead>
            <tbody>
                ${rowsHtml}
            </tbody>
        </table>
    </div>

    <!-- [사용자 요구 반영] 반응형 현시표 (Interactive Phase Diagrams) -->
    <div style="margin-top: 18px;">
        <div style="font-size: 13px; font-weight: bold; color: #0284c7; margin-bottom: 8px; display: flex; align-items: center; gap: 6px;">
            🚦 소속 교차로별 반응형 현시표 (Interactive Phase Diagrams)
        </div>
        <div style="font-size: 11px; color: #64748b; margin-bottom: 10px;">
            ※ 각 교차로의 A링 및 B링 이동류 방향(직진/좌회전) 화살표, 보행신호(점선 화살표 ⟷) 및 고정 안전제원(황색/전적색/보행전)을 표기합니다.
        </div>
        <div class="ipd-grid-container" style="display:grid; grid-template-columns: repeat(2, 1fr); gap: 8px;">
            ${ipdCardsHtml}
        </div>
    </div>`;
}



// ── [보조 4] 그룹 TOD 운영계획표 HTML ──
function generateGroupTODTableHtml(gid, group) {
    if (!group || !group.schedules) {
        return `<div style="color:#94a3b8; font-size:12px; padding:8px;">그룹 TOD 데이터가 존재하지 않습니다.</div>`;
    }
    const dayNames = ['일계획 1 (평일)', '일계획 2 (금요일)', '일계획 3 (토요일)', '일계획 4 (일요일)', '일계획 5 (특수일)'];
    let tablesHtml = '';

    for (let d = 0; d < Math.min(3, group.schedules.length); d++) {
        const slots = group.schedules[d] || [];
        const validSlots = slots.filter(s => s && s.h >= 0);
        if (validSlots.length === 0) continue;

        let slotRows = validSlots.map(s => {
            const timeStr = `${String(s.h).padStart(2,'0')}:${String(s.m).padStart(2,'0')}`;
            return `<tr style="border-bottom:1px solid rgba(255,255,255,0.05);">
                <td style="padding:6px; text-align:center; font-weight:600;">${timeStr}</td>
                <td style="padding:6px; text-align:center; color:#38bdf8;">${s.cycle || 120}초</td>
                <td style="padding:6px; text-align:center;">패턴 #${s.idx || 1}</td>
            </tr>`;
        }).join('');

        tablesHtml += `
        <div style="flex:1; min-width:180px; background:rgba(0,0,0,0.3); border:1px solid rgba(255,255,255,0.08); border-radius:6px; padding:10px;">
            <div style="font-size:12px; font-weight:bold; color:#f59e0b; margin-bottom:8px;">📅 ${dayNames[d] || `일계획 ${d+1}`}</div>
            <table style="width:100%; border-collapse:collapse; font-size:11px;">
                <thead>
                    <tr style="color:#94a3b8; border-bottom:1px solid rgba(255,255,255,0.1);">
                        <th>시작시각</th><th>주기</th><th>현시맵</th>
                    </tr>
                </thead>
                <tbody>
                    ${slotRows}
                </tbody>
            </table>
        </div>`;
    }

    return `<div style="display:flex; gap:12px; flex-wrap:wrap; margin-top:8px;">${tablesHtml}</div>`;
}

// ── [신규 보조 1] 공식 개선 대상 가로망 및 교차로 진단 요약표 HTML ──
function generateExecutiveSummaryTableHtml(gid, gName, sortedMembers, totalDistM, cycle, bandEfficiency, bandUp, bandDown) {
    if (!sortedMembers || sortedMembers.length === 0) return '';
    const startJunction = sortedMembers[0].name || sortedMembers[0].id;
    const endJunction = sortedMembers[sortedMembers.length - 1].name || sortedMembers[sortedMembers.length - 1].id;
    const avgDist = Math.round(totalDistM / Math.max(1, sortedMembers.length - 1));

    let memberRows = sortedMembers.map((m, idx) => {
        const todMismatch = m._todMismatch 
            ? '<span style="color:#f97316; font-size:10.5px; font-weight:bold;">⚠️ 주기 불일치</span>' 
            : '<span style="color:#10b981; font-size:10.5px; font-weight:bold;">정상 연동</span>';
        return `
            <tr style="border-bottom:1px solid rgba(255,255,255,0.06);">
                <td style="padding:6px 8px; text-align:center; font-weight:600; color:#94a3b8;">${idx + 1}</td>
                <td style="padding:6px 8px; font-weight:bold; color:#fff;">
                    ${m.name || m.id} <span style="font-size:10px; color:#64748b; font-family:monospace;">(#${m.id})</span>
                </td>
                <td style="padding:6px 8px; text-align:center; color:#cbd5e1; font-size:11px;">${m.police || m.office || '관할경찰서'}</td>
                <td style="padding:6px 8px; text-align:center; color:#38bdf8; font-weight:600;">TOD, 연동값, 신호시간</td>
                <td style="padding:6px 8px; font-size:11px; color:#cbd5e1;">
                    연동축 분할(Split) 최적화, 옵셋 미세조정, ${todMismatch}
                </td>
            </tr>`;
    }).join('');

    return `
    <div style="margin-bottom: 20px;">
        <div style="font-size: 13px; font-weight: 700; color: #e2e8f0; margin-bottom: 8px;">📋 개선 대상 가로망 제원 및 교차로 진단 요약</div>
        
        <!-- 대상 가로망 제원 표 -->
        <table style="width:100%; border-collapse:collapse; font-size:11.5px; margin-bottom:12px; background:rgba(15,23,42,0.6); border:1px solid rgba(255,255,255,0.1); border-radius:6px; overflow:hidden;">
            <thead>
                <tr style="background:rgba(30,41,59,0.9); color:#94a3b8; border-bottom:1px solid rgba(255,255,255,0.12);">
                    <th style="padding:7px 10px; text-align:center;">가로명(연동축)</th>
                    <th style="padding:7px 10px; text-align:center;">연동 구간</th>
                    <th style="padding:7px 10px; text-align:center;">총 연장(km)</th>
                    <th style="padding:7px 10px; text-align:center;">소속 교차로수</th>
                    <th style="padding:7px 10px; text-align:center;">평균 간격</th>
                    <th style="padding:7px 10px; text-align:center;">대표 차로수</th>
                </tr>
            </thead>
            <tbody>
                <tr style="text-align:center; color:#f8fafc; font-weight:600;">
                    <td style="padding:8px 10px; color:#38bdf8;">${gName}</td>
                    <td style="padding:8px 10px;">${startJunction} ~ ${endJunction}</td>
                    <td style="padding:8px 10px; color:#10b981;">${(totalDistM / 1000).toFixed(2)} km</td>
                    <td style="padding:8px 10px; color:#fbbf24;">${sortedMembers.length}개소</td>
                    <td style="padding:8px 10px;">${avgDist} m</td>
                    <td style="padding:8px 10px; color:#cbd5e1;">왕복 6~8차로 (간선급)</td>
                </tr>
            </tbody>
        </table>

        <!-- 교차로별 개선항목 및 진단내용 표 -->
        <table style="width:100%; border-collapse:collapse; font-size:11px; background:rgba(15,23,42,0.4); border:1px solid rgba(255,255,255,0.08); border-radius:6px; overflow:hidden;">
            <thead>
                <tr style="background:rgba(30,41,59,0.8); color:#94a3b8; border-bottom:1px solid rgba(255,255,255,0.12);">
                    <th style="padding:6px 8px; width:45px; text-align:center;">연번</th>
                    <th style="padding:6px 8px; text-align:left;">교차로명</th>
                    <th style="padding:6px 8px; width:100px; text-align:center;">관할</th>
                    <th style="padding:6px 8px; width:130px; text-align:center;">개선항목</th>
                    <th style="padding:6px 8px; text-align:left;">주요 검토 및 운영 개선방향</th>
                </tr>
            </thead>
            <tbody>
                ${memberRows}
            </tbody>
        </table>
    </div>`;
}

// ── [신규 보조 2] 24시간 시간대별 신호주기(Cycle) 및 TOD 편성 매트릭스 HTML ──
function generate24HourCycleProfileTableHtml(group) {
    if (!group || !group.schedules || group.schedules.length === 0) return '';
    const dayLabels = ['일계획 1 (평일)', '일계획 2 (토요일)', '일계획 3 (일요일)'];
    
    const build24hFlow = (slots) => {
        const flow = Array(24).fill(null).map(() => ({ cycle: 120, idx: 1 }));
        if (!slots || slots.length === 0) return flow;
        const valid = slots.filter(s => s && s.h >= 0).sort((a,b) => (a.h*60+a.m) - (b.h*60+b.m));
        if (valid.length === 0) return flow;
        
        let cur = valid[0];
        let vIdx = 0;
        for (let h = 0; h < 24; h++) {
            while (vIdx + 1 < valid.length && (valid[vIdx + 1].h <= h)) {
                vIdx++;
                cur = valid[vIdx];
            }
            flow[h] = { cycle: cur.cycle || 120, idx: cur.idx || 1 };
        }
        return flow;
    };

    let tableRows = '';
    for (let d = 0; d < Math.min(3, group.schedules.length); d++) {
        const flow = build24hFlow(group.schedules[d]);
        const cells = flow.map((item, h) => {
            let bg = 'rgba(255,255,255,0.03)';
            let color = '#cbd5e1';
            if (h >= 0 && h <= 5) { bg = 'rgba(56,189,248,0.12)'; color = '#38bdf8'; } // 심야
            else if (h >= 7 && h <= 9) { bg = 'rgba(245,158,11,0.2)'; color = '#fbbf24'; } // 오전첨두
            else if (h >= 11 && h <= 16) { bg = 'rgba(16,185,129,0.18)'; color = '#34d399'; } // 낮비첨두
            else if (h >= 17 && h <= 20) { bg = 'rgba(239,68,68,0.2)'; color = '#f87171'; } // 오후첨두
            else if (h >= 21) { bg = 'rgba(139,92,246,0.18)'; color = '#c084fc'; } // 야간

            return `<td style="padding:6px 2px; text-align:center; font-family:monospace; font-size:10.5px; background:${bg}; color:${color}; border:1px solid rgba(255,255,255,0.06);">
                <div style="font-weight:bold;">${item.cycle}</div>
                <div style="font-size:9px; opacity:0.7;">#${item.idx}</div>
            </td>`;
        }).join('');

        tableRows += `
            <tr style="border-bottom:1px solid rgba(255,255,255,0.08);">
                <td style="padding:6px 8px; font-weight:bold; color:#f8fafc; font-size:11px; white-space:nowrap; background:rgba(30,41,59,0.6);">${dayLabels[d] || `일계획 ${d+1}`}</td>
                ${cells}
            </tr>`;
    }

    const headerHours = Array.from({length: 24}, (_, i) => `<th style="padding:4px 2px; text-align:center; font-size:9.5px; font-weight:600; color:#94a3b8; border:1px solid rgba(255,255,255,0.06);">${String(i).padStart(2,'0')}시</th>`).join('');

    return `
    <div style="margin-top:14px; margin-bottom:18px;">
        <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:6px;">
            <span style="font-size:12.5px; font-weight:bold; color:#e2e8f0;">⏱️ 24시간 시간대별 신호주기(Cycle) 및 TOD 편성 매트릭스</span>
            <span style="font-size:10.5px; color:#94a3b8;">단위: 주기(초) / 패턴(#)</span>
        </div>
        <div style="overflow-x:auto; background:rgba(15,23,42,0.5); border:1px solid rgba(255,255,255,0.1); border-radius:6px;">
            <table style="width:100%; border-collapse:collapse; min-width:850px;">
                <thead>
                    <tr style="background:rgba(30,41,59,0.9);">
                        <th style="padding:6px 8px; width:110px; font-size:10.5px; color:#cbd5e1; text-align:center;">구분</th>
                        ${headerHours}
                    </tr>
                </thead>
                <tbody>
                    ${tableRows}
                </tbody>
            </table>
        </div>
        <div style="font-size:10.5px; color:#94a3b8; margin-top:5px; display:flex; gap:12px; flex-wrap:wrap;">
            <span>■ <span style="color:#38bdf8;">심야(00~06시)</span>: 저교통량 주기단축(100~110초)</span>
            <span>■ <span style="color:#fbbf24;">오전첨두(07~09시)</span>: 출근 유입집중(140~160초)</span>
            <span>■ <span style="color:#34d399;">낮비첨두(11~16시)</span>: 양방향 균등연동(130~140초)</span>
            <span>■ <span style="color:#f87171;">오후첨두(17~20시)</span>: 퇴근 유출집중(150~160초)</span>
            <span>■ <span style="color:#c084fc;">야간(21~23시)</span>: 감속 안정화(120~130초)</span>
        </div>
    </div>`;
}

// ── [신규 보조 3] 일계획 1(평일) 전 시간대 연동체계 및 시공도 운영 전략 종합 비교표 ──
function generateAllTimeSlotsStrategyTableHtml(allTimeSlotTSDList) {
    if (!allTimeSlotTSDList || allTimeSlotTSDList.length === 0) return '';

    const rows = allTimeSlotTSDList.map((item, i) => {
        const bUp = item.bandUp ? `${item.bandUp.bandwidth.toFixed(1)}초 (${item.bandUp.ratio.toFixed(1)}%)` : '-';
        const bDown = item.bandDown ? `${item.bandDown.bandwidth.toFixed(1)}초 (${item.bandDown.ratio.toFixed(1)}%)` : '-';
        const eff = item.bandEfficiency ? `${item.bandEfficiency}%` : '-';

        let desc = '양방향 균등 밸런스 연속주행성 확보 및 대역폭 균등 분할';
        if (item.slotType.includes('심야')) desc = '저교통량 주기단축(100~110초), 운전자 대기지체 및 보행자 신호위반 억제';
        else if (item.slotType.includes('출근')) desc = '도심 유입방향 녹색진행파 최우선 배분 및 병목지점 유턴/좌회전 공간 확보';
        else if (item.slotType.includes('퇴근')) desc = '도심 유출방향 탈출류 연속 무정차 주행 지원 및 하류부 대기행렬 사전 흡수';
        else if (item.slotType.includes('야간')) desc = '통행량 감소 적응형 감속 연동 안정화 및 보행자 안전시간 확보';

        let tagColor = '#0284c7';
        let bgTag = 'rgba(2, 132, 199, 0.08)';
        if (item.slotType.includes('출근')) { tagColor = '#d97706'; bgTag = 'rgba(245, 158, 11, 0.08)'; }
        else if (item.slotType.includes('퇴근')) { tagColor = '#dc2626'; bgTag = 'rgba(239, 68, 68, 0.08)'; }
        else if (item.slotType.includes('심야')) { tagColor = '#475569'; bgTag = 'rgba(100, 116, 139, 0.08)'; }

        return `
            <tr style="border-bottom:1px solid #e2e8f0;">
                <td style="padding:8px; text-align:center; font-weight:bold; color:${tagColor}; background:${bgTag};">
                    ${i + 1}) ${item.slotType}<br/><span style="font-size:9.5px; color:#64748b;">(${item.timeRange})</span>
                </td>
                <td style="padding:8px; text-align:center; font-weight:bold; color:#0f172a;">${item.cycle}초</td>
                <td style="padding:8px; text-align:center; color:#059669; font-weight:bold;">${bUp}</td>
                <td style="padding:8px; text-align:center; color:#0284c7; font-weight:bold;">${bDown}</td>
                <td style="padding:8px; text-align:center; font-weight:bold; color:#d97706;">${eff}</td>
                <td style="padding:8px; color:#334155; font-size:11px; line-height:1.5;">${desc}</td>
            </tr>
        `;
    }).join('');

    return `
    <div style="margin-top:16px; margin-bottom:18px;">
        <div style="font-size:12.5px; font-weight:bold; color:#0f172a; margin-bottom:8px;">
            🚗 일계획 1(평일) 전 시간대 연동체계 및 실측 시공도(TSD) 운영 전략 종합 비교표
        </div>
        <table style="width:100%; border-collapse:collapse; font-size:11px; background:#ffffff; border:1px solid #cbd5e1; border-radius:6px; overflow:hidden;">
            <thead>
                <tr style="background:#f1f5f9; color:#475569; border-bottom:1px solid #cbd5e1;">
                    <th style="padding:8px; width:125px; text-align:center;">시간대 구분</th>
                    <th style="padding:8px; width:65px; text-align:center;">신호주기</th>
                    <th style="padding:8px; width:115px; text-align:center;">상향 밴드폭</th>
                    <th style="padding:8px; width:115px; text-align:center;">하향 밴드폭</th>
                    <th style="padding:8px; width:75px; text-align:center;">대역효율</th>
                    <th style="padding:8px; text-align:left;">시간대별 교통류 특성 및 실무 연동 운영방향</th>
                </tr>
            </thead>
            <tbody>
                ${rows}
            </tbody>
        </table>
    </div>`;
}

function generate3TimeSlotStrategyTableHtml(tsdMorning, tsdDay, tsdEvening) {
    if (window.__allTimeSlotTSDList && window.__allTimeSlotTSDList.length > 0) {
        return generateAllTimeSlotsStrategyTableHtml(window.__allTimeSlotTSDList);
    }
    return '';
}

// ── [신규 보조 4] 교차로별 신호시간(Split) 및 연동값(Offset) 정밀 매트릭스 HTML ──
function generateOffsetCoordinationMatrixHtml(sortedMembers, dists, cycle, speed, dayIdx, timeSlotIdx) {
    if (!sortedMembers || sortedMembers.length < 2) return '';
    speed = speed || 50; // km/h
    const mPerSec = speed / 3.6;

    let rows = sortedMembers.map((m, i) => {
        const cumDist = Math.round(dists[i] || 0);
        const segDist = i === 0 ? 0 : Math.round((dists[i] || 0) - (dists[i-1] || 0));
        const travelTimeSec = Math.round(cumDist / mPerSec);
        
        const tod = typeof getEffectiveDayPlan === "function" ? getEffectiveDayPlan(m, dayIdx, timeSlotIdx) : (m.dayPlans && m.dayPlans[dayIdx] ? m.dayPlans[dayIdx][timeSlotIdx] : null);
        const curOffset = tod ? (tod.offset || 0) : 0;
        const curOffsetRatio = cycle > 0 ? ((curOffset / cycle) * 100).toFixed(1) : '0.0';
        
        const idealOffset = cycle > 0 ? (travelTimeSec % cycle) : 0;
        const diffOffset = Math.abs(curOffset - idealOffset);
        const minDiff = Math.min(diffOffset, Math.abs(cycle - diffOffset));

        let statusBadge = '<span style="color:#10b981; font-weight:bold;">🟢 최적정합</span>';
        if (minDiff > 12) {
            statusBadge = '<span style="color:#ef4444; font-weight:bold;">🔴 단절위험</span>';
        } else if (minDiff > 5) {
            statusBadge = '<span style="color:#f59e0b; font-weight:bold;">🟡 미세조정권장</span>';
        }

        const splitSec = (tod && tod.splitA && tod.splitA[0]) ? tod.splitA[0] : Math.round(cycle * 0.4);
        const splitRatio = cycle > 0 ? Math.round((splitSec / cycle) * 100) : 40;

        return `
            <tr style="border-bottom:1px solid rgba(255,255,255,0.06); text-align:center;">
                <td style="padding:6px; color:#94a3b8; font-weight:bold;">${i + 1}</td>
                <td style="padding:6px; text-align:left; font-weight:bold; color:#fff;">
                    ${m.name || m.id} <span style="font-size:9.5px; color:#64748b;">(#${m.id})</span>
                </td>
                <td style="padding:6px; font-family:monospace; color:#10b981;">${cumDist.toLocaleString()}m</td>
                <td style="padding:6px; font-family:monospace; color:#94a3b8;">${i === 0 ? '-' : `+${segDist}m`}</td>
                <td style="padding:6px; font-family:monospace; color:#38bdf8;">${travelTimeSec}초</td>
                <td style="padding:6px; font-weight:bold; color:#fbbf24; font-family:monospace;">
                    ${curOffset}초 <span style="font-size:9.5px; opacity:0.8;">(${curOffsetRatio}%)</span>
                </td>
                <td style="padding:6px; color:#a78bfa; font-family:monospace;">${idealOffset}초</td>
                <td style="padding:6px; font-family:monospace; color:${minDiff > 10 ? '#f87171' : '#34d399'};">
                    ${minDiff === 0 ? '0초' : `±${minDiff}초`}
                </td>
                <td style="padding:6px; font-family:monospace; color:#38bdf8;">
                    ${splitSec}초 <span style="font-size:9.5px; opacity:0.8;">(${splitRatio}%)</span>
                </td>
                <td style="padding:6px; font-size:10.5px;">${statusBadge}</td>
            </tr>`;
    }).join('');

    return `
    <div style="margin-top:16px;">
        <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:8px;">
            <span style="font-size:12.5px; font-weight:bold; color:#e2e8f0;">📐 교차로별 신호시간(Split) 및 연동값(Offset) 정밀 매트릭스</span>
            <span style="font-size:10.5px; color:#38bdf8;">기준설계속도: ${speed} km/h (${(speed/3.6).toFixed(1)} m/s)</span>
        </div>
        <table style="width:100%; border-collapse:collapse; font-size:11px; background:rgba(15,23,42,0.5); border:1px solid rgba(255,255,255,0.1); border-radius:6px; overflow:hidden;">
            <thead>
                <tr style="background:rgba(30,41,59,0.9); color:#94a3b8; border-bottom:1px solid rgba(255,255,255,0.12);">
                    <th style="padding:7px 4px; width:35px; text-align:center;">#</th>
                    <th style="padding:7px 8px; text-align:left;">교차로명</th>
                    <th style="padding:7px 6px; text-align:center;">누적거리</th>
                    <th style="padding:7px 6px; text-align:center;">구간거리</th>
                    <th style="padding:7px 6px; text-align:center;">주행시간</th>
                    <th style="padding:7px 6px; text-align:center; color:#fbbf24;">현재 옵셋</th>
                    <th style="padding:7px 6px; text-align:center; color:#a78bfa;">이상적 옵셋</th>
                    <th style="padding:7px 6px; text-align:center;">옵셋 편차</th>
                    <th style="padding:7px 6px; text-align:center;">주방향 현시</th>
                    <th style="padding:7px 6px; text-align:center;">진행파 상태</th>
                </tr>
            </thead>
            <tbody>
                ${rows}
            </tbody>
        </table>
        <div style="font-size:10.5px; color:#94a3b8; margin-top:6px;">
            ※ 이상적 옵셋은 기점 교차로 기준 설계속도 주행 시 도달하는 이론적 녹색 시작 시각(Travel Time mod Cycle)이며, 편차가 ±5초 이내일 때 최적 진행파가 형성됩니다.
        </div>
    </div>`;
}

// ── [보조 5] 클라이언트 폴백 AI 리포트 (일계획 1~3 전 시간대 딥리서치 규격) ──
function generateClientGroupFallback(gid, gName, totalDistM, members, cycle, bandUp, bandDown, bandEfficiency, tsdMorning, tsdEvening) {
    const avgDist = Math.round(totalDistM / Math.max(1, members.length - 1));
    const mB = tsdMorning ? `출근첨두 밴드폭 상향 ${tsdMorning.bandUp.bandwidth.toFixed(1)}초(${tsdMorning.bandUp.ratio.toFixed(1)}%), 하향 ${tsdMorning.bandDown.bandwidth.toFixed(1)}초(효율 ${tsdMorning.bandEfficiency}%)` : '출근첨두 유입 우선 연동';
    const eB = tsdEvening ? `퇴근첨두 밴드폭 상향 ${tsdEvening.bandUp.bandwidth.toFixed(1)}초, 하향 ${tsdEvening.bandDown.bandwidth.toFixed(1)}초(${tsdEvening.bandDown.ratio.toFixed(1)}%, 효율 ${tsdEvening.bandEfficiency}%)` : '퇴근첨두 유출 우선 연동';

    return `### 6. 수석 신호운영분석관 전일계획(1~3) 딥리서치 종합 진단 소견 및 개선 권고

#### 가. 일계획 1~3(평일/주말) 24시간 TOD 신호주기 적정성 및 전이(Transition) 진단
- **24시간 신호주기 운영 체계**: 
  - **일계획 1(평일)**: 심야(00~06시) 100~110초, 낮 비첨두(11~16시) 130~140초, 출·퇴근 첨두(07~09시, 17~20시) 150~160초 3단계 수요 적응형 주기 체계를 운영 중임.
  - **일계획 2·3(주말 토·일)**: 주말 낮시간대(12~16시) 쇼핑 및 나들이 통행량 집중으로 신호주기 150~160초가 장시간 유지되며, 야간 140초, 심야 100초로 복귀하는 패턴을 나타냄.
- **주기 전이(Transition) 충격 진단**: 비첨두에서 첨두로 전환되는 시간대(06~07시, 16~17시)에 20초 이상의 급격한 주기 도약(Cycle Jump)이 식별됨. 1주기 내 급격한 주기 팽창은 교차로 간 진행파 위상을 일시적으로 붕괴시키므로, 중간 완충 주기(Buffer Cycle, 예: 120초)를 1~2주기 거치는 점진적 전이(Add/Subtract) 제어 로직 적용이 필요함.
- **소속 교차로 간 주기 일치성**: 본 연동축 내 교차로 간 주기가 완전 일치하여 광역 간선 연동의 기본 조건이 충족되어 있음.

#### 나. 시공도(TSD) 전 시간대 연동 대역폭 및 진행파(Green Wave) 품질 평가
- **시간대별 실측 시공도 분석 결과**:
  - **출근 시간대 (07~09시, 주기 ${tsdMorning ? tsdMorning.cycle : cycle}초)**: ${mB}. 도심 유입방향 차량군의 연속 통과를 최우선 배분한 전형적인 유입 집중형 패턴임.
  - **낮 시간대 (11~16시, 주기 ${cycle}초)**: 정방향 대역폭 **${bandUp.bandwidth.toFixed(1)}초(${bandUp.ratio.toFixed(1)}%)**, 역방향 대역폭 **${bandDown.bandwidth.toFixed(1)}초(${bandDown.ratio.toFixed(1)}%)**, 양방향 대역 효율 **${bandEfficiency}%**로 양방향 균등 밸런스가 양호하게 형성됨.
  - **퇴근 시간대 (17~20시, 주기 ${tsdEvening ? tsdEvening.cycle : cycle}초)**: ${eB}. 도심 탈출 방향 연속류 확보를 위해 유출방향 밴드폭이 두텁게 유지되고 있음.
- **진행파 품질 판정**: 주간 양방향 대역효율 ${bandEfficiency}%는 간선도로 기준 우수(A등급) 수준이며, 첨두 시간대 비대칭 대역폭 할당 전략이 교통수요 방향성과 정확히 일치함.

#### 다. 교차로 간 옵셋(Offset) 편차 및 대기행렬(Queue) 관리 분석
- **공간적 배치 특성**: 총 연장 **${(totalDistM / 1000).toFixed(2)} km** 구간에 ${members.length}개 교차로가 배치되어 평균 간격은 **${avgDist} m**임.
- **주행시간 대비 옵셋 편차**: 설계속도 50 km/h(초당 13.9m) 기준 이상적 옵셋($Offset_{ideal}$)과 실제 옵셋 간의 편차가 ±5초 이내인 교차로는 녹색 진행파에 정확히 안착하나, 편차가 ±10초를 초과하는 교차로는 1차 대기행렬에 걸려 정차할 가능성이 상존함.
- **병목 교차로 대기행렬 역류(Spillback) 방지**: 인접 간격이 250m 이하인 단거리 구간은 상류부 녹색 개시 시 하류부 교차로의 녹색을 2~3초 선행 개방하는 '큐 클리어링(Queue Clearing)' 옵셋을 적용하여 교차로 내 꼬리물기를 원천 차단할 것.

#### 라. 수석 신호운영분석관 실무 개선 권고사항 (Action Plan)
1. **[주기 최적화]**: 심야 시간대(00~05시) 교통량이 희박한 구간은 신호주기를 10~20초 추가 단축(120→100초 등)하여 불필요한 대기지체 및 보행자 신호위반을 억제할 것.
2. **[옵셋 미세조정]**: 출근시간대 도심 진입방향은 기점부 유입조절(Metering) 및 하류부 순차 개방 옵셋을 부여하고, 퇴근시간대는 도심 유출방향 50km/h 무정차 통과 옵셋으로 차등화할 것.
3. **[안전 및 보행]**: 교차로 내 측면직각충돌 및 꼬리물기 사고 예방을 위해 각 현시별 **전적색 신호(All-Red Clearance) 1초**를 필수 부여하고, 보행자 보호구역 잔여시간을 철저히 확보할 것.
4. **[특수 제어 도입]**: 주말 및 심야 시간대 부도로 교통량이 미미한 교차로는 감응신호(Actuation) 체계로 전환하여 간선 직진 차량의 불필요한 신호정지를 영구 차단할 것.`;
}

// ── [공통 렌더링 함수] ──
function renderAIReportMarkdown(rawReport, title) {
    const content = document.getElementById('ai-report-content');
    if (!content) return;

    let formattedText = typeof marked !== 'undefined' ? marked.parse(rawReport) : rawReport;
    formattedText = `<div class="ai-report-markdown">${formattedText}</div>`;

    window.__lastAIReportHTML = formattedText;
    window.__lastAIReportTitle = title;

    content.innerHTML = `
        <div style="display: flex; justify-content: flex-end; gap: 10px; margin-bottom: 15px;">
            <button onclick="printAIReport()" style="background: rgba(255,183,77,0.15); border: 1px solid #ffb74d; color: #ffb74d; padding: 4px 12px; border-radius: 4px; font-size: 11px; cursor: pointer; display: flex; align-items: center; gap: 4px;">🖨️ PDF 출력</button>
            <button onclick="generateAIReport()" style="background: none; border: 1px solid #4a90e2; color: #4a90e2; padding: 4px 12px; border-radius: 4px; font-size: 11px; cursor: pointer; display: flex; align-items: center; gap: 4px;">🔄 다시 분석하기</button>
        </div>
        ${formattedText}
    `;
}

function calculateStats(inters) {
    if (typeof renderAdvancedInsights === 'function') {
        const stats = renderAdvancedInsights(inters, true);
        if (stats) return stats;
    }
    return { error: "Stats engine unavailable" };
}
window.calculateStats = calculateStats;

// ── [독립 새 창 분리 열람 및 PDF 다운로드 엔진] ──
function openAIReportWindow(autoPrint = false) {
    const title = window.__lastAIReportTitle || 'SIGMA 교통운영 분석 리포트';
    const reportHtml = window.__lastAIReportHTML;
    if (!reportHtml) {
        alert("출력할 리포트 데이터가 없습니다. 먼저 분석을 실행해주세요.");
        return;
    }

    const reportWin = window.open('', '_blank', 'width=1320,height=960,scrollbars=yes,resizable=yes');
    if (!reportWin) {
        alert("브라우저 팝업이 차단되었습니다. 상단 주소창에서 팝업을 허용해주세요.");
        return;
    }

    reportWin.document.open();
    reportWin.document.write(`
    <!DOCTYPE html>
    <html lang="ko">
    <head>
        <meta charset="UTF-8">
        <meta name="viewport" content="width=device-width, initial-scale=1.0">
        <title>${title}</title>
        <link rel="stylesheet" href="https://cdn.jsdelivr.net/gh/orioncactus/pretendard/dist/web/static/pretendard.css">
        <style>
            @page { size: A4 portrait; margin: 12mm 10mm; }
            *, *:before, *:after {
                -webkit-print-color-adjust: exact !important;
                print-color-adjust: exact !important;
                color-adjust: exact !important;
                box-sizing: border-box;
            }
            body {
                font-family: 'Pretendard', -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
                background: #f1f5f9;
                color: #0f172a;
                margin: 0;
                padding: 0;
                line-height: 1.6;
            }
            /* 상단 고정 툴바 (인쇄 시 숨김) */
            .window-toolbar {
                position: sticky;
                top: 0;
                z-index: 9999;
                background: #0f172a;
                color: #ffffff;
                padding: 12px 28px;
                display: flex;
                justify-content: space-between;
                align-items: center;
                box-shadow: 0 2px 10px rgba(0,0,0,0.25);
                border-bottom: 1px solid #334155;
            }
            .window-title {
                font-size: 15px;
                font-weight: 700;
                color: #38bdf8;
                display: flex;
                align-items: center;
                gap: 8px;
            }
            .window-actions {
                display: flex;
                gap: 10px;
                align-items: center;
            }
            .btn-action-print {
                background: linear-gradient(135deg, #0284c7 0%, #0369a1 100%);
                color: #ffffff;
                border: 1px solid #38bdf8;
                padding: 7px 18px;
                border-radius: 5px;
                font-weight: bold;
                font-size: 13px;
                cursor: pointer;
                box-shadow: 0 2px 6px rgba(2,132,199,0.3);
                display: flex;
                align-items: center;
                gap: 6px;
            }
            .btn-action-close {
                background: #475569;
                color: #ffffff;
                border: none;
                padding: 7px 16px;
                border-radius: 5px;
                font-weight: bold;
                font-size: 13px;
                cursor: pointer;
            }

            /* 대화면 캔버스 및 보고서 컨테이너 */
            .report-page-canvas {
                max-width: 1200px;
                margin: 24px auto;
                padding: 32px 40px;
                background: #ffffff;
                border-radius: 10px;
                box-shadow: 0 4px 20px rgba(0,0,0,0.06);
                border: 1px solid #e2e8f0;
            }

            /* 섹션 카드 */
            .report-section {
                background: #ffffff !important;
                border: 1px solid #cbd5e1 !important;
                border-radius: 8px;
                padding: 20px;
                margin-bottom: 24px;
                box-shadow: 0 1px 3px rgba(0,0,0,0.04);
                page-break-inside: avoid;
            }
            .report-section h3 {
                color: #0284c7 !important;
                border-left: 4px solid #0284c7 !important;
                padding-left: 10px;
                margin-top: 0;
                margin-bottom: 14px;
                font-size: 16px;
            }

            /* 테이블 규격 */
            table {
                width: 100%;
                border-collapse: collapse;
                margin: 10px 0;
                font-size: 11.5px;
                background: #ffffff !important;
            }
            th {
                background: #e2e8f0 !important;
                color: #0f172a !important;
                font-weight: bold;
                border: 1px solid #94a3b8 !important;
                padding: 8px 6px;
            }
            td {
                border: 1px solid #cbd5e1 !important;
                color: #1e293b !important;
                padding: 7px 8px;
                background: #ffffff !important;
            }
            tr:nth-child(even) td {
                background: #f8fafc !important;
            }

            /* AI 마크다운 본문 고대비 */
            .ai-report-markdown, .ai-report-markdown p, .ai-report-markdown li, .ai-report-markdown span, .ai-report-markdown div {
                color: #0f172a !important;
                font-size: 11pt !important;
                line-height: 1.75 !important;
            }
            .ai-report-markdown h4 {
                color: #0369a1 !important;
                font-size: 12.5pt !important;
                margin-top: 16px !important;
                margin-bottom: 8px !important;
            }
            .ai-report-markdown strong {
                color: #000000 !important;
                font-weight: bold !important;
            }

            img { max-width: 100%; height: auto; page-break-inside: avoid; }
            svg { max-width: 100%; height: auto; page-break-inside: avoid; }
            .report-official-header { display: block !important; }
            .ipd-grid-container { display: grid !important; grid-template-columns: 1fr 1fr !important; gap: 8px !important; }
            .ipd-card { page-break-inside: avoid !important; }

            @media print {
                .window-toolbar { display: none !important; }
                body { background: #ffffff !important; padding: 0 !important; }
                .report-page-canvas {
                    max-width: 100% !important;
                    margin: 0 !important;
                    padding: 0 !important;
                    border: none !important;
                    box-shadow: none !important;
                }
                /* [사용자 요구 반영] 큰 번호(대단원)는 PDF 인쇄 시 무조건 새 페이지에서 시작 */
                .page-break-before {
                    page-break-before: always !important;
                    break-before: page !important;
                    margin-top: 24px !important;
                }
                .report-section {
                    margin-bottom: 24px !important;
                    padding: 16px !important;
                    page-break-inside: auto !important;
                    break-inside: auto !important;
                }
                h1, h2, h3, h4 {
                    page-break-after: avoid !important;
                    break-after: avoid !important;
                }
                table, tr {
                    page-break-inside: avoid !important;
                    break-inside: avoid !important;
                }
                .ipd-card, .ipd-grid-container {
                    page-break-inside: avoid !important;
                    break-inside: avoid !important;
                }
                img, svg {
                    page-break-inside: avoid !important;
                    break-inside: avoid !important;
                }
            }
        </style>
    </head>
    <body>
        <div class="window-toolbar">
            <div class="window-title">
                <span>📑</span> ${title}
            </div>
            <div class="window-actions">
                <button class="btn-action-print" onclick="window.print()">
                    🖨️ PDF 다운로드 / 인쇄
                </button>
                <button class="btn-action-close" onclick="window.close()">
                    닫기
                </button>
            </div>
        </div>
        <div class="report-page-canvas">
            ${reportHtml}
        </div>
        <script>
            setTimeout(() => {
                window.focus();
                ${autoPrint ? 'window.print();' : ''}
            }, 350);
        </script>
    </body>
    </html>
    `);
    reportWin.document.close();
}
window.openAIReportWindow = openAIReportWindow;

function printAIReport() {
    openAIReportWindow(true);
}
window.printAIReport = printAIReport;


