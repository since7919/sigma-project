/**
 * SIGMA TSD 인터랙션 · 드래그 · 오프셋 Undo 모듈 (tsd_events.js)
 * TSDEngine.prototype 확장
 */
Object.assign(TSDEngine.prototype, {
    initEvents() {
        this._eventsBound = true;
        const getHitJid = (e, includeLabelArea = false) => {
            const rect = this.canvas.getBoundingClientRect();
            const mx = e.clientX - rect.left;
            // getBoundingClientRect() 기준 좌표와 yCoords/labelCoords 모두 CSS px 단위이므로 dpr로 나누지 않음
            const my = e.clientY - rect.top;
            if (!includeLabelArea && mx < this.config.padding.left) return null;
            
            // 좌측 라벨 카드 영역 히트 검출 (스마트 충돌완화 좌표 기준)
            if (mx < this.config.padding.left && this.state.labelCoords) {
                for (let item of this.state.labelCoords) {
                    if (Math.abs(my - item.y) < 16) return item.id;
                }
            }
            
            // 신호선 영역 히트 검출
            if (this.state.yCoords) {
                for (let item of this.state.yCoords) {
                    if (Math.abs(my - item.y) < 22) return item.id;
                }
            }
            return null;
        };

        this.canvas.addEventListener('mousemove', (e) => {
            if (this.state.isDragging || this.state.isDraggingOffset) {
                if(this.tooltip) this.tooltip.style.display = 'none';
                return;
            }
            const hitJid = getHitJid(e);
            this.canvas.style.cursor = hitJid ? 'ew-resize' : 'grab';
            
            // [신규] GIS 지도 동기화 호버링
            const hoverJid = getHitJid(e, true);
            if (this.state.hoveredJid !== hoverJid) {
                this.state.hoveredJid = hoverJid;
                if (typeof window.syncTsdHoverToMap === 'function') {
                    window.syncTsdHoverToMap(hoverJid);
                }
            }
            
            // 툴팁 처리 로직
            if (this.tooltip && this.state.hitRegions) {
                const rect = this.canvas.getBoundingClientRect();
                const mx = (e.clientX - rect.left) / (this.canvas.clientWidth / (this.canvas.width / (window.devicePixelRatio || 1)));
                const my = (e.clientY - rect.top) / (this.canvas.clientHeight / (this.canvas.height / (window.devicePixelRatio || 1)));
                
                // 역순으로 탐색 (나중에 그려진 것이 위쪽)
                let found = null;
                for (let i = this.state.hitRegions.length - 1; i >= 0; i--) {
                    const r = this.state.hitRegions[i];
                    if (mx >= r.x && mx <= r.x + r.w && my >= r.y && my <= r.y + r.h) {
                        found = r;
                        break;
                    }
                }
                
                if (found && found.split > 0 && found.mov > 0) {
                    this.tooltip.style.display = 'block';
                    this.tooltip.style.left = (e.pageX + 15) + 'px';
                    this.tooltip.style.top = (e.pageY + 15) + 'px';
                    
                    let typeText = "차량";
                    if (found.mov >= 101 && found.mov <= 116) typeText = "보행";
                    
                    this.tooltip.innerHTML = `
                        <div><strong>이동류:</strong> ${found.mov === 100 ? 'W' : found.mov} (${typeText})</div>
                        <div><strong>총 현시:</strong> ${found.split}초</div>
                        <div><strong>녹색:</strong> <span style="color:#81c784">${found.green}초</span></div>
                        ${found.yellow > 0 ? `<div><strong>황색:</strong> <span style="color:#ffb74d">${found.yellow}초</span></div>` : ''}
                    `;
                } else {
                    this.tooltip.style.display = 'none';
                }
            }
        });

        this.canvas.addEventListener('mouseleave', () => { 
            if(this.tooltip) this.tooltip.style.display = 'none'; 
            if (this.state.hoveredJid) {
                this.state.hoveredJid = null;
                if (typeof window.syncTsdHoverToMap === 'function') window.syncTsdHoverToMap(null);
            }
        });
        this.canvas.addEventListener('mousedown', (e) => {
            if (e.button !== 0) return;
            const hitJid = getHitJid(e, true);
            this.state.lastX = e.clientX;
            if (hitJid) {
                this.ensureBaseline();
                this.state.selectedJid = hitJid;
                if (this.state.anchorLocked && this.state.anchorJid === hitJid) {
                    this.canvas.style.cursor = 'not-allowed';
                    this.render();
                    this.updateOffsetHud();
                    e.preventDefault();
                    return;
                }
                this.pushOffsetSnapshot();
                this.state.isDraggingOffset = true;
                this.state.dragJid = hitJid;
                this.state.dragAccumOffset = null;
                this.canvas.style.cursor = 'ew-resize';
                this.render(); // 선택 교차로 하이라이트 즉시 갱신
                this.updateOffsetHud();
            } else { 
                this.canvas.style.cursor = 'default'; 
            }
            e.preventDefault();
        });

        window.addEventListener('mousemove', (e) => {
            if (!this.state.isDragging && !this.state.isDraggingOffset) return;
            const deltaX = e.clientX - this.state.lastX;
            const chartW = this.canvas.clientWidth - this.config.padding.left - this.config.padding.right;
            const timeDelta = (deltaX / chartW) * (this.state.cycle * 4);

            if (this.state.isDraggingOffset) {
                const j = STATE.junctions[this.state.dragJid];
                const daySelector = document.getElementById('tsd-day-plan');
                const dayIdx = daySelector ? (parseInt(daySelector.value, 10) || 0) : (STATE.currentGroupDayTypeIdx || 0);
                const pIdx = this.state.todIdx;
                if (j && j.dayPlans && j.dayPlans[dayIdx] && j.dayPlans[dayIdx][pIdx]) {
                    const plan = typeof getEffectiveDayPlan === "function" ? getEffectiveDayPlan(j, dayIdx, pIdx) : j.dayPlans[dayIdx][pIdx];
                    if (plan) {
                        const baseOff = (this.state.dragAccumOffset !== null && this.state.dragAccumOffset !== undefined)
                            ? this.state.dragAccumOffset
                            : (plan.offset || 0);
                        let newOff = baseOff + timeDelta;
                        newOff = ((newOff % this.state.cycle) + this.state.cycle) % this.state.cycle;
                        this.state.dragAccumOffset = newOff;
                        plan.offset = Math.round(newOff * 10) / 10;
                        this.invalidateBandCache();
                    }
                }
            }
            this.state.lastX = e.clientX;
            this.render();
            this.updateOffsetHud();
        });

        window.addEventListener('mouseup', () => {
            const wasDraggingOffset = this.state.isDraggingOffset;
            const draggedJid = this.state.dragJid;
            this.state.isDragging = false;
            this.state.isDraggingOffset = false;
            this.state.dragJid = null;
            this.state.dragAccumOffset = null;
            this.canvas.style.cursor = 'grab';
            if (wasDraggingOffset) {
                if (this.state.snapToBand && draggedJid) {
                    this.applySnapToBand(draggedJid);
                }
                this.render();
                this.updateOffsetHud();
                if (typeof renderGroupTODTable === 'function') renderGroupTODTable();
                if (window.SigmaUX && window.SigmaUX.dirty) window.SigmaUX.dirty.mark('tsd', '시공도 오프셋');
            }
        });

        // [신규] GROUP/TSD 활성 상태 키보드 제어 (←/→ ±1초, Shift+←/→ ±5초, ↑/↓ 교차로 이동, Ctrl+Z 실행 취소)
        window.addEventListener('keydown', (e) => {
            const tag = (e.target && e.target.tagName) ? e.target.tagName.toUpperCase() : '';
            if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
            const groupTab = document.getElementById('tab-group');
            const isPopup = !groupTab && !!this.canvas && document.body.contains(this.canvas);
            if (!isPopup && (!groupTab || !groupTab.classList.contains('active'))) return;

            if ((e.ctrlKey || e.metaKey) && !e.shiftKey && e.key.toLowerCase() === 'z') {
                if (this.undoOffset()) e.preventDefault();
                return;
            }

            if (e.ctrlKey || e.metaKey || e.altKey) return;

            if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
                if (!this.state.selectedJid) return;
                const step = e.shiftKey ? 5 : 1;
                const delta = e.key === 'ArrowRight' ? step : -step;
                const now = Date.now();
                if (!this._lastKeySnapAt || now - this._lastKeySnapAt > 800) {
                    this.pushOffsetSnapshot();
                }
                this._lastKeySnapAt = now;
                this.stepOffset(delta);
                if (window.SigmaUX && window.SigmaUX.dirty) window.SigmaUX.dirty.mark('tsd', '시공도 오프셋');
                e.preventDefault();
            } else if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
                const ordered = (Array.isArray(this.state.yCoords) && this.state.yCoords.length > 0)
                    ? [...this.state.yCoords].sort((a, b) => a.y - b.y).map(it => it.id)
                    : (Array.isArray(this.state.members) ? this.state.members.map(m => m.id) : []);
                if (ordered.length === 0) return;
                const curIdx = ordered.indexOf(this.state.selectedJid);
                const nextIdx = curIdx === -1
                    ? 0
                    : (e.key === 'ArrowDown' ? (curIdx + 1) % ordered.length : (curIdx - 1 + ordered.length) % ordered.length);
                this.state.selectedJid = ordered[nextIdx];
                this.render();
                this.updateOffsetHud();
                e.preventDefault();
            }
        });

        this.ensureOffsetHud();
    },

    _getPlanContext() {
        const daySelector = document.getElementById('tsd-day-plan');
        const dayIdx = daySelector ? (parseInt(daySelector.value, 10) || 0) : (STATE.currentGroupDayTypeIdx || 0);
        const pIdx = this.state.todIdx || 0;
        const cycle = this.state.cycle || 100;
        return { dayIdx, pIdx, cycle, key: `${dayIdx}_${pIdx}_${(this.state.members || []).length}` };
    },

    _getJunctionPlan(j, dayIdx, pIdx) {
        if (!j) return null;
        return typeof getEffectiveDayPlan === 'function'
            ? getEffectiveDayPlan(j, dayIdx, pIdx)
            : (j.dayPlans && j.dayPlans[dayIdx] ? j.dayPlans[dayIdx][pIdx] : null);
    },

    ensureBaseline(forceReset = false) {
        if (!this.state.members || this.state.members.length === 0) return;
        const { dayIdx, pIdx, key } = this._getPlanContext();
        if (!forceReset && this._baselineKey === key && this._offsetBaseline) return;
        const map = {};
        this.state.members.forEach(m => {
            const p = this._getJunctionPlan(m, dayIdx, pIdx);
            map[m.id] = p ? (Number(p.offset) || 0) : 0;
        });
        this._offsetBaseline = map;
        this._baselineKey = key;
        if (this.state.showGhostOverlay === undefined) this.state.showGhostOverlay = true;
    },

    resetBaseline() {
        this.ensureBaseline(true);
        this.render();
        this.updateOffsetHud();
        if (window.SigmaUX && window.SigmaUX.toast) {
            window.SigmaUX.toast('현재 연동값을 전/후 비교 기준점으로 설정했습니다.', 'info', 2200);
        }
    },

    setAnchorZero() {
        if (!this.state.members || this.state.members.length === 0) return;
        const targetJid = this.state.selectedJid || this.state.members[0].id;
        const targetJ = STATE.junctions[targetJid];
        if (!targetJ) return;
        this.ensureBaseline();
        const { dayIdx, pIdx, cycle } = this._getPlanContext();
        const targetPlan = this._getJunctionPlan(targetJ, dayIdx, pIdx);
        if (!targetPlan) return;

        const shift = Number(targetPlan.offset) || 0;
        this.pushOffsetSnapshot();
        this.state.members.forEach(m => {
            const p = this._getJunctionPlan(m, dayIdx, pIdx);
            if (!p) return;
            const cur = Number(p.offset) || 0;
            const next = ((cur - shift) % cycle + cycle) % cycle;
            p.offset = Math.round(next * 10) / 10;
        });
        this.state.anchorJid = targetJid;
        this.invalidateBandCache();
        if (typeof renderGroupTODTable === 'function') renderGroupTODTable();
        this.render();
        this.updateOffsetHud();
        if (window.SigmaUX && window.SigmaUX.dirty) window.SigmaUX.dirty.mark('tsd', '시공도 오프셋');
        if (window.SigmaUX && window.SigmaUX.toast) {
            window.SigmaUX.toast(`[${targetJ.name || targetJid}]을 기준(0초)으로 전체 오프셋을 정규화했습니다.`, 'success', 2600);
        }
    },

    toggleAnchorLock() {
        const targetJid = this.state.selectedJid || (this.state.members && this.state.members[0] && this.state.members[0].id);
        if (!targetJid) return;
        if (this.state.anchorLocked && this.state.anchorJid === targetJid) {
            this.state.anchorLocked = false;
        } else {
            this.state.anchorJid = targetJid;
            this.state.anchorLocked = true;
        }
        this.render();
        this.updateOffsetHud();
    },

    toggleSnapToBand() {
        this.state.snapToBand = !this.state.snapToBand;
        this.updateOffsetHud();
    },

    toggleGhostOverlay() {
        this.ensureBaseline();
        this.state.showGhostOverlay = !this.state.showGhostOverlay;
        this.render();
        this.updateOffsetHud();
    },

    applySnapToBand(jid) {
        if (!this.state.snapToBand || !jid || !Array.isArray(this.state.members)) return false;
        const idx = this.state.members.findIndex(m => m.id === jid);
        if (idx <= 0) return false;
        const curJ = STATE.junctions[jid];
        const prevJ = STATE.junctions[this.state.members[idx - 1].id];
        if (!curJ || !prevJ) return false;

        const { dayIdx, pIdx, cycle } = this._getPlanContext();
        const curP = this._getJunctionPlan(curJ, dayIdx, pIdx);
        const prevP = this._getJunctionPlan(prevJ, dayIdx, pIdx);
        if (!curP || !prevP) return false;

        const speedEl = document.getElementById('tsd-speed');
        const speedKmh = speedEl ? (parseFloat(speedEl.value) || 50) : 50;
        const distDiff = Math.abs((this.state.members[idx].dist || 0) - (this.state.members[idx - 1].dist || 0));
        if (distDiff <= 0) return false;

        const travelSec = distDiff / (speedKmh / 3.6);
        const idealOff = (((Number(prevP.offset) || 0) + travelSec) % cycle + cycle) % cycle;
        const curOff = Number(curP.offset) || 0;
        let diff = idealOff - curOff;
        if (diff > cycle / 2) diff -= cycle;
        if (diff < -cycle / 2) diff += cycle;

        if (Math.abs(diff) <= 4) {
            curP.offset = Math.round(idealOff * 10) / 10;
            this.invalidateBandCache();
            return true;
        }
        return false;
    },

    setOffsetDirect(rawVal) {
        const targetJid = this.state.selectedJid || (this.state.members && this.state.members[0] && this.state.members[0].id);
        if (!targetJid) return;
        if (this.state.anchorLocked && this.state.anchorJid === targetJid) return;
        const j = STATE.junctions[targetJid];
        if (!j) return;
        this.ensureBaseline();
        const { dayIdx, pIdx, cycle } = this._getPlanContext();
        const plan = this._getJunctionPlan(j, dayIdx, pIdx);
        if (!plan) return;
        const num = parseFloat(rawVal);
        if (Number.isNaN(num)) return;
        this.pushOffsetSnapshot();
        const next = ((num % cycle) + cycle) % cycle;
        plan.offset = Math.round(next * 10) / 10;
        this.invalidateBandCache();
        if (typeof renderGroupTODTable === 'function') renderGroupTODTable();
        if (window.SigmaUX && window.SigmaUX.dirty) window.SigmaUX.dirty.mark('tsd', '시공도 오프셋');
        this.render();
        this.updateOffsetHud();
    },

    ensureOffsetHud() {
        if (!this.canvas || !this.canvas.parentElement) return;
        const hudId = 'tsd-offset-hud';
        if (document.getElementById(hudId)) {
            this.updateOffsetHud();
            return;
        }
        const hud = document.createElement('div');
        hud.id = hudId;
        hud.style.cssText = 'display:flex; align-items:center; justify-content:space-between; flex-wrap:wrap; gap:6px; padding:5px 10px; background:#0f172a; border-bottom:1px solid #243044; font-family:Noto Sans KR,sans-serif; font-size:11.5px; color:#cbd5e1;';
        hud.innerHTML = `
            <div style="display:flex; align-items:center; gap:6px; min-width:0;">
                <span id="tsd-hud-name" style="font-weight:700; color:#38bdf8; white-space:nowrap; overflow:hidden; text-overflow:ellipsis; max-width:160px;">교차로를 선택하세요</span>
                <label style="display:inline-flex; align-items:center; gap:4px; white-space:nowrap;">
                    <span style="color:#94a3b8;">오프셋</span>
                    <input id="tsd-hud-offset-input" type="number" step="1" style="width:58px; height:24px; background:#0b1120; border:1px solid #334155; border-radius:4px; color:#fbbf24; font-weight:700; text-align:center; font-size:12px;" title="연동값 직접 입력 (초)">
                    <span style="color:#64748b;">s</span>
                </label>
                <span id="tsd-hud-delta" style="font-size:10.5px; font-weight:700; padding:1px 5px; border-radius:3px; display:none;"></span>
            </div>
            <div style="display:flex; align-items:center; gap:4px; flex-wrap:wrap;">
                <button type="button" id="tsd-hud-btn-anchor" style="height:24px; padding:0 7px; font-size:11px; font-weight:700; background:#1e293b; border:1px solid #334155; border-radius:4px; color:#e2e8f0; cursor:pointer;" title="선택 교차로를 0초 기준으로 전체 오프셋 정규화">⚓ 0초</button>
                <button type="button" id="tsd-hud-btn-lock" style="height:24px; padding:0 7px; font-size:11px; font-weight:700; background:#1e293b; border:1px solid #334155; border-radius:4px; color:#e2e8f0; cursor:pointer;" title="기준 교차로 수정 잠금">🔒 잠금</button>
                <button type="button" id="tsd-hud-btn-snap" style="height:24px; padding:0 7px; font-size:11px; font-weight:700; background:#1e293b; border:1px solid #334155; border-radius:4px; color:#e2e8f0; cursor:pointer;" title="인접 교차로 주행시간 기준 자동 흡착 (±4초)">🧲 스냅</button>
                <button type="button" id="tsd-hud-btn-ghost" style="height:24px; padding:0 7px; font-size:11px; font-weight:700; background:#0284c7; border:1px solid #38bdf8; border-radius:4px; color:#fff; cursor:pointer;" title="변경 전/후 비교 고스트 표시">👻 비교</button>
                <button type="button" id="tsd-hud-btn-reset-base" style="height:24px; padding:0 7px; font-size:11px; font-weight:700; background:#1e293b; border:1px solid #334155; border-radius:4px; color:#cbd5e1; cursor:pointer;" title="현재 상태를 전/후 비교 기준점으로 재설정">↺ 기준</button>
                <button type="button" id="tsd-hud-btn-reset-all" style="height:24px; padding:0 7px; font-size:11px; font-weight:700; background:rgba(239,68,68,0.14); border:1px solid rgba(239,68,68,0.48); border-radius:4px; color:#fca5a5; cursor:pointer;" title="전체 교차로 오프셋 초기화 (0초)">↺ 초기화</button>
                <select id="tsd-hud-height-mode" style="height:24px; padding:0 5px; font-size:11px; font-weight:700; background:#0b1120; border:1px solid #334155; border-radius:4px; color:#e2e8f0; cursor:pointer;" title="시공도 세로 축척 모드">
                    <option value="fit">화면 맞춤</option>
                    <option value="standard">표준 축척</option>
                    <option value="wide">여유 있게</option>
                    <option value="compact">조밀하게</option>
                </select>
            </div>
        `;
        this.canvas.parentElement.insertBefore(hud, this.canvas);

        try {
            const savedMode = localStorage.getItem('sigma_tsd_height_mode');
            if (savedMode) this.state.heightMode = savedMode;
        } catch (_) {}

        const modeSel = document.getElementById('tsd-hud-height-mode');
        if (modeSel) {
            modeSel.value = this.state.heightMode || 'fit';
            modeSel.addEventListener('change', (e) => {
                this.state.heightMode = e.target.value || 'fit';
                try { localStorage.setItem('sigma_tsd_height_mode', this.state.heightMode); } catch (_) {}
                this.render();
            });
        }

        const inp = document.getElementById('tsd-hud-offset-input');
        if (inp) {
            inp.addEventListener('change', (e) => this.setOffsetDirect(e.target.value));
            inp.addEventListener('keydown', (e) => {
                if (e.key === 'Enter') { this.setOffsetDirect(e.target.value); e.target.blur(); }
            });
        }
        document.getElementById('tsd-hud-btn-anchor')?.addEventListener('click', () => this.setAnchorZero());
        document.getElementById('tsd-hud-btn-lock')?.addEventListener('click', () => this.toggleAnchorLock());
        document.getElementById('tsd-hud-btn-snap')?.addEventListener('click', () => this.toggleSnapToBand());
        document.getElementById('tsd-hud-btn-ghost')?.addEventListener('click', () => this.toggleGhostOverlay());
        document.getElementById('tsd-hud-btn-reset-base')?.addEventListener('click', () => this.resetBaseline());
        document.getElementById('tsd-hud-btn-reset-all')?.addEventListener('click', () => {
            if (typeof resetTsdOffsets === 'function') {
                resetTsdOffsets();
                this.updateOffsetHud();
            }
        });
        this.updateOffsetHud();
    },

    updateOffsetHud() {
        const nameEl = document.getElementById('tsd-hud-name');
        const inp = document.getElementById('tsd-hud-offset-input');
        const deltaEl = document.getElementById('tsd-hud-delta');
        if (!nameEl || !inp) return;

        this.ensureBaseline();
        const targetJid = this.state.selectedJid;
        const j = targetJid && typeof STATE !== 'undefined' ? STATE.junctions[targetJid] : null;
        if (!j) {
            nameEl.textContent = '교차로를 선택하세요 (↑/↓ · ←/→)';
            inp.value = '';
            inp.disabled = true;
            if (deltaEl) deltaEl.style.display = 'none';
        } else {
            const { dayIdx, pIdx } = this._getPlanContext();
            const plan = this._getJunctionPlan(j, dayIdx, pIdx);
            const curOff = plan ? (Math.round((Number(plan.offset) || 0) * 10) / 10) : 0;
            const isLocked = this.state.anchorLocked && this.state.anchorJid === targetJid;
            const isAnchor = this.state.anchorJid === targetJid;
            nameEl.textContent = `${isAnchor ? '⚓ ' : ''}${isLocked ? '🔒 ' : ''}${j.name || targetJid}`;
            if (document.activeElement !== inp) inp.value = curOff;
            inp.disabled = isLocked;
            if (deltaEl && this._offsetBaseline && this._offsetBaseline[targetJid] !== undefined) {
                const diff = Math.round((curOff - this._offsetBaseline[targetJid]) * 10) / 10;
                if (diff !== 0) {
                    deltaEl.style.display = 'inline-block';
                    deltaEl.textContent = `${diff > 0 ? '+' : ''}${diff}s`;
                    deltaEl.style.background = diff > 0 ? 'rgba(16,185,129,0.2)' : 'rgba(239,68,68,0.2)';
                    deltaEl.style.color = diff > 0 ? '#6ee7b7' : '#fca5a5';
                } else {
                    deltaEl.style.display = 'none';
                }
            }
        }

        const setActive = (id, on) => {
            const b = document.getElementById(id);
            if (!b) return;
            b.style.background = on ? '#0284c7' : '#1e293b';
            b.style.borderColor = on ? '#38bdf8' : '#334155';
            b.style.color = on ? '#ffffff' : '#e2e8f0';
        };
        setActive('tsd-hud-btn-lock', !!(this.state.anchorLocked && this.state.anchorJid === targetJid));
        setActive('tsd-hud-btn-snap', !!this.state.snapToBand);
        setActive('tsd-hud-btn-ghost', this.state.showGhostOverlay !== false);
        const modeSel = document.getElementById('tsd-hud-height-mode');
        if (modeSel && modeSel.value !== (this.state.heightMode || 'fit')) {
            modeSel.value = this.state.heightMode || 'fit';
        }
    },


    stepOffset(delta) {
        if (!this.state.members || this.state.members.length === 0) return;
        const targetJid = this.state.selectedJid || this.state.members[0].id;
        if (this.state.anchorLocked && this.state.anchorJid === targetJid) {
            if (window.SigmaUX && window.SigmaUX.toast) {
                window.SigmaUX.toast('잠긴 기준 교차로(🔒)는 오프셋을 변경할 수 없습니다.', 'warning', 1800);
            }
            return;
        }
        const j = STATE.junctions[targetJid];
        if (!j) return;
        this.ensureBaseline();

        const { dayIdx, pIdx, cycle } = this._getPlanContext();
        const plan = this._getJunctionPlan(j, dayIdx, pIdx);

        if (plan) {
            const cur = Number(plan.offset) || 0;
            const next = ((cur + delta) % cycle + cycle) % cycle;
            plan.offset = Math.round(next * 10) / 10;
            if (this.state.snapToBand) this.applySnapToBand(targetJid);
            this.invalidateBandCache();
            if (typeof renderGroupTODTable === 'function') renderGroupTODTable();
            this.render();
            this.updateOffsetHud();
        }
    },

    pushOffsetSnapshot() {
        if (!this.state.members || this.state.members.length === 0) return;
        const daySelector = document.getElementById('tsd-day-plan');
        const dayIdx = daySelector ? (parseInt(daySelector.value, 10) || 0) : (STATE.currentGroupDayTypeIdx || 0);
        const pIdx = this.state.todIdx || 0;
        const snap = this.state.members.map(m => {
            const plan = typeof getEffectiveDayPlan === 'function'
                ? getEffectiveDayPlan(m, dayIdx, pIdx)
                : (m.dayPlans && m.dayPlans[dayIdx] ? m.dayPlans[dayIdx][pIdx] : null);
            return { id: m.id, offset: plan ? (plan.offset || 0) : 0 };
        });
        if (!Array.isArray(this._offsetHistory)) this._offsetHistory = [];
        this._offsetHistory.push({ dayIdx, pIdx, snap });
        if (this._offsetHistory.length > 25) this._offsetHistory.shift();
    },

    undoOffset() {
        if (!Array.isArray(this._offsetHistory) || this._offsetHistory.length === 0) return false;
        const item = this._offsetHistory.pop();
        if (!item || !Array.isArray(item.snap)) return false;
        item.snap.forEach(({ id, offset }) => {
            const j = STATE.junctions[id];
            if (!j) return;
            const plan = typeof getEffectiveDayPlan === 'function'
                ? getEffectiveDayPlan(j, item.dayIdx, item.pIdx)
                : (j.dayPlans && j.dayPlans[item.dayIdx] ? j.dayPlans[item.dayIdx][item.pIdx] : null);
            if (plan) plan.offset = offset;
        });
        this.invalidateBandCache();
        if (typeof renderGroupTODTable === 'function') renderGroupTODTable();
        this.render();
        if (typeof this.updateOffsetHud === 'function') this.updateOffsetHud();
        if (typeof window.showToast === 'function') window.showToast('시공도 오프셋 변경을 실행 취소했습니다 (Ctrl+Z).', 'info');
        return true;
    }

});

if (typeof TSD_ENGINE !== 'undefined' && TSD_ENGINE && TSD_ENGINE.canvas && !TSD_ENGINE._eventsBound) {
    TSD_ENGINE._eventsBound = true;
    TSD_ENGINE.initEvents();
}
