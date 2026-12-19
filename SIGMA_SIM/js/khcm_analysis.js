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
            alert('동기화할 교차로 상태 데이터를 찾지 못했습니다.');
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
            alert('편람 예제 프리셋을 찾을 수 없습니다.');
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

    /**
     * =========================================================================
     * UI 렌더링 및 인터페이스 (북동남서 4열 동시 일괄 표출)
     * =========================================================================
     */
    KHCM.injectStyles = function () {
        if (document.getElementById('khcm-styles')) return;
        const style = document.createElement('style');
        style.id = 'khcm-styles';
        style.textContent = `
            /* 운영통계 일체화 테마 스타일 */
            .khcm-table-scroll {
                width: 100%;
                overflow-x: auto;
                padding-bottom: 5px;
            }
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
            .khcm-unified-table.is-expanded-8 {
                width: 1620px;
                min-width: 1620px;
                table-layout: fixed;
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
            .khcm-unified-table th.col-app-header.is-inactive-col {
                opacity: 0.65;
                color: #64748b;
            }
            .khcm-unified-table td {
                border: 1px solid #444;
                padding: 4px;
                text-align: center;
                background: rgba(0, 0, 0, 0.1);
            }
            .khcm-unified-table td.is-inactive-col {
                opacity: 0.35;
                background: rgba(15, 23, 42, 0.35);
            }
            .khcm-unified-table td.is-inactive-col input,
            .khcm-unified-table td.is-inactive-col select,
            .khcm-unified-table td.is-inactive-col label {
                cursor: not-allowed;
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
                width: 125px;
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
            .khcm-unified-input:disabled {
                opacity: 0.25;
                background: #1e293b;
                color: #64748b;
                border-color: #334155;
                cursor: not-allowed;
            }
            .khcm-btn-compact {
                height: 28px;
                padding: 0 12px;
                font-size: 11px;
                font-weight: bold;
                border-radius: 4px;
                cursor: pointer;
                display: inline-flex;
                align-items: center;
                gap: 5px;
                transition: all 0.2s;
                background: #1e293b;
                border: 1px solid #475569;
                color: #f1f5f9;
            }
            .khcm-btn-compact:hover {
                background: #334155;
                border-color: #94a3b8;
            }
            .khcm-mini-kpi {
                background: rgba(15, 23, 42, 0.8);
                border: 1px solid rgba(255, 255, 255, 0.08);
                border-radius: 6px;
                padding: 8px 12px;
                display: flex;
                flex-direction: column;
                gap: 2px;
            }
        `;
        document.head.appendChild(style);
    };

    /**
     * 운영통계 공통 상단 액션 바 렌더러
     */
    KHCM.renderCommonActionBar = function (jid, options = {}) {
        const showCloudSave = options.showCloudSave !== false;
        const data = KHCM.getJunctionData(jid);
        const activePreset = (data && data._meta && data._meta.activePreset) ? data._meta.activePreset : '';
        const presets = (typeof window.KHCM_PRESETS === 'object') ? Object.values(window.KHCM_PRESETS) : [];
        const presetOptions = presets.map(p =>
            `<option value="${p.id}" ${activePreset === p.id ? 'selected' : ''}>${p.name}</option>`
        ).join('');

        return `
            <div style="margin-bottom:15px; display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:8px;">
                <div style="display:flex; gap:8px; align-items:center; flex-wrap:wrap;">
                    <button class="khcm-btn-compact" style="color:#38bdf8; border-color:rgba(56,189,248,0.4);" onclick="KHCM.syncFromJunction('${jid}')">
                        🔄 신호정보 동기화
                    </button>
                    <select class="khcm-unified-input" style="max-width:260px; width:auto; height:28px; text-align:left; padding:0 8px; border-color:rgba(168,85,247,0.45); color:#e9d5ff;"
                        onchange="if(this.value) KHCM.loadPreset(this.value, '${jid}')">
                        <option value="">📚 편람 예제 불러오기...</option>
                        ${presetOptions}
                    </select>
                </div>
                ${showCloudSave ? `<button class="btn-neon magenta" style="height:32px; padding:0 20px; font-weight:bold; cursor:pointer;" onclick="if(typeof updateActiveJunctionToDB==='function') updateActiveJunctionToDB();">
                    ☁️ 클라우드 저장
                </button>` : ''}
            </div>
        `;
    };

    function formatApproachLabelHtml(info) {
        const hint = info.boundLabel
            ? ` <span style="font-size:10px; color:#94a3b8; font-weight:normal;">(${info.boundLabel})</span>`
            : '';
        return `${info.optLabel || info.name}${hint}`;
    }

    /**
     * 운영통계 스타일 접근로 thead 생성 (방향별 KHCM 독립 활성화 체크박스 포함)
     */
    function getAppTableHeaderHtml(dirIds, data) {
        const appInfoMap = {};
        KHCM.APPROACHES.forEach(a => { appInfoMap[a.id] = a; });
        const jid = KHCM.currentJid;
        let html = `
            <thead>
                <tr>
                    <th colspan="2" style="width:145px; background:rgba(0,0,0,0.3); color:#888; font-size:11px; font-weight:bold; border:1px solid #444;">구분</th>
        `;
        dirIds.forEach(dirId => {
            const info = appInfoMap[dirId];
            const optActive = getOptDirActive(jid, dirId);
            const active = KHCM.isApproachActive(jid, dirId, data);
            const badge = (!optActive && active)
                ? ` <span style="font-size:9px; padding:1px 4px; border-radius:3px; background:rgba(56,189,248,0.18); color:#7dd3fc; border:1px solid rgba(56,189,248,0.35); font-weight:600;">KHCM</span>`
                : (!active ? ` <span style="font-size:9.5px; color:#64748b; font-weight:normal;">(비활성)</span>` : '');
            html += `
                <th class="col-app-header${active ? '' : ' is-inactive-col'}" style="border:1px solid #444;">
                    <label style="cursor:pointer; display:inline-flex; align-items:center; justify-content:center; gap:5px;" title="운영통계와 별도로 이 접근로의 KHCM 입력·분석을 활성화/비활성화합니다">
                        <input type="checkbox" class="khcm-dir-active-chk" data-dir="${dirId}" style="accent-color:#38bdf8; cursor:pointer; margin:0;" ${active ? 'checked' : ''}
                            onchange="KHCM.toggleApproachActive('${dirId}', this.checked)">
                        <span>${formatApproachLabelHtml(info)}${badge}</span>
                    </label>
                </th>
            `;
        });
        html += `
                </tr>
            </thead>
        `;
        return html;
    }

    function getUnifiedTableClass(dirIds) {
        return (Array.isArray(dirIds) && dirIds.length > 4) ? 'khcm-unified-table is-expanded-8' : 'khcm-unified-table';
    }

    function renderExpandedToggleBadge(dirIds) {
        const expanded = Array.isArray(dirIds) && dirIds.length > 4;
        return `<button type="button" class="khcm-expand-sync-btn" onclick="if(typeof toggleStatsExpand==='function') toggleStatsExpand()"
            style="height:24px; background:rgba(56,189,248,0.12); color:#38bdf8; border:1px solid rgba(56,189,248,0.35); border-radius:4px; padding:2px 8px; font-size:10.5px; cursor:pointer; font-weight:600;">
            ${expanded ? '➖ 4지 기본 보기' : '➕ 8지 확장 (대각)'}
        </button>`;
    }

    function buildActiveColHelpers(dirIds, data) {
        const activeMap = {};
        dirIds.forEach(id => { activeMap[id] = KHCM.isApproachActive(KHCM.currentJid, id, data); });
        return {
            activeMap,
            dis: (id) => activeMap[id] ? '' : 'disabled',
            tdCls: (id) => activeMap[id] ? '' : 'class="is-inactive-col"'
        };
    }

    /**
     * [1. 도로조건] 전용 테이블 렌더러 (운영통계 스타일)
     */
    KHCM.renderRoadTableHtml = function (data, dirIds, analysis) {
        if (!analysis && KHCM.currentJid) {
            analysis = KHCM.calculate(KHCM.currentJid);
        }
        const { activeMap, dis, tdCls } = buildActiveColHelpers(dirIds, data);

        let html = `
            <table class="${getUnifiedTableClass(dirIds)}">
                ${getAppTableHeaderHtml(dirIds, data)}
                <tbody>
                    <!-- 접근경사 -->
                    <tr>
                        <td rowspan="9" class="sec-label">도로조건</td>
                        <td class="th-sub-label">접근경사</td>
        `;
        dirIds.forEach(dirId => {
            const geom = data[dirId].geom;
            html += `
                <td ${tdCls(dirId)}>
                    <div style="display:inline-flex; align-items:center; gap:3px;">
                        <input type="number" step="0.1" class="khcm-unified-input" style="width:50px;" value="${geom.grade}" ${dis(dirId)}
                            onchange="KHCM.updateField('${dirId}', 'geom.grade', parseFloat(this.value))">
                        <span style="font-size:10px; color:#aaa;">%</span>
                    </div>
                </td>
            `;
        });
        html += `</tr>`;

        // 횡단보도
        html += `
            <tr>
                <td class="th-sub-label">횡단보도</td>
        `;
        dirIds.forEach(dirId => {
            const geom = data[dirId].geom;
            html += `
                <td ${tdCls(dirId)}>
                    <label style="display:inline-flex; align-items:center; gap:3px; font-size:11px; color:#cbd5e1; cursor:pointer;">
                        <input type="radio" name="crosswalk_${dirId}" style="accent-color:#38bdf8;" ${geom.crosswalk ? 'checked' : ''} ${dis(dirId)}
                            onchange="KHCM.updateField('${dirId}', 'geom.crosswalk', true)"> 있음
                    </label>
                    <label style="display:inline-flex; align-items:center; gap:3px; font-size:11px; color:#cbd5e1; cursor:pointer; margin-left:8px;">
                        <input type="radio" name="crosswalk_${dirId}" style="accent-color:#38bdf8;" ${!geom.crosswalk ? 'checked' : ''} ${dis(dirId)}
                            onchange="KHCM.updateField('${dirId}', 'geom.crosswalk', false)"> 없음
                    </label>
                </td>
            `;
        });
        html += `</tr>`;

        // 차로수
        html += `
            <tr>
                <td class="th-sub-label">차로수</td>
        `;
        dirIds.forEach(dirId => {
            const geom = data[dirId].geom;
            html += `
                <td ${tdCls(dirId)}>
                    <input type="number" min="1" max="7" class="khcm-unified-input" style="width:45px;" value="${geom.lanes}" ${dis(dirId)}
                        onchange="KHCM.updateField('${dirId}', 'geom.lanes', parseInt(this.value, 10))">
                </td>
            `;
        });
        html += `</tr>`;

        // 차로폭 (1~7차로)
        html += `
            <tr>
                <td class="th-sub-label">차로폭 (m)</td>
        `;
        dirIds.forEach(dirId => {
            const geom = data[dirId].geom;
            const active = activeMap[dirId];
            html += `
                <td ${tdCls(dirId)}>
                    <div style="display:grid; grid-template-columns:repeat(7, 1fr); gap:1px; font-size:9.5px;">
                        ${[1, 2, 3, 4, 5, 6, 7].map(lane => `<div style="color:#888; font-weight:600;">${lane}</div>`).join('')}
                        ${[0, 1, 2, 3, 4, 5, 6].map(idx => {
                            const rawW = geom.laneWidths[idx] !== undefined ? parseFloat(geom.laneWidths[idx]) : 3.0;
                            const dispW = (!Number.isNaN(rawW) && rawW > 0 ? rawW : 3.0).toFixed(1);
                            const isDisabled = (!active || idx >= geom.lanes);
                            const tip = !active
                                ? '비활성 접근로'
                                : (idx >= geom.lanes
                                    ? `차로 진행방향에서 ${idx + 1}차로를 선택하면 입력할 수 있습니다`
                                    : `${idx + 1}차로 차로폭 (m, 소수 첫째자리까지 입력)`);
                            return `
                            <div>
                                <input type="text" inputmode="decimal" class="khcm-unified-input khcm-lane-width-input"
                                    data-dir="${dirId}" data-lane-idx="${idx}"
                                    style="padding:1px 0; font-size:10px; width:100%; max-width:34px;"
                                    value="${dispW}"
                                    title="${tip}"
                                    ${isDisabled ? 'disabled' : ''}
                                    oninput="KHCM.onLaneWidthInput(this, '${dirId}', ${idx})"
                                    onchange="KHCM.commitLaneWidthInput(this, '${dirId}', ${idx})">
                            </div>`;
                        }).join('')}
                    </div>
                </td>
            `;
        });
        html += `</tr>`;

        // 차로 진행방향 7x4 매트릭스 (표그리기 방식 공통 모듈 적용)
        html += `
            <tr>
                <td class="th-sub-label">차로 진행방향</td>
        `;
        dirIds.forEach(dirId => {
            const geom = data[dirId].geom;
            const active = activeMap[dirId];
            const gridHtml = (typeof window.SIGMA_LANE_DRAW !== 'undefined' && typeof window.SIGMA_LANE_DRAW.renderGridHtml === 'function')
                ? window.SIGMA_LANE_DRAW.renderGridHtml({
                    gridId: `khcm-${dirId}`,
                    dirId,
                    movements: geom.movements,
                    disabled: !active
                })
                : '';

            html += `
                <td ${tdCls(dirId)}>
                    ${gridHtml}
                </td>
            `;
        });
        html += `</tr>`;

        // 유턴구간길이
        html += `
            <tr>
                <td class="th-sub-label">유턴구간길이</td>
        `;
        dirIds.forEach(dirId => {
            const geom = data[dirId].geom;
            html += `
                <td ${tdCls(dirId)} style="text-align:center;">
                    <div style="font-size:9.5px; color:#888;">(유·좌 공용차로)</div>
                    <div style="display:inline-flex; align-items:center; gap:3px;">
                        <input type="number" class="khcm-unified-input" style="width:50px;" value="${geom.uTurnPocketLength || ''}" placeholder="0" ${dis(dirId)}
                            onchange="KHCM.updateField('${dirId}', 'geom.uTurnPocketLength', parseFloat(this.value) || 0)">
                        <span style="font-size:10px; color:#aaa;">m</span>
                    </div>
                </td>
            `;
        });
        html += `</tr>`;

        // 도류화시설 (유턴부가차로, 우회전부가차로, 교통섬)
        html += `
            <tr>
                <td class="th-sub-label">도류화시설</td>
        `;
        dirIds.forEach(dirId => {
            const ch = data[dirId].geom.channelization;
            const uOn = !!(ch.uTurnAuxEnabled || ch.uTurnAuxLength > 0);
            const rOn = !!(ch.rightTurnAuxEnabled || ch.rightTurnAuxLanes > 0 || ch.rightTurnAuxLength > 0);
            html += `
                <td ${tdCls(dirId)} style="text-align:left; padding:4px 8px; font-size:10.5px;">
                    <div style="margin-bottom:2px; display:flex; align-items:center; gap:4px;">
                        <label style="display:inline-flex; align-items:center; gap:3px; cursor:pointer;">
                            <input type="checkbox" style="accent-color:#38bdf8;" ${uOn ? 'checked' : ''} ${dis(dirId)}
                                onchange="KHCM.updateField('${dirId}', 'geom.channelization.uTurnAuxEnabled', this.checked)"> 유턴부가
                        </label>
                        <input type="number" class="khcm-unified-input" style="width:42px;" value="${ch.uTurnAuxLength || ''}" placeholder="0" ${dis(dirId)}
                            onchange="KHCM.updateField('${dirId}', 'geom.channelization.uTurnAuxLength', parseFloat(this.value) || 0)"> m
                    </div>
                    <div style="margin-bottom:2px; display:flex; align-items:center; gap:3px; flex-wrap:wrap;">
                        <label style="display:inline-flex; align-items:center; gap:3px; cursor:pointer;">
                            <input type="checkbox" style="accent-color:#38bdf8;" ${rOn ? 'checked' : ''} ${dis(dirId)}
                                onchange="KHCM.updateField('${dirId}', 'geom.channelization.rightTurnAuxEnabled', this.checked)"> 우회전부가
                        </label>
                        <input type="number" min="0" max="3" class="khcm-unified-input" style="width:30px;" value="${ch.rightTurnAuxLanes || ''}" placeholder="0" ${dis(dirId)}
                            onchange="KHCM.updateField('${dirId}', 'geom.channelization.rightTurnAuxLanes', parseInt(this.value, 10) || 0)"> 차로 /
                        <input type="number" min="0" class="khcm-unified-input" style="width:42px;" value="${ch.rightTurnAuxLength || ''}" placeholder="0" ${dis(dirId)}
                            onchange="KHCM.updateField('${dirId}', 'geom.channelization.rightTurnAuxLength', parseFloat(this.value) || 0)"> m
                    </div>
                    <div style="display:flex; align-items:center; gap:3px;">
                        <label style="display:inline-flex; align-items:center; gap:3px; cursor:pointer;">
                            <input type="checkbox" style="accent-color:#38bdf8;" ${ch.hasIsland ? 'checked' : ''} ${dis(dirId)}
                                onchange="KHCM.updateField('${dirId}', 'geom.channelization.hasIsland', this.checked)"> 교통섬
                        </label>
                        (대기: <input type="number" min="0" class="khcm-unified-input" style="width:42px;" value="${ch.islandPocketLength || ''}" placeholder="0" ${dis(dirId)}
                            onchange="KHCM.updateField('${dirId}', 'geom.channelization.islandPocketLength', parseFloat(this.value) || 0)"> m)
                    </div>
                </td>
            `;
        });
        html += `</tr>`;

        // 보정 차로구성 (차로 구성 + 유턴부가 + 우회전부가 + 교통섬 반영 결과, 읽기 전용)
        html += `
            <tr>
                <td class="th-sub-label">보정 차로구성<br><span style="font-size:9px; color:#94a3b8;">(v9.0 연계판정)</span></td>
        `;
        dirIds.forEach(dirId => {
            const g = data[dirId].geom;
            const appRes = analysis && analysis.approaches ? analysis.approaches[dirId] : null;
            const v9App = appRes && appRes.v9 ? appRes.v9 : null;
            const v9Step1 = v9App && v9App.step1 ? v9App.step1 : null;
            const laneNames = (v9Step1 && Array.isArray(v9Step1.laneNames)) ? v9Step1.laneNames : null;
            const valInfo = (v9App && v9App.laneValidation) ? v9App.laneValidation : null;
            const movArr = Array.isArray(g.movements) ? g.movements : [];
            const rawLaneCount = Math.max(1, Math.min(7, g.lanes || g.laneCount || movArr.length || 2));

            const adjLanes = [];
            let adjActiveCount = 0;
            for (let i = 0; i < 7; i++) {
                if (laneNames) {
                    const nm = laneNames[i] || '-';
                    const active = nm !== '-';
                    if (active) adjActiveCount = i + 1;
                    const baseM = (i < rawLaneCount && movArr[i]) ? movArr[i] : {};
                    const bU = typeof baseM === 'string' ? baseM.toUpperCase().includes('U') : !!baseM.u;
                    const bL = typeof baseM === 'string' ? baseM.toUpperCase().includes('L') : !!baseM.l;
                    const bT = typeof baseM === 'string' ? baseM.toUpperCase().includes('T') : !!baseM.t;
                    const bR = typeof baseM === 'string' ? baseM.toUpperCase().includes('R') : !!baseM.r;
                    const u = active && nm.includes('유');
                    const l = active && nm.includes('좌');
                    const t = active && nm.includes('직');
                    const r = active && nm.includes('우');
                    adjLanes.push({
                        active, u, l, t, r,
                        isModified: active && (u !== bU || l !== bL || t !== bT || r !== bR)
                    });
                } else {
                    const mObj = i < rawLaneCount ? (movArr[i] || {}) : {};
                    const u = i < rawLaneCount && (typeof mObj === 'string' ? mObj.toUpperCase().includes('U') : !!mObj.u);
                    const l = i < rawLaneCount && (typeof mObj === 'string' ? mObj.toUpperCase().includes('L') : !!mObj.l);
                    const t = i < rawLaneCount && (typeof mObj === 'string' ? mObj.toUpperCase().includes('T') : !!mObj.t);
                    const r = i < rawLaneCount && (typeof mObj === 'string' ? mObj.toUpperCase().includes('R') : !!mObj.r);
                    if (i < rawLaneCount) adjActiveCount = i + 1;
                    adjLanes.push({ active: i < rawLaneCount, u, l, t, r, isModified: false });
                }
            }

            const movRows = [
                { key: 'u', label: '유' },
                { key: 'l', label: '좌' },
                { key: 't', label: '직' },
                { key: 'r', label: '우' }
            ];

            let gridHtml = `<div style="display:inline-grid; grid-template-columns: 16px repeat(7, 1fr); gap:2px; align-items:center; width:100%; max-width:210px; margin:0 auto;">`;
            gridHtml += `<span></span>` + [1, 2, 3, 4, 5, 6, 7].map(n =>
                `<span style="font-size:9px; color:${n <= adjActiveCount ? '#94a3b8' : '#475569'}; text-align:center;">${n}</span>`
            ).join('');

            movRows.forEach(mr => {
                gridHtml += `<span style="font-size:9.5px; color:#94a3b8; text-align:center;">${mr.label}</span>`;
                adjLanes.forEach((ln, idx) => {
                    const checked = ln.active && ln[mr.key];
                    const isAdded = ln.isModified && checked;
                    const boxBg = !ln.active
                        ? 'rgba(15,23,42,0.35)'
                        : checked
                            ? (isAdded ? '#22c55e' : '#38bdf8')
                            : 'rgba(15,23,42,0.75)';
                    const boxBorder = !ln.active
                        ? '#1e293b'
                        : checked
                            ? (isAdded ? '#4ade80' : '#7dd3fc')
                            : '#334155';
                    gridHtml += `<span title="${idx + 1}차로 ${mr.label}${isAdded ? ' (도류화 보정)' : ''}" style="display:inline-flex; align-items:center; justify-content:center; width:16px; height:14px; margin:0 auto; border-radius:2px; background:${boxBg}; border:1px solid ${boxBorder}; font-size:9px; color:#0f172a; font-weight:800;">${checked ? '✓' : ''}</span>`;
                });
            });
            gridHtml += `</div>`;

            const badgeHtml = valInfo
                ? `<div style="margin-top:4px; font-size:9.5px; color:${valInfo.isValid ? (valInfo.statusCode === 'INACTIVE' ? '#64748b' : '#4ade80') : '#f87171'}; font-weight:600;">
                    ${valInfo.message}${v9Step1 && valInfo.statusCode === 'OK' ? ` · 보정 ${v9Step1.nAdj}차로` : ''}
                </div>`
                : '';

            html += `
                <td ${tdCls(dirId)} style="padding:4px 6px; text-align:center; opacity:0.95;">
                    ${gridHtml}
                    ${badgeHtml}
                </td>
            `;
        });
        html += `</tr>`;

        // 대향진출로 (곡선반경, 대향차로수)
        html += `
            <tr>
                <td class="th-sub-label">대향진출로<br><span style="font-size:9.5px; color:#888;">(접근로)</span></td>
        `;
        dirIds.forEach(dirId => {
            const op = data[dirId].geom.opposing;
            const oppLanes = (op.opposingLanes !== undefined && op.opposingLanes !== null) ? op.opposingLanes : 2;
            html += `
                <td ${tdCls(dirId)} style="text-align:center; font-size:10.5px;">
                    곡선반경: 
                    <input type="number" min="0" class="khcm-unified-input" style="width:45px;" value="${op.curveRadius || ''}" placeholder="0" ${dis(dirId)}
                        onchange="KHCM.updateField('${dirId}', 'geom.opposing.curveRadius', parseFloat(this.value) || 0)"> m
                    &nbsp;차로수: 
                    <input type="number" min="0" max="6" class="khcm-unified-input" style="width:34px;" value="${oppLanes}" ${dis(dirId)}
                        onchange="KHCM.updateField('${dirId}', 'geom.opposing.opposingLanes', Math.max(0, parseInt(this.value, 10) || 0))">
                </td>
            `;
        });
        html += `</tr>
                </tbody>
            </table>
        `;
        return html;
    };

    /**
     * [2. 교통조건] 전용 테이블 렌더러 (운영통계 스타일)
     */
    KHCM.renderTrafficTableHtml = function (data, dirIds) {
        const { activeMap, dis, tdCls } = buildActiveColHelpers(dirIds, data);
        let html = `
            <table class="${getUnifiedTableClass(dirIds)}">
                ${getAppTableHeaderHtml(dirIds, data)}
                <tbody>
                    <!-- 첨두시간계수 -->
                    <tr>
                        <td rowspan="4" class="sec-label" style="color:#10b981;">교통조건</td>
                        <td class="th-sub-label">첨두시간계수 (PHF)</td>
        `;
        dirIds.forEach(dirId => {
            const tr = data[dirId].traffic;
            html += `
                <td ${tdCls(dirId)}>
                    PHF = <input type="number" step="0.01" min="0.5" max="1.0" class="khcm-unified-input" value="${tr.phf}" style="width:52px;" ${dis(dirId)}
                        onchange="KHCM.updateField('${dirId}', 'traffic.phf', parseFloat(this.value))">
                </td>
            `;
        });
        html += `</tr>`;

        // 교통량 (승용차 / 중차량 x 유, 좌, 직, 우)
        html += `
            <tr>
                <td class="th-sub-label">교통량 (대/시)</td>
        `;
        dirIds.forEach(dirId => {
            const vols = data[dirId].traffic.volumes;
            html += `
                <td ${tdCls(dirId)}>
                    <table style="width:100%; border-collapse:collapse; font-size:10px;">
                        <tr style="background:rgba(255,255,255,0.03);">
                            <th style="padding:1px; color:#888; border:1px solid #444;"></th>
                            <th style="padding:1px; color:#888; border:1px solid #444;">유</th>
                            <th style="padding:1px; color:#888; border:1px solid #444;">좌</th>
                            <th style="padding:1px; color:#888; border:1px solid #444;">직</th>
                            <th style="padding:1px; color:#888; border:1px solid #444;">우</th>
                        </tr>
                        <tr>
                            <td style="padding:1px; font-weight:600; color:#cbd5e1; border:1px solid #444;">승용</td>
                            <td style="border:1px solid #444;"><input type="number" class="khcm-unified-input" style="width:36px; padding:1px;" value="${vols.car.u || ''}" placeholder="-" ${dis(dirId)} onchange="KHCM.updateField('${dirId}', 'traffic.volumes.car.u', parseInt(this.value, 10) || 0)"></td>
                            <td style="border:1px solid #444;"><input type="number" class="khcm-unified-input" style="width:36px; padding:1px;" value="${vols.car.l || ''}" ${dis(dirId)} onchange="KHCM.updateField('${dirId}', 'traffic.volumes.car.l', parseInt(this.value, 10) || 0)"></td>
                            <td style="border:1px solid #444;"><input type="number" class="khcm-unified-input" style="width:36px; padding:1px;" value="${vols.car.t || ''}" ${dis(dirId)} onchange="KHCM.updateField('${dirId}', 'traffic.volumes.car.t', parseInt(this.value, 10) || 0)"></td>
                            <td style="border:1px solid #444;"><input type="number" class="khcm-unified-input" style="width:36px; padding:1px;" value="${vols.car.r || ''}" ${dis(dirId)} onchange="KHCM.updateField('${dirId}', 'traffic.volumes.car.r', parseInt(this.value, 10) || 0)"></td>
                        </tr>
                        <tr>
                            <td style="padding:1px; font-weight:600; color:#cbd5e1; border:1px solid #444;">중차</td>
                            <td style="border:1px solid #444;"><input type="number" class="khcm-unified-input" style="width:36px; padding:1px;" value="${vols.heavy.u || ''}" placeholder="-" ${dis(dirId)} onchange="KHCM.updateField('${dirId}', 'traffic.volumes.heavy.u', parseInt(this.value, 10) || 0)"></td>
                            <td style="border:1px solid #444;"><input type="number" class="khcm-unified-input" style="width:36px; padding:1px;" value="${vols.heavy.l || ''}" ${dis(dirId)} onchange="KHCM.updateField('${dirId}', 'traffic.volumes.heavy.l', parseInt(this.value, 10) || 0)"></td>
                            <td style="border:1px solid #444;"><input type="number" class="khcm-unified-input" style="width:36px; padding:1px;" value="${vols.heavy.t || ''}" ${dis(dirId)} onchange="KHCM.updateField('${dirId}', 'traffic.volumes.heavy.t', parseInt(this.value, 10) || 0)"></td>
                            <td style="border:1px solid #444;"><input type="number" class="khcm-unified-input" style="width:36px; padding:1px;" value="${vols.heavy.r || ''}" ${dis(dirId)} onchange="KHCM.updateField('${dirId}', 'traffic.volumes.heavy.r', parseInt(this.value, 10) || 0)"></td>
                        </tr>
                    </table>
                </td>
            `;
        });
        html += `</tr>`;

        // 녹색신호 도착률 (P_G)
        html += `
            <tr>
                <td class="th-sub-label">녹색신호 도착률 (P<sub>G</sub>)</td>
        `;
        dirIds.forEach(dirId => {
            const tr = data[dirId].traffic;
            html += `
                <td ${tdCls(dirId)}>
                    <div style="display:inline-flex; align-items:center; gap:3px;">
                        <i>P<sub>G</sub></i> = 
                        <input type="number" step="0.01" min="0" max="1.0" class="khcm-unified-input" style="width:52px;" value="${tr.pGreen}" ${dis(dirId)}
                            onchange="KHCM.updateField('${dirId}', 'traffic.pGreen', parseFloat(this.value))">
                        <span style="font-size:10px; color:#888;">(G/C)</span>
                    </div>
                </td>
            `;
        });
        html += `</tr>`;

        // 초기대기행렬 (승용차)
        html += `
            <tr>
                <td class="th-sub-label">초기대기행렬<br><span style="font-size:9.5px; color:#888;">(승용차)</span></td>
        `;
        dirIds.forEach(dirId => {
            const q = data[dirId].traffic.initialQueue || [0, 0, 0, 0, 0, 0, 0];
            const lanes = data[dirId].geom.lanes;
            const active = activeMap[dirId];
            html += `
                <td ${tdCls(dirId)}>
                    <div style="display:grid; grid-template-columns:repeat(7, 1fr); gap:1px; font-size:9.5px;">
                        ${[1, 2, 3, 4, 5, 6, 7].map(lane => `<div style="color:#888; font-weight:600;">${lane}</div>`).join('')}
                        ${[0, 1, 2, 3, 4, 5, 6].map(idx => `
                            <div>
                                <input type="number" min="0" step="0.1" class="khcm-unified-input" style="padding:1px 0; font-size:10px; width:100%; max-width:28px;" 
                                    value="${q[idx] !== undefined ? q[idx] : 0}" 
                                    ${(!active || idx >= lanes) ? 'disabled' : ''} ${active && idx >= lanes ? 'style="opacity:0.2;"' : ''}
                                    onchange="KHCM.updateArrayField('${dirId}', 'traffic.initialQueue', ${idx}, parseFloat(this.value) || 0)">
                            </div>
                        `).join('')}
                    </div>
                </td>
            `;
        });
        html += `</tr>
                </tbody>
            </table>
        `;
        return html;
    };

    /**
     * [3. 신호조건] 전용 테이블 렌더러 (운영통계 스타일)
     */
    KHCM.renderSignalTableHtml = function (data, dirIds) {
        const { dis, tdCls } = buildActiveColHelpers(dirIds, data);
        let html = `
            <table class="${getUnifiedTableClass(dirIds)}">
                ${getAppTableHeaderHtml(dirIds, data)}
                <tbody>
                    <!-- 차량신호등 -->
                    <tr>
                        <td rowspan="5" class="sec-label" style="color:#f59e0b;">신호조건</td>
                        <td class="th-sub-label">차량신호등</td>
        `;
        dirIds.forEach(dirId => {
            const sig = data[dirId].signal;
            html += `
                <td ${tdCls(dirId)} style="text-align:left; padding-left:10px;">
                    <div style="display:flex; flex-direction:column; gap:4px; font-size:11px;">
                        <label style="display:inline-flex; align-items:center; gap:4px; cursor:pointer;">
                            <input type="radio" name="sighead_${dirId}" style="accent-color:#38bdf8;" ${sig.signalHeadType === '4color' ? 'checked' : ''} ${dis(dirId)}
                                onchange="KHCM.updateField('${dirId}', 'signal.signalHeadType', '4color')"> 4색 차량신호등
                        </label>
                        <div style="display:flex; align-items:center; gap:8px;">
                            <label style="display:inline-flex; align-items:center; gap:4px; cursor:pointer;">
                                <input type="radio" name="sighead_${dirId}" style="accent-color:#38bdf8;" ${sig.signalHeadType === '3color' ? 'checked' : ''} ${dis(dirId)}
                                    onchange="KHCM.updateField('${dirId}', 'signal.signalHeadType', '3color')"> 3색
                            </label>
                            <label style="font-size:10px; color:#94a3b8; display:inline-flex; align-items:center; gap:2px; cursor:pointer;">
                                <input type="checkbox" style="accent-color:#38bdf8;" ${sig.threeColorDetail.circleGreen ? 'checked' : ''} ${dis(dirId)}
                                    onchange="KHCM.updateField('${dirId}', 'signal.threeColorDetail.circleGreen', this.checked)"> 원형
                            </label>
                            <label style="font-size:10px; color:#94a3b8; display:inline-flex; align-items:center; gap:2px; cursor:pointer;">
                                <input type="checkbox" style="accent-color:#38bdf8;" ${sig.threeColorDetail.arrowGreen ? 'checked' : ''} ${dis(dirId)}
                                    onchange="KHCM.updateField('${dirId}', 'signal.threeColorDetail.arrowGreen', this.checked)"> 화살표
                            </label>
                        </div>
                        <label style="display:inline-flex; align-items:center; gap:4px; cursor:pointer;">
                            <input type="radio" name="sighead_${dirId}" style="accent-color:#38bdf8;" ${sig.signalHeadType === 'other' ? 'checked' : ''} ${dis(dirId)}
                                onchange="KHCM.updateField('${dirId}', 'signal.signalHeadType', 'other')"> 기타
                        </label>
                    </div>
                </td>
            `;
        });
        html += `</tr>`;

        // 보행자신호등
        html += `
            <tr>
                <td class="th-sub-label">보행자신호등</td>
        `;
        dirIds.forEach(dirId => {
            const sig = data[dirId].signal;
            html += `
                <td ${tdCls(dirId)}>
                    <label style="display:inline-flex; align-items:center; gap:3px; font-size:11px; cursor:pointer;">
                        <input type="radio" name="pedsig_${dirId}" style="accent-color:#38bdf8;" ${sig.pedSignal ? 'checked' : ''} ${dis(dirId)}
                            onchange="KHCM.updateField('${dirId}', 'signal.pedSignal', true)"> 있음
                    </label>
                    <label style="display:inline-flex; align-items:center; gap:3px; font-size:11px; cursor:pointer; margin-left:8px;">
                        <input type="radio" name="pedsig_${dirId}" style="accent-color:#38bdf8;" ${!sig.pedSignal ? 'checked' : ''} ${dis(dirId)}
                            onchange="KHCM.updateField('${dirId}', 'signal.pedSignal', false)"> 없음
                    </label>
                </td>
            `;
        });
        html += `</tr>`;

        // 우회전신호등
        html += `
            <tr>
                <td class="th-sub-label">우회전신호등</td>
        `;
        dirIds.forEach(dirId => {
            const sig = data[dirId].signal;
            html += `
                <td ${tdCls(dirId)}>
                    <label style="display:inline-flex; align-items:center; gap:3px; font-size:11px; cursor:pointer;">
                        <input type="radio" name="rightsig_${dirId}" style="accent-color:#38bdf8;" ${sig.rightSignal ? 'checked' : ''} ${dis(dirId)}
                            onchange="KHCM.updateField('${dirId}', 'signal.rightSignal', true)"> 있음
                    </label>
                    <label style="display:inline-flex; align-items:center; gap:3px; font-size:11px; cursor:pointer; margin-left:8px;">
                        <input type="radio" name="rightsig_${dirId}" style="accent-color:#38bdf8;" ${!sig.rightSignal ? 'checked' : ''} ${dis(dirId)}
                            onchange="KHCM.updateField('${dirId}', 'signal.rightSignal', false)"> 없음
                    </label>
                </td>
            `;
        });
        html += `</tr>`;

        // 유턴허용
        html += `
            <tr>
                <td class="th-sub-label">유턴허용</td>
        `;
        dirIds.forEach(dirId => {
            const sig = data[dirId].signal;
            html += `
                <td ${tdCls(dirId)} style="text-align:left; padding-left:10px;">
                    <div style="display:flex; align-items:center; gap:10px;">
                        <label style="display:inline-flex; align-items:center; gap:3px; cursor:pointer; font-size:11px;">
                            <input type="checkbox" style="accent-color:#38bdf8;" ${sig.uTurnAllowed ? 'checked' : ''} ${dis(dirId)}
                                onchange="KHCM.updateField('${dirId}', 'signal.uTurnAllowed', this.checked)"> 허용
                        </label>
                        <div style="display:flex; flex-direction:column; gap:2px; font-size:10px;">
                            <label style="display:inline-flex; align-items:center; gap:2px; cursor:pointer;">
                                <input type="checkbox" style="accent-color:#38bdf8;" ${sig.uTurnCondition.onLeftTurn ? 'checked' : ''} ${dis(dirId)}
                                    onchange="KHCM.updateField('${dirId}', 'signal.uTurnCondition.onLeftTurn', this.checked)"> 좌회전시
                            </label>
                            <label style="display:inline-flex; align-items:center; gap:2px; cursor:pointer;">
                                <input type="checkbox" style="accent-color:#38bdf8;" ${sig.uTurnCondition.onPedSignal ? 'checked' : ''} ${dis(dirId)}
                                    onchange="KHCM.updateField('${dirId}', 'signal.uTurnCondition.onPedSignal', this.checked)"> 보행신호시
                            </label>
                        </div>
                    </div>
                </td>
            `;
        });
        html += `</tr>`;

        // 교통안전표지
        html += `
            <tr>
                <td class="th-sub-label">교통안전표지</td>
        `;
        dirIds.forEach(dirId => {
            const signs = data[dirId].signal.safetySigns;
            html += `
                <td ${tdCls(dirId)} style="text-align:left; padding:4px 8px;">
                    <div style="display:grid; grid-template-columns:1fr 1fr; gap:3px; font-size:10px;">
                        <label style="display:inline-flex; align-items:center; gap:2px; cursor:pointer;">
                            <input type="checkbox" style="accent-color:#38bdf8;" ${signs.noLeftTurn ? 'checked' : ''} ${dis(dirId)}
                                onchange="KHCM.updateField('${dirId}', 'signal.safetySigns.noLeftTurn', this.checked)"> 좌회전 금지
                        </label>
                        <label style="display:inline-flex; align-items:center; gap:2px; cursor:pointer;">
                            <input type="checkbox" style="accent-color:#38bdf8;" ${signs.unprotectedLeft ? 'checked' : ''} ${dis(dirId)}
                                onchange="KHCM.updateField('${dirId}', 'signal.safetySigns.unprotectedLeft', this.checked)"> 비보호좌회전
                        </label>
                        <label style="display:inline-flex; align-items:center; gap:2px; cursor:pointer;">
                            <input type="checkbox" style="accent-color:#38bdf8;" ${signs.noRightTurn ? 'checked' : ''} ${dis(dirId)}
                                onchange="KHCM.updateField('${dirId}', 'signal.safetySigns.noRightTurn', this.checked)"> 우회전 금지
                        </label>
                        <label style="display:inline-flex; align-items:center; gap:2px; cursor:pointer;">
                            <input type="checkbox" style="accent-color:#38bdf8;" ${signs.noRightOnRed ? 'checked' : ''} ${dis(dirId)}
                                onchange="KHCM.updateField('${dirId}', 'signal.safetySigns.noRightOnRed', this.checked)"> 적신호우회전금지
                        </label>
                    </div>
                </td>
            `;
        });
        html += `</tr>
                </tbody>
            </table>
        `;
        return html;
    };

    /**
     * 운영통계 스타일 각 탭별 전체 페이지 생성기 (sigma-panel 일체화)
     */
    KHCM.renderRoadPageHtml = function (data, analysis, dirIds) {
        return `
            ${KHCM.renderCommonActionBar(KHCM.currentJid, { showCloudSave: false })}
            <div class="sigma-panel">
                <div class="card-title" style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:8px;">
                    <span>🛣️ 접근로 도로조건 (기하구조 / 차로폭 / 진행방향 / 도류화시설)</span>
                    <div style="display:flex; align-items:center; gap:8px;">
                        <button type="button" class="btn-neon magenta" style="height:24px; padding:0 12px; font-size:10.5px; font-weight:700; cursor:pointer;" onclick="if(typeof updateActiveJunctionToDB==='function') updateActiveJunctionToDB();">☁️ 클라우드 저장</button>
                        ${renderExpandedToggleBadge(dirIds)}
                    </div>
                </div>
                <div class="foldable-content">
                    <div class="khcm-table-scroll custom-scroll">
                        ${KHCM.renderRoadTableHtml(data, dirIds, analysis)}
                    </div>
                </div>
            </div>
        `;
    };

    KHCM.renderTrafficPageHtml = function (data, analysis, dirIds) {
        const meta = data._meta || KHCM.createDefaultMeta();
        return `
            ${KHCM.renderCommonActionBar(KHCM.currentJid)}
            <div class="sigma-panel">
                <div class="card-title" style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:8px;">
                    <span>🚗 접근로 교통조건 (첨두시간계수 / 차종별 교통량 / 도착률 / 초기대기행렬)</span>
                    <div style="display:flex; align-items:center; gap:12px; font-size:11px; font-weight:normal; color:#cbd5e1; flex-wrap:wrap;">
                        <label style="display:inline-flex; align-items:center; gap:4px;">
                            분석기간(T):
                            <input type="number" step="0.05" min="0.1" max="1.0" class="khcm-unified-input" style="width:52px;" value="${meta.analysisPeriod}"
                                onchange="KHCM.updateMetaField('analysisPeriod', parseFloat(this.value) || 0.25)"> 시간
                        </label>
                        <label style="display:inline-flex; align-items:center; gap:4px;" title="0: 독립교차로(I=1.0), 0<Xu<=1: 상류 유입포화도 반영">
                            상류유입포화도(X<sub>u</sub>):
                            <input type="number" step="0.05" min="0" max="1.0" class="khcm-unified-input" style="width:52px;" value="${meta.upstreamSat || 0}"
                                onchange="KHCM.updateMetaField('upstreamSat', Math.max(0, Math.min(1, parseFloat(this.value) || 0)))">
                        </label>
                        ${renderExpandedToggleBadge(dirIds)}
                    </div>
                </div>
                <div class="foldable-content">
                    <div class="khcm-table-scroll custom-scroll">
                        ${KHCM.renderTrafficTableHtml(data, dirIds)}
                    </div>
                </div>
            </div>
        `;
    };

    /**
     * [3-2. 교차로 신호시간 & 현시순서] 테이블 렌더러
     */
    KHCM.renderSignalTimingTableHtml = function (data, dirIds) {
        const { activeMap, dis, tdCls } = buildActiveColHelpers(dirIds, data);
        const meta = data._meta || KHCM.createDefaultMeta();
        const cycle = meta.cycle || 100;
        const seqOptions = [
            { v: 'lead', l: '선행좌회전' },
            { v: 'lag', l: '후행좌회전' },
            { v: 'overlap_lead', l: '중복선행' },
            { v: 'overlap_lag', l: '중복후행' },
            { v: 'simultaneous', l: '좌·직동시 (G=G_LT)' }
        ];

        let html = `
            <div style="display:flex; justify-content:space-between; align-items:center; margin:10px 0 6px; padding:6px 10px; background:rgba(0,0,0,0.25); border:1px solid #334155; border-radius:4px; font-size:11px; flex-wrap:wrap; gap:8px;">
                <div style="color:#f59e0b; font-weight:700;">⏱️ 교차로 신호계획 및 접근로별 신호시간 (단위: 초)</div>
                <div style="display:flex; align-items:center; gap:10px;">
                    <label style="display:inline-flex; align-items:center; gap:4px; color:#e2e8f0;">
                        신호주기 (C):
                        <input type="number" min="20" max="300" class="khcm-unified-input" style="width:55px; color:#38bdf8; font-weight:bold;" value="${cycle}"
                            onchange="KHCM.updateMetaField('cycle', parseInt(this.value, 10) || 100, true)"> 초
                    </label>
                </div>
            </div>
            <table class="${getUnifiedTableClass(dirIds)}">
                ${getAppTableHeaderHtml(dirIds, data)}
                <tbody>
                    <tr>
                        <td rowspan="5" class="sec-label" style="color:#a78bfa;">신호시간</td>
                        <td class="th-sub-label">좌회전 현시순서</td>
                        ${dirIds.map(dirId => {
                            const curSeq = data[dirId].signal.phaseSeq || 'lead';
                            return `<td ${tdCls(dirId)}>
                                <select class="khcm-unified-input" style="max-width:135px; width:100%;" ${dis(dirId)}
                                    onchange="KHCM.updateField('${dirId}', 'signal.phaseSeq', this.value, true)">
                                    ${seqOptions.map(o => `<option value="${o.v}" ${curSeq === o.v ? 'selected' : ''}>${o.l}</option>`).join('')}
                                </select>
                            </td>`;
                        }).join('')}
                    </tr>
                    <tr>
                        <td class="th-sub-label">직진·좌회전 녹색<br><span style="font-size:9.5px; color:#888;">(G / G<sub>LT</sub>)</span></td>
                        ${dirIds.map(dirId => {
                            const tm = data[dirId].signal.timing || {};
                            return `<td ${tdCls(dirId)} style="font-size:10.5px;">
                                G: <input type="number" min="0" class="khcm-unified-input" style="width:42px;" value="${tm.G ?? 25}" ${dis(dirId)}
                                    onchange="KHCM.updateField('${dirId}', 'signal.timing.G', parseFloat(this.value) || 0)">
                                &nbsp;G<sub>LT</sub>: <input type="number" min="0" class="khcm-unified-input" style="width:42px;" value="${tm.G_LT ?? 17}" ${dis(dirId)}
                                    onchange="KHCM.updateField('${dirId}', 'signal.timing.G_LT', parseFloat(this.value) || 0)">
                            </td>`;
                        }).join('')}
                    </tr>
                    <tr>
                        <td class="th-sub-label">황색·전적색<br><span style="font-size:9.5px; color:#888;">(Y / AR)</span></td>
                        ${dirIds.map(dirId => {
                            const tm = data[dirId].signal.timing || {};
                            return `<td ${tdCls(dirId)} style="font-size:10.5px;">
                                Y: <input type="number" min="0" step="0.5" class="khcm-unified-input" style="width:42px;" value="${tm.Y ?? 3}" ${dis(dirId)}
                                    onchange="KHCM.updateField('${dirId}', 'signal.timing.Y', parseFloat(this.value) || 0)">
                                &nbsp;AR: <input type="number" min="0" step="0.5" class="khcm-unified-input" style="width:42px;" value="${tm.allRed ?? 0}" ${dis(dirId)}
                                    onchange="KHCM.updateField('${dirId}', 'signal.timing.allRed', parseFloat(this.value) || 0)">
                            </td>`;
                        }).join('')}
                    </tr>
                    <tr>
                        <td class="th-sub-label">상충 보행·적색구간<br><span style="font-size:9.5px; color:#888;">(R1 / G<sub>ped</sub> / R2)</span></td>
                        ${dirIds.map(dirId => {
                            const tm = data[dirId].signal.timing || {};
                            return `<td ${tdCls(dirId)} style="font-size:10px;">
                                R1:<input type="number" min="0" class="khcm-unified-input" style="width:36px;" value="${tm.R1 ?? 0}" ${dis(dirId)}
                                    onchange="KHCM.updateField('${dirId}', 'signal.timing.R1', parseFloat(this.value) || 0)">
                                Gp:<input type="number" min="0" class="khcm-unified-input" style="width:36px;" value="${tm.G_ped ?? 0}" ${dis(dirId)}
                                    onchange="KHCM.updateField('${dirId}', 'signal.timing.G_ped', parseFloat(this.value) || 0)">
                                R2:<input type="number" min="0" class="khcm-unified-input" style="width:36px;" value="${tm.R2 ?? 0}" ${dis(dirId)}
                                    onchange="KHCM.updateField('${dirId}', 'signal.timing.R2', parseFloat(this.value) || 0)">
                            </td>`;
                        }).join('')}
                    </tr>
                    <tr>
                        <td class="th-sub-label">우회전 전용신호<br><span style="font-size:9.5px; color:#888;">(G<sub>RT</sub>)</span></td>
                        ${dirIds.map(dirId => {
                            const sig = data[dirId].signal;
                            const tm = sig.timing || {};
                            const active = activeMap[dirId];
                            return `<td ${tdCls(dirId)} style="font-size:10.5px;">
                                G<sub>RT</sub>: <input type="number" min="0" class="khcm-unified-input" style="width:45px;" value="${tm.G_RT ?? 0}"
                                    ${(!active || !sig.rightSignal) ? 'disabled' : ''} ${active && !sig.rightSignal ? 'style="opacity:0.35;"' : ''}
                                    onchange="KHCM.updateField('${dirId}', 'signal.timing.G_RT', parseFloat(this.value) || 0)"> 초
                            </td>`;
                        }).join('')}
                    </tr>
                </tbody>
            </table>
        `;
        return html;
    };

    /**
     * 신호조건 내 분석시간 선택(0시~24시) 컨트롤 바 렌더러
     */
    KHCM.renderAnalysisTimeBarHtml = function (jid, data) {
        const meta = (data && data._meta) ? data._meta : KHCM.createDefaultMeta();
        const curHour = (typeof meta.analysisHour === 'number') ? meta.analysisHour : 8;
        const curDayIdx = (typeof meta.analysisDayIdx === 'number') ? meta.analysisDayIdx : -1;

        const j = (typeof STATE !== 'undefined' && STATE.junctions && jid) ? STATE.junctions[jid] : null;
        const todCtx = j ? resolveSignalContextForHour(j, curHour, curDayIdx >= 0 ? curDayIdx : null) : null;

        const activeInfo = meta.activeTodInfo || (todCtx ? {
            startTime: (todCtx.sch && todCtx.sch.h !== undefined && todCtx.sch.h !== -1)
                ? `${String(todCtx.sch.h).padStart(2, '0')}:${String(todCtx.sch.m || 0).padStart(2, '0')}`
                : '기본',
            todNo: (todCtx.sch && todCtx.sch.idx) ? todCtx.sch.idx : (todCtx.planIdx + 1),
            cycle: meta.cycle || 100,
            phaseCount: (meta.phases || []).length
        } : null);

        const hourOptions = Array.from({ length: 25 }, (_, h) => {
            const hh = String(h).padStart(2, '0');
            return `<option value="${h}" ${curHour === h ? 'selected' : ''}>${h}시 (${hh}:00)</option>`;
        }).join('');

        const dayOptions = [
            { v: -1, l: '자동 (주간계획 기준)' },
            { v: 0, l: '일계획 1 (평일)' },
            { v: 1, l: '일계획 2 (토/휴일)' },
            { v: 2, l: '일계획 3' },
            { v: 3, l: '일계획 4' },
            { v: 4, l: '일계획 5' }
        ].map(o => `<option value="${o.v}" ${curDayIdx === o.v ? 'selected' : ''}>${o.l}</option>`).join('');

        const statusBadge = activeInfo
            ? `<span style="padding:3px 9px; border-radius:999px; background:rgba(16,185,129,0.12); border:1px solid rgba(16,185,129,0.35); color:#6ee7b7; font-size:10.5px; font-weight:600;">
                적용 TOD: ${activeInfo.startTime} 시작 · 플랜 #${activeInfo.todNo} · 주기 ${meta.cycle || activeInfo.cycle}초 (${activeInfo.phaseCount || 0}현시)
               </span>`
            : `<span style="padding:3px 9px; border-radius:999px; background:rgba(148,163,184,0.12); border:1px solid rgba(148,163,184,0.3); color:#cbd5e1; font-size:10.5px;">
                기본 신호조건 적용 (${curHour}시)
               </span>`;

        return `
            <div id="khcm-analysis-time-bar" style="margin-bottom:10px; padding:10px 12px; background:rgba(15,23,42,0.75); border:1px solid rgba(56,189,248,0.35); border-radius:6px;">
                <div style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:8px;">
                    <div style="display:flex; align-items:center; gap:8px; flex-wrap:wrap;">
                        <span style="color:#38bdf8; font-weight:800; font-size:11.5px;">🕒 분석시간 선택 (0시 ~ 24시 · 신호조건 자동반영)</span>
                        <select id="khcm-analysis-hour-select" class="khcm-unified-input" style="width:auto; max-width:130px; height:25px; text-align:left; padding:0 8px; border-color:#38bdf8; color:#e0f2fe; font-weight:700;"
                            onchange="KHCM.selectAnalysisHour(this.value)">
                            ${hourOptions}
                        </select>
                        <select id="khcm-analysis-day-select" class="khcm-unified-input" style="width:auto; max-width:155px; height:25px; text-align:left; padding:0 8px;"
                            onchange="KHCM.selectAnalysisHour(${curHour}, this.value)">
                            ${dayOptions}
                        </select>
                    </div>
                    ${statusBadge}
                </div>
            </div>
        `;
    };

    KHCM.renderSignalPageHtml = function (data, analysis, dirIds) {
        return `
            ${KHCM.renderCommonActionBar(KHCM.currentJid)}
            <div class="sigma-panel mb-15">
                <div class="card-title" style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:8px;">
                    <span>🚦 접근로 신호조건 (분석시간 선택 / 신호등 유형 / 보행신호 / 우회전신호 / 교통안전표지 / 신호시간)</span>
                    ${renderExpandedToggleBadge(dirIds)}
                </div>
                <div class="foldable-content">
                    ${KHCM.renderAnalysisTimeBarHtml(KHCM.currentJid, data)}
                    <div class="khcm-table-scroll custom-scroll">
                        ${KHCM.renderSignalTableHtml(data, dirIds)}
                        ${KHCM.renderSignalTimingTableHtml(data, dirIds)}
                    </div>
                </div>
            </div>

            <!-- 종합 분석 결과 패널 (운영통계 sigma-panel 일체형) -->
            <div class="sigma-panel" id="khcm-signal-report-container">
                <div class="card-title">
                    <span>📊 2026 KHCM 차로군별 용량 및 지체도 분석 결과</span>
                </div>
                <div class="foldable-content">
                    ${analysis ? KHCM.renderAnalysisReportHtml(analysis, dirIds) : ''}
                </div>
            </div>
        `;
    };

    function registerKhcmRoadGrids(jid, dirIds) {
        if (typeof window.SIGMA_LANE_DRAW === 'undefined' || typeof window.SIGMA_LANE_DRAW.registerGrid !== 'function') return;
        const targetJid = jid || KHCM.currentJid;
        (dirIds || KHCM.getActiveDirIds(targetJid)).forEach(dirId => {
            window.SIGMA_LANE_DRAW.registerGrid(`khcm-${dirId}`, {
                dirId,
                getMovements: () => {
                    const cur = KHCM.getJunctionData(targetJid || KHCM.currentJid);
                    return (cur && cur[dirId] && cur[dirId].geom && cur[dirId].geom.movements) || [];
                },
                isDisabled: () => !KHCM.isApproachActive(targetJid || KHCM.currentJid, dirId),
                onApplyBatch: (dId, changes) => KHCM.updateMovementBatch(dId, changes)
            });
        });
    }

    KHCM.syncExpandedTabs = function (jid) {
        const targetJid = jid || KHCM.currentJid || (typeof STATE !== 'undefined' ? STATE.activeJid : null);
        if (!targetJid) return;
        ['khcm-road', 'khcm-traffic', 'khcm-signal'].forEach(t => {
            KHCM.renderTab(t, targetJid);
        });
    };

    /**
     * 특정 탭 렌더링 함수
     */
    KHCM.renderTab = function (tabName, jid) {
        KHCM.injectStyles();
        if (jid) KHCM.currentJid = jid;
        if (!KHCM.currentJid && typeof STATE !== 'undefined') {
            KHCM.currentJid = STATE.activeJid;
        }
        if (!KHCM.currentJid) return;

        const data = KHCM.getJunctionData(KHCM.currentJid);
        const analysis = KHCM.calculate(KHCM.currentJid);
        const dirIds = KHCM.getActiveDirIds(KHCM.currentJid);

        if (tabName === 'khcm-road') {
            const container = document.getElementById('overlay-tab-khcm-road');
            if (container) {
                container.innerHTML = KHCM.renderRoadPageHtml(data, analysis, dirIds);
                registerKhcmRoadGrids(KHCM.currentJid, dirIds);
            }
        } else if (tabName === 'khcm-traffic') {
            const container = document.getElementById('overlay-tab-khcm-traffic');
            if (container) container.innerHTML = KHCM.renderTrafficPageHtml(data, analysis, dirIds);
        } else if (tabName === 'khcm-signal') {
            const container = document.getElementById('overlay-tab-khcm-signal');
            if (container) container.innerHTML = KHCM.renderSignalPageHtml(data, analysis, dirIds);
        }
    };

    /**
     * 메인/단일 컨테이너 렌더링 함수 (호환용)
     */
    KHCM.render = function (containerId, jid) {
        KHCM.injectStyles();
        const container = (typeof containerId === 'string') ? document.getElementById(containerId) : containerId;
        if (!container) return;

        if (jid) KHCM.currentJid = jid;
        if (!KHCM.currentJid && typeof STATE !== 'undefined') {
            KHCM.currentJid = STATE.activeJid;
        }
        if (!KHCM.currentJid) {
            container.innerHTML = `<div style="padding:40px; text-align:center; color:#94a3b8;">교차로를 먼저 선택해 주십시오.</div>`;
            return;
        }

        const data = KHCM.getJunctionData(KHCM.currentJid);
        const analysis = KHCM.calculate(KHCM.currentJid);
        const dirIds = KHCM.getActiveDirIds(KHCM.currentJid);

        container.innerHTML = KHCM.renderSignalPageHtml(data, analysis, dirIds);
    };

    /**
     * 차로군별 2026 KHCM 상세 분석 결과 보고서 테이블 (운영통계 스타일 일체화)
     */
    KHCM.renderAnalysisReportHtml = function (analysis, dirIds) {
        if (!analysis) return '';
        const intLos = analysis.intersection.los;
        const intDelay = analysis.intersection.weightedDelay;
        const intVC = analysis.intersection.maxVC;
        const intVol = analysis.intersection.totalVolume;
        const intCap = analysis.intersection.totalCapacity || 0;

        let html = `
            <!-- KPI 미니 요약 바 -->
            <div style="display:grid; grid-template-columns: repeat(auto-fit, minmax(145px, 1fr)); gap:10px; margin-bottom:12px;">
                <div class="khcm-mini-kpi" style="border-left: 3px solid ${KHCM.getLOSColor(intLos)};">
                    <span style="font-size:10px; color:#888; font-weight:600;">종합 서비스수준</span>
                    <span style="font-size:16px; font-weight:bold; color:${KHCM.getLOSColor(intLos)};">LOS ${intLos}</span>
                </div>
                <div class="khcm-mini-kpi">
                    <span style="font-size:10px; color:#888; font-weight:600;">평균 접근지체 (d)</span>
                    <span style="font-size:16px; font-weight:bold; color:#fff;">${intDelay} <span style="font-size:10.5px; font-weight:normal; color:#888;">초/대</span></span>
                </div>
                <div class="khcm-mini-kpi">
                    <span style="font-size:10px; color:#888; font-weight:600;">교차로 용량 (c)</span>
                    <span style="font-size:16px; font-weight:bold; color:#38bdf8;">${intCap.toLocaleString()} <span style="font-size:10.5px; font-weight:normal; color:#888;">대/시</span></span>
                </div>
                <div class="khcm-mini-kpi">
                    <span style="font-size:10px; color:#888; font-weight:600;">최대 임계 V/C</span>
                    <span style="font-size:16px; font-weight:bold; color:${intVC > 1.0 ? '#ef4444' : (intVC > 0.85 ? '#f59e0b' : '#38bdf8')};">${intVC}</span>
                </div>
                <div class="khcm-mini-kpi">
                    <span style="font-size:10px; color:#888; font-weight:600;">분석 총교통량</span>
                    <span style="font-size:16px; font-weight:bold; color:#fff;">${intVol.toLocaleString()} <span style="font-size:10.5px; font-weight:normal; color:#888;">대/시</span></span>
                </div>
            </div>

            <!-- 접근로·방향별 용량 및 지체도 분석표 -->
            <div class="khcm-table-scroll custom-scroll">
                <table class="khcm-unified-table">
                    <thead>
                        <tr>
                            <th style="width:115px;">접근로</th>
                            <th>방향</th>
                            <th>관측(대/시)</th>
                            <th>환산(v<sub>pce</sub>)</th>
                            <th>환산용량(c<sub>pce</sub>)</th>
                            <th>실용량(c)</th>
                            <th>포화도(X)</th>
                            <th>균일(d<sub>U</sub>)</th>
                            <th>연동(PF)</th>
                            <th>증분(d<sub>I</sub>)</th>
                            <th>초기대기(d<sub>Q</sub>)</th>
                            <th>접근지체(d)</th>
                            <th>LOS</th>
                        </tr>
                    </thead>
                    <tbody>
        `;

        const reportIds = Array.isArray(dirIds) && dirIds.length > 0
            ? dirIds
            : KHCM.getActiveDirIds(KHCM.currentJid);
        const reportApproaches = KHCM.APPROACHES.filter(app =>
            reportIds.includes(app.id) && KHCM.isApproachActive(KHCM.currentJid, app.id)
        );

        if (reportApproaches.length === 0) {
            html += `<tr><td colspan="13" style="padding:14px; color:#94a3b8;">활성화된 접근로가 없습니다. 상단 접근로 체크박스를 선택해 주십시오.</td></tr>`;
        }

        reportApproaches.forEach(app => {
            const res = analysis.approaches[app.id];
            if (!res || !res.laneGroups || res.laneGroups.length === 0) return;

            const groupCount = res.laneGroups.length;
            res.laneGroups.forEach((lg, idx) => {
                const vcColor = lg.vc >= 1.0 ? '#ef4444' : (lg.vc > 0.85 ? '#f59e0b' : '#10b981');
                html += `
                    <tr>
                        ${idx === 0 ? `<td rowspan="${groupCount}" style="background:rgba(0,0,0,0.3); font-weight:700; color:#cbd5e1; border:1px solid #444;">
                            ${formatApproachLabelHtml(app)}<br>
                            <span style="font-size:10.5px; color:${KHCM.getLOSColor(res.los)};">${res.averageDelay}s (LOS ${res.los})</span><br>
                            <span style="font-size:9.5px; color:#888;">용량 ${res.totalCapacity} / X<sub>app</sub> ${res.xApp}</span>
                        </td>` : ''}
                        <td style="font-weight:600; color:#f8fafc; border:1px solid #444;">${lg.name}</td>
                        <td style="border:1px solid #444;">${lg.volumeTotal}</td>
                        <td style="color:#38bdf8; font-weight:600; border:1px solid #444;">${lg.vPce}</td>
                        <td style="border:1px solid #444;">${lg.cPce}</td>
                        <td style="border:1px solid #444;">${lg.c}</td>
                        <td style="font-weight:700; border:1px solid #444; color:${vcColor};">${lg.vc.toFixed(2)}</td>
                        <td style="border:1px solid #444;">${lg.dU}</td>
                        <td style="border:1px solid #444; color:#cbd5e1;">${lg.pf}</td>
                        <td style="border:1px solid #444;">${lg.d2}</td>
                        <td style="border:1px solid #444; color:${lg.d3 > 0 ? '#f59e0b' : '#64748b'};">${lg.d3}</td>
                        <td style="font-weight:700; color:#f8fafc; border:1px solid #444;">${lg.d}</td>
                        <td style="border:1px solid #444;">
                            <span style="display:inline-block; padding:1px 6px; border-radius:4px; font-weight:bold; font-size:10.5px; background:${KHCM.getLOSColor(lg.los)}; color:#fff;">
                                ${lg.los}
                            </span>
                        </td>
                    </tr>
                `;
            });
        });

        html += `
                    </tbody>
                </table>
            </div>
        `;

        if (typeof window.KHCM_PROCESS_VIEW === 'object' && typeof window.KHCM_PROCESS_VIEW.renderDetailedProcessHtml === 'function') {
            html += window.KHCM_PROCESS_VIEW.renderDetailedProcessHtml(analysis, reportApproaches, formatApproachLabelHtml);
            return html;
        }

        html += `
            <!-- 2026 KHCM 5단계 상세 분석 프로세스 (폴백) -->
            <div style="margin-top:10px; padding:8px 10px; background:rgba(0,0,0,0.22); border:1px solid #334155; border-radius:5px;">
                <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:8px;">
                    <div style="font-size:11px; font-weight:700; color:#38bdf8;">
                        🔍 2026 KHCM 5단계 상세 분석 프로세스 (차로군 분류 · 단계별 산출 근거)
                    </div>
                    <button type="button" class="sigma-btn" style="padding:2px 8px; font-size:10px; background:#1e293b; border:1px solid #475569; color:#cbd5e1;"
                        onclick="const el=document.getElementById('khcm-5stage-body'); if(el){ const show=el.style.display==='none'; el.style.display=show?'block':'none'; this.textContent=show?'접기 ▲':'상세 과정 펼치기 ▼'; }">
                        접기 ▲
                    </button>
                </div>
                <div id="khcm-5stage-body" style="display:block;">
                    <div style="display:grid; grid-template-columns: repeat(auto-fit, minmax(360px, 1fr)); gap:8px; font-size:10px; color:#cbd5e1;">
                        ${reportApproaches.map(app => {
                            const res = analysis.approaches[app.id];
                            if (!res || !res.lanes) return '';
                            const v9 = res.v9 || null;
                            const s1 = v9 ? v9.step1 : null;
                            const s2 = v9 ? v9.step2 : null;
                            const s3 = v9 ? v9.step3 : null;
                            const s4 = v9 ? v9.step4 : null;
                            const s5 = v9 ? v9.step5 : null;
                            const sr = v9 && v9.sharedRightTurn ? v9.sharedRightTurn : null;

                            const corr = res.correction || {};
                            const mov = res.movements || {};
                            const dirs = res.directions || {};
                            const activeDirs = ['u', 'l', 't', 'r'].filter(d => (dirs[d] && (dirs[d].vPce > 0 || dirs[d].cPce > 0)));
                            const dirLabel = { u: '유턴', l: '좌회전', t: '직진', r: '우회전' };

                            const s1Text = activeDirs.map(d => {
                                const vp = corr.vPce ? (corr.vPce[d] || 0).toFixed(1) : (dirs[d].vPce || 0).toFixed(1);
                                const phv = corr.pHV ? ((corr.pHV[d] || 0) * 100).toFixed(1) : ((dirs[d].pHV || 0) * 100).toFixed(1);
                                return `${dirLabel[d]}(v<sub>pce</sub>=${vp}, p<sub>HV</sub>=${phv}%)`;
                            }).join(' · ');
                            const s1Extra = s1 ? ` · 보정차로=${s1.nAdj}차로[${s1.laneNames.filter(x => x !== '-').join(', ')}]${s1.sSrTh > 0 ? ` · 대기공간 S<sub>SR</sub>=${s1.sSrTh.toFixed(1)}대` : ''}` : '';

                            const leftModeTxt = mov.leftMode === 'pplt'
                                ? `겸용(LTOG=${(mov.gLTOG || 0).toFixed(1)}s, LTPM=${(mov.gLTPM || 0).toFixed(1)}s, t<sub>QC</sub>=${(mov.tQCO || 0).toFixed(1)}s)`
                                : (mov.leftMode === 'prot' ? `LTOG(g=${(mov.gLTOG || 0).toFixed(1)}s)` : `비보호(LTPM=${(mov.gLTPM || 0).toFixed(1)}s)`);
                            const rightModeTxt = corr.rightSignal
                                ? `RTOG(g=${(mov.gRTOG || 0).toFixed(1)}s)`
                                : `RTOR1=${(mov.gRTOR1 || 0).toFixed(1)}s / RTOR2=${(mov.gRTOR2 || 0).toFixed(1)}s / RTOG=${(mov.gRTOG || 0).toFixed(1)}s`;
                            const s2Text = `좌:${leftModeTxt} · 직:THOG(g=${(mov.gTHOG || 0).toFixed(1)}s) · 우:${rightModeTxt}`;

                            const laneRows = res.lanes.map((l, idx) => {
                                const li = l.laneNo - 1;
                                const vSum = s3 ? (s3.v_pce_lane[li] || 0).toFixed(1) : (((l.v && (l.v.u + l.v.l + l.v.t + l.v.r)) || 0).toFixed(1));
                                const cSum = s4 ? (s4.c_pce[li] || 0).toFixed(1) : (((l.cPce && (l.cPce.u + l.cPce.l + l.cPce.t + l.cPce.r)) || 0).toFixed(1));
                                const sVal = s4 ? Math.round(s4.s_pce[li] || 0) : '-';
                                const dVal = s5 ? (s5.d_lane[li] || 0).toFixed(1) : '-';
                                const pfVal = s5 && s5.PF_lane[li] !== undefined ? s5.PF_lane[li].toFixed(3) : '-';
                                return `<span style="display:inline-block; background:#0f172a; border:1px solid #334155; border-radius:3px; padding:2px 6px; margin:1px 3px 2px 0;">
                                    ${l.laneNo}차로[${l.rawType}→<b style="color:#38bdf8;">${l.actualType}</b>]: v=${vSum}, s=${sVal}, c=${cSum}, X=${(l.X || 0).toFixed(2)}, PF=${pfVal}, d=${dVal}s
                                </span>`;
                            }).join('');

                            const nonNegTxt = s3 ? `<span style="font-size:9.5px; color:${s3.nonNegativityOk ? '#4ade80' : '#f59e0b'};">(${s3.nonNegativityMsg})</span>` : '';
                            const srTxt = (sr && sr.hasSharedRightTurn)
                                ? `<div style="font-size:9.5px; color:#94a3b8; margin-top:1px;">[직·우 공용 8회 반복해] V<sub>RTOG</sub>=${sr.V_RTOG.toFixed(1)}, v<sub>TH,SR</sub>=${sr.v_TH_SR.toFixed(1)}, V<sub>RTOR1</sub>=${sr.V_RTOR1.toFixed(1)}, V<sub>RTOR2</sub>=${sr.V_RTOR2.toFixed(1)}</div>`
                                : '';

                            const lgRows = (res.laneGroupsDetail || []).map(g => {
                                return `<span style="display:inline-block; background:rgba(56,189,248,0.1); border:1px solid rgba(56,189,248,0.35); border-radius:3px; padding:1px 5px; margin:1px 2px 1px 0; color:#e0f2fe;">
                                    [${g.laneNumbers}차로: <b>${g.name}</b>] v<sub>pce</sub>=${g.vPce.toFixed(1)}, c<sub>pce</sub>=${g.cPce.toFixed(1)}, X=${g.X_LG.toFixed(2)}, d<sub>I</sub>=${g.dI.toFixed(1)}s
                                </span>`;
                            }).join('');

                            const s5Text = `X<sub>app</sub>=${(res.xApp || 0).toFixed(2)}, 연동I=${(res.I || 1).toFixed(3)}, f<sub>g</sub>=${res.params ? res.params.fg : 1}, 평균지체=<b style="color:#fbbf24;">${res.averageDelay}초/대 (LOS ${res.los})</b>`;

                            return `<div style="background:rgba(15,23,42,0.75); padding:7px 9px; border-radius:4px; border:1px solid #1e293b; line-height:1.45;">
                                <div style="color:#38bdf8; font-weight:700; font-size:10.5px; margin-bottom:4px; border-bottom:1px solid #1e293b; padding-bottom:2px;">
                                    ${formatApproachLabelHtml(app)}
                                </div>
                                <div><span style="color:#94a3b8; font-weight:600;">[1단계 입력보정]</span> ${s1Text || '교통량 없음'}${s1Extra}</div>
                                <div><span style="color:#94a3b8; font-weight:600;">[2단계 이동류/신호]</span> ${s2Text}</div>
                                <div style="margin-top:2px;"><span style="color:#94a3b8; font-weight:600;">[3·4단계 차로별 수요·용량·지체]</span> ${nonNegTxt}<div style="margin-top:1px;">${laneRows}</div>${srTxt}</div>
                                <div style="margin-top:2px;"><span style="color:#94a3b8; font-weight:600;">[차로군 분류 및 증분지체]</span><div style="margin-top:1px;">${lgRows}</div></div>
                                <div style="margin-top:2px;"><span style="color:#94a3b8; font-weight:600;">[5단계 접근로 판정]</span> ${s5Text}</div>
                            </div>`;
                        }).join('')}
                    </div>
                </div>
            </div>
        `;
        return html;
    };

    KHCM.mountToOverlay = function (jid) {
        KHCM.currentJid = jid;

        // 1. 기존 임시 서브탭 네비게이션이 남아있다면 완전히 제거 (운영통계 탭 원상 복원)
        const oldNav = document.getElementById('optstats-subnav');
        if (oldNav) oldNav.remove();
        const oldKhcm = document.getElementById('khcm-analysis-container');
        if (oldKhcm) oldKhcm.remove();

        // 2. 운영통계 탭 내부의 기본 컨트롤들 표시 복원
        const optTab = document.getElementById('overlay-tab-optstats');
        if (optTab) {
            optTab.querySelectorAll('.sigma-panel, div').forEach(el => {
                if (el.id !== 'opt-controls' && el.id !== 'lane-fields-unified') {
                    if (el.style.display === 'none' && !el.classList.contains('foldable-content')) {
                        el.style.display = '';
                    }
                }
            });
        }

        // 3. 운영통계 횡단보도 길이 -> 도로조건 횡단보도 유무 동기화 (프리셋 제외)
        const jObj = (typeof STATE !== 'undefined' && STATE.junctions && jid) ? STATE.junctions[jid] : null;
        const mData = KHCM.getJunctionData(jid);
        if (mData && jObj && jObj.optimizerState && !(mData._meta && mData._meta.activePreset)) {
            KHCM.APPROACHES.forEach(app => {
                const legOpt = jObj.optimizerState[app.optId];
                if (mData[app.id] && mData[app.id].geom && legOpt) {
                    mData[app.id].geom.crosswalk = KHCM.hasOptCrosswalkLength(legOpt);
                }
            });
            KHCM.saveJunctionData(jid);
        }

        // 4. 도로조건, 교통조건, 신호조건 3개 컨테이너에 각각 선제적 렌더링
        KHCM.renderTab('khcm-road', jid);
        KHCM.renderTab('khcm-traffic', jid);
        KHCM.renderTab('khcm-signal', jid);
    };

    // 글로벌 노출
    window.KHCM = KHCM;

    // 자동 후킹 및 마운트 감지기
    function installHooks() {
        if (typeof window.openStatsOverlay === 'function' && !window.openStatsOverlay.__khcmHooked) {
            const origStats = window.openStatsOverlay;
            window.openStatsOverlay = function (jid) {
                origStats.apply(this, arguments);
                const activeJid = jid || (typeof STATE !== 'undefined' ? STATE.activeJid : null) || window._currentOverlayJid;
                
                // 4개 탭 버튼('운영통계', '도로조건', '교통조건', '신호조건') 활성화
                ['optstats', 'khcm-road', 'khcm-traffic', 'khcm-signal'].forEach(t => {
                    const btn = document.getElementById('tab-btn-' + t);
                    if (btn) btn.style.display = '';
                });
                ['phase', 'sigmap', 'baseinfo', 'khcm'].forEach(t => {
                    const btn = document.getElementById('tab-btn-' + t);
                    if (btn) btn.style.display = 'none';
                });

                setTimeout(() => {
                    if (KHCM && typeof KHCM.mountToOverlay === 'function') {
                        KHCM.mountToOverlay(activeJid);
                    }
                }, 50);
            };
            window.openStatsOverlay.__khcmHooked = true;
        }

        if (typeof window.switchOverlayTab === 'function' && !window.switchOverlayTab.__khcmHooked) {
            const origSwitch = window.switchOverlayTab;
            window.switchOverlayTab = function (tabName) {
                origSwitch.apply(this, arguments);
                if (tabName.startsWith('khcm-')) {
                    const activeJid = (typeof STATE !== 'undefined' ? STATE.activeJid : null) || window._currentOverlayJid;
                    setTimeout(() => {
                        if (KHCM && typeof KHCM.renderTab === 'function') {
                            KHCM.renderTab(tabName, activeJid);
                        }
                    }, 20);
                }
            };
            window.switchOverlayTab.__khcmHooked = true;
        }
    }

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', installHooks);
    } else {
        installHooks();
    }
    setInterval(installHooks, 1000);

})();
