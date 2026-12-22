/**
 * Road Network Generator & Editor (Beta)
 * Logic: ARN (8 Sectors) + Acyclic + Integrity Check
 * Editor: Alt+Click delete, Node-to-Node add
 */

class RoadNetworkManager {
    constructor() {
        this.nodes = [];
        this.edges = []; // Array of [uIdx, vIdx]
        this.edgePaths = new Map(); // [신규] "minIdx-maxIdx" -> [[lat, lng], ...] (중간 경유점 목록)
        this.layerGroup = null;
        this.nodeLayer = null;       // [최적화] 가시 범위 기반 노드 전용 레이어
        this.vertexLayer = null;     // [신규] 편집 모드 곡선 중간점(Vertex) 드래그 핸들 레이어
        this.labelLayer = null;      // [최적화] 가시 범위 기반 텍스트 라벨 전용 레이어
        this.isActive = false;      // 데이터 로드 여부
        this.isEditMode = false;    // 편집 가능 여부
        this.baseWeight = 5.5;        // 도로망 기본 선 굵기
        this.selectedNode = null;
        this.highlightGroupId = null;
        this.edgeSet = new Set();    // [최적화] 중복 체크용 고속 Set
        this.canvasRenderer = L.canvas({ padding: 0.5, tolerance: 20 }); 
        this._handlersSetup = false; // [최적화] 이벤트 중복 바인딩 방지 플래그
        this._updateTimer = null;    // [최적화] 뷰포트 이동 디바운스 타이머
        this._undoStack = [];        // [신규] 링크/곡선 중간점 편집 Undo 스택
    }

    /**
     * 모든 데이터 초기화 및 레이어 제거
     */
    clear() {
        this.nodes = [];
        this.edges = [];
        this.edgeSet.clear();
        if (this.edgePaths) this.edgePaths.clear();
        this.isActive = false;
        this.selectedNode = null;
        this.highlightGroupId = null;

        if (this.vertexLayer && map) {
            map.removeLayer(this.vertexLayer);
            this.vertexLayer = null;
        }

        // [핵심 수정] 잔상 방지를 위해 외부 로드된 레이어(data.js의 geoJsonLayer)도 함께 소탕
        if (typeof STATE !== 'undefined' && STATE.geoJsonLayer && window.map) {
            window.map.removeLayer(STATE.geoJsonLayer);
            STATE.geoJsonLayer = null;
        }

        if (this.layerGroup && map) {
            map.removeLayer(this.layerGroup);
            this.layerGroup = null;
        }
        if (this.nodeLayer && map) {
            map.removeLayer(this.nodeLayer);
            this.nodeLayer = null;
        }
        if (this.labelLayer && map) {
            map.removeLayer(this.labelLayer);
            this.labelLayer = null;
        }
        if (this.previewLayer && map) {
            map.removeLayer(this.previewLayer);
            this.previewLayer = null;
        }
        if (this._updateTimer) {
            clearTimeout(this._updateTimer);
            this._updateTimer = null;
        }
    }

    /**
     * 메인 생성 로직
     */
    generate(junctions) {
        if (!junctions || junctions.length === 0) return;

        // 분석 시작 전에도 기존 외부 레이어를 미리 청소하여 중복 방지
        if (typeof STATE !== 'undefined' && STATE.geoJsonLayer && window.map) {
            window.map.removeLayer(STATE.geoJsonLayer);
            STATE.geoJsonLayer = null;
        }

        console.log("[RoadNetwork] Starting generation for", junctions.length, "nodes");

        this.nodes = junctions.map((j, i) => ({
            ...j,
            index: i,
            group: String(j.group || 'default'),
            x: j.lng, // Using simple lng/lat for quadtree, roughly OK for local Seou area
            y: j.lat,
            adj: new Set()
        }));

        this.edges = [];
        this.edgeSet.clear(); // [필수] 재분석 시 중복 체크용 Set을 반드시 초기화해야 함

        const groups = {};
        this.nodes.forEach(n => {
            if (!groups[n.group]) groups[n.group] = [];
            groups[n.group].push(n);
        });
        for (const gid in groups) {
            this._processGroup(groups[gid]);
        }

        console.log("[RoadNetwork] Generation complete. Edges:", this.edges.length);
        this.isActive = true;
        this.render();
    }

    /**
     * STATE.junctions와 this.nodes 간의 정합성 유지 (인덱스·엣지·선택노드 안전 재구축)
     */
    _syncNodesInternal() {
        const junctions = Object.values(STATE.junctions || {});
        if (junctions.length === 0) return;

        // 기존 엣지와 곡선 중간점(edgePaths)을 노드 ID 쌍으로 백업 (인덱스 이동 시 엣지/곡선 어긋남 방지)
        const edgeIdPairs = (this.edges || [])
            .map(([ui, vi]) => {
                const u = this.nodes[ui];
                const v = this.nodes[vi];
                if (!u || !v) return null;
                const key = this._edgeKey(ui, vi);
                const mids = (this.edgePaths && this.edgePaths.get(key)) || null;
                const orderedMids = mids ? ((ui <= vi) ? mids.map(pt => [...pt]) : [...mids].reverse().map(pt => [...pt])) : null;
                return { uId: String(u.id), vId: String(v.id), mids: orderedMids };
            })
            .filter(Boolean);
        const prevSelectedId = this.selectedNode ? String(this.selectedNode.id) : null;

        const existingNodeMap = new Map((this.nodes || []).map(n => [String(n.id), n]));
        const newNodes = junctions.map((j, i) => {
            const idStr = String(j.id);
            const existing = existingNodeMap.get(idStr);
            if (existing) {
                existing.lat = j.lat;
                existing.lng = j.lng;
                existing.x = j.lng;
                existing.y = j.lat;
                existing.group = String(j.group || 'default');
                existing.name = j.name;
                existing.index = i;
                existing.adj = new Set();
                return existing;
            }
            return {
                ...j,
                index: i,
                group: String(j.group || 'default'),
                x: j.lng,
                y: j.lat,
                adj: new Set()
            };
        });

        this.nodes = newNodes;
        const nodeById = new Map(newNodes.map(n => [String(n.id), n]));

        // 백업된 ID 쌍 기반으로 edges, edgeSet, edgePaths, adj 일관 재구축
        this.edges = [];
        this.edgeSet.clear();
        if (this.edgePaths) this.edgePaths.clear();
        else this.edgePaths = new Map();
        edgeIdPairs.forEach(({ uId, vId, mids }) => {
            const u = nodeById.get(uId);
            const v = nodeById.get(vId);
            if (u && v) {
                this._addEdgeRaw(u, v);
                if (mids && mids.length > 0) {
                    const key = this._edgeKey(u.index, v.index);
                    this.edgePaths.set(key, (u.index <= v.index) ? mids : [...mids].reverse());
                }
            }
        });

        if (prevSelectedId) {
            this.selectedNode = nodeById.get(prevSelectedId) || null;
        }
    }

    /**
     * 특정 그룹에 대해서만 재생성 (기존 수정 데이터 보존 목적)
     */
    generateForGroup(groupId) {
        // 항상 최신 교차로 데이터를 동기화
        this._syncNodesInternal();

        if (this.nodes.length === 0) return;
        this.isActive = true;

        const gidStr = String(groupId);
        console.log("[RoadNetwork] Regenerating for group:", gidStr);

        // 1. 해당 그룹을 포함하는 기존 엣지들 제거
        for (let i = this.edges.length - 1; i >= 0; i--) {
            const [ui, vi] = this.edges[i];
            if (this.nodes[ui].group === gidStr || this.nodes[vi].group === gidStr) {
                this._removeEdgeByIndex(i);
            }
        }

        // 2. 해당 그룹 노드 선별 및 adj 초기화
        const groupNodes = this.nodes.filter(n => n.group === gidStr);
        if (groupNodes.length < 2) {
            console.log("[RoadNetwork] Group nodes < 2, cannot form network");
            this.isActive = true;
            this.render();
            return;
        }
        groupNodes.forEach(n => n.adj.clear());

        // 3. ARN 프로세스 수행
        this._processGroup(groupNodes);

        console.log("[RoadNetwork] Group analysis complete.");
        this.isActive = true;
        this.render();
    }

    /**
     * [신규] 주기(Cycle) 기준으로 연동망 생성
     */
    generateByCycle(junctions, dIdx, targetSec) {
        if (typeof STATE !== 'undefined' && STATE.geoJsonLayer && window.map) {
            window.map.removeLayer(STATE.geoJsonLayer);
            STATE.geoJsonLayer = null;
        }

        console.log("[RoadNetwork] Starting generation by cycle for", junctions.length, "nodes");

        this.nodes = junctions.map((j, i) => {
            let cycle = 0;
            if (typeof getSimContext === 'function' && typeof getLinkedSchedule === 'function' && typeof findActiveSchedIdx === 'function') {
                // [Fix] 스케줄표의 고정값이 아닌, 실제 구동되는 스플릿의 합계를 추적합니다.
                const ctx = getSimContext(j, targetSec);
                const sched = getLinkedSchedule(j, ctx.dayIdx) || (j.schedules ? j.schedules[ctx.dayIdx] : null);
                const activeIdx = (sched && Array.isArray(sched)) ? findActiveSchedIdx(sched, targetSec) : 0;
                
                const p = (j.dayPlans && j.dayPlans[ctx.dayIdx]) ? j.dayPlans[ctx.dayIdx][activeIdx] : null;
                if (p && p.splitA) {
                    // [반올림] 소수점 오차로 인한 동일주기 매칭 실패 방지
                    cycle = Math.round(p.splitA.reduce((a, b) => a + b, 0));
                }
                if (!cycle && sched && sched[activeIdx]) {
                    cycle = sched[activeIdx].cycle || 0;
                }
            } else if (typeof getCurrentOperatingCycle === 'function') {
                cycle = getCurrentOperatingCycle(j, targetSec);
            } else {
                // Fallback
                const sched = j.schedules[dIdx];
                if (sched) {
                    const activeIdx = typeof findActiveSchedIdx === 'function' ? findActiveSchedIdx(sched, targetSec) : 0;
                    if (sched[activeIdx] && sched[activeIdx].cycle > 0) cycle = sched[activeIdx].cycle;
                }
            }
            
            return {
                ...j,
                index: i,
                group: cycle > 0 ? `C${cycle}` : 'default', // 그룹을 주기로 덮어씀
                originalGroup: String(j.group || 'default'),
                x: j.lng,
                y: j.lat,
                adj: new Set()
            };
        });

        this.edges = [];
        this.edgeSet.clear();

        const groups = {};
        this.nodes.forEach(n => {
            if (n.group === 'default' || n.group === 'C0') return; // 주기가 없는 경우 제외
            if (!groups[n.group]) groups[n.group] = [];
            groups[n.group].push(n);
        });

        for (const gid in groups) {
            this._processGroup(groups[gid], true);
        }

        console.log("[RoadNetwork] Generation by cycle complete. Edges:", this.edges.length);
        this.isActive = true;
        this.render();
    }

    _processGroup(groupNodes, isCycleAnalysis = false) {
        if (groupNodes.length < 2) return;

        // Seoul area coordinate correction (1deg Lat != 1deg Lng)
        // 37.5 deg N: Cos(37.5) is approx 0.793
        const DIST_KAP = 0.793;
        const getDistSq = (a, b) => ((a.x - b.x) * DIST_KAP) ** 2 + (a.y - b.y) ** 2;

        const BASE_LIMIT = 300 / 111320; // 300m
        const BRIDGE_LIMIT = isCycleAnalysis ? (300 / 111320) : (800 / 111320); // 800m (동일주기 분석시 300m 제한)
        const distSq = (a, b) => (a.x - b.x) ** 2 + (a.y - b.y) ** 2;

        const quadtree = d3.quadtree()
            .x(d => d.x)
            .y(d => d.y)
            .addAll(groupNodes);

        // 1. ARN Step (Collect candidates)
        const candidates = [];
        groupNodes.forEach(u => {
            const sectors = Array.from({ length: 8 }, () => []);
            quadtree.visit((node, x1, y1, x2, y2) => {
                if (!node.length) {
                    do {
                        const v = node.data;
                        if (v.id !== u.id) {
                            const d2 = getDistSq(u, v);
                            if (d2 <= BASE_LIMIT ** 2) {
                                const angle = (Math.atan2(v.y - u.y, v.x - u.x) * 180 / Math.PI + 360) % 360;
                                const sIdx = Math.floor(angle / 45) % 8;
                                sectors[sIdx].push({ node: v, d2 });
                            }
                        }
                    } while (node = node.next);
                }
                return x1 > u.x + BASE_LIMIT || x2 < u.x - BASE_LIMIT || y1 > u.y + BASE_LIMIT || y2 < u.y - BASE_LIMIT;
            });

            sectors.forEach(list => {
                if (list.length > 0) {
                    list.sort((a, b) => a.d2 - b.d2);
                    const v = list[0].node;
                    // Sort ID to avoid [u,v] vs [v,u] duplicates
                    const pair = [u.index, v.index].sort((a, b) => a - b);
                    candidates.push({ u, v, d2: list[0].d2, key: pair.join('-') });
                }
            });
        });

        // 2. Add non-crossing edges sorted by distance
        const uniqueCandidates = Array.from(new Map(candidates.map(c => [c.key, c])).values());
        uniqueCandidates.sort((a, b) => a.d2 - b.d2);

        uniqueCandidates.forEach(c => {
            if (!this._wouldIntersect(c.u, c.v)) {
                this._addEdgeRaw(c.u, c.v);
            }
        });

        // 3. Connectivity Step (Bridge components with crossing check)
        this._ensureGroupConnectivity(groupNodes, BRIDGE_LIMIT);

        // 3. Global Triangle Pruning (Ensure Acyclic linear topology)
        this._pruneTrianglesInGroup(groupNodes);
    }

    _ensureGroupConnectivity(groupNodes, bridgeLimit) {
        const DIST_KAP = 0.793;
        const getDistSq = (a, b) => ((a.x - b.x) * DIST_KAP) ** 2 + (a.y - b.y) ** 2;

        const n = groupNodes.length;
        const uf = new UnionFind(n);
        const nodeToLocalIdx = new Map(groupNodes.map((node, i) => [node.id, i]));

        const sync = () => {
            groupNodes.forEach((u, i) => {
                u.adj.forEach(v => {
                    const vi = nodeToLocalIdx.get(v.id);
                    if (vi !== undefined) uf.union(i, vi);
                });
            });
        };
        sync();

        if (uf.count > 1) {
            const getComponents = () => {
                const comps = {};
                groupNodes.forEach((node, i) => {
                    const r = uf.find(i);
                    if (!comps[r]) comps[r] = [];
                    comps[r].push(node);
                });
                return comps;
            };

            for (let retry = 0; retry < 3 && uf.count > 1; retry++) {
                let comps = getComponents();
                const roots = Object.keys(comps);

                for (let i = 0; i < roots.length; i++) {
                    for (let j = i + 1; j < roots.length; j++) {
                        const r1 = roots[i]; const r2 = roots[j];
                        if (uf.find(r1) === uf.find(r2)) continue;

                        let minD2 = Infinity;
                        let bU = null; let bV = null;

                        comps[r1].forEach(u => {
                            comps[r2].forEach(v => {
                                const d2 = getDistSq(u, v);
                                if (d2 < minD2) {
                                    minD2 = d2; bU = u; bV = v;
                                }
                            });
                        });

                        if (bU && minD2 <= bridgeLimit ** 2) {
                            // 브릿지 생성 시에도 교차 여부 확인
                            if (!this._wouldIntersect(bU, bV)) {
                                this._addEdgeRaw(bU, bV);
                                uf.union(nodeToLocalIdx.get(bU.id), nodeToLocalIdx.get(bV.id));
                            }
                        }
                    }
                }
            }
        }
    }

    _pruneTrianglesInGroup(groupNodes) {
        // Seoul projection correction
        const DIST_KAP = 0.793;
        const getDistSq = (a, b) => ((a.x - b.x) * DIST_KAP) ** 2 + (a.y - b.y) ** 2;

        let changed = true;
        let limit = 0;
        while (changed && limit < 2000) {
            changed = false;
            limit++;
            // Iterate backwards to safely remove elements
            for (let i = this.edges.length - 1; i >= 0; i--) {
                const [ui, vi] = this.edges[i];
                const u = this.nodes[ui];
                const v = this.nodes[vi];

                // Ensure u and v are part of the current groupNodes
                // This check is implicitly handled if edges are only within groups,
                // but good for robustness if edges could span groups.
                // For now, assuming edges are within the group being processed.

                const dUV = getDistSq(u, v);
                for (let w of u.adj) {
                    // Check if w is also adjacent to v, forming a triangle (u,v,w)
                    if (v.adj.has(w)) {
                        // Ensure w is also in the current groupNodes if necessary
                        // (again, assuming group-internal edges)

                        const dUW = getDistSq(u, w);
                        const dVW = getDistSq(v, w);
                        const maxD2 = Math.max(dUV, dUW, dVW);

                        // Floating point epsilon handling
                        if (Math.abs(dUV - maxD2) < 1e-10) { // Current edge (u,v) is the longest
                            this._removeEdgeByIndex(i);
                            changed = true;
                            break; // Break from inner loop (w) to re-evaluate edges
                        } else if (Math.abs(dUW - maxD2) < 1e-10) { // Edge (u,w) is the longest
                            this._removeEdgeRaw(u, w);
                            changed = true;
                            break;
                        } else if (Math.abs(dVW - maxD2) < 1e-10) { // Edge (v,w) is the longest
                            this._removeEdgeRaw(v, w);
                            changed = true;
                            break;
                        }
                    }
                }
                if (changed) break; // Break from outer loop (edges) to restart iteration
            }
        }
    }

    _edgeKey(ui, vi) {
        return `${Math.min(ui, vi)}-${Math.max(ui, vi)}`;
    }

    /**
     * [곡선 링크] ui -> vi 방향의 전체 [lat, lng] 좌표 배열 반환 (양 끝점 + 중간 경유점)
     */
    getEdgeLatLngs(ui, vi) {
        const u = this.nodes[ui];
        const v = this.nodes[vi];
        if (!u || !v) return [];
        const key = this._edgeKey(ui, vi);
        const mids = (this.edgePaths && this.edgePaths.get(key)) || [];
        if (mids.length === 0) return [[u.lat, u.lng], [v.lat, v.lng]];
        const ordered = (ui <= vi) ? mids : [...mids].reverse();
        return [[u.lat, u.lng], ...ordered, [v.lat, v.lng]];
    }

    /**
     * [곡선 링크] GeoJSON LineString 저장용 [lng, lat] 좌표 배열 반환
     */
    getEdgeGeoCoords(ui, vi) {
        return this.getEdgeLatLngs(ui, vi).map(pt => [pt[1], pt[0]]);
    }

    /**
     * [곡선 링크] 폴리라인 실제 누적 거리(m) 산출
     */
    getEdgeLength(ui, vi) {
        const pts = this.getEdgeLatLngs(ui, vi);
        if (pts.length < 2) return 0;
        let sum = 0;
        const distFn = (typeof getHaversineDistance === 'function')
            ? getHaversineDistance
            : (lat1, lon1, lat2, lon2) => {
                const R = 6371000;
                const dLat = (lat2 - lat1) * Math.PI / 180;
                const dLon = (lon2 - lon1) * Math.PI / 180;
                const a = Math.sin(dLat / 2) ** 2 + Math.cos(lat1 * Math.PI / 180) * Math.cos(lat2 * Math.PI / 180) * Math.sin(dLon / 2) ** 2;
                return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
            };
        for (let i = 1; i < pts.length; i++) {
            sum += distFn(pts[i - 1][0], pts[i - 1][1], pts[i][0], pts[i][1]);
        }
        return sum;
    }

    /**
     * [곡선 링크] 교차로 ID 쌍으로 누적 거리(m) 조회 (링크 미존재 시 null 반환)
     */
    getEdgeLengthByIds(uId, vId) {
        if (!this.nodes || !this.edges || this.edges.length === 0) return null;
        const uNode = this.nodes.find(n => String(n.id) === String(uId));
        const vNode = this.nodes.find(n => String(n.id) === String(vId));
        if (!uNode || !vNode) return null;
        const key = this._edgeKey(uNode.index, vNode.index);
        if (!this.edgeSet.has(key)) return null;
        return this.getEdgeLength(uNode.index, vNode.index);
    }

    /**
     * [곡선 링크] 누적 거리 비율(0~1)에 따른 곡선 위 좌표 및 진행 방위각 보간
     */
    interpolateEdgePoint(ui, vi, ratio) {
        const pts = this.getEdgeLatLngs(ui, vi);
        if (pts.length === 0) return null;
        if (pts.length === 1) return { lat: pts[0][0], lng: pts[0][1], bearing: 0 };
        const clamped = Math.max(0, Math.min(1, Number(ratio) || 0));
        const total = this.getEdgeLength(ui, vi);
        if (total <= 0) return { lat: pts[0][0], lng: pts[0][1], bearing: 0 };
        const target = clamped * total;
        let acc = 0;
        for (let i = 1; i < pts.length; i++) {
            const seg = (typeof getHaversineDistance === 'function')
                ? getHaversineDistance(pts[i - 1][0], pts[i - 1][1], pts[i][0], pts[i][1])
                : 0;
            if (acc + seg >= target || i === pts.length - 1) {
                const t = seg > 0 ? Math.max(0, Math.min(1, (target - acc) / seg)) : 0;
                const lat = pts[i - 1][0] + t * (pts[i][0] - pts[i - 1][0]);
                const lng = pts[i - 1][1] + t * (pts[i][1] - pts[i - 1][1]);
                const bearing = Math.atan2(pts[i][1] - pts[i - 1][1], pts[i][0] - pts[i - 1][0]) * 180 / Math.PI;
                return { lat, lng, bearing };
            }
            acc += seg;
        }
        const last = pts[pts.length - 1];
        return { lat: last[0], lng: last[1], bearing: 0 };
    }

    _addEdgeRaw(u, v) {
        if (u.id === v.id || u.adj.has(v)) return;
        u.adj.add(v);
        v.adj.add(u);
        const pair = [u.index, v.index].sort((a, b) => a - b);
        const key = pair.join('-');
        if (!this.edgeSet.has(key)) {
            this.edgeSet.add(key);
            this.edges.push(pair);
        }
    }

    _removeEdgeRaw(u, v) {
        u.adj.delete(v);
        v.adj.delete(u);
        const pair = [u.index, v.index].sort((a, b) => a - b);
        const key = `${pair[0]}-${pair[1]}`;
        this.edgeSet.delete(key); // [Fix] edgeSet에서도 삭제해야 다시 추가 가능
        if (this.edgePaths) this.edgePaths.delete(key);
        const idx = this.edges.findIndex(e => e[0] === pair[0] && e[1] === pair[1]);
        if (idx !== -1) {
            this.edges.splice(idx, 1);
        }
    }

    _removeEdgeByIndex(idx) {
        const [ui, vi] = this.edges[idx];
        const u = this.nodes[ui];
        const v = this.nodes[vi];
        u.adj.delete(v);
        v.adj.delete(u);
        const key = `${Math.min(ui, vi)}-${Math.max(ui, vi)}`;
        this.edgeSet.delete(key);
        if (this.edgePaths) this.edgePaths.delete(key);
        this.edges.splice(idx, 1);
    }

    /**
     * 시각화 및 인터랙션 렌더링
     */
    render() {
        if (!map) return;
        if (!this.layerGroup) {
            this.layerGroup = L.layerGroup().addTo(map);
        } else {
            this.layerGroup.clearLayers();
            if (!map.hasLayer(this.layerGroup)) {
                this.layerGroup.addTo(map);
            }
        }

        const zoom = map.getZoom();
        const bounds = map.getBounds().pad(0.1);

        // 1. Edges Rendering (뷰포트 컬링: 확대 상태에서는 화면 내/교차 에지만 선별 렌더링)
        this.edges.forEach((pair) => {
            const u = this.nodes[pair[0]];
            const v = this.nodes[pair[1]];
            if (!u || !v) return;

            // 줌 레벨 13 이상 확대 상태에서 양 끝 노드가 모두 화면 바운드 밖이면 렌더링 생략
            if (zoom >= 13 && !bounds.contains([u.lat, u.lng]) && !bounds.contains([v.lat, v.lng])) {
                return;
            }

            const color = this._getGroupColor(u.group);
            const isHighlightGroup = (this.highlightGroupId && u.group === this.highlightGroupId);
            const latlngs = this.getEdgeLatLngs(pair[0], pair[1]);

            L.polyline(latlngs, {
                color: isHighlightGroup ? '#2ecc71' : color, // 강조 시에만 에메랄드 컬러
                weight: isHighlightGroup ? (this.baseWeight * 1.5) : this.baseWeight,
                opacity: isHighlightGroup ? 0.8 : 0.4, // 반투명 감각 강조
                lineJoin: 'round',
                lineCap: 'round',
                renderer: this.canvasRenderer,
                interactive: false,
                pane: 'overlayPane'
            }).addTo(this.layerGroup);
        });

        // 2. [핵심 최적화] 화면 가시영역(Viewport Bounds) 기반 노드, 중간점 핸들 및 라벨 선별 렌더링
        this._updateNodesView();
        this._updateVertexHandles();
        this._updateLabelsView();

        // 3. 글로벌 이벤트 핸들러 초기화 (중복 방지 플래그 적용)
        this._setupGlobalHandlers();
    }

    /**
     * [성능 극대화] 지도의 현재 가시 범위(Viewport) 내의 노드만 선별하여 CircleMarker 생성
     * - 줌 레벨 13 미만에서는 과도한 밀집 및 브라우저 프리징 방지를 위해 편집 노드 표시 생략
     * - 줌 레벨 13 이상에서만 화면 내 노드를 렌더링하여 DOM/메모리 부하 98% 절감
     */
    _updateNodesView() {
        if (!map || !this.isActive || (!this.isEditMode && !this.highlightGroupId)) {
            if (this.nodeLayer) {
                this.nodeLayer.clearLayers();
            }
            return;
        }

        if (!this.nodeLayer) {
            this.nodeLayer = L.layerGroup().addTo(map);
        } else {
            this.nodeLayer.clearLayers();
        }

        const zoom = map.getZoom();
        const bounds = map.getBounds().pad(0.08); // 가장자리 스크롤 시 부드러운 유입
        const minZoom = 13; // 교차로 노드 편집 최소 가시 줌 레벨
        const isZoomValid = (zoom >= minZoom);

        let renderedCount = 0;
        const maxNodes = 350; // 과부하 방지 상한선

        for (let i = 0; i < this.nodes.length; i++) {
            const u = this.nodes[i];
            const isSelected = (this.selectedNode === u);
            const isHighlighted = (this.highlightGroupId && u.group === this.highlightGroupId);

            if (!this.isEditMode && !isHighlighted) continue;

            // 1. 선택된 노드는 줌/화면 위치 무관하게 항상 표시
            // 2. 하이라이트된 노드는 화면 내에 있으면 표시
            // 3. 일반 편집 노드는 줌 13 이상이고 화면 내에 있을 때만 렌더링
            if (!isSelected) {
                if (!isHighlighted && !isZoomValid) continue;
                if (!bounds.contains([u.lat, u.lng])) continue;
            }

            if (renderedCount >= maxNodes && !isSelected && !isHighlighted) break;
            renderedCount++;

            // 교차로 기본 마커 캔버스(_getJunctionCanvasRenderer)와 동일 캔버스 공유 -> 편집 종료 후 유령 캔버스 클릭 가로채기 방지
            const sharedMarkerRenderer = (typeof _getJunctionCanvasRenderer === 'function')
                ? _getJunctionCanvasRenderer()
                : undefined;
            L.circleMarker([u.lat, u.lng], {
                radius: isSelected ? 12 : 10, // 노드를 큼직하게 만들어 선택 편의성 극대화
                fillColor: isSelected ? '#fbc531' : (isHighlighted ? '#ff00ff' : '#00f3ff'),
                fillOpacity: 1.0,
                color: '#fff',
                weight: isSelected ? 4 : 2,
                interactive: true,
                renderer: sharedMarkerRenderer,
                pane: 'markerPane',
                zIndexOffset: isSelected ? 5000 : 4500
            }).on('click', (e) => {
                L.DomEvent.stopPropagation(e);
                if (e && e.originalEvent) e.originalEvent._sigmaMarkerHandled = true;
                window._sigmaMarkerClickTs = (typeof performance !== 'undefined') ? performance.now() : Date.now();
                if (this.isEditMode) {
                    this.handleNodeClick(u);
                } else if (typeof selectJunction === 'function') {
                    selectJunction(u.id);
                }
            }).addTo(this.nodeLayer);
        }
    }

    /**
     * [성능 최적화] 지도의 현재 가시 범위(Viewport) 내의 노드에만 그룹 번호를 표시
     */
    _updateLabelsView() {
        if (!map || !this.isActive || (!this.isEditMode && !this.highlightGroupId)) {
            if (this.labelLayer) map.removeLayer(this.labelLayer);
            this.labelLayer = null;
            return;
        }

        // 1. 라벨 전용 레이어 초기화 (기존 화면 밖 요소 제거)
        if (!this.labelLayer) {
            this.labelLayer = L.layerGroup().addTo(map);
        } else {
            this.labelLayer.clearLayers();
        }

        const zoom = map.getZoom();
        if (zoom < 14) return; // 라벨은 줌 14 이상에서만 가독성 확보

        // 2. 현재 화면 영역(Bounds) 확보
        const bounds = map.getBounds().pad(0.05);
        const highlightedGid = this.highlightGroupId;

        // 3. 보이는 영역 내의 노드만 필터링하여 라벨 생성
        let count = 0;
        for (let i = 0; i < this.nodes.length; i++) {
            const u = this.nodes[i];
            const isHighlighted = (highlightedGid && u.group === highlightedGid);
            if (!this.isEditMode && !isHighlighted) continue;

            // 좌표가 현재 화면 영역 안에 있는지만 체크 (매우 빠름)
            if (bounds.contains([u.lat, u.lng])) {
                L.tooltip({
                    permanent: true,
                    direction: 'bottom',
                    className: 'network-group-label',
                    offset: [0, 8],
                    opacity: 0.9,
                    pane: 'tooltipPane' // 가시성 방해 금지
                })
                .setContent(`G:${u.group}`)
                .setLatLng([u.lat, u.lng])
                .addTo(this.labelLayer);

                count++;
                if (count > 250) break; // 라벨 DOM 폭주 방지
            }
        }
    }

    _setupGlobalHandlers() {
        // clear() 이후에도 previewLayer가 유실되지 않도록 항상 복원 보장
        if (!this.previewLayer && typeof map !== 'undefined' && map) {
            this.previewLayer = L.layerGroup().addTo(map);
        }
        if (this._handlersSetup) return;
        this._handlersSetup = true; // [중요 버그 수정] 이벤트 리스너 누적 방지 플래그 세팅

        // [성능] 지도 이동 및 줌 변경 시 뷰포트 내 노드와 라벨만 디바운스로 동적 갱신
        map.on('moveend zoomend', () => {
            if (this.isActive && (this.isEditMode || this.highlightGroupId)) {
                if (this._updateTimer) clearTimeout(this._updateTimer);
                this._updateTimer = setTimeout(() => {
                    this._updateNodesView();
                    this._updateVertexHandles();
                    this._updateLabelsView();
                }, 50);
            }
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
    }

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
    }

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
    }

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
    }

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
    }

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
    }

    removeEdgeVertex(key, mIdx) {
        if (!this.edgePaths || !this.edgePaths.has(key)) return;
        const mids = this.edgePaths.get(key);
        if (!Array.isArray(mids) || mIdx < 0 || mIdx >= mids.length) return;
        this._pushUndoSnapshot();
        mids.splice(mIdx, 1);
        if (mids.length === 0) this.edgePaths.delete(key);
        if (window.SigmaUX && window.SigmaUX.dirty) window.SigmaUX.dirty.mark('network', '연동망');
        this.render();
    }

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
    }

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
                        alert("⚠️ 교차 링크 제한: 해당 구간을 연결하면 기존 링크와 교차하게 됩니다.");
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
    }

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

    _getGroupColor(gid) {
        if (gid === undefined || gid === null || gid === '' || gid === 'default' || gid === 0 || gid === '0') return '#00d4ff';
        const str = String(gid);
        
        // [동일주기 분석 색상] C100, C130 등의 포맷일 경우 utils.js의 getCycleColor 재사용
        if (str.startsWith('C') && !isNaN(parseInt(str.substring(1)))) {
            const cycle = parseInt(str.substring(1));
            if (typeof getCycleColor === 'function') {
                return getCycleColor(cycle);
            }
        }

        let hash = 0;
        for (let i = 0; i < str.length; i++) {
            hash = ((hash << 5) - hash) + str.charCodeAt(i);
            hash |= 0;
        }
        return `hsl(${(Math.abs(hash) * 137.5) % 360}, 75%, 65%)`;
    }

    /**
     * 선분 교차 판별 (CCW 알고리즘)
     */
    _doIntersect(u1, v1, u2, v2) {
        // 끝점을 공유하는 경우는 교차로 보지 않음
        if (u1.id === u2.id || u1.id === v2.id || v1.id === u2.id || v1.id === v2.id) return false;

        const ccw = (a, b, c) => {
            const area = (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x);
            if (Math.abs(area) < 1e-15) return 0;
            return area > 0 ? 1 : -1;
        };

        const abc = ccw(u1, v1, u2);
        const abd = ccw(u1, v1, v2);
        const cda = ccw(u2, v2, u1);
        const cdb = ccw(u2, v2, v1);

        return (abc * abd < 0) && (cda * cdb < 0);
    }

    /**
     * 특정 선분(u-v)이 현재 그룹 내 다른 선분과 교차하는지 확인
     */
    _wouldIntersect(u, v) {
        const gid = u.group;
        for (let i = 0; i < this.edges.length; i++) {
            const [ui, vi] = this.edges[i];
            const nodeU = this.nodes[ui];
            const nodeV = this.nodes[vi];
            if (nodeU.group === gid && this._doIntersect(u, v, nodeU, nodeV)) return true;
        }
        return false;
    }

    importJSON(data) {
        if (!data || !data.features) return;

        console.log("[RoadNetwork] Importing network JSON with", data.features.length, "features");

        // [핵심 수정] 잔상 제거를 위해 기존 data.js에서 생성한 레이어가 있다면 즉시 제거
        if (typeof STATE !== 'undefined' && STATE.geoJsonLayer && window.map) {
            console.log("[RoadNetwork] Clearing external GeoJSON layer to prevent ghosting.");
            window.map.removeLayer(STATE.geoJsonLayer);
            STATE.geoJsonLayer = null;
        }

        const junctions = Object.values(STATE.junctions || {});
        if (junctions.length === 0) {
            alert("❌ 교차로 데이터가 없습니다. 먼저 교차로 CSV 파일을 불러오세요.");
            return false;
        }

        this.isActive = true;

        // 1. 노드 재생성
        this.nodes = junctions.map((j, i) => ({
            ...j,
            index: i,
            group: String(j.group || 'default'),
            x: j.lng,
            y: j.lat,
            adj: new Set()
        }));

        this.edges = [];
        this.edgeSet.clear();
        if (this.edgePaths) this.edgePaths.clear();
        
        // ID 매칭을 위한 맵 생성 (ID 정규화 처리)
        const normalizeId = (id) => String(id || "").split("-").pop().replace(/[^0-9]/g, ''); // Prefix 무시하고 숫자만 추출
        const nodeByNormId = new Map();
        this.nodes.forEach(n => {
            nodeByNormId.set(normalizeId(n.id), n);
        });

        let successCount = 0;
        let failCount = 0;

        // 2. 피쳐로부터 속성 복구
        data.features.forEach(f => {
            const uId = normalizeId(f.properties.u_id);
            const vId = normalizeId(f.properties.v_id);
            
            const u = nodeByNormId.get(uId);
            const v = nodeByNormId.get(vId);

            if (u && v) {
                this._addEdgeRaw(u, v);
                // GeoJSON LineString 중간 경유점 복원 (coordinates: [[lng, lat], ...])
                const coords = f.geometry && f.geometry.type === 'LineString' && Array.isArray(f.geometry.coordinates)
                    ? f.geometry.coordinates
                    : null;
                if (coords && coords.length > 2) {
                    const mids = coords.slice(1, -1).map(c => [Number(c[1]), Number(c[0])]).filter(pt => Number.isFinite(pt[0]) && Number.isFinite(pt[1]));
                    if (mids.length > 0) {
                        const key = this._edgeKey(u.index, v.index);
                        this.edgePaths.set(key, u.index <= v.index ? mids : mids.reverse());
                    }
                }
                successCount++;
            } else {
                failCount++;
            }
        });

        console.log(`[RoadNetwork] Import results: Success=${successCount}, Fail=${failCount}`);
        
        if (successCount > 0) {
            this.render();
            return true;
        } else {
            // [수정] 피쳐 데이터 자체가 없는 경우(예: 인천의 경우 연동링크 정보가 아직 구성 안 되어 빈 리스트일 수 있음)에는 경고창 대신 로그만 출력
            console.log(`[RoadNetwork] No matching links resolved. (Import features: ${data.features.length})`);
            return false;
        }
    }

    exportJSON() {
        // Create GeoJSON Features
        const features = this.edges.map(pair => {
            const u = this.nodes[pair[0]];
            const v = this.nodes[pair[1]];
            return {
                type: "Feature",
                geometry: {
                    type: "LineString",
                    coordinates: this.getEdgeGeoCoords(pair[0], pair[1])
                },
                properties: {
                    u_id: u.id,
                    v_id: v.id,
                    group: u.group
                }
            };
        });

        const geojson = {
            type: "FeatureCollection",
            features: features
        };

        const blob = new Blob([JSON.stringify(geojson, null, 2)], { type: 'application/json' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;

        const regionCode = (typeof window !== 'undefined' && window.CURRENT_REGION_CODE) ? window.CURRENT_REGION_CODE : 'L01';
        const filename = `db_${regionCode}_coordlink.geojson`;

        a.download = filename;
        a.click();
        URL.revokeObjectURL(url);
    }

    toggleVisibility() {
        if (!this.layerGroup) return;
        const btnVisibility = document.getElementById('btn-road-network-toggle');

        if (map.hasLayer(this.layerGroup)) {
            // [숨기기]
            map.removeLayer(this.layerGroup);
            if (this.nodeLayer && map.hasLayer(this.nodeLayer)) map.removeLayer(this.nodeLayer);
            if (this.labelLayer && map.hasLayer(this.labelLayer)) map.removeLayer(this.labelLayer);
            if (btnVisibility) btnVisibility.classList.remove('active');

            // [추가] 숨길 때 현재 모드가 이 모드라면 기본 모드로 복귀
            if (STATE.appMode === CONFIG.APP_MODE.NETWORK_EDIT) {
                AppStateMachine.setMode(CONFIG.APP_MODE.SELECT);
            }
            console.log("[RoadNetwork] Visibility OFF: Interaction state reset.");
        } else {
            // [보이기]
            map.addLayer(this.layerGroup);
            if (this.nodeLayer && !map.hasLayer(this.nodeLayer)) map.addLayer(this.nodeLayer);
            if (this.labelLayer && !map.hasLayer(this.labelLayer)) map.addLayer(this.labelLayer);
            if (btnVisibility) btnVisibility.classList.add('active');
            this.render(); // 최신 상태로 재렌더링
        }
    }
}

class UnionFind {
    constructor(n) {
        this.parent = Array.from({ length: n }, (_, i) => i);
        this.count = n;
    }
    find(i) {
        if (this.parent[i] === i) return i;
        return (this.parent[i] = this.find(this.parent[i]));
    }
    union(i, j) {
        let rootI = this.find(i);
        let rootJ = this.find(j);
        if (rootI !== rootJ) {
            this.parent[rootI] = rootJ;
            this.count--;
            return true;
        }
        return false;
    }
}

window.RoadManager = new RoadNetworkManager();

// --- UI Interface Functions ---

/**
 * 선 굵기 업데이트
 */
function updateNetworkWeight(val) {
    const weight = parseFloat(val);
    window.RoadManager.baseWeight = weight;
    document.getElementById('txt-network-weight').textContent = weight.toFixed(1) + 'px';
    if (window.RoadManager.isActive) {
        window.RoadManager.render();
    }
}

/**
 * 맵 상단 가시성 토글 (모든 연동 레이어 통합 제어)
 * @final_revision 시인성과 물리적 가시성 완벽 동기화
 */
function toggleRoadNetworkVisibility() {
    const btn = document.getElementById('btn-road-network-toggle');
    if (!btn) return;

    // 1. 타겟 상태 결정 (현재 active가 있으면 꺼야 하므로 false, 없으면 켜야 하므로 true)
    const nextShow = !btn.classList.contains('active');

    const m = window.map; // 전역 지도 객체
    if (!m) {
        console.error("[RoadNetwork] Map object not found!");
        return;
    }

    // 2. RoadManager (자동 분석 연동망) 처리
    const rm = window.RoadManager;
    if (rm && rm.isActive) {
        if (nextShow) {
            // 레이어 그룹이 없거나 분리된 경우에도 확실히 지도에 재부착 후 렌더링
            if (!rm.layerGroup) {
                rm.render();
            } else {
                if (!m.hasLayer(rm.layerGroup)) m.addLayer(rm.layerGroup);
                rm.render();
            }
        } else {
            if (rm.layerGroup && m.hasLayer(rm.layerGroup)) {
                m.removeLayer(rm.layerGroup);
            }
        }
    }

    // 3. STAT.geoJsonLayer (DB 로드 연동망) 처리
    const gj = (window.STATE && window.STATE.geoJsonLayer) ? window.STATE.geoJsonLayer : null;
    if (gj) {
        if (nextShow) {
            if (!m.hasLayer(gj)) m.addLayer(gj);
        } else {
            if (m.hasLayer(gj)) m.removeLayer(gj);
        }
    }

    // 4. 버튼 시각적 상태 강제 동기화
    if (nextShow) {
        btn.classList.add('active');
    } else {
        btn.classList.remove('active');
    }

    console.log(`[RoadNetwork] Force Visibility => ${nextShow ? 'ON' : 'OFF'}`);
}
function analyzeRoadNetwork() {
    if (!window.RoadManager) return;
    
    const mgr = window.RoadManager;
    const junctions = Object.values(STATE.junctions || {});
    if (junctions.length === 0) {
        alert("❌ 교차로 데이터가 없습니다. 먼저 교차로 CSV 파일을 불러오세요.");
        return;
    }

    // [강화] 로드된 파일 데이터가 있을 경우 명시적 경고
    if (mgr.edges.length > 0) {
        const proceed = confirm(`⚠️ [전체 분석 경고]\n현재 로드되어 있는 [${mgr.edges.length}개]의 연동구간 데이터를 '전부 삭제'하고 새로 분석하시겠습니까?\n(불러온 파일 데이터가 모두 유실됩니다)`);
        if (!proceed) return;
    }

    console.log("[RoadNetwork] Executing Total Network Analysis...");
    mgr.generate(junctions);
}

/**
 * 선택된 그룹만 분석 (불러온 파일 데이터 위에서 특정 그룹만 '수정')
 */
function analyzeSelectedGroupNetwork() {
    if (!window.RoadManager) return;
    
    const mgr = window.RoadManager;
    const junctions = Object.values(STATE.junctions || {});
    if (junctions.length === 0) {
        alert("❌ 교차로 데이터가 없어서 분석을 진행할 수 없습니다.");
        return;
    }

    // 1. 최신 그룹/노드 정보를 분석 엔진에 반영 (사전 동기화)
    mgr._syncNodesInternal();

    let targetGroupId = null;
    // 현재 선택된 노드의 그룹 찾기
    if (STATE.activeJid && STATE.junctions[STATE.activeJid]) {
        targetGroupId = String(STATE.junctions[STATE.activeJid].group);
    } 
    else if (typeof currentEditingGroup !== 'undefined' && currentEditingGroup !== null) {
        targetGroupId = String(currentEditingGroup);
    }

    if (!targetGroupId || targetGroupId === "0" || targetGroupId === "null") {
        alert("🎯 분석할 그룹을 선택해주세요.\n(교차로를 클릭하거나 그룹 메뉴에서 그룹을 선택하세요)");
        return;
    }

    const currentEdgeCount = mgr.edges.length;
    let msg = `🎯 [그룹 ${targetGroupId} 분석]\n`;
    if (currentEdgeCount > 0) {
        msg += `기존에 로드된 ${currentEdgeCount}개의 링크 중, 해당 그룹의 데이터만 '부분 수정'합니다. 계속하시겠습니까?`;
    } else {
        msg += `해당 그룹의 연동망 작성을 시작하시겠습니까?`;
    }

    const proceed = confirm(msg);
    if (!proceed) return;

    console.log(`[RoadNetwork] Partially modifying group ${targetGroupId}...`);
    mgr.generateForGroup(targetGroupId);
    mgr.render();
}

/**
 * [신규] 시간대별 동일주기 분석
 */
function analyzeCycleNetwork() {
    if (!window.RoadManager) return;
    
    const mgr = window.RoadManager;
    const junctions = Object.values(STATE.junctions || {});
    if (junctions.length === 0) {
        alert("❌ 교차로 데이터가 없습니다. 먼저 교차로 CSV 파일을 불러오세요.");
        return;
    }

    const hourSelect = document.getElementById('cycle-analyze-hour');
    const targetHour = hourSelect ? parseInt(hourSelect.value) : 12;
    const targetSec = targetHour * 3600;

    // 요일 기준은 현재 활성화된 요일 또는 기본값 0(월요일)로 설정
    const daySelect = document.querySelector('.btn-day.active');
    const dIdx = daySelect ? parseInt(daySelect.getAttribute('data-day') || 0) : 0;
    
    if (mgr.edges.length > 0) {
        const proceed = confirm(`⚠️ [전체 분석 경고]\n현재 로드되어 있는 [${mgr.edges.length}개]의 연동구간 데이터를 '전부 삭제'하고 ${targetHour}시 기준 '동일주기' 분석을 진행하시겠습니까?\n(불러온 파일 데이터가 모두 유실됩니다)`);
        if (!proceed) return;
    }

    console.log(`[RoadNetwork] Executing Cycle Network Analysis for Hour: ${targetHour}`);
    
    // RoadManager에 cycle 기준으로 생성하는 메서드 호출
    mgr.generateByCycle(junctions, dIdx, targetSec);
}

/**
 * 편집: 모드 토글
 */
function toggleNetworkEditMode() {
    if (!window.RoadManager) return;
    
    const mgr = window.RoadManager;
    const edgeCount = (mgr.edges || []).length;
    console.log(`[RoadNetwork] toggleNetworkEditMode triggered. Mode: ${STATE.appMode}, Edges: ${edgeCount}`);

    if (STATE.appMode !== CONFIG.APP_MODE.NETWORK_EDIT) {
        // [중요 수정] 빈 네트워크(edgeCount === 0)에서도 노드/라벨이 정상 표출되도록 isActive 활성화 보장
        mgr.isActive = true;
        if (edgeCount === 0) {
            console.log("[RoadNetwork] No edges loaded. Entering blank edit mode.");
        } else {
            console.log(`[RoadNetwork] Preserving ${edgeCount} loaded links for editing.`);
        }

        // 노드 동기화를 렌더링 이전에 먼저 수행하여 클릭 바인딩 정합성 보장
        if (typeof mgr._syncNodesInternal === 'function') {
            mgr._syncNodesInternal();
        }

        // 편집 모드 진입 (내부에서 isEditMode = true 설정 및 render() 호출)
        AppStateMachine.setMode(CONFIG.APP_MODE.NETWORK_EDIT);

        // 레이어 가시성 및 상단 '연동' 토글 버튼 동기화
        if (typeof map !== 'undefined' && map) {
            if (mgr.layerGroup && !map.hasLayer(mgr.layerGroup)) map.addLayer(mgr.layerGroup);
            if (mgr.nodeLayer && !map.hasLayer(mgr.nodeLayer)) map.addLayer(mgr.nodeLayer);
            if (mgr.labelLayer && !map.hasLayer(mgr.labelLayer)) map.addLayer(mgr.labelLayer);
        }
        const btnVisibility = document.getElementById('btn-road-network-toggle');
        if (btnVisibility) btnVisibility.classList.add('active');

        alert(`✏️ 편집 모드가 활성화되었습니다.\n(현재 로드된 피쳐: ${edgeCount}개)`);
    } else {
        AppStateMachine.setMode(CONFIG.APP_MODE.SELECT);
    }
}



/**
 * 내보내기: GeoJSON 저장
 */

window.exportRoadNetwork = function() {
    if (window.RoadManager) {
        window.RoadManager.exportJSON();
    } else {
        alert("연동망 관리자가 준비되지 않았습니다.");
    }
};

window.saveNetworkToDB = async function() {
    if (!window.RoadManager || !window.RoadManager.isActive || window.RoadManager.edges.length === 0) {
        alert("저장할 네트워크 데이터가 없습니다.");
        return;
    }

    let password = null;
    if (window.SigmaUX && typeof window.SigmaUX.verifyAdminPassword === 'function') {
        password = await window.SigmaUX.verifyAdminPassword('위상 연동망(GeoJSON) 데이터를 백엔드 데이터베이스에 영구 반영합니다.\n승인된 관리자만 저장할 수 있습니다.');
        if (!password) return;
    } else {
        password = prompt("위상 연동망(GeoJSON) 데이터를 백엔드 데이터베이스에 영구 반영합니다.\n승인된 관리자만 저장할 수 있습니다. 비밀번호를 입력하세요:");
        if (!password) return;
        try {
            const vResp = await fetch('/api/sim/verify-password', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ password })
            });
            const vData = await vResp.json();
            if (!vResp.ok || !vData.valid) {
                alert("비밀번호가 일치하지 않습니다: " + (vData.error || '인증 실패'));
                return;
            }
        } catch (verr) {
            alert("비밀번호 검증 중 오류가 발생했습니다: " + verr.message);
            return;
        }
    }

    const features = window.RoadManager.edges.map(pair => {
        const u = window.RoadManager.nodes[pair[0]];
        const v = window.RoadManager.nodes[pair[1]];
        return {
            type: "Feature",
            geometry: { type: "LineString", coordinates: window.RoadManager.getEdgeGeoCoords(pair[0], pair[1]) },
            properties: { u_id: u.id, v_id: v.id, group: u.group }
        };
    });
    const geojson = { type: "FeatureCollection", features: features };
    
    // Determine the active region
    const regionCode = window.CURRENT_REGION_CODE || 'L01'; 
    const fileName = `db_${regionCode}_coordlink.geojson`;
    
    try {
        const response = await fetch('/api/sim/upload-file', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ file_name: fileName, file_content: JSON.stringify(geojson), password })
        });
        const result = await response.json();
        if (result.success) {
            if (typeof invalidateSigmaCache === 'function') {
                await invalidateSigmaCache('coordlink');
            }
            if (typeof STATE !== 'undefined') {
                if (!STATE.loadedFiles) STATE.loadedFiles = {};
                STATE.loadedFiles['links'] = fileName;
            }
            if (typeof refreshDBStats === 'function') {
                refreshDBStats();
            }
            if (window.SigmaUX && window.SigmaUX.dirty) window.SigmaUX.dirty.clear('network');
            alert(`✅ 위상 연동망(${features.length}개 링크) 데이터가 성공적으로 DB에 저장되었습니다. (파일: ${fileName})`);
        } else {
            alert('DB 저장 실패: ' + (result.error || '알 수 없는 오류'));
        }
    } catch (e) {
        alert('DB 저장 오류: ' + e.message);
    }
};


/**
 * 불러오기: GeoJSON 파일 읽기
 */
function importRoadNetwork(event) {
    const junctions = Object.values(STATE.junctions || {});
    if (junctions.length === 0) {
        alert("❌ 교차로 데이터가 없습니다. 먼저 교차로 CSV 파일을 불러오세요.");
        event.target.value = ""; // 입력 초기화
        return;
    }

    const file = event.target.files[0];
    if (!file) return;

    const reader = new FileReader();
    reader.onload = (e) => {
        try {
            const data = JSON.parse(e.target.result);
            const success = window.RoadManager.importJSON(data);
            if (success) {
                // Success message removed per user request
            }
        } catch (err) {
            alert("❌ 파일 파싱 오류: 올바른 GeoJSON 형식이 아닙니다.");
            console.error(err);
        } finally {
            event.target.value = ""; // 다음 불러오기를 위해 초기화
        }
    };
    reader.readAsText(file);
}

// Compatibility with old calls if any
function toggleRoadNetworkEditor() {
    toggleNetworkEditMode();
}

// [중요] 연동구간 매니저 전역 인스턴스 생성 (중복 생성 방지)
if (!window.RoadManager) {
    window.RoadManager = new RoadNetworkManager();
}
