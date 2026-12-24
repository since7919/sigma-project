/**
 * ==============================================================================
 * SIGMA_SIM - KHCM 2026 Signalized Intersection Analysis Module
 * (한국도로용량편람 2026 신호교차로 용량 및 서비스수준 분석 모듈)
 * 
 * @file khcm_analysis.js
 * @description 
 * - 북동남서 (North, East, South, West) 4개 접근로 도로·교통·신호조건 한눈에 통합 4열 표출
 * - 차로 진행방향 7x4 체크박스 매트릭스 및 도류화, 안전표지, 신호등 상세 사양 지원
 * - 2026 KHCM 차로군 분류, 포화교통류율(s), 용량(c), v/c, 지체도(d1, d2, d3), LOS A~F 산출
 * - 북·동·남·서 접근로별 및 교차로 종합 서비스수준(LOS) 실시간 평가 엔진
 * - 교차로 신호/현시 데이터 자동 연동 및 영구 캐시/저장
 * ==============================================================================
 */

(function () {
    'use strict';

    window.KHCM = window.KHCM || {};
    const KHCM = window.KHCM;

    // 접근로 정의: 운영통계(북(N)(남향), 동(E)(서향), 남(S)(북향), 서(W)(동향) + 대각 4지)와 순서·표기 완전 통일
    KHCM.BASE_APPROACHES = [
        { id: 'SB', optId: 'N',  optLabel: '북 (N)',  boundLabel: '남향',  name: '북 (N) (남향)',  shortName: '북 (N) (남향)',  icon: '⬇️' },
        { id: 'WB', optId: 'E',  optLabel: '동 (E)',  boundLabel: '서향',  name: '동 (E) (서향)',  shortName: '동 (E) (서향)',  icon: '⬅️' },
        { id: 'NB', optId: 'S',  optLabel: '남 (S)',  boundLabel: '북향',  name: '남 (S) (북향)',  shortName: '남 (S) (북향)',  icon: '⬆️' },
        { id: 'EB', optId: 'W',  optLabel: '서 (W)',  boundLabel: '동향',  name: '서 (W) (동향)',  shortName: '서 (W) (동향)',  icon: '➡️' }
    ];
    KHCM.DIAG_APPROACHES = [
        { id: 'SWB', optId: 'NE', optLabel: '북동 (NE)', boundLabel: '서남향', name: '북동 (NE) (서남향)', shortName: '북동 (NE) (서남향)', icon: '↙️' },
        { id: 'NWB', optId: 'SE', optLabel: '동남 (SE)', boundLabel: '서북향', name: '동남 (SE) (서북향)', shortName: '동남 (SE) (서북향)', icon: '↖️' },
        { id: 'NEB', optId: 'SW', optLabel: '서남 (SW)', boundLabel: '북동향', name: '서남 (SW) (북동향)', shortName: '서남 (SW) (북동향)', icon: '↗️' },
        { id: 'SEB', optId: 'NW', optLabel: '서북 (NW)', boundLabel: '동남향', name: '서북 (NW) (동남향)', shortName: '서북 (NW) (동남향)', icon: '↘️' }
    ];
    KHCM.APPROACHES = [...KHCM.BASE_APPROACHES, ...KHCM.DIAG_APPROACHES];

    const OPT_TO_KHCM_MAP = { N: 'SB', E: 'WB', S: 'NB', W: 'EB', NE: 'SWB', SE: 'NWB', SW: 'NEB', NW: 'SEB' };
    const KHCM_TO_OPT_DIR = {
        NB: 'S', EB: 'W', SB: 'N', WB: 'E',
        NEB: 'SW', SEB: 'NW', SWB: 'NE', NWB: 'SE'
    };

    function getOptDirActive(jid, dirId) {
        const optLeg = KHCM_TO_OPT_DIR[dirId];
        if (!optLeg) return false;
        const targetJid = jid || KHCM.currentJid || (typeof STATE !== 'undefined' ? STATE.activeJid : null);
        if ((typeof STATE === 'undefined' || !targetJid || STATE.activeJid === targetJid) && typeof window.isOptDirActive === 'function') {
            return !!window.isOptDirActive(optLeg);
        }
        const j = (typeof STATE !== 'undefined' && STATE.junctions && targetJid) ? STATE.junctions[targetJid] : null;
        if (j && j.optimizerState && j.optimizerState[optLeg]) {
            return !!j.optimizerState[optLeg].active;
        }
        return KHCM.BASE_APPROACHES.some(a => a.id === dirId);
    }

    KHCM.isApproachActive = function (jid, dirId, data) {
        const targetJid = jid || KHCM.currentJid;
        const jData = data || (targetJid ? KHCM.getJunctionData(targetJid) : null);
        const d = jData && jData[dirId];
        if (d && typeof d.activeOverride === 'boolean') {
            return d.activeOverride;
        }
        return getOptDirActive(targetJid, dirId);
    };

    KHCM.toggleApproachActive = function (dirId, checked) {
        const jid = KHCM.currentJid || (typeof STATE !== 'undefined' ? STATE.activeJid : null);
        if (!jid) return;
        const data = KHCM.getJunctionData(jid);
        if (!data || !data[dirId]) return;

        const optActive = getOptDirActive(jid, dirId);
        data[dirId].activeOverride = (!!checked === optActive) ? null : !!checked;
        KHCM.saveJunctionData(jid);
        KHCM.syncExpandedTabs(jid);
        if (typeof window.renderOptimizerStats === 'function') {
            window.renderOptimizerStats();
        }
    };

    KHCM.clearApproachOverride = function (dirId, opts) {
        const jid = (opts && opts.jid) || KHCM.currentJid || (typeof STATE !== 'undefined' ? STATE.activeJid : null);
        if (!jid) return;
        const data = KHCM.getJunctionData(jid);
        if (!data) return;

        if (dirId && data[dirId]) {
            data[dirId].activeOverride = null;
        } else if (!dirId) {
            KHCM.APPROACHES.forEach(app => {
                if (data[app.id]) data[app.id].activeOverride = null;
            });
        }
        KHCM.saveJunctionData(jid);
        if (opts && opts.syncTabs) {
            KHCM.syncExpandedTabs(jid);
        }
    };

    KHCM.isExpanded = function (jid) {
        if (typeof window.isOptStatsExpanded === 'function' && window.isOptStatsExpanded()) return true;
        if (typeof window.opt_statsExpanded === 'boolean' && window.opt_statsExpanded) return true;
        const targetJid = jid || KHCM.currentJid;
        const opt = (typeof STATE !== 'undefined' && STATE.junctions && targetJid && STATE.junctions[targetJid])
            ? STATE.junctions[targetJid].optimizerState
            : null;
        if (opt && ['NE', 'SE', 'SW', 'NW'].some(d => opt[d] && opt[d].active)) return true;
        return false;
    };

    KHCM.getActiveDirIds = function (jid) {
        return (KHCM.isExpanded(jid) ? KHCM.APPROACHES : KHCM.BASE_APPROACHES).map(a => a.id);
    };

    KHCM.getActiveIntersectionAppIds = function (jid) {
        const targetJid = jid || KHCM.currentJid;
        const jData = targetJid ? KHCM.getJunctionData(targetJid) : null;
        return KHCM.getActiveDirIds(targetJid).filter(id => KHCM.isApproachActive(targetJid, id, jData));
    };

    KHCM.hasOptCrosswalkLength = function (legOpt) {
        if (!legOpt) return false;
        const A = legOpt.A || {};
        const B = legOpt.B || {};
        return (Number(A.CW || 0) + Number(A.CW_L || 0) + Number(A.CW_D || 0)
            + Number(B.CW || 0) + Number(B.CW_L || 0) + Number(B.CW_D || 0)) > 0;
    };

    // 기본 접근로 데이터 팩토리
    KHCM.createDefaultApproachData = function (dirId) {
        const isEastOrWest = (dirId === 'EB' || dirId === 'WB');
        return {
            activeOverride: null,     // null: 운영통계 활성 여부 연동, true/false: KHCM 전용 수동 활성/비활성 오버라이드
            geom: {
                grade: 0.0,              // 접근경사 (%)
                crosswalk: false,         // 횡단보도 (있음: true, 없음: false; 운영통계 횡단보도 길이 연동)
                lanes: 3,                 // 차로수 (1~7)
                laneWidths: [3.0, 3.0, 3.0, 3.0, 3.0, 3.0, 3.0], // 1~7차로 차로폭 (m)
                // 1~7차로 진행방향 (유턴 u, 좌회전 l, 직진 t, 우회전 r)
                movements: [
                    { u: false, l: true,  t: false, r: false }, // 1차로: 좌
                    { u: false, l: false, t: true,  r: false }, // 2차로: 직
                    { u: false, l: false, t: true,  r: true  }, // 3차로: 직우
                    { u: false, l: false, t: false, r: false }, // 4차로
                    { u: false, l: false, t: false, r: false }, // 5차로
                    { u: false, l: false, t: false, r: false }, // 6차로
                    { u: false, l: false, t: false, r: false }  // 7차로
                ],
                uTurnPocketLength: 0,     // (유·좌 공용차로) 유턴가능구간 길이 (m)
                channelization: {
                    uTurnAuxEnabled: false,  // 유턴 부가차로 설치 여부
                    uTurnAuxLength: 0,       // 유턴 부가차로 길이 (m)
                    rightTurnAuxEnabled: false, // 우회전 부가차로 설치 여부
                    rightTurnAuxLanes: 0,    // 우회전 부가차로 차로수
                    rightTurnAuxLength: 0,   // 우회전 부가차로 길이 (m)
                    hasIsland: false,        // 교통섬
                    islandPocketLength: 0    // 대기공간길이 (m)
                },
                opposing: {
                    curveRadius: 0,          // 곡선반경 (m)
                    opposingLanes: 2         // 대향차로수
                }
            },
            traffic: {
                phf: 1.0,                 // 첨두시간계수
                volumes: {
                    car:   { u: 0, l: isEastOrWest ? 150 : 120, t: isEastOrWest ? 250 : 200, r: isEastOrWest ? 200 : 150 },
                    heavy: { u: 0, l: isEastOrWest ? 25 : 15,   t: isEastOrWest ? 50 : 30,   r: isEastOrWest ? 30 : 20   }
                },
                pGreen: (dirId === 'WB') ? 0.40 : 0.27, // 녹색신호 도착률 (P_G)
                initialQueue: [0, 0, 0, 0, 0, 0, 0]    // 초기대기행렬 (승용차 대수)
            },
            signal: {
                signalHeadType: '4color', // '4color' | '3color' | 'other'
                threeColorDetail: {
                    circleGreen: false,   // 원형 녹색등
                    arrowGreen: false     // 화살표 녹색등
                },
                pedSignal: true,          // 보행자신호등
                rightSignal: false,       // 우회전신호등
                uTurnAllowed: false,      // 유턴 허용
                uTurnCondition: {
                    onLeftTurn: false,    // 좌회전시
                    onPedSignal: false    // 보행신호시
                },
                safetySigns: {
                    noLeftTurn: false,       // 좌회전 금지
                    unprotectedLeft: false,  // 비보호 좌회전 허용
                    noRightTurn: false,      // 우회전 금지
                    noRightOnRed: false      // 적신호시 우회전금지
                },
                // 신호시간 및 현시순서 파라미터 (교차로에서 동기화 가능)
                cycle: 100,               // 주기 C (초)
                phaseSeq: isEastOrWest ? 'lead' : 'simultaneous', // 'lead' | 'lag' | 'overlap_lead' | 'overlap_lag' | 'simultaneous'
                timing: {
                    G: isEastOrWest ? 27 : 22,    // 직진 녹색신호시간 (초)
                    G_LT: isEastOrWest ? 17 : 22, // 좌회전 녹색신호시간 (초)
                    Y: 3,                         // 황색시간 (초)
                    allRed: 0,                    // 전적색시간 (초)
                    G_ped: 20,                    // 상충 보행녹색시간 (초)
                    R1: 0,                        // 보행전 적색시간 (초)
                    R2: 0,                        // 보행후 적색시간 (초)
                    G_RT: 0                       // 우회전 전용신호시간 (초)
                },
                greenTime: { u: 20, l: 25, t: 35, r: 35 },
                yellowTime: 3,
                allRedTime: 0
            }
        };
    };

    KHCM.createDefaultMeta = function () {
        return {
            analysisPeriod: 0.25, // 분석기간 T (시간, 기본 15분)
            analysisHour: 8,      // 분석시간 (0~24시, 기본 08시)
            analysisDayIdx: -1,   // 일계획 (-1: 주간계획 자동, 0~9: 특정 일계획)
            activeTodInfo: null,  // 선택 시간에 매핑된 TOD 요약
            cycle: 100,           // 교차로 신호주기 C (초)
            upstreamSat: 0,       // 상류 교차로 유입포화도 Xu (0: 독립교차로 I=1.0)
            activePreset: '',     // 로드된 예제 ID
            phases: [
                { id: 1, active: true, label: '1현시', green: 17, yellow: 3, allRed: 0, pedGreen: 0, movs: [5, 1], pedMovs: [] },
                { id: 2, active: true, label: '2현시', green: 27, yellow: 3, allRed: 0, pedGreen: 20, movs: [2, 6], pedMovs: [102, 106] },
                { id: 3, active: true, label: '3현시', green: 22, yellow: 3, allRed: 0, pedGreen: 20, movs: [3, 8], pedMovs: [108] },
                { id: 4, active: true, label: '4현시', green: 22, yellow: 3, allRed: 0, pedGreen: 20, movs: [7, 4], pedMovs: [104] }
            ]
        };
    };

    /** 하위 호환 스키마 보정 */
    function ensureDataSchema(jData) {
        if (!jData) return jData;
        if (!jData._meta) jData._meta = KHCM.createDefaultMeta();
        if (jData._meta.analysisPeriod === undefined) jData._meta.analysisPeriod = 0.25;
        if (jData._meta.analysisHour === undefined) jData._meta.analysisHour = 8;
        if (jData._meta.analysisDayIdx === undefined) jData._meta.analysisDayIdx = -1;
        if (jData._meta.cycle === undefined) jData._meta.cycle = 100;
        if (jData._meta.upstreamSat === undefined) jData._meta.upstreamSat = 0;

        KHCM.APPROACHES.forEach(app => {
            if (!jData[app.id]) jData[app.id] = KHCM.createDefaultApproachData(app.id);
            const d = jData[app.id];
            const def = KHCM.createDefaultApproachData(app.id);
            if (d.activeOverride !== true && d.activeOverride !== false) d.activeOverride = null;
            d.geom = Object.assign({}, def.geom, d.geom);
            if (!Array.isArray(d.geom.laneWidths) || d.geom.laneWidths.length < 7) {
                d.geom.laneWidths = Array.from({ length: 7 }, (_, i) => {
                    const v = d.geom.laneWidths && parseFloat(d.geom.laneWidths[i]);
                    return (!Number.isNaN(v) && v > 0) ? Math.round(v * 10) / 10 : 3.0;
                });
            }
            d.geom.channelization = Object.assign({}, def.geom.channelization, d.geom.channelization);
            if (d.geom.channelization.uTurnAuxLength > 0 && d.geom.channelization.uTurnAuxEnabled === undefined) {
                d.geom.channelization.uTurnAuxEnabled = true;
            }
            if ((d.geom.channelization.rightTurnAuxLanes > 0 || d.geom.channelization.rightTurnAuxLength > 0) && d.geom.channelization.rightTurnAuxEnabled === undefined) {
                d.geom.channelization.rightTurnAuxEnabled = true;
            }
            d.geom.opposing = Object.assign({}, def.geom.opposing, d.geom.opposing);
            d.traffic = Object.assign({}, def.traffic, d.traffic);
            d.signal = Object.assign({}, def.signal, d.signal);
            d.signal.timing = Object.assign({}, def.signal.timing, d.signal.timing);
            if (!d.signal.phaseSeq) d.signal.phaseSeq = def.signal.phaseSeq;
            // greenTime <-> timing 동기 유지
            if (d.signal.timing.G === undefined && d.signal.greenTime) d.signal.timing.G = d.signal.greenTime.t || 25;
            if (d.signal.timing.G_LT === undefined && d.signal.greenTime) d.signal.timing.G_LT = d.signal.greenTime.l || 20;
        });
        return jData;
    }

    // 상태 저장소
    KHCM.dataStore = {}; // { [jid]: { _meta: {...}, NB: {...}, EB: {...}, SB: {...}, WB: {...} } }
    KHCM.currentJid = null;

    /**
     * 교차로 데이터 가져오기 (메모리 -> STATE -> 로컬스토리지 -> 기본값)
     */
    KHCM.getJunctionData = function (jid) {
        if (!jid) return null;
        if (KHCM.dataStore[jid]) return ensureDataSchema(KHCM.dataStore[jid]);

        // 1. STATE.junctions 확인
        if (typeof STATE !== 'undefined' && STATE.junctions && STATE.junctions[jid] && STATE.junctions[jid].khcm) {
            KHCM.dataStore[jid] = ensureDataSchema(JSON.parse(JSON.stringify(STATE.junctions[jid].khcm)));
            return KHCM.dataStore[jid];
        }

        // 2. localStorage 확인
        try {
            const saved = localStorage.getItem(`sigma_khcm_${jid}`);
            if (saved) {
                KHCM.dataStore[jid] = ensureDataSchema(JSON.parse(saved));
                return KHCM.dataStore[jid];
            }
        } catch (e) {
            console.warn('[KHCM] LocalStorage read failed:', e);
        }

        // 3. 기본값 생성 (북, 동, 남, 서 + 대각 4개 접근로)
        const initial = { _meta: KHCM.createDefaultMeta() };
        KHCM.APPROACHES.forEach(app => {
            initial[app.id] = KHCM.createDefaultApproachData(app.id);
        });

        // 현재 교차로의 신호/기하 정보가 있으면 자동 반영
        KHCM.autoFillFromJunctionState(jid, initial);

        KHCM.dataStore[jid] = ensureDataSchema(initial);
        return KHCM.dataStore[jid];
    };

    /**
     * 선택된 분석시간(0시~24시)에 해당하는 유효 TOD 계획·스케줄·시그널맵을 해석합니다.
     */
    function resolveSignalContextForHour(j, hour, explicitDayIdx) {
        const clampedHour = Math.max(0, Math.min(24, parseInt(hour, 10) || 0));
        const tSec = (clampedHour >= 24) ? 86399 : (clampedHour * 3600);

        let useDayIdx = (typeof explicitDayIdx === 'number' && explicitDayIdx >= 0) ? explicitDayIdx : null;
        if (useDayIdx === null && typeof getSimContext === 'function') {
            useDayIdx = getSimContext(j, tSec).dayIdx;
        }
        if (useDayIdx === null) {
            useDayIdx = (typeof STATE !== 'undefined' && typeof STATE.currentGroupDayTypeIdx === 'number')
                ? STATE.currentGroupDayTypeIdx
                : 0;
        }

        const scheds = (typeof getLinkedSchedule === 'function' ? getLinkedSchedule(j, useDayIdx) : null)
            || (j.schedules && (j.schedules[useDayIdx] || j.schedules[0]))
            || [];
        const activeSlotIdx = (typeof findActiveSchedIdx === 'function') ? findActiveSchedIdx(scheds, tSec) : 0;
        const sch = scheds[activeSlotIdx] || scheds[0] || {};
        const targetPlanIdx = (sch && sch.h !== -1 && sch.idx > 0 && sch.idx <= 16)
            ? (sch.idx - 1)
            : activeSlotIdx;

        let todPlan = (typeof getEffectiveDayPlan === 'function')
            ? (getEffectiveDayPlan(j, useDayIdx, targetPlanIdx) || getEffectiveDayPlan(j, useDayIdx, activeSlotIdx))
            : null;
        if (!todPlan) {
            const dayPlans = (j.dayPlans && j.dayPlans[useDayIdx]) ? j.dayPlans[useDayIdx] : ((j.dayPlans && j.dayPlans[0]) || []);
            todPlan = dayPlans[targetPlanIdx] || dayPlans[activeSlotIdx] || dayPlans[0] || {};
        }
        const splitSum = (todPlan && Array.isArray(todPlan.splitA)) ? todPlan.splitA.reduce((a, b) => a + (Number(b) || 0), 0) : 0;
        if (splitSum === 0 && j.dayPlans && j.dayPlans[0]) {
            const firstNonEmpty = j.dayPlans[0].find(p => p && Array.isArray(p.splitA) && p.splitA.reduce((a, b) => a + (Number(b) || 0), 0) > 0);
            if (firstNonEmpty) todPlan = firstNonEmpty;
        }

        const smIdx = (typeof getEffectiveSignalMapIdx === 'function')
            ? getEffectiveSignalMapIdx(j, useDayIdx, targetPlanIdx)
            : ((j.dayPlanMapIds && j.dayPlanMapIds[useDayIdx] !== undefined) ? j.dayPlanMapIds[useDayIdx] : 0);
        const sm = (j.signalMaps && (j.signalMaps[smIdx] || j.signalMaps[0])) || null;

        return {
            hour: clampedHour,
            dayIdx: useDayIdx,
            slotIdx: activeSlotIdx,
            planIdx: targetPlanIdx,
            scheds,
            sch,
            todPlan: todPlan || {},
            sm,
            smIdx
        };
    }

    /**
     * 교차로 신호/차로 상태(STATE.junctions[jid])로부터 KHCM 파라미터 정밀 추출
     * - SIGMA OPT_DIRS(교차로 위치 방위: N/E/S/W) <-> 편람 접근로 진행방향(SB/WB/NB/EB) 반전 매핑 적용
     * - signalMaps + dayPlans + schedules 기반 현시별 G, G_LT, Y, allRed, G_ped, R1, R2 산출
     */
    KHCM.autoFillFromJunctionState = function (jid, targetData, options = {}) {
        if (typeof STATE === 'undefined' || !STATE.junctions || !STATE.junctions[jid]) return false;
        const j = STATE.junctions[jid];
        const data = ensureDataSchema(targetData || KHCM.getJunctionData(jid));
        if (!data) return false;

        const useHour = (options && typeof options.hour === 'number')
            ? options.hour
            : (typeof data._meta.analysisHour === 'number' ? data._meta.analysisHour : 8);
        const explicitDayIdx = (options && typeof options.dayIdx === 'number' && options.dayIdx >= 0)
            ? options.dayIdx
            : (typeof data._meta.analysisDayIdx === 'number' && data._meta.analysisDayIdx >= 0 ? data._meta.analysisDayIdx : null);

        // 1. 선택 시간(0~24시)에 맞는 TOD 분할시간(splitA/B) & SignalMap 추출
        const ctx = resolveSignalContextForHour(j, useHour, explicitDayIdx);
        const { todPlan, sch, sm } = ctx;
        const preserveGeometry = !!(options && options.preserveGeometry);

        let cycle = Number(todPlan.cycle || sch.cycle || j.cycle || 0);
        if (!cycle && Array.isArray(j.offset) && j.offset[0] && j.offset[0].cycle) {
            cycle = Number(j.offset[0].cycle);
        }

        // 3. 활성 현시(Phase) 구성 추출
        const parsedPhases = [];
        if (sm) {
            const splitA = Array.isArray(todPlan.splitA) ? todPlan.splitA : [];
            const splitB = Array.isArray(todPlan.splitB) ? todPlan.splitB : [];
            for (let p = 0; p < 8; p++) {
                const mA = Number((sm.movA && sm.movA[p]) || 0);
                const mB = Number((sm.movB && sm.movB[p]) || 0);
                const pA = Number((sm.pedMovA && sm.pedMovA[p]) || 0);
                const pB = Number((sm.pedMovB && sm.pedMovB[p]) || 0);
                const spA = Number(splitA[p] || 0);
                const spB = Number(splitB[p] || 0);
                const yA = Number((sm.yellowA && sm.yellowA[p]) || 0);
                const arA = Number((sm.allredA && sm.allredA[p]) || 0);
                const pedSec = Number((sm.pedA && sm.pedA[p]) || (sm.pedB && sm.pedB[p]) || 0);
                const phaseDur = Math.max(spA, spB);
                if (phaseDur > 0 || mA > 0 || mB > 0) {
                    const y = yA > 0 ? yA : 3;
                    const ar = arA > 0 ? arA : 0;
                    const gSec = Math.max(0, phaseDur > 0 ? (phaseDur - y - ar) : 0);
                    const movs = [];
                    if (mA > 0) movs.push(mA);
                    if (mB > 0 && mB !== mA) movs.push(mB);
                    const pedMovs = [];
                    if (pA > 0) pedMovs.push(pA);
                    if (pB > 0 && pB !== pA) pedMovs.push(pB);
                    parsedPhases.push({
                        id: p + 1,
                        active: true,
                        label: `${p + 1}현시`,
                        green: gSec,
                        yellow: y,
                        allRed: ar,
                        pedGreen: pedSec,
                        total: phaseDur,
                        movs,
                        pedMovs
                    });
                }
            }
        }

        const sumPhaseDur = parsedPhases.reduce((acc, ph) => acc + (ph.total || (ph.green + ph.yellow + ph.allRed)), 0);
        if (sumPhaseDur > 0) {
            cycle = sumPhaseDur;
            data._meta.phases = parsedPhases;
        }
        if (!cycle || cycle < 20) cycle = 100;
        data._meta.cycle = cycle;
        data._meta.analysisHour = ctx.hour;
        data._meta.activeTodInfo = {
            hour: ctx.hour,
            dayIdx: ctx.dayIdx,
            slotIdx: ctx.slotIdx,
            planIdx: ctx.planIdx,
            todNo: (sch && sch.idx) ? sch.idx : (ctx.planIdx + 1),
            startTime: (sch && sch.h !== undefined && sch.h !== -1)
                ? `${String(sch.h).padStart(2, '0')}:${String(sch.m || 0).padStart(2, '0')}`
                : '기본',
            cycle,
            phaseCount: parsedPhases.length || (data._meta.phases ? data._meta.phases.length : 0),
            mapIdx: ctx.smIdx
        };

        // 4. 접근로별 이동류 코드 매핑 (한국 표준 현시코드 + 대각 확장 매핑)
        const APP_SIG_MAP = {
            EB:  { th: 2,  lt: 5,  ltP: 35, rt: 22, ped: 104, optLeg: 'W' },
            WB:  { th: 6,  lt: 1,  ltP: 31, rt: 26, ped: 108, optLeg: 'E' },
            SB:  { th: 4,  lt: 7,  ltP: 37, rt: 24, ped: 106, optLeg: 'N' },
            NB:  { th: 8,  lt: 3,  ltP: 33, rt: 28, ped: 102, optLeg: 'S' },
            NEB: { th: 10, lt: 13, ltP: -1, rt: -1, ped: -1,  optLeg: 'SW' },
            SEB: { th: 12, lt: 15, ltP: -1, rt: -1, ped: -1,  optLeg: 'NW' },
            SWB: { th: 14, lt: 9,  ltP: -1, rt: -1, ped: -1,  optLeg: 'NE' },
            NWB: { th: 16, lt: 11, ltP: -1, rt: -1, ped: -1,  optLeg: 'SE' }
        };

        // 5. 접근로별 신호시간(G, G_LT, Y, allRed, G_ped, R1, R2, phaseSeq) 및 optimizerState 기하구조 반영
        const phases = (parsedPhases.length > 0) ? parsedPhases : (data._meta.phases || []);
        const opt = j.optimizerState || {};

        KHCM.APPROACHES.forEach(app => {
            const appData = data[app.id];
            const spec = APP_SIG_MAP[app.id];

            // 5-1. 신호계획 -> 접근로 유효신호 원천 추출
            let G = 0, G_LT = 0, Y = 3, allRed = 0, G_ped = 0, R1 = 0, R2 = 0;
            let thIdxs = [], ltIdxs = [], pedIdxs = [], hasPermissiveCode = false;

            phases.forEach((ph, idx) => {
                const dur = ph.total || (ph.green + ph.yellow + ph.allRed);
                const hasTh = ph.movs.includes(spec.th);
                const hasLt = ph.movs.includes(spec.lt);
                const hasLtP = ph.movs.includes(spec.ltP);
                const hasPed = ph.pedMovs.includes(spec.ped);

                if (hasTh) {
                    G += ph.green;
                    Y = ph.yellow;
                    allRed = ph.allRed;
                    thIdxs.push(idx);
                }
                if (hasLt) {
                    G_LT += ph.green;
                    ltIdxs.push(idx);
                }
                if (hasLtP) hasPermissiveCode = true;
                if (hasPed) {
                    G_ped += (ph.pedGreen > 0 ? ph.pedGreen : ph.green);
                    pedIdxs.push(idx);
                }
            });

            if (G > 0 && phases.length > 0) {
                // 현시순서 판정
                let phaseSeq = 'lead';
                const overlap = thIdxs.some(i => ltIdxs.includes(i));
                if (ltIdxs.length === 0) {
                    phaseSeq = 'lead';
                } else if (overlap && thIdxs.length === ltIdxs.length) {
                    phaseSeq = 'simultaneous';
                } else if (overlap) {
                    const firstLt = ltIdxs[0], firstTh = thIdxs[0];
                    phaseSeq = (firstLt <= firstTh) ? 'overlap_lead' : 'overlap_lag';
                } else {
                    const firstLt = ltIdxs[0], firstTh = thIdxs[0];
                    phaseSeq = (firstLt < firstTh) ? 'lead' : 'lag';
                }

                // R1, R2 (마지막 직진 황색 직후부터 보행 시작 전까지 = R1, 보행 종료 후 다음 직진 시작까지 = R2)
                if (thIdxs.length > 0 && pedIdxs.length > 0) {
                    const lastThEndIdx = thIdxs[thIdxs.length - 1];
                    const firstThStartIdx = thIdxs[0];
                    const pedIdx = pedIdxs[0];
                    const n = phases.length;

                    let cur = (lastThEndIdx + 1) % n;
                    while (cur !== pedIdx) {
                        R1 += (phases[cur].total || (phases[cur].green + phases[cur].yellow + phases[cur].allRed));
                        cur = (cur + 1) % n;
                    }
                    // 보행 현시 내 보행녹색 이후 잔여시간 + 보행종료 후 다음 직진현시 전까지
                    const pedPh = phases[pedIdx];
                    const pedDur = pedPh.total || (pedPh.green + pedPh.yellow + pedPh.allRed);
                    const pedAfterInSamePhase = Math.max(0, pedDur - G_ped);
                    let r2Sum = pedAfterInSamePhase;
                    let cur2 = (pedIdx + 1) % n;
                    while (cur2 !== firstThStartIdx) {
                        r2Sum += (phases[cur2].total || (phases[cur2].green + phases[cur2].yellow + phases[cur2].allRed));
                        cur2 = (cur2 + 1) % n;
                    }
                    R2 = r2Sum;
                }

                appData.signal.cycle = cycle;
                appData.signal.phaseSeq = phaseSeq;
                appData.signal.timing = {
                    G: G,
                    G_LT: G_LT > 0 ? G_LT : G,
                    Y: Y,
                    allRed: allRed,
                    G_ped: G_ped,
                    R1: R1,
                    R2: R2,
                    G_RT: 0
                };
                appData.signal.greenTime = { u: G_LT || G, l: G_LT || G, t: G, r: G };
                appData.signal.yellowTime = Y;
                appData.signal.allRedTime = allRed;
                if (hasPermissiveCode) appData.signal.safetySigns.unprotectedLeft = true;
                if (phases.some(ph => ph.pedMovs && ph.pedMovs.length > 0)) {
                    appData.signal.pedSignal = (pedIdxs.length > 0 || G_ped > 0);
                }
                appData.traffic.pGreen = Number((G / cycle).toFixed(2));
            } else {
                appData.signal.cycle = cycle;
            }

            // 5-2. optimizerState(운영통계 기하구조/플래그) -> 접근로 차로구성·신호플래그 반영 (시간 변경 시 기하구조 보존)
            const legOpt = opt[spec.optLeg];
            if (legOpt && legOpt.active) {
                const A = legOpt.A || {};
                const B = legOpt.B || {};
                if (!preserveGeometry) {
                    const lm = legOpt.laneMatrix;
                    if (lm && Array.isArray(lm.movements) && lm.lanes > 0) {
                        appData.geom.lanes = Math.max(1, Math.min(7, parseInt(lm.lanes, 10) || 1));
                        for (let i = 0; i < 7; i++) {
                            const m = lm.movements[i] || {};
                            appData.geom.movements[i] = { u: !!m.u, l: !!m.l, t: !!m.t, r: !!m.r };
                        }
                        if (lm.channelization) {
                            appData.geom.channelization = Object.assign({}, appData.geom.channelization, lm.channelization);
                        }
                    } else {
                        const laneDefs = [];
                        const pushLanes = (cnt, def) => {
                            for (let k = 0; k < (Number(cnt) || 0); k++) {
                                if (laneDefs.length < 7) laneDefs.push(def);
                            }
                        };
                        // 좌측(안쪽) -> 우측(바깥쪽) 순 배치: U, LU, L, LT, T, TR, R, R_D
                        pushLanes((A.U || 0) + (B.U || 0), { u: true, l: false, t: false, r: false });
                        pushLanes((A.LU || 0) + (B.LU || 0), { u: true, l: true, t: false, r: false });
                        pushLanes((A.L || 0) + (B.L || 0), { u: false, l: true, t: false, r: false });
                        pushLanes((A.LT || 0) + (B.LT || 0), { u: false, l: true, t: true, r: false });
                        pushLanes((A.T || 0) + (B.T || 0), { u: false, l: false, t: true, r: false });
                        pushLanes((A.TR || 0) + (B.TR || 0), { u: false, l: false, t: true, r: true });
                        pushLanes((A.R || 0) + (B.R || 0), { u: false, l: false, t: false, r: true });
                        const rAuxCount = (Number(A.R_D || 0) + Number(B.R_D || 0));
                        pushLanes(rAuxCount, { u: false, l: false, t: false, r: true });

                        if (laneDefs.length > 0) {
                            appData.geom.lanes = laneDefs.length;
                            for (let i = 0; i < 7; i++) {
                                appData.geom.movements[i] = laneDefs[i] || { u: false, l: false, t: false, r: false };
                            }
                        }
                        if (rAuxCount > 0) {
                            appData.geom.channelization.rightTurnAuxEnabled = true;
                            appData.geom.channelization.rightTurnAuxLanes = rAuxCount;
                        }
                    }
                    if (legOpt.trafficIsland) appData.geom.channelization.hasIsland = true;
                    appData.geom.crosswalk = KHCM.hasOptCrosswalkLength(legOpt);
                }

                const lop = legOpt.op || {};
                if (lop.leftUnprot || lop.leftPplt) appData.signal.safetySigns.unprotectedLeft = true;
                if (lop.rightSig) appData.signal.rightSignal = true;
                if (lop.uTurnSig) appData.signal.uTurnAllowed = true;
            } else if (legOpt && !preserveGeometry) {
                appData.geom.crosswalk = KHCM.hasOptCrosswalkLength(legOpt);
            }
        });

        // 대향 직진 차로수 자동 추정 (NB<->SB, EB<->WB, NEB<->SWB, SEB<->NWB)
        if (!preserveGeometry) {
            const countThruLanes = (d) => d.geom.movements.slice(0, d.geom.lanes).filter(m => m && (m.t || m.l)).length || 1;
            data.NB.geom.opposing.opposingLanes = countThruLanes(data.SB);
            data.SB.geom.opposing.opposingLanes = countThruLanes(data.NB);
            data.EB.geom.opposing.opposingLanes = countThruLanes(data.WB);
            data.WB.geom.opposing.opposingLanes = countThruLanes(data.EB);
            if (data.NEB && data.SWB) {
                data.NEB.geom.opposing.opposingLanes = countThruLanes(data.SWB);
                data.SWB.geom.opposing.opposingLanes = countThruLanes(data.NEB);
            }
            if (data.SEB && data.NWB) {
                data.SEB.geom.opposing.opposingLanes = countThruLanes(data.NWB);
                data.NWB.geom.opposing.opposingLanes = countThruLanes(data.SEB);
            }
        }

        return true;
    };

    /**
     * 중첩 경로 값 설정 헬퍼
     */
    function setByPath(obj, path, value) {
        const parts = path.split('.');
        let cur = obj;
        for (let i = 0; i < parts.length - 1; i++) {
            if (!cur[parts[i]] || typeof cur[parts[i]] !== 'object') cur[parts[i]] = {};
            cur = cur[parts[i]];
        }
        cur[parts[parts.length - 1]] = value;
    }

    /**
     * 현재 활성 탭 재렌더링 (스크롤 위치 보존)
     */
    function rerenderActiveKhcmTab() {
        const jid = KHCM.currentJid;
        if (!jid) return;
        const activeTabEl = document.querySelector('.detail-tab-content.active');
        let tabName = 'khcm-signal';
        if (activeTabEl && activeTabEl.id && activeTabEl.id.startsWith('overlay-tab-khcm-')) {
            tabName = activeTabEl.id.replace('overlay-tab-', '');
        }
        const scrollTop = activeTabEl ? activeTabEl.scrollTop : 0;
        KHCM.renderTab(tabName, jid);
        if (activeTabEl) activeTabEl.scrollTop = scrollTop;
    }

    /**
     * 입력 필드 변경 핸들러
     */
    KHCM.updateField = function (dirId, path, value, shouldRerender) {
        const jid = KHCM.currentJid;
        if (!jid) return;
        const data = KHCM.getJunctionData(jid);
        if (!data || !data[dirId]) return;

        if (typeof value === 'number' && Number.isNaN(value)) value = 0;
        if (path === 'geom.lanes') {
            value = Math.max(1, Math.min(7, parseInt(value, 10) || 1));
            shouldRerender = true;
        }
        if (path === 'geom.channelization.uTurnAuxEnabled' && !value) {
            data[dirId].geom.channelization.uTurnAuxLength = 0;
            shouldRerender = true;
        }
        if (path === 'geom.channelization.rightTurnAuxEnabled' && !value) {
            data[dirId].geom.channelization.rightTurnAuxLanes = 0;
            data[dirId].geom.channelization.rightTurnAuxLength = 0;
            shouldRerender = true;
        }
        if (path === 'signal.uTurnAllowed' && !value) {
            data[dirId].signal.uTurnCondition.onLeftTurn = false;
            data[dirId].signal.uTurnCondition.onPedSignal = false;
            shouldRerender = true;
        }
        if ((path === 'signal.uTurnCondition.onLeftTurn' || path === 'signal.uTurnCondition.onPedSignal') && value) {
            data[dirId].signal.uTurnAllowed = true;
            shouldRerender = true;
        }
        if (path === 'signal.signalHeadType' || path === 'signal.rightSignal' || path.startsWith('geom.channelization.')) shouldRerender = true;

        setByPath(data[dirId], path, value);

        // timing <-> greenTime 동기
        if (path === 'signal.timing.G') data[dirId].signal.greenTime.t = value;
        if (path === 'signal.timing.G_LT') data[dirId].signal.greenTime.l = value;

        KHCM.saveJunctionData(jid);
        if (window.SigmaUX && window.SigmaUX.dirty) window.SigmaUX.dirty.mark('khcm', '신호교차로 분석');
        if (path.startsWith('geom.') && typeof window.syncKhcmApproachToOptimizer === 'function') {
            window.syncKhcmApproachToOptimizer(dirId, data[dirId]);
        }
        if (shouldRerender) {
            rerenderActiveKhcmTab();
        } else {
            KHCM.refreshReportOnly(jid);
        }
    };

    KHCM.updateArrayField = function (dirId, path, idx, value) {
        const jid = KHCM.currentJid;
        if (!jid) return;
        const data = KHCM.getJunctionData(jid);
        if (!data || !data[dirId]) return;

        const parts = path.split('.');
        let arr = data[dirId];
        for (const p of parts) arr = arr && arr[p];
        if (Array.isArray(arr)) {
            arr[idx] = (typeof value === 'number' && Number.isNaN(value)) ? 0 : value;
        }
        KHCM.saveJunctionData(jid);
        KHCM.refreshReportOnly(jid);
    };

    function sanitizeDecimalOneDigit(raw) {
        let s = String(raw || '').replace(/,/g, '.').replace(/[^0-9.]/g, '');
        const dotIdx = s.indexOf('.');
        if (dotIdx !== -1) {
            s = s.slice(0, dotIdx + 1) + s.slice(dotIdx + 1).replace(/\./g, '').slice(0, 1);
        }
        return s;
    }

    KHCM.sanitizeLaneWidthText = sanitizeDecimalOneDigit;

    KHCM.onLaneWidthInput = function (el, dirId, idx) {
        if (!el) return;
        const sanitized = sanitizeDecimalOneDigit(el.value);
        if (el.value !== sanitized) {
            el.value = sanitized;
        }
        if (!sanitized || sanitized.endsWith('.')) return;
        const parsed = parseFloat(sanitized);
        if (!Number.isNaN(parsed) && parsed >= 1.0 && parsed <= 10.0) {
            const rounded = Math.round(parsed * 10) / 10;
            KHCM.updateArrayField(dirId, 'geom.laneWidths', idx, rounded);
        }
    };

    KHCM.commitLaneWidthInput = function (el, dirId, idx) {
        if (!el) return;
        const sanitized = sanitizeDecimalOneDigit(el.value);
        let val = parseFloat(sanitized);
        if (Number.isNaN(val) || val <= 0) val = 3.0;
        val = Math.max(1.5, Math.min(10.0, Math.round(val * 10) / 10));
        el.value = val.toFixed(1);
        KHCM.updateArrayField(dirId, 'geom.laneWidths', idx, val);
    };

    KHCM.updateMovementBatch = function (dirId, changes) {
        const jid = KHCM.currentJid;
        if (!jid) return;
        const data = KHCM.getJunctionData(jid);
        if (!data || !data[dirId] || !Array.isArray(changes)) return;

        changes.forEach(c => {
            if (data[dirId].geom.movements[c.laneIdx] && c.movKey) {
                data[dirId].geom.movements[c.laneIdx][c.movKey] = !!c.checked;
            }
        });
        if (changes.some(c => c.movKey === 't')) {
            const movs = data[dirId].geom.movements;
            let lastThroughIdx = -1;
            for (let i = 0; i < movs.length; i++) {
                if (movs[i] && movs[i].t) lastThroughIdx = i;
            }
            if (lastThroughIdx !== -1) {
                for (let i = 0; i < movs.length; i++) {
                    if (movs[i]) movs[i].r = (i === lastThroughIdx);
                }
            }
        }
        const activeCount = data[dirId].geom.movements.filter(m => m && (m.u || m.l || m.t || m.r)).length;
        const prevLanes = data[dirId].geom.lanes;
        data[dirId].geom.lanes = Math.max(1, activeCount);

        KHCM.saveJunctionData(jid);
        if (typeof window.syncKhcmApproachToOptimizer === 'function') {
            window.syncKhcmApproachToOptimizer(dirId, data[dirId]);
        }
        rerenderActiveKhcmTab();
    };

    KHCM.updateMovementMatrix = function (dirId, laneIdx, movKey, checked) {
        KHCM.updateMovementBatch(dirId, [{ laneIdx, movKey, checked }]);
    };

    KHCM.updateMetaField = function (path, value, shouldRerender) {
        const jid = KHCM.currentJid;
        if (!jid) return;
        const data = KHCM.getJunctionData(jid);
        if (!data || !data._meta) return;

        if (typeof value === 'number' && Number.isNaN(value)) value = 0;
        setByPath(data._meta, path, value);

        if (path === 'cycle' && value >= 20) {
            KHCM.APPROACHES.forEach(a => {
                if (data[a.id] && data[a.id].signal) data[a.id].signal.cycle = value;
            });
        }

        KHCM.saveJunctionData(jid);
        if (shouldRerender) {
            rerenderActiveKhcmTab();
        } else {
            KHCM.refreshReportOnly(jid);
        }
    };

    /**
     * 결과 리포트 영역만 부분 갱신
     */
    KHCM.refreshReportOnly = function (jid) {
        if (!jid) jid = KHCM.currentJid;
        const reportBox = document.getElementById('khcm-signal-report-container');
        if (!reportBox) return;
        const analysis = KHCM.calculate(jid);
        const body = reportBox.querySelector('.foldable-content');
        if (body && analysis) {
            body.innerHTML = KHCM.renderAnalysisReportHtml(analysis);
        }
        if (typeof window.renderOptimizerStats === 'function') {
            window.renderOptimizerStats();
        }
    };

    /**
     * 교차로 신호정보 강제 재동기화 버튼 핸들러
     */
    KHCM.syncFromJunction = function (jid) {
        jid = jid || KHCM.currentJid;
        if (!jid) return;
        const data = KHCM.getJunctionData(jid);
        const ok = KHCM.autoFillFromJunctionState(jid, data);
        if (!ok) {
            window.SigmaUX.toast('동기화할 교차로 상태 데이터를 찾지 못했습니다.', 'error', 4200);
            return;
        }
        data._meta.activePreset = '';
        KHCM.saveJunctionData(jid);
        rerenderActiveKhcmTab();
        if (typeof showToast === 'function') showToast('교차로 신호계획 및 기하구조를 동기화했습니다.', 'success');
    };

    /**
     * 신호조건 분석시간(0시~24시) 변경 핸들러 -> 해당 시간대 TOD/시그널맵 자동 반영
     */
    KHCM.selectAnalysisHour = function (hour, dayIdx) {
        const jid = KHCM.currentJid || (typeof STATE !== 'undefined' ? STATE.activeJid : null);
        if (!jid) return;
        const data = KHCM.getJunctionData(jid);
        const nextHour = Math.max(0, Math.min(24, parseInt(hour, 10) || 0));
        const useDay = (dayIdx !== undefined && dayIdx !== null && dayIdx !== '')
            ? parseInt(dayIdx, 10)
            : (data._meta.analysisDayIdx !== undefined ? data._meta.analysisDayIdx : -1);

        data._meta.analysisHour = nextHour;
        data._meta.analysisDayIdx = Number.isNaN(useDay) ? -1 : useDay;

        const ok = KHCM.autoFillFromJunctionState(jid, data, {
            hour: nextHour,
            dayIdx: data._meta.analysisDayIdx >= 0 ? data._meta.analysisDayIdx : undefined,
            preserveGeometry: true
        });
        data._meta.activePreset = '';
        KHCM.saveJunctionData(jid);
        rerenderActiveKhcmTab();
        if (ok && typeof showToast === 'function') {
            const info = data._meta.activeTodInfo || {};
            showToast(`${nextHour}시 기준 신호조건을 자동 반영했습니다 (${info.startTime || '기본'} · 주기 ${data._meta.cycle}초).`, 'info');
        }
    };

    /**
     * 편람 예제(1~3) 프리셋 로드 핸들러
     */
    KHCM.loadPreset = function (presetId, jid) {
        jid = jid || KHCM.currentJid;
        if (!jid || !presetId) return;
        if (typeof window.KHCM_PRESETS === 'undefined' || !window.KHCM_PRESETS[presetId]) {
            window.SigmaUX.toast('편람 예제 프리셋을 찾을 수 없습니다.', 'error', 4200);
            return;
        }
        const preset = window.KHCM_PRESETS[presetId];
        const nextData = {
            _meta: Object.assign(KHCM.createDefaultMeta(), JSON.parse(JSON.stringify(preset.meta)), { activePreset: presetId })
        };
        KHCM.APPROACHES.forEach(app => {
            const src = preset.approaches && preset.approaches[app.id];
            nextData[app.id] = src ? JSON.parse(JSON.stringify(src)) : KHCM.createDefaultApproachData(app.id);
            if (src) {
                nextData[app.id].activeOverride = true;
            }
        });
        KHCM.dataStore[jid] = ensureDataSchema(nextData);
        KHCM.saveJunctionData(jid);
        if (typeof window.syncKhcmApproachToOptimizer === 'function') {
            KHCM.APPROACHES.forEach(app => window.syncKhcmApproachToOptimizer(app.id, KHCM.dataStore[jid][app.id]));
        }
        rerenderActiveKhcmTab();
        if (typeof window.renderOptimizerStats === 'function') {
            window.renderOptimizerStats();
        }
        if (typeof showToast === 'function') showToast(`[${preset.name}] 입력값을 불러왔습니다.`, 'info');
    };

    /**
     * 데이터 저장 (메모리 + localStorage + STATE)
     */
    KHCM.saveJunctionData = function (jid) {
        if (!jid) jid = KHCM.currentJid;
        if (!jid || !KHCM.dataStore[jid]) return;

        try {
            const jsonStr = JSON.stringify(KHCM.dataStore[jid]);
            localStorage.setItem(`sigma_khcm_${jid}`, jsonStr);

            if (typeof STATE !== 'undefined' && STATE.junctions && STATE.junctions[jid]) {
                STATE.junctions[jid].khcm = JSON.parse(jsonStr);
            }
        } catch (e) {
            console.error('[KHCM] Save error:', e);
        }
    };

    /**
     * =========================================================================
     * 2026 KHCM 신호교차로 용량 및 서비스수준(LOS) 계산 엔진 위임 (khcm_engine.js)
     * =========================================================================
     */
    KHCM.calculate = function (jid) {
        if (!jid) jid = KHCM.currentJid;
        const jData = KHCM.getJunctionData(jid);
        if (!jData) return null;
        jData._meta.activeIntersectionAppIds = KHCM.getActiveIntersectionAppIds(jid);
        if (typeof window.KHCM_ENGINE === 'object' && typeof window.KHCM_ENGINE.calculateIntersection === 'function') {
            return window.KHCM_ENGINE.calculateIntersection(jData);
        }
        return null;
    };

    KHCM.calculateApproach = function (appData, oppData, meta) {
        if (!appData) return null;
        if (typeof window.KHCM_ENGINE === 'object' && typeof window.KHCM_ENGINE.analyzeApproach === 'function') {
            return window.KHCM_ENGINE.analyzeApproach(appData, oppData || null, meta || { analysisPeriod: 0.25, cycle: 100, upstreamSat: 'auto' });
        }
        return null;
    };

    KHCM.getLOS = function (delay) {
        if (typeof window.KHCM_ENGINE === 'object' && typeof window.KHCM_ENGINE.getLOS === 'function') {
            return window.KHCM_ENGINE.getLOS(delay);
        }
        if (delay <= 15.0) return 'A';
        if (delay <= 30.0) return 'B';
        if (delay <= 50.0) return 'C';
        if (delay <= 70.0) return 'D';
        if (delay <= 100.0) return 'E';
        if (delay <= 220.0) return 'F';
        return 'FF';
    };

    KHCM.getLOSColor = function (los) {
        switch (los) {
            case 'A': return '#10b981';
            case 'B': return '#06b6d4';
            case 'C': return '#3b82f6';
            case 'D': return '#f59e0b';
            case 'E': return '#f97316';
            case 'F': return '#ef4444';
            case 'FF': return '#991b1b';
            default: return '#94a3b8';
        }
    };

    // 분리된 UI 모듈(khcm_ui_tables.js, khcm_ui_mount.js)과 공유하는 내부 헬퍼
    KHCM._internal = {
        getOptDirActive,
        resolveSignalContextForHour,
        ensureDataSchema,
        rerenderActiveKhcmTab
    };

    // 글로벌 노출
    window.KHCM = KHCM;
})();
