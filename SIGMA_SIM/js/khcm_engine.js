/**
 * ==============================================================================
 * SIGMA_SIM - 2026 도로용량편람(KHCM) 제8장 신호교차로 정밀 용량·서비스수준 분석 엔진
 * ==============================================================================
 * - 분석 단위: 차로·이동류 기반 산정 후 방향 / 차로군 / 접근로 / 교차로 집계
 * - 지원 범위: 3지·4지 표준 교차로, 공용차로(좌직·직우·유좌) 평형연립방정식,
 *              도류화시설(부가차로·교통섬), 보호·비보호 겸용좌회전(부록 D),
 *              유턴차로(부록 C), 연동보정(PF^TH / PF^LT), 초기대기행렬(dQ), LOS A~FF
 */
(function (root) {
    'use strict';

    const KHCM_CONST = {
        S0: 2200,      // 기본포화교통류율 (pcphgpl)
        E_HV: 1.8,     // 중차량 승용차환산계수
        L_S: 2.3,      // 출발손실시간 (초)
        E_EXT: 2.0,    // 진입신호연장시간 (초)
        D_DRTOR: 5.0,  // 적색신호우회전 최소 감속지체 (초)
        D_DRTOG: 4.0,  // 녹색신호우회전 최소 감속지체 (초)
        L_PC: 7.0,     // 승용차 정지시 점유길이 (m)
        E_M: {
            UTOG: 1.5,
            UTOR: 1.5,
            THOG: 1.0,
            RTOG: 1.2,
            RTOR: 2.0,
            RTOG_RT: 1.2
        }
    };

    const DIRS = ['u', 'l', 't', 'r'];
    const DIR_NAME = { u: '유턴', l: '좌회전', t: '직진', r: '우회전' };
    const OPPOSITE_APP = {
        NB: 'SB', SB: 'NB', EB: 'WB', WB: 'EB',
        NEB: 'SWB', SWB: 'NEB', SEB: 'NWB', NWB: 'SEB'
    };

    /** 표 8-3 신호교차로 서비스수준 판정 기준 (A ~ FF) */
    function getLOS(delay) {
        if (!Number.isFinite(delay) || delay <= 0) return 'A';
        if (delay <= 15.0) return 'A';
        if (delay <= 30.0) return 'B';
        if (delay <= 50.0) return 'C';
        if (delay <= 70.0) return 'D';
        if (delay <= 100.0) return 'E';
        if (delay <= 220.0) return 'F';
        return 'FF';
    }

    /** 균일지체 공통 산정식 <식 8-5> */
    function calcUniformDelay(C, g, X) {
        if (C <= 0 || g <= 0) return C > 0 ? C / 2 : 0;
        const gC = Math.min(1.0, Math.max(0.0, g / C));
        const xCap = Math.min(1.0, Math.max(0.0, X));
        const den = 1.0 - xCap * gC;
        if (den <= 1e-6) return 0;
        return 0.5 * (C * Math.pow(1.0 - gC, 2)) / den;
    }

    /** 표 8-4 경사/차로폭/중차량 보정계수 */
    function calcFg(grade) {
        return Math.min(1.0, 1.0 - 0.012 * (grade || 0));
    }

    function calcFw(width) {
        const w = (width !== undefined && width > 0) ? width : 3.0;
        return Math.min(1.0, 1.0 - 0.35 * (3.0 - w));
    }

    function calcFhv(pHV) {
        const p = Math.max(0, Math.min(1, pHV || 0));
        return 1.0 / ((1.0 - p) + p * KHCM_CONST.E_HV);
    }

    /** 표 8-14 녹색신호좌회전 직진환산계수 E_M^{LTOG} */
    function calcEmLtog(curveRadius, opposingLanes, laneIndex1Based) {
        if (curveRadius && curveRadius > 0) {
            if (curveRadius <= 13) return 1.11;
            if (curveRadius <= 16) return 1.08;
            if (curveRadius <= 19) return 1.05;
            return 1.00;
        }
        const sum = Math.max(1, opposingLanes || 0) + Math.max(1, laneIndex1Based || 1);
        if (sum <= 2) return 1.11;
        if (sum === 3) return 1.08;
        if (sum === 4) return 1.05;
        return 1.00;
    }

    /** <식 8-18> 비보호유턴·좌회전 직진환산계수 E_M^{LTPM/UTPM} */
    function calcEmPermissive(vOppThPce, oppThruLanes) {
        if (!vOppThPce || vOppThPce <= 0) return 1.53;
        const nO = Math.max(1, oppThruLanes || 1);
        const tc = (nO <= 1) ? 4.2 : 4.9;
        const tf = 2.5;
        const expTc = Math.exp(-vOppThPce * tc / 3600.0);
        const expTf = Math.exp(-vOppThPce * tf / 3600.0);
        const capPerm = vOppThPce * (expTc / Math.max(1e-9, 1.0 - expTf));
        if (capPerm <= 1e-6) return 10.0;
        return Math.max(1.0, KHCM_CONST.S0 / capPerm);
    }

    /** 차로의 진행방향 코드 문자열 반환 (예: 'L', 'LT', 'T', 'TR', 'R', 'U', 'UL') */
    function laneTypeStr(ln) {
        let s = '';
        if (ln.u) s += 'U';
        if (ln.l) s += 'L';
        if (ln.t) s += 'T';
        if (ln.r) s += 'R';
        return s || 'T';
    }

    function laneTypeLabel(typeStr) {
        const map = {
            U: '유턴', UL: '유·좌', L: '좌회전', LT: '좌·직',
            T: '직진', TR: '직·우', R: '우회전', LTR: '좌·직·우', ULT: '유·좌·직', ULTR: '유·좌·직·우'
        };
        return map[typeStr] || typeStr;
    }

    /**
     * =========================================================================
     * 1단계: 입력자료 보정 (교통량 PHF·중차량 보정 + 도류화 차로구성 보정)
     * =========================================================================
     */
    function correctApproachInputs(appData, oppData, cycle) {
        const geom = appData.geom || {};
        const traffic = appData.traffic || {};
        const signal = appData.signal || {};
        const phf = Math.max(0.25, Math.min(1.0, traffic.phf || 1.0));
        const fg = calcFg(geom.grade || 0);

        const v = {};
        const pHV = {};
        const fHV = {};
        const vPce = {};
        let totalRawVol = 0;

        DIRS.forEach(d => {
            const car = (traffic.volumes && traffic.volumes.car && traffic.volumes.car[d]) || 0;
            const hvy = (traffic.volumes && traffic.volumes.heavy && traffic.volumes.heavy[d]) || 0;
            const raw = car + hvy;
            totalRawVol += raw;
            v[d] = raw / phf;
            pHV[d] = raw > 0 ? (hvy / raw) : 0;
            fHV[d] = calcFhv(pHV[d]);
            vPce[d] = v[d] * (1.0 + pHV[d] * (KHCM_CONST.E_HV - 1.0));
        });

        // 차로 구성 복사
        const rawLanes = Math.max(1, Math.min(7, geom.lanes || 1));
        const lanes = [];
        for (let i = 0; i < rawLanes; i++) {
            const m = (geom.movements && geom.movements[i]) || { u: false, l: false, t: true, r: false };
            const w = (geom.laneWidths && geom.laneWidths[i]) || 3.0;
            const q = (traffic.initialQueue && traffic.initialQueue[i]) || 0;
            lanes.push({
                laneNo: i + 1,
                width: w,
                fw: calcFw(w),
                u: !!m.u, l: !!m.l, t: !!m.t, r: !!m.r,
                initQ: q
            });
        }

        // 표 8-71 & 표 8-22 도류화시설 차로구성 보정 및 대기공간길이(승용차 대수) 산정
        const ch = geom.channelization || {};
        let S_SR_TH = 0;
        let S_SU_LT = 0;

        const rAuxEnabled = !!(ch.rightTurnAuxEnabled || ch.rightTurnAuxLanes > 0 || ch.rightTurnAuxLength > 0);
        if (rAuxEnabled && (ch.rightTurnAuxLanes > 0 || ch.rightTurnAuxLength > 0)) {
            const auxCount = Math.max(1, ch.rightTurnAuxLanes || 1);
            // 우측 끝의 우회전 전용 부가차로 제거
            let removed = 0;
            while (removed < auxCount && lanes.length > 1) {
                const last = lanes[lanes.length - 1];
                if (last.r && !last.t && !last.l && !last.u) {
                    lanes.pop();
                    removed++;
                } else {
                    break;
                }
            }
            // 남은 최우측 직진차로를 직·우 공용차로로 보정
            if (lanes.length > 0 && !lanes[lanes.length - 1].r) {
                lanes[lanes.length - 1].r = true;
            }
            S_SR_TH = Math.max(ch.rightTurnAuxLength || 0, ch.hasIsland ? (ch.islandPocketLength || 0) : 0) / KHCM_CONST.L_PC;
        } else if (ch.hasIsland) {
            if (lanes.length > 0 && !lanes[lanes.length - 1].r && vPce.r > 0 && !(signal.safetySigns && signal.safetySigns.noRightTurn)) {
                lanes[lanes.length - 1].r = true;
            }
            S_SR_TH = (ch.islandPocketLength || 0) / KHCM_CONST.L_PC;
        }

        const uAuxEnabled = !!(ch.uTurnAuxEnabled || ch.uTurnAuxLength > 0);
        if (uAuxEnabled && ch.uTurnAuxLength > 0) {
            if (lanes.length > 0 && lanes[0].l && !lanes[0].u) {
                lanes[0].u = true;
            }
            S_SU_LT = (ch.uTurnAuxLength || 0) / KHCM_CONST.L_PC;
        } else if (geom.uTurnPocketLength > 0) {
            S_SU_LT = geom.uTurnPocketLength / KHCM_CONST.L_PC;
        }

        // 대향 직진 교통량 및 대향 직진 차로 포화교통류율 계산 (비보호 좌회전/유턴용)
        const oppDepartureLanes = (geom.opposing && geom.opposing.opposingLanes !== undefined) ? geom.opposing.opposingLanes : 2;
        let vOppThPce = 0;
        let oppThruLanes = oppDepartureLanes;
        let sOppThPce = KHCM_CONST.S0;
        let gOppTh = (signal.timing && signal.timing.G) || 25;

        if (oppData) {
            const oTr = oppData.traffic || {};
            const oPhf = Math.max(0.25, Math.min(1.0, oTr.phf || 1.0));
            const oCarT = (oTr.volumes && oTr.volumes.car && oTr.volumes.car.t) || 0;
            const oHvyT = (oTr.volumes && oTr.volumes.heavy && oTr.volumes.heavy.t) || 0;
            const oRawT = oCarT + oHvyT;
            const oPhv = oRawT > 0 ? (oHvyT / oRawT) : 0;
            vOppThPce = (oRawT / oPhf) * (1.0 + oPhv * (KHCM_CONST.E_HV - 1.0));

            const oGeom = oppData.geom || {};
            const oFg = calcFg(oGeom.grade || 0);
            const oWidths = (oGeom.laneWidths || []);
            const oMovs = (oGeom.movements || []);
            let fwSum = 0, fwCnt = 0;
            for (let i = 0; i < (oGeom.lanes || 0); i++) {
                if (oMovs[i] && oMovs[i].t) {
                    fwSum += calcFw(oWidths[i] || 3.0);
                    fwCnt++;
                }
            }
            // 대향 직진 차로수 N_O^{TH}는 대향 접근로의 실제 직진차로 수 적용 (t_c, t_{QC,O}^{TH} 산정)
            if (fwCnt > 0) oppThruLanes = fwCnt;
            const avgFwOpp = fwCnt > 0 ? (fwSum / fwCnt) : 1.0;
            sOppThPce = KHCM_CONST.S0 * oFg * avgFwOpp;

            if (oppData.signal && oppData.signal.timing && oppData.signal.timing.G > 0) {
                gOppTh = oppData.signal.timing.G;
            }
        }

        // 좌회전/직진 녹색시간 정규화
        const tm = signal.timing || {};
        const G = Math.max(0, tm.G !== undefined ? tm.G : ((signal.greenTime && signal.greenTime.t) || 25));
        const G_LT = Math.max(0, tm.G_LT !== undefined ? tm.G_LT : ((signal.greenTime && signal.greenTime.l) || G));
        const Y = Math.max(0, tm.Y !== undefined ? tm.Y : 3);
        const allRed = Math.max(0, tm.allRed !== undefined ? tm.allRed : 0);
        const G_ped = (signal.pedSignal && geom.crosswalk) ? Math.max(0, tm.G_ped || 0) : 0;
        const R1 = Math.max(0, tm.R1 || 0);
        const R2 = Math.max(0, tm.R2 || 0);
        const G_RT = Math.max(0, tm.G_RT || 0);

        return {
            cycle, fg, phf, totalRawVol,
            v, pHV, fHV, vPce,
            lanes, S_SR_TH, S_SU_LT,
            curveRadius: (geom.opposing && geom.opposing.curveRadius) || 0,
            oppDepartureLanes: Math.max(1, oppDepartureLanes || 2),
            oppThruLanes: Math.max(1, oppThruLanes || 1),
            vOppThPce, sOppThPce, gOppTh,
            crosswalk: !!geom.crosswalk,
            pGreen: Math.max(0, Math.min(1, traffic.pGreen !== undefined ? traffic.pGreen : (G / cycle))),
            signalHeadType: signal.signalHeadType || '4color',
            threeColorDetail: signal.threeColorDetail || {},
            pedSignal: !!signal.pedSignal,
            rightSignal: !!signal.rightSignal,
            uTurnAllowed: !!signal.uTurnAllowed,
            uTurnCondition: signal.uTurnCondition || {},
            safetySigns: signal.safetySigns || {},
            phaseSeq: signal.phaseSeq || 'lead',
            G, G_LT, Y, allRed, G_ped, R1, R2, G_RT
        };
    }

    /**
     * =========================================================================
     * 2단계: 이동류 조합 및 유효진입신호시간·직진환산계수 산정
     * =========================================================================
     */
    function analyzeApproachMovements(corr) {
        const C = corr.cycle;
        const ls = KHCM_CONST.L_S;
        const e = KHCM_CONST.E_EXT;
        const signs = corr.safetySigns;

        const gTHOG = Math.max(0, corr.G - ls + e);
        const gLTOG = Math.max(0, corr.G_LT - ls + e);

        // 대향 직진 대기행렬 해소시간 t_{QC,O}^{TH} (표 8-12)
        const nO = Math.max(1, corr.oppThruLanes);
        const gOppEff = Math.max(0, corr.gOppTh - ls + e);
        const oppCapRate = nO * corr.sOppThPce;
        let tQCO = 0;
        if (corr.vOppThPce > 0 && oppCapRate > corr.vOppThPce) {
            tQCO = (corr.vOppThPce / (oppCapRate - corr.vOppThPce)) * Math.max(0, C - gOppEff);
        } else if (corr.vOppThPce >= oppCapRate && oppCapRate > 0) {
            tQCO = corr.G;
        }

        let gLTPM = 0;
        if (corr.phaseSeq === 'overlap_lead') {
            gLTPM = Math.max(0, (corr.G - corr.G_LT) - tQCO);
        } else if (corr.phaseSeq === 'overlap_lag') {
            gLTPM = Math.max(0, (corr.G - corr.G_LT) - Math.max(0, tQCO - corr.G_LT) + ls);
        } else {
            gLTPM = Math.max(0, corr.G - tQCO);
        }

        // 좌회전 이동류 조합 (표 8-72~74, 부록 D)
        const hasArrow = corr.signalHeadType === '4color' ||
            (corr.signalHeadType === '3color' && corr.threeColorDetail.arrowGreen);
        const hasCircle = corr.signalHeadType === '4color' ||
            (corr.signalHeadType === '3color' && corr.threeColorDetail.circleGreen);

        let leftMode = 'none';
        if (!signs.noLeftTurn) {
            if (signs.unprotectedLeft && hasCircle) {
                leftMode = (hasArrow && corr.G_LT > 0 && corr.phaseSeq !== 'simultaneous') ? 'pplt' : 'unprot';
            } else if (hasArrow || corr.G_LT > 0) {
                leftMode = 'prot';
            }
        }

        // PPLT 주기 분할 (표 8D-1)
        const C_LTPM = (corr.phaseSeq === 'lag' || corr.phaseSeq === 'overlap_lag')
            ? Math.max(gLTPM, C - (corr.Y + e + corr.G_LT))
            : (corr.Y - e + corr.G);
        const C_LTOG_pplt = Math.max(gLTOG, C - C_LTPM);

        // 우회전 이동류 조합 및 유효진입신호시간 (표 8-40, 표 8-72)
        const hasPedPhase = corr.pedSignal && corr.crosswalk && corr.G_ped > 0;
        const gRTOG = corr.rightSignal
            ? Math.max(0, corr.G_RT - ls + e)
            : Math.max(0, corr.G - ls + e);

        let gRTOR1 = 0, gRTOR2 = 0, gRTOR = 0;
        if (!signs.noRightTurn && !corr.rightSignal && !signs.noRightOnRed) {
            if (hasPedPhase) {
                gRTOR1 = Math.max(0, corr.Y - e + corr.R1);
                gRTOR2 = Math.max(0, corr.R2 + ls);
            } else {
                // 보행신호 없을 시 적색신호 전체 진입
                const Rtot = Math.max(0, C - corr.G);
                gRTOR = Math.max(0, Rtot + ls);
            }
        }

        // 비보호 좌회전·유턴 직진환산계수
        const EmPerm = calcEmPermissive(corr.vOppThPce, nO);

        // 유턴 유효신호시간
        const gUTOG = gLTOG;
        const gUTOR = Math.max(0, corr.G_ped - ls + e);
        const gUTPM = gLTPM;

        return {
            leftMode, hasPedPhase, tQCO,
            gTHOG, gLTOG, gLTPM, C_LTPM, C_LTOG_pplt,
            gRTOG, gRTOR1, gRTOR2, gRTOR,
            gUTOG, gUTOR, gUTPM,
            EmPerm
        };
    }

    /**
     * =========================================================================
     * 3단계: 차로·방향별 승용차환산 수요교통량 추정 및 실질적 차로이용 판별
     * =========================================================================
     */
    function solveDirectionEquilibrium(laneIndices, eqCoeffs, totalDemand) {
        if (laneIndices.length === 0 || totalDemand <= 0) return {};
        // E_eq_i * v_i = const => v_i / sum(v_j) = (1/E_eq_i) / sum(1/E_eq_j)
        let invSum = 0;
        laneIndices.forEach(idx => {
            invSum += 1.0 / Math.max(1e-6, eqCoeffs[idx] || 1.0);
        });
        const res = {};
        laneIndices.forEach(idx => {
            res[idx] = totalDemand * ((1.0 / Math.max(1e-6, eqCoeffs[idx] || 1.0)) / invSum);
        });
        return res;
    }

    /** 지정된 활성 차로 구성(activeTypes)에 대해 평형 연립방정식을 푼다 */
    function solveWithActiveLaneTypes(corr, mov, activeFlags) {
        const C = corr.cycle;
        const lanes = corr.lanes.map((ln, idx) => ({
            ...ln,
            actU: activeFlags[idx].u,
            actL: activeFlags[idx].l,
            actT: activeFlags[idx].t,
            actR: activeFlags[idx].r,
            v: { u: 0, l: 0, t: 0, r: 0 },
            EmLT: 1.0,
            EmUT: 1.5
        }));

        // 각 차로별 방향 직진환산계수 및 차로평형계수(E_eq = E_M / f_w) 계산
        lanes.forEach((ln, idx) => {
            ln.EmLT = (mov.leftMode === 'unprot')
                ? mov.EmPerm
                : calcEmLtog(corr.curveRadius, corr.oppDepartureLanes, idx + 1);
            ln.EmUT = (corr.uTurnCondition.onLeftTurn || corr.uTurnCondition.onPedSignal)
                ? KHCM_CONST.E_M.UTOG
                : mov.EmPerm;
            ln.EeqLT = ln.EmLT / ln.fw;
            ln.EeqTH = KHCM_CONST.E_M.THOG / ln.fw;
            ln.EeqRT = KHCM_CONST.E_M.RTOG / ln.fw;
            ln.EeqUT = ln.EmUT / ln.fw;
        });

        // 방향별 수요교통량
        const dU = corr.vPce.u;
        const dL = corr.vPce.l;
        const dT = corr.vPce.t;
        const dR = corr.vPce.r;

        // 우회전 차로 분류
        const rightSharedIdx = lanes.findIndex(ln => ln.actR && ln.actT);
        const rightExclIdxs = lanes.map((ln, i) => (ln.actR && !ln.actT && !ln.actL && !ln.actU) ? i : -1).filter(i => i >= 0);
        const leftSharedIdx = lanes.findIndex(ln => ln.actL && ln.actT);
        const leftExclIdxs = lanes.map((ln, i) => (ln.actL && !ln.actT && !ln.actR && !ln.actU) ? i : -1).filter(i => i >= 0);
        const thruExclIdxs = lanes.map((ln, i) => (ln.actT && !ln.actL && !ln.actR && !ln.actU) ? i : -1).filter(i => i >= 0);
        const uExclIdxs = lanes.map((ln, i) => (ln.actU && !ln.actL) ? i : -1).filter(i => i >= 0);
        const uSharedIdx = lanes.findIndex(ln => ln.actU && ln.actL);

        // 1) 유턴 배분
        if (uSharedIdx >= 0 && leftExclIdxs.length === 0 && leftSharedIdx < 0) {
            lanes[uSharedIdx].v.u = dU;
        } else if (uSharedIdx >= 0 && dU > 0) {
            lanes[uSharedIdx].v.u = dU; // 유·좌 공용차로에 유턴 배분
        } else if (uExclIdxs.length > 0 && dU > 0) {
            const per = dU / uExclIdxs.length;
            uExclIdxs.forEach(i => { lanes[i].v.u = per; });
        }

        // 2) 전용 우회전 차로만 있는 경우(직우 공용 없음) 우회전 먼저 배분
        if (rightSharedIdx < 0 && rightExclIdxs.length > 0) {
            const eq = {};
            rightExclIdxs.forEach(i => { eq[i] = lanes[i].EeqRT; });
            const solR = solveDirectionEquilibrium(rightExclIdxs, eq, dR);
            rightExclIdxs.forEach(i => { lanes[i].v.r = solR[i] || 0; });
        }

        // 3) 직진·좌회전·직우 평형 연립방정식 (반복연산: 최대 80회, 허용오차 1e-4)
        let vRtogHat = (rightSharedIdx >= 0) ? dR : 0;
        if (rightSharedIdx >= 0 && dT > 0) {
            // 표 8-24 초기값: 도류화 유무에 따라 최소값(0) 또는 추정치
            vRtogHat = (corr.S_SR_TH > 0) ? 0 : dR * 0.5;
        }

        const ltChainIdxs = [...leftExclIdxs, ...(leftSharedIdx >= 0 ? [leftSharedIdx] : [])];
        const thChainIdxs = [
            ...(leftSharedIdx >= 0 ? [leftSharedIdx] : []),
            ...thruExclIdxs,
            ...(rightSharedIdx >= 0 ? [rightSharedIdx] : [])
        ];

        // 비음조건 검사 포함 평형 해 산출 함수 (주어진 vRtogHat 고정 시)
        function solveGivenRtog(rtogGuess) {
            // 단순화 없이 정확한 연립 선형방정식 해석:
            // 좌회전 사슬 cost K_L = EeqLT_i * vL_i (모든 좌회전 가능 차로 동일)
            // 직진 사슬 cost K_T = EeqTH_j * vT_j (직진 가능 차로 동일; 단 leftShared는 EeqLT*vL + EeqTH*vT = K_T, rightShared는 EeqTH*vT + EeqRT*rtog = K_T)
            // 먼저 직진·좌직 공용 유무별로 정확 해 계산:
            const resL = {};
            const resT = {};
            lanes.forEach((_, i) => { resL[i] = 0; resT[i] = 0; });

            if (rightSharedIdx >= 0) {
                lanes[rightSharedIdx].v.r = dR;
            }

            // Case A: 좌직 공용차로가 없는 경우 -> 좌회전은 좌전용끼리, 직진은 직진사슬끼리 독립 평형!
            if (leftSharedIdx < 0) {
                if (leftExclIdxs.length > 0 && dL > 0) {
                    const eqL = {};
                    leftExclIdxs.forEach(i => { eqL[i] = lanes[i].EeqLT; });
                    Object.assign(resL, solveDirectionEquilibrium(leftExclIdxs, eqL, dL));
                }
                if (thChainIdxs.length > 0) {
                    // K_T * sum(1/EeqTH_j) = dT + (rightShared ? (EeqRT_sr / EeqTH_sr) * rtogGuess : 0)
                    let invSum = 0;
                    thChainIdxs.forEach(i => { invSum += 1.0 / lanes[i].EeqTH; });
                    const rtPenalty = (rightSharedIdx >= 0) ? (lanes[rightSharedIdx].EeqRT / lanes[rightSharedIdx].EeqTH) * rtogGuess : 0;
                    const Kt = (dT + rtPenalty) / invSum;
                    thChainIdxs.forEach(i => {
                        const base = Kt / lanes[i].EeqTH;
                        resT[i] = (i === rightSharedIdx)
                            ? (base - (lanes[i].EeqRT / lanes[i].EeqTH) * rtogGuess)
                            : base;
                    });
                }
                return { resL, resT };
            }

            // Case B: 좌·직 공용차로 1개(ls) 존재 -> 2x2 선형계 (K_L, K_T)로 정확히 풀이!
            // 방정식 1 (좌회전 보존): sum_{i in leftExcl} (K_L / EeqLT_i) + vL_ls = dL
            //   단 좌·직 공용(ls)에서 좌회전: EeqLT_ls * vL_ls + EeqTH_ls * vT_ls = K_L (좌전용과 평형)
            //   및 직진: EeqLT_ls * vL_ls + EeqTH_ls * vT_ls = K_T (직진전용과 평형)
            //   ==> 좌전용과 직진전용이 모두 있으면 K_L = K_T = K!!
            const ls = leftSharedIdx;
            if (leftExclIdxs.length > 0 && (thruExclIdxs.length > 0 || rightSharedIdx >= 0)) {
                // 모든 좌회전·직진 차로가 단일 평형계수 K 공유 (표 8-19, 8-82 정확 일치!)
                // 주의: 좌직 공용차로 내부에서 좌회전/직진은 EeqLT_ls*vL_ls + EeqTH_ls*vT_ls = K
                // 좌전용: vL_i = K / EeqLT_i
                // 직전용: vT_j = K / EeqTH_j
                // 직우공용: EeqTH_sr*vT_sr + EeqRT_sr*rtog = K => vT_sr = (K - EeqRT_sr*rtog)/EeqTH_sr
                // 총합 보존: sum(vL_i) + vL_ls + vT_ls + sum(vT_j) + vT_sr = dL + dT
                //Wait! EeqLT_ls != EeqTH_ls 일 수 있으므로 좌직공용에서 vL_ls와 vT_ls 합이 아니라 각각을 구해야 함!
                // 잠깐! 표 8-19 / p.165 예제2 수식 확인:
                // K_L = EeqLT_1 * vL_1 = EeqLT_2 * vL_2 + EeqTH_2 * vT_2
                // K_T = EeqLT_2 * vL_2 + EeqTH_2 * vT_2 = EeqTH_3 * vT_3
                // 따라서 K = K_L = K_T 이다!
                // 그러면:
                //   sum_{i in leftExcl} vL_i = K * sum(1/EeqLT_i) -> vL_ls = dL - K * sum(1/EeqLT_i)
                //   vT_rem_non_ls = K * sum_{j in thruExcl+sr}(1/EeqTH_j) - rtPenalty -> vT_ls = dT - vT_rem_non_ls
                //   그리고 EeqLT_ls * vL_ls + EeqTH_ls * vT_ls = K 를 K에 대해 풀면 1차 방정식!
                let sumInvLeftExcl = 0;
                leftExclIdxs.forEach(i => { sumInvLeftExcl += 1.0 / lanes[i].EeqLT; });
                let sumInvThruOther = 0;
                thruExclIdxs.forEach(j => { sumInvThruOther += 1.0 / lanes[j].EeqTH; });
                if (rightSharedIdx >= 0) sumInvThruOther += 1.0 / lanes[rightSharedIdx].EeqTH;
                const rtPenalty = (rightSharedIdx >= 0) ? (lanes[rightSharedIdx].EeqRT / lanes[rightSharedIdx].EeqTH) * rtogGuess : 0;

                const lhsConst = lanes[ls].EeqLT * dL + lanes[ls].EeqTH * (dT + rtPenalty);
                const kCoeff = 1.0 + lanes[ls].EeqLT * sumInvLeftExcl + lanes[ls].EeqTH * sumInvThruOther;
                const K = lhsConst / kCoeff;

                leftExclIdxs.forEach(i => { resL[i] = K / lanes[i].EeqLT; });
                resL[ls] = dL - K * sumInvLeftExcl;
                thruExclIdxs.forEach(j => { resT[j] = K / lanes[j].EeqTH; });
                if (rightSharedIdx >= 0) {
                    resT[rightSharedIdx] = (K / lanes[rightSharedIdx].EeqTH) - (lanes[rightSharedIdx].EeqRT / lanes[rightSharedIdx].EeqTH) * rtogGuess;
                }
                resT[ls] = dT - (K * sumInvThruOther - rtPenalty);
                return { resL, resT };
            }

            if (leftExclIdxs.length > 0) {
                // 좌전용 + 좌직공용만 존재 (다른 직진차로 없음)
                resT[ls] = dT;
                let sumInvLeftExcl = 0;
                leftExclIdxs.forEach(i => { sumInvLeftExcl += 1.0 / lanes[i].EeqLT; });
                const K = (lanes[ls].EeqLT * dL + lanes[ls].EeqTH * dT) / (1.0 + lanes[ls].EeqLT * sumInvLeftExcl);
                leftExclIdxs.forEach(i => { resL[i] = K / lanes[i].EeqLT; });
                resL[ls] = dL - K * sumInvLeftExcl;
                return { resL, resT };
            }

            if (thruExclIdxs.length > 0 || rightSharedIdx >= 0) {
                // 좌직공용 + 직진사슬 (좌전용 없음)
                resL[ls] = dL;
                let sumInvThruOther = 0;
                thruExclIdxs.forEach(j => { sumInvThruOther += 1.0 / lanes[j].EeqTH; });
                if (rightSharedIdx >= 0) sumInvThruOther += 1.0 / lanes[rightSharedIdx].EeqTH;
                const rtPenalty = (rightSharedIdx >= 0) ? (lanes[rightSharedIdx].EeqRT / lanes[rightSharedIdx].EeqTH) * rtogGuess : 0;
                const K = (lanes[ls].EeqLT * dL + lanes[ls].EeqTH * (dT + rtPenalty)) / (1.0 + lanes[ls].EeqTH * sumInvThruOther);
                thruExclIdxs.forEach(j => { resT[j] = K / lanes[j].EeqTH; });
                if (rightSharedIdx >= 0) {
                    resT[rightSharedIdx] = (K / lanes[rightSharedIdx].EeqTH) - (lanes[rightSharedIdx].EeqRT / lanes[rightSharedIdx].EeqTH) * rtogGuess;
                }
                resT[ls] = dT - (K * sumInvThruOther - rtPenalty);
                return { resL, resT };
            }

            // 접근로 전체가 좌·직 공용 1차로
            resL[ls] = dL;
            resT[ls] = dT;
            return { resL, resT };
        }

        let lastSol = solveGivenRtog(vRtogHat);
        if (rightSharedIdx >= 0) {
            for (let iter = 0; iter < 80; iter++) {
                const vThSr = Math.max(0, lastSol.resT[rightSharedIdx] || 0);
                const thPerCycle = (C / 3600.0) * vThSr;
                const newRtog = (thPerCycle > 1e-6)
                    ? dR * Math.max(0, 1.0 - (corr.S_SR_TH + 1.0) / thPerCycle)
                    : 0;
                const nextSol = solveGivenRtog(0.5 * vRtogHat + 0.5 * newRtog);
                const diff = Math.abs(newRtog - vRtogHat) + Math.abs((nextSol.resT[rightSharedIdx] || 0) - (lastSol.resT[rightSharedIdx] || 0));
                vRtogHat = 0.5 * vRtogHat + 0.5 * newRtog;
                lastSol = nextSol;
                if (diff < 1e-4) break;
            }
            lastSol = solveGivenRtog(vRtogHat);
        }

        lanes.forEach((ln, i) => {
            ln.v.l = lastSol.resL[i] || 0;
            ln.v.t = lastSol.resT[i] || 0;
        });

        return { lanes, vRtogHat };
    }

    function solveLaneDemands(corr, mov) {
        const flags = corr.lanes.map(ln => ({ u: ln.u, l: ln.l, t: ln.t, r: ln.r }));
        let sol = solveWithActiveLaneTypes(corr, mov, flags);

        // 비음조건 확인 및 공용차로 실질적 이용 판정 재구성 (최대 5회 반복)
        for (let pass = 0; pass < 5; pass++) {
            let changed = false;
            sol.lanes.forEach((ln, idx) => {
                // 직·우 공용차로에 직진 교통량 <= 0 (예제 2 북향 4차로 -> 사실상 우회전 전용!)
                if (ln.actT && ln.actR && ln.v.t <= 1e-3 && corr.vPce.r > 0) {
                    flags[idx].t = false;
                    changed = true;
                } else if (ln.actT && ln.actR && ln.v.r <= 1e-3) {
                    flags[idx].r = false;
                    changed = true;
                }
                // 좌·직 공용차로에 좌회전 교통량 < 0 (예제 2 북향 2차로 -> 사실상 직진 전용!)
                if (ln.actL && ln.actT && ln.v.l < -1e-3) {
                    flags[idx].l = false;
                    changed = true;
                } else if (ln.actL && ln.actT && ln.v.t < -1e-3) {
                    flags[idx].t = false;
                    changed = true;
                }
                // 유·좌 공용차로
                if (ln.actU && ln.actL && ln.v.u < -1e-3) {
                    flags[idx].u = false;
                    changed = true;
                } else if (ln.actU && ln.actL && ln.v.l < -1e-3) {
                    flags[idx].l = false;
                    changed = true;
                }
            });
            if (!changed) break;
            sol = solveWithActiveLaneTypes(corr, mov, flags);
        }

        // 음수 수치 클램핑
        sol.lanes.forEach(ln => {
            DIRS.forEach(d => { if (ln.v[d] < 0 && ln.v[d] > -1e-2) ln.v[d] = 0; });
            ln.actualType = laneTypeStr({ u: ln.actU, l: ln.actL, t: ln.actT, r: ln.actR });
        });

        // 3.4.3.6 공용차로의 차로군 분류 (연속된 평형 연결 차로를 하나의 차로군으로 묶음)
        const laneGroups = [];
        sol.lanes.forEach((ln, idx) => {
            const type = ln.actualType;
            const prevGroup = laneGroups[laneGroups.length - 1];
            const sharesDir = (g) => {
                if (!g) return false;
                if (type === g.baseType) return true;
                // 공용차로가 인접 전용차로와 방향 공유 시 같은 차로군으로 병합
                const prevDirs = g.dirs;
                return (ln.actU && prevDirs.u) || (ln.actL && prevDirs.l) || (ln.actT && prevDirs.t) || (ln.actR && prevDirs.r);
            };
            if (sharesDir(prevGroup)) {
                prevGroup.laneIndices.push(idx);
                if (ln.actU) prevGroup.dirs.u = true;
                if (ln.actL) prevGroup.dirs.l = true;
                if (ln.actT) prevGroup.dirs.t = true;
                if (ln.actR) prevGroup.dirs.r = true;
                prevGroup.baseType = laneTypeStr(prevGroup.dirs);
            } else {
                laneGroups.push({
                    laneIndices: [idx],
                    dirs: { u: ln.actU, l: ln.actL, t: ln.actT, r: ln.actR },
                    baseType: type
                });
            }
        });

        return { lanes: sol.lanes, laneGroups, vRtogHat: sol.vRtogHat };
    }

    /**
     * =========================================================================
     * 4단계: 차로별 이동류 잠재용량·교통량·평균균일지체 (유형 2.7.1~2.7.5 + 부록 C/D)
     * =========================================================================
     */
    function calcRightTurnExclusive(ln, corr, mov) {
        const C = corr.cycle;
        const vRT = ln.v.r;
        const sRTOR = KHCM_CONST.S0 * corr.fg * ln.fw / KHCM_CONST.E_M.RTOR;
        const sRTOG = KHCM_CONST.S0 * corr.fg * ln.fw / KHCM_CONST.E_M.RTOG;
        const dDRTOR = KHCM_CONST.D_DRTOR;
        const dDRTOG = KHCM_CONST.D_DRTOG;

        if (corr.rightSignal) {
            const cRTOG = (mov.gRTOG / C) * sRTOG;
            const x = cRTOG > 0 ? vRT / cRTOG : 0;
            const dU = Math.max(dDRTOG, calcUniformDelay(C, mov.gRTOG, x));
            return {
                cPce: { u: 0, l: 0, t: 0, r: cRTOG },
                dU: { u: 0, l: 0, t: 0, r: dU },
                isExclRight: true
            };
        }

        if (corr.safetySigns && corr.safetySigns.noRightOnRed) {
            const cRTOG = (mov.gRTOG / C) * sRTOG;
            const x = cRTOG > 0 ? vRT / cRTOG : 0;
            const dU = Math.max(dDRTOG, calcUniformDelay(C, mov.gRTOG, x));
            return {
                cPce: { u: 0, l: 0, t: 0, r: cRTOG },
                dU: { u: 0, l: 0, t: 0, r: dU },
                isExclRight: true
            };
        }

        if (!mov.hasPedPhase) {
            const cRTOR = (mov.gRTOR / C) * sRTOR;
            const cRTOG = (mov.gRTOG / C) * sRTOG;
            const cTot = cRTOR + cRTOG;
            const dU = Math.max(dDRTOG, calcUniformDelay(C, Math.min(C, mov.gRTOR + mov.gRTOG), cTot > 0 ? vRT / cTot : 0));
            return {
                cPce: { u: 0, l: 0, t: 0, r: cTot },
                dU: { u: 0, l: 0, t: 0, r: dU },
                isExclRight: true
            };
        }

        // 표준 4색/보행신호 우회전 전용차로 (표 8-41 ~ 8-44)
        const g1 = mov.gRTOR1, g2 = mov.gRTOR2, gG = mov.gRTOG, Gped = corr.G_ped;
        const c1 = (g1 / C) * sRTOR;
        const c2 = (g2 / C) * sRTOR;
        const cG = (gG / C) * sRTOG;
        const cTot = c1 + c2 + cG;

        if (vRT <= 1e-6) {
            return { cPce: { u: 0, l: 0, t: 0, r: cTot }, dU: { u: 0, l: 0, t: 0, r: dDRTOG }, isExclRight: true };
        }

        const cond1Limit = (Gped + g2 > 0) ? (sRTOR * (g2 / (Gped + g2))) : Infinity;
        let V1 = 0, V2 = 0, VG = 0, d1 = dDRTOR, d2 = dDRTOR, dG = dDRTOG;

        if (vRT <= cond1Limit) {
            // 조건 1 (표 8-42)
            V1 = vRT * (g1 / C);
            const C2 = Gped + g2;
            V2 = vRT * (C2 / C);
            VG = Math.max(0, vRT - (V1 + V2));
            d1 = dDRTOR;
            const Cadj2 = Math.max(g2, C2 - dDRTOR);
            const Xadj2 = (g2 * sRTOR > 0) ? (Cadj2 * vRT) / (g2 * sRTOR) : 0;
            d2 = dDRTOR + calcUniformDelay(Cadj2, g2, Xadj2);
            dG = dDRTOG;
        } else if (vRT <= sRTOR) {
            // 조건 2 (표 8-43)
            V1 = vRT * (g1 / C);
            V2 = c2;
            VG = Math.max(0, vRT - (V1 + V2));
            d1 = dDRTOR;
            const CadjG = Math.max(gG, C * (VG / vRT));
            d2 = 0.5 * (Gped + (CadjG - gG));
            const xG = cG > 0 ? VG / cG : 0;
            dG = calcUniformDelay(CadjG, gG, xG);
        } else {
            // 조건 3 (표 8-44)
            V1 = c1;
            V2 = c2;
            VG = Math.max(0, vRT - (V1 + V2));
            const CadjG = Math.max(gG, C * (VG / vRT));
            d1 = 0.5 * (dDRTOR + Math.max(dDRTOR, g1 - C * (V1 / vRT)));
            d2 = 0.5 * ((g1 - C * (V1 / vRT) + Gped) + (CadjG - gG));
            const xG = cG > 0 ? VG / cG : 0;
            dG = calcUniformDelay(CadjG, gG, xG);
        }

        const vSum = V1 + V2 + VG;
        const dU = vSum > 0 ? (V1 * d1 + V2 * d2 + VG * dG) / vSum : dDRTOG;
        return {
            cPce: { u: 0, l: 0, t: 0, r: cTot },
            dU: { u: 0, l: 0, t: 0, r: dU },
            isExclRight: true
        };
    }

    /** 2.7.5 직·우 공용차로 (조건 1 / 2 / 3-1 / 3-2 / 3-3) */
    function calcThruRightShared(ln, corr, mov) {
        const C = corr.cycle;
        const vTH = ln.v.t;
        const vRT = ln.v.r;

        const sTHOG = KHCM_CONST.S0 * corr.fg * ln.fw / KHCM_CONST.E_M.THOG;
        const sRTOR = KHCM_CONST.S0 * corr.fg * ln.fw / KHCM_CONST.E_M.RTOR;
        const sRTOG = KHCM_CONST.S0 * corr.fg * ln.fw / KHCM_CONST.E_M.RTOG;
        const dDRTOR = KHCM_CONST.D_DRTOR;
        const dDRTOG = KHCM_CONST.D_DRTOG;

        const g1 = mov.gRTOR1, g2 = mov.gRTOR2, gG = mov.gRTOG, Gped = corr.G_ped;
        const cPot1 = (g1 / C) * sRTOR;
        const cPot2 = (g2 / C) * sRTOR;

        const thPerCycle = (C / 3600.0) * vTH;
        const fracFree = thPerCycle > 1e-6 ? Math.min(1.0, (corr.S_SR_TH + 1.0) / thPerCycle) : 1.0;
        const vRtBeforeBlock = vRT * fracFree; // 직진 대기행렬 방해 없이 진입 가능한 최대 우회전 교통량

        let V_RTOR1 = 0, V_RTOR2 = 0, V_RTOG_minus = 0, V_RTOG = 0;
        let c_RTOR1 = 0, c_RTOR2 = 0, c_RTOG_minus = 0;
        let d1 = dDRTOR, d2 = dDRTOR, dGminus = dDRTOG;
        let condCase = 1;

        const lim1 = Math.min((g1 / C) * vRT, cPot1);
        const lim2 = Math.min(((g1 + Gped + g2) / C) * vRT, cPot2 + lim1);

        if (!mov.hasPedPhase || (corr.safetySigns && corr.safetySigns.noRightOnRed) || corr.rightSignal) {
            V_RTOG = vRT;
        } else if (vRtBeforeBlock <= lim1 + 1e-6) {
            // 조건 1 (표 8-47, 8-48)
            condCase = 1;
            V_RTOR1 = vRtBeforeBlock;
            c_RTOR1 = V_RTOR1;
            V_RTOG = Math.max(0, vRT - V_RTOR1);
            d1 = dDRTOR;
        } else if (vRtBeforeBlock <= lim2 + 1e-6) {
            // 조건 2 (표 8-51, 8-52)
            condCase = 2;
            V_RTOR1 = lim1;
            c_RTOR1 = V_RTOR1;
            V_RTOR2 = Math.max(0, vRtBeforeBlock - V_RTOR1);
            c_RTOR2 = V_RTOR2;
            V_RTOG = Math.max(0, vRT - (V_RTOR1 + V_RTOR2));
            d1 = (vRT > 0) ? 0.5 * (dDRTOR + Math.max(dDRTOR, g1 - C * (V_RTOR1 / vRT))) : dDRTOR;
            const Cadj2 = (vRT > 0) ? C * (V_RTOR2 / vRT) : (Gped + g2);
            const gAdj2 = sRTOR > 0 ? C * (V_RTOR2 / sRTOR) : g2;
            if (Gped + gAdj2 <= Cadj2 + 1e-6) {
                const denC = Math.max(1e-3, Cadj2 - dDRTOR);
                const Xadj2 = (gAdj2 * sRTOR > 0) ? (vRT * denC) / (sRTOR * gAdj2) : 0; // simplified consistent check
                const gRed2 = Math.max(0, Cadj2 - Gped);
                const x2 = (sRTOR * (gRed2 / Math.max(1e-3, Gped + gRed2 - dDRTOR))) > 0
                    ? vRT / (sRTOR * (gRed2 / Math.max(1e-3, Gped + gRed2 - dDRTOR)))
                    : 0;
                d2 = dDRTOR + calcUniformDelay(denC, Math.min(denC, gRed2), x2);
            } else {
                d2 = 0.5 * (Gped + Math.max(dDRTOR, Gped + gAdj2 - Cadj2));
            }
        } else {
            // 조건 3 (직진 대기행렬 방해가 녹색신호 시작 후에 발생)
            condCase = 3;
            V_RTOG = Math.max(0, vRT - vRtBeforeBlock);
            const cond31Lim = (Gped + g2 > 0) ? (sRTOR * (g2 / (Gped + g2))) : Infinity;
            if (vRT <= cond31Lim) {
                // 조건 3-1 (표 8-55, 8-56)
                V_RTOR1 = vRT * (g1 / C);
                V_RTOR2 = vRT * ((Gped + g2) / C);
                V_RTOG_minus = Math.max(0, vRT - (V_RTOR1 + V_RTOR2 + V_RTOG));
                c_RTOR1 = V_RTOR1;
                c_RTOR2 = V_RTOR2;
                c_RTOG_minus = V_RTOG_minus;
                d1 = dDRTOR;
                const Cadj2 = Math.max(g2, (Gped + g2) - dDRTOR);
                const Xadj2 = (g2 * sRTOR > 0) ? (Cadj2 * vRT) / (g2 * sRTOR) : 0;
                d2 = dDRTOR + calcUniformDelay(Cadj2, g2, Xadj2);
                dGminus = dDRTOG;
            } else if (vRT <= sRTOR) {
                // 조건 3-2 (표 8-57, 8-58)
                V_RTOR1 = vRT * (g1 / C);
                V_RTOR2 = cPot2;
                V_RTOG_minus = Math.max(0, vRT - (V_RTOR1 + V_RTOR2 + V_RTOG));
                c_RTOR1 = V_RTOR1;
                c_RTOR2 = V_RTOR2;
                c_RTOG_minus = V_RTOG_minus;
                const CadjG = (vRT > 0) ? C * (V_RTOG / vRT) : C;
                const prevSum = (vRT > 0) ? C * ((V_RTOR1 + V_RTOR2) / vRT) : 0;
                d1 = dDRTOR;
                d2 = 0.5 * (Gped + Math.max(0, (C - gG) - prevSum));
                dGminus = 0.5 * (Math.max(0, (C - gG) - prevSum) + dDRTOG);
            } else {
                // 조건 3-3 (표 8-59, 8-60)
                V_RTOR1 = cPot1;
                V_RTOR2 = cPot2;
                V_RTOG_minus = Math.max(0, vRT - (V_RTOR1 + V_RTOR2 + V_RTOG));
                c_RTOR1 = V_RTOR1;
                c_RTOR2 = V_RTOR2;
                c_RTOG_minus = V_RTOG_minus;
                const r1End = (vRT > 0) ? C * (V_RTOR1 / vRT) : 0;
                const prevSum = (vRT > 0) ? C * ((V_RTOR1 + V_RTOR2) / vRT) : 0;
                d1 = 0.5 * (dDRTOR + Math.max(dDRTOR, g1 - r1End));
                d2 = 0.5 * ((g1 - r1End + Gped) + Math.max(0, (C - gG) - prevSum));
                dGminus = 0.5 * (Math.max(0, (C - gG) - prevSum) + dDRTOG);
            }
        }

        // 녹색신호 진입 (THOG + RTOG) 결합
        const vGreenComb = vTH + V_RTOG;
        const pTH = vGreenComb > 0 ? vTH / vGreenComb : 1.0;
        const pRG = vGreenComb > 0 ? V_RTOG / vGreenComb : 0.0;
        const fM = 1.0 / Math.max(1e-6, pTH * KHCM_CONST.E_M.THOG + pRG * KHCM_CONST.E_M.RTOG);
        const sComb = KHCM_CONST.S0 * corr.fg * ln.fw * fM;
        const cComb = (mov.gTHOG / C) * sComb;
        const cTH = pTH * cComb;
        const cRTOG = pRG * cComb;
        const xComb = cComb > 0 ? vGreenComb / cComb : 0;

        // 균일지체 (식 8-46 ~ 8-49)
        const CadjRTOG = (vRT > 0 && V_RTOG > 0) ? Math.max(mov.gTHOG, C * (V_RTOG / vRT)) : C;
        const gAdjRTOG = (vRT > 0 && sTHOG > 0)
            ? Math.max(0, mov.gTHOG - (C / sTHOG) * (1.0 - (V_RTOG / vRT)) * vTH)
            : mov.gTHOG;
        const dURTOG = (V_RTOG > 0)
            ? calcUniformDelay(CadjRTOG, Math.min(CadjRTOG, gAdjRTOG), xComb)
            : dDRTOG;
        const dBaseCadj = calcUniformDelay(CadjRTOG, Math.min(CadjRTOG, mov.gTHOG), xComb);
        const deltaD = V_RTOG * (dURTOG - dBaseCadj);
        const dBaseTH = calcUniformDelay(C, mov.gTHOG, xComb);
        const dUTHOG = vTH > 0 ? Math.max(0, dBaseTH - deltaD / vTH) : dBaseTH;

        const vRtDen = V_RTOR1 + V_RTOR2 + V_RTOG_minus + V_RTOG;
        const dURT = vRtDen > 0
            ? (V_RTOR1 * d1 + V_RTOR2 * d2 + V_RTOG_minus * dGminus + V_RTOG * dURTOG) / vRtDen
            : dDRTOG;

        return {
            cPce: { u: 0, l: 0, t: cTH, r: c_RTOR1 + c_RTOR2 + c_RTOG_minus + cRTOG },
            dU: { u: 0, l: 0, t: dUTHOG, r: dURT },
            condCase
        };
    }

    /** 단일 차로 용량·균일지체 계산 디스패처 */
    function computeSingleLane(ln, corr, mov) {
        const C = corr.cycle;
        const type = ln.actualType;

        if (type === 'T') {
            const s = KHCM_CONST.S0 * corr.fg * ln.fw / KHCM_CONST.E_M.THOG;
            const c = (mov.gTHOG / C) * s;
            const X = c > 0 ? ln.v.t / c : 0;
            return { cPce: { u: 0, l: 0, t: c, r: 0 }, dU: { u: 0, l: 0, t: calcUniformDelay(C, mov.gTHOG, X), r: 0 } };
        }

        if (type === 'L') {
            if (mov.leftMode === 'pplt') {
                // <부록 D> 보호·비보호 겸용좌회전 전용차로 (표 8D-1 ~ 8D-4)
                const vLT = ln.v.l;
                const sLTPM = KHCM_CONST.S0 * corr.fg * ln.fw / mov.EmPerm;
                const sLTOG = KHCM_CONST.S0 * corr.fg * ln.fw / ln.EmLT;
                const cLTPM = (mov.gLTPM / C) * sLTPM;
                const cLTOG = (mov.gLTOG / C) * sLTOG;
                const cTot = cLTPM + cLTOG;

                if (vLT <= 1e-6) {
                    return { cPce: { u: 0, l: cTot, t: 0, r: 0 }, dU: { u: 0, l: calcUniformDelay(mov.C_LTOG_pplt, mov.gLTOG, 0), t: 0, r: 0 } };
                }
                const arrLTPM = vLT * (mov.C_LTPM / C);
                let VLTPM = 0, VLTOG = 0, dLTPM = 0, dLTOG = 0;
                if (arrLTPM <= cLTPM + 1e-6) {
                    // 조건 1 (표 8D-3)
                    VLTPM = arrLTPM;
                    VLTOG = Math.max(0, vLT - VLTPM);
                    dLTPM = calcUniformDelay(mov.C_LTPM, mov.gLTPM, cLTPM > 0 ? VLTPM / cLTPM : 0);
                    dLTOG = calcUniformDelay(mov.C_LTOG_pplt, mov.gLTOG, cLTOG > 0 ? VLTOG / cLTOG : 0);
                } else {
                    // 조건 2 (표 8D-4)
                    VLTPM = cLTPM;
                    VLTOG = Math.max(0, vLT - VLTPM);
                    dLTPM = 0.5 * ((mov.C_LTPM - mov.gLTPM) + (mov.C_LTPM - C * (VLTPM / vLT)));
                    const CadjG = Math.max(mov.gLTOG, C * (VLTOG / vLT));
                    dLTOG = calcUniformDelay(CadjG, mov.gLTOG, cLTOG > 0 ? VLTOG / cLTOG : 0);
                }
                const dU = (VLTPM * dLTPM + VLTOG * dLTOG) / vLT;
                return { cPce: { u: 0, l: cTot, t: 0, r: 0 }, dU: { u: 0, l: dU, t: 0, r: 0 } };
            }

            if (mov.leftMode === 'unprot') {
                const s = KHCM_CONST.S0 * corr.fg * ln.fw / mov.EmPerm;
                const c = (mov.gLTPM / C) * s;
                return { cPce: { u: 0, l: c, t: 0, r: 0 }, dU: { u: 0, l: calcUniformDelay(C, mov.gLTPM, c > 0 ? ln.v.l / c : 0), t: 0, r: 0 } };
            }

            const s = KHCM_CONST.S0 * corr.fg * ln.fw / ln.EmLT;
            const c = (mov.gLTOG / C) * s;
            return { cPce: { u: 0, l: c, t: 0, r: 0 }, dU: { u: 0, l: calcUniformDelay(C, mov.gLTOG, c > 0 ? ln.v.l / c : 0), t: 0, r: 0 } };
        }

        if (type === 'LT') {
            // 표 8-38 좌·직 공용차로
            const vSum = ln.v.l + ln.v.t;
            const pL = vSum > 0 ? ln.v.l / vSum : 0.5;
            const pT = vSum > 0 ? ln.v.t / vSum : 0.5;
            const eL = (mov.leftMode === 'unprot') ? mov.EmPerm : ln.EmLT;
            const fM = 1.0 / Math.max(1e-6, pL * eL + pT * KHCM_CONST.E_M.THOG);
            const s = KHCM_CONST.S0 * corr.fg * ln.fw * fM;
            const gShared = (mov.leftMode === 'prot') ? Math.min(mov.gTHOG, mov.gLTOG) : mov.gTHOG;
            const cTot = (gShared / C) * s;
            const X = cTot > 0 ? vSum / cTot : 0;
            const dU = calcUniformDelay(C, gShared, X);
            return {
                cPce: { u: 0, l: pL * cTot, t: pT * cTot, r: 0 },
                dU: { u: 0, l: dU, t: dU, r: 0 }
            };
        }

        if (type === 'R') {
            return calcRightTurnExclusive(ln, corr, mov);
        }

        if (type === 'TR') {
            return calcThruRightShared(ln, corr, mov);
        }

        // U턴 전용 또는 유·좌 공용 (부록 C 근사/기본 통합)
        if (type === 'U') {
            const gU = corr.uTurnCondition.onLeftTurn ? mov.gUTOG : (corr.uTurnCondition.onPedSignal ? mov.gUTOR : mov.gUTPM);
            const eU = (corr.uTurnCondition.onLeftTurn || corr.uTurnCondition.onPedSignal) ? KHCM_CONST.E_M.UTOG : mov.EmPerm;
            const s = KHCM_CONST.S0 * corr.fg * ln.fw / eU;
            const c = (gU / C) * s;
            return { cPce: { u: c, l: 0, t: 0, r: 0 }, dU: { u: calcUniformDelay(C, gU, c > 0 ? ln.v.u / c : 0), l: 0, t: 0, r: 0 } };
        }

        if (type === 'UL') {
            const vSum = ln.v.u + ln.v.l;
            const pU = vSum > 0 ? ln.v.u / vSum : 0.2;
            const pL = vSum > 0 ? ln.v.l / vSum : 0.8;
            const eU = (corr.uTurnCondition.onLeftTurn || corr.uTurnCondition.onPedSignal) ? KHCM_CONST.E_M.UTOG : mov.EmPerm;
            const fM = 1.0 / Math.max(1e-6, pU * eU + pL * ln.EmLT);
            const s = KHCM_CONST.S0 * corr.fg * ln.fw * fM;
            const cTot = (mov.gLTOG / C) * s;
            const dU = calcUniformDelay(C, mov.gLTOG, cTot > 0 ? vSum / cTot : 0);
            return { cPce: { u: pU * cTot, l: pL * cTot, t: 0, r: 0 }, dU: { u: dU, l: dU, t: 0, r: 0 } };
        }

        // Fallback (3방향 공용 LTR 등)
        const vSum = ln.v.u + ln.v.l + ln.v.t + ln.v.r;
        const s = KHCM_CONST.S0 * corr.fg * ln.fw;
        const cTot = (mov.gTHOG / C) * s;
        const dU = calcUniformDelay(C, mov.gTHOG, cTot > 0 ? vSum / cTot : 0);
        return {
            cPce: {
                u: vSum > 0 ? (ln.v.u / vSum) * cTot : 0,
                l: vSum > 0 ? (ln.v.l / vSum) * cTot : 0,
                t: vSum > 0 ? (ln.v.t / vSum) * cTot : 0,
                r: vSum > 0 ? (ln.v.r / vSum) * cTot : 0
            },
            dU: { u: dU, l: dU, t: dU, r: dU }
        };
    }

    /**
     * =========================================================================
     * 5단계: 연동보정계수(PF^TH, PF^LT), 증분지체(dI), 대기행렬지체(dQ), 접근지체
     * =========================================================================
     */
    function calcPFThrough(X, C, G, v, s, pG) {
        if (C <= 0 || G <= 0 || s <= v || pG <= 0) return 1.0;
        const gC = G / C;
        const pfX1 = (1.0 - pG) / Math.max(1e-6, 1.0 - gC);
        if (X > 1.0) return pfX1;

        const vG = v * (C / G) * pG;
        if (s <= vG + 1e-6) return pfX1;
        const num = (1.0 - pG) * ((C - G) + v * C * (1.0 - pG) / (s - vG));
        const den = (1.0 - gC) * ((C - G) + v * (C - G) / (s - v));
        return den > 1e-6 ? (num / den) : 1.0;
    }

    /** 표 8-5 좌회전 연동보정계수 (PF^LT = PF_1^LT + PF_2^LT) */
    function calcPFLeft(X, C, G, GLT, v, s, pG, dULt, phaseSeq) {
        if (C <= 0 || GLT <= 0 || s <= v || phaseSeq === 'simultaneous') {
            return { pf: calcPFThrough(X, C, G, v, s, pG), pfX1: calcPFThrough(1.1, C, G, v, s, pG) };
        }
        const isOverlap = (phaseSeq === 'overlap_lead' || phaseSeq === 'overlap_lag');
        const isLead = (phaseSeq === 'lead' || phaseSeq === 'overlap_lead');

        // v_G (overlapping) or v_R (non-overlapping)
        const vG = (G > 0) ? v * (C / G) * pG : v;
        const vR = (C - G > 1e-6) ? v * (C / (C - G)) * (1.0 - pG) : v;
        const pGLT = isOverlap ? (vG / Math.max(1e-6, v)) * (GLT / C) : (vR / Math.max(1e-6, v)) * (GLT / C);
        const pf1_X1 = (1.0 - pGLT) / Math.max(1e-6, 1.0 - (GLT / C));

        let pf1 = pf1_X1;
        if (X <= 1.0) {
            const arrRate = isOverlap ? vG : vR;
            if (s > arrRate + 1e-6 && s > v + 1e-6) {
                const num = (1.0 - pGLT) * ((C - GLT) + v * C * (1.0 - pGLT) / (s - arrRate));
                const den = (1.0 - (GLT / C)) * ((C - GLT) + v * (C - GLT) / (s - v));
                if (den > 1e-6) pf1 = num / den;
            }
        }

        let pf2 = 0;
        if (dULt > 1e-6 && v > 1e-6) {
            const diffV = isLead ? (vG - vR) : (vR - vG);
            if (!isOverlap) {
                pf2 = 0.5 * (diffV / v) * G * ((C - G - GLT) / C) / dULt;
            } else {
                pf2 = 0.5 * (diffV / v) * (G - GLT) * ((C - G) / C) / dULt;
            }
        }

        return { pf: pf1 + pf2, pfX1: pf1_X1 + pf2 };
    }

    /** 표 8-6 평균대기행렬지체(d_Q) 및 평균접근지체(표 8-7) */
    function calcApproachDelayFormula({ dU, dI, X_LG, v_LG, c_LG, Q_B, T, C, g, PF, PF_X1 }) {
        if (Q_B <= 0) {
            if (X_LG < 1.0) {
                return { d: PF * dU + dI, dQ: 0 };
            }
            return { d: dU - dU * (1.0 - PF_X1) * X_LG + dI, dQ: 0 };
        }

        // 초기대기행렬 있음 (Q_B > 0)
        const T_QB = c_LG > 0 ? Q_B / c_LG : 0;
        let T_QD = Infinity;
        let dQ = 0;

        if (X_LG < 1.0 && (c_LG - v_LG) > 1e-6) {
            T_QD = Q_B / (c_LG - v_LG);
            if (T_QD < T) {
                dQ = 1800.0 * T_QB * (T_QD / T);
                const d1Part = (T_QD / T) * (0.5 * (C - g) - (1.0 - PF) * dU);
                const d2Part = ((T - T_QD) / T) * (PF * dU + dI);
                return { d: d1Part + d2Part + dQ, dQ };
            } else {
                const T_QR = T_QB + (X_LG - 1.0) * T;
                dQ = 1800.0 * (T_QB + T_QR);
                return { d: (0.5 * (C - g) - (1.0 - PF) * dU) + dQ, dQ };
            }
        } else {
            const T_QR = T_QB + (X_LG - 1.0) * T;
            dQ = 1800.0 * (T_QB + T_QR);
            return { d: dU - dU * (1.0 - PF_X1) * X_LG + dQ, dQ };
        }
    }

    /**
     * 단일 접근로 2026 KHCM 전체 분석 실행
     */
    function analyzeApproach(appData, oppData, meta) {
        const C = (meta && meta.cycle) || (appData.signal && appData.signal.cycle) || 100;
        const T = (meta && meta.analysisPeriod) || 0.25;
        const corr = correctApproachInputs(appData, oppData, C);
        const mov = analyzeApproachMovements(corr);
        const { lanes, laneGroups } = solveLaneDemands(corr, mov);

        // 4단계: 각 차로의 이동류/방향 용량 및 평균균일지체 계산
        const laneOutputs = lanes.map(ln => {
            const res = computeSingleLane(ln, corr, mov);
            return {
                ...ln,
                cPce: res.cPce,
                dU: res.dU,
                isExclRight: !!res.isExclRight
            };
        });

        // 5.1 방향별 승용차환산 용량, 교통류율, 평균균일지체 집계
        const dirResults = {};
        let appVPce = 0, appCPce = 0, appCapVeh = 0;

        DIRS.forEach(d => {
            let sumV = 0, sumC = 0, sumVDu = 0;
            laneOutputs.forEach(ln => {
                sumV += ln.v[d] || 0;
                sumC += ln.cPce[d] || 0;
                sumVDu += (ln.v[d] || 0) * (ln.dU[d] || 0);
            });
            const cVeh = corr.fHV[d] * sumC;
            appVPce += sumV;
            appCPce += sumC;
            appCapVeh += cVeh;
            dirResults[d] = {
                id: d,
                name: DIR_NAME[d],
                vPce: sumV,
                cPce: sumC,
                cVeh: cVeh,
                pHV: corr.pHV[d],
                dU: sumV > 0 ? (sumVDu / sumV) : 0
            };
        });

        const X_app = appCPce > 0 ? (appVPce / appCPce) : 0;
        // 상류 유입포화도 Xu 결정 ('auto' 또는 0이면 편람 기본: 접근로 포화도 X_app 대체; 또는 명시적 값)
        const uSatCfg = (meta && meta.upstreamSat !== undefined) ? meta.upstreamSat : 'auto';
        let Xu = (uSatCfg === 'auto' || uSatCfg === 0 || uSatCfg === '') ? X_app : Number(uSatCfg);
        if (meta && meta.isolatedMode) Xu = 0; // 명시적 완전고립 교차로 모드
        Xu = Math.max(0, Math.min(1.0, Xu));
        const I = 1.0 - 0.91 * Math.pow(Xu, 2.68);

        // 5.2 차로군 단위 증분지체(dI) 및 대기행렬지체(dQ) 산출
        const lgOutputs = laneGroups.map(lg => {
            let lgVPce = 0, lgCPce = 0, lgQB = 0;
            let isExclRightOnly = true;
            lg.laneIndices.forEach(idx => {
                const ln = laneOutputs[idx];
                if (!ln.isExclRight) isExclRightOnly = false;
                DIRS.forEach(d => {
                    lgVPce += ln.v[d] || 0;
                    lgCPce += ln.cPce[d] || 0;
                });
                lgQB += ln.initQ || 0;
            });
            const N_LG = lg.laneIndices.length;
            const cPerLane = lgCPce / Math.max(1, N_LG);
            const X_LG = lgCPce > 0 ? (lgVPce / lgCPce) : 0;
            const QB_perLane = lgQB / Math.max(1, N_LG);

            // 표 8-7 주2): 우회전 전용차로 증분지체는 과포화요소만 반영 (d_{I,ER})
            let dI = 0;
            if (isExclRightOnly) {
                dI = 900.0 * T * ((X_LG - 1.0) + Math.abs(X_LG - 1.0));
            } else if (cPerLane > 0) {
                dI = 900.0 * T * ((X_LG - 1.0) + Math.sqrt(Math.max(0, Math.pow(X_LG - 1.0, 2) + (4.0 * I * X_LG) / (cPerLane * T))));
            }

            return {
                ...lg,
                name: laneTypeLabel(lg.baseType),
                laneNumbers: lg.laneIndices.map(i => i + 1).join(','),
                N_LG,
                vPce: lgVPce,
                cPce: lgCPce,
                cPerLane,
                X_LG,
                Q_B: QB_perLane,
                dI,
                isExclRightOnly
            };
        });

        // 5.3 접근로 방향별 평균접근지체 및 서비스수준 판정
        let sumDirVD = 0, sumDirV = 0, maxVC = 0;
        DIRS.forEach(d => {
            const dr = dirResults[d];
            if (dr.vPce <= 0 && dr.cPce <= 0) {
                dr.dI = 0; dr.dQ = 0; dr.d = 0; dr.pf = 1.0; dr.vc = 0; dr.los = 'A';
                return;
            }
            // 방향 d가 속한 차로군 찾기 (전용+공용이 1개 차로군이면 통합 차로군, 복수 차로군이면 가중평균)
            const matchingLGs = lgOutputs.filter(lg =>
                lg.laneIndices.some(idx => (laneOutputs[idx].v[d] || 0) > 0 || (laneOutputs[idx].cPce[d] || 0) > 0)
            );
            if (matchingLGs.length === 0) {
                dr.dI = 0; dr.dQ = 0; dr.d = 0; dr.pf = 1.0; dr.vc = 0; dr.los = 'A';
                return;
            }

            // 방향별 연동보정계수 PF 산정
            const pG = corr.pGreen;
            let pf = 1.0, pfX1 = 1.0;
            if (d === 't' && mov.gTHOG > 0 && dr.cPce > 0) {
                const sTH_dir = dr.cPce * (C / mov.gTHOG);
                pf = calcPFThrough(matchingLGs[0].X_LG, C, corr.G, dr.vPce, sTH_dir, pG);
                pfX1 = calcPFThrough(1.1, C, corr.G, dr.vPce, sTH_dir, pG);
            } else if (d === 'r') {
                // 표 8-45 우회전 전용: 연동보정 없음(PF=1.0), 표 8-64 직·우 공용: 직진 연동보정계수 적용
                const hasTR = matchingLGs.some(lg => !lg.isExclRightOnly);
                if (hasTR && mov.gTHOG > 0 && dirResults.t.cPce > 0) {
                    const sTH_dir = dirResults.t.cPce * (C / mov.gTHOG);
                    pf = calcPFThrough(matchingLGs[0].X_LG, C, corr.G, dirResults.t.vPce, sTH_dir, pG);
                    pfX1 = calcPFThrough(1.1, C, corr.G, dirResults.t.vPce, sTH_dir, pG);
                }
            } else if (d === 'l' && dr.cPce > 0) {
                if (mov.leftMode === 'prot' && mov.gLTOG > 0) {
                    const sLT_dir = dr.cPce * (C / mov.gLTOG);
                    const resPF = calcPFLeft(matchingLGs[0].X_LG, C, corr.G, corr.G_LT, dr.vPce, sLT_dir, pG, dr.dU, corr.phaseSeq);
                    pf = resPF.pf;
                    pfX1 = resPF.pfX1;
                } else if (mov.leftMode === 'pplt' && mov.gLTOG > 0) {
                    const sLT_dir = dr.cPce * (C / mov.gLTOG);
                    const resPF = calcPFLeft(matchingLGs[0].X_LG, C, corr.G, corr.G_LT, dr.vPce, sLT_dir, pG, dr.dU, corr.phaseSeq);
                    pf = resPF.pf;
                    pfX1 = resPF.pfX1;
                }
            }

            // 차로군별 평균접근지체 계산 후 방향 교통량으로 가중집계
            let wSumD = 0, wSumV = 0, wSumDI = 0, wSumDQ = 0, repVC = 0;
            matchingLGs.forEach(lg => {
                let vInLg = 0;
                lg.laneIndices.forEach(idx => { vInLg += laneOutputs[idx].v[d] || 0; });
                const effG = (d === 'l' && mov.leftMode === 'prot') ? mov.gLTOG : mov.gTHOG;
                const { d: dVal, dQ } = calcApproachDelayFormula({
                    dU: dr.dU,
                    dI: lg.dI,
                    X_LG: lg.X_LG,
                    v_LG: lg.vPce / lg.N_LG,
                    c_LG: lg.cPerLane,
                    Q_B: lg.Q_B,
                    T, C, g: effG, PF: pf, PF_X1: pfX1
                });
                const w = vInLg > 0 ? vInLg : 1;
                wSumD += dVal * w;
                wSumDI += lg.dI * w;
                wSumDQ += dQ * w;
                wSumV += w;
                if (lg.X_LG > repVC) repVC = lg.X_LG;
            });

            dr.pf = Number(pf.toFixed(3));
            dr.vc = Number(repVC.toFixed(2));
            dr.dI = wSumV > 0 ? (wSumDI / wSumV) : 0;
            dr.dQ = wSumV > 0 ? (wSumDQ / wSumV) : 0;
            dr.d = wSumV > 0 ? (wSumD / wSumV) : 0;
            dr.los = getLOS(dr.d);

            if (dr.vc > maxVC) maxVC = dr.vc;
            sumDirVD += dr.d * dr.vPce;
            sumDirV += dr.vPce;
        });

        const avgAppDelay = sumDirV > 0 ? (sumDirVD / sumDirV) : 0;
        const appLOS = getLOS(avgAppDelay);

        // UI 호환용 차로군 리스트 구성 (방향별 또는 차로군별)
        const uiLaneGroups = [];
        DIRS.forEach(d => {
            const dr = dirResults[d];
            if (dr.vPce <= 0 && d === 'u') return;
            if (dr.vPce <= 0 && dr.cPce <= 0) return;
            const dirLanesCount = laneOutputs.filter(ln => ln.actU && d === 'u' || ln.actL && d === 'l' || ln.actT && d === 't' || ln.actR && d === 'r').length;
            const gShow = (d === 'l' && mov.leftMode === 'prot') ? mov.gLTOG : (d === 'r' && corr.rightSignal ? mov.gRTOG : mov.gTHOG);
            const sShow = gShow > 0 ? Math.round(dr.cPce * (C / gShow)) : 0;
            uiLaneGroups.push({
                id: d,
                name: dr.name,
                volumeTotal: Math.round(corr.v[d] * corr.phf),
                volumeCar: (appData.traffic.volumes.car[d] || 0),
                volumeHeavy: (appData.traffic.volumes.heavy[d] || 0),
                vPce: Number(dr.vPce.toFixed(1)),
                v: Number(dr.vPce.toFixed(1)),
                N: dirLanesCount || 1,
                s: sShow,
                g: Number(gShow.toFixed(1)),
                gC: Number((gShow / C).toFixed(2)),
                cPce: Number(dr.cPce.toFixed(1)),
                c: Number(dr.cVeh.toFixed(1)),
                vc: dr.vc,
                pf: dr.pf,
                dU: Number(dr.dU.toFixed(1)),
                d1: Number(dr.dU.toFixed(1)),
                d2: Number(dr.dI.toFixed(1)),
                d3: Number(dr.dQ.toFixed(1)),
                d: Number(dr.d.toFixed(1)),
                los: dr.los
            });
        });

        return {
            totalVolume: Math.round(corr.totalRawVol),
            totalVPce: Number(appVPce.toFixed(1)),
            totalCPce: Number(appCPce.toFixed(1)),
            totalCapacity: Number(appCapVeh.toFixed(1)),
            xApp: Number(X_app.toFixed(2)),
            I: Number(I.toFixed(3)),
            averageDelay: Number(avgAppDelay.toFixed(1)),
            maxVC: Number(maxVC.toFixed(2)),
            los: appLOS,
            directions: dirResults,
            laneGroupsDetail: lgOutputs,
            laneGroups: uiLaneGroups,
            lanes: laneOutputs,
            movements: mov,
            params: { fg: Number(corr.fg.toFixed(3)), cycle: C, T }
        };
    }

    /**
     * 교차로 전체(기본 4지 + 활성 대각 4지) 분석 실행
     */
    function calculateIntersection(jData) {
        if (!jData) return null;
        const meta = jData._meta || { analysisPeriod: 0.25, cycle: 100, upstreamSat: 'auto' };
        const approaches = {};
        const allAppIds = ['NB', 'EB', 'SB', 'WB', 'NEB', 'SEB', 'SWB', 'NWB'];
        const activeSumIds = Array.isArray(meta.activeIntersectionAppIds) && meta.activeIntersectionAppIds.length > 0
            ? meta.activeIntersectionAppIds
            : ['NB', 'EB', 'SB', 'WB'];

        let sumVD = 0, sumVPce = 0, sumRawVol = 0, sumCap = 0, maxVC = 0;

        allAppIds.forEach(id => {
            const appData = jData[id];
            if (!appData) return;
            const oppData = jData[OPPOSITE_APP[id]] || null;
            const res = analyzeApproach(appData, oppData, meta);
            approaches[id] = res;
            if (activeSumIds.includes(id)) {
                sumVD += res.averageDelay * res.totalVPce;
                sumVPce += res.totalVPce;
                sumRawVol += res.totalVolume;
                sumCap += res.totalCapacity;
                if (res.maxVC > maxVC) maxVC = res.maxVC;
            }
        });

        const intDelay = sumVPce > 0 ? (sumVD / sumVPce) : 0;
        return {
            approaches,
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

    const api = {
        CONST: KHCM_CONST,
        getLOS,
        analyzeApproach,
        calculateIntersection
    };

    root.KHCM_ENGINE = api;
    if (typeof module !== 'undefined' && module.exports) {
        module.exports = api;
    }
})(typeof window !== 'undefined' ? window : globalThis);
