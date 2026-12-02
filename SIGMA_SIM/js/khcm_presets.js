/**
 * ==============================================================================
 * SIGMA_SIM - 2026 KHCM 제8장 신호교차로 분석 편람 예제(1~3) 프리셋 & 동기화 헬퍼
 * ==============================================================================
 */
(function () {
    'use strict';

    function makeLanes(defs) {
        const out = [];
        for (let i = 0; i < 7; i++) {
            const d = defs[i] || '';
            out.push({
                u: d.includes('U'),
                l: d.includes('L'),
                t: d.includes('T'),
                r: d.includes('R')
            });
        }
        return out;
    }

    function makeApproach(cfg) {
        const lanes = cfg.lanes || 3;
        return {
            geom: {
                grade: cfg.grade ?? 0.0,
                crosswalk: cfg.crosswalk !== undefined ? cfg.crosswalk : true,
                lanes: lanes,
                laneWidths: Array.from({ length: 7 }, (_, i) => (cfg.laneWidths && cfg.laneWidths[i]) || 3.0),
                movements: makeLanes(cfg.laneDefs || ['L', 'T', 'TR']),
                uTurnPocketLength: cfg.uTurnPocketLength || 0,
                channelization: {
                    uTurnAuxEnabled: !!(cfg.uTurnAuxLength > 0),
                    uTurnAuxLength: cfg.uTurnAuxLength || 0,
                    rightTurnAuxEnabled: !!(cfg.rightTurnAuxLanes > 0 || cfg.rightTurnAuxLength > 0),
                    rightTurnAuxLanes: cfg.rightTurnAuxLanes || 0,
                    rightTurnAuxLength: cfg.rightTurnAuxLength || 0,
                    hasIsland: !!cfg.hasIsland,
                    islandPocketLength: cfg.islandPocketLength || 0
                },
                opposing: {
                    curveRadius: cfg.curveRadius || 0,
                    opposingLanes: cfg.opposingLanes !== undefined ? cfg.opposingLanes : 2
                }
            },
            traffic: {
                phf: cfg.phf ?? 1.0,
                volumes: {
                    car: { u: 0, l: 0, t: 0, r: 0, ...(cfg.car || {}) },
                    heavy: { u: 0, l: 0, t: 0, r: 0, ...(cfg.heavy || {}) }
                },
                pGreen: cfg.pGreen ?? 0.25,
                initialQueue: Array.from({ length: 7 }, (_, i) => (cfg.initialQueue && cfg.initialQueue[i]) || 0)
            },
            signal: {
                signalHeadType: cfg.signalHeadType || '4color',
                threeColorDetail: {
                    circleGreen: !!(cfg.threeColorDetail && cfg.threeColorDetail.circleGreen),
                    arrowGreen: !!(cfg.threeColorDetail && cfg.threeColorDetail.arrowGreen)
                },
                pedSignal: cfg.pedSignal !== undefined ? cfg.pedSignal : true,
                rightSignal: !!cfg.rightSignal,
                uTurnAllowed: !!cfg.uTurnAllowed,
                uTurnCondition: {
                    onLeftTurn: !!(cfg.uTurnCondition && cfg.uTurnCondition.onLeftTurn),
                    onPedSignal: !!(cfg.uTurnCondition && cfg.uTurnCondition.onPedSignal)
                },
                safetySigns: {
                    noLeftTurn: !!(cfg.safetySigns && cfg.safetySigns.noLeftTurn),
                    unprotectedLeft: !!(cfg.safetySigns && cfg.safetySigns.unprotectedLeft),
                    noRightTurn: !!(cfg.safetySigns && cfg.safetySigns.noRightTurn),
                    noRightOnRed: !!(cfg.safetySigns && cfg.safetySigns.noRightOnRed)
                },
                cycle: cfg.cycle || 100,
                phaseSeq: cfg.phaseSeq || 'lead', // 'lead' | 'lag' | 'overlap_lead' | 'overlap_lag' | 'simultaneous'
                timing: {
                    G: cfg.G ?? 27,
                    G_LT: cfg.G_LT ?? 17,
                    Y: cfg.Y ?? 3,
                    allRed: cfg.allRed ?? 0,
                    G_ped: cfg.G_ped ?? 20,
                    R1: cfg.R1 ?? 0,
                    R2: cfg.R2 ?? 0,
                    G_RT: cfg.G_RT ?? 0
                },
                // 하위호환 필드
                greenTime: {
                    u: cfg.G_LT ?? 17,
                    l: cfg.G_LT ?? 17,
                    t: cfg.G ?? 27,
                    r: cfg.G ?? 27
                },
                yellowTime: cfg.Y ?? 3,
                allRedTime: cfg.allRed ?? 0
            }
        };
    }

    function makeBasePhases(wbPermissive) {
        return [
            { id: 1, active: true, label: '1현시 (동·서 좌회전)', green: 17, yellow: 3, allRed: 0, pedGreen: 0, movs: [5, 1], pedMovs: [] },
            { id: 2, active: true, label: '2현시 (동·서 직진)', green: 27, yellow: 3, allRed: 0, pedGreen: 20, movs: wbPermissive ? [2, 6, 31] : [2, 6], pedMovs: [102, 106] },
            { id: 3, active: true, label: '3현시 (북향 좌·직동시)', green: 22, yellow: 3, allRed: 0, pedGreen: 20, movs: [3, 8], pedMovs: [108] },
            { id: 4, active: true, label: '4현시 (남향 좌·직동시)', green: 22, yellow: 3, allRed: 0, pedGreen: 20, movs: [7, 4], pedMovs: [104] }
        ];
    }

    const EX2_BASE = {
        EB: makeApproach({
            lanes: 3, laneDefs: ['L', 'T', 'R'], opposingLanes: 2,
            car: { l: 200, t: 200, r: 200 }, heavy: { l: 50, t: 50, r: 50 },
            pGreen: 0.27, phaseSeq: 'lead', G: 27, G_LT: 17, Y: 3, G_ped: 20, R1: 25, R2: 25
        }),
        WB: makeApproach({
            lanes: 3, laneDefs: ['L', 'T', 'R'], opposingLanes: 2,
            car: { l: 200, t: 200, r: 200 }, heavy: { l: 50, t: 50, r: 50 },
            pGreen: 0.27, safetySigns: { unprotectedLeft: true },
            phaseSeq: 'lead', G: 27, G_LT: 17, Y: 3, G_ped: 20, R1: 0, R2: 50
        }),
        SB: makeApproach({
            lanes: 4, laneDefs: ['L', 'LT', 'T', 'R'], opposingLanes: 3,
            car: { l: 280, t: 400, r: 250 }, heavy: { l: 50, t: 90, r: 60 },
            pGreen: 0.22, phaseSeq: 'simultaneous', G: 22, G_LT: 22, Y: 3, G_ped: 20, R1: 20, R2: 35
        }),
        NB: makeApproach({
            lanes: 4, laneDefs: ['L', 'LT', 'T', 'R'], opposingLanes: 3,
            car: { l: 180, t: 500, r: 250 }, heavy: { l: 30, t: 110, r: 60 },
            pGreen: 0.22, phaseSeq: 'simultaneous', G: 22, G_LT: 22, Y: 3, G_ped: 20, R1: 45, R2: 10
        })
    };

    window.KHCM_PRESETS = {
        ex1: {
            id: 'ex1',
            name: '예제 1 (기본·연동·과포화·초기대기행렬)',
            description: '2026 편람 p.456~471: 4지 교차로, 동향(임의도착)·서향(연동 pG=0.40)·남향(과포화)·북향(초기대기 12대)',
            meta: { analysisPeriod: 0.25, cycle: 100, upstreamSat: 0, phases: makeBasePhases(false) },
            approaches: {
                EB: makeApproach({
                    lanes: 3, laneDefs: ['L', 'T', 'R'], opposingLanes: 2,
                    car: { l: 150, t: 250, r: 200 }, heavy: { l: 25, t: 50, r: 30 },
                    pGreen: 0.27, phaseSeq: 'lead', G: 27, G_LT: 17, Y: 3, G_ped: 20, R1: 25, R2: 25
                }),
                WB: makeApproach({
                    lanes: 3, laneDefs: ['L', 'T', 'R'], opposingLanes: 2,
                    car: { l: 150, t: 250, r: 200 }, heavy: { l: 25, t: 50, r: 30 },
                    pGreen: 0.40, phaseSeq: 'lead', G: 27, G_LT: 17, Y: 3, G_ped: 20, R1: 0, R2: 50
                }),
                SB: makeApproach({
                    lanes: 2, laneDefs: ['LT', 'R'], opposingLanes: 2,
                    car: { l: 150, t: 250, r: 200 }, heavy: { l: 25, t: 50, r: 30 },
                    pGreen: 0.22, phaseSeq: 'simultaneous', G: 22, G_LT: 22, Y: 3, G_ped: 20, R1: 20, R2: 35
                }),
                NB: makeApproach({
                    lanes: 2, laneDefs: ['L', 'TR'], opposingLanes: 2,
                    car: { l: 150, t: 250, r: 200 }, heavy: { l: 25, t: 50, r: 30 },
                    pGreen: 0.22, initialQueue: [0, 12],
                    phaseSeq: 'simultaneous', G: 22, G_LT: 22, Y: 3, G_ped: 20, R1: 45, R2: 10
                })
            }
        },
        ex2: {
            id: 'ex2',
            name: '예제 2 (보호·비보호 겸용좌회전 & 공용차로 선택)',
            description: '2026 편람 p.472~485: 서향 PPLT(비보호 허용), 남·북향 4차로 공용차로 평형연립방정식',
            meta: { analysisPeriod: 0.25, cycle: 100, upstreamSat: 0, phases: makeBasePhases(true) },
            approaches: JSON.parse(JSON.stringify(EX2_BASE))
        },
        ex3_base: {
            id: 'ex3_base',
            name: '예제 3-기존 (장래 교통량 증가)',
            description: '2026 편람 p.486~497: 예제 2 기반 북향 장래 교통량 증가(승용 306/750/250, 중차 51/165/60)',
            meta: { analysisPeriod: 0.25, cycle: 100, upstreamSat: 0, phases: makeBasePhases(true) },
            approaches: {
                ...JSON.parse(JSON.stringify(EX2_BASE)),
                NB: makeApproach({
                    lanes: 4, laneDefs: ['L', 'LT', 'T', 'R'], opposingLanes: 3,
                    car: { l: 306, t: 750, r: 250 }, heavy: { l: 51, t: 165, r: 60 },
                    pGreen: 0.22, phaseSeq: 'simultaneous', G: 22, G_LT: 22, Y: 3, G_ped: 20, R1: 45, R2: 10
                })
            }
        },
        ex3_imp: {
            id: 'ex3_imp',
            name: '예제 3-개선 (북향 우회전 부가차로 35m)',
            description: '2026 편람 p.486~497: 북향 5차로(직우+우회전부가차로 1차로, 길이 35m)',
            meta: { analysisPeriod: 0.25, cycle: 100, upstreamSat: 0, phases: makeBasePhases(true) },
            approaches: {
                ...JSON.parse(JSON.stringify(EX2_BASE)),
                NB: makeApproach({
                    lanes: 5, laneDefs: ['L', 'LT', 'T', 'T', 'R'], opposingLanes: 3,
                    rightTurnAuxLanes: 1, rightTurnAuxLength: 35,
                    car: { l: 306, t: 750, r: 250 }, heavy: { l: 51, t: 165, r: 60 },
                    pGreen: 0.22, phaseSeq: 'simultaneous', G: 22, G_LT: 22, Y: 3, G_ped: 20, R1: 45, R2: 10
                })
            }
        }
    };
})();
