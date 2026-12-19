/**
 * ==============================================================================
 * SIGMA_SIM - 2026 KHCM 신호교차로 편람 예제형 1~5단계 상세 계산과정 렌더러
 * ==============================================================================
 * @file khcm_process_view.js
 * @description
 * - 입력 테이블(도로·교통·신호조건)과 동일한 [단계별 → 북·동·남·서 방향 열] 구조로
 *   khcm_v9_core.js의 중간단계(step1~step5, sharedRightTurn, uTurn) 결과를 표시합니다.
 */
(function (root) {
    'use strict';

    function fmt(v, digits = 1) {
        if (v === null || v === undefined || !Number.isFinite(Number(v))) return '-';
        return Number(v).toFixed(digits);
    }

    function fmtInt(v) {
        if (v === null || v === undefined || !Number.isFinite(Number(v))) return '-';
        return Math.round(Number(v)).toLocaleString();
    }

    function fmtPct(v) {
        if (v === null || v === undefined || !Number.isFinite(Number(v))) return '-';
        return (Number(v) * 100).toFixed(1) + '%';
    }

    function getLosColor(los) {
        if (root.KHCM && typeof root.KHCM.getLOSColor === 'function') {
            return root.KHCM.getLOSColor(los);
        }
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
    }

    function ensureProcessStyles() {
        if (typeof document === 'undefined' || document.getElementById('khcm-process-styles')) return;
        const style = document.createElement('style');
        style.id = 'khcm-process-styles';
        style.textContent = `
            .khcm-proc-stage {
                background: rgba(15, 23, 42, 0.78);
                border: 1px solid #334155;
                border-radius: 6px;
                margin-bottom: 10px;
                overflow: hidden;
            }
            .khcm-proc-stage-hdr {
                display: flex;
                justify-content: space-between;
                align-items: center;
                flex-wrap: wrap;
                gap: 8px;
                padding: 6px 10px;
                background: rgba(30, 41, 59, 0.88);
                border-bottom: 1px solid #334155;
                cursor: pointer;
                user-select: none;
            }
            .khcm-proc-stage-hdr:hover {
                background: rgba(51, 65, 85, 0.7);
            }
            .khcm-proc-stage-body {
                padding: 6px;
                overflow-x: auto;
            }
            .khcm-proc-grid {
                width: 100%;
                min-width: 920px;
                border-collapse: collapse;
                font-size: 10px;
                color: #e2e8f0;
                table-layout: fixed;
            }
            .khcm-proc-grid.is-expanded-8 {
                width: 1620px;
                min-width: 1620px;
            }
            .khcm-proc-grid th,
            .khcm-proc-grid td {
                border: 1px solid #334155;
                padding: 4px;
                vertical-align: top;
                text-align: center;
            }
            .khcm-proc-grid thead th {
                background: rgba(0, 0, 0, 0.35);
                color: #38bdf8;
                font-size: 11px;
                font-weight: 700;
                padding: 5px 4px;
            }
            .khcm-proc-grid thead th.col-lbl {
                width: 112px;
                color: #94a3b8;
                font-size: 10.5px;
            }
            .khcm-proc-grid td.row-lbl {
                background: rgba(0, 0, 0, 0.28);
                color: #cbd5e1;
                font-weight: 600;
                text-align: left;
                vertical-align: middle;
                padding: 4px 7px;
                font-size: 10px;
            }
            .khcm-proc-mini {
                width: 100%;
                border-collapse: collapse;
                font-size: 9.5px;
                color: #e2e8f0;
            }
            .khcm-proc-mini th,
            .khcm-proc-mini td {
                border: 1px solid #263449;
                padding: 1.5px 2px;
                text-align: center;
                vertical-align: middle;
                white-space: nowrap;
            }
            .khcm-proc-mini th {
                background: rgba(30, 41, 59, 0.75);
                color: #94a3b8;
                font-weight: 600;
            }
            .khcm-proc-mini td.lbl {
                text-align: left;
                color: #cbd5e1;
                background: rgba(15, 23, 42, 0.55);
                padding-left: 3px;
                font-weight: 600;
            }
            .khcm-proc-mini td.hi {
                color: #38bdf8;
                font-weight: 700;
            }
            .khcm-proc-mini td.warn {
                color: #f59e0b;
                font-weight: 700;
            }
            .khcm-proc-mini td.bad {
                color: #f87171;
                font-weight: 700;
            }
            .khcm-proc-badge {
                display: inline-block;
                padding: 1px 5px;
                border-radius: 3px;
                font-size: 9.2px;
                font-weight: 700;
            }
            .khcm-proc-note {
                font-size: 9.3px;
                color: #94a3b8;
                line-height: 1.4;
                text-align: left;
                padding: 2px 3px;
            }
        `;
        document.head.appendChild(style);
    }

    function buildHeader(approaches, formatLabelFn) {
        return `
            <thead>
                <tr>
                    <th class="col-lbl">구분</th>
                    ${approaches.map(app => {
                        const lbl = typeof formatLabelFn === 'function' ? formatLabelFn(app) : (app.name || app.id);
                        return `<th>${lbl}</th>`;
                    }).join('')}
                </tr>
            </thead>
        `;
    }

    function getGridClass(approaches) {
        return approaches.length > 4 ? 'khcm-proc-grid is-expanded-8' : 'khcm-proc-grid';
    }

    function getActiveLaneIndices(s1) {
        const idxs = [];
        if (!s1 || !Array.isArray(s1.laneNames)) return idxs;
        for (let i = 0; i < 7; i++) {
            if (s1.laneNames[i] && s1.laneNames[i] !== '-') idxs.push(i);
        }
        return idxs;
    }

    function renderStageWrapper(stageId, title, rightHint, tableHtml) {
        return `
            <div class="khcm-proc-stage">
                <div class="khcm-proc-stage-hdr" onclick="const b=document.getElementById('${stageId}'); const a=this.querySelector('.khcm-proc-arrow'); if(b){ const open=b.style.display!=='none'; b.style.display=open?'none':'block'; if(a) a.textContent=open?'▼':'▲'; }">
                    <div style="font-size:11px; font-weight:700; color:#7dd3fc;">${title}</div>
                    <div style="display:flex; align-items:center; gap:8px; font-size:10px; color:#94a3b8;">
                        <span>${rightHint || ''}</span>
                        <span class="khcm-proc-arrow" style="font-size:10px;">▲</span>
                    </div>
                </div>
                <div class="khcm-proc-stage-body custom-scroll" id="${stageId}" style="display:block;">
                    ${tableHtml}
                </div>
            </div>
        `;
    }

    function renderStage1(approaches, analysis, formatLabelFn) {
        const dirs = [
            { k: 'u', l: '유' },
            { k: 'lt', l: '좌' },
            { k: 'th', l: '직' },
            { k: 'rt', l: '우' },
            { k: 'total', l: '계' }
        ];
        const getS1 = (app) => {
            const r = analysis.approaches && analysis.approaches[app.id];
            return (r && r.v9 && r.v9.step1) || null;
        };

        const bodyHtml = `
            <table class="${getGridClass(approaches)}">
                ${buildHeader(approaches, formatLabelFn)}
                <tbody>
                    <tr>
                        <td class="row-lbl">도류화 · 차로수</td>
                        ${approaches.map(app => {
                            const s1 = getS1(app);
                            if (!s1) return '<td>-</td>';
                            return `<td style="vertical-align:middle;">
                                <b style="color:#e2e8f0;">${s1.channelizationType || '없음'}</b> · N<sub>adj</sub>=<b style="color:#38bdf8;">${s1.nAdj}</b>
                                ${s1.sSrTh > 0 ? `<br><span style="font-size:9.3px; color:#94a3b8;">대기공간 S<sub>SR</sub><sup>TH</sup>=${fmt(s1.sSrTh, 2)}대</span>` : ''}
                            </td>`;
                        }).join('')}
                    </tr>
                    <tr>
                        <td class="row-lbl">보정 차로구성</td>
                        ${approaches.map(app => {
                            const s1 = getS1(app);
                            const names = s1 ? s1.laneNames.filter(n => n && n !== '-') : [];
                            return `<td style="vertical-align:middle; color:#7dd3fc; font-weight:600; font-size:9.8px;">
                                ${names.length ? names.map((n, i) => `${i + 1}:${n}`).join(' · ') : '-'}
                            </td>`;
                        }).join('')}
                    </tr>
                    <tr>
                        <td class="row-lbl">교통량 보정<br><span style="font-size:9px; color:#94a3b8; font-weight:normal;">(V, v/PHF, P<sub>HV</sub>, f<sub>HV</sub>, v<sub>pce</sub>)</span></td>
                        ${approaches.map(app => {
                            const s1 = getS1(app);
                            if (!s1) return '<td>-</td>';
                            const mkRow = (lbl, obj, fn, cls) => `
                                <tr>
                                    <td class="lbl">${lbl}</td>
                                    ${dirs.map(d => `<td class="${cls || ''}">${fn(obj ? obj[d.k] : null)}</td>`).join('')}
                                </tr>
                            `;
                            return `
                                <td>
                                    <table class="khcm-proc-mini">
                                        <thead><tr><th>구분</th>${dirs.map(d => `<th>${d.l}</th>`).join('')}</tr></thead>
                                        <tbody>
                                            ${mkRow('승용', s1.vPC, fmtInt)}
                                            ${mkRow('중차', s1.vHV, fmtInt)}
                                            ${mkRow('합계 V', s1.vD, fmtInt)}
                                            ${mkRow('유량 v', s1.vFlowD, v => fmt(v, 1))}
                                            ${mkRow('P<sub>HV</sub>', s1.pHV, fmtPct)}
                                            ${mkRow('f<sub>HV</sub>', s1.fHV, v => fmt(v, 3))}
                                            ${mkRow('v<sub>pce</sub>', s1.vPce, v => fmt(v, 1), 'hi')}
                                        </tbody>
                                    </table>
                                </td>
                            `;
                        }).join('')}
                    </tr>
                </tbody>
            </table>
        `;
        return renderStageWrapper('khcm-proc-stage-1', '[1단계] 교통량 보정 및 도류화·차로구성 판정', '북 → 동 → 남 → 서', bodyHtml);
    }

    function renderStage2(approaches, analysis, cycle, formatLabelFn) {
        const getV9 = (app) => {
            const r = analysis.approaches && analysis.approaches[app.id];
            return (r && r.v9) || null;
        };

        const bodyHtml = `
            <table class="${getGridClass(approaches)}">
                ${buildHeader(approaches, formatLabelFn)}
                <tbody>
                    <tr>
                        <td class="row-lbl">신호시간 (초)<br><span style="font-size:9px; color:#94a3b8; font-weight:normal;">(G, G<sub>LT</sub>, Y, G<sub>ped</sub>, R1, R2, G<sub>RT</sub>)</span></td>
                        ${approaches.map(app => {
                            const v9 = getV9(app);
                            const s2 = v9 && v9.step2;
                            if (!s2) return '<td>-</td>';
                            return `
                                <td>
                                    <table class="khcm-proc-mini">
                                        <thead><tr><th>G</th><th>G<sub>LT</sub></th><th>Y</th><th>G<sub>p</sub></th><th>R1</th><th>R2</th><th>G<sub>RT</sub></th></tr></thead>
                                        <tbody>
                                            <tr>
                                                <td>${fmt(s2.G, 1)}</td>
                                                <td>${fmt(s2.G_LT, 1)}</td>
                                                <td>${fmt(s2.Y, 1)}</td>
                                                <td>${fmt(s2.G_ped, 1)}</td>
                                                <td>${fmt(s2.R1, 1)}</td>
                                                <td>${fmt(s2.R2, 1)}</td>
                                                <td>${fmt(s2.G_RT, 1)}</td>
                                            </tr>
                                        </tbody>
                                    </table>
                                </td>
                            `;
                        }).join('')}
                    </tr>
                    <tr>
                        <td class="row-lbl">유효진입시간 (초)<br><span style="font-size:9px; color:#94a3b8; font-weight:normal;">(g<sub>LTOG</sub>, g<sub>LTPM</sub>, g<sub>THOG</sub>, g<sub>RT</sub>)</span></td>
                        ${approaches.map(app => {
                            const v9 = getV9(app);
                            const s2 = v9 && v9.step2;
                            if (!s2) return '<td>-</td>';
                            return `
                                <td>
                                    <table class="khcm-proc-mini">
                                        <thead><tr><th>LTOG</th><th>LTPM</th><th>THOG</th><th>RTOG</th><th>RTOR1</th><th>RTOR2</th></tr></thead>
                                        <tbody>
                                            <tr>
                                                <td class="hi">${fmt(s2.g_LTOG, 1)}</td>
                                                <td class="hi">${fmt(s2.g_LTPM, 1)}</td>
                                                <td class="hi">${fmt(s2.g_THOG, 1)}</td>
                                                <td class="hi">${fmt(s2.g_RTOG, 1)}</td>
                                                <td class="hi">${fmt(s2.g_RTOR1, 1)}</td>
                                                <td class="hi">${fmt(s2.g_RTOR2, 1)}</td>
                                            </tr>
                                        </tbody>
                                    </table>
                                </td>
                            `;
                        }).join('')}
                    </tr>
                    <tr>
                        <td class="row-lbl">대향 / 비보호<br><span style="font-size:9px; color:#94a3b8; font-weight:normal;">(t<sub>QC,O</sub>, E<sub>M</sub><sup>LTPM</sup>)</span></td>
                        ${approaches.map(app => {
                            const v9 = getV9(app);
                            const s2 = v9 && v9.step2;
                            const s4 = v9 && v9.step4;
                            if (!s2 || (s2.v_pce_O <= 0 && s2.g_LTPM <= 0)) {
                                return '<td style="vertical-align:middle; color:#64748b;">해당없음</td>';
                            }
                            const eMLtpm = (s4 && Number.isFinite(s4.E_M_LTPM) && s4.E_M_LTPM > 0) ? fmt(s4.E_M_LTPM, 3) : '-';
                            return `<td class="khcm-proc-note" style="vertical-align:middle; text-align:center;">
                                v<sub>pce,O</sub>=<b>${fmt(s2.v_pce_O, 1)}</b> · N<sub>TH,O</sub>=<b>${s2.N_TH_O}</b> · s<sub>O</sub>=<b>${fmt(s2.s_pce_O, 0)}</b><br>
                                소거 t<sub>QC,O</sub>=<b style="color:#f59e0b;">${fmt(s2.t_QC_O, 2)}s</b> · E<sub>M</sub>=<b style="color:#38bdf8;">${eMLtpm}</b>
                            </td>`;
                        }).join('')}
                    </tr>
                </tbody>
            </table>
        `;
        return renderStageWrapper('khcm-proc-stage-2', '[2단계] 신호시간 및 유효진입신호시간', `주기 C = ${fmt(cycle, 1)}초`, bodyHtml);
    }

    function renderStage3(approaches, analysis, formatLabelFn) {
        const getV9 = (app) => {
            const r = analysis.approaches && analysis.approaches[app.id];
            return (r && r.v9) || null;
        };

        const bodyHtml = `
            <table class="${getGridClass(approaches)}">
                ${buildHeader(approaches, formatLabelFn)}
                <tbody>
                    <tr>
                        <td class="row-lbl">보정계수 · 판정</td>
                        ${approaches.map(app => {
                            const v9 = getV9(app);
                            const s3 = v9 && v9.step3;
                            if (!s3) return '<td>-</td>';
                            const bStyle = s3.nonNegativityOk
                                ? 'background:rgba(16,185,129,0.16); color:#6ee7b7; border:1px solid rgba(16,185,129,0.35);'
                                : 'background:rgba(245,158,11,0.18); color:#fcd34d; border:1px solid rgba(245,158,11,0.4);';
                            return `<td style="vertical-align:middle;">
                                f<sub>g</sub>=<b>${fmt(s3.fG, 3)}</b>
                                <div style="margin-top:2px;"><span class="khcm-proc-badge" style="${bStyle}">${s3.nonNegativityMsg}</span></div>
                            </td>`;
                        }).join('')}
                    </tr>
                    <tr>
                        <td class="row-lbl">차로별 배분 및<br>차로군 분류</td>
                        ${approaches.map(app => {
                            const v9 = getV9(app);
                            if (!v9 || !v9.step1 || !v9.step3) return '<td>-</td>';
                            const s1 = v9.step1;
                            const s3 = v9.step3;
                            const idxs = getActiveLaneIndices(s1);
                            const rows = idxs.map(i => `
                                <tr>
                                    <td class="lbl">${i + 1}:${s1.laneNames[i]}</td>
                                    <td>${fmt(s3.fW[i], 2)}</td>
                                    <td>${s3.E_eq_LT[i] > 0 ? fmt(s3.E_eq_LT[i], 2) : '-'}</td>
                                    <td>${fmt(s3.finalLT[i], 0)}/${fmt(s3.finalTH[i], 0)}/${fmt(s3.finalRT[i], 0)}</td>
                                    <td class="hi">${fmt(s3.v_pce_lane[i], 1)}</td>
                                    <td class="hi">${s3.laneGroups[i] || '-'}</td>
                                </tr>
                            `).join('');
                            return `
                                <td>
                                    <table class="khcm-proc-mini">
                                        <thead><tr><th>차로</th><th>f<sub>w</sub></th><th>E<sub>LT</sub></th><th>좌/직/우</th><th>v<sub>pce</sub></th><th>차로군</th></tr></thead>
                                        <tbody>${rows}</tbody>
                                    </table>
                                </td>
                            `;
                        }).join('')}
                    </tr>
                    <tr>
                        <td class="row-lbl">직·우 공용차로<br><span style="font-size:9px; color:#94a3b8; font-weight:normal;">(8회 반복수렴)</span></td>
                        ${approaches.map(app => {
                            const v9 = getV9(app);
                            const sr = v9 && v9.sharedRightTurn;
                            if (!sr || !sr.hasSharedRightTurn) {
                                return '<td style="vertical-align:middle; color:#64748b;">해당없음</td>';
                            }
                            const itRows = (sr.iterations || []).map(it =>
                                `<tr><td>${it.step}</td><td>${fmt(it.V_RTOG, 1)}</td><td>${fmt(it.v_TH_SR, 1)}</td></tr>`
                            ).join('');
                            return `
                                <td>
                                    <table class="khcm-proc-mini">
                                        <thead><tr><th>회</th><th>V<sub>RTOG</sub></th><th>v<sub>TH,SR</sub></th></tr></thead>
                                        <tbody>${itRows}</tbody>
                                    </table>
                                    <div class="khcm-proc-note" style="margin-top:2px;">
                                        RTOG=<b>${fmt(sr.V_RTOG, 1)}</b> · RTOR1=<b>${fmt(sr.V_RTOR1, 1)}</b> · RTOR2=<b>${fmt(sr.V_RTOR2, 1)}</b><br>
                                        c: THOG=<b>${fmt(sr.c_pce_THOG, 0)}</b>, RT계=<b>${fmt((sr.c_pce_RTOG || 0) + (sr.c_pce_RTOR1 || 0) + (sr.c_pce_RTOR2 || 0), 0)}</b><br>
                                        d<sub>U</sub>: TH=<b>${fmt(sr.d_U_THOG, 1)}s</b>, RT=<b>${fmt(sr.d_U_RT, 1)}s</b>
                                    </div>
                                </td>
                            `;
                        }).join('')}
                    </tr>
                    <tr>
                        <td class="row-lbl">유턴 보조연산</td>
                        ${approaches.map(app => {
                            const v9 = getV9(app);
                            const ut = v9 && v9.uTurn;
                            const hasUT = ut && (ut.g_UTOG > 0 || ut.g_UTOR > 0 || ut.g_UTPM > 0 || (ut.v_UT_lane || []).some(v => v > 0));
                            if (!hasUT) return '<td style="vertical-align:middle; color:#64748b;">해당없음</td>';
                            return `<td class="khcm-proc-note" style="vertical-align:middle; text-align:center;">
                                g<sub>UTOG</sub>=<b>${fmt(ut.g_UTOG, 1)}</b> · g<sub>UTOR</sub>=<b>${fmt(ut.g_UTOR, 1)}</b> · g<sub>UTPM</sub>=<b>${fmt(ut.g_UTPM, 1)}</b><br>
                                S<sub>SU</sub><sup>LT</sup>=<b>${fmt(ut.S_SU_LT, 2)}대</b> · V<sub>UTOG</sub>=<b>${fmt(ut.V_UTOG, 1)}</b>
                            </td>`;
                        }).join('')}
                    </tr>
                </tbody>
            </table>
        `;
        return renderStageWrapper('khcm-proc-stage-3', '[3단계] 차로별 수요교통량 배분 및 차로군 분류', '비음조건 · 공용차로 수렴', bodyHtml);
    }

    function renderStage4And5(approaches, analysis, formatLabelFn) {
        const getR = (app) => (analysis.approaches && analysis.approaches[app.id]) || null;

        const bodyHtml = `
            <table class="${getGridClass(approaches)}">
                ${buildHeader(approaches, formatLabelFn)}
                <tbody>
                    <tr>
                        <td class="row-lbl">4단계<br>포화류율·용량<br>균일지체(d<sub>1</sub>)</td>
                        ${approaches.map(app => {
                            const r = getR(app);
                            const v9 = r && r.v9;
                            if (!v9 || !v9.step1 || !v9.step3 || !v9.step4) return '<td>-</td>';
                            const s1 = v9.step1;
                            const s3 = v9.step3;
                            const s4 = v9.step4;
                            const idxs = getActiveLaneIndices(s1);
                            const rows = idxs.map(i => {
                                const xVal = s4.X_lane[i] || 0;
                                const xCls = xVal >= 1.0 ? 'bad' : (xVal > 0.85 ? 'warn' : '');
                                return `
                                    <tr>
                                        <td class="lbl">${i + 1}:${s3.actualLaneUse[i] || s1.laneNames[i]}</td>
                                        <td>${fmt(s4.f_M[i], 2)}</td>
                                        <td>${fmtInt(s4.s_pce[i])}</td>
                                        <td>${fmt(s4.c_pce[i], 0)}</td>
                                        <td>${fmt(s4.c_actual[i], 0)}</td>
                                        <td class="${xCls}">${fmt(xVal, 2)}</td>
                                        <td>${fmt(s4.d1_lane[i], 1)}</td>
                                    </tr>
                                `;
                            }).join('');
                            return `
                                <td>
                                    <table class="khcm-proc-mini">
                                        <thead><tr><th>차로</th><th>f<sub>M</sub></th><th>s</th><th>c<sub>pce</sub></th><th>c</th><th>X</th><th>d<sub>1</sub></th></tr></thead>
                                        <tbody>${rows}</tbody>
                                    </table>
                                </td>
                            `;
                        }).join('')}
                    </tr>
                    <tr>
                        <td class="row-lbl">5단계<br>지체(PF,d<sub>2</sub>,d<sub>3</sub>)<br>및 LOS</td>
                        ${approaches.map(app => {
                            const r = getR(app);
                            const v9 = r && r.v9;
                            if (!v9 || !v9.step1 || !v9.step3 || !v9.step5) return '<td>-</td>';
                            const s1 = v9.step1;
                            const s3 = v9.step3;
                            const s5 = v9.step5;
                            const idxs = getActiveLaneIndices(s1);
                            const rows = idxs.map(i => {
                                const losVal = s3.v_pce_lane[i] > 0 && root.KHCM && typeof root.KHCM.getLOS === 'function'
                                    ? root.KHCM.getLOS(s5.d_lane[i] || 0)
                                    : '-';
                                return `
                                    <tr>
                                        <td class="lbl">${i + 1}:${s3.actualLaneUse[i] || s1.laneNames[i]}</td>
                                        <td>${fmt(s5.PF_lane[i], 2)}</td>
                                        <td>${fmt(s5.d2_lane[i], 1)}</td>
                                        <td>${fmt(s5.d3_lane[i], 1)}</td>
                                        <td class="hi">${fmt(s5.d_lane[i], 1)}</td>
                                        <td>${losVal !== '-' ? `<span class="khcm-proc-badge" style="background:${getLosColor(losVal)}; color:#fff;">${losVal}</span>` : '-'}</td>
                                    </tr>
                                `;
                            }).join('');
                            return `
                                <td>
                                    <table class="khcm-proc-mini">
                                        <thead><tr><th>차로</th><th>PF</th><th>d<sub>2</sub></th><th>d<sub>3</sub></th><th>d<sub>i</sub></th><th>LOS</th></tr></thead>
                                        <tbody>${rows}</tbody>
                                    </table>
                                </td>
                            `;
                        }).join('')}
                    </tr>
                    <tr>
                        <td class="row-lbl">차로군 집계</td>
                        ${approaches.map(app => {
                            const r = getR(app);
                            const v9 = r && r.v9;
                            const gsMap = (v9 && v9.groupStats) || {};
                            const s5 = v9 && v9.step5;
                            const entries = Object.entries(gsMap);
                            if (!entries.length) return '<td>-</td>';
                            return `<td class="khcm-proc-note">
                                ${entries.map(([gName, gs]) => {
                                    const xGrp = gs.cSum > 0 ? (gs.vSum / gs.cSum) : 0;
                                    const firstIdx = gs.laneIndices[0] || 0;
                                    return `<div>[${gs.laneIndices.map(n => n + 1).join(',')}:<b style="color:#7dd3fc;">${gName}</b>] X=${fmt(xGrp, 2)} · d<sub>I</sub>=${fmt(s5 ? s5.d2_lane[firstIdx] : 0, 1)}s</div>`;
                                }).join('')}
                            </td>`;
                        }).join('')}
                    </tr>
                    <tr>
                        <td class="row-lbl">접근로 종합</td>
                        ${approaches.map(app => {
                            const r = getR(app);
                            const v9 = r && r.v9;
                            const s5 = v9 && v9.step5;
                            if (!r || !s5) return '<td>-</td>';
                            const losCol = getLosColor(s5.los);
                            return `<td style="vertical-align:middle; line-height:1.45;">
                                <div style="font-size:9.5px; color:#cbd5e1;">I=${fmt(s5.I_factor, 3)} · X<sub>app</sub>=${fmt(s5.avgX, 2)}</div>
                                <div style="font-size:9.5px; color:#94a3b8;">수요 ${fmt(s5.totalDemand, 0)} / 용량 ${fmt(s5.totalCapacity, 0)}</div>
                                <div style="margin-top:2px;">
                                    <b style="color:${losCol}; font-size:11px;">${fmt(s5.avgDelay, 1)}초/대</b>
                                    <span class="khcm-proc-badge" style="background:${losCol}; color:#fff; margin-left:4px;">LOS ${s5.los}</span>
                                </div>
                            </td>`;
                        }).join('')}
                    </tr>
                </tbody>
            </table>
        `;
        return renderStageWrapper('khcm-proc-stage-45', '[4·5단계] 포화교통류율 · 용량 · 포화도 · 지체도 · LOS', '상류보정(I) · 차로군 집계 포함', bodyHtml);
    }

    function renderDetailedProcessHtml(analysis, reportApproaches, formatLabelFn) {
        ensureProcessStyles();
        if (!analysis || !Array.isArray(reportApproaches) || reportApproaches.length === 0) return '';
        const firstRes = reportApproaches[0] && analysis.approaches ? analysis.approaches[reportApproaches[0].id] : null;
        const cycle = (firstRes && firstRes.params && firstRes.params.cycle)
            ? firstRes.params.cycle
            : ((analysis.v9Result && analysis.v9Result.signalPlan && analysis.v9Result.signalPlan.cycleLengthC) || 100);

        return `
            <div style="margin-top:12px; padding:9px 10px; background:rgba(0,0,0,0.22); border:1px solid #334155; border-radius:6px;">
                <div style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:8px; margin-bottom:8px;">
                    <div style="font-size:11.5px; font-weight:700; color:#38bdf8;">
                        🔍 2026 KHCM 1~5단계 상세 계산과정 (단계별 · 북동남서 방향별 비교)
                    </div>
                    <div style="display:flex; align-items:center; gap:6px;">
                        <button type="button" class="sigma-btn" style="padding:2px 8px; font-size:10px; background:#1e293b; border:1px solid #475569; color:#cbd5e1;"
                            onclick="document.querySelectorAll('#khcm-5stage-body .khcm-proc-stage-body').forEach(el=>el.style.display='block'); document.querySelectorAll('#khcm-5stage-body .khcm-proc-arrow').forEach(a=>a.textContent='▲');">
                            전체 펼치기
                        </button>
                        <button type="button" class="sigma-btn" style="padding:2px 8px; font-size:10px; background:#1e293b; border:1px solid #475569; color:#cbd5e1;"
                            onclick="document.querySelectorAll('#khcm-5stage-body .khcm-proc-stage-body').forEach(el=>el.style.display='none'); document.querySelectorAll('#khcm-5stage-body .khcm-proc-arrow').forEach(a=>a.textContent='▼');">
                            전체 접기
                        </button>
                        <button type="button" class="sigma-btn" style="padding:2px 8px; font-size:10px; background:#1e293b; border:1px solid #475569; color:#cbd5e1;"
                            onclick="const el=document.getElementById('khcm-5stage-body'); if(el){ const show=el.style.display==='none'; el.style.display=show?'block':'none'; this.textContent=show?'접기 ▲':'상세 과정 펼치기 ▼'; }">
                            접기 ▲
                        </button>
                    </div>
                </div>
                <div id="khcm-5stage-body" style="display:block;">
                    ${renderStage1(reportApproaches, analysis, formatLabelFn)}
                    ${renderStage2(reportApproaches, analysis, cycle, formatLabelFn)}
                    ${renderStage3(reportApproaches, analysis, formatLabelFn)}
                    ${renderStage4And5(reportApproaches, analysis, formatLabelFn)}
                </div>
            </div>
        `;
    }

    const api = {
        renderDetailedProcessHtml
    };

    root.KHCM_PROCESS_VIEW = api;
    if (typeof module !== 'undefined' && module.exports) {
        module.exports = api;
    }
})(typeof window !== 'undefined' ? window : globalThis);
