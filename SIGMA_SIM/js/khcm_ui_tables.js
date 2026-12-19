/**
 * ==============================================================================
 * SIGMA_SIM - KHCM 2026 UI Tables & Report Renderer Module
 * ==============================================================================
 * @file khcm_ui_tables.js
 * @description
 * - 도로조건 / 교통조건 / 신호조건 / 신호시간 / 분석시간 바 / 종합 분석 리포트 렌더링
 * - khcm_analysis.js(코어 상태·동기화)로부터 단일 책임 원칙에 따라 분리된 UI 모듈
 * ==============================================================================
 */
(function () {
    'use strict';

    window.KHCM = window.KHCM || {};
    const KHCM = window.KHCM;

    function getInternal() {
        return KHCM._internal || {};
    }

    function getOptDirActive(jid, dirId) {
        const fn = getInternal().getOptDirActive;
        return typeof fn === 'function' ? fn(jid, dirId) : false;
    }

    function resolveSignalContextForHour(j, hour, explicitDayIdx) {
        const fn = getInternal().resolveSignalContextForHour;
        return typeof fn === 'function' ? fn(j, hour, explicitDayIdx) : null;
    }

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
            <div style="margin-top:10px; padding:10px; background:rgba(0,0,0,0.22); border:1px solid #334155; border-radius:5px; font-size:10.5px; color:#94a3b8;">
                상세 계산과정 모듈(<code>khcm_process_view.js</code>)을 불러오지 못했습니다.
            </div>
        `;
        return html;
    };

    window.KHCM = KHCM;
})();
