/**
 * SIGMA 위상 연동망 기하/곡선(edgePaths)/교차검출 모듈 (rng_geometry.js)
 * RoadNetworkManager.prototype 확장
 */
Object.assign(RoadNetworkManager.prototype, {
    _edgeKey(ui, vi) {
        return `${Math.min(ui, vi)}-${Math.max(ui, vi)}`;
    },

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
    },

    /**
     * [곡선 링크] GeoJSON LineString 저장용 [lng, lat] 좌표 배열 반환
     */
    getEdgeGeoCoords(ui, vi) {
        return this.getEdgeLatLngs(ui, vi).map(pt => [pt[1], pt[0]]);
    },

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
    },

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
    },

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
    },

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
    },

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
    },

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
    },

    /**
     * 시각화 및 인터랙션 렌더링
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
    },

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

});