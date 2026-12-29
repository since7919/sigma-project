/**
 * SIGMA 위상 연동망 인터랙션/핸들 편집/Undo 모듈 (rng_editor.js)
 * RoadNetworkManager.prototype 확장
 */
Object.assign(RoadNetworkManager.prototype, {
    _setupGlobalHandlers() {
        // clear() 이후에도 previewLayer가 유실되지 않도록 항상 복원 보장
        if (!this.previewLayer && typeof map !== 'undefined' && map) {
            this.previewLayer = L.layerGroup().addTo(map);
        }
        if (this._handlersSetup) return;
        this._handlersSetup = true; // [중요 버그 수정] 이벤트 리스너 누적 방지 플래그 세팅

        // [성능] 지도 이동 및 줌 변경 시 뷰포트 내 노드와 라벨만 디바운스로 동적 갱신
        map.on('moveend zoomend', () => {
            if (!this.isActive || this.isVisible === false) return;
            if (this._updateTimer) clearTimeout(this._updateTimer);
            this._updateTimer = setTimeout(() => {
                if (!this.isActive || this.isVisible === false) return;
                if (typeof this._renderEdges === 'function') this._renderEdges();
                if (this.isEditMode || this.highlightGroupId) {
                    this._updateNodesView();
                    this._updateVertexHandles();
                    this._updateLabelsView();
                }
            }, 60);
        });

        // Visual Feedback Layer for Deletion
        if (!this.previewLayer) {
            this.previewLayer = L.layerGroup().addTo(map);
        } else {
            this.previewLayer.clearLayers();
        }
        let lastNearest = null;
        let isPreviewLayerEmpty = true;

        map.on('mousemove', (e) => {
            if (!this.isActive || !this.isEditMode || !e.originalEvent.altKey) {
                if (!isPreviewLayerEmpty && this.previewLayer) {
                    this.previewLayer.clearLayers();
                    isPreviewLayerEmpty = true;
                    lastNearest = null;
                }
                return;
            }

            const nearest = this._findNearestEdge(e.latlng);
            if (nearest && nearest.dist < 15) {
                if (lastNearest !== nearest.idx && this.previewLayer) {
                    this.previewLayer.clearLayers();
                    const u = this.nodes[nearest.pair[0]];
                    const v = this.nodes[nearest.pair[1]];
                    L.polyline(this.getEdgeLatLngs(u.index, v.index), {
                        color: '#ff4757',
                        weight: this.baseWeight + 3,
                        opacity: 1,
                        dashArray: '5, 5'
                    }).addTo(this.previewLayer);
                    lastNearest = nearest.idx;
                    isPreviewLayerEmpty = false;
                }
            } else {
                if (!isPreviewLayerEmpty && this.previewLayer) {
                    this.previewLayer.clearLayers();
                    isPreviewLayerEmpty = true;
                }
                lastNearest = null;
            }
        });

        map.on('mousedown', (e) => {
            // Dragging might interfere, deletion handles better in 'click' or dedicated handler
            // Removing mousedown handler to prevent redundancy
        });

        // Keyboard Cursor & Interaction State
        window.addEventListener('keydown', (e) => {
            if (!this.isActive || !this.isEditMode) return;
            if (e.altKey) {
                map.getContainer().classList.add('map-edit-delete');
            }
            if ((e.ctrlKey || e.metaKey) && !e.shiftKey && e.key.toLowerCase() === 'z') {
                const tag = (e.target && e.target.tagName) ? e.target.tagName.toUpperCase() : '';
                if (tag !== 'INPUT' && tag !== 'TEXTAREA' && tag !== 'SELECT' && this.undoLastEdit()) {
                    e.preventDefault();
                }
            }
        });
        window.addEventListener('keyup', (e) => {
            if (this.isActive) {
                map.getContainer().classList.remove('map-edit-delete');
            }
        });

        // Use 'click' for deletion to ensure it happens after mousedown/mouseup cycle
        map.on('click', (e) => {
            if (!this.isActive || !this.isEditMode) return;

            // Alt+Click Deletion (Geometric Hit-Test)
            if (e.originalEvent.altKey || e.originalEvent.ctrlKey) {
                const nearest = this._findNearestEdge(e.latlng);
                if (nearest && nearest.dist < 20) {
                    console.log("[RoadNetwork] Precise Edge Removal:", nearest.pair);
                    this.removeEdge(nearest.pair);
                    if (this.previewLayer) {
                        this.previewLayer.clearLayers();
                    }
                    isPreviewLayerEmpty = true;
                    lastNearest = null;
                }
                return;
            }

            // [신규] 링크 위 클릭 -> 노드 선택 여부와 무관하게 곡선 중간점(Vertex) 즉시 추가
            // (노드 클릭은 circleMarker가 stopPropagation 처리하므로 충돌하지 않음)
            if (map.getZoom() >= 13) {
                const nearest = this._findNearestEdge(e.latlng);
                if (nearest && nearest.dist < 14) {
                    this.insertEdgeVertex(nearest.pair, nearest.segIdx, e.latlng);
                }
            }
        });

        this._handlersSetup = true;
    },

    /**
     * [신규] 편집 모드 곡선 중간점(Vertex) 드래그 핸들 렌더링
     * - 드래그: 중간점 좌표 실시간 이동
     * - 우클릭 / Alt+클릭: 해당 중간점 삭제
     */
    _updateVertexHandles() {
        if (!map || !this.isActive || !this.isEditMode || map.getZoom() < 13) {
            if (this.vertexLayer) this.vertexLayer.clearLayers();
            return;
        }
        if (!this.vertexLayer) {
            this.vertexLayer = L.layerGroup().addTo(map);
        } else {
            this.vertexLayer.clearLayers();
        }
        if (!this.edgePaths || this.edgePaths.size === 0) return;

        const bounds = map.getBounds().pad(0.08);
        const icon = L.divIcon({
            className: 'rng-vertex-handle',
            html: '<div style="width:10px;height:10px;border-radius:50%;background:#f59e0b;border:2px solid #fff;box-shadow:0 0 4px rgba(0,0,0,0.65);cursor:move;"></div>',
            iconSize: [14, 14],
            iconAnchor: [7, 7]
        });

        this.edges.forEach(pair => {
            const uIdx = Math.min(pair[0], pair[1]);
            const vIdx = Math.max(pair[0], pair[1]);
            const key = `${uIdx}-${vIdx}`;
            const mids = this.edgePaths.get(key);
            if (!mids || mids.length === 0) return;
            const u = this.nodes[uIdx];
            const v = this.nodes[vIdx];
            if (!u || !v) return;
            if (!bounds.contains([u.lat, u.lng]) && !bounds.contains([v.lat, v.lng]) && !mids.some(pt => bounds.contains(pt))) {
                return;
            }
            mids.forEach((pt, mIdx) => {
                const mk = L.marker(pt, { icon, draggable: true, zIndexOffset: 900 });
                mk.bindTooltip('드래그: 이동 / 우클릭·Alt+클릭: 삭제', { direction: 'top', opacity: 0.85, offset: [0, -6] });
                mk.on('dragstart', () => {
                    this._pushUndoSnapshot();
                });
                mk.on('drag', (ev) => {
                    const ll = ev.target.getLatLng();
                    mids[mIdx] = [ll.lat, ll.lng];
                    this._refreshEdgePreviewOnly(uIdx, vIdx);
                });
                mk.on('dragend', (ev) => {
                    const ll = ev.target.getLatLng();
                    mids[mIdx] = [ll.lat, ll.lng];
                    if (this.previewLayer) this.previewLayer.clearLayers();
                    if (window.SigmaUX && window.SigmaUX.dirty) window.SigmaUX.dirty.mark('network', '연동망');
                    this.render();
                });
                mk.on('contextmenu', (ev) => {
                    if (ev.originalEvent) L.DomEvent.stop(ev.originalEvent);
                    this.removeEdgeVertex(key, mIdx);
                });
                mk.on('click', (ev) => {
                    if (ev.originalEvent) L.DomEvent.stopPropagation(ev.originalEvent);
                    if (ev.originalEvent && ev.originalEvent.altKey) {
                        this.removeEdgeVertex(key, mIdx);
                    }
                });
                mk.addTo(this.vertexLayer);
            });
        });
    },

    _refreshEdgePreviewOnly(ui, vi) {
        if (!map) return;
        if (!this.previewLayer) this.previewLayer = L.layerGroup().addTo(map);
        this.previewLayer.clearLayers();
        L.polyline(this.getEdgeLatLngs(ui, vi), {
            color: '#f59e0b',
            weight: this.baseWeight + 2,
            opacity: 0.95,
            dashArray: '4, 4'
        }).addTo(this.previewLayer);
    },

    _pushUndoSnapshot() {
        if (!Array.isArray(this._undoStack)) this._undoStack = [];
        const edgeSnap = (this.edges || []).map(p => [p[0], p[1]]);
        const pathSnap = [];
        if (this.edgePaths) {
            this.edgePaths.forEach((mids, k) => {
                pathSnap.push([k, mids.map(pt => [pt[0], pt[1]])]);
            });
        }
        this._undoStack.push({ edgeSnap, pathSnap });
        if (this._undoStack.length > 25) this._undoStack.shift();
    },

    undoLastEdit() {
        if (!Array.isArray(this._undoStack) || this._undoStack.length === 0) return false;
        const snap = this._undoStack.pop();
        if (!snap) return false;
        this.nodes.forEach(n => { if (n && n.adj) n.adj.clear(); });
        this.edges = [];
        this.edgeSet.clear();
        if (this.edgePaths) this.edgePaths.clear();
        else this.edgePaths = new Map();

        snap.edgeSnap.forEach(([ui, vi]) => {
            const u = this.nodes[ui];
            const v = this.nodes[vi];
            if (u && v) this._addEdgeRaw(u, v);
        });
        snap.pathSnap.forEach(([k, mids]) => {
            if (Array.isArray(mids) && mids.length > 0) this.edgePaths.set(k, mids);
        });
        this.render();
        if (typeof window.showToast === 'function') window.showToast('링크/곡선 편집을 실행 취소했습니다 (Ctrl+Z).', 'info');
        return true;
    },

    insertEdgeVertex(pair, segIdx, latlng) {
        this._pushUndoSnapshot();
        const uIdx = Math.min(pair[0], pair[1]);
        const vIdx = Math.max(pair[0], pair[1]);
        const key = `${uIdx}-${vIdx}`;
        if (!this.edgePaths) this.edgePaths = new Map();
        const mids = this.edgePaths.get(key) ? [...this.edgePaths.get(key)] : [];
        const insertAt = Math.max(0, Math.min(mids.length, Number.isFinite(segIdx) ? segIdx : mids.length));
        mids.splice(insertAt, 0, [latlng.lat, latlng.lng]);
        this.edgePaths.set(key, mids);
        if (window.SigmaUX && window.SigmaUX.dirty) window.SigmaUX.dirty.mark('network', '연동망');
        this.render();
    },

    removeEdgeVertex(key, mIdx) {
        if (!this.edgePaths || !this.edgePaths.has(key)) return;
        const mids = this.edgePaths.get(key);
        if (!Array.isArray(mids) || mIdx < 0 || mIdx >= mids.length) return;
        this._pushUndoSnapshot();
        mids.splice(mIdx, 1);
        if (mids.length === 0) this.edgePaths.delete(key);
        if (window.SigmaUX && window.SigmaUX.dirty) window.SigmaUX.dirty.mark('network', '연동망');
        this.render();
    },

    _findNearestEdge(latlng) {
        const edgeCount = this.edges.length;
        if (edgeCount === 0) return null;

        const p = map.latLngToLayerPoint(latlng);
        let minDist = Infinity;
        let nearest = null;

        for (let i = 0; i < edgeCount; i++) {
            const pair = this.edges[i];
            const uIdx = Math.min(pair[0], pair[1]);
            const vIdx = Math.max(pair[0], pair[1]);
            const latlngs = this.getEdgeLatLngs(uIdx, vIdx);
            if (latlngs.length < 2) continue;

            for (let s = 0; s < latlngs.length - 1; s++) {
                const a = map.latLngToLayerPoint(latlngs[s]);
                const b = map.latLngToLayerPoint(latlngs[s + 1]);
                const dist = L.LineUtil.pointToSegmentDistance(p, a, b);
                if (dist < minDist) {
                    minDist = dist;
                    nearest = { pair: [uIdx, vIdx], dist, idx: i, segIdx: s };
                    if (dist < 3) return nearest; // 충분히 가까우면 조기 종료
                }
            }
        }
        return nearest;
    },

    handleNodeClick(node) {
        if (!node) return;

        // [추가] 만약 node가 this.nodes에 속하지 않은 구버전 객체라면 최신 객체로 치환
        const targetNode = this.nodes.find(n => String(n.id) === String(node.id)) || node;

        if (this.selectedNode === targetNode) {
            // 1. 이미 선택된 노드를 다시 클릭하면 선택 해제
            this.selectedNode = null;
            this.highlightGroupId = null;
            this.render();
        } else if (this.selectedNode) {
            // 2. 다른 노드가 선택된 상태에서 두 번째 노드 클릭
            const group1 = String(this.selectedNode.group || 'default');
            const group2 = String(targetNode.group || 'default');

            if (group1 !== group2) {
                // [그룹 미일치] 선택 대상만 변경 (사용자 요청: 그룹 다르면 생성 안 됨)
                this.selectedNode = targetNode;
                this.highlightGroupId = group2;
                if (typeof selectJunction === 'function') selectJunction(targetNode.id); // [추가] 정보 탭 연동
                this.render();
            } else {
                // [그룹 일치] - 링크 토글 (있으면 삭제, 없으면 추가)
                const key = [this.selectedNode.index, targetNode.index].sort((a, b) => a - b).join('-');
                if (this.edgeSet.has(key)) {
                    // 이미 링크가 있으면 삭제
                    this._pushUndoSnapshot();
                    this._removeEdgeRaw(this.selectedNode, targetNode);
                    if (window.SigmaUX && window.SigmaUX.dirty) window.SigmaUX.dirty.mark('network', '연동망');
                    console.log("[RoadNetwork] Edge Removed:", key);
                } else {
                    // 링크가 없으면 추가 (교차 확인 후)
                    if (this._wouldIntersect(this.selectedNode, targetNode)) {
                        window.SigmaUX.toast("⚠️ 교차 링크 제한: 해당 구간을 연결하면 기존 링크와 교차하게 됩니다.", 'info');
                    } else {
                        this._pushUndoSnapshot();
                        this._addEdgeRaw(this.selectedNode, targetNode);
                        if (window.SigmaUX && window.SigmaUX.dirty) window.SigmaUX.dirty.mark('network', '연동망');
                        console.log("[RoadNetwork] Edge Created:", key);
                    }
                }
                
                // [복구] 다음 연속 편집을 위해 현재 노드를 다시 선택된 노드로 설정
                this.selectedNode = targetNode; 
                if (typeof selectJunction === 'function') selectJunction(targetNode.id); // 정보 탭 연동
                this.render();
            }
        } else {
            // 3. 아무것도 선택되지 않은 상태에서 첫 번째 노드 클릭
            this.selectedNode = targetNode;
            this.highlightGroupId = String(targetNode.group || 'default');
            if (typeof selectJunction === 'function') selectJunction(targetNode.id); // [추가] 정보 탭 연동
            this.render();
        }
    },

    removeEdge(pair) {
        this._pushUndoSnapshot();
        const u = this.nodes[pair[0]];
        const v = this.nodes[pair[1]];
        u.adj.delete(v);
        v.adj.delete(u);
        const key = `${Math.min(pair[0], pair[1])}-${Math.max(pair[0], pair[1])}`;
        this.edgeSet.delete(key);
        if (this.edgePaths) this.edgePaths.delete(key);
        const idx = this.edges.findIndex(e => e[0] === pair[0] && e[1] === pair[1]);
        if (idx !== -1) this.edges.splice(idx, 1);
        if (window.SigmaUX && window.SigmaUX.dirty) window.SigmaUX.dirty.mark('network', '연동망');
        this.render();
    }

});