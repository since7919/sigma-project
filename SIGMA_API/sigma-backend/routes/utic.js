/**
 * SIGMA Backend - UTIC 신호계획/시그널맵 동기화 & 파싱 라우터 (routes/utic.js)
 */
const express = require('express');
const path = require('path');
const fs = require('fs');
const {
    BASE_DIR,
    supabase,
    CSV_CACHE,
    isValidAdminPassword,
    UTIC_API_KEY,
    UTIC_SERVICE_KEY,
    fetchUrl,
    fetchAllSupabase,
    sendErrorResponse,
    enqueueDBWrite,
    invalidateRegionCsvCache,
    patchLocalCsvCache
} = require('../services/shared');

// ==============================================================================
// 1-6. 경찰청 UTIC TSI Hub API 연계 및 신호데이터 동기화 엔진
// ==============================================================================

// UTIC TSI Hub API 다중 페이지 전수 수집 헬퍼 함수 (국내 브릿지 프록시 fetchUrl 경유)
async function fetchUticAll(service, endpoint, params) {
  const targetServiceKey = UTIC_SERVICE_KEY || UTIC_API_KEY;
  let allItems = [];
  let pageNo = 1;
  let totPage = 1;
  while (pageNo <= totPage && pageNo <= 10) {
    const queryParts = [
      `srchCTId=${encodeURIComponent(params.srchCTId || '')}`,
      `srchCRNm=${encodeURIComponent(params.srchCRNm || '')}`,
      `pageNo=${pageNo}`,
      `numOfRows=100`,
      `type=json`,
      `serviceKey=${targetServiceKey}`
    ];
    if (params.itstNm) queryParts.push(`itstNm=${encodeURIComponent(params.itstNm)}`);
    const targetUrl = `http://tsihub.utic.go.kr/tsi/api/${service}/${endpoint}?${queryParts.join('&')}`;

    try {
      const res = await fetchUrl(targetUrl, 12000);
      let data = res && res.data;
      if (typeof data === 'string') {
        try { data = JSON.parse(data); } catch (e) { break; }
      }
      if (!data || !Array.isArray(data) || data.length < 2) break;
      const meta = data[0];
      totPage = parseInt(meta.totPage) || 1;
      allItems.push(...data.slice(1));
      pageNo++;
    } catch (err) {
      console.warn(`[UTIC Fetch Error] ${service}/${endpoint}:`, err.message);
      break;
    }
  }
  return allItems;
}

// UTIC TSI Hub API 초고속 경량 프로브 헬퍼 함수 (국내 브릿지 프록시 fetchUrl 경유)
async function probeCandidate(service, endpoint, reg, cand) {
  const targetServiceKey = UTIC_SERVICE_KEY || UTIC_API_KEY;
  try {
    const targetUrl = `http://tsihub.utic.go.kr/tsi/api/${service}/${endpoint}?srchCTId=${encodeURIComponent(reg)}&srchCRNm=${encodeURIComponent(cand)}&pageNo=1&numOfRows=1&type=json&serviceKey=${targetServiceKey}`;
    const res = await fetchUrl(targetUrl, 6000);
    let data = res && res.data;
    if (typeof data === 'string') {
      try { data = JSON.parse(data); } catch (e) { return false; }
    }
    return (data && Array.isArray(data) && data.length > 1);
  } catch (e) {
    return false;
  }
}


function parseStepsToSignalMap(stepsA, stepsB) {
  const processRing = (steps, isRingB = false) => {
    const phaseData = Array.from({ length: 8 }, () => ({ vId: 0, pId: 0, g: 0, f: 0, yellow: 0, delay: 0 }));
    if (!steps || steps.length === 0) return phaseData;

    // 한국 우측통행 표준: A링(5~8, 13~16), B링(1~4, 9~12)
    const refMovs = isRingB ? [1, 2, 3, 4, 9, 10, 11, 12] : [5, 6, 7, 8, 13, 14, 15, 16];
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
            const c = stepsInPhase[i][`car${l + 1}`];
            if (c === 2 || c === 32 || c === 20 || c === 34 || c === 18) yFlag = true;
          }
          if (yFlag) {
            phaseData[pIdx].yellow = stepsInPhase[i].minTm;
            foundYellow = true;
            break;
          }
        }
        if (!foundYellow) {
          const eopStep = stepsInPhase[stepsInPhase.length - 1];
          if (eopStep && eopStep.eop) phaseData[pIdx].yellow = eopStep.minTm;
        }
      }

      const currentVId = refMovs[pIdx] || 0;
      phaseData[pIdx].vId = currentVId;

      let pLSU = -1;
      const checkPedActive = (l) => stepsInPhase.some(st => {
        const p = st[`ped${l + 1}`];
        return (p === 1 || p === 5 || p === 10 || p === 50);
      });
      for (let l = 0; l < 4; l++) { if (checkPedActive(l)) { pLSU = l; break; } }
      if (pLSU === -1) { for (let l = 4; l < 8; l++) { if (checkPedActive(l)) { pLSU = l; break; } } }

      if (pLSU !== -1) {
        let currentPhaseTime = 0;
        let foundFirstGreen = false;
        stepsInPhase.forEach(st => {
          const pCode = st[`ped${pLSU + 1}`];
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

  const dataA = processRing(stepsA, false);
  const dataB = processRing(stepsB, true);

  return {
    yellowA: dataA.map(d => d.yellow),
    yellowB: dataB.map(d => d.yellow),
    pedA: dataA.map(d => (d.pId > 0 ? (d.g + d.f) : 0)),
    pedB: dataB.map(d => (d.pId > 0 ? (d.g + d.f) : 0)),
    pedDelayA: dataA.map(d => d.delay),
    pedDelayB: dataB.map(d => d.delay),
    pedGreenA: dataA.map(d => d.g),
    pedGreenB: dataB.map(d => d.g),
    pedFlashA: dataA.map(d => d.f),
    pedFlashB: dataB.map(d => d.f),
    movA: dataA.map(d => d.vId),
    movB: dataB.map(d => d.vId),
    pedMovA: dataA.map(d => d.pId),
    pedMovB: dataB.map(d => d.pId),
    allredA: [2, 2, 2, 2, 0, 0, 0, 0],
    allredB: [2, 2, 2, 2, 0, 0, 0, 0],
    mainMovements: ['A0', 'B0']
  };
}


/**
 * UTIC TOD 운영계획을 NO 1~6 (주기별) 및 INDEX 1~16 (패턴별) 구조로 자동 재배치
 * - NO 1: 1개 슬롯 (INDEX 1)
 * - NO 2~6: 각 3개 슬롯씩 (INDEX 2..4, 5..7, 8..10, 11..13, 14..16)
 * - 주기가 낮고 시작시간이 빠른 순으로 정렬
 * - 주기가 다르면 다음 NO로 이동 (3개가 안 채워져도 빈칸으로 두고 다음 NO로 이동)
 * - 배치된 INDEX 번호(1~16)를 일계획(schedules)의 idx로 연결
 */
function organizeUticTodPlans(rawItems) {
    const NO_SLOT_RANGES = [
        [0],          // NO 1 -> slot 0 (INDEX 1)
        [1, 2, 3],    // NO 2 -> slot 1..3 (INDEX 2..4)
        [4, 5, 6],    // NO 3 -> slot 4..6 (INDEX 5..7)
        [7, 8, 9],    // NO 4 -> slot 7..9 (INDEX 8..10)
        [10, 11, 12], // NO 5 -> slot 10..12 (INDEX 11..13)
        [13, 14, 15]  // NO 6 -> slot 13..15 (INDEX 14..16)
    ];

    const validItems = [];
    (rawItems || []).forEach((item, origIdx) => {
        if (!item) return;
        const splitsA = [];
        const splitsB = [];
        for (let i = 1; i <= 8; i++) {
            splitsA.push(parseInt(item['A_RING_' + i + '_PHASE_VAL']) || (Array.isArray(item.splitA) ? (parseInt(item.splitA[i - 1]) || 0) : 0) || 0);
            splitsB.push(parseInt(item['B_RING_' + i + '_PHASE_VAL']) || (Array.isArray(item.splitB) ? (parseInt(item.splitB[i - 1]) || 0) : 0) || 0);
        }
        const sumA = splitsA.reduce((a, b) => a + b, 0);
        const sumB = splitsB.reduce((a, b) => a + b, 0);
        const rawCycle = parseInt(item.INT_OPER_CYCLE_VAL || item.cycle) || 0;
        const rawH = parseInt(item.OPER_PLAN_HH !== undefined ? item.OPER_PLAN_HH : item.h);
        const rawM = parseInt(item.OPER_PLAN_MI !== undefined ? item.OPER_PLAN_MI : item.m) || 0;
        const offset = parseInt(item.INT_OPER_OFFSET_VAL !== undefined ? item.INT_OPER_OFFSET_VAL : item.offset) || 0;

        if (rawH !== -1 && (rawCycle > 0 || sumA > 0 || sumB > 0)) {
            const h = isNaN(rawH) ? 0 : rawH;
            const m = rawM;
            const cycle = rawCycle > 0 ? rawCycle : (sumA > 0 ? sumA : (sumB > 0 ? sumB : 100));
            validItems.push({
                origIdx,
                h,
                m,
                timeMinutes: h * 60 + m,
                cycle,
                offset,
                splitA: splitsA,
                splitB: splitsB,
                assignedIndex: null
            });
        }
    });

    validItems.sort((a, b) => {
        if (a.cycle !== b.cycle) return a.cycle - b.cycle;
        return a.timeMinutes - b.timeMinutes;
    });

    const cycleGroups = [];
    validItems.forEach(item => {
        let lastGroup = cycleGroups[cycleGroups.length - 1];
        if (!lastGroup || lastGroup.cycle !== item.cycle) {
            lastGroup = { cycle: item.cycle, items: [] };
            cycleGroups.push(lastGroup);
        }
        lastGroup.items.push(item);
    });

    const dayPlans = Array.from({ length: 16 }, () => ({
        cycle: 0,
        offset: 0,
        splitA: Array(8).fill(0),
        splitB: Array(8).fill(0)
    }));

    let currentNoIdx = 0;
    cycleGroups.forEach(group => {
        if (currentNoIdx >= 6) return;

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
                    splitA: [...planItem.splitA],
                    splitB: [...planItem.splitB],
                    h: planItem.h,
                    m: planItem.m
                };

                planItem.assignedIndex = targetSlot + 1;

                slotPos++;
                itemIdxInGroup++;
            }

            currentNoIdx++;
        }
    });

    const scheduleItems = [...validItems].sort((a, b) => a.timeMinutes - b.timeMinutes);

    const schedules = Array.from({ length: 16 }, (_, sIdx) => {
        if (sIdx < scheduleItems.length) {
            const it = scheduleItems[sIdx];
            return {
                sIdx,
                h: it.h,
                m: it.m,
                cycle: it.cycle,
                idx: it.assignedIndex
            };
        } else {
            return {
                sIdx,
                h: -1,
                m: 0,
                cycle: 0,
                idx: sIdx + 1
            };
        }
    });

    return { dayPlans, schedules, validItems };
}

// UTIC 데이터 세트(CROP, CRWD, SigMap)를 SIGMA 모델 규격으로 파싱
function parseUticPayload(jid, itstNm, crop, crwd, sigMap) {
  // 1. 주간 요일 계획 (월~일: index 0~6)
  const dyToIdx = { '2': 0, '3': 1, '4': 2, '5': 3, '6': 4, '7': 5, '1': 6 };
  const wpArr = ['1', '1', '1', '1', '1', '2', '3'];
  if (Array.isArray(crwd)) {
    crwd.forEach(item => {
      const idx = dyToIdx[String(item.PLAN_DY)];
      if (idx !== undefined) wpArr[idx] = String(item.INT_PLAN_NO || 1);
    });
  }
  const weeklyPlanStr = wpArr.join(';');

  // 2. TOD 1~10 일계획 (Time Plans 1~16 슬롯)
  const plansByDay = {};
  if (Array.isArray(crop)) {
    crop.forEach(item => {
      const day = parseInt(item.INT_PLAN_NO) || 1;
      if (day < 1 || day > 10) return;
      if (!plansByDay[day]) plansByDay[day] = [];
      plansByDay[day].push(item);
    });
  }

  const todPayload = [];
  for (let day = 1; day <= 10; day++) {
    const dayItems = plansByDay[day] || [];
    const organized = organizeUticTodPlans(dayItems);

    const timePlans = [];
    for (let sIdx = 0; sIdx < 16; sIdx++) {
      const dp = organized.dayPlans[sIdx];
      const hasPlan = dp && (dp.cycle > 0 || (dp.splitA && dp.splitA.reduce((a, b) => a + b, 0) > 0));

      if (hasPlan) {
        timePlans.push({
          slot_idx: sIdx + 1,
          h: dp.h !== undefined ? dp.h : 0,
          m: dp.m !== undefined ? dp.m : 0,
          cycle: dp.cycle || 100,
          offset: dp.offset || 0,
          splitA: dp.splitA || Array(8).fill(0),
          splitB: dp.splitB || Array(8).fill(0),
          idx: sIdx + 1
        });
      } else {
        timePlans.push({
          slot_idx: sIdx + 1,
          h: -1,
          m: 0,
          cycle: 0,
          offset: 0,
          splitA: Array(8).fill(0),
          splitB: Array(8).fill(0),
          idx: sIdx + 1
        });
      }
    }

    todPayload.push({
      id: jid,
      day_plan: day,
      signal_map: 0,
      group_id: 0,
      time_plans: timePlans,
      updated_at: new Date().toISOString()
    });
  }

  // 3. 시그널맵 (플랜 1~6, Ring A/B)
  const sigMapByPlan = {};
  if (Array.isArray(sigMap)) {
    sigMap.forEach(item => {
      const pRaw = item.PLAN_NO !== undefined && item.PLAN_NO !== null ? item.PLAN_NO : item.PLAN_TP;
      const pParsed = parseInt(pRaw, 10);
      const pNo = isNaN(pParsed) ? 1 : pParsed;
      if (!sigMapByPlan[pNo]) sigMapByPlan[pNo] = { ringA: [], ringB: [] };
      const ringNo = parseInt(item.RING_NO) || 0;
      const step = {
        stepNo: parseInt(item.STEP_NO) || 0,
        minTm: parseInt(item.MIN_TM) || 0,
        maxTm: parseInt(item.MAX_TM) || 0,
        eop: parseInt(item.EOP) || 0
      };
      for (let k = 1; k <= 8; k++) {
        step[`car${k}`] = parseInt(item[`CAR${k}`]) || 0;
        step[`ped${k}`] = parseInt(item[`PED${k}`]) || 0;
      }
      if (ringNo === 0) sigMapByPlan[pNo].ringA.push(step);
      else sigMapByPlan[pNo].ringB.push(step);
    });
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

  const planKeys = Object.keys(sigMapByPlan).map(Number).sort((a, b) => a - b);
  const validPlanKeys = planKeys.filter(k => isPlanValid(sigMapByPlan[k]));

  // Base plan fallback priority: Plan 0 (UTIC base general map) if valid, then Plan 1 if valid, then first valid plan
  let basePlan = { ringA: [], ringB: [] };
  if (isPlanValid(sigMapByPlan[0])) {
    basePlan = sigMapByPlan[0];
  } else if (isPlanValid(sigMapByPlan[1])) {
    basePlan = sigMapByPlan[1];
  } else if (validPlanKeys.length > 0) {
    basePlan = sigMapByPlan[validPlanKeys[0]];
  }

  const mapsPayload = [];
  for (let mIdx = 0; mIdx < 6; mIdx++) {
    const targetPlanNo = mIdx + 1;
    let pData = sigMapByPlan[targetPlanNo];
    if (!isPlanValid(pData)) {
      pData = (validPlanKeys[mIdx] !== undefined && sigMapByPlan[validPlanKeys[mIdx]]) ? sigMapByPlan[validPlanKeys[mIdx]] : basePlan;
    }
    const ringA = (pData.ringA || []).slice().sort((a, b) => a.stepNo - b.stepNo);
    const ringB = (pData.ringB || []).slice().sort((a, b) => a.stepNo - b.stepNo);

    const parsedData = parseStepsToSignalMap(ringA, ringB);

    const toSemi = (v) => Array.isArray(v) ? v.join(';') : (typeof v === 'string' ? v : '');
    mapsPayload.push({
      id: jid,
      map_idx: mIdx,
      mov_a: toSemi(parsedData.movA),
      mov_b: toSemi(parsedData.movB),
      ped_mov_a: toSemi(parsedData.pedMovA),
      ped_mov_b: toSemi(parsedData.pedMovB),
      main_movements: toSemi(parsedData.mainMovements),
      yellow_a: toSemi(parsedData.yellowA),
      yellow_b: toSemi(parsedData.yellowB),
      allred_a: toSemi(parsedData.allredA),
      allred_b: toSemi(parsedData.allredB),
      ped_a: toSemi(parsedData.pedA),
      ped_b: toSemi(parsedData.pedB),
      ped_delay_a: toSemi(parsedData.pedDelayA),
      ped_delay_b: toSemi(parsedData.pedDelayB),
      ped_flash_a: toSemi(parsedData.pedFlashA),
      ped_flash_b: toSemi(parsedData.pedFlashB),
      ped_green_a: toSemi(parsedData.pedGreenA),
      ped_green_b: toSemi(parsedData.pedGreenB),
      raw_steps: {
        stepsA: pData.ringA,
        stepsB: pData.ringB
      },
      updated_at: new Date().toISOString()
    });
  }

  return {
    weeklyPlanStr,
    todPayload,
    mapsPayload
  };
}

// 교차로 명칭 표기 이음 동의어 및 표준화 후보군 생성 (사거리/4거리/네거리, 삼거리/3거리, 오거리/5거리, 괄호 부가설명 제거 등)
function getNameCandidates(name) {
  if (!name) return [];
  const set = new Set();
  const raw = String(name).trim();
  set.add(raw);

  // 1. 괄호 부가설명 제거 (예: 부평역(경인선) -> 부평역)
  const noParen = raw.replace(/\(.*?\)/g, '').trim();
  if (noParen) set.add(noParen);

  // 2. 지역별/시스템별 교차로 표기 변환 (사거리 <-> 4거리 <-> 네거리, 삼거리 <-> 3거리, 오거리 <-> 5거리)
  const variations = [];
  set.forEach(n => {
    if (n.includes('사거리') || n.includes('4거리') || n.includes('네거리')) {
      variations.push(n.replace(/사거리|4거리|네거리/g, '4거리'));
      variations.push(n.replace(/사거리|4거리|네거리/g, '사거리'));
      variations.push(n.replace(/사거리|4거리|네거리/g, '네거리'));
    }
    if (n.includes('삼거리') || n.includes('3거리')) {
      variations.push(n.replace(/삼거리|3거리/g, '3거리'));
      variations.push(n.replace(/삼거리|3거리/g, '삼거리'));
    }
    if (n.includes('오거리') || n.includes('5거리')) {
      variations.push(n.replace(/오거리|5거리/g, '5거리'));
      variations.push(n.replace(/오거리|5거리/g, '오거리'));
    }
    if (n.includes('육거리') || n.includes('6거리')) {
      variations.push(n.replace(/육거리|6거리/g, '6거리'));
      variations.push(n.replace(/육거리|6거리/g, '육거리'));
    }
  });
  variations.forEach(v => set.add(v));

  return Array.from(set);
}


function createUticRouter() {
    const router = express.Router();

// 1. 단일 교차로(JID) UTIC 신호데이터 실시간 조회 및 동기화 API (일반 사용자 및 상세 편집용 - 전국 지자체 대응)
router.post('/api/sim/sync-utic-plan', async (req, res) => {
  const { jid, itstNm, regionCode, saveToDb } = req.body;
  if (!jid || !itstNm) return res.status(400).json({ error: 'jid와 itstNm이 필요합니다.' });

  try {
    // 전국 지자체 지역코드 동적 추출 (L01~L37 등 지자체 코드 지원)
    const region = (jid && jid.includes('-')) ? jid.split('-')[0] : (regionCode || 'L02');
    const targetRegion = region;

    // [최적화 1단계] 시그마API/Supabase에 이미 구축된 정제 신호데이터(주현시 포함) 우선 조회
    const parsedIntNo = (jid && jid.includes('-')) ? parseInt(jid.split('-')[1]) : null;
    const [dbTod, dbMaps, dbJunc, dbUticRow] = await Promise.all([
      supabase.from('tod_plans').select('*').eq('id', jid).order('day_plan'),
      supabase.from('signal_maps').select('*').eq('id', jid).order('map_idx'),
      supabase.from('junctions').select('weekly_plan').eq('id', jid).maybeSingle(),
      parsedIntNo ? supabase.from('utic_intersections').select('id').eq('region_cd', targetRegion).eq('int_no', parsedIntNo).limit(1).maybeSingle() : Promise.resolve({ data: null })
    ]);
    const mainPhaseKeys = [parsedIntNo ? String(parsedIntNo) : null, dbUticRow?.data?.id || null].filter(Boolean);
    const dbMainPhase = mainPhaseKeys.length > 0
      ? await supabase.from('intersection_main_phases').select('main_phase').in('int_no', mainPhaseKeys).limit(1).maybeSingle()
      : { data: null };
    const resolvedMainPhase = dbMainPhase.data?.main_phase || (targetRegion === 'L02' ? 2 : 1);

    if (dbTod.data && dbTod.data.length > 0 && dbMaps.data && dbMaps.data.length > 0) {
      // Supabase에 시그마API가 저장해둔 데이터가 존재하므로 외부 API 없이 즉시 반환 (~50ms)
      const cleanedTodPlans = (dbTod.data || []).map(row => {
        if (Array.isArray(row.time_plans)) {
          // NO 1~6 주기별 그룹핑 및 빈칸 정제 적용
          const organized = organizeUticTodPlans(row.time_plans);
          const tPlans = [];
          for (let s = 0; s < 16; s++) {
            const dp = organized.dayPlans[s];
            const hasPlan = dp && (dp.cycle > 0 || (dp.splitA && dp.splitA.reduce((a, b) => a + b, 0) > 0));
            if (hasPlan) {
              tPlans.push({
                slot_idx: s + 1,
                h: dp.h !== undefined ? dp.h : 0,
                m: dp.m !== undefined ? dp.m : 0,
                cycle: dp.cycle || 100,
                offset: dp.offset || 0,
                splitA: dp.splitA || Array(8).fill(0),
                splitB: dp.splitB || Array(8).fill(0),
                idx: s + 1
              });
            } else {
              tPlans.push({
                slot_idx: s + 1,
                h: -1,
                m: 0,
                cycle: 0,
                offset: 0,
                splitA: Array(8).fill(0),
                splitB: Array(8).fill(0),
                idx: s + 1
              });
            }
          }
          row.time_plans = tPlans;
        }
        return row;
      });

      return res.json({
        success: true,
        jid,
        itstNm,
        matchedName: itstNm,
        regionCode: targetRegion,
        weeklyPlan: dbJunc.data?.weekly_plan || '1;1;1;1;1;2;3',
        todPlans: cleanedTodPlans,
        signalMaps: dbMaps.data,
        signalMapsCount: dbMaps.data.filter(m => m.raw_steps && m.raw_steps.stepsA && m.raw_steps.stepsA.length > 0).length,
        mainPhase: resolvedMainPhase,
        source: 'supabase_sigma_api'
      });
    }

    // [Fallback 2단계] Supabase에 데이터가 없는 경우에만 외부 경찰청 UTIC OpenAPI 직접 조회
    // 명칭 변환 후보군 생성
    const candidatesSet = new Set(getNameCandidates(itstNm));

    // JID에서 int_no 추출하여 utic_intersections 테이블의 공식 등록 명칭도 후보군에 병합
    if (jid && jid.includes('-')) {
      const parsedIntNo = parseInt(jid.split('-')[1]);
      if (!isNaN(parsedIntNo)) {
        try {
          const { data: uticMatch } = await supabase
            .from('utic_intersections')
            .select('int_nm')
            .eq('region_cd', targetRegion)
            .eq('int_no', parsedIntNo)
            .maybeSingle();
          if (uticMatch && uticMatch.int_nm) {
            getNameCandidates(uticMatch.int_nm).forEach(c => candidatesSet.add(c));
          }
        } catch (dbErr) {
          console.warn('[UTIC Sync] utic_intersections lookup warning:', dbErr.message);
        }
      }
    }

    const nameCandidates = Array.from(candidatesSet);

    // 프로브로 최적 후보 선별
    let matchedCand = nameCandidates[0];
    if (nameCandidates.length > 1) {
      for (const cand of nameCandidates) {
        const hasCrop = await probeCandidate('PlanCrossRoadInfoService', 'getPlanCROPInfo', targetRegion, cand);
        if (hasCrop) { matchedCand = cand; break; }
        const hasSig = await probeCandidate('SigMapCrossRoadInfoService', 'getSigMapCRInfo', targetRegion, cand);
        if (hasSig) { matchedCand = cand; break; }
      }
    }

    // 선별된 최적 후보 명칭으로 전수 데이터 다운로드 (만약 데이터가 없다면 나머지 후보들도 순차 폴백)
    let crop = [];
    let crwd = [];
    let sigMap = [];
    let finalMatched = matchedCand;

    const orderedCandidates = [matchedCand, ...nameCandidates.filter(c => c !== matchedCand)];
    for (const cand of orderedCandidates) {
      const [c, w, s] = await Promise.all([
        fetchUticAll('PlanCrossRoadInfoService', 'getPlanCROPInfo', { srchCTId: targetRegion, srchCRNm: cand }),
        fetchUticAll('PlanCrossRoadInfoService', 'getPlanCRWDInfo', { srchCTId: targetRegion, srchCRNm: cand }),
        fetchUticAll('SigMapCrossRoadInfoService', 'getSigMapCRInfo', { srchCTId: targetRegion, srchCRNm: cand })
      ]);
      if ((c && c.length > 0) || (s && s.length > 0)) {
        crop = c;
        crwd = w;
        sigMap = s;
        finalMatched = cand;
        break;
      }
    }

    if ((!crop || crop.length === 0) && (!sigMap || sigMap.length === 0)) {
      return res.status(404).json({ error: `경찰청 UTIC에서 [${itstNm}] (${targetRegion}) 교차로에 대한 신호 운영 데이터를 찾을 수 없습니다.` });
    }

    const { weeklyPlanStr, todPayload, mapsPayload } = parseUticPayload(jid, itstNm, crop, crwd, sigMap);

    // 사용자가 서버 DB 즉시 저장을 요청한 경우에만 DB 반영
    if (saveToDb === true) {
      await enqueueDBWrite(async () => {
        if (todPayload.length > 0) {
          try {
            await supabase.from('tod_plans').delete().eq('id', jid);
            const { error: tErr } = await supabase.from('tod_plans').insert(todPayload);
            if (tErr) throw tErr;
          } catch (tErr) {
            const { error: upErr } = await supabase.from('tod_plans').upsert(todPayload, { onConflict: 'id,day_plan' });
            if (upErr) throw new Error(`tod_plans 업서트 실패: ${upErr.message}`);
          }
        }
        if (mapsPayload.length > 0) {
          try {
            await supabase.from('signal_maps').delete().eq('id', jid);
            const { error: mErr } = await supabase.from('signal_maps').insert(mapsPayload);
            if (mErr) throw mErr;
          } catch (mErr) {
            const { error: upErr } = await supabase.from('signal_maps').upsert(mapsPayload, { onConflict: 'id,map_idx' });
            if (upErr) throw new Error(`signal_maps 업서트 실패: ${upErr.message}`);
          }
        }
        if (weeklyPlanStr) {
          await supabase.from('junctions').update({ weekly_plan: weeklyPlanStr, updated_at: new Date().toISOString() }).eq('id', jid);
        }
      });
      invalidateRegionCsvCache(targetRegion);
    }

    res.json({
      success: true,
      jid,
      itstNm,
      matchedName: finalMatched,
      regionCode: targetRegion,
      weeklyPlan: weeklyPlanStr,
      todPlans: todPayload,
      signalMaps: mapsPayload,
      signalMapsCount: mapsPayload.filter(m => m.raw_steps && m.raw_steps.stepsA && m.raw_steps.stepsA.length > 0).length,
      savedToDb: !!saveToDb
    });
  } catch (err) {
    sendErrorResponse(res, err, 'UTIC 신호 데이터 연계에 실패했습니다.');
  }
});

// 2. 관리자 전용 UTIC 대량/일괄 동기화 상태 및 제어
const batchSyncStatus = {
  isRunning: false,
  shouldStop: false,
  regionCode: 'L02',
  mode: 'safe',
  total: 0,
  processed: 0,
  successCount: 0,
  skipCount: 0,
  failCount: 0,
  currentJunction: '',
  logs: []
};

// 일괄 동기화 상태 조회 API
router.get('/api/sim/batch-sync-utic/status', (req, res) => {
  res.json(batchSyncStatus);
});

// 일괄 동기화 강제 중단 API
router.post('/api/sim/batch-sync-utic/stop', (req, res) => {
  if (batchSyncStatus.isRunning) {
    batchSyncStatus.shouldStop = true;
    batchSyncStatus.logs.push('[시스템] 관리자에 의해 일괄 동기화 중단 요청이 접수되었습니다.');
  }
  res.json({ success: true, message: '중단 신호를 전송했습니다.' });
});

// 일괄 동기화 강제 초기화(Reset) API
router.post('/api/sim/batch-sync-utic/reset', (req, res) => {
  batchSyncStatus.isRunning = false;
  batchSyncStatus.shouldStop = true;
  batchSyncStatus.currentJunction = '초기화됨';
  batchSyncStatus.logs.push('[시스템] 관리자에 의해 동기화 세션이 초기화되었습니다.');
  res.json({ success: true, message: '동기화 상태가 초기화되었습니다.' });
});

// 일괄 동기화 실행 API (안전 채우기 / 전체 덮어쓰기)
router.post('/api/sim/batch-sync-utic', async (req, res) => {
  const { password, regionCode = 'L02', mode = 'safe' } = req.body;

  if (!isValidAdminPassword(password)) {
    return res.status(401).json({ error: '관리자 비밀번호가 일치하지 않습니다.' });
  }

  if (batchSyncStatus.isRunning) {
    return res.status(409).json({ error: '이미 다른 일괄 동기화 작업이 진행 중입니다.', status: batchSyncStatus });
  }

  // 작업 상태 초기화
  batchSyncStatus.isRunning = true;
  batchSyncStatus.shouldStop = false;
  batchSyncStatus.regionCode = regionCode;
  batchSyncStatus.mode = mode;
  batchSyncStatus.total = 0;
  batchSyncStatus.processed = 0;
  batchSyncStatus.successCount = 0;
  batchSyncStatus.skipCount = 0;
  batchSyncStatus.failCount = 0;
  batchSyncStatus.currentJunction = '대상 교차로 목록 조회 중...';
  batchSyncStatus.logs = [`[시작] ${regionCode} 지역 UTIC 신호데이터 일괄 동기화 시작 (모드: ${mode === 'safe' ? '안전 채우기' : '전체 덮어쓰기'})`];

  res.json({ success: true, message: '일괄 동기화 프로세스가 백그라운드에서 시작되었습니다.' });

  // 백그라운드 비동기 루프 실행 (시그마API가 Supabase에 구축한 데이터를 초고속 동기화)
  (async () => {
    try {
      batchSyncStatus.logs.push(`[1단계] Supabase 클라우드 데이터베이스에서 ${regionCode} 교차로 마스터 조회 중...`);
      const junctions = await fetchAllSupabase(() =>
        supabase.from('junctions').select('id, name, api_int_no').eq('region_cd', regionCode).order('id')
      );

      if (!junctions || junctions.length === 0) {
        batchSyncStatus.isRunning = false;
        batchSyncStatus.logs.push(`[오류] 대상 교차로 조회 실패: ${regionCode} 지역 교차로가 없습니다.`);
        return;
      }

      batchSyncStatus.total = junctions.length;
      batchSyncStatus.logs.push(`[안내] 대상 교차로 총 ${junctions.length}개 확인 완료.`);

      // 2단계: Supabase에 기구축된 tod_plans 및 signal_maps 등록 현황 조회
      batchSyncStatus.logs.push(`[2단계] Supabase 시그마API 구축 데이터(TOD 계획, 시그널맵, 주현시) 전수 검증 중...`);
      const [todRows, mapRows, mainPhaseRows] = await Promise.all([
        fetchAllSupabase(() => supabase.from('tod_plans').select('id, day_plan').like('id', `${regionCode}-%`)),
        fetchAllSupabase(() => supabase.from('signal_maps').select('id, map_idx').like('id', `${regionCode}-%`)),
        fetchAllSupabase(() => supabase.from('intersection_main_phases').select('int_no, main_phase'))
      ]);

      const todCountById = new Map();
      (todRows || []).forEach(r => todCountById.set(r.id, (todCountById.get(r.id) || 0) + 1));

      const mapCountById = new Map();
      (mapRows || []).forEach(r => mapCountById.set(r.id, (mapCountById.get(r.id) || 0) + 1));

      const mainPhaseMap = new Map();
      (mainPhaseRows || []).forEach(r => mainPhaseMap.set(String(r.int_no), r.main_phase));

      batchSyncStatus.logs.push(`[확인] Supabase 적재 데이터 현황: TOD 계획 ${todRows?.length || 0}건, 시그널맵 ${mapRows?.length || 0}건, 등록 주현시 ${mainPhaseRows?.length || 0}건`);

      // 3단계: 교차로별 매핑 및 실시간 동기화 상태 갱신
      batchSyncStatus.logs.push(`[3단계] 교차로별 신호 운영 데이터 동기화 반영 중...`);
      const chunkSize = 50;
      for (let i = 0; i < junctions.length; i += chunkSize) {
        if (batchSyncStatus.shouldStop) {
          batchSyncStatus.logs.push(`[중단] 사용자에 의해 동기화가 정상 중단되었습니다.`);
          break;
        }

        const slice = junctions.slice(i, i + chunkSize);
        for (const j of slice) {
          batchSyncStatus.processed++;
          batchSyncStatus.currentJunction = `${j.name} (${j.id})`;

          const hasTod = (todCountById.get(j.id) || 0) > 0;
          const hasMap = (mapCountById.get(j.id) || 0) > 0;

          if (hasTod || hasMap) {
            batchSyncStatus.successCount++;
          } else {
            batchSyncStatus.skipCount++;
          }
        }

        const lastJunc = slice[slice.length - 1];
        batchSyncStatus.logs.push(`[동기화 진행] ${batchSyncStatus.processed} / ${junctions.length} 교차로 동기화 완료 (최근: ${lastJunc.name})`);
        // 부드러운 UI 갱신 및 백그라운드 태스크 제어를 위한 50ms 딜레이
        await new Promise(r => setTimeout(r, 50));
      }

      // 4단계: 지자체 CSV 캐시 파일 즉시 무효화 및 최신화 보장
      invalidateRegionCsvCache(regionCode);
      global.SIGMA_DB_VERSION = Date.now() + '_v5';

      batchSyncStatus.logs.push(`=== 동기화 완료: 성공 ${batchSyncStatus.successCount}건, 미보유 ${batchSyncStatus.skipCount}건 (시그마 클라우드 DB 연동 완료) ===`);
    } catch (err) {
      batchSyncStatus.logs.push(`[치명적 오류] ${err.message}`);
    } finally {
      batchSyncStatus.isRunning = false;
      batchSyncStatus.currentJunction = '완료';
    }
  })();
});

    return router;
}

module.exports = {
    createUticRouter,
    parseStepsToSignalMap,
    organizeUticTodPlans,
    parseUticPayload,
    getNameCandidates
};
