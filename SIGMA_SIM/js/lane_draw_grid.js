/**
 * SIGMA_SIM - Interactive Table-Draw Lane Movement Matrix
 * (표그리기 방식 7x4 차로 진행방향 입력 공통 모듈)
 *
 * 운영통계(junction_optimizer.js)와 도로조건(khcm_analysis.js)이 동일한
 * 호버 미리보기(표그리기) + 클릭 일괄 채우기 + 드래그 페인팅 인터페이스를 공유합니다.
 */
(function () {
    'use strict';

    const DEFAULT_ROW_LABELS = [
        { key: 'u', label: '유' },
        { key: 'l', label: '좌' },
        { key: 't', label: '직' },
        { key: 'r', label: '우' }
    ];

    const registries = Object.create(null);
    let dragState = null;
    let listenersInstalled = false;
    let lastPointerDoneTs = 0;

    function injectStyles() {
        if (typeof document === 'undefined' || !document.head) return;
        if (document.getElementById('sigma-lane-draw-styles')) return;
        const style = document.createElement('style');
        style.id = 'sigma-lane-draw-styles';
        style.textContent = `
            .lane-draw-table {
                width: 100%;
                table-layout: fixed;
                border-collapse: collapse;
                font-size: 9.5px;
                user-select: none;
                -webkit-user-select: none;
            }
            .lane-draw-table th,
            .lane-draw-table td {
                border: 1px solid #3f4b5b;
                padding: 1px;
                text-align: center;
                vertical-align: middle;
            }
            .lane-draw-table th {
                background: rgba(255, 255, 255, 0.04);
                color: #94a3b8;
                font-weight: 700;
                font-size: 9.5px;
                height: 15px;
                line-height: 13px;
            }
            .lane-draw-row-label {
                width: 14px;
                font-weight: 800;
                font-size: 9.5px;
                color: #38bdf8;
                background: rgba(15, 23, 42, 0.55);
            }
            .lane-draw-cell {
                width: 100%;
                min-width: 0;
                max-width: 20px;
                height: 14px;
                margin: 0 auto;
                box-sizing: border-box;
                border-radius: 2px;
                border: 1px solid #475569;
                background: #1e293b;
                color: transparent;
                font-size: 9.5px;
                font-weight: 900;
                line-height: 12px;
                display: flex;
                align-items: center;
                justify-content: center;
                cursor: crosshair;
                transition: background-color 0.08s ease, border-color 0.08s ease, transform 0.08s ease, box-shadow 0.08s ease;
            }
            .lane-draw-cell.is-active {
                background: linear-gradient(135deg, #0ea5e9, #0284c7);
                border-color: #7dd3fc;
                color: #ffffff;
                box-shadow: inset 0 0 0 1px rgba(255,255,255,0.18);
            }
            .lane-draw-cell.is-preview-add {
                background: rgba(56, 189, 248, 0.42);
                border-color: #38bdf8;
                color: #e0f2fe;
                box-shadow: 0 0 6px rgba(56, 189, 248, 0.45);
                transform: scale(1.04);
            }
            .lane-draw-cell.is-preview-remove {
                background: rgba(244, 63, 94, 0.35);
                border-color: #fb7185;
                color: #ffe4e6;
                box-shadow: 0 0 5px rgba(244, 63, 94, 0.35);
            }
            .lane-draw-cell.is-disabled {
                opacity: 0.3;
                cursor: not-allowed;
                pointer-events: none;
            }
        `;
        document.head.appendChild(style);
    }

    const MOV_KEYS = ['u', 'l', 't', 'r'];

    /** Compute lane index span affected on hover/click when adding or removing a movement cell. */
    function computeHoverSpanCols(movements, movKey, targetLaneIdx) {
        const current = movements && movements[targetLaneIdx];
        if (current && current[movKey]) {
            const cols = [targetLaneIdx];
            const len = Array.isArray(movements) ? movements.length : 0;
            for (let k = targetLaneIdx + 1; k < len; k++) {
                const m = movements[k];
                if (m && m[movKey]) cols.push(k);
            }
            return cols;
        }
        const cols = [targetLaneIdx];
        for (let k = targetLaneIdx - 1; k >= 0; k--) {
            const m = movements && movements[k];
            const hasAny = m && (m.u || m.l || m.t || m.r);
            if (hasAny) break;
            cols.unshift(k);
        }
        return cols;
    }

    /** Build batch of uncheck operations when unchecking an active cell; cascades to higher lanes. */
    function computeRemoveChanges(movements, movKey, targetLaneIdx) {
        const changes = [];
        const len = Array.isArray(movements) ? movements.length : 0;
        let cascadeAllAfterEmpty = false;

        for (let k = targetLaneIdx; k < len; k++) {
            const m = movements[k];
            if (!m) continue;
            if (cascadeAllAfterEmpty) {
                MOV_KEYS.forEach(mk => {
                    if (m[mk]) changes.push({ laneIdx: k, movKey: mk, checked: false });
                });
                continue;
            }
            if (m[movKey]) {
                changes.push({ laneIdx: k, movKey, checked: false });
            }
            const hasRemaining = MOV_KEYS.some(mk => mk !== movKey && !!m[mk]);
            if (!hasRemaining) {
                cascadeAllAfterEmpty = true;
            }
        }
        return changes;
    }

    function clearGridPreview(gridEl) {
        if (!gridEl) return;
        gridEl.querySelectorAll('.lane-draw-cell.is-preview-add, .lane-draw-cell.is-preview-remove').forEach(el => {
            el.classList.remove('is-preview-add', 'is-preview-remove');
            if (!el.classList.contains('is-active')) {
                el.textContent = '';
            }
        });
    }

    function applyHoverPreview(gridEl, reg, movKey, laneIdx) {
        clearGridPreview(gridEl);
        if (!reg || (typeof reg.isDisabled === 'function' && reg.isDisabled())) return;
        const movements = (typeof reg.getMovements === 'function') ? reg.getMovements() : null;
        if (!Array.isArray(movements)) return;

        const isActive = !!(movements[laneIdx] && movements[laneIdx][movKey]);
        if (isActive) {
            const removeChanges = computeRemoveChanges(movements, movKey, laneIdx);
            removeChanges.forEach(c => {
                const cell = gridEl.querySelector(`.lane-draw-cell[data-ld-lane="${c.laneIdx}"][data-ld-mov="${c.movKey}"]`);
                if (cell) cell.classList.add('is-preview-remove');
            });
            return;
        }
        const spanCols = computeHoverSpanCols(movements, movKey, laneIdx);
        spanCols.forEach(cIdx => {
            const cell = gridEl.querySelector(`.lane-draw-cell[data-ld-lane="${cIdx}"][data-ld-mov="${movKey}"]`);
            if (!cell) return;
            cell.classList.add('is-preview-add');
            cell.textContent = '✓';
        });
    }

    function paintDragCell(cell, reg, mode) {
        const laneIdx = parseInt(cell.dataset.ldLane, 10);
        const movKey = cell.dataset.ldMov;
        if (Number.isNaN(laneIdx) || !movKey || !dragState) return;
        const key = `${laneIdx}:${movKey}`;
        dragState.touched.set(key, { laneIdx, movKey, checked: mode });
        cell.classList.remove('is-preview-add', 'is-preview-remove');
        cell.classList.toggle('is-active', mode);
        cell.setAttribute('aria-checked', mode ? 'true' : 'false');
        cell.textContent = mode ? '✓' : '';
    }

    function finalizeDrag() {
        if (!dragState) return;
        const state = dragState;
        dragState = null;

        const reg = registries[state.gridId];
        if (!reg || typeof reg.onApplyBatch !== 'function') return;
        if (typeof reg.isDisabled === 'function' && reg.isDisabled()) return;

        if (state.touched.size === 1) {
            const movements = (typeof reg.getMovements === 'function') ? reg.getMovements() : [];
            const changes = state.mode
                ? computeHoverSpanCols(movements, state.startMovKey, state.startLaneIdx)
                    .map(cIdx => ({ laneIdx: cIdx, movKey: state.startMovKey, checked: true }))
                : computeRemoveChanges(movements, state.startMovKey, state.startLaneIdx);
            reg.onApplyBatch(reg.dirId, changes);
        } else {
            reg.onApplyBatch(reg.dirId, Array.from(state.touched.values()));
        }
    }

    function installDelegatedListeners() {
        if (listenersInstalled || typeof document === 'undefined' || typeof document.addEventListener !== 'function') return;
        listenersInstalled = true;

        document.addEventListener('mouseover', (e) => {
            const cell = e.target && e.target.closest ? e.target.closest('.lane-draw-cell') : null;
            if (!cell) return;
            const gridId = cell.dataset.ldGrid;
            const reg = registries[gridId];
            if (!reg || (typeof reg.isDisabled === 'function' && reg.isDisabled())) return;

            if (dragState && dragState.gridId === gridId) {
                paintDragCell(cell, reg, dragState.mode);
                return;
            }
            const gridEl = cell.closest('.lane-draw-table');
            const laneIdx = parseInt(cell.dataset.ldLane, 10);
            const movKey = cell.dataset.ldMov;
            if (gridEl && !Number.isNaN(laneIdx) && movKey) {
                applyHoverPreview(gridEl, reg, movKey, laneIdx);
            }
        });

        document.addEventListener('mouseout', (e) => {
            if (dragState) return;
            const tableEl = e.target && e.target.closest ? e.target.closest('.lane-draw-table') : null;
            if (!tableEl) return;
            const related = e.relatedTarget;
            if (!related || !tableEl.contains(related)) {
                clearGridPreview(tableEl);
            }
        });

        document.addEventListener('mousedown', (e) => {
            if (e.button !== 0) return;
            const cell = e.target && e.target.closest ? e.target.closest('.lane-draw-cell') : null;
            if (!cell) return;
            const gridId = cell.dataset.ldGrid;
            const reg = registries[gridId];
            if (!reg || (typeof reg.isDisabled === 'function' && reg.isDisabled())) return;

            e.preventDefault();
            const laneIdx = parseInt(cell.dataset.ldLane, 10);
            const movKey = cell.dataset.ldMov;
            const movements = (typeof reg.getMovements === 'function') ? reg.getMovements() : [];
            const wasActive = !!(movements[laneIdx] && movements[laneIdx][movKey]);

            dragState = {
                gridId,
                startLaneIdx: laneIdx,
                startMovKey: movKey,
                mode: !wasActive,
                touched: new Map()
            };
            paintDragCell(cell, reg, dragState.mode);
        });

        document.addEventListener('mouseup', () => {
            if (dragState) {
                lastPointerDoneTs = Date.now();
                finalizeDrag();
            }
        });

        document.addEventListener('click', (e) => {
            if (Date.now() - lastPointerDoneTs < 80) return;
            const cell = e.target && e.target.closest ? e.target.closest('.lane-draw-cell') : null;
            if (!cell) return;
            const gridId = cell.dataset.ldGrid;
            const reg = registries[gridId];
            if (!reg || typeof reg.onApplyBatch !== 'function') return;
            if (typeof reg.isDisabled === 'function' && reg.isDisabled()) return;

            const laneIdx = parseInt(cell.dataset.ldLane, 10);
            const movKey = cell.dataset.ldMov;
            if (Number.isNaN(laneIdx) || !movKey) return;
            const movements = (typeof reg.getMovements === 'function') ? reg.getMovements() : [];
            const wasActive = !!(movements[laneIdx] && movements[laneIdx][movKey]);
            const changes = !wasActive
                ? computeHoverSpanCols(movements, movKey, laneIdx).map(cIdx => ({ laneIdx: cIdx, movKey, checked: true }))
                : computeRemoveChanges(movements, movKey, laneIdx);
            reg.onApplyBatch(reg.dirId, changes);
        });
    }

    function registerGrid(gridId, config) {
        injectStyles();
        installDelegatedListeners();
        registries[gridId] = config;
    }

    function renderGridHtml({ gridId, dirId, movements, disabled = false, rowLabels = DEFAULT_ROW_LABELS }) {
        injectStyles();
        installDelegatedListeners();

        const headerCols = [1, 2, 3, 4, 5, 6, 7]
            .map(l => `<th>${l}</th>`)
            .join('');

        const bodyRows = rowLabels.map(m => {
            const cells = [0, 1, 2, 3, 4, 5, 6].map(lIdx => {
                const isActive = !!(movements && movements[lIdx] && movements[lIdx][m.key]);
                const cls = `lane-draw-cell${isActive ? ' is-active' : ''}${disabled ? ' is-disabled' : ''}`;
                return `
                    <td>
                        <div class="${cls}" role="checkbox" tabindex="${disabled ? -1 : 0}"
                            aria-checked="${isActive ? 'true' : 'false'}"
                            data-ld-grid="${gridId}" data-ld-dir="${dirId}" data-ld-lane="${lIdx}" data-ld-mov="${m.key}"
                            title="${lIdx + 1}차로 ${m.label} (클릭: 표그리기 일괄 채움 · 드래그: 연속 선택)">${isActive ? '✓' : ''}</div>
                    </td>`;
            }).join('');
            return `<tr><td class="lane-draw-row-label">${m.label}</td>${cells}</tr>`;
        }).join('');

        return `
            <table class="lane-draw-table" data-ld-grid-table="${gridId}">
                <tr><th style="width:14px;"></th>${headerCols}</tr>
                ${bodyRows}
            </table>
        `;
    }

    function syncGridVisual(gridId, movements, disabled = false) {
        if (typeof document === 'undefined') return;
        const table = document.querySelector(`.lane-draw-table[data-ld-grid-table="${gridId}"]`);
        if (!table) return;
        table.querySelectorAll('.lane-draw-cell').forEach(cell => {
            const laneIdx = parseInt(cell.dataset.ldLane, 10);
            const movKey = cell.dataset.ldMov;
            const isActive = !!(movements && movements[laneIdx] && movements[laneIdx][movKey]);
            cell.classList.remove('is-preview-add', 'is-preview-remove');
            cell.classList.toggle('is-active', isActive);
            cell.classList.toggle('is-disabled', !!disabled);
            cell.setAttribute('aria-checked', isActive ? 'true' : 'false');
            cell.setAttribute('tabindex', disabled ? '-1' : '0');
            cell.textContent = isActive ? '✓' : '';
        });
    }

    window.SIGMA_LANE_DRAW = {
        injectStyles,
        registerGrid,
        renderGridHtml,
        syncGridVisual,
        computeHoverSpanCols,
        computeRemoveChanges
    };
})();
