/**
 * ==============================================================================
 * SIGMA_SIM - 2026 KHCM 신호교차로 편람 예제형 1~5단계 상세 계산과정 렌더러
 * ==============================================================================
 * @file khcm_process_view.js
 * @description
 * - khcm_v9_core.js가 산출한 중간단계(step1~step5, sharedRightTurn, uTurn) 결과를
 *   한국도로용량편람(KHCM) 예제와 동일한 표 형태로 투명하게 표시합니다.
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
            .khcm-proc-card {
                background: rgba(15, 23, 42, 0.78);
                border: 1px solid #334155;
                border-radius: 6px;
                margin-bottom: 10px;
                overflow: hidden;
            }
            .khcm-proc-header {
                display: flex;
                justify-content: space-between;
                align-items: center;
                flex-wrap: wrap;
                gap: 8px;
                padding: 7px 10px;
                background: rgba(30, 41, 59, 0.85);
                border-bottom: 1px solid #334155;
                cursor: pointer;
                user-select: none;
            }
            .khcm-proc-header:hover {
                background: rgba(51, 65, 85, 0.65);
            }
            .khcm-proc-body {
                padding: 8px 10px;
                display: flex;
                flex-direction: column;
                gap: 9px;
            }
            .khcm-proc-step {
                border: 1px solid #1e293b;
                border-radius: 4px;
                background: rgba(2, 6, 23, 0.45);
                padding: 6px 8px;
            }
            .khcm-proc-step-title {
                display: flex;
                justify-content: space-between;
                align-items: center;
                flex-wrap: wrap;
                gap: 6px;
                font-size: 10.5px;
                font-weight: 700;
                color: #7dd3fc;
                margin-bottom: 5px;
            }
            .khcm-proc-table-wrap {
                overflow-x: auto;
            }
            .khcm-proc-table {
                width: 100%;
                border-collapse: collapse;
                font-size: 10px;
                color: #e2e8f0;
                min-width: 520px;
            }
            .khcm-proc-table th,
            .khcm-proc-table td {
                border: 1px solid #334155;
                padding: 2px 5px;
                text-align: center;
                white-space: nowrap;
            }
            .khcm-proc-table th {
                background: rgba(30, 41, 59, 0.85);
                color: #94a3b8;
                font-weight: 600;
            }
            .khcm-proc-table td.lbl {
                text-align: left;
                background: rgba(15, 23, 42, 0.7);
                color: #cbd5e1;
                font-weight: 600;
            }
            .khcm-proc-table td.hi {
                color: #38bdf8;
                font-weight: 700;
            }
            .khcm-proc-table td.warn {
                color: #f59e0b;
                font-weight: 700;
            }
            .khcm-proc-table td.bad {
                color: #f87171;
                font-weight: 700;
            }
            .khcm-proc-meta {
                display: flex;
                flex-wrap: wrap;
                gap: 4px 10px;
                font-size: 9.8px;
                color: #cbd5e1;
                margin-top: 4px;
            }
            .khcm-proc-badge {
                display: inline-block;
                padding: 1px 6px;
                border-radius: 3px;
                font-size: 9.5px;
                font-weight: 700;
            }
        `;
        document.head.appendChild(style);
    }

    function renderStep1(s1) {
        if (!s1) return '';
        const dirs = [
            { k: 'u', l: '유턴' },
            { k: 'lt', l: '좌회전' },
            { k: 'th', l: '직진' },
            { k: 'rt', l: '우회전' },
            { k: 'total', l: '합계' }
        ];
        const row = (label, obj, fn, cls) => `
            <tr>
                <td class="lbl">${label}</td>
                ${dirs.map(d => `<td class="${cls || ''}">${fn(obj ? obj[d.k] : null)}</td>`).join('')}
            </tr>
        `;
        const activeLaneNames = Array.isArray(s1.laneNames) ? s1.laneNames.filter(n => n && n !== '-') : [];

        return `
            <div class="khcm-proc-step">
                <div class="khcm-proc-step-title">
                    <span>[1단계] 교통량 보정 및 도류화·차로구성 판정</span>
                    <span style="color:#94a3b8; font-weight:normal;">도류화: <b style="color:#e2e8f0;">${s1.channelizationType || '없음'}</b> · 보정차로수 N<sub>adj</sub>=<b style="color:#38bdf8;">${s1.nAdj}</b>${s1.sSrTh > 0 ? ` · 대기공간 S<sub>SR</sub><sup>TH</sup>=<b style="color:#38bdf8;">${fmt(s1.sSrTh, 2)}대</b>` : ''}</span>
                </div>
                <div class="khcm-proc-table-wrap">
                    <table class="khcm-proc-table">
                        <thead>
                            <tr>
                                <th style="width:130px;">구분</th>
                                ${dirs.map(d => `<th>${d.l}</th>`).join('')}
                            </tr>
                        </thead>
                        <tbody>
                            ${row('승용차 (대/시)', s1.vPC, v => fmtInt(v))}
                            ${row('중차량 (대/시)', s1.vHV, v => fmtInt(v))}
                            ${row('관측 합계 V (대/시)', s1.vD, v => fmtInt(v))}
                            ${row('유량 v = V/PHF', s1.vFlowD, v => fmt(v, 1))}
                            ${row('중차량비율 P<sub>HV</sub>', s1.pHV, v => fmtPct(v))}
                            ${row('중차량보정계수 f<sub>HV</sub>', s1.fHV, v => fmt(v, 3))}
                            ${row('환산교통량 v<sub>pce</sub>', s1.vPce, v => fmt(v, 1), 'hi')}
                        </tbody>
                    </table>
                </div>
                <div class="khcm-proc-meta">
                    <span>보정 차로구성: <b style="color:#7dd3fc;">[${activeLaneNames.map((n, i) => `${i + 1}:${n}`).join(', ') || '-'}]</b></span>
                </div>
            </div>
        `;
    }

    function renderStep2(s2, s4, cycle) {
        if (!s2) return '';
        const eMLtpm = (s4 && Number.isFinite(s4.E_M_LTPM) && s4.E_M_LTPM > 0) ? fmt(s4.E_M_LTPM, 3) : '-';
        const hasOpp = s2.v_pce_O > 0 || s2.g_LTPM > 0;
        return `
            <div class="khcm-proc-step">
                <div class="khcm-proc-step-title">
                    <span>[2단계] 신호시간 및 유효진입신호시간 (단위: 초)</span>
                    <span style="color:#94a3b8; font-weight:normal;">주기 C=<b style="color:#e2e8f0;">${fmt(cycle, 1)}초</b></span>
                </div>
                <div class="khcm-proc-table-wrap">
                    <table class="khcm-proc-table">
                        <thead>
                            <tr>
                                <th>G</th>
                                <th>G<sub>LT</sub></th>
                                <th>Y</th>
                                <th>G<sub>ped</sub></th>
                                <th>R1</th>
                                <th>R2</th>
                                <th>G<sub>RT</sub></th>
                                <th>g<sub>LTOG</sub></th>
                                <th>g<sub>LTPM</sub></th>
                                <th>g<sub>THOG</sub></th>
                                <th>g<sub>RTOG</sub></th>
                                <th>g<sub>RTOR1</sub></th>
                                <th>g<sub>RTOR2</sub></th>
                            </tr>
                        </thead>
                        <tbody>
                            <tr>
                                <td>${fmt(s2.G, 1)}</td>
                                <td>${fmt(s2.G_LT, 1)}</td>
                                <td>${fmt(s2.Y, 1)}</td>
                                <td>${fmt(s2.G_ped, 1)}</td>
                                <td>${fmt(s2.R1, 1)}</td>
                                <td>${fmt(s2.R2, 1)}</td>
                                <td>${fmt(s2.G_RT, 1)}</td>
                                <td class="hi">${fmt(s2.g_LTOG, 1)}</td>
                                <td class="hi">${fmt(s2.g_LTPM, 1)}</td>
                                <td class="hi">${fmt(s2.g_THOG, 1)}</td>
                                <td class="hi">${fmt(s2.g_RTOG, 1)}</td>
                                <td class="hi">${fmt(s2.g_RTOR1, 1)}</td>
                                <td class="hi">${fmt(s2.g_RTOR2, 1)}</td>
                            </tr>
                        </tbody>
                    </table>
                </div>
                ${hasOpp ? `
                <div class="khcm-proc-meta">
                    <span>[비보호/겸용 좌회전 대향 분석]</span>
                    <span>v<sub>pce,O</sub>=<b>${fmt(s2.v_pce_O, 1)}</b></span>
                    <span>N<sub>TH,O</sub>=<b>${s2.N_TH_O}차로</b></span>
                    <span>s<sub>pce,O</sub>=<b>${fmt(s2.s_pce_O, 1)}</b></span>
                    <span>소거시간 t<sub>QC,O</sub>=<b style="color:#f59e0b;">${fmt(s2.t_QC_O, 2)}초</b></span>
                    <span>환산계수 E<sub>M</sub><sup>LTPM</sup>=<b style="color:#38bdf8;">${eMLtpm}</b></span>
                </div>` : ''}
            </div>
        `;
    }

    function renderStep3(s1, s3, sr, uTurn) {
        if (!s1 || !s3) return '';
        const activeIndices = [];
        for (let i = 0; i < 7; i++) {
            if (s1.laneNames[i] && s1.laneNames[i] !== '-') activeIndices.push(i);
        }
        const badgeStyle = s3.nonNegativityOk
            ? 'background:rgba(16,185,129,0.16); color:#6ee7b7; border:1px solid rgba(16,185,129,0.35);'
            : 'background:rgba(245,158,11,0.18); color:#fcd34d; border:1px solid rgba(245,158,11,0.4);';

        const rowsHtml = activeIndices.map(i => `
            <tr>
                <td class="lbl">${i + 1}차로 (${s1.laneNames[i]})</td>
                <td>${fmt(s3.fW[i], 3)}</td>
                <td>${s3.E_eq_LT[i] > 0 ? fmt(s3.E_eq_LT[i], 3) : '-'}</td>
                <td>${s3.E_eq_TH[i] > 0 ? fmt(s3.E_eq_TH[i], 3) : '-'}</td>
                <td>${fmt(s3.initLT[i], 1)} / ${fmt(s3.initTH[i], 1)} / ${fmt(s3.initRT[i], 1)}</td>
                <td>${fmt(s3.finalUT[i], 1)}</td>
                <td>${fmt(s3.finalLT[i], 1)}</td>
                <td>${fmt(s3.finalTH[i], 1)}</td>
                <td>${fmt(s3.finalRT[i], 1)}</td>
                <td class="hi">${fmt(s3.v_pce_lane[i], 1)}</td>
                <td>${s3.actualLaneUse[i] || '-'}</td>
                <td class="hi">${s3.laneGroups[i] || '-'}</td>
            </tr>
        `).join('');

        let srHtml = '';
        if (sr && sr.hasSharedRightTurn) {
            const iterRows = (sr.iterations || []).map(it =>
                `<tr><td>${it.step}회</td><td>${fmt(it.V_RTOG, 2)}</td><td>${fmt(it.v_TH_SR, 2)}</td></tr>`
            ).join('');
            srHtml = `
                <div style="margin-top:6px; padding:5px 7px; border:1px dashed #334155; border-radius:4px; background:rgba(15,23,42,0.5);">
                    <div style="font-size:9.8px; font-weight:700; color:#a78bfa; margin-bottom:3px;">[보조연산] 직·우 공용차로 8회 반복 수렴 및 우회전 분리</div>
                    <div style="display:flex; flex-wrap:wrap; gap:10px; align-items:flex-start;">
                        <table class="khcm-proc-table" style="min-width:210px; width:auto;">
                            <thead><tr><th>반복</th><th>V<sub>RTOG</sub></th><th>v<sub>TH,SR</sub></th></tr></thead>
                            <tbody>${iterRows}</tbody>
                        </table>
                        <div class="khcm-proc-meta" style="margin-top:0; flex-direction:column; gap:3px;">
                            <span>수렴해: V<sub>RTOG</sub>=<b>${fmt(sr.V_RTOG, 1)}</b> · v<sub>TH,SR</sub>=<b>${fmt(sr.v_TH_SR, 1)}</b> · V<sub>RTOR1</sub>=<b>${fmt(sr.V_RTOR1, 1)}</b> · V<sub>RTOR2</sub>=<b>${fmt(sr.V_RTOR2, 1)}</b></span>
                            <span>분리용량(c<sub>pce</sub>): THOG=<b>${fmt(sr.c_pce_THOG, 1)}</b> · RTOG=<b>${fmt(sr.c_pce_RTOG, 1)}</b> · RTOR1=<b>${fmt(sr.c_pce_RTOR1, 1)}</b> · RTOR2=<b>${fmt(sr.c_pce_RTOR2, 1)}</b></span>
                            <span>균일지체(d<sub>U</sub>): THOG=<b>${fmt(sr.d_U_THOG, 1)}s</b> · RTOG=<b>${fmt(sr.d_U_RTOG, 1)}s</b> · RTOR1=<b>${fmt(sr.d_U_RTOR1, 1)}s</b> · RTOR2=<b>${fmt(sr.d_U_RTOR2, 1)}s</b> · RT합=<b>${fmt(sr.d_U_RT, 1)}s</b></span>
                        </div>
                    </div>
                </div>
            `;
        }

        const hasUT = uTurn && (uTurn.g_UTOG > 0 || uTurn.g_UTOR > 0 || uTurn.g_UTPM > 0 || (uTurn.v_UT_lane || []).some(v => v > 0));
        const utHtml = hasUT ? `
            <div class="khcm-proc-meta" style="margin-top:4px;">
                <span>[보조연산 유턴]</span>
                <span>g<sub>UTOG</sub>=<b>${fmt(uTurn.g_UTOG, 1)}s</b></span>
                <span>g<sub>UTOR</sub>=<b>${fmt(uTurn.g_UTOR, 1)}s</b></span>
                <span>g<sub>UTPM</sub>=<b>${fmt(uTurn.g_UTPM, 1)}s</b></span>
                <span>S<sub>SU</sub><sup>LT</sup>=<b>${fmt(uTurn.S_SU_LT, 2)}대</b></span>
                <span>V<sub>UTOG</sub>=<b>${fmt(uTurn.V_UTOG, 1)}</b></span>
            </div>
        ` : '';

        return `
            <div class="khcm-proc-step">
                <div class="khcm-proc-step-title">
                    <span>[3단계] 차로별 수요교통량 배분 및 차로군 분류 (경사보정 f<sub>g</sub>=${fmt(s3.fG, 3)})</span>
                    <span class="khcm-proc-badge" style="${badgeStyle}">${s3.nonNegativityMsg}</span>
                </div>
                <div class="khcm-proc-table-wrap">
                    <table class="khcm-proc-table">
                        <thead>
                            <tr>
                                <th style="width:95px;">차로 (보정명)</th>
                                <th>f<sub>w,i</sub></th>
                                <th>E<sub>eq</sub><sup>LT</sup></th>
                                <th>E<sub>eq</sub><sup>TH</sup></th>
                                <th>초기해 (좌/직/우)</th>
                                <th>유턴</th>
                                <th>좌회전</th>
                                <th>직진</th>
                                <th>우회전</th>
                                <th>합계 v<sub>pce,i</sub></th>
                                <th>실질이용</th>
                                <th>차로군</th>
                            </tr>
                        </thead>
                        <tbody>${rowsHtml}</tbody>
                    </table>
                </div>
                ${srHtml}
                ${utHtml}
            </div>
        `;
    }

    function renderStep4And5(s1, s3, s4, s5, groupStats) {
        if (!s1 || !s3 || !s4 || !s5) return '';
        const activeIndices = [];
        for (let i = 0; i < 7; i++) {
            if (s1.laneNames[i] && s1.laneNames[i] !== '-') activeIndices.push(i);
        }

        const rows4 = activeIndices.map(i => {
            const xVal = s4.X_lane[i] || 0;
            const xCls = xVal >= 1.0 ? 'bad' : (xVal > 0.85 ? 'warn' : '');
            const losVal = s3.v_pce_lane[i] > 0 && root.KHCM && typeof root.KHCM.getLOS === 'function'
                ? root.KHCM.getLOS(s5.d_lane[i] || 0)
                : '-';
            return `
                <tr>
                    <td class="lbl">${i + 1}차로 (${s3.actualLaneUse[i] || s1.laneNames[i]})</td>
                    <td>${fmt(s4.f_M[i], 3)}</td>
                    <td>${fmtInt(s4.s_pce[i])}</td>
                    <td>${fmt(s4.c_pce[i], 1)}</td>
                    <td>${fmt(s4.f_HV_lane[i], 3)}</td>
                    <td>${fmt(s4.c_actual[i], 1)}</td>
                    <td class="${xCls}">${fmt(xVal, 2)}</td>
                    <td>${fmt(s4.g_eff_lane[i], 1)}</td>
                    <td>${fmt(s4.d1_lane[i], 1)}</td>
                    <td>${fmt(s5.PF_lane[i], 3)}</td>
                    <td>${fmt(s5.d2_lane[i], 1)}</td>
                    <td>${fmt(s5.d3_lane[i], 1)}</td>
                    <td class="hi">${fmt(s5.d_lane[i], 1)}</td>
                    <td>${losVal !== '-' ? `<span class="khcm-proc-badge" style="background:${getLosColor(losVal)}; color:#fff;">${losVal}</span>` : '-'}</td>
                </tr>
            `;
        }).join('');

        const lgStrip = Object.entries(groupStats || {}).map(([gName, gs]) => {
            const xGrp = gs.cSum > 0 ? (gs.vSum / gs.cSum) : 0;
            const firstIdx = gs.laneIndices[0] || 0;
            return `<span style="display:inline-block; background:rgba(56,189,248,0.08); border:1px solid rgba(56,189,248,0.3); border-radius:3px; padding:1px 6px; margin:2px 4px 0 0;">
                [${gs.laneIndices.map(n => n + 1).join(',')}차로: <b style="color:#7dd3fc;">${gName}</b>] v<sub>pce</sub>=${fmt(gs.vSum, 1)}, c<sub>pce</sub>=${fmt(gs.cSum, 1)}, X<sub>LG</sub>=${fmt(xGrp, 2)}, Q<sub>B</sub>=${fmt(gs.qBSum, 1)}, d<sub>I</sub>=${fmt(s5.d2_lane[firstIdx] || 0, 1)}s
            </span>`;
        }).join('');

        return `
            <div class="khcm-proc-step">
                <div class="khcm-proc-step-title">
                    <span>[4·5단계] 포화교통류율 · 용량 · 포화도 · 지체도(d<sub>1</sub>, PF, d<sub>2</sub>, d<sub>3</sub>) · LOS</span>
                    <span style="color:#94a3b8; font-weight:normal;">상류유입보정 I=<b style="color:#e2e8f0;">${fmt(s5.I_factor, 3)}</b> · X<sub>app</sub>=<b style="color:#38bdf8;">${fmt(s5.avgX, 2)}</b></span>
                </div>
                <div class="khcm-proc-table-wrap">
                    <table class="khcm-proc-table">
                        <thead>
                            <tr>
                                <th style="width:95px;">차로 (실질이용)</th>
                                <th>f<sub>M</sub></th>
                                <th>s<sub>pce</sub></th>
                                <th>c<sub>pce</sub></th>
                                <th>f<sub>HV,i</sub></th>
                                <th>실용량 c</th>
                                <th>포화도 X</th>
                                <th>g<sub>eff</sub></th>
                                <th>균일 d<sub>1</sub></th>
                                <th>연동 PF</th>
                                <th>증분 d<sub>2</sub></th>
                                <th>초기 d<sub>3</sub></th>
                                <th>지체 d<sub>i</sub></th>
                                <th>LOS</th>
                            </tr>
                        </thead>
                        <tbody>${rows4}</tbody>
                    </table>
                </div>
                <div class="khcm-proc-meta" style="margin-top:5px;">
                    <div style="width:100%;">${lgStrip}</div>
                    <div style="margin-top:2px;">
                        [접근로 합계] 총수요 v<sub>pce</sub>=<b>${fmt(s5.totalDemand, 1)}</b> · 총환산용량 c<sub>pce</sub>=<b>${fmt(s5.totalCapacityPce, 1)}</b> · 총실용량 c=<b>${fmt(s5.totalCapacity, 1)}</b> · 평균지체=<b style="color:${getLosColor(s5.los)};">${fmt(s5.avgDelay, 1)}초/대 (LOS ${s5.los})</b>
                    </div>
                </div>
            </div>
        `;
    }

    function renderApproachProcessCard(app, res, cycle, formatLabelFn) {
        if (!res || !res.v9) return '';
        const v9 = res.v9;
        const cardId = `khcm-proc-app-${app.id}`;
        const labelHtml = typeof formatLabelFn === 'function' ? formatLabelFn(app) : (app.name || app.id);
        const losCol = getLosColor(res.los);

        return `
            <div class="khcm-proc-card">
                <div class="khcm-proc-header" onclick="const b=document.getElementById('${cardId}'); const a=this.querySelector('.khcm-proc-arrow'); if(b){ const open=b.style.display!=='none'; b.style.display=open?'none':'flex'; if(a) a.textContent=open?'▼':'▲'; }">
                    <div style="display:flex; align-items:center; gap:8px; flex-wrap:wrap; font-size:11px; color:#f1f5f9;">
                        <span style="color:#38bdf8; font-weight:700;">${labelHtml}</span>
                        <span style="font-size:10px; color:#94a3b8;">보정 ${v9.step1 ? v9.step1.nAdj : '-'}차로 · ${v9.step1 ? (v9.step1.channelizationType || '없음') : '-'}</span>
                        <span style="font-size:10px; color:#cbd5e1;">용량 ${fmt(res.totalCapacity, 1)} 대/시 · X<sub>app</sub> ${fmt(res.xApp, 2)}</span>
                    </div>
                    <div style="display:flex; align-items:center; gap:6px;">
                        <span style="font-size:11px; font-weight:700; color:${losCol};">${fmt(res.averageDelay, 1)}초/대</span>
                        <span class="khcm-proc-badge" style="background:${losCol}; color:#fff;">LOS ${res.los}</span>
                        <span class="khcm-proc-arrow" style="color:#94a3b8; font-size:10px; margin-left:4px;">▲</span>
                    </div>
                </div>
                <div class="khcm-proc-body" id="${cardId}" style="display:flex;">
                    ${renderStep1(v9.step1)}
                    ${renderStep2(v9.step2, v9.step4, cycle)}
                    ${renderStep3(v9.step1, v9.step3, v9.sharedRightTurn, v9.uTurn)}
                    ${renderStep4And5(v9.step1, v9.step3, v9.step4, v9.step5, v9.groupStats)}
                </div>
            </div>
        `;
    }

    function renderDetailedProcessHtml(analysis, reportApproaches, formatLabelFn) {
        ensureProcessStyles();
        if (!analysis || !Array.isArray(reportApproaches) || reportApproaches.length === 0) return '';
        const firstRes = reportApproaches[0] && analysis.approaches ? analysis.approaches[reportApproaches[0].id] : null;
        const cycle = (firstRes && firstRes.params && firstRes.params.cycle)
            ? firstRes.params.cycle
            : ((analysis.v9Result && analysis.v9Result.signalPlan && analysis.v9Result.signalPlan.cycleLengthC) || 100);

        const cardsHtml = reportApproaches.map(app => {
            const res = analysis.approaches ? analysis.approaches[app.id] : null;
            return renderApproachProcessCard(app, res, cycle, formatLabelFn);
        }).join('');

        return `
            <div style="margin-top:12px; padding:9px 10px; background:rgba(0,0,0,0.22); border:1px solid #334155; border-radius:6px;">
                <div style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:8px; margin-bottom:8px;">
                    <div style="font-size:11.5px; font-weight:700; color:#38bdf8;">
                        🔍 2026 KHCM 1~5단계 상세 계산과정 (편람 예제형 중간산출 근거)
                    </div>
                    <div style="display:flex; align-items:center; gap:6px;">
                        <button type="button" class="sigma-btn" style="padding:2px 8px; font-size:10px; background:#1e293b; border:1px solid #475569; color:#cbd5e1;"
                            onclick="document.querySelectorAll('#khcm-5stage-body .khcm-proc-body').forEach(el=>el.style.display='flex'); document.querySelectorAll('#khcm-5stage-body .khcm-proc-arrow').forEach(a=>a.textContent='▲');">
                            전체 펼치기
                        </button>
                        <button type="button" class="sigma-btn" style="padding:2px 8px; font-size:10px; background:#1e293b; border:1px solid #475569; color:#cbd5e1;"
                            onclick="document.querySelectorAll('#khcm-5stage-body .khcm-proc-body').forEach(el=>el.style.display='none'); document.querySelectorAll('#khcm-5stage-body .khcm-proc-arrow').forEach(a=>a.textContent='▼');">
                            전체 접기
                        </button>
                        <button type="button" class="sigma-btn" style="padding:2px 8px; font-size:10px; background:#1e293b; border:1px solid #475569; color:#cbd5e1;"
                            onclick="const el=document.getElementById('khcm-5stage-body'); if(el){ const show=el.style.display==='none'; el.style.display=show?'block':'none'; this.textContent=show?'접기 ▲':'상세 과정 펼치기 ▼'; }">
                            접기 ▲
                        </button>
                    </div>
                </div>
                <div id="khcm-5stage-body" style="display:block;">
                    ${cardsHtml}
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
