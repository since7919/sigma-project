/**
 * SIGMA GIS Map Vehicle Platoon Animation Engine (map_platoon.js)
 * 
 * 시공도(TSD) 차량군 주행 시뮬레이션과 1:1 실시간 동기화되어
 * 메인 지도(Leaflet) 상의 연동구간 도로 링크를 따라 상행/하행/적신호 정차 차량군을 
 * 고성능 60fps 하드웨어 가속 Canvas로 렌더링하는 전용 모듈
 */

(function(window) {
    'use strict';

    class MapPlatoonAnimationManager {
        constructor() {
            this.canvas = null;
            this.ctx = null;
            this.isActive = false;
            this.map = null;
            this.resizeHandler = null;
        }

        /**
         * 메인 지도 캔버스 오버레이 초기화
         */
        ensureCanvas() {
            const mapObj = window.map;
            if (!mapObj || typeof mapObj.getContainer !== 'function') return false;
            this.map = mapObj;

            const mapContainer = mapObj.getContainer();
            if (!mapContainer) return false;

            if (!this.canvas) {
                let cv = document.getElementById('map-platoon-canvas');
                if (!cv) {
                    cv = document.createElement('canvas');
                    cv.id = 'map-platoon-canvas';
                    cv.style.position = 'absolute';
                    cv.style.top = '0';
                    cv.style.left = '0';
                    cv.style.width = '100%';
                    cv.style.height = '100%';
                    cv.style.pointerEvents = 'none';
                    cv.style.zIndex = '450'; // 도로선 위, 마커/툴팁 아래
                    mapContainer.appendChild(cv);
                }
                this.canvas = cv;
                this.ctx = cv.getContext('2d');

                this.resizeCanvas();

                if (!this.resizeHandler) {
                    this.resizeHandler = () => {
                        this.resizeCanvas();
                        if (this.isActive && window.TSD_ENGINE) {
                            this.render(window.TSD_ENGINE.state.simClock, window.TSD_ENGINE);
                        }
                    };
                    mapObj.on('resize zoomend moveend', this.resizeHandler);
                }
            }
            return true;
        }

        resizeCanvas() {
            if (!this.canvas || !this.map) return;
            const container = this.map.getContainer();
            if (!container) return;

            const dpr = window.devicePixelRatio || 1;
            const w = container.clientWidth;
            const h = container.clientHeight;

            if (this.canvas.width !== w * dpr || this.canvas.height !== h * dpr) {
                this.canvas.width = w * dpr;
                this.canvas.height = h * dpr;
            }
        }

        /**
         * 시뮬레이션 시작
         */
        start() {
            if (!this.ensureCanvas()) return;
            this.isActive = true;
            this.resizeCanvas();
        }

        /**
         * 시뮬레이션 정지 및 화면 클리어
         */
        stop() {
            this.isActive = false;
            this.clear();
        }

        clear() {
            if (!this.canvas || !this.ctx) return;
            const dpr = window.devicePixelRatio || 1;
            this.ctx.save();
            this.ctx.setTransform(1, 0, 0, 1, 0, 0);
            this.ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);
            this.ctx.restore();
        }

        /**
         * TSD 시공도 애니메이션 루프와 매 프레임 실시간 동기화 렌더링
         * @param {number} simClock - TSD 가상 시계 (초)
         * @param {TSDEngine} tsdEngine - 시공도 엔진 인스턴스
         */
        render(simClock, tsdEngine) {
            if (!this.isActive || !this.canvas || !this.ctx || !this.map) return;
            if (!tsdEngine || !tsdEngine.state || !tsdEngine.state.members || tsdEngine.state.members.length < 2) {
                this.clear();
                return;
            }

            try {
                const members = tsdEngine.state.members;
                const distances = tsdEngine.state.distances;
                const speeds = tsdEngine.state.segSpeeds;
                const cycle = tsdEngine.state.cycle || 100;
                const pIdx = tsdEngine.state.todIdx || 0;
                const N = members.length;
                if (!distances || distances.length < N) return;

                // 방위축 및 일계획 (캐시 및 DOM 조회 최소화)
                const axisEl = document.querySelector('input[name="tsd-axis"]:checked');
                const axis = axisEl ? axisEl.value : (tsdEngine.state.selectedAxis || 'ew');
                const daySelector = document.getElementById('tsd-day-plan');
                const dayIdx = daySelector ? parseInt(daySelector.value) : (window.STATE?.currentGroupDayTypeIdx || 0);

                // 대역폭 데이터 (캐시 재사용)
                const bandUp = tsdEngine.lastBandUp || (window.TSDAnalyzer ? window.TSDAnalyzer.calculateBandwidth('up', axis, members, distances, tsdEngine.state.totalDist, cycle, tsdEngine.state.travelTimes, dayIdx, pIdx) : null);
                const bandDown = tsdEngine.lastBandDown || (window.TSDAnalyzer ? window.TSDAnalyzer.calculateBandwidth('down', axis, members, distances, tsdEngine.state.totalDist, cycle, tsdEngine.state.travelTimes, dayIdx, pIdx) : null);

                const ctx = this.ctx;
                const dpr = window.devicePixelRatio || 1;
                const mapContainer = this.map.getContainer();

                ctx.save();
                ctx.setTransform(1, 0, 0, 1, 0, 0);
                ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);
                ctx.scale(dpr, dpr);

                // [최적화] 프레임당 교차로 화면 픽셀 좌표 1회 일괄 투영 (차량/광자마다 중복 계산 방지)
                const nodePoints = new Array(N);
                for (let i = 0; i < N; i++) {
                    const m = members[i];
                    nodePoints[i] = (m && m.lat !== undefined) ? this.map.latLngToContainerPoint([m.lat, m.lng]) : null;
                }

                // [곡선 링크 연동] 프레임당 구간별(i -> i+1) 실제 연동링크 폴리라인(직선/곡선/제외노드 경유) 1회 투영
                const segmentPaths = new Array(Math.max(0, N - 1));
                for (let i = 0; i < N - 1; i++) {
                    segmentPaths[i] = this.buildSegmentPath(members[i], members[i + 1], nodePoints[i], nodePoints[i + 1]);
                }

                // 1. 연동 링크 도로 광자 펄스 (Band Flow Photons) 렌더링
                this.drawBandPhotonsOnMap(ctx, nodePoints, segmentPaths, tsdEngine.state.travelTimes, cycle, simClock, bandUp, bandDown);

                // 2. [신규 공통화] 상행/하행 소대 차량군 및 가변 대기행렬 일괄 렌더링
                if (window.TSDAnalyzer && typeof window.TSDAnalyzer.forEachPlatoonVehicle === 'function') {
                    window.TSDAnalyzer.forEachPlatoonVehicle({
                        members, distances, speeds, axis, dayIdx, pIdx, cycle,
                        T_cur: simClock, getY: null, bandUp, bandDown,
                        trafficVolume: tsdEngine.state.trafficVolume
                    }, (st, isUp, m) => {
                        this.drawVehicle(ctx, st, isUp, m, N, nodePoints, segmentPaths);
                    });
                }

                ctx.restore();
            } catch (err) {
                console.error('[MapPlatoon] render error:', err);
            }
        }

        /**
         * 두 교차로(mFrom -> mTo) 사이의 실제 연동링크 폴리라인(곡선 중간점 및 제외된 중간 교차로 경유)을
         * 화면 픽셀 좌표 및 누적거리 배열로 변환
         */
        buildSegmentPath(mFrom, mTo, ptFrom, ptTo) {
            const fallback = (ptFrom && ptTo) ? {
                pts: [ptFrom, ptTo],
                cumLen: [0, Math.hypot(ptTo.x - ptFrom.x, ptTo.y - ptFrom.y)],
                totalLen: Math.hypot(ptTo.x - ptFrom.x, ptTo.y - ptFrom.y)
            } : null;

            const rm = window.RoadManager;
            if (!mFrom || !mTo || !rm || !Array.isArray(rm.nodes) || !rm.edgeSet || typeof rm.getEdgeLatLngs !== 'function') {
                return fallback;
            }

            const startNode = rm.nodes.find(n => String(n.id) === String(mFrom.id));
            const endNode = rm.nodes.find(n => String(n.id) === String(mTo.id));
            if (!startNode || !endNode) return fallback;

            let latlngs = null;
            const directKey = `${Math.min(startNode.index, endNode.index)}-${Math.max(startNode.index, endNode.index)}`;
            if (rm.edgeSet.has(directKey)) {
                latlngs = rm.getEdgeLatLngs(startNode.index, endNode.index);
            } else {
                // TSD에서 제외된 중간 교차로가 있을 수 있으므로 같은 그룹 내 BFS 최단 경로 탐색
                const visited = new Set([startNode.index]);
                const parent = new Map();
                const queue = [startNode];
                let found = false;
                const maxExpand = 64;
                let expanded = 0;

                while (queue.length > 0 && expanded < maxExpand) {
                    const cur = queue.shift();
                    expanded++;
                    if (cur.index === endNode.index) { found = true; break; }
                    if (!cur.adj) continue;
                    for (const nb of cur.adj) {
                        if (visited.has(nb.index)) continue;
                        if (nb.index !== endNode.index && String(nb.group) !== String(startNode.group)) continue;
                        visited.add(nb.index);
                        parent.set(nb.index, cur.index);
                        queue.push(nb);
                    }
                }

                if (found) {
                    const nodeChain = [];
                    let curIdx = endNode.index;
                    while (curIdx !== undefined) {
                        nodeChain.unshift(curIdx);
                        if (curIdx === startNode.index) break;
                        curIdx = parent.get(curIdx);
                    }
                    latlngs = [];
                    for (let k = 0; k < nodeChain.length - 1; k++) {
                        const segPts = rm.getEdgeLatLngs(nodeChain[k], nodeChain[k + 1]);
                        if (segPts.length === 0) continue;
                        if (k === 0) latlngs.push(...segPts);
                        else latlngs.push(...segPts.slice(1));
                    }
                }
            }

            if (!latlngs || latlngs.length < 2) return fallback;

            const pts = latlngs.map(ll => this.map.latLngToContainerPoint(ll));
            const cumLen = [0];
            let totalLen = 0;
            for (let k = 1; k < pts.length; k++) {
                totalLen += Math.hypot(pts[k].x - pts[k - 1].x, pts[k].y - pts[k - 1].y);
                cumLen.push(totalLen);
            }
            return { pts, cumLen, totalLen };
        }

        /**
         * 구간 경로(segPath) 위 비율(0~1) 위치의 좌표 및 진행 각도 보간
         */
        sampleSegment(segPath, ratio, reverse = false) {
            if (!segPath || !segPath.pts || segPath.pts.length < 2) return null;
            const r = Math.max(0, Math.min(1, ratio));
            const targetDist = (reverse ? (1 - r) : r) * segPath.totalLen;
            const { pts, cumLen } = segPath;

            if (segPath.totalLen <= 0) {
                return { x: pts[0].x, y: pts[0].y, heading: 0 };
            }

            let seg = 0;
            while (seg < cumLen.length - 2 && cumLen[seg + 1] < targetDist) seg++;
            const d0 = cumLen[seg];
            const d1 = cumLen[seg + 1];
            const localT = (d1 > d0) ? Math.max(0, Math.min(1, (targetDist - d0) / (d1 - d0))) : 0;

            const a = pts[seg];
            const b = pts[seg + 1];
            const x = a.x + localT * (b.x - a.x);
            const y = a.y + localT * (b.y - a.y);
            const heading = reverse
                ? Math.atan2(a.y - b.y, a.x - b.x)
                : Math.atan2(b.y - a.y, b.x - a.x);
            return { x, y, heading };
        }

        /**
         * 개별 차량을 메인 지도 좌표계 상에 정밀 렌더링 (곡선 링크 경로 추적)
         */
        drawVehicle(ctx, st, isUp, m, N, nodePoints, segmentPaths) {
            let px = 0, py = 0, heading = 0;
            const isStopped = st.isStopped;

            if (isStopped) {
                // [적신호 정차 상태]: 해당 교차로 정지선 바로 앞 대기열 (링크 곡선을 따라 뒤로 배치)
                const nodeIdx = st.nodeIdx;
                const currPt = nodePoints[nodeIdx];
                if (!currPt) return;

                const distBack = 18 + m * 11;
                const prevNodeIdx = isUp ? nodeIdx - 1 : nodeIdx + 1;
                const hasSeg = (prevNodeIdx >= 0 && prevNodeIdx < N);
                const segIdx = hasSeg ? (isUp ? prevNodeIdx : nodeIdx) : -1;
                const segPath = (segIdx >= 0 && segmentPaths) ? segmentPaths[segIdx] : null;

                if (segPath && segPath.totalLen > 1) {
                    const ratio = Math.max(0, Math.min(1, (segPath.totalLen - distBack) / segPath.totalLen));
                    const pos = this.sampleSegment(segPath, ratio, !isUp);
                    if (!pos) return;
                    px = pos.x;
                    py = pos.y;
                    heading = pos.heading;
                } else {
                    heading = 0;
                    px = currPt.x - distBack;
                    py = currPt.y;
                }

                // 대한민국 우측통행 차로 오프셋 (+3.5px)
                const nx = -Math.sin(heading);
                const ny = Math.cos(heading);
                px += nx * 3.5;
                py += ny * 3.5;

            } else {
                // [정상 주행 상태]: 실제 링크 폴리라인(곡선 포함) 누적거리 보간
                const segIdx = isUp ? st.fromNode : st.toNode;
                const segPath = (segmentPaths && segIdx >= 0 && segIdx < segmentPaths.length) ? segmentPaths[segIdx] : null;
                const r = Math.max(0, Math.min(1, st.ratio));

                if (segPath && segPath.pts.length >= 2) {
                    const pos = this.sampleSegment(segPath, r, !isUp);
                    if (!pos) return;
                    px = pos.x;
                    py = pos.y;
                    heading = pos.heading;
                } else {
                    const fromPt = nodePoints[st.fromNode];
                    const toPt = nodePoints[st.toNode];
                    if (!fromPt || !toPt) return;
                    px = fromPt.x + r * (toPt.x - fromPt.x);
                    py = fromPt.y + r * (toPt.y - fromPt.y);
                    heading = Math.atan2(toPt.y - fromPt.y, toPt.x - fromPt.x);
                }

                // 우측통행 차로 오프셋 (+3.5px)
                const nx = -Math.sin(heading);
                const ny = Math.cos(heading);
                px += nx * 3.5;
                py += ny * 3.5;
            }

            // 지도 화면 밖이면 컬링(Clipping)
            const mapContainer = this.map.getContainer();
            if (px < -50 || px > mapContainer.clientWidth + 50 || py < -50 || py > mapContainer.clientHeight + 50) return;

            // ── 실제 차량 비주얼 렌더링 ──
            ctx.save();
            ctx.translate(px, py);
            ctx.rotate(heading);

            const carLength = 13;
            const carWidth = 6.5;

            if (isStopped) {
                // [적신호 정차 렌더링]: 강렬한 레드 네온 브레이크 펄스
                ctx.shadowColor = '#ef4444';
                ctx.shadowBlur = 10;
                ctx.fillStyle = '#b91c1c';
                ctx.strokeStyle = '#fca5a5';
                ctx.lineWidth = 1.2;

                ctx.beginPath();
                if (typeof ctx.roundRect === 'function') {
                    ctx.roundRect(-carLength / 2, -carWidth / 2, carLength, carWidth, 2.5);
                } else {
                    ctx.rect(-carLength / 2, -carWidth / 2, carLength, carWidth);
                }
                ctx.fill();
                ctx.stroke();

                // 후방 브레이크등 점등
                ctx.shadowColor = '#ff1744';
                ctx.shadowBlur = 6;
                ctx.fillStyle = '#ff1744';
                ctx.fillRect(-carLength / 2 - 1, -carWidth / 2 + 1, 2, carWidth - 2);

                // 정차 대기 잔여 시간 배지 (선두 차량 m=0에만 간결 표출)
                if (m === 0 && st.waitTimeRem !== undefined) {
                    ctx.rotate(-heading); // 글씨는 수평 유지
                    ctx.shadowBlur = 0;
                    ctx.fillStyle = 'rgba(239, 68, 68, 0.95)';
                    ctx.beginPath();
                    if (typeof ctx.roundRect === 'function') {
                        ctx.roundRect(8, -18, 38, 13, 3);
                    } else {
                        ctx.rect(8, -18, 38, 13);
                    }
                    ctx.fill();
                    ctx.strokeStyle = '#fca5a5';
                    ctx.lineWidth = 0.8;
                    ctx.stroke();

                    ctx.fillStyle = '#ffffff';
                    ctx.font = 'bold 8px "JetBrains Mono", monospace';
                    ctx.textAlign = 'center';
                    ctx.fillText(`대기 ${Math.ceil(st.waitTimeRem)}s`, 27, -8.5);
                }

            } else {
                // [정상 주행 렌더링]: 사이언(상행) / 민트(하행) 네온 캡슐 & 헤드라이트 빔
                const themeColor = isUp ? '#38bdf8' : '#34d399';
                const bodyColor = isUp ? '#0284c7' : '#059669';

                // 1) 전방 헤드라이트 라이트 빔 (Light Cone)
                const beamGrad = ctx.createRadialGradient(carLength / 2, 0, 1, carLength / 2 + 14, 0, 10);
                beamGrad.addColorStop(0, isUp ? 'rgba(56, 189, 248, 0.45)' : 'rgba(52, 211, 153, 0.45)');
                beamGrad.addColorStop(1, 'rgba(0, 0, 0, 0)');
                ctx.fillStyle = beamGrad;
                ctx.beginPath();
                ctx.arc(carLength / 2, 0, 14, -Math.PI / 4, Math.PI / 4);
                ctx.fill();

                // 2) 차량 본체
                ctx.shadowColor = themeColor;
                ctx.shadowBlur = 9;
                ctx.fillStyle = bodyColor;
                ctx.strokeStyle = '#ffffff';
                ctx.lineWidth = 1.0;

                ctx.beginPath();
                if (typeof ctx.roundRect === 'function') {
                    ctx.roundRect(-carLength / 2, -carWidth / 2, carLength, carWidth, 2.5);
                } else {
                    ctx.rect(-carLength / 2, -carWidth / 2, carLength, carWidth);
                }
                ctx.fill();
                ctx.stroke();

                // 윈도우 글래스
                ctx.shadowBlur = 0;
                ctx.fillStyle = 'rgba(255, 255, 255, 0.9)';
                ctx.fillRect(-1.5, -carWidth / 2 + 1.2, 3, carWidth - 2.4);

                // 전방 헤드라이트 도트
                ctx.fillStyle = '#ffffff';
                ctx.fillRect(carLength / 2 - 1, -carWidth / 2 + 1, 1.5, 1.5);
                ctx.fillRect(carLength / 2 - 1, carWidth / 2 - 2.5, 1.5, 1.5);
            }

            ctx.restore();
        }

        /**
         * 연동 대역(Band)을 따라 도로 링크 선(곡선 포함)을 부드럽게 흐르는 광자 펄스
         */
        drawBandPhotonsOnMap(ctx, nodePoints, segmentPaths, travelTimes, cycle, simClock, bandUp, bandDown) {
            const N = nodePoints.length;
            if (!travelTimes || travelTimes.length < N) return;
            const totalTT = travelTimes[N - 1] || 1;
            const numPhotons = 6;
            const cycleProgress = ((simClock % cycle) + cycle) % cycle / cycle;

            // 상행 광자 펄스 (Cyan)
            if (bandUp && bandUp.width > 0) {
                ctx.save();
                ctx.fillStyle = 'rgba(56, 189, 248, 0.9)';
                ctx.shadowColor = '#38bdf8';
                ctx.shadowBlur = 6;

                for (let p = 0; p < numPhotons; p++) {
                    const frac = (p / numPhotons + cycleProgress) % 1.0;
                    const tau = frac * totalTT;

                    let i = 0;
                    while (i < N - 2 && travelTimes[i + 1] < tau) i++;
                    const t0 = travelTimes[i], t1 = travelTimes[i + 1];
                    const ratio = (t1 > t0) ? Math.min(1, Math.max(0, (tau - t0) / (t1 - t0))) : 0;

                    const segPath = segmentPaths ? segmentPaths[i] : null;
                    const pos = segPath ? this.sampleSegment(segPath, ratio, false) : null;
                    if (pos) {
                        ctx.beginPath();
                        ctx.arc(pos.x, pos.y, 2.8, 0, Math.PI * 2);
                        ctx.fill();
                    }
                }
                ctx.restore();
            }

            // 하행 광자 펄스 (Mint)
            if (bandDown && bandDown.width > 0) {
                ctx.save();
                ctx.fillStyle = 'rgba(52, 211, 153, 0.9)';
                ctx.shadowColor = '#34d399';
                ctx.shadowBlur = 6;

                for (let p = 0; p < numPhotons; p++) {
                    const frac = (p / numPhotons + cycleProgress) % 1.0;
                    const tau = frac * totalTT;

                    let i = 0;
                    while (i < N - 2 && travelTimes[i + 1] < tau) i++;
                    const t0 = travelTimes[i], t1 = travelTimes[i + 1];
                    const ratio = (t1 > t0) ? Math.min(1, Math.max(0, (tau - t0) / (t1 - t0))) : 0;

                    const segIdx = N - 2 - i;
                    const segPath = (segmentPaths && segIdx >= 0) ? segmentPaths[segIdx] : null;
                    const pos = segPath ? this.sampleSegment(segPath, ratio, true) : null;
                    if (pos) {
                        ctx.beginPath();
                        ctx.arc(pos.x, pos.y, 2.8, 0, Math.PI * 2);
                        ctx.fill();
                    }
                }
                ctx.restore();
            }
        }
    }

    // 전역 싱글톤 인스턴스 노출
    window.MapPlatoonRenderer = new MapPlatoonAnimationManager();

})(window);
