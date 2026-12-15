/**
 * ============================================================================
 * 2026 도로용량편람(KHCM) 제8장 신호교차로 1~5단계 통합 분석 코어 엔진 (v9.0 기반)
 * ============================================================================
 * - 원본 검증 모듈: khcm2026_signalized_intersection.js (1:1 이식 + SIGMA 8지/직접타이밍 확장)
 * - 전역 노출: window.KHCM2026 (브라우저) / module.exports (Node.js)
 */
(function (root) {
  'use strict';

  // ============================================================================
  // 1. 상수 및 열거형 정의
  // ============================================================================

  const DEFAULT_PARAMS = {
    analysisPeriodT: 0.25,
    startLossLs: 2.3,
    extensionE: 2.0,
    baseSaturationS0: 2200,
    eHV: 1.8,
    eUT: 1.5,
    eRT: 1.2,
    eRTOR: 2.0,
  };

  const LEFT_TURN_PHASE_TYPES = [
    '선행좌회전',
    '후행좌회전',
    '좌·직동시',
    '좌회전없음(비보호)',
  ];

  const UTURN_TIMING_OPTIONS = [
    '해당없음',
    '좌회전시',
    '보행신호시',
    '좌회전시·보행신호시',
  ];

  const YES_NO_OPTIONS = ['있음', '없음'];

  function getIntersectionTypeName(numApproaches) {
    if (numApproaches === 3) return '삼지';
    if (numApproaches === 4) return '네갈래';
    if (numApproaches === 5) return '오지';
    if (numApproaches === 6) return '육지';
    return `${numApproaches}지`;
  }

  function getLOS(delaySec, isIntersection = false) {
    let grade = 'FF';
    if (!Number.isFinite(delaySec) || delaySec <= 0) grade = 'A';
    else if (delaySec <= 15) grade = 'A';
    else if (delaySec <= 30) grade = 'B';
    else if (delaySec <= 50) grade = 'C';
    else if (delaySec <= 70) grade = 'D';
    else if (delaySec <= 100) grade = 'E';
    else if (delaySec <= 220) grade = 'F';
    return isIntersection ? `LOS ${grade}` : grade;
  }

  // ============================================================================
  // 2. 내부 유틸리티 함수
  // ============================================================================

  function safeDiv(numerator, denominator, fallback = 0) {
    if (!Number.isFinite(numerator) || !Number.isFinite(denominator) || denominator === 0) {
      return fallback;
    }
    const res = numerator / denominator;
    return Number.isFinite(res) ? res : fallback;
  }

  function toNum(v, fallback = 0) {
    if (v === null || v === undefined || v === '') return fallback;
    const n = Number(v);
    return Number.isFinite(n) ? n : fallback;
  }

  function isChecked(val) {
    return val === true || val === '■' || val === 1 || val === 'true';
  }

  function isYes(val) {
    return val === true || val === '있음' || val === '■';
  }

  // ============================================================================
  // 3. 차로 진행방향 연계조건 필터링 · 상충 탐지 (엑셀 33행, 36~39행)
  // ============================================================================

  function getAllowedLaneMovements(lanes, laneIndex) {
    const cur = lanes[laneIndex] || {};
    const curU = isChecked(cur.u);
    const curLT = isChecked(cur.lt ?? cur.l);
    const curTH = isChecked(cur.th ?? cur.t);
    const curRT = isChecked(cur.rt ?? cur.r);

    if (laneIndex === 0) {
      return {
        u: (!curTH || curLT) && !curRT,
        lt: !curRT || curTH,
        th: !curU || curLT,
        rt: !curU && (!curLT || curTH),
      };
    }

    const prev = lanes[laneIndex - 1] || {};
    const prevHasAny = isChecked(prev.u) || isChecked(prev.lt ?? prev.l) || isChecked(prev.th ?? prev.t) || isChecked(prev.rt ?? prev.r);

    let prevBelowU = false;
    let prevBelowLT = false;
    let prevBelowTH = false;
    for (let k = 0; k < laneIndex; k++) {
      const p = lanes[k] || {};
      const pLT = isChecked(p.lt ?? p.l);
      const pTH = isChecked(p.th ?? p.t);
      const pRT = isChecked(p.rt ?? p.r);
      if (pLT || pTH || pRT) prevBelowU = true;
      if (pTH || pRT) prevBelowLT = true;
      if (pRT) prevBelowTH = true;
    }

    return {
      u: (!curTH || curLT) && !curRT && prevHasAny && !prevBelowU,
      lt: (!curRT || curTH) && prevHasAny && !prevBelowLT,
      th: (!curU || curLT) && prevHasAny && !prevBelowTH,
      rt: !curU && (!curLT || curTH) && prevHasAny,
    };
  }

  function validateApproachLanes(lanes, isActive = true) {
    const normalized = Array.from({ length: 7 }, (_, i) => {
      const l = lanes[i] || {};
      const u = isChecked(l.u);
      const lt = isChecked(l.lt ?? l.l);
      const th = isChecked(l.th ?? l.t);
      const rt = isChecked(l.rt ?? l.r);
      return {
        u,
        lt,
        th,
        rt,
        hasAny: u || lt || th || rt,
      };
    });

    const laneCount = isActive ? normalized.filter((l) => l.hasAny).length : 0;

    if (!isActive) {
      return { laneCount: 0, isValid: true, statusCode: 'INACTIVE', message: '- (비활성)' };
    }
    if (laneCount === 0) {
      return { laneCount: 0, isValid: false, statusCode: 'EMPTY', message: '⚠️ 차로 미입력' };
    }

    // 1) 중간 빈 차로 검사
    for (let i = 1; i < 7; i++) {
      if (normalized[i].hasAny && !normalized[i - 1].hasAny) {
        return { laneCount, isValid: false, statusCode: 'GAP', message: '⚠️ 상충: 중간 빈 차로' };
      }
    }

    // 2) 차로순서 역전 검사 (유→좌→직→우)
    for (let i = 1; i < 7; i++) {
      const cur = normalized[i];
      for (let k = 0; k < i; k++) {
        const prev = normalized[k];
        if (cur.u && (prev.lt || prev.th || prev.rt)) {
          return { laneCount, isValid: false, statusCode: 'ORDER_REVERSAL', message: '⚠️ 상충: 차로순서 역전(유→좌→직→우)' };
        }
        if (cur.lt && (prev.th || prev.rt)) {
          return { laneCount, isValid: false, statusCode: 'ORDER_REVERSAL', message: '⚠️ 상충: 차로순서 역전(유→좌→직→우)' };
        }
        if (cur.th && prev.rt) {
          return { laneCount, isValid: false, statusCode: 'ORDER_REVERSAL', message: '⚠️ 상충: 차로순서 역전(유→좌→직→우)' };
        }
      }
    }

    // 3) 비연속 공용차로 검사
    for (let i = 0; i < 7; i++) {
      const l = normalized[i];
      if ((l.u && l.th && !l.lt) || (l.u && l.rt) || (l.lt && l.rt && !l.th)) {
        return { laneCount, isValid: false, statusCode: 'DISCONTIGUOUS', message: '⚠️ 상충: 비연속 공용차로' };
      }
    }

    return { laneCount, isValid: true, statusCode: 'OK', message: '✅ 정상 (연계 적합)' };
  }

  // ============================================================================
  // 4. 기본 입력 생성기 (엑셀 v9.0 예제 2 기본값)
  // ============================================================================

  function createDefaultInput() {
    const makeEmptyLanes = (specs) =>
      Array.from({ length: 7 }, (_, i) => {
        const s = specs[i] || {};
        return {
          width: s.width ?? 0,
          u: Boolean(s.u),
          lt: Boolean(s.lt),
          th: Boolean(s.th),
          rt: Boolean(s.rt),
          initialQueue: s.initialQueue ?? 0,
        };
      });

    return {
      name: '예제 2 (신호조건 변경 검증 · 서향 보호·비보호 겸용좌회전)',
      numApproaches: 4,
      params: { ...DEFAULT_PARAMS },
      phases: [
        { id: 1, label: '동향·서향 좌회전 (선행좌회전)', green: 22, yellow: 3, allRed: 0, pedGreen: 0 },
        { id: 2, label: '동향·서향 직진 (+우회전)', green: 32, yellow: 3, allRed: 0, pedGreen: 25 },
        { id: 3, label: '북향 좌·직동시 (+우회전)', green: 27, yellow: 3, allRed: 0, pedGreen: 25 },
        { id: 4, label: '남향 좌·직동시 (+우회전)', green: 27, yellow: 3, allRed: 0, pedGreen: 25 },
        { id: 5, label: '추가1 (5지 예비)', green: 0, yellow: 0, allRed: 0, pedGreen: 0 },
        { id: 6, label: '추가2 (6지 예비)', green: 0, yellow: 0, allRed: 0, pedGreen: 0 },
      ],
      approaches: [
        {
          id: 1, name: '동향', opposingApproachId: 2, opposingLanesOverride: null, grade: 0, hasCrosswalk: true,
          lanes: makeEmptyLanes([{ width: 3, lt: true }, { width: 3, th: true }, { width: 3, rt: true }]),
          channelization: { hasUTurnBay: false, uTurnBayLength: 0, hasRightTurnBay: false, rightTurnBayLanes: 0, rightTurnBayLength: 0, hasTrafficIsland: false, islandStorageLength: 0 },
          phf: 1.0, volumes: { pc: { u: 0, lt: 200, th: 200, rt: 200 }, hv: { u: 0, lt: 50, th: 50, rt: 50 } }, arrivalRatePG: 0.27,
          signal: { signalHeadType: '4색 차량신호등', hasPedSignal: true, hasRightTurnSignal: false, leftTurnPhaseType: '선행좌회전', throughPhaseStart: 2, throughPhaseEnd: 0, leftTurnPhase: 1, leadingRedR1: 30 },
          signs: { uTurnAllowed: false, uTurnTiming: '해당없음', noLeftTurn: false, permissiveLeftTurn: false, noRightTurn: false, noRightTurnOnRed: false },
        },
        {
          id: 2, name: '서향', opposingApproachId: 1, opposingLanesOverride: null, grade: 0, hasCrosswalk: true,
          lanes: makeEmptyLanes([{ width: 3, lt: true }, { width: 3, th: true }, { width: 3, rt: true }]),
          channelization: { hasUTurnBay: false, uTurnBayLength: 0, hasRightTurnBay: false, rightTurnBayLanes: 0, rightTurnBayLength: 0, hasTrafficIsland: false, islandStorageLength: 0 },
          phf: 1.0, volumes: { pc: { u: 0, lt: 200, th: 200, rt: 200 }, hv: { u: 0, lt: 50, th: 50, rt: 50 } }, arrivalRatePG: 0.27,
          signal: { signalHeadType: '4색 차량신호등', hasPedSignal: true, hasRightTurnSignal: false, leftTurnPhaseType: '선행좌회전', throughPhaseStart: 2, throughPhaseEnd: 0, leftTurnPhase: 1, leadingRedR1: 0 },
          signs: { uTurnAllowed: false, uTurnTiming: '해당없음', noLeftTurn: false, permissiveLeftTurn: true, noRightTurn: false, noRightTurnOnRed: false },
        },
        {
          id: 3, name: '남향', opposingApproachId: 4, opposingLanesOverride: null, grade: 0, hasCrosswalk: true,
          lanes: makeEmptyLanes([{ width: 3, lt: true }, { width: 3, lt: true, th: true }, { width: 3, th: true }, { width: 3, rt: true }]),
          channelization: { hasUTurnBay: false, uTurnBayLength: 0, hasRightTurnBay: false, rightTurnBayLanes: 0, rightTurnBayLength: 0, hasTrafficIsland: false, islandStorageLength: 0 },
          phf: 1.0, volumes: { pc: { u: 0, lt: 280, th: 400, rt: 250 }, hv: { u: 0, lt: 50, th: 90, rt: 60 } }, arrivalRatePG: 0.22,
          signal: { signalHeadType: '4색 차량신호등', hasPedSignal: true, hasRightTurnSignal: false, leftTurnPhaseType: '좌·직동시', throughPhaseStart: 4, throughPhaseEnd: 0, leftTurnPhase: 4, leadingRedR1: 25 },
          signs: { uTurnAllowed: false, uTurnTiming: '해당없음', noLeftTurn: false, permissiveLeftTurn: false, noRightTurn: false, noRightTurnOnRed: false },
        },
        {
          id: 4, name: '북향', opposingApproachId: 3, opposingLanesOverride: null, grade: 0, hasCrosswalk: true,
          lanes: makeEmptyLanes([{ width: 3, lt: true }, { width: 3, th: true }, { width: 3, th: true }, { width: 3, rt: true }]),
          channelization: { hasUTurnBay: false, uTurnBayLength: 0, hasRightTurnBay: false, rightTurnBayLanes: 0, rightTurnBayLength: 0, hasTrafficIsland: false, islandStorageLength: 0 },
          phf: 1.0, volumes: { pc: { u: 0, lt: 180, th: 500, rt: 250 }, hv: { u: 0, lt: 30, th: 110, rt: 60 } }, arrivalRatePG: 0.22,
          signal: { signalHeadType: '4색 차량신호등', hasPedSignal: true, hasRightTurnSignal: false, leftTurnPhaseType: '좌·직동시', throughPhaseStart: 3, throughPhaseEnd: 0, leftTurnPhase: 3, leadingRedR1: 55 },
          signs: { uTurnAllowed: false, uTurnTiming: '해당없음', noLeftTurn: false, permissiveLeftTurn: false, noRightTurn: false, noRightTurnOnRed: false },
        },
        {
          id: 5, name: '추가1 (5지)', opposingApproachId: 6, opposingLanesOverride: null, grade: 0, hasCrosswalk: false,
          lanes: makeEmptyLanes([]),
          channelization: { hasUTurnBay: false, uTurnBayLength: 0, hasRightTurnBay: false, rightTurnBayLanes: 0, rightTurnBayLength: 0, hasTrafficIsland: false, islandStorageLength: 0 },
          phf: 1.0, volumes: { pc: { u: 0, lt: 0, th: 0, rt: 0 }, hv: { u: 0, lt: 0, th: 0, rt: 0 } }, arrivalRatePG: 0.25,
          signal: { signalHeadType: '4색 차량신호등', hasPedSignal: false, hasRightTurnSignal: false, leftTurnPhaseType: '선행좌회전', throughPhaseStart: 5, throughPhaseEnd: 0, leftTurnPhase: 5, leadingRedR1: 0 },
          signs: { uTurnAllowed: false, uTurnTiming: '해당없음', noLeftTurn: false, permissiveLeftTurn: false, noRightTurn: false, noRightTurnOnRed: false },
        },
        {
          id: 6, name: '추가2 (6지)', opposingApproachId: 5, opposingLanesOverride: null, grade: 0, hasCrosswalk: false,
          lanes: makeEmptyLanes([]),
          channelization: { hasUTurnBay: false, uTurnBayLength: 0, hasRightTurnBay: false, rightTurnBayLanes: 0, rightTurnBayLength: 0, hasTrafficIsland: false, islandStorageLength: 0 },
          phf: 1.0, volumes: { pc: { u: 0, lt: 0, th: 0, rt: 0 }, hv: { u: 0, lt: 0, th: 0, rt: 0 } }, arrivalRatePG: 0.25,
          signal: { signalHeadType: '4색 차량신호등', hasPedSignal: false, hasRightTurnSignal: false, leftTurnPhaseType: '선행좌회전', throughPhaseStart: 6, throughPhaseEnd: 0, leftTurnPhase: 6, leadingRedR1: 0 },
          signs: { uTurnAllowed: false, uTurnTiming: '해당없음', noLeftTurn: false, permissiveLeftTurn: false, noRightTurn: false, noRightTurnOnRed: false },
        },
      ],
    };
  }

  // ============================================================================
  // 5. 핵심 분석 엔진 (1~5단계 통합 연산)
  // ============================================================================

  function analyzeSignalizedIntersection(rawInput) {
    const input = rawInput || createDefaultInput();
    const params = { ...DEFAULT_PARAMS, ...(input.params || {}) };
    const totalApproachSlots = Math.max(6, Array.isArray(input.approaches) ? input.approaches.length : 6);
    const numApproaches = Math.max(1, Math.min(totalApproachSlots, toNum(input.numApproaches, 4)));

    // --------------------------------------------------------------------------
    // [0단계] 기본 파라미터 & [1단계] 신호계획
    // --------------------------------------------------------------------------
    const phaseSlots = Math.max(6, Array.isArray(input.phases) ? input.phases.length : 6);
    const phases = Array.from({ length: phaseSlots }, (_, i) => {
      const p = (input.phases && input.phases[i]) || {};
      const green = toNum(p.green, 0);
      const yellow = toNum(p.yellow, 0);
      const allRed = toNum(p.allRed, 0);
      const pedGreen = toNum(p.pedGreen, 0);
      const phaseTime = green + yellow + allRed;
      return { id: i + 1, label: p.label || `${i + 1}현시`, green, yellow, allRed, phaseTime, pedGreen };
    });

    const cycleFromPhases = phases.reduce((acc, p) => acc + p.phaseTime, 0);
    const cycleLengthC = toNum(input.cycleLengthOverride, 0) > 0
      ? toNum(input.cycleLengthOverride, 0)
      : cycleFromPhases;

    const phasesWithRatio = phases.map((p) => ({
      ...p,
      greenRatio: safeDiv(p.green, cycleLengthC, 0),
    }));

    const signalPlan = {
      phases: phasesWithRatio,
      totalGreen: phases.reduce((a, p) => a + p.green, 0),
      totalYellow: phases.reduce((a, p) => a + p.yellow, 0),
      totalAllRed: phases.reduce((a, p) => a + p.allRed, 0),
      cycleLengthC,
      totalPedGreen: phases.reduce((a, p) => a + p.pedGreen, 0),
      totalGreenRatio: phasesWithRatio.reduce((a, p) => a + p.greenRatio, 0),
    };

    // --------------------------------------------------------------------------
    // [1단계 사전준비] 접근로 입력·차로연계검증·교통량 보정
    // --------------------------------------------------------------------------
    const rawApproaches = Array.from({ length: totalApproachSlots }, (_, idx) => {
      const a = (input.approaches && input.approaches[idx]) || {};
      const isActive = a.isActive !== undefined ? Boolean(a.isActive) : (idx < numApproaches);
      const lanes = Array.from({ length: 7 }, (__, li) => {
        const l = (a.lanes && a.lanes[li]) || {};
        return {
          width: toNum(l.width, 0) > 0 ? toNum(l.width, 3.0) : (isChecked(l.u) || isChecked(l.lt) || isChecked(l.th) || isChecked(l.rt) ? 3.0 : 0),
          u: isChecked(l.u),
          lt: isChecked(l.lt),
          th: isChecked(l.th),
          rt: isChecked(l.rt),
          initialQueue: toNum(l.initialQueue, 0),
        };
      });
      const laneValidation = validateApproachLanes(lanes, isActive);
      const chan = a.channelization || {};
      const hasUTurnBay = isYes(chan.hasUTurnBay);
      const uTurnBayLength = toNum(chan.uTurnBayLength, 0);
      const hasRightTurnBay = isYes(chan.hasRightTurnBay);
      const rightTurnBayLanes = toNum(chan.rightTurnBayLanes, 0);
      const rightTurnBayLength = toNum(chan.rightTurnBayLength, 0);
      const hasTrafficIsland = isYes(chan.hasTrafficIsland);
      const islandStorageLength = toNum(chan.islandStorageLength, 0);

      // 74~76행: 도류화시설 판정, 보정 차로수 N_adj, 직진 대기공간 S_SR^TH
      const channelizationType = hasRightTurnBay
        ? '우회전 부가차로'
        : hasTrafficIsland
        ? '교통섬'
        : hasUTurnBay
        ? '유턴 부가차로'
        : '없음';

      // 안전장치: 입력 차로 구성의 마지막 차로가 우회전(rt)을 포함할 때만 부가차로 차감(ex3_imp 호환),
      // 본선 직진/좌회전만 입력된 상태에서는 본선 차로를 훼손하지 않고 유지
      const lastActiveIdx = laneValidation.laneCount - 1;
      const lastHasRight = lastActiveIdx >= 0 && lanes[lastActiveIdx] && lanes[lastActiveIdx].rt;
      const canTrimRightBay = hasRightTurnBay && rightTurnBayLanes > 0 && lastHasRight && (laneValidation.laneCount - rightTurnBayLanes >= 1);
      const nAdj = canTrimRightBay
        ? Math.max(1, laneValidation.laneCount - rightTurnBayLanes)
        : laneValidation.laneCount;

      const sSrTh = hasRightTurnBay
        ? Math.max(rightTurnBayLength, hasTrafficIsland ? islandStorageLength : 0) / 7.0
        : hasTrafficIsland
        ? islandStorageLength / 7.0
        : 0;

      // 77행: 보정 차로별 진행방향 명칭 (1~7차로)
      const laneNames = lanes.map((l, li) => {
        const laneNo = li + 1;
        if (!isActive || laneNo > nAdj) return '-';
        // 우회전 부가차로 차감(nAdj)이 발생했거나, 교통섬 시 기존 우회전/직진 말단 차로가 존재할 때 직·우 보정
        if (laneNo === nAdj && canTrimRightBay) return '직·우';
        if (laneNo === nAdj && hasTrafficIsland && (l.rt || (l.th && laneValidation.laneCount >= 2))) {
          return l.lt ? '좌·직·우' : '직·우';
        }
        if (laneNo === 1 && hasUTurnBay && l.lt && !l.th && !l.rt) return '유·좌';
        const parts = [];
        if (l.u) parts.push('유');
        if (l.lt) parts.push('좌');
        if (l.th) parts.push('직');
        if (l.rt) parts.push('우');
        return parts.join('·');
      });

      // 50~52행, 70~73행: 교통량 보정 (유/좌/직/우/계)
      const phf = Math.max(0.25, Math.min(1.0, toNum(a.phf, 1.0)));
      const pc = a.volumes?.pc || {};
      const hv = a.volumes?.hv || {};
      const dirs = ['u', 'lt', 'th', 'rt'];
      const vPC = {};
      const vHV = {};
      const vD = {};
      const vFlowD = {};
      const pHV = {};
      const fHV = {};
      const vPce = {};

      for (const d of dirs) {
        vPC[d] = toNum(pc[d], 0);
        vHV[d] = toNum(hv[d], 0);
        vD[d] = vPC[d] + vHV[d];
        vFlowD[d] = isActive ? safeDiv(vD[d], phf, 0) : 0;
        pHV[d] = isActive ? safeDiv(vHV[d], vD[d], 0) : 0;
        fHV[d] = safeDiv(1, 1 + pHV[d] * (params.eHV - 1), 1);
        vPce[d] = isActive ? safeDiv(vFlowD[d], fHV[d], 0) : 0;
      }
      vPC.total = dirs.reduce((s, d) => s + vPC[d], 0);
      vHV.total = dirs.reduce((s, d) => s + vHV[d], 0);
      vD.total = dirs.reduce((s, d) => s + vD[d], 0);
      vFlowD.total = dirs.reduce((s, d) => s + vFlowD[d], 0);
      pHV.total = safeDiv(vHV.total, vD.total, 0);
      fHV.total = safeDiv(1, 1 + pHV.total * (params.eHV - 1), 1);
      vPce.total = dirs.reduce((s, d) => s + vPce[d], 0);

      // 97~98행: 접근경사 보정계수 f_g, 차로폭 보정계수 f_w,i
      const grade = toNum(a.grade, 0);
      const fG = Math.min(1, 1 - 0.012 * grade);
      const fW = lanes.map((l, li) => (laneNames[li] === '-' ? 0 : Math.min(1, 1 - 0.35 * (3 - (l.width || 3)))));

      return {
        id: a.id || (idx + 1),
        appKey: a.appKey || null,
        name: a.name || `접근로 ${idx + 1}`,
        isActive,
        opposingApproachId: toNum(a.opposingApproachId, 0),
        opposingLanesOverride:
          a.opposingLanesOverride !== null &&
          a.opposingLanesOverride !== undefined &&
          a.opposingLanesOverride !== '' &&
          Number.isFinite(Number(a.opposingLanesOverride))
            ? Number(a.opposingLanesOverride)
            : null,
        grade,
        hasCrosswalk: isYes(a.hasCrosswalk),
        lanes,
        laneValidation,
        channelization: {
          type: channelizationType,
          hasUTurnBay,
          uTurnBayLength,
          hasRightTurnBay,
          rightTurnBayLanes,
          rightTurnBayLength,
          hasTrafficIsland,
          islandStorageLength,
        },
        phf,
        arrivalRatePG: toNum(a.arrivalRatePG, 0.25),
        signal: {
          signalHeadType: a.signal?.signalHeadType || '4색 차량신호등',
          hasPedSignal: isYes(a.signal?.hasPedSignal),
          hasRightTurnSignal: isYes(a.signal?.hasRightTurnSignal),
          leftTurnPhaseType: a.signal?.leftTurnPhaseType || '선행좌회전',
          phaseSeqCode: a.signal?.phaseSeqCode || null,
          throughPhaseStart: toNum(a.signal?.throughPhaseStart, idx + 1),
          throughPhaseEnd: toNum(a.signal?.throughPhaseEnd, 0),
          leftTurnPhase: toNum(a.signal?.leftTurnPhase, idx + 1),
          leadingRedR1: toNum(a.signal?.leadingRedR1, 0),
          timingOverride: a.signal?.timingOverride || null,
        },
        signs: {
          uTurnAllowed: isChecked(a.signs?.uTurnAllowed),
          uTurnTiming: a.signs?.uTurnTiming || '해당없음',
          noLeftTurn: isChecked(a.signs?.noLeftTurn),
          permissiveLeftTurn: isChecked(a.signs?.permissiveLeftTurn),
          noRightTurn: isChecked(a.signs?.noRightTurn),
          noRightTurnOnRed: isChecked(a.signs?.noRightTurnOnRed),
        },
        step1: {
          vPC,
          vHV,
          vD,
          vFlowD,
          pHV,
          fHV,
          vPce,
          channelizationType,
          nAdj,
          sSrTh,
          laneNames,
        },
        fG,
        fW,
      };
    });

    // --------------------------------------------------------------------------
    // [2단계 ~ 5단계] 대향 접근로 참조 포함 전체 연산
    // --------------------------------------------------------------------------
    const analyzedApproaches = rawApproaches.map((app) => {
      const opp =
        app.opposingApproachId >= 1 && app.opposingApproachId <= totalApproachSlots
          ? rawApproaches[app.opposingApproachId - 1]
          : null;

      // 47행: 대향차로수 (자동연동 / 우측 수동보정)
      const opposingLanesAuto = opp ? opp.laneValidation.laneCount : 0;
      const opposingLanes = !app.isActive
        ? 0
        : app.opposingLanesOverride !== null
        ? app.opposingLanesOverride
        : opposingLanesAuto;

      const { laneNames, vPce, sSrTh, fHV } = app.step1;
      const sig = app.signal;
      const signs = app.signs;
      const tOv = sig.timingOverride;
      const appCycle = (tOv && toNum(tOv.cycle, 0) > 0) ? toNum(tOv.cycle, cycleLengthC) : cycleLengthC;

      // 80~85행: 직진·좌회전·황색·보행·선행/후행 적색시간
      let G = 0;
      let G_LT = 0;
      let Y = 0;
      let G_ped = 0;
      let R1 = sig.leadingRedR1;
      let R2 = 0;
      let G_RT = 0;

      const noProtectedLT =
        !app.isActive ||
        sig.leftTurnPhaseType === '좌회전없음(비보호)' ||
        sig.leftTurnPhaseType === '좌회전없음' ||
        sig.leftTurnPhaseType === '비보호';

      if (tOv) {
        G = app.isActive ? Math.max(0, toNum(tOv.G, 0)) : 0;
        G_LT = noProtectedLT ? 0 : Math.max(0, toNum(tOv.G_LT, 0));
        Y = app.isActive ? Math.max(0, toNum(tOv.Y, 3)) : 0;
        G_ped = (app.isActive && sig.hasPedSignal && app.hasCrosswalk) ? Math.max(0, toNum(tOv.G_ped, 0)) : 0;
        R1 = Math.max(0, toNum(tOv.R1, sig.leadingRedR1));
        R2 = (tOv.R2 !== undefined && tOv.R2 !== null)
          ? Math.max(0, toNum(tOv.R2, 0))
          : Math.max(0, appCycle - G - Y - G_ped - R1);
        G_RT = Math.max(0, toNum(tOv.G_RT, 0));
      } else {
        if (app.isActive && sig.throughPhaseStart >= 1 && sig.throughPhaseStart <= phases.length) {
          const sIdx = sig.throughPhaseStart - 1;
          const eIdx = sig.throughPhaseEnd - 1;
          if (sig.throughPhaseEnd <= 0 || sig.throughPhaseEnd <= sig.throughPhaseStart) {
            G = phases[sIdx].green;
          } else {
            for (let p = sIdx; p <= Math.min(phases.length - 1, eIdx); p++) {
              G += phases[p].green;
              if (p < eIdx) {
                G += phases[p].yellow + phases[p].allRed;
              }
            }
          }
        }

        G_LT = (noProtectedLT || sig.leftTurnPhase <= 0 || sig.leftTurnPhase > phases.length)
          ? 0
          : phases[sig.leftTurnPhase - 1].green;

        Y = (app.isActive && sig.throughPhaseStart >= 1 && sig.throughPhaseStart <= phases.length)
          ? phases[sig.throughPhaseStart - 1].yellow
          : 0;

        G_ped = (app.isActive && sig.hasPedSignal && sig.throughPhaseStart >= 1 && sig.throughPhaseStart <= phases.length)
          ? phases[sig.throughPhaseStart - 1].pedGreen
          : 0;

        R2 = Math.max(0, appCycle - G - Y - G_ped - R1);
      }

      // 91~95행: 유효진입신호시간
      const g_LTOG = (noProtectedLT || G_LT <= 0) ? 0 : Math.max(0, G_LT - params.startLossLs + params.extensionE);
      const g_THOG = app.isActive && G > 0 ? Math.max(0, G - params.startLossLs + params.extensionE) : 0;

      // 86~90행: 겸용좌회전 대향 & 비보호좌회전 유효시간 g^LTPM
      const v_pce_O = opp ? opp.step1.vPce.th : 0;
      const N_TH_O = opp ? opp.step1.laneNames.filter((n) => n.includes('직')).length : 0;
      const s_pce_O = opp ? opp.fG * params.baseSaturationS0 : 0;
      const oppG = opp && opp.signal.timingOverride && toNum(opp.signal.timingOverride.G, 0) > 0
        ? Math.max(0, toNum(opp.signal.timingOverride.G, G) - params.startLossLs + params.extensionE)
        : g_THOG;
      const t_QC_O =
        signs.permissiveLeftTurn && N_TH_O * s_pce_O > v_pce_O
          ? (v_pce_O / (N_TH_O * s_pce_O - v_pce_O)) * Math.max(0, appCycle - oppG)
          : 0;

      let g_LTPM = 0;
      if (app.isActive && signs.permissiveLeftTurn) {
        if (sig.phaseSeqCode === 'overlap_lead') {
          g_LTPM = Math.max(0, (G - G_LT) - t_QC_O);
        } else if (sig.phaseSeqCode === 'overlap_lag') {
          g_LTPM = Math.max(0, (G - G_LT) - Math.max(0, t_QC_O - G_LT) + params.startLossLs);
        } else {
          g_LTPM = Math.max(0, G - t_QC_O);
        }
      }

      const rtorBlocked = !app.isActive || signs.noRightTurn || signs.noRightTurnOnRed || sig.hasRightTurnSignal;
      const hasPedPhase = sig.hasPedSignal && app.hasCrosswalk && G_ped > 0;
      const g_RTOR1 = rtorBlocked ? 0 : (hasPedPhase ? Math.max(0, Y - params.extensionE + R1) : 0);
      const g_RTOR2 = rtorBlocked ? 0 : (hasPedPhase ? Math.max(0, R2 + params.startLossLs) : Math.max(0, (appCycle - G) + params.startLossLs));
      const hasThroughOrRightLane = laneNames.some((n) => n.includes('우') || n.includes('직'));
      const g_RTOG = !app.isActive || !hasThroughOrRightLane
        ? 0
        : (sig.hasRightTurnSignal && G_RT > 0)
          ? Math.max(0, G_RT - params.startLossLs + params.extensionE)
          : Math.max(0, G - params.startLossLs + params.extensionE);

      const step2 = {
        G,
        G_LT,
        Y,
        G_ped,
        R1,
        R2,
        G_RT,
        v_pce_O,
        N_TH_O,
        s_pce_O,
        t_QC_O,
        g_LTPM,
        g_LTOG,
        g_THOG,
        g_RTOR1,
        g_RTOR2,
        g_RTOG,
      };

      // ------------------------------------------------------------------------
      // [3단계] 차로평형계수 E_eq^LT, E_eq^TH (99~100행)
      // ------------------------------------------------------------------------
      const countLT = laneNames.filter((n) => n.includes('좌')).length;
      const countTH = laneNames.filter((n) => n.includes('직')).length;
      const countRT = laneNames.filter((n) => n.includes('우')).length;
      const countUT = laneNames.filter((n) => n.includes('유')).length;
      const countSR = laneNames.filter((n) => n === '직·우').length;

      const isProtectedOrLowOpp =
        sig.leftTurnPhaseType === '선행좌회전' ||
        sig.leftTurnPhaseType === '후행좌회전' ||
        opposingLanes <= 2;

      const E_eq_LT = laneNames.map((n, li) => {
        if (!n.includes('좌')) return 0;
        const base = n === '좌·직' && countLT >= 2 ? 1 : isProtectedOrLowOpp ? 1.08 : 1.05;
        return base / Math.max(0.01, app.fW[li]);
      });

      const E_eq_TH = laneNames.map((n, li) => {
        if (!n.includes('직')) return 0;
        return 1 / Math.max(0.01, app.fW[li]);
      });

      // ------------------------------------------------------------------------
      // [보조연산 8] 직·우 공용차로 6원 연립방정식 8회 반복해 (135~146행)
      // ------------------------------------------------------------------------
      const f_w_SR = Math.max(
        0.01,
        laneNames.reduce((sum, n, li) => (n === '직·우' ? sum + app.fW[li] : sum), 0)
      );
      const E_eq_TH_SR = 1 / f_w_SR;
      const E_eq_RT_SR = 1.2 / f_w_SR;
      const sumInvE_TH = E_eq_TH.reduce((s, e) => (e > 0 ? s + 1 / e : s), 0);

      const calcV_TH_SR = (vRTOG_val) => {
        if (countSR === 0) return 0;
        if (countTH === 1) return vPce.th;
        if (countLT === 2 && laneNames[1] === '좌·직' && countTH === 3) {
          const num =
            (vPce.th + (E_eq_LT[1] * vPce.lt) / E_eq_TH[1] + (E_eq_RT_SR * vRTOG_val) / E_eq_TH_SR) /
              ((1 + E_eq_LT[1] / E_eq_LT[0]) / E_eq_TH[1] + 1 / E_eq_TH[2] + 1 / E_eq_TH_SR) -
            E_eq_RT_SR * vRTOG_val;
          return num / E_eq_TH_SR;
        }
        if (countLT === 2 && laneNames[1] === '좌·직' && countTH === 2) {
          const num =
            (vPce.th + (E_eq_LT[1] * vPce.lt) / E_eq_TH[1] + (E_eq_RT_SR * vRTOG_val) / E_eq_TH_SR) /
              ((1 + E_eq_LT[1] / E_eq_LT[0]) / E_eq_TH[1] + 1 / E_eq_TH_SR) -
            E_eq_RT_SR * vRTOG_val;
          return num / E_eq_TH_SR;
        }
        const num =
          (vPce.th + (E_eq_RT_SR * vRTOG_val) / E_eq_TH_SR) / Math.max(0.01, sumInvE_TH) -
          E_eq_RT_SR * vRTOG_val;
        return num / E_eq_TH_SR;
      };

      const rtBlocked = signs.noRightTurn || signs.noRightTurnOnRed || sig.hasRightTurnSignal;
      let V_RTOG_iter = 0;
      let v_TH_SR_iter = 0;
      const iterations = [];

      if (countSR > 0) {
        V_RTOG_iter = rtBlocked ? vPce.rt : 0;
        v_TH_SR_iter = calcV_TH_SR(V_RTOG_iter);
        iterations.push({ step: 0, V_RTOG: V_RTOG_iter, v_TH_SR: v_TH_SR_iter });

        for (let it = 1; it <= 7; it++) {
          if (rtBlocked) {
            V_RTOG_iter = vPce.rt;
          } else {
            V_RTOG_iter =
              0.5 * V_RTOG_iter +
              0.5 * (vPce.rt * Math.max(0, 1 - (sSrTh + 1) / Math.max(0.01, (appCycle / 3600) * v_TH_SR_iter)));
          }
          v_TH_SR_iter = calcV_TH_SR(V_RTOG_iter);
          iterations.push({ step: it, V_RTOG: V_RTOG_iter, v_TH_SR: v_TH_SR_iter });
        }
      }

      // 144행: 최종 수렴 녹색신호우회전 V_RTOG
      const V_RTOG_final =
        countSR === 0
          ? 0
          : rtBlocked
          ? vPce.rt
          : vPce.rt * Math.max(0, 1 - (sSrTh + 1) / Math.max(0.01, (appCycle / 3600) * v_TH_SR_iter));

      // 145행: 최종 직·우 공용차로 직진교통량 v_TH,SR
      let v_TH_SR_final = 0;
      if (countSR > 0) {
        if (countTH === 1) {
          v_TH_SR_final = vPce.th;
        } else if (countLT === 2 && laneNames[1] === '좌·직' && countTH === 3) {
          v_TH_SR_final =
            ((vPce.th + (E_eq_LT[1] * vPce.lt) / E_eq_TH[1] + (E_eq_RT_SR * V_RTOG_final) / E_eq_TH_SR) /
              ((1 + E_eq_LT[1] / E_eq_LT[0]) / E_eq_TH[1] + 1 / E_eq_TH[2] + 1 / E_eq_TH_SR) -
              E_eq_RT_SR * V_RTOG_final) /
            E_eq_TH_SR;
        } else if (countLT === 2 && laneNames[1] === '좌·직' && countTH === 2) {
          v_TH_SR_final =
            ((vPce.th + (E_eq_LT[1] * vPce.lt) / E_eq_TH[1] + (E_eq_RT_SR * V_RTOG_final) / E_eq_TH_SR) /
              ((1 + E_eq_LT[1] / E_eq_LT[0]) / E_eq_TH[1] + 1 / E_eq_TH_SR) -
              E_eq_RT_SR * V_RTOG_final) /
            E_eq_TH_SR;
        } else if (countLT === 1 && laneNames[0] === '좌·직' && countTH === 2) {
          v_TH_SR_final = Math.max(
            0,
            (E_eq_LT[0] * vPce.lt + E_eq_TH[0] * vPce.th - E_eq_RT_SR * V_RTOG_final) /
              (E_eq_TH[0] + 1 / E_eq_TH_SR)
          );
        } else {
          v_TH_SR_final =
            ((vPce.th + (E_eq_RT_SR * V_RTOG_final) / E_eq_TH_SR) / Math.max(0.01, sumInvE_TH) -
              E_eq_RT_SR * V_RTOG_final) /
            E_eq_TH_SR;
        }
      }

      const v_RT_before_TH = countSR === 0 ? 0 : Math.max(0, vPce.rt - V_RTOG_final);
      const V_RTOR1 =
        countSR === 0
          ? 0
          : Math.min(
              v_RT_before_TH,
              (vPce.rt * g_RTOR1) / appCycle,
              ((params.baseSaturationS0 * app.fG * f_w_SR) / params.eRTOR) * (g_RTOR1 / appCycle)
            );
      const V_RTOR2 =
        countSR === 0
          ? 0
          : Math.max(
              0,
              Math.min(
                v_RT_before_TH - V_RTOR1,
                ((params.baseSaturationS0 * app.fG * f_w_SR) / params.eRTOR) * (g_RTOR2 / appCycle)
              )
            );

      const srSumFlow = Math.max(0.01, v_TH_SR_final + V_RTOG_final);
      const srDenomM = Math.max(0.01, v_TH_SR_final / srSumFlow + (V_RTOG_final / srSumFlow) * params.eRT);
      const srSat = (params.baseSaturationS0 * app.fG * f_w_SR) / srDenomM;
      const c_pce_THOG = countSR === 0 ? 0 : (v_TH_SR_final / srSumFlow) * ((g_THOG / appCycle) * srSat);
      const c_pce_RTOG = countSR === 0 ? 0 : (V_RTOG_final / srSumFlow) * ((g_THOG / appCycle) * srSat);
      const c_pce_RTOR1 = countSR === 0 ? 0 : V_RTOR1;
      const c_pce_RTOR2 = countSR === 0 ? 0 : V_RTOR2;

      const rtorSatRate = Math.max(0.01, (params.baseSaturationS0 * app.fG * f_w_SR) / params.eRTOR);
      const vRtSafe = Math.max(0.01, vPce.rt);
      const d_U_RTOR1 = V_RTOR1 <= 0 ? 0 : 5;
      let d_U_RTOR2 = 0;
      if (V_RTOR2 > 0) {
        const t_rtor2_sat = (appCycle * V_RTOR2) / rtorSatRate;
        const t_rtor2_arr = (appCycle * V_RTOR2) / vRtSafe;
        if (G_ped + t_rtor2_sat > t_rtor2_arr) {
          d_U_RTOR2 = 0.5 * (G_ped + Math.max(5, G_ped + t_rtor2_sat - t_rtor2_arr));
        } else {
          const denomG = Math.max(1, t_rtor2_arr - 5);
          const gr = t_rtor2_sat / denomG;
          const x_rtor2 = safeDiv(vPce.rt * denomG, t_rtor2_sat * rtorSatRate, 0);
          d_U_RTOR2 = 5 + (0.5 * denomG * Math.pow(1 - gr, 2)) / (1 - Math.min(1, x_rtor2) * gr);
        }
      }

      let d_U_RTOG = 0;
      if (V_RTOG_final > 0) {
        const t_rtog_arr = Math.max(0.1, (appCycle * V_RTOG_final) / vRtSafe);
        const t_blk = Math.max(0, appCycle - t_rtog_arr);
        const g_rtog_eff = Math.max(0.1, g_THOG - (t_blk * v_TH_SR_final) / Math.max(1, params.baseSaturationS0 * app.fG * f_w_SR));
        const gr = Math.min(1, g_rtog_eff / t_rtog_arr);
        const x_sr = safeDiv(v_TH_SR_final + V_RTOG_final, (g_THOG / appCycle) * srSat, 0);
        d_U_RTOG = (0.5 * t_rtog_arr * Math.pow(1 - gr, 2)) / (1 - Math.min(1, x_sr) * gr);
      }

      let d_U_THOG = 0;
      if (v_TH_SR_final > 0) {
        const x_sr = safeDiv(v_TH_SR_final + V_RTOG_final, (g_THOG / appCycle) * srSat, 0);
        const gr_th = g_THOG / appCycle;
        const base_d1_th = (0.5 * appCycle * Math.pow(1 - gr_th, 2)) / (1 - Math.min(1, x_sr) * gr_th);
        const t_rtog_arr = Math.max(0.1, (appCycle * V_RTOG_final) / vRtSafe);
        let d_rtog_base = 0;
        if (t_rtog_arr > g_THOG) {
          const gr_sub = g_THOG / t_rtog_arr;
          d_rtog_base = (0.5 * t_rtog_arr * Math.pow(1 - gr_sub, 2)) / (1 - Math.min(1, x_sr) * gr_sub);
        }
        d_U_THOG = base_d1_th - (V_RTOG_final * (d_U_RTOG - d_rtog_base)) / Math.max(1, v_TH_SR_final);
      }

      const d_U_RT =
        vPce.rt <= 0 ? 0 : (V_RTOR1 * d_U_RTOR1 + V_RTOR2 * d_U_RTOR2 + V_RTOG_final * d_U_RTOG) / vPce.rt;

      const sharedRightTurn = {
        hasSharedRightTurn: countSR > 0,
        countTH,
        iterations,
        V_RTOG: V_RTOG_final,
        v_TH_SR: v_TH_SR_final,
        v_RT_before_TH,
        V_RTOR1,
        V_RTOR2,
        c_pce_THOG,
        c_pce_RTOG,
        c_pce_RTOR1,
        c_pce_RTOR2,
        d_U_RTOR1,
        d_U_RTOR2,
        d_U_RTOG,
        d_U_THOG,
        d_U_RT,
      };

      // ------------------------------------------------------------------------
      // [3단계] 잠재평형 초기해 (101~103행) & 비음조건 판정/최종해 (104~107행)
      // ------------------------------------------------------------------------
      const isLT2_Shared2_TH3_SR1 = countLT === 2 && laneNames[1] === '좌·직' && countTH === 3 && countSR === 1;
      const isLT2_Shared2_TH2plus = countLT === 2 && countTH >= 2 && laneNames[1] === '좌·직';

      const initLT = Array(7).fill(0);
      const initTH = Array(7).fill(0);
      const initRT = Array(7).fill(0);

      for (let li = 0; li < 7; li++) {
        const n = laneNames[li];
        // 101행: 초기 좌회전
        if (li === 0 && isLT2_Shared2_TH3_SR1) {
          initLT[0] =
            ((vPce.th + (E_eq_LT[1] * vPce.lt) / E_eq_TH[1] + (E_eq_RT_SR * V_RTOG_final) / E_eq_TH_SR) /
              ((1 + E_eq_LT[1] / E_eq_LT[0]) / E_eq_TH[1] + 1 / E_eq_TH[2] + 1 / E_eq_TH_SR)) /
            E_eq_LT[0];
        } else if (li === 0 && isLT2_Shared2_TH2plus) {
          initLT[0] =
            ((E_eq_LT[1] * vPce.lt + E_eq_TH[1] * vPce.th) * E_eq_TH[2]) /
            ((E_eq_LT[0] + E_eq_LT[1]) * (E_eq_TH[1] + E_eq_TH[2]) - E_eq_LT[1] * E_eq_TH[2]);
        } else if (li === 1 && isLT2_Shared2_TH2plus) {
          initLT[1] = vPce.lt - initLT[0];
        } else if (n.includes('좌')) {
          initLT[li] = safeDiv(vPce.lt, countLT, 0);
        }

        // 102행: 초기 직진
        const stdTH = !n.includes('직')
          ? 0
          : n === '직·우'
          ? v_TH_SR_final
          : countSR === 1
          ? safeDiv(vPce.th - v_TH_SR_final, Math.max(1, countTH - 1), 0)
          : safeDiv(vPce.th, countTH, 0);

        if (li === 1 && isLT2_Shared2_TH3_SR1) {
          initTH[1] =
            ((vPce.th + (E_eq_LT[1] * vPce.lt) / E_eq_TH[1] + (E_eq_RT_SR * V_RTOG_final) / E_eq_TH_SR) /
              ((1 + E_eq_LT[1] / E_eq_LT[0]) / E_eq_TH[1] + 1 / E_eq_TH[2] + 1 / E_eq_TH_SR) -
              E_eq_LT[1] * initLT[1]) /
            E_eq_TH[1];
        } else if (li === 1 && isLT2_Shared2_TH2plus) {
          initTH[1] =
            vPce.th -
            ((E_eq_LT[1] * vPce.lt + E_eq_TH[1] * vPce.th) * E_eq_LT[0]) /
              ((E_eq_LT[0] + E_eq_LT[1]) * (E_eq_TH[1] + E_eq_TH[2]) - E_eq_LT[1] * E_eq_TH[2]);
        } else if (li === 2 && isLT2_Shared2_TH3_SR1) {
          initTH[2] =
            ((vPce.th + (E_eq_LT[1] * vPce.lt) / E_eq_TH[1] + (E_eq_RT_SR * V_RTOG_final) / E_eq_TH_SR) /
              ((1 + E_eq_LT[1] / E_eq_LT[0]) / E_eq_TH[1] + 1 / E_eq_TH[2] + 1 / E_eq_TH_SR)) /
            E_eq_TH[2];
        } else if (li === 2 && isLT2_Shared2_TH2plus) {
          initTH[2] = vPce.th - initTH[1];
        } else {
          initTH[li] = stdTH;
        }

        // 103행: 초기 우회전
        initRT[li] = n.includes('우') ? safeDiv(vPce.rt, countRT, 0) : 0;
      }

      const minInit = Math.min(...initLT, ...initTH);
      const nonNegativityOk = minInit >= 0;
      const nonNegativityMsg = nonNegativityOk
        ? '비음조건 만족 (재구성 불필요)'
        : '비음조건 위배 → 공용차로 음수 방향 0으로 재구성';

      // 105~107행: 최종 차로 수요교통량
      const finalLT = [...initLT];
      const finalTH = [...initTH];
      const finalRT = [...initRT];

      if (isLT2_Shared2_TH2plus) {
        if (initLT[1] < 0) {
          finalLT[0] = vPce.lt;
          finalLT[1] = 0;
          const remTH = countSR === 1 ? vPce.th - v_TH_SR_final : vPce.th;
          finalTH[1] = (remTH * E_eq_TH[2]) / (E_eq_TH[1] + E_eq_TH[2]);
          finalTH[2] = (remTH * E_eq_TH[1]) / (E_eq_TH[1] + E_eq_TH[2]);
        } else if (initTH[1] < 0) {
          finalLT[0] = (vPce.lt * E_eq_LT[1]) / (E_eq_LT[0] + E_eq_LT[1]);
          finalLT[1] = (vPce.lt * E_eq_LT[0]) / (E_eq_LT[0] + E_eq_LT[1]);
          finalTH[1] = 0;
          finalTH[2] = vPce.th;
        }
      }

      // ------------------------------------------------------------------------
      // [보조연산 9] 유턴(UT) 이동류 유효신호시간 · 대기공간 · 차로 수요 (159~164행)
      // ------------------------------------------------------------------------
      const noUTurnFacility = !signs.uTurnAllowed && !app.channelization.hasUTurnBay && countUT === 0;
      const g_UTOG =
        !app.isActive || noUTurnFacility || signs.uTurnTiming === '보행신호시' ? 0 : g_LTOG;
      const g_UTOR =
        !app.isActive ||
        noUTurnFacility ||
        !(signs.uTurnTiming === '보행신호시' || signs.uTurnTiming === '좌회전시·보행신호시') ||
        !sig.hasPedSignal ||
        G_ped <= 0
          ? 0
          : Math.max(0, G_ped - params.startLossLs + params.extensionE);
      const g_UTPM =
        !app.isActive || noUTurnFacility || signs.uTurnTiming === '보행신호시' || !signs.permissiveLeftTurn
          ? 0
          : g_LTPM;
      const S_SU_LT = app.channelization.hasUTurnBay ? app.channelization.uTurnBayLength / 7.0 : 0;

      // 164행: 차로별 유턴 수요교통량 v_UT,i
      const finalUT = laneNames.map((n, li) => {
        if (!app.isActive || n === '-') return 0;
        if (countUT > 0) {
          return n.includes('유') ? safeDiv(vPce.u, countUT, 0) : 0;
        }
        if (li === 0 && (signs.uTurnAllowed || app.channelization.hasUTurnBay) && vPce.u > 0) {
          return vPce.u;
        }
        return 0;
      });

      const sumLTInUTLanes = laneNames.reduce((s, n, li) => (n.includes('유') ? s + finalLT[li] : s), 0);
      const V_UTOG =
        !app.isActive || vPce.u <= 0
          ? 0
          : g_UTOR <= 0
          ? vPce.u
          : vPce.u * Math.max(0, 1 - (S_SU_LT + 1) / Math.max(0.01, (appCycle / 3600) * Math.max(0.01, sumLTInUTLanes)));

      const uTurn = {
        g_UTOG,
        g_UTOR,
        g_UTPM,
        S_SU_LT,
        V_UTOG,
        v_UT_lane: finalUT,
      };

      // ------------------------------------------------------------------------
      // [3단계 마무리] 차로별 수요 합계, 실질적 차로이용, 차로군 소속 (108~110행)
      // ------------------------------------------------------------------------
      const v_pce_lane = laneNames.map((n, li) => (n === '-' ? 0 : finalLT[li] + finalTH[li] + finalRT[li] + finalUT[li]));

      const actualLaneUse = laneNames.map((n, li) => {
        if (n === '-') return '-';
        const parts = [];
        if (finalUT[li] > 0) parts.push('유');
        if (finalLT[li] > 0) parts.push('좌');
        if (finalTH[li] > 0) parts.push('직');
        if (finalRT[li] > 0) parts.push('우');
        // 교통량이 0인 빈 차로라도 보정 차로구성의 형태는 보존
        return parts.length > 0 ? parts.join('·') : n;
      });

      const hasActualLT_TH = actualLaneUse.includes('좌·직');
      const hasActualTH_RT = actualLaneUse.includes('직·우');
      const laneGroups = actualLaneUse.map((u) => {
        if (u === '-') return '-';
        if (hasActualLT_TH && hasActualTH_RT && (u === '좌' || u === '좌·직' || u === '직' || u === '직·우')) {
          return '좌·직·우';
        }
        if (u === '우') return '우';
        if (hasActualLT_TH && (u === '좌' || u === '좌·직' || u === '직')) {
          return '좌·직';
        }
        return u;
      });

      // ------------------------------------------------------------------------
      // [4단계] 포화교통류율, 용량, 포화도, 평균균일지체 d1 (113~121행)
      // ------------------------------------------------------------------------
      const f_M = laneNames.map((n, li) => {
        if (v_pce_lane[li] <= 0) return 1;
        const ltFactor = n === '좌·직' && countLT >= 2 ? 1 : isProtectedOrLowOpp ? 1.08 : 1.05;
        const denom = finalLT[li] * ltFactor + finalTH[li] * 1 + finalRT[li] * params.eRT + finalUT[li] * 1.5;
        return safeDiv(v_pce_lane[li], denom, 1);
      });

      const s_pce = laneNames.map((n, li) => {
        if (n === '-') return 0;
        if (v_pce_lane[li] <= 0) {
          // 교통량 0이어도 기본 차로 포화류율 산출 (표시용)
          return params.baseSaturationS0 * app.fG * app.fW[li];
        }
        return params.baseSaturationS0 * app.fG * app.fW[li] * f_M[li];
      });

      const E_M_LTPM = !signs.permissiveLeftTurn
        ? 0
        : v_pce_O <= 0
        ? 1.53
        : (2200 * (1 - Math.exp((-v_pce_O * 2.5) / 3600))) /
          (v_pce_O * Math.exp((-v_pce_O * (N_TH_O === 1 ? 4.2 : 4.9)) / 3600));

      const c_pce = laneNames.map((n, li) => {
        if (n === '-') return 0;
        const vTot = v_pce_lane[li];
        const u = actualLaneUse[li];
        const satBase = params.baseSaturationS0 * app.fG * app.fW[li];
        const ltpmRate = satBase / Math.max(0.1, E_M_LTPM);
        const rtorRate = satBase / params.eRTOR;

        const capLT = (g_LTOG / appCycle) * s_pce[li] + (signs.permissiveLeftTurn ? (g_LTPM / appCycle) * ltpmRate : 0);
        const capTH = (g_THOG / appCycle) * s_pce[li];
        const capRT = ((g_RTOR1 + g_RTOR2) / appCycle) * rtorRate + (g_RTOG / appCycle) * s_pce[li];

        if (u === '유') {
          return ((g_UTOG + g_UTOR) / appCycle) * s_pce[li] + (g_UTPM > 0 ? (g_UTPM / appCycle) * ltpmRate : 0);
        }
        if (u === '유·좌') {
          const capUT_shared =
            ((g_UTOG + g_UTOR) / appCycle) * (satBase / 1.5) + (g_UTPM > 0 ? (g_UTPM / appCycle) * ltpmRate : 0);
          if (vTot <= 0) return capLT;
          return (finalUT[li] / vTot) * capUT_shared + (finalLT[li] / vTot) * capLT;
        }
        if (u === '직·우') {
          if (vTot <= 0) return capTH;
          return c_pce_THOG + c_pce_RTOG + c_pce_RTOR1 + c_pce_RTOR2;
        }
        if (u === '좌') return capLT;
        if (u === '직') return capTH;
        if (u === '우') return capRT;
        if (vTot <= 0) return capTH;
        return (finalLT[li] / vTot) * capLT + (finalTH[li] / vTot) * capTH + (finalRT[li] / vTot) * capRT;
      });

      const f_HV_lane = laneNames.map((_, li) => {
        if (v_pce_lane[li] <= 0) return 1;
        return safeDiv(
          finalUT[li] * fHV.u + finalLT[li] * fHV.lt + finalTH[li] * fHV.th + finalRT[li] * fHV.rt,
          v_pce_lane[li],
          1
        );
      });

      const c_actual = c_pce.map((c, li) => c * f_HV_lane[li]);
      const X_lane = v_pce_lane.map((v, li) => (v <= 0 ? 0 : safeDiv(v, c_pce[li], 0)));

      const g_eff_lane = actualLaneUse.map((u, li) => {
        if (v_pce_lane[li] <= 0) return 0;
        if (u === '유') return Math.min(appCycle * 0.95, g_UTOG + g_UTOR + g_UTPM);
        if (u === '유·좌') return Math.min(appCycle * 0.95, g_LTOG + g_UTOR + g_UTPM);
        if (u === '좌') return g_LTOG;
        if (u === '우') return Math.min(appCycle * 0.95, g_RTOR1 + g_RTOR2 + g_RTOG);
        return g_THOG;
      });

      // 121행: 차로별 평균균일지체 d_1,i
      const d1_lane = actualLaneUse.map((u, li) => {
        if (u === '직·우' && v_pce_lane[li] > 0) {
          return (v_TH_SR_final * d_U_THOG + vPce.rt * d_U_RT) / Math.max(0.01, v_TH_SR_final + vPce.rt);
        }
        const vTot = v_pce_lane[li];
        if (vTot <= 0) return 0;
        const satBase = params.baseSaturationS0 * app.fG * app.fW[li];

        if (u === '좌' && signs.permissiveLeftTurn) {
          const g_pm_win = Math.max(1, sig.leftTurnPhaseType === '후행좌회전' ? appCycle - G_LT - Y - params.extensionE : Y - params.extensionE + G);
          const cap_pm = (g_LTPM / appCycle) * (satBase / Math.max(0.1, E_M_LTPM));
          const v_pm_arr = (vTot * g_pm_win) / appCycle;
          const v_pm = Math.min(v_pm_arr, cap_pm);
          const v_og = Math.max(0, vTot - v_pm);

          let d_pm = 0;
          if (v_pm_arr <= cap_pm) {
            const gr = g_LTPM / g_pm_win;
            const x_pm = safeDiv(v_pm, cap_pm, 0);
            d_pm = (0.5 * g_pm_win * Math.pow(1 - gr, 2)) / (1 - Math.min(1, x_pm) * gr);
          } else {
            d_pm = 0.5 * ((g_pm_win - g_LTPM) + (g_pm_win - (appCycle * cap_pm) / vTot));
          }

          const c_og_win =
            v_pm_arr <= cap_pm
              ? Math.max(1, appCycle - g_pm_win)
              : Math.max(g_LTOG + 0.1, (appCycle * v_og) / vTot);
          const gr_og = g_LTOG / c_og_win;
          const x_og = safeDiv(v_og, (g_LTOG / appCycle) * s_pce[li], 0);
          const d_og = (0.5 * c_og_win * Math.pow(1 - gr_og, 2)) / (1 - Math.min(1, x_og) * gr_og);

          return (v_pm * d_pm + v_og * d_og) / vTot;
        }

        if (u === '우') {
          const rtorRateLane = satBase / params.eRTOR;
          const thr = safeDiv(rtorRateLane * g_RTOR2, Math.max(1, G_ped + g_RTOR2), 0);
          const v_r1_arr = (vTot * g_RTOR1) / appCycle;
          const c_r1 = (g_RTOR1 / appCycle) * rtorRateLane;
          const c_r2 = (g_RTOR2 / appCycle) * rtorRateLane;

          if (vTot <= thr) {
            const v_r2_arr = (vTot * (G_ped + g_RTOR2)) / appCycle;
            const v_rem = Math.max(0, vTot - v_r1_arr - v_r2_arr);
            const denomG = Math.max(1, G_ped + g_RTOR2 - 5);
            const gr = g_RTOR2 / denomG;
            const x_r2 = safeDiv(denomG * vTot, g_RTOR2 * rtorRateLane, 0);
            const d_r2 = 5 + (0.5 * denomG * Math.pow(1 - gr, 2)) / (1 - Math.min(1, x_r2) * gr);
            return (v_r1_arr * 5 + v_r2_arr * d_r2 + v_rem * 4) / vTot;
          }
          const v_g_rem = Math.max(0, vTot - (vTot <= c_r1 + c_r2 ? v_r1_arr : c_r1) - c_r2);
          const c_g_win = Math.max(g_RTOG + 0.1, (appCycle * v_g_rem) / vTot);
          const gr_g = g_RTOG / c_g_win;
          const x_g = safeDiv(v_g_rem, (g_RTOG / appCycle) * s_pce[li], 0);
          const d_g = Math.max(4, (0.5 * c_g_win * Math.pow(1 - gr_g, 2)) / (1 - Math.min(1, x_g) * gr_g));

          if (vTot <= c_r1 + c_r2) {
            const d_r2 = 0.5 * (G_ped + (c_g_win - g_RTOG));
            return (v_r1_arr * 5 + c_r2 * d_r2 + v_g_rem * d_g) / vTot;
          }
          const r1_rem = g_RTOR1 - (appCycle * c_r1) / vTot;
          const d_r1 = 0.5 * (5 + Math.max(5, r1_rem));
          const d_r2 = 0.5 * (r1_rem + G_ped + (c_g_win - g_RTOG));
          return (c_r1 * d_r1 + c_r2 * d_r2 + v_g_rem * d_g) / vTot;
        }

        return safeDiv(0.5 * appCycle * Math.pow(1 - g_eff_lane[li] / appCycle, 2), 1 - Math.min(1, X_lane[li]) * (g_eff_lane[li] / appCycle), 0);
      });

      // ------------------------------------------------------------------------
      // [5단계] 접근로 중간 합계(128~130행) → 차로군별 d2, d3, PF, d_i (124~127행)
      // ------------------------------------------------------------------------
      const totalDemand = app.isActive ? v_pce_lane.reduce((s, v) => s + v, 0) : 0;
      const totalCapacity = app.isActive ? c_actual.reduce((s, c) => s + c, 0) : 0;
      const totalCapacityPce = c_pce.reduce((s, c) => s + c, 0);
      const avgX = app.isActive ? safeDiv(totalDemand, totalCapacityPce, 0) : 0;

      // 차로군별 집계 맵
      const groupStats = {};
      for (let li = 0; li < 7; li++) {
        const gName = laneGroups[li];
        if (gName === '-') continue;
        if (!groupStats[gName]) {
          groupStats[gName] = { vSum: 0, cSum: 0, qBSum: 0, count: 0, laneIndices: [] };
        }
        groupStats[gName].vSum += v_pce_lane[li];
        groupStats[gName].cSum += c_pce[li];
        groupStats[gName].qBSum += app.lanes[li].initialQueue;
        groupStats[gName].count += 1;
        groupStats[gName].laneIndices.push(li);
      }

      const T = params.analysisPeriodT;
      const metaIsolated = !!(input.isolatedMode);
      const uSatOv = input.upstreamSat !== undefined && input.upstreamSat !== 'auto' && input.upstreamSat !== '' && Number.isFinite(Number(input.upstreamSat))
        ? Number(input.upstreamSat)
        : null;
      const Xu = metaIsolated ? 0 : (uSatOv !== null && uSatOv > 0 ? Math.min(1, uSatOv) : Math.min(1, avgX));
      const I_factor = Math.max(0.09, 1 - 0.91 * Math.pow(Xu, 2.68));

      const d2_lane = laneNames.map((_, li) => {
        if (v_pce_lane[li] <= 0) return 0;
        const gs = groupStats[laneGroups[li]];
        const x_grp = safeDiv(gs.vSum, gs.cSum, 0);
        const c_lane_grp = gs.cSum / Math.max(1, gs.count);
        if (actualLaneUse[li] === '우') {
          return 900 * T * ((x_grp - 1) + Math.abs(x_grp - 1));
        }
        return safeDiv(
          900 * T * ((x_grp - 1) + Math.sqrt(Math.pow(x_grp - 1, 2) + (4 * I_factor * x_grp) / Math.max(1e-6, c_lane_grp * T))),
          1,
          0
        );
      });

      const d3_lane = laneNames.map((_, li) => {
        if (v_pce_lane[li] <= 0) return 0;
        const gs = groupStats[laneGroups[li]];
        if (!gs || gs.qBSum <= 0) return 0;
        const x_grp = safeDiv(gs.vSum, gs.cSum, 0);
        const c_lane_grp = gs.cSum / Math.max(1, gs.count);
        const v_lane_grp = gs.vSum / Math.max(1, gs.count);
        if (x_grp >= 1) {
          return safeDiv((3600 * gs.qBSum) / c_lane_grp + 1800 * (x_grp - 1) * T, 1, 0);
        }
        const threshold = (1 - x_grp) * c_lane_grp * T;
        if (gs.qBSum < threshold) {
          return safeDiv((1800 * Math.pow(gs.qBSum, 2)) / (c_lane_grp * T * Math.max(0.01, c_lane_grp - v_lane_grp)), 1, 0);
        }
        return safeDiv((3600 * gs.qBSum) / c_lane_grp - 1800 * T * (1 - x_grp), 1, 0);
      });

      const PF_lane = laneNames.map((_, li) => {
        const vTot = v_pce_lane[li];
        if (vTot <= 0) return 1;
        const u = actualLaneUse[li];
        if (u === '우' || u === '유') return 1;
        const pG = app.arrivalRatePG;

        if ((u === '좌' || u === '유·좌') && (sig.leftTurnPhaseType === '선행좌회전' || sig.leftTurnPhaseType === '후행좌회전') && G_LT > 0) {
          const q_red = ((vTot * (appCycle / Math.max(1, appCycle - G))) * (1 - pG) / vTot) * (G_LT / appCycle);
          const v_red_rate = vTot * (appCycle / Math.max(1, appCycle - G)) * (1 - pG);
          const pf1 = safeDiv(
            (1 - q_red) * ((appCycle - G_LT) + (vTot * appCycle * (1 - q_red)) / Math.max(1, Math.max(vTot + 1, s_pce[li]) - v_red_rate)),
            (1 - G_LT / appCycle) * ((appCycle - G_LT) + (vTot * (appCycle - G_LT)) / Math.max(1, Math.max(vTot + 1, s_pce[li]) - vTot)),
            1
          );
          const dirSign = sig.leftTurnPhaseType === '후행좌회전' ? -1 : 1;
          const v_g_rate = vTot * (appCycle / Math.max(1, G)) * pG;
          const pf2 = safeDiv(
            0.5 * dirSign * ((v_g_rate - v_red_rate) / vTot) * (G / appCycle) * ((appCycle - G - G_LT) / Math.max(1, d1_lane[li])),
            1,
            0
          );
          return pf1 + pf2;
        }

        const v_g_rate = vTot * (appCycle / Math.max(1, G)) * pG;
        return safeDiv(
          (1 - pG) * ((appCycle - G) + (vTot * appCycle * (1 - pG)) / Math.max(1, Math.max(vTot + 1, s_pce[li]) - v_g_rate)),
          (1 - G / appCycle) * ((appCycle - G) + (vTot * (appCycle - G)) / Math.max(1, Math.max(vTot + 1, s_pce[li]) - vTot)),
          1
        );
      });

      const d_lane = laneNames.map((_, li) => {
        const vTot = v_pce_lane[li];
        if (vTot <= 0) return 0;
        const gs = groupStats[laneGroups[li]];
        const x_grp = safeDiv(gs.vSum, gs.cSum, 0);
        const c_lane_grp = gs.cSum / Math.max(1, gs.count);
        const v_lane_grp = gs.vSum / Math.max(1, gs.count);
        const pf_over = actualLaneUse[li] === '우' ? 1 : (1 - app.arrivalRatePG) / Math.max(0.01, 1 - g_eff_lane[li] / appCycle);

        if (gs.qBSum > 0) {
          if (x_grp >= 1) {
            return d1_lane[li] - d1_lane[li] * (1 - pf_over) * x_grp + d3_lane[li];
          }
          const t_clear = gs.qBSum / Math.max(0.01, c_lane_grp - v_lane_grp);
          if (t_clear < T) {
            const w1 = t_clear / T;
            return w1 * ((appCycle - g_eff_lane[li]) / 2 - (1 - PF_lane[li]) * d1_lane[li]) + (1 - w1) * (d1_lane[li] * PF_lane[li] + d2_lane[li]) + d3_lane[li];
          }
          return d1_lane[li] * PF_lane[li] + d3_lane[li];
        }

        if (X_lane[li] <= 1) {
          return d1_lane[li] * PF_lane[li] + d2_lane[li];
        }
        return d1_lane[li] - d1_lane[li] * (1 - pf_over) * X_lane[li] + d2_lane[li];
      });

      const weightedDelaySum = v_pce_lane.reduce((s, v, li) => s + v * d_lane[li], 0);
      const avgDelay = app.isActive ? safeDiv(weightedDelaySum, totalDemand, 0) : 0;
      const los = app.isActive ? getLOS(avgDelay, false) : '-';

      return {
        id: app.id,
        appKey: app.appKey,
        name: app.name,
        isActive: app.isActive,
        status: app.isActive ? '활성' : '비활성',
        opposingApproachId: app.opposingApproachId,
        opposingLanesAuto,
        opposingLanesOverride: app.opposingLanesOverride,
        opposingLanes,
        laneValidation: app.laneValidation,
        groupStats,
        step1: app.step1,
        step2,
        step3: {
          fG: app.fG,
          fW: app.fW,
          E_eq_LT,
          E_eq_TH,
          initLT,
          initTH,
          initRT,
          nonNegativityOk,
          nonNegativityMsg,
          finalLT,
          finalTH,
          finalRT,
          finalUT,
          v_pce_lane,
          actualLaneUse,
          laneGroups,
        },
        step4: {
          f_M,
          s_pce,
          E_M_LTPM,
          c_pce,
          f_HV_lane,
          c_actual,
          X_lane,
          g_eff_lane,
          d1_lane,
        },
        step5: {
          I_factor,
          d2_lane,
          d3_lane,
          PF_lane,
          d_lane,
          totalDemand,
          totalCapacity,
          totalCapacityPce,
          avgX,
          avgDelay,
          los,
        },
        sharedRightTurn,
        uTurn,
      };
    });

    // --------------------------------------------------------------------------
    // [교차로 전체 종합]
    // --------------------------------------------------------------------------
    const activeAnalyzed = analyzedApproaches.filter(a => a.isActive);
    const totalIntersectionDemand = activeAnalyzed.reduce((s, a) => s + a.step5.totalDemand, 0);
    const totalIntersectionWeightedDelay = activeAnalyzed.reduce(
      (s, a) => s + a.step5.totalDemand * a.step5.avgDelay,
      0
    );
    const intersectionAvgDelay = safeDiv(totalIntersectionWeightedDelay, totalIntersectionDemand, 0);
    const intersectionLOS = getLOS(intersectionAvgDelay, true);

    return {
      intersectionMeta: {
        name: input.name || '신호교차로 분석',
        numApproaches,
        intersectionType: getIntersectionTypeName(numApproaches),
      },
      params,
      signalPlan,
      approaches: analyzedApproaches,
      summary: {
        totalDemand: totalIntersectionDemand,
        avgDelay: intersectionAvgDelay,
        los: intersectionLOS,
      },
    };
  }

  const api = {
    DEFAULT_PARAMS,
    LEFT_TURN_PHASE_TYPES,
    UTURN_TIMING_OPTIONS,
    YES_NO_OPTIONS,
    getIntersectionTypeName,
    getLOS,
    getAllowedLaneMovements,
    validateApproachLanes,
    createDefaultInput,
    analyzeSignalizedIntersection,
  };

  root.KHCM2026 = api;
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  }
})(typeof window !== 'undefined' ? window : globalThis);
