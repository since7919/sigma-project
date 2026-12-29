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
                this.pushOffsetSnapshot();
                this.state.selectedJid = hitJid;
                this.state.isDraggingOffset = true;
                this.state.dragJid = hitJid;
                this.state.dragAccumOffset = null;
                this.canvas.style.cursor = 'ew-resize';
                this.render(); // 선택 교차로 하이라이트 즉시 갱신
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
        });

        window.addEventListener('mouseup', () => {
            const wasDraggingOffset = this.state.isDraggingOffset;
            this.state.isDragging = false;
            this.state.isDraggingOffset = false;
            this.state.dragJid = null;
            this.state.dragAccumOffset = null;
            this.canvas.style.cursor = 'grab';
            if (wasDraggingOffset) {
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
                e.preventDefault();
            }
        });

        
    },


    stepOffset(delta) {
        if (!this.state.members || this.state.members.length === 0) return;
        const targetJid = this.state.selectedJid || this.state.members[0].id;
        const j = STATE.junctions[targetJid];
        if (!j) return;

        const daySelector = document.getElementById('tsd-day-plan');
        const dayIdx = daySelector ? (parseInt(daySelector.value, 10) || 0) : (STATE.currentGroupDayTypeIdx || 0);
        const pIdx = this.state.todIdx || 0;
        const cycle = this.state.cycle || 100;
        const plan = typeof getEffectiveDayPlan === 'function'
            ? getEffectiveDayPlan(j, dayIdx, pIdx)
            : (j.dayPlans && j.dayPlans[dayIdx] ? j.dayPlans[dayIdx][pIdx] : null);

        if (plan) {
            const cur = Number(plan.offset) || 0;
            const next = ((cur + delta) % cycle + cycle) % cycle;
            plan.offset = Math.round(next * 10) / 10;
            this.invalidateBandCache();
            if (typeof renderGroupTODTable === 'function') renderGroupTODTable();
            this.render();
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
        if (typeof window.showToast === 'function') window.showToast('시공도 오프셋 변경을 실행 취소했습니다 (Ctrl+Z).', 'info');
        return true;
    }

});

if (typeof TSD_ENGINE !== 'undefined' && TSD_ENGINE && TSD_ENGINE.canvas && !TSD_ENGINE._eventsBound) {
    TSD_ENGINE._eventsBound = true;
    TSD_ENGINE.initEvents();
}
