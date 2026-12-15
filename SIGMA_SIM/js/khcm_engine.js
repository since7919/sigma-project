/**
 * ==============================================================================
 * SIGMA_SIM - 2026 도로용량편람(KHCM) 제8장 신호교차로 분석 엔진 어댑터
 * ==============================================================================
 * - 검증 코어(khcm_v9_core.js / window.KHCM2026)와 SIGMA_SIM 데이터 구조(jData)를 연결
 * - 8지 확장(기본 4지 + 대각 4지), 직접 타이밍 입력, SIGMA UI/운영통계요약 호환 보장
 */
(function (root) {
    'use strict';

    function getCore() {
        if (root && root.KHCM2026) return root.KHCM2026;
        if (typeof require === 'function') {
            try {
                return require('./khcm_v9_core.js');
            } catch (e) {
                return null;
            }
        }
        return null;
    }

    const DIRS = ['u', 'l', 't', 'r'];
    const DIR_NAME = { u: '유턴', l: '좌회전', t: '직진', r: '우회전' };
    const OPPOSITE_APP = {
        NB: 'SB', SB: 'NB', EB: 'WB', WB: 'EB',
        NEB: 'SWB', SWB: 'NEB', SEB: 'NWB', NWB: 'SEB'
    };
    const APP_LABEL = {
        EB: '동향', WB: '서향', SB: '남향', NB: '북향',
        SWB: '남서향', NWB: '북서향', NEB: '북동향', SEB: '남동향'
    };

    function getLOS(delay) {
        const core = getCore();
        if (core && typeof core.getLOS === 'function') return core.getLOS(delay, false);
        if (!Number.isFinite(delay) || delay <= 0) return 'A';
        if (delay <= 15.0) return 'A';
        if (delay <= 30.0) return 'B';
        if (delay <= 50.0) return 'C';
        if (delay <= 70.0) return 'D';
        if (delay <= 100.0) return 'E';
        if (delay <= 220.0) return 'F';
        return 'FF';
    }

    function mapLeftTurnPhaseType(sig) {
        const signs = sig.safetySigns || {};
        const tm = sig.timing || {};
        const G_LT = (tm.G_LT !== undefined) ? Number(tm.G_LT) : Number((sig.greenTime && sig.greenTime.l) || 0);
        if (signs.noLeftTurn || (signs.unprotectedLeft && G_LT <= 0)) {
            return '좌회전없음(비보호)';
        }
        if (sig.phaseSeq === 'simultaneous') return '좌·직동시';
        if (sig.phaseSeq === 'lag' || sig.phaseSeq === 'overlap_lag') return '후행좌회전';
        return '선행좌회전';
    }

    function mapUTurnTiming(sig) {
        const uc = sig.uTurnCondition || {};
        if (uc.onLeftTurn && uc.onPedSignal) return '좌회전시·보행신호시';
        if (uc.onLeftTurn) return '좌회전시';
        if (uc.onPedSignal) return '보행신호시';
        return '해당없음';
    }

    function mapSignalHeadType(sig) {
        if (sig.signalHeadType === '3color') {
            return (sig.threeColorDetail && sig.threeColorDetail.arrowGreen)
                ? '3색 화살표신호등'
                : '3색 원형신호등';
        }
        return '4색 차량신호등';
    }

    /**
     * SIGMA 단일 접근로 객체를 KHCM2026 입력 객체로 변환
     */
    function toV9Approach(appKey, idNum, oppIdNum, appData, isActive, metaCycle) {
        const geom = (appData && appData.geom) || {};
        const traffic = (appData && appData.traffic) || {};
        const signal = (appData && appData.signal) || {};
        const ch = geom.channelization || {};
        const signs = signal.safetySigns || {};
        const tm = signal.timing || {};
        const rawLanes = Math.max(1, Math.min(7, geom.lanes || 1));

        const lanes = Array.from({ length: 7 }, (_, i) => {
            if (i >= rawLanes) {
                return { width: 0, u: false, lt: false, th: false, rt: false, initialQueue: 0 };
            }
            const m = (geom.movements && geom.movements[i]) || { u: false, l: false, t: true, r: false };
            const w = (geom.laneWidths && geom.laneWidths[i]) || 3.0;
            const q = (traffic.initialQueue && traffic.initialQueue[i]) || 0;
            return {
                width: w,
                u: !!m.u,
                lt: !!m.l,
                th: !!m.t,
                rt: !!m.r,
                initialQueue: q
            };
        });

        const cycle = Math.max(20, signal.cycle || metaCycle || 100);
        const G = Math.max(0, tm.G !== undefined ? Number(tm.G) : Number((signal.greenTime && signal.greenTime.t) || 25));
        const G_LT = Math.max(0, tm.G_LT !== undefined ? Number(tm.G_LT) : Number((signal.greenTime && signal.greenTime.l) || 0));
        const Y = Math.max(0, tm.Y !== undefined ? Number(tm.Y) : Number(signal.yellowTime || 3));
        const allRed = Math.max(0, tm.allRed !== undefined ? Number(tm.allRed) : Number(signal.allRedTime || 0));
        const G_ped = (signal.pedSignal && geom.crosswalk) ? Math.max(0, Number(tm.G_ped || 0)) : 0;
        const R1 = Math.max(0, Number(tm.R1 || 0));
        const R2 = (tm.R2 !== undefined && tm.R2 !== null) ? Math.max(0, Number(tm.R2)) : Math.max(0, cycle - G - Y - G_ped - R1);
        const G_RT = Math.max(0, Number(tm.G_RT || 0));

        const oppOverrideRaw = geom.opposing && geom.opposing.opposingLanes;
        const opposingLanesOverride = (oppOverrideRaw !== undefined && oppOverrideRaw !== null && oppOverrideRaw !== '')
            ? Number(oppOverrideRaw)
            : null;

        return {
            id: idNum,
            appKey,
            name: APP_LABEL[appKey] || appKey,
            isActive,
            opposingApproachId: oppIdNum,
            opposingLanesOverride,
            grade: geom.grade || 0,
            hasCrosswalk: geom.crosswalk !== undefined ? !!geom.crosswalk : true,
            lanes,
            channelization: {
                hasUTurnBay: !!(ch.uTurnAuxEnabled || ch.uTurnAuxLength > 0),
                uTurnBayLength: ch.uTurnAuxLength || 0,
                hasRightTurnBay: !!(ch.rightTurnAuxEnabled || ch.rightTurnAuxLanes > 0 || ch.rightTurnAuxLength > 0),
                rightTurnBayLanes: ch.rightTurnAuxLanes || (ch.rightTurnAuxEnabled ? 1 : 0),
                rightTurnBayLength: ch.rightTurnAuxLength || 0,
                hasTrafficIsland: !!ch.hasIsland,
                islandStorageLength: ch.islandPocketLength || 0
            },
            phf: Math.max(0.25, Math.min(1.0, traffic.phf || 1.0)),
            volumes: {
                pc: {
                    u: (traffic.volumes && traffic.volumes.car && traffic.volumes.car.u) || 0,
                    lt: (traffic.volumes && traffic.volumes.car && traffic.volumes.car.l) || 0,
                    th: (traffic.volumes && traffic.volumes.car && traffic.volumes.car.t) || 0,
                    rt: (traffic.volumes && traffic.volumes.car && traffic.volumes.car.r) || 0
                },
                hv: {
                    u: (traffic.volumes && traffic.volumes.heavy && traffic.volumes.heavy.u) || 0,
                    lt: (traffic.volumes && traffic.volumes.heavy && traffic.volumes.heavy.l) || 0,
                    th: (traffic.volumes && traffic.volumes.heavy && traffic.volumes.heavy.t) || 0,
                    rt: (traffic.volumes && traffic.volumes.heavy && traffic.volumes.heavy.r) || 0
                }
            },
            arrivalRatePG: Math.max(0, Math.min(1, traffic.pGreen !== undefined ? traffic.pGreen : (G / cycle))),
            signal: {
                signalHeadType: mapSignalHeadType(signal),
                hasPedSignal: !!signal.pedSignal,
                hasRightTurnSignal: !!signal.rightSignal,
                leftTurnPhaseType: mapLeftTurnPhaseType(signal),
                phaseSeqCode: signal.phaseSeq || 'lead',
                throughPhaseStart: idNum,
                throughPhaseEnd: 0,
                leftTurnPhase: idNum,
                leadingRedR1: R1,
                timingOverride: { cycle, G, G_LT, Y, allRed, G_ped, R1, R2, G_RT }
            },
            signs: {
                uTurnAllowed: !!signal.uTurnAllowed,
                uTurnTiming: mapUTurnTiming(signal),
                noLeftTurn: !!signs.noLeftTurn,
                permissiveLeftTurn: !!signs.unprotectedLeft,
                noRightTurn: !!signs.noRightTurn,
                noRightTurnOnRed: !!signs.noRightOnRed
            }
        };
    }

    /**
     * KHCM2026 단일 접근로 분석 결과를 SIGMA_SIM UI/운영통계요약 호환 포맷으로 변환
     */
    function adaptV9ApproachResult(v9App, srcAppData, cycle, T) {
        const s1 = v9App.step1;
        const s2 = v9App.step2;
        const s3 = v9App.step3;
        const s4 = v9App.step4;
        const s5 = v9App.step5;
        const sr = v9App.sharedRightTurn || {};

        const fHVMap = { u: s1.fHV.u, l: s1.fHV.lt, t: s1.fHV.th, r: s1.fHV.rt };
        const pHVMap = { u: s1.pHV.u, l: s1.pHV.lt, t: s1.pHV.th, r: s1.pHV.rt };
        const vPceMap = { u: s1.vPce.u, l: s1.vPce.lt, t: s1.vPce.th, r: s1.vPce.rt };
        const vFlowMap = { u: s1.vFlowD.u, l: s1.vFlowD.lt, t: s1.vFlowD.th, r: s1.vFlowD.rt };

        // 차로별 출력 배열 (v9 차로수 기준)
        const laneOutputs = [];
        for (let i = 0; i < 7; i++) {
            const name = s1.laneNames[i];
            if (!name || name === '-') continue;
            const act = s3.actualLaneUse[i] || name;
            const lV = {
                u: s3.finalUT[i] || 0,
                l: s3.finalLT[i] || 0,
                t: s3.finalTH[i] || 0,
                r: s3.finalRT[i] || 0
            };
            const totV = Math.max(0, s3.v_pce_lane[i] || 0);
            const totCap = Math.max(0, s4.c_pce[i] || 0);
            const cDist = { u: 0, l: 0, t: 0, r: 0 };

            if (act === '직·우' && sr.hasSharedRightTurn) {
                cDist.t = sr.c_pce_THOG || 0;
                cDist.r = (sr.c_pce_RTOG || 0) + (sr.c_pce_RTOR1 || 0) + (sr.c_pce_RTOR2 || 0);
            } else if (totV > 0) {
                cDist.u = totCap * (lV.u / totV);
                cDist.l = totCap * (lV.l / totV);
                cDist.t = totCap * (lV.t / totV);
                cDist.r = totCap * (lV.r / totV);
            } else {
                if (act.includes('좌')) cDist.l = totCap;
                else if (act.includes('직')) cDist.t = totCap;
                else if (act.includes('우')) cDist.r = totCap;
                else if (act.includes('유')) cDist.u = totCap;
            }

            laneOutputs.push({
                laneNo: i + 1,
                rawType: name,
                actualType: act,
                laneGroup: s3.laneGroups[i] || act,
                v: lV,
                cPce: cDist,
                cTotal: totCap,
                cActual: s4.c_actual[i] || 0,
                X: s4.X_lane[i] || 0,
                d1: s4.d1_lane[i] || 0,
                d2: s5.d2_lane[i] || 0,
                d3: s5.d3_lane[i] || 0,
                pf: s5.PF_lane[i] !== undefined ? s5.PF_lane[i] : 1,
                d: s5.d_lane[i] || 0
            });
        }

        // 방향별 집계 (유/좌/직/우)
        const dirResults = {};
        const uiLaneGroups = [];
        let maxVC = 0;

        DIRS.forEach(d => {
            const vP = vPceMap[d] || 0;
            let cP = 0, wDU = 0, wDI = 0, wDQ = 0, wPF = 0, wD = 0;
            let activeLaneCnt = 0;

            laneOutputs.forEach(ln => {
                const lv = ln.v[d] || 0;
                cP += ln.cPce[d] || 0;
                if (lv > 0) {
                    activeLaneCnt++;
                    const duVal = (d === 'r' && ln.actualType === '직·우' && sr.hasSharedRightTurn)
                        ? (sr.d_U_RT || ln.d1)
                        : (d === 't' && ln.actualType === '직·우' && sr.hasSharedRightTurn)
                        ? (sr.d_U_THOG || ln.d1)
                        : ln.d1;
                    wDU += lv * duVal;
                    wDI += lv * ln.d2;
                    wDQ += lv * ln.d3;
                    wPF += lv * ln.pf;
                    wD += lv * ln.d;
                }
            });

            const fhv = fHVMap[d] || 1;
            const cVeh = cP * fhv;
            const vc = cP > 0 ? Number((vP / cP).toFixed(2)) : 0;
            if (vP > 0 && vc > maxVC) maxVC = vc;

            const dU = vP > 0 ? (wDU / vP) : 0;
            const dI = vP > 0 ? (wDI / vP) : 0;
            const dQ = vP > 0 ? (wDQ / vP) : 0;
            const pf = vP > 0 ? Number((wPF / vP).toFixed(3)) : 1.0;
            const dTot = vP > 0 ? (wD / vP) : 0;
            const los = getLOS(dTot);

            dirResults[d] = {
                id: d,
                name: DIR_NAME[d],
                vPce: vP,
                cPce: cP,
                cVeh,
                pHV: pHVMap[d] || 0,
                dU,
                dI,
                dQ,
                d: dTot,
                pf,
                vc,
                los
            };

            if (d === 'u' && vP <= 0) return;
            if (vP <= 0 && cP <= 0) return;

            const gShow = (d === 'l' && s2.g_LTOG > 0) ? s2.g_LTOG
                : (d === 'r' && srcAppData && srcAppData.signal && srcAppData.signal.rightSignal) ? s2.g_RTOG
                : s2.g_THOG;
            const sShow = gShow > 0 ? Math.round(cP * (cycle / gShow)) : 0;

            uiLaneGroups.push({
                id: d,
                name: DIR_NAME[d],
                volumeTotal: Math.round(s1.vD[d === 'l' ? 'lt' : d === 't' ? 'th' : d === 'r' ? 'rt' : 'u'] || 0),
                volumeCar: (srcAppData && srcAppData.traffic && srcAppData.traffic.volumes && srcAppData.traffic.volumes.car && srcAppData.traffic.volumes.car[d]) || 0,
                volumeHeavy: (srcAppData && srcAppData.traffic && srcAppData.traffic.volumes && srcAppData.traffic.volumes.heavy && srcAppData.traffic.volumes.heavy[d]) || 0,
                vPce: Number(vP.toFixed(1)),
                v: Number(vP.toFixed(1)),
                N: activeLaneCnt || 1,
                s: sShow,
                g: Number(gShow.toFixed(1)),
                gC: Number((gShow / cycle).toFixed(2)),
                cPce: Number(cP.toFixed(1)),
                c: Number(cVeh.toFixed(1)),
                vc,
                pf,
                dU: Number(dU.toFixed(1)),
                d1: Number(dU.toFixed(1)),
                d2: Number(dI.toFixed(1)),
                d3: Number(dQ.toFixed(1)),
                d: Number(dTot.toFixed(1)),
                los
            });
        });

        // 차로군 단위 상세 (groupStats)
        const laneGroupsDetail = Object.entries(v9App.groupStats || {}).map(([gName, gs]) => {
            const xGrp = gs.cSum > 0 ? (gs.vSum / gs.cSum) : 0;
            const firstIdx = gs.laneIndices[0] || 0;
            return {
                name: gName,
                laneNumbers: gs.laneIndices.map(i => i + 1).join(','),
                N_LG: gs.count,
                vPce: gs.vSum,
                cPce: gs.cSum,
                cPerLane: gs.cSum / Math.max(1, gs.count),
                X_LG: xGrp,
                Q_B: gs.qBSum / Math.max(1, gs.count),
                dI: s5.d2_lane[firstIdx] || 0
            };
        });

        // 5단계 요약에 쓰이는 최대 V/C는 차로군 기반 max도 반영
        laneOutputs.forEach(ln => {
            if (ln.cTotal > 0 && ln.X > maxVC) maxVC = Number(ln.X.toFixed(2));
        });

        return {
            totalVolume: Math.round(s1.vD.total || 0),
            totalVPce: Number((s5.totalDemand || 0).toFixed(1)),
            totalCPce: Number((s5.totalCapacityPce || 0).toFixed(1)),
            totalCapacity: Number((s5.totalCapacity || 0).toFixed(1)),
            xApp: Number((s5.avgX || 0).toFixed(2)),
            I: Number((s5.I_factor || 1).toFixed(3)),
            averageDelay: Number((s5.avgDelay || 0).toFixed(1)),
            maxVC: Number(maxVC.toFixed(2)),
            los: v9App.isActive ? s5.los : 'A',
            directions: dirResults,
            laneGroupsDetail,
            laneGroups: uiLaneGroups,
            lanes: laneOutputs,
            laneValidation: v9App.laneValidation,
            movements: {
                leftMode: s2.g_LTOG > 0 ? (s2.g_LTPM > 0 ? 'pplt' : 'prot') : (s2.g_LTPM > 0 ? 'unprot' : 'none'),
                gTHOG: s2.g_THOG,
                gLTOG: s2.g_LTOG,
                gLTPM: s2.g_LTPM,
                gRTOG: s2.g_RTOG,
                gRTOR1: s2.g_RTOR1,
                gRTOR2: s2.g_RTOR2,
                tQCO: s2.t_QC_O
            },
            correction: {
                phf: srcAppData && srcAppData.traffic ? (srcAppData.traffic.phf || 1.0) : 1.0,
                fg: s3.fG,
                pHV: pHVMap,
                fHV: fHVMap,
                vPce: vPceMap,
                v: vFlowMap,
                rightSignal: !!(srcAppData && srcAppData.signal && srcAppData.signal.rightSignal)
            },
            params: { fg: Number((s3.fG || 1).toFixed(3)), cycle, T },
            v9: v9App
        };
    }

    /**
     * 단일 접근로 분석 실행 (외부 호환)
     */
    function analyzeApproach(appData, oppData, meta) {
        const core = getCore();
        if (!core) return null;
        const m = meta || { analysisPeriod: 0.25, cycle: 100, upstreamSat: 'auto' };
        const cycle = Math.max(20, (appData && appData.signal && appData.signal.cycle) || m.cycle || 100);
        const T = m.analysisPeriod || 0.25;
        const v9Self = toV9Approach('SELF', 1, oppData ? 2 : 0, appData, true, cycle);
        const approaches = [v9Self];
        if (oppData) {
            approaches.push(toV9Approach('OPP', 2, 1, oppData, true, cycle));
        }
        const v9Res = core.analyzeSignalizedIntersection({
            name: '단일접근로 분석',
            numApproaches: approaches.length,
            cycleLengthOverride: cycle,
            upstreamSat: m.upstreamSat,
            isolatedMode: m.isolatedMode,
            params: { analysisPeriodT: T },
            approaches
        });
        return adaptV9ApproachResult(v9Res.approaches[0], appData, cycle, T);
    }

    /**
     * 교차로 전체(기본 4지 + 활성 대각 4지) 분석 실행
     */
    function calculateIntersection(jData) {
        const core = getCore();
        if (!jData || !core) return null;

        const meta = jData._meta || { analysisPeriod: 0.25, cycle: 100, upstreamSat: 'auto' };
        const allAppIds = ['SB', 'WB', 'NB', 'EB', 'SWB', 'NWB', 'NEB', 'SEB'];
        const activeSumIds = Array.isArray(meta.activeIntersectionAppIds)
            ? meta.activeIntersectionAppIds
            : ['SB', 'WB', 'NB', 'EB'];

        const cycle = Math.max(20, meta.cycle || 100);
        const T = meta.analysisPeriod || 0.25;
        const idByKey = {};
        allAppIds.forEach((k, idx) => { idByKey[k] = idx + 1; });

        const v9Approaches = allAppIds.map((k, idx) => {
            const oppKey = OPPOSITE_APP[k];
            const oppIdNum = oppKey ? idByKey[oppKey] : 0;
            const isActive = activeSumIds.includes(k);
            return toV9Approach(k, idx + 1, oppIdNum, jData[k], isActive, cycle);
        });

        const v9Res = core.analyzeSignalizedIntersection({
            name: meta.activePreset || 'SIGMA 교차로 분석',
            numApproaches: activeSumIds.length,
            cycleLengthOverride: cycle,
            upstreamSat: meta.upstreamSat,
            isolatedMode: meta.isolatedMode,
            params: { analysisPeriodT: T },
            approaches: v9Approaches
        });

        const approaches = {};
        let sumRawVol = 0, sumCap = 0, maxVC = 0, sumVPce = 0, sumVD = 0;

        allAppIds.forEach((k, idx) => {
            const v9App = v9Res.approaches[idx];
            const adapted = adaptV9ApproachResult(v9App, jData[k], cycle, T);
            approaches[k] = adapted;
            if (activeSumIds.includes(k)) {
                sumRawVol += adapted.totalVolume;
                sumCap += adapted.totalCapacity;
                sumVPce += adapted.totalVPce;
                sumVD += adapted.averageDelay * adapted.totalVPce;
                if (adapted.maxVC > maxVC) maxVC = adapted.maxVC;
            }
        });

        const intDelay = v9Res.summary.totalDemand > 0 ? v9Res.summary.avgDelay : (sumVPce > 0 ? sumVD / sumVPce : 0);

        return {
            approaches,
            v9Result: v9Res,
            intersection: {
                totalVolume: sumRawVol,
                totalVPce: Number(sumVPce.toFixed(1)),
                totalCapacity: Number(sumCap.toFixed(1)),
                weightedDelay: Number(intDelay.toFixed(1)),
                maxVC: Number(maxVC.toFixed(2)),
                los: getLOS(intDelay)
            }
        };
    }

    function getAllowedLaneMovements(lanes, laneIndex) {
        const core = getCore();
        return core ? core.getAllowedLaneMovements(lanes, laneIndex) : { u: true, lt: true, th: true, rt: true };
    }

    function validateApproachLanes(lanes, isActive) {
        const core = getCore();
        return core ? core.validateApproachLanes(lanes, isActive) : { laneCount: 0, isValid: true, statusCode: 'OK', message: '' };
    }

    const api = {
        getLOS,
        analyzeApproach,
        calculateIntersection,
        getAllowedLaneMovements,
        validateApproachLanes
    };

    root.KHCM_ENGINE = api;
    if (typeof module !== 'undefined' && module.exports) {
        module.exports = api;
    }
})(typeof window !== 'undefined' ? window : globalThis);
