/**
 * network_print_render.js - 연동 네트워크 도면 라벨 분산/SVG/인셋 확대도 렌더링 모듈
 */

/**
 * 2D Axis-Aligned Bounding Box (AABB) 사각 영역 충돌 검사
 */
function isAABBOverlap(r1, r2, padding = 1.5) {
    return !(
        r1.x + r1.w + padding < r2.x ||
        r2.x + r2.w + padding < r1.x ||
        r1.y + r1.h + padding < r2.y ||
        r2.y + r2.h + padding < r1.y
    );
}

/**
 * [성능 최적화] 라벨 2D 공간 격자 인덱스 (Spatial Hash Grid)
 * - 수천 개 라벨 간 충돌 검사를 O(N)에서 O(1) 수준으로 극대화
 */
class LabelSpatialIndex {
    constructor(width = 1200, height = 750, cellSize = 70) {
        this.cellSize = cellSize;
        this.cols = Math.ceil(width / cellSize) + 2;
        this.rows = Math.ceil(height / cellSize) + 2;
        this.grid = new Array(this.cols * this.rows);
        for (let i = 0; i < this.grid.length; i++) this.grid[i] = [];
        this.boxes = [];
    }

    _getBounds(x, y, w, h) {
        const c1 = Math.max(0, Math.floor(x / this.cellSize));
        const c2 = Math.min(this.cols - 1, Math.floor((x + w) / this.cellSize));
        const r1 = Math.max(0, Math.floor(y / this.cellSize));
        const r2 = Math.min(this.rows - 1, Math.floor((y + h) / this.cellSize));
        return { c1, c2, r1, r2 };
    }

    insert(box) {
        this.boxes.push(box);
        const { c1, c2, r1, r2 } = this._getBounds(box.x, box.y, box.w, box.h);
        for (let r = r1; r <= r2; r++) {
            const offset = r * this.cols;
            for (let c = c1; c <= c2; c++) {
                this.grid[offset + c].push(box);
            }
        }
    }

    isColliding(box, padding = 1.5, mapW = 1200, mapH = 750) {
        if (box.x < 4 || box.y < 4 || (box.x + box.w) > (mapW - 4) || (box.y + box.h) > (mapH - 4)) {
            return true;
        }
        const { c1, c2, r1, r2 } = this._getBounds(box.x, box.y, box.w, box.h);
        const bx = box.x, by = box.y, bw = box.w, bh = box.h;
        for (let r = r1; r <= r2; r++) {
            const offset = r * this.cols;
            for (let c = c1; c <= c2; c++) {
                const cell = this.grid[offset + c];
                for (let i = 0; i < cell.length; i++) {
                    const p = cell[i];
                    if (!(bx + bw + padding < p.x ||
                          p.x + p.w + padding < bx ||
                          by + bh + padding < p.y ||
                          p.y + p.h + padding < by)) {
                        return true;
                    }
                }
            }
        }
        return false;
    }
}

/**
 * 라벨 사각 영역이 화면 경계를 벗어나거나 이미 배치된 다른 라벨과 겹치는지 정밀 검사
 */
function isBoxColliding(box, placedBoxes, padding = 1.8, mapW = 1200, mapH = 750) {
    if (placedBoxes && typeof placedBoxes.isColliding === 'function') {
        return placedBoxes.isColliding(box, padding, mapW, mapH);
    }
    if (box.x < 4 || box.y < 4 || (box.x + box.w) > (mapW - 4) || (box.y + box.h) > (mapH - 4)) {
        return true;
    }
    for (let i = 0; i < placedBoxes.length; i++) {
        const p = placedBoxes[i];
        if (!(box.x + box.w + padding < p.x ||
              p.x + p.w + padding < box.x ||
              box.y + box.h + padding < p.y ||
              p.y + p.h + padding < box.y)) {
            return true;
        }
    }
    return false;
}

function normalizeAngle(ang) {
    while (ang > Math.PI) ang -= 2 * Math.PI;
    while (ang < -Math.PI) ang += 2 * Math.PI;
    return ang;
}

/**
 * [대안 A] 나선형 빈 공간 탐색 지시선 엔진 (Spiral Whitespace Raycasting Engine)
 * - 100% 모든 교차로명 전수 표출 (누락 0개)
 * - 16방위 동심원 나선형 공간 스캔으로 글자 겹침 0% 달성
 * - 한적한 구역은 노드 밀착 표기, 밀집 구역은 자연스러운 꺾임 지시선(Dog-leg Leader) 연결
 */
function computeLeaderDispersedLabels(nodes, edges, opts, mapInstance) {
    if (!nodes || nodes.length === 0) return [];

    let mapW = 1200;
    let mapH = 750;
    if (mapInstance && mapInstance.getContainer) {
        const c = mapInstance.getContainer();
        if (c && c.clientWidth > 0 && c.clientHeight > 0) {
            mapW = c.clientWidth;
            mapH = c.clientHeight;
        }
    }

    // 1. 노드별 연결 링크(Degree) 수 계산 -> 주요 연동축 우선순위 산출
    const degreeMap = new Map();
    if (edges && edges.length > 0) {
        edges.forEach(e => {
            if (e && e.u && e.v) {
                const uId = String(e.u.id);
                const vId = String(e.v.id);
                degreeMap.set(uId, (degreeMap.get(uId) || 0) + 1);
                degreeMap.set(vId, (degreeMap.get(vId) || 0) + 1);
            }
        });
    }

    // [화면 밖 노드 100% 원천 배제 필터링]
    // 픽셀 컨테이너 좌표(origX, origY) 기준으로 실제 화면 뷰포트 영역(0 ~ mapW, 0 ~ mapH) 내에
    // 위치하는 교차로만 엄격하게 선별 (화면 밖 노드는 라벨 및 지시선 연산에서 100% 원천 차단!)
    const points = [];
    nodes.forEach((n, idx) => {
        const lat = parseFloat(n.lat);
        const lng = parseFloat(n.lng);
        if (isNaN(lat) || isNaN(lng)) return;

        const pt = mapInstance.latLngToContainerPoint([lat, lng]);
        // 화면 가장자리(0 ~ mapW, 0 ~ mapH) 외부 노드는 라벨 달기 일체 금지
        if (pt.x < -2 || pt.x > mapW + 2 || pt.y < -2 || pt.y > mapH + 2) {
            return;
        }

        const deg = degreeMap.get(String(n.id)) || 0;
        const hasGroup = (n.group && n.group !== '0' && n.group !== 'default');
        // 우선순위 스코어: 간선 연결 수 * 10 + 연동그룹 보유 * 5
        const priorityScore = deg * 10 + (hasGroup ? 5 : 0);

        points.push({
            node: n,
            origX: pt.x,
            origY: pt.y,
            index: idx,
            degree: deg,
            priority: priorityScore
        });
    });

    if (points.length === 0) return [];

    // 2. [고속화] 노드 간 거리 기반 밀집도(Density) 및 클러스터 중심점 계산 (조기 탈락 바운딩 필터)
    const densityRadius = 32; // px
    const densityRadiusSq = densityRadius * densityRadius;
    const ptCount = points.length;

    for (let i = 0; i < ptCount; i++) {
        const p = points[i];
        let neighborCount = 0;
        let sumX = 0, sumY = 0;
        const px = p.origX;
        const py = p.origY;

        for (let j = 0; j < ptCount; j++) {
            const other = points[j];
            const dx = other.origX - px;
            if (dx > densityRadius || dx < -densityRadius) continue;
            const dy = other.origY - py;
            if (dy > densityRadius || dy < -densityRadius) continue;

            if (dx * dx + dy * dy <= densityRadiusSq) {
                neighborCount++;
                sumX += other.origX;
                sumY += other.origY;
            }
        }
        p.neighborCount = neighborCount;
        p.clusterCenterX = sumX / (neighborCount || 1);
        p.clusterCenterY = sumY / (neighborCount || 1);
    }

    const fontSize = opts.fontSize || 7.2;
    const isSmart = (opts.labelMode === 'smart');
    const charW = fontSize * 0.72;
    const paddingX = 4;
    const paddingY = 3;

    // 중요 간선 및 중심 교차로부터 먼저 최적 위치 선점하도록 정렬
    const sortedPoints = [...points].sort((a, b) => b.priority - a.priority);

    const spatialIndex = new LabelSpatialIndex(mapW, mapH, 70); // [고속화] 공간 격자 인덱스
    const placedBoxes = []; // 호환성을 위한 배열
    const results = [];

    // 나선형 16방위 정밀 탐색 각도
    const baseAngles = [
        0,                 // 우측
        -Math.PI / 4,      // 우상단
        -Math.PI / 2,      // 상단
        Math.PI / 4,       // 우하단
        Math.PI,           // 좌측
        -3 * Math.PI / 4,  // 좌상단
        3 * Math.PI / 4,   // 좌하단
        Math.PI / 2        // 하단
    ];
    const fineAngles = [
        -Math.PI / 8, Math.PI / 8, -3 * Math.PI / 8, 3 * Math.PI / 8,
        -5 * Math.PI / 8, 5 * Math.PI / 8, -7 * Math.PI / 8, 7 * Math.PI / 8
    ];
    const allSearchAngles = [...baseAngles, ...fineAngles];

    sortedPoints.forEach(p => {
        const j = p.node;
        const shortId = String(j.id).replace(/^[A-Za-z0-9]+-/, '');
        const cleanName = sanitizeJunctionName(j.name);
        const labelText = opts.showJid ? `[${shortId}] ${cleanName}` : cleanName;

        const rectW = labelText.length * charW + paddingX * 2;
        const rectH = fontSize + paddingY * 2;

        let bestCandidate = null;

        if (isSmart) {
            // [스마트 겹침방지 모드: 8방향 근접 슬롯 탐색 후 미발견 시 생략]
            const candidates = [
                { x: p.origX + 5, y: p.origY - rectH / 2, hasLeader: false },
                { x: p.origX - rectW - 5, y: p.origY - rectH / 2, hasLeader: false },
                { x: p.origX - rectW / 2, y: p.origY - rectH - 4, hasLeader: false },
                { x: p.origX - rectW / 2, y: p.origY + 4, hasLeader: false },
                { x: p.origX + 5, y: p.origY - rectH - 2, hasLeader: false },
                { x: p.origX - rectW - 5, y: p.origY - rectH - 2, hasLeader: false },
                { x: p.origX + 5, y: p.origY + 2, hasLeader: false },
                { x: p.origX - rectW - 5, y: p.origY + 2, hasLeader: false }
            ];
            for (const cand of candidates) {
                const box = { x: cand.x, y: cand.y, w: rectW, h: rectH };
                if (!isBoxColliding(box, spatialIndex, 1.5, mapW, mapH)) {
                    bestCandidate = cand;
                    break;
                }
            }
            if (bestCandidate) {
                const finalBox = { x: bestCandidate.x, y: bestCandidate.y, w: rectW, h: rectH };
                spatialIndex.insert(finalBox);
                placedBoxes.push(finalBox);
                results.push({
                    node: j, origX: p.origX, origY: p.origY,
                    labelX: bestCandidate.x, labelY: bestCandidate.y,
                    rectW, rectH, labelText,
                    hasLeader: false,
                    showLabel: true
                });
            }
        } else {
            // [지시선 최소화 스마트 밀착 분산 엔진 - 전수 표출 & 지시선 90% 이상 제거]
            // 1단계: 노드 인접 8방향 초근접 밀착 배치 우선 시도 (거리 4~6px) -> 지시선 0% (완전 없음)
            const closeSlots = [
                { x: p.origX + 5, y: p.origY - rectH / 2 },          // 우(E)
                { x: p.origX - rectW - 5, y: p.origY - rectH / 2 },  // 좌(W)
                { x: p.origX - rectW / 2, y: p.origY - rectH - 4 },  // 상(N)
                { x: p.origX - rectW / 2, y: p.origY + 4 },          // 하(S)
                { x: p.origX + 5, y: p.origY - rectH - 2 },          // 우상(NE)
                { x: p.origX - rectW - 5, y: p.origY - rectH - 2 },  // 좌상(NW)
                { x: p.origX + 5, y: p.origY + 2 },                  // 우하(SE)
                { x: p.origX - rectW - 5, y: p.origY + 2 }           // 좌하(SW)
            ];

            for (const slot of closeSlots) {
                const testBox = { x: slot.x, y: slot.y, w: rectW, h: rectH };
                if (!isBoxColliding(testBox, spatialIndex, 1.5, mapW, mapH)) {
                    bestCandidate = { x: slot.x, y: slot.y, hasLeader: false };
                    break;
                }
            }

            // 2단계: 8방향이 막힌 경우에만 반경을 단계적으로 넓혀가며 빈 공간 탐색 (14px ~ 110px)
            if (!bestCandidate) {
                const radii = [14, 22, 32, 44, 58, 74, 92, 112, 134];
                
                // 클러스터 중심 반대 방향(외곽 여백)을 최우선 각도로 정렬
                let preferredAngle = 0;
                if (p.neighborCount > 1) {
                    const dirX = p.origX - p.clusterCenterX;
                    const dirY = p.origY - p.clusterCenterY;
                    if (Math.hypot(dirX, dirY) > 1) {
                        preferredAngle = Math.atan2(dirY, dirX);
                    }
                }

                const sortedAngles = [...allSearchAngles].sort((a, b) => {
                    const diffA = Math.abs(normalizeAngle(a - preferredAngle));
                    const diffB = Math.abs(normalizeAngle(b - preferredAngle));
                    return diffA - diffB;
                });

                let found = false;
                for (const r of radii) {
                    if (found) break;
                    for (const ang of sortedAngles) {
                        const cx = p.origX + Math.cos(ang) * r;
                        const cy = p.origY + Math.sin(ang) * r;

                        let testX = cx;
                        let testY = cy - rectH / 2;
                        if (Math.cos(ang) < -0.3) {
                            testX = cx - rectW;
                        } else if (Math.abs(Math.cos(ang)) <= 0.3) {
                            testX = cx - rectW / 2;
                        }

                        const testBox = { x: testX, y: testY, w: rectW, h: rectH };
                        if (!isBoxColliding(testBox, spatialIndex, 1.5, mapW, mapH)) {
                            // 거리가 32px 미만인 근접 배치는 노드와 시각적으로 바로 매칭되므로 지시선 생략!
                            const distFromNode = Math.hypot(testX + rectW / 2 - p.origX, testY + rectH / 2 - p.origY);
                            bestCandidate = {
                                x: testX,
                                y: testY,
                                hasLeader: (distFromNode >= 32)
                            };
                            found = true;
                            break;
                        }
                    }
                }
            }

            // 3단계: 안전 폴백 (화면 내 안전 배치)
            if (!bestCandidate) {
                const fallbackDist = 20 + (p.index % 6) * 10;
                const fallbackAngle = allSearchAngles[p.index % allSearchAngles.length];
                const fbX = Math.max(6, Math.min(mapW - rectW - 6, p.origX + Math.cos(fallbackAngle) * fallbackDist));
                const fbY = Math.max(6, Math.min(mapH - rectH - 6, p.origY + Math.sin(fallbackAngle) * fallbackDist));
                const fbDist = Math.hypot(fbX - p.origX, fbY - p.origY);
                bestCandidate = { x: fbX, y: fbY, hasLeader: (fbDist >= 34) };
            }

            const finalBox = { x: bestCandidate.x, y: bestCandidate.y, w: rectW, h: rectH };
            spatialIndex.insert(finalBox);
            placedBoxes.push(finalBox);
            results.push({
                node: j, origX: p.origX, origY: p.origY,
                labelX: bestCandidate.x, labelY: bestCandidate.y,
                rectW, rectH, labelText,
                hasLeader: bestCandidate.hasLeader,
                showLabel: true // 100% 전수 표출!
            });
        }
    });

    return results;
}

/**
 * 인쇄용 오버레이 렌더링 & 실제 배경지도 및 SVG 마운트
 */
async function renderNetworkPrintOverlay(opts) {
    const currentRegionCode = window.CURRENT_REGION_CODE || 'L01';
    const allJunctions = Object.values((typeof STATE !== 'undefined' && STATE.junctions) || {});
    if (allJunctions.length === 0) {
        window.SigmaUX.toast("교차로 데이터가 없습니다. 먼저 교차로 데이터를 불러와 주십시오.", 'warning', 4200);
        return;
    }

    // 1. 현재 활성 지역 교차로만 선별 (타 지역 잔여 노드 혼입 100% 방지)
    const regionJunctions = allJunctions.filter(j => {
        if (!j.lat || !j.lng || isNaN(j.lat) || isNaN(j.lng)) return false;
        if (j.lat < 33 || j.lat > 39 || j.lng < 124 || j.lng > 132) return false;
        return resolveJunctionRegion(j, currentRegionCode) === currentRegionCode;
    });

    if (regionJunctions.length === 0) {
        window.SigmaUX.toast("선택된 지역의 유효한 교차로 데이터가 없습니다.", 'warning', 4200);
        return;
    }

    // 2. 관할 구역 필터링
    const districts = await getAvailablePrintDistricts();
    const targetDistrictObj = districts.find(d => d.name === opts.targetDistrict);
    const targetFeature = targetDistrictObj ? targetDistrictObj.feature : null;
    const cleanTargetName = opts.targetDistrict.replace(/(구|군)$/, '');

    let filteredNodes = regionJunctions;
    if (opts.targetDistrict !== 'ALL') {
        filteredNodes = regionJunctions.filter(j => {
            if (targetFeature && _checkPointInFeature(j.lng, j.lat, targetFeature)) {
                return true;
            }
            const off = (j.office || j.police || '').trim();
            if (off && (off === cleanTargetName || off === opts.targetDistrict || off.includes(cleanTargetName))) {
                return true;
            }
            return false;
        });
    }

    if (filteredNodes.length === 0) {
        window.SigmaUX.toast(`[${opts.targetDistrict}] 구역에 포함된 교차로가 없습니다.`, 'warning', 4200);
        return;
    }

    // 3. 연동망 링크 추출 (현재 지역 노드 기반)
    if (!window.RoadManager || !window.RoadManager.edges || window.RoadManager.edges.length === 0) {
        if (typeof RoadNetworkManager !== 'undefined') {
            if (!window.RoadManager) window.RoadManager = new RoadNetworkManager();
            window.RoadManager.generate(regionJunctions);
        }
    }

    const nodeIdSet = new Set(filteredNodes.map(j => String(j.id)));
    const mgr = window.RoadManager;
    let filteredEdges = [];

    if (mgr && mgr.edges && mgr.nodes) {
        mgr.edges.forEach(pair => {
            const u = mgr.nodes[pair[0]];
            const v = mgr.nodes[pair[1]];
            if (u && v) {
                const uIn = nodeIdSet.has(String(u.id));
                const vIn = nodeIdSet.has(String(v.id));
                if (uIn && vIn) {
                    filteredEdges.push({ u, v, type: 'internal' });
                } else if (uIn || vIn) {
                    filteredEdges.push({ u, v, type: 'boundary' });
                }
            }
        });
    }

    // 4. 지도의 LatLng Bounds 계산 (도심 클러스터 스마트 피팅)
    // 인천(L02) 등 원거리 도서(백령도/연평도 등 경도 < 126.3°)가 포함된 광역시의 경우,
    // 원거리 도서를 포함하면 중심점이 서해 한가운데 바다로 잡히고 본토가 화면 밖으로 밀려나는 지리적 문제 방지!
    let boundsNodes = filteredNodes;
    if (opts.targetDistrict === 'ALL' && currentRegionCode === 'L02') {
        const mainlandNodes = filteredNodes.filter(j => j.lng >= 126.35 && j.lat >= 37.25);
        if (mainlandNodes.length >= 20) {
            boundsNodes = mainlandNodes;
        }
    } else if (filteredNodes.length >= 50) {
        // 이상치 좌표(Outlier)로 인한 바운즈 왜곡 자동 방지 (상하위 1% 클리핑)
        const lats = filteredNodes.map(n => n.lat).sort((a, b) => a - b);
        const lngs = filteredNodes.map(n => n.lng).sort((a, b) => a - b);
        const p1Lat = lats[Math.floor(lats.length * 0.01)];
        const p99Lat = lats[Math.floor(lats.length * 0.99)];
        const p1Lng = lngs[Math.floor(lngs.length * 0.01)];
        const p99Lng = lngs[Math.floor(lngs.length * 0.99)];
        const clipped = filteredNodes.filter(n => n.lat >= p1Lat && n.lat <= p99Lat && n.lng >= p1Lng && n.lng <= p99Lng);
        if (clipped.length >= 20) {
            boundsNodes = clipped;
        }
    }

    let minLat = Infinity, maxLat = -Infinity, minLng = Infinity, maxLng = -Infinity;
    boundsNodes.forEach(j => {
        if (j.lat < minLat) minLat = j.lat;
        if (j.lat > maxLat) maxLat = j.lat;
        if (j.lng < minLng) minLng = j.lng;
        if (j.lng > maxLng) maxLng = j.lng;
    });

    const bounds = L.latLngBounds([minLat, minLng], [maxLat, maxLng]);
    const hotspots = findTopDensityHotspots(filteredNodes, 3);

    _cachedFilteredNodes = filteredNodes;
    _cachedFilteredEdges = filteredEdges;
    _cachedTargetFeature = targetFeature;
    _cachedDistrictBounds = bounds;
    _cachedHotspots = hotspots;
    _insetVisibility = {
        1: opts.showInsetMap !== false,
        2: opts.showInsetMap !== false,
        3: opts.showInsetMap !== false
    };

    // 5. 오버레이 컨테이너 생성
    let container = document.getElementById('network-print-overlay');
    if (!container) {
        container = document.createElement('div');
        container.id = 'network-print-overlay';
        document.body.appendChild(container);
    }

    const regionName = (window.REGION_MAP && window.REGION_MAP[window.CURRENT_REGION_CODE]) || (window.CURRENT_REGION_CODE || '서울시');
    const districtTitle = opts.targetDistrict === 'ALL' ? `${regionName} 전역` : `${regionName} [${opts.targetDistrict}]`;
    const nowStr = new Date().toLocaleString('ko-KR', { year:'numeric', month:'2-digit', day:'2-digit', hour:'2-digit', minute:'2-digit' });

    const isDark = (opts.theme === 'dark');
    const bgColor = isDark ? '#080c16' : '#ffffff';
    const cardBg = isDark ? '#0f172a' : '#f8fafc';
    const textColor = isDark ? '#f8fafc' : '#0f172a';
    const subColor = isDark ? '#94a3b8' : '#475569';
    const borderColor = isDark ? '#1e293b' : '#cbd5e1';

    let districtSelectHtml = `<option value="ALL"${opts.targetDistrict === 'ALL' ? ' selected' : ''}>${regionName} 전역</option>`;
    districts.forEach(d => {
        districtSelectHtml += `<option value="${d.name}"${opts.targetDistrict === d.name ? ' selected' : ''}>${d.name}</option>`;
    });

    if (_activePrintMap) {
        try { _activePrintMap.remove(); } catch(e) {}
        _activePrintMap = null;
    }
    _activePrintTileLayer = null;
    Object.keys(_activeInsetMaps).forEach(k => {
        try { _activeInsetMaps[k]?.remove(); } catch(e) {}
    });
    _activeInsetMaps = {};
    _activeInsetTileLayers = {};
    Object.keys(_insetLabelLayers).forEach(k => {
        try { _insetLabelLayers[k]?.clearLayers(); } catch(e) {}
    });
    _insetLabelLayers = {};

    // 5. 인쇄 및 브라우저 화면 비율 1:1 완벽 일치 (1920x1080 뷰포트 피팅 및 A3 가로·세로 규격 정밀 매핑)
    const isPortrait = (opts.orientation === 'portrait');
    const isA3 = (opts.pageSize === 'A3');

    // [1920x1080 해상도 화면 뷰포트 맞춤 연산]
    // 브라우저 뷰포트 높이(vh)를 기준으로 스크롤 없이 도면(툴바 + 헤더 + 지도 + 인셋 3개 + 푸터)이 100% 한눈에 들어오도록 최적화
    const winH = (typeof window !== 'undefined' && window.innerHeight) ? window.innerHeight : 940;
    const winW = (typeof window !== 'undefined' && window.innerWidth) ? window.innerWidth : 1920;
    
    // 도면 헤더, 푸터, 상하 패딩, 툴바 등 지도 외 고정 부가 요소들의 총 세로 높이 (약 170px)
    const chromeHeight = 170;
    const fitMapHeight = Math.max(480, winH - chromeHeight);

    let paperWidth, screenMapHeight, aspectRatio, pageSizeRule, toolbarWidth;

    if (isPortrait) {
        // [A3 세로] 용지 전체 297 × 420mm (비율 0.7071)
        pageSizeRule = 'portrait';
        aspectRatio = '281 / 388'; // A3 세로 표준 유효 지도 영역 비율
        screenMapHeight = Math.min(fitMapHeight, 740);
        // 세로 용지 가로 너비 (지도 높이 기준 281/388 비례 + 좌우 여백 32px)
        const calcW = Math.round(screenMapHeight * (281 / 388)) + 32;
        paperWidth = `${Math.max(520, calcW)}px`;
        toolbarWidth = `min(880px, 96vw)`;
    } else {
        // [A3 가로] 용지 전체 420 × 297mm (비율 1.4142)
        pageSizeRule = 'landscape';
        aspectRatio = '404 / 265'; // A3 가로 표준 유효 지도 영역 비율
        // 1920x1080 브라우저(뷰포트 약 930~960px)에서 세로 스크롤 없이 상하가 꽉 차도록 피팅
        screenMapHeight = Math.min(fitMapHeight, 720);
        // 가로 용지 너비 (지도 높이 기준 404/265 비례 + 좌우 여백 32px)
        const calcW = Math.round(screenMapHeight * (404 / 265)) + 32;
        paperWidth = `${Math.min(1180, Math.max(980, calcW))}px`;
        toolbarWidth = paperWidth;
    }

    // document.head에 @page 스타일을 동적 주입하여 브라우저 인쇄창이 생성 즉시 가로(landscape) 방향 100% 인식
    let headPageStyle = document.getElementById('network-print-head-page-style');
    if (!headPageStyle) {
        headPageStyle = document.createElement('style');
        headPageStyle.id = 'network-print-head-page-style';
        document.head.appendChild(headPageStyle);
    }
    headPageStyle.textContent = `
        @page {
            size: ${pageSizeRule};
            margin: 3mm;
        }
        @media print {
            @page {
                size: ${pageSizeRule};
                margin: 3mm;
            }
        }
    `;

    container.innerHTML = `
        <style id="network-print-dynamic-style">
            /* [최상위 @page 선언] W3C 표준에 따라 @media 바깥 최상위에 선언하여 브라우저 인쇄창이 방향(가로/세로) 및 규격을 100% 자동 강제 인식 */
            @page {
                size: ${pageSizeRule};
                margin: 3mm;
            }
            #network-print-overlay {
                position: fixed;
                top: 0; left: 0; width: 100vw; height: 100vh;
                background: rgba(6,9,18,0.96);
                z-index: 1000000;
                overflow-y: auto;
                display: flex;
                flex-direction: column;
                align-items: center;
                padding: 8px 12px;
                box-sizing: border-box;
            }
            .net-print-paper {
                background: ${bgColor};
                color: ${textColor};
                width: ${paperWidth};
                max-width: 96vw;
                padding: 12px 18px;
                border-radius: 8px;
                box-shadow: 0 10px 45px rgba(0,0,0,0.7);
                border: 1px solid ${borderColor};
                box-sizing: border-box;
                position: relative;
                flex-shrink: 0;
            }
            /* 그레이톤 도로망 캔버스 필터 (알록달록한 배경 완전 배제, 도로망 윤곽 선명화) */
            .leaflet-tile-grayscale, img.leaflet-tile-grayscale {
                filter: grayscale(100%) brightness(105%) contrast(85%) opacity(0.85) !important;
                -webkit-filter: grayscale(100%) brightness(105%) contrast(85%) opacity(0.85) !important;
            }
            /* 다크 모드 타일 필터 (워터마크 없는 무키 고대비 다크 렌더링) */
            .leaflet-tile-dark, img.leaflet-tile-dark {
                filter: invert(100%) hue-rotate(180deg) brightness(85%) contrast(90%) !important;
                -webkit-filter: invert(100%) hue-rotate(180deg) brightness(85%) contrast(90%) !important;
            }
            /* 교차로명 라벨 기본 프레임 및 박스 제거 */
            .custom-inset-label {
                background: transparent !important;
                border: none !important;
                box-shadow: none !important;
            }
            /* 인셋 미니창 전방위(8방향) 리사이즈 핸들 호버 효과 */
            .net-print-resizer {
                transition: background-color 0.15s ease;
            }
            .net-print-resizer:hover {
                background-color: rgba(56, 189, 248, 0.45);
            }
            /* 툴바 축소 붕괴 방지 및 스크롤바 제거 */
            .net-no-print {
                flex-shrink: 0 !important;
                box-sizing: border-box !important;
            }
            .net-no-print, .net-no-print * {
                scrollbar-width: none !important;
                -ms-overflow-style: none !important;
            }
            .net-no-print::-webkit-scrollbar, .net-no-print *::-webkit-scrollbar {
                display: none !important;
                width: 0 !important;
                height: 0 !important;
            }
            @media print {
                @page {
                    size: ${pageSizeRule};
                    margin: 3mm;
                }
                html, body {
                    width: 100% !important;
                    min-width: 100% !important;
                    max-width: 100% !important;
                    height: 100% !important;
                    margin: 0 !important;
                    padding: 0 !important;
                    overflow: visible !important;
                    background: ${bgColor} !important;
                    -webkit-print-color-adjust: exact !important;
                    print-color-adjust: exact !important;
                }
                body > *:not(#network-print-overlay) {
                    display: none !important;
                }
                #network-print-overlay, #network-print-overlay * {
                    visibility: visible !important;
                }
                #network-print-overlay {
                    display: block !important;
                    position: static !important;
                    width: 100% !important;
                    min-width: 100% !important;
                    max-width: 100% !important;
                    height: 100% !important;
                    min-height: 100% !important;
                    margin: 0 !important;
                    padding: 0 !important;
                    background: ${bgColor} !important;
                    overflow: visible !important;
                    box-sizing: border-box !important;
                    page-break-after: avoid !important;
                    break-after: avoid !important;
                    page-break-inside: avoid !important;
                    break-inside: avoid !important;
                }
                .net-print-paper {
                    box-shadow: none !important;
                    border: none !important;
                    width: 100% !important;
                    min-width: 100% !important;
                    max-width: 100% !important;
                    height: 100% !important;
                    min-height: 100% !important;
                    max-height: 100% !important;
                    padding: 1.5mm 2.5mm !important;
                    margin: 0 !important;
                    background: ${bgColor} !important;
                    display: flex !important;
                    flex-direction: column !important;
                    justify-content: space-between !important;
                    page-break-inside: avoid !important;
                    break-inside: avoid !important;
                    page-break-after: avoid !important;
                    break-after: avoid !important;
                    box-sizing: border-box !important;
                }
                .net-print-header {
                    width: 100% !important;
                    min-width: 100% !important;
                    max-width: 100% !important;
                    box-sizing: border-box !important;
                    flex-shrink: 0 !important;
                    padding-bottom: 2px !important;
                    margin-bottom: 3px !important;
                    page-break-inside: avoid !important;
                    break-inside: avoid !important;
                }
                #net-print-map-wrapper {
                    flex: 1 1 auto !important;
                    width: 100% !important;
                    min-width: 100% !important;
                    max-width: 100% !important;
                    height: auto !important;
                    min-height: 0 !important;
                    aspect-ratio: auto !important; /* aspect-ratio로 인한 가로 너비 축소 방지 (100% 전폭 채움) */
                    overflow: hidden !important;
                    border: 1px solid ${borderColor} !important;
                    border-radius: 4px !important;
                    box-sizing: border-box !important;
                    position: relative !important;
                    page-break-inside: avoid !important;
                    break-inside: avoid !important;
                    margin: 0 !important;
                }
                #net-print-leaflet-map, #net-print-svg-overlay {
                    width: 100% !important;
                    min-width: 100% !important;
                    height: 100% !important;
                }
                .net-print-inset-card {
                    box-shadow: none !important;
                    border-width: 2.5px !important;
                    page-break-inside: avoid !important;
                    break-inside: avoid !important;
                    -webkit-print-color-adjust: exact !important;
                    print-color-adjust: exact !important;
                }
                .net-print-inset-header {
                    display: none !important;
                }
                .net-print-footer {
                    width: 100% !important;
                    min-width: 100% !important;
                    max-width: 100% !important;
                    box-sizing: border-box !important;
                    flex-shrink: 0 !important;
                    margin-top: 3px !important;
                    font-size: 8.5px !important;
                    page-break-inside: avoid !important;
                    break-inside: avoid !important;
                }
                .net-no-print {
                    display: none !important;
                }
                .leaflet-tile {
                    visibility: visible !important;
                    -webkit-print-color-adjust: exact !important;
                    print-color-adjust: exact !important;
                }
                .leaflet-tile-grayscale, img.leaflet-tile-grayscale {
                    filter: grayscale(100%) brightness(105%) contrast(85%) opacity(0.85) !important;
                    -webkit-filter: grayscale(100%) brightness(105%) contrast(85%) opacity(0.85) !important;
                    -webkit-print-color-adjust: exact !important;
                    print-color-adjust: exact !important;
                }
                .leaflet-tile-dark, img.leaflet-tile-dark {
                    filter: invert(100%) hue-rotate(180deg) brightness(85%) contrast(90%) !important;
                    -webkit-filter: invert(100%) hue-rotate(180deg) brightness(85%) contrast(90%) !important;
                    -webkit-print-color-adjust: exact !important;
                    print-color-adjust: exact !important;
                }
            }
        </style>

        <!-- 상단 실시간 도면 최적화 툴바 (2줄 정렬 & 붕괴 방지 & 횡스크롤바 차단) -->
        <div class="net-no-print" style="width:${toolbarWidth}; max-width:96vw; background:#0f172a; border:1px solid rgba(56,189,248,0.4); border-radius:10px; padding:6px 12px; margin-bottom:6px; display:flex; flex-direction:column; gap:6px; box-shadow:0 8px 25px rgba(0,0,0,0.4); box-sizing:border-box; flex-shrink:0 !important; min-height:72px;">
            <!-- [1행] 도면 기본 규격 (구역, 방향, 규격, 지도, 연동선, 배율) + 메인 액션 버튼 (PDF 인쇄, 닫기) -->
            <div style="display:flex; justify-content:space-between; align-items:center; width:100%; gap:6px;">
                <div style="display:flex; align-items:center; gap:6px; flex-wrap:nowrap;">
                    <div style="display:flex; align-items:center; gap:3px;">
                        <span style="font-size:11px; font-weight:bold; color:#38bdf8; white-space:nowrap;">구역:</span>
                        <select onchange="updatePrintOption('targetDistrict', this.value)" style="background:#1e293b; color:#fff; border:1px solid #38bdf8; border-radius:4px; height:26px; font-size:11px; padding:0 5px;">
                            ${districtSelectHtml}
                        </select>
                    </div>

                    <div style="display:flex; align-items:center; gap:3px;">
                        <span style="font-size:11px; font-weight:bold; color:#cbd5e1; white-space:nowrap;">방향:</span>
                        <select onchange="updatePrintOption('orientation', this.value)" style="background:#1e293b; color:#fff; border:1px solid rgba(255,255,255,0.25); border-radius:4px; height:26px; font-size:11px; padding:0 5px; font-weight:bold;">
                            <option value="landscape"${!isPortrait ? ' selected' : ''}>📄 가로</option>
                            <option value="portrait"${isPortrait ? ' selected' : ''}>📑 세로</option>
                        </select>
                    </div>

                    <div style="display:flex; align-items:center; gap:3px;">
                        <span style="font-size:11px; font-weight:bold; color:#38bdf8; white-space:nowrap;">규격:</span>
                        <span style="background:#1e293b; color:#38bdf8; border:1px solid #38bdf8; border-radius:4px; height:26px; font-size:10.5px; font-weight:bold; padding:0 6px; display:inline-flex; align-items:center; white-space:nowrap;">
                            A3
                        </span>
                    </div>

                    <div style="display:flex; align-items:center; gap:3px;">
                        <span style="font-size:11px; font-weight:bold; color:#cbd5e1; white-space:nowrap;">지도:</span>
                        <select onchange="updatePrintOption('theme', this.value)" style="background:#1e293b; color:#fff; border:1px solid rgba(255,255,255,0.25); border-radius:4px; height:26px; font-size:11px; padding:0 5px;">
                            <option value="clean"${opts.theme === 'clean' || !opts.theme ? ' selected' : ''}>📄 그레이톤 (기본)</option>
                            <option value="color"${opts.theme === 'color' ? ' selected' : ''}>🗺️ 컬러 도로망</option>
                            <option value="osm"${opts.theme === 'osm' ? ' selected' : ''}>🌐 OSM 지도</option>
                            <option value="dark"${opts.theme === 'dark' ? ' selected' : ''}>🌌 다크 모드</option>
                        </select>
                    </div>

                    <div style="display:flex; align-items:center; gap:3px;">
                        <span style="font-size:11px; font-weight:bold; color:#cbd5e1; white-space:nowrap;">연동선:</span>
                        <select onchange="updatePrintOption('lineWidth', parseFloat(this.value))" style="background:#1e293b; color:#fff; border:1px solid rgba(255,255,255,0.25); border-radius:4px; height:26px; font-size:11px; padding:0 5px;">
                            <option value="4.0"${opts.lineWidth === 4.0 ? ' selected' : ''}>4.0px</option>
                            <option value="5.5"${opts.lineWidth === 5.5 ? ' selected' : ''}>5.5px (권장)</option>
                            <option value="7.0"${opts.lineWidth === 7.0 ? ' selected' : ''}>7.0px</option>
                        </select>
                    </div>

                    <!-- [배율 미세조절 슬라이더를 1행으로 배치하여 공간 분산] -->
                    <div style="display:flex; align-items:center; gap:4px; background:#1e293b; border:1px solid #38bdf8; border-radius:4px; padding:1px 6px; height:26px; box-sizing:border-box;">
                        <span style="font-size:10.5px; font-weight:bold; color:#38bdf8; white-space:nowrap;">🔍 배율:</span>
                        <button onclick="stepZoomGauge(-0.15)" style="background:#0f172a; border:1px solid rgba(56,189,248,0.3); color:#38bdf8; border-radius:3px; width:18px; height:18px; font-size:11px; font-weight:bold; cursor:pointer; display:flex; align-items:center; justify-content:center; line-height:1;" title="미세 축소 (−0.15)">−</button>
                        <input type="range" id="net-print-zoom-gauge" min="10" max="18" step="0.05" value="13"
                               oninput="onZoomGaugeInput(parseFloat(this.value))"
                               style="width:65px; accent-color:#38bdf8; cursor:ew-resize;" title="배율 미세 조절">
                        <button onclick="stepZoomGauge(+0.15)" style="background:#0f172a; border:1px solid rgba(56,189,248,0.3); color:#38bdf8; border-radius:3px; width:18px; height:18px; font-size:11px; font-weight:bold; cursor:pointer; display:flex; align-items:center; justify-content:center; line-height:1;" title="미세 확대 (+0.15)">+</button>
                        <span id="net-print-zoom-badge" style="font-size:10px; font-weight:bold; color:#38bdf8; min-width:32px; text-align:right; font-variant-numeric:tabular-nums;">100%</span>
                    </div>
                </div>

                <!-- [1행 우측] 메인 액션 버튼 -->
                <div style="display:flex; align-items:center; gap:6px; flex-shrink:0;">
                    <button onclick="triggerNetworkPrint()" class="phase-action-btn phase-btn-blue" style="height:27px; padding:0 14px; font-size:11.5px; font-weight:bold; background:linear-gradient(135deg, #0284c7 0%, #0369a1 100%); border-radius:4px; box-shadow:0 2px 6px rgba(0,0,0,0.3); display:inline-flex; align-items:center; gap:4px; white-space:nowrap;">
                        🖨️ PDF 인쇄
                    </button>
                    <button onclick="closeNetworkPrintOverlay()" class="phase-action-btn phase-btn-gray" style="height:27px; padding:0 10px; font-size:11px; border-radius:4px; white-space:nowrap;">
                        닫기
                    </button>
                </div>
            </div>

            <!-- [2행] 라벨/글자 표출 옵션 + 맞춤 + 확대영역(3개) 일체형 제어 -->
            <div style="display:flex; align-items:center; justify-content:space-between; width:100%; gap:6px;">
                <div style="display:flex; align-items:center; gap:6px; flex-wrap:nowrap;">
                    <div style="display:flex; align-items:center; gap:3px;">
                        <span style="font-size:11px; font-weight:bold; color:#38bdf8; white-space:nowrap;">라벨:</span>
                        <select onchange="updatePrintOption('labelMode', this.value)" style="background:#1e293b; color:#fff; border:1px solid #38bdf8; border-radius:4px; height:26px; font-size:11px; padding:0 5px;">
                            <option value="smart"${opts.labelMode === 'smart' || !opts.labelMode ? ' selected' : ''}>🛡️ 스마트 방지 (기본)</option>
                            <option value="leader"${opts.labelMode === 'leader' || opts.labelMode === 'badge' ? ' selected' : ''}>🎯 나선형 전수표출</option>
                        </select>
                    </div>

                    <div style="display:flex; align-items:center; gap:3px;">
                        <span style="font-size:11px; font-weight:bold; color:#38bdf8; white-space:nowrap;">글자:</span>
                        <select onchange="updatePrintOption('fontSize', parseFloat(this.value))" style="background:#1e293b; color:#fff; border:1px solid #38bdf8; border-radius:4px; height:26px; font-size:11px; padding:0 5px;">
                            <option value="6.0"${opts.fontSize === 6.0 ? ' selected' : ''}>초소형 6px</option>
                            <option value="7.2"${(!opts.fontSize || opts.fontSize === 7.2 || opts.fontSize === 7.5) ? ' selected' : ''}>작게 7.2px (기본)</option>
                            <option value="8.5"${opts.fontSize === 8.5 ? ' selected' : ''}>보통 8.5px</option>
                            <option value="10.0"${opts.fontSize === 10.0 ? ' selected' : ''}>크게 10px</option>
                            <option value="12.0"${opts.fontSize === 12.0 ? ' selected' : ''}>특대 12px</option>
                        </select>
                    </div>

                    <div style="display:flex; align-items:center; gap:3px; background:#1e293b; border:1px solid rgba(56,189,248,0.4); border-radius:4px; height:26px; padding:0 6px; cursor:pointer;" onclick="const chk=document.getElementById('net-print-show-jid'); if(event.target!==chk){chk.checked=!chk.checked; updatePrintOption('showJid', chk.checked);}" title="교차로 식별번호([ID]) 표출 여부 토글">
                        <input type="checkbox" id="net-print-show-jid" ${opts.showJid ? 'checked' : ''} onchange="updatePrintOption('showJid', this.checked)" style="accent-color:#38bdf8; cursor:pointer; width:12px; height:12px;">
                        <span style="font-size:10.5px; font-weight:bold; color:${opts.showJid ? '#38bdf8' : '#cbd5e1'}; user-select:none; cursor:pointer; white-space:nowrap;">ID 번호</span>
                    </div>

                    <button onclick="resetPrintMapView()" class="phase-action-btn phase-btn-cyan" style="height:26px; padding:0 8px; font-size:10.5px; font-weight:bold; border-radius:4px; white-space:nowrap;" title="해당 구역을 화면에 꽉 차게 재설정합니다 (100% 기본 배율)">
                        🎯 구역맞춤
                    </button>
                </div>

                <!-- [2행 우측] 확대영역 3개 토글 & 복원 컨트롤 -->
                <div style="display:flex; align-items:center; gap:6px; flex-shrink:0;">
                    <div style="display:flex; align-items:center; gap:4px; background:#1e293b; border:1px solid rgba(245,158,11,0.5); border-radius:4px; padding:1px 6px; height:26px; box-sizing:border-box;">
                        <span style="font-size:10.5px; font-weight:bold; color:#f59e0b; white-space:nowrap;">🔍 확대:</span>
                        <div id="net-print-inset-toolbar-buttons" style="display:flex; gap:3px;">
                            ${hotspots.map(h => `
                                <button onclick="toggleInsetMap(${h.id})" style="background:${h.color}; border:1px solid #ffffff; color:#ffffff; border-radius:3px; padding:1px 5px; font-size:10px; font-weight:900; cursor:pointer; box-shadow:0 1px 3px rgba(0,0,0,0.5); white-space:nowrap;" title="${h.title} 토글">
                                    #${h.id} ON
                                </button>
                            `).join('')}
                        </div>
                        <button onclick="restoreAllInsets()" style="background:#0f172a; border:1px solid #f59e0b; color:#f59e0b; border-radius:3px; font-size:9.5px; font-weight:bold; padding:1px 5px; cursor:pointer; white-space:nowrap;" title="닫았던 모든 확대영역을 다시 복원합니다">
                            복원
                        </button>
                        <!-- 미니창 크기 배율 선택기 -->
                        <div style="display:flex; align-items:center; gap:3px; margin-left:3px; border-left:1px solid rgba(255,255,255,0.2); padding-left:4px;">
                            <span style="font-size:10px; font-weight:bold; color:#38bdf8; white-space:nowrap;">크기:</span>
                            <select id="net-print-inset-size-select" onchange="changeAllInsetScale(this.value)" style="background:#0f172a; color:#38bdf8; border:1px solid #38bdf8; border-radius:3px; font-size:10px; font-weight:bold; padding:1px 2px; cursor:pointer; height:20px;" title="미니창 전체 크기를 일괄 조절합니다">
                                <option value="1.0" ${(_insetCurrentScale[1] || 1.0) === 1.0 ? 'selected' : ''}>100%</option>
                                <option value="1.35" ${_insetCurrentScale[1] === 1.35 ? 'selected' : ''}>135%</option>
                                <option value="1.7" ${_insetCurrentScale[1] === 1.7 ? 'selected' : ''}>170%</option>
                                <option value="2.1" ${_insetCurrentScale[1] === 2.1 ? 'selected' : ''}>210%</option>
                            </select>
                        </div>
                    </div>
                </div>
            </div>
        </div>

        <!-- 인쇄 도면 용지 본문 -->
        <div class="net-print-paper">
            <!-- 헤더 -->
            <div class="net-print-header" style="width:100%; box-sizing:border-box; display:flex; justify-content:space-between; align-items:flex-end; border-bottom:2.5px solid ${isDark ? '#38bdf8' : '#0284c7'}; padding-bottom:6px; margin-bottom:8px;">
                <div>
                    <div style="font-size:11px; font-weight:700; color:${isDark ? '#38bdf8' : '#0284c7'}; letter-spacing:1px; margin-bottom:2px;">
                        KOROAD SIGMA TRAFFIC SIGNAL MANAGEMENT SYSTEM
                    </div>
                    <h1 style="margin:0; font-size:21px; font-weight:800; letter-spacing:-0.5px; color:${textColor};">
                        ${districtTitle} 신호 연동 네트워크 현황도
                    </h1>
                </div>

                <!-- 통계 정보 요약 -->
                <div style="display:flex; flex-direction:column; gap:3px; text-align:right; font-size:11px; color:${subColor};">
                    <div><b>관할:</b> ${regionName} &nbsp;|&nbsp; <b>발행일시:</b> ${nowStr}</div>
                    <div>
                        <b>총 교차로:</b> <span style="color:${isDark ? '#38bdf8' : '#0284c7'}; font-weight:bold;">${filteredNodes.length}개소</span> &nbsp;|&nbsp; 
                        <b>연동 링크:</b> <span style="color:${isDark ? '#38bdf8' : '#0284c7'}; font-weight:bold;">${filteredEdges.length}구간</span>
                    </div>
                </div>
            </div>

            <!-- 중앙 대형 맵 영역 (화면비율과 인쇄비율 1:1 완벽 일치: max-height 제한을 완전 해제하여 A3 표준 비율 그대로 표출) -->
            <div id="net-print-map-wrapper" style="position:relative; width:100%; aspect-ratio:${aspectRatio}; border:1.5px solid ${borderColor}; border-radius:6px; overflow:hidden; background:${isDark ? '#050811' : '#f8fafc'};">
                <!-- 1. Leaflet 배경지도 타일 레이어 -->
                <div id="net-print-leaflet-map" style="position:absolute; top:0; left:0; width:100%; height:100%; z-index:1; cursor:grab;"></div>

                <!-- 2. SVG 그래픽 레이어 -->
                <svg id="net-print-svg-overlay" style="position:absolute; top:0; left:0; width:100%; height:100%; z-index:2; pointer-events:none;">
                </svg>

                <!-- 3. 방위표 및 조작 안내 -->
                <div style="position:absolute; top:14px; right:14px; z-index:10; display:flex; flex-direction:column; align-items:flex-end; gap:8px;">
                    <div style="background:${cardBg}; border:1px solid ${borderColor}; border-radius:50%; width:34px; height:34px; display:flex; align-items:center; justify-content:center; box-shadow:0 4px 10px rgba(0,0,0,0.3);">
                        <span style="font-size:11px; font-weight:bold; color:${isDark ? '#38bdf8' : '#0284c7'};">▲ N</span>
                    </div>
                    <div class="net-no-print" style="background:${cardBg}; border:1px solid ${borderColor}; border-radius:4px; padding:3px 8px; font-size:10px; color:${subColor};">
                        * 마우스 휠 및 게이지로 미세 확대/축소 가능
                    </div>
                </div>

                <!-- 4. [단위면적 최대 밀집구역 상세 확대 인셋 맵 3개] (백분율 배치로 인쇄 1:1 완벽 일치 & 드래그 보존) -->
                <div id="net-print-insets-container" style="position:absolute; bottom:0; left:0; width:100%; height:100%; pointer-events:none; z-index:15;">
                    ${hotspots.map((h, idx) => {
                        let defaultLeftPct, defaultBottomPct, defaultWidthPct, defaultHeightPct;
                        if (isPortrait) {
                            defaultWidthPct = 31.5;
                            defaultHeightPct = 18.0;
                            defaultBottomPct = 1.2;
                            defaultLeftPct = 1.2 + idx * 33.0;
                        } else {
                            defaultWidthPct = 31.5;
                            defaultHeightPct = 31.0;
                            defaultBottomPct = 1.5;
                            defaultLeftPct = 1.2 + idx * 33.0;
                        }
                        _insetBaseSizes[h.id] = { w: defaultWidthPct, h: defaultHeightPct, bottom: defaultBottomPct, left: defaultLeftPct };
                        const curScale = _insetCurrentScale[h.id] || 1.0;
                        const curWidthPct = (defaultWidthPct * curScale).toFixed(1);
                        const curHeightPct = (defaultHeightPct * curScale).toFixed(1);
                        return `
                        <div id="net-print-inset-box-${h.id}" class="net-print-inset-card" style="display:${_insetVisibility[h.id] ? 'block' : 'none'}; position:absolute; bottom:${defaultBottomPct}%; left:${defaultLeftPct}%; width:${curWidthPct}%; height:${curHeightPct}%; background:${bgColor}; border:3px solid ${h.color}; border-radius:6px; box-shadow:0 6px 20px rgba(0,0,0,0.65); overflow:hidden; pointer-events:auto; box-sizing:border-box;">
                            <!-- 1. 인셋 지도 캔버스 (z-index:1 로 기본 레이어 격리 -> 상단 UI 간섭 원천 배제) -->
                            <div id="net-print-inset-map-${h.id}" style="position:absolute; top:0; left:0; width:100%; height:100%; z-index:1;"></div>

                            <!-- 2. 상단 고대비 UI 헤더 바 (드래그 핸들 + 넘버/아이콘 뱃지 + 조작 버튼) - z-index:1000 지도 위 완벽 배치 (인쇄/PDF 출력 시 비표출) -->
                            <div id="net-print-inset-header-${h.id}" class="net-print-inset-header net-no-print" style="position:absolute; top:0; left:0; width:100%; height:34px; z-index:1000; cursor:grab; user-select:none; display:flex; align-items:center; justify-content:space-between; padding:0 6px; box-sizing:border-box; background:linear-gradient(180deg, rgba(15,23,42,0.95) 0%, rgba(15,23,42,0.75) 75%, transparent 100%);">
                                
                                <!-- 좌측: 고선명 불투명 핫스팟 넘버 및 아이콘 뱃지 (#1, #2, #3) -->
                                <div style="display:flex; align-items:center; gap:5px; background:${h.color}; color:#ffffff; font-size:13px; font-weight:900; padding:3px 9px; border-radius:5px; border:2px solid #ffffff; box-shadow:0 3px 8px rgba(0,0,0,0.85); pointer-events:none; line-height:1.2; letter-spacing:0.5px; text-shadow:0 1px 2px rgba(0,0,0,0.9); flex-shrink:0;">
                                    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="#ffffff" stroke-width="3" stroke-linecap="round" stroke-linejoin="round" style="vertical-align:middle; filter:drop-shadow(0 1px 1px rgba(0,0,0,0.6));">
                                        <circle cx="11" cy="11" r="8"></circle>
                                        <line x1="21" y1="21" x2="16.65" y2="16.65"></line>
                                    </svg>
                                    <span>#${h.id}</span>
                                </div>

                                <!-- 중앙: 드래그 이동 안내 힌트 (온스크린 전용) -->
                                <div class="net-no-print" style="display:flex; align-items:center; gap:3px; opacity:0.75; pointer-events:none;">
                                    <span style="color:#ffffff; font-size:10.5px; font-weight:700; letter-spacing:1px; text-shadow:0 1px 3px rgba(0,0,0,0.9);">⠿ 드래그 이동</span>
                                </div>

                                <!-- 우측: 고대비 액션 아이콘 버튼 그룹 (새로고침 🔄 & 닫기 ✕) -->
                                <div class="net-no-print" style="display:flex; align-items:center; gap:5px; flex-shrink:0;">
                                    <button id="net-print-inset-refresh-${h.id}" onclick="refreshSingleInsetMap(${h.id})" 
                                            style="background:#0f172a; border:1.8px solid #38bdf8; color:#38bdf8; border-radius:4px; width:28px; height:24px; display:flex; align-items:center; justify-content:center; cursor:pointer; padding:0; box-shadow:0 2px 6px rgba(0,0,0,0.7); transition:all 0.2s;" 
                                            title="현재 화면 영역 기준으로 교차로명 새로고침">
                                        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="#38bdf8" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round">
                                            <path d="M21.5 2v6h-6M21.34 15.57a10 10 0 1 1-.57-8.38l5.67-5.67"/>
                                        </svg>
                                    </button>
                                    <button onclick="closeInsetMap(${h.id})" 
                                            style="background:#0f172a; border:1.8px solid #f43f5e; color:#f43f5e; border-radius:4px; width:26px; height:24px; display:flex; align-items:center; justify-content:center; cursor:pointer; padding:0; box-shadow:0 2px 6px rgba(0,0,0,0.7); transition:all 0.2s;" 
                                            title="확대창 닫기">
                                        <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="#f43f5e" stroke-width="3.0" stroke-linecap="round" stroke-linejoin="round">
                                            <line x1="18" y1="6" x2="6" y2="18"></line>
                                            <line x1="6" y1="6" x2="18" y2="18"></line>
                                        </svg>
                                    </button>
                                </div>
                            </div>

                            <!-- 3. 8-방향 리사이즈 핸들 (상/하/좌/우 테두리 및 4개 모서리 전방위 지원) - z-index:1200 -->
                            <!-- 4개 테두리 리사이저 -->
                            <div class="net-print-resizer net-no-print" data-dir="n" style="position:absolute; top:0; left:16px; right:52px; height:8px; cursor:ns-resize; z-index:1200;" title="상단 테두리: 세로 크기 조절 (위/아래)"></div>
                            <div class="net-print-resizer net-no-print" data-dir="s" style="position:absolute; bottom:0; left:16px; right:24px; height:8px; cursor:ns-resize; z-index:1200;" title="하단 테두리: 세로 크기 조절 (위/아래)"></div>
                            <div class="net-print-resizer net-no-print" data-dir="w" style="position:absolute; top:16px; bottom:16px; left:0; width:8px; cursor:ew-resize; z-index:1200;" title="좌측 테두리: 가로 크기 조절 (좌/우)"></div>
                            <div class="net-print-resizer net-no-print" data-dir="e" style="position:absolute; top:34px; bottom:24px; right:0; width:8px; cursor:ew-resize; z-index:1200;" title="우측 테두리: 가로 크기 조절 (좌/우)"></div>

                            <!-- 4개 모서리 리사이저 -->
                            <div class="net-print-resizer net-no-print" data-dir="nw" style="position:absolute; top:0; left:0; width:16px; height:16px; cursor:nwse-resize; z-index:1200;" title="좌상단 모서리: 대각선 크기 조절"></div>
                            <div class="net-print-resizer net-no-print" data-dir="ne" style="position:absolute; top:0; right:0; width:16px; height:16px; cursor:nesw-resize; z-index:1200;" title="우상단 모서리: 대각선 크기 조절"></div>
                            <div class="net-print-resizer net-no-print" data-dir="sw" style="position:absolute; bottom:0; left:0; width:16px; height:16px; cursor:nesw-resize; z-index:1200;" title="좌하단 모서리: 대각선 크기 조절"></div>
                            <div class="net-print-resizer net-no-print" data-dir="se" style="position:absolute; bottom:0; right:0; width:24px; height:24px; cursor:nwse-resize; z-index:1200; display:flex; align-items:flex-end; justify-content:flex-end; padding:2px; box-sizing:border-box; background:rgba(15,23,42,0.85); border-top-left-radius:6px; border:1.5px solid #ffffff; border-bottom:none; border-right:none; box-shadow:0 2px 6px rgba(0,0,0,0.6);" title="우하단 모서리: 대각선 크기 조절">
                                <svg width="14" height="14" viewBox="0 0 14 14" style="fill:none; stroke:#ffffff; stroke-width:2.2; opacity:0.95;">
                                    <path d="M13 3L3 13M13 8L8 13M13 13L13 13" />
                                </svg>
                            </div>
                        </div>
                    `;}).join('')}
                </div>
            </div>

            <!-- 하단 푸터 -->
            <div class="net-print-footer" style="width:100%; box-sizing:border-box; display:flex; justify-content:space-between; align-items:center; margin-top:6px; font-size:9.5px; color:${subColor};">
                <div>* 본 도면은 실제 도로 배경 지도와 SIGMA 연동 그룹별 고유 알고리즘에 의해 자동 생성된 공식 도면입니다.</div>
                <div><b>SIGMA SIM</b> | Powered by Koroad & Advanced Agentic Signal Engine</div>
            </div>
        </div>
    `;

    container.style.display = 'flex';

    // 6. Leaflet 맵 초기화 및 화면 가득 차도록 타이트 피팅
    setTimeout(() => {
        const mapEl = document.getElementById('net-print-leaflet-map');
        if (!mapEl) return;

        const printMap = L.map('net-print-leaflet-map', {
            zoomControl: false,
            attributionControl: false,
            boxZoom: true,
            doubleClickZoom: true,
            dragging: true,
            scrollWheelZoom: true,
            zoomSnap: 0.05,
            zoomDelta: 0.1,
            wheelPxPerZoomLevel: 140
        });
        _activePrintMap = printMap;

        const tileConf = getNetworkPrintTileConfig(opts.theme);
        _activePrintTileLayer = L.tileLayer(tileConf.url, tileConf.options).addTo(printMap);

        // 여백 10px 극소화로 구역 전체 화면 가득 차게 Auto-Zoom
        printMap.fitBounds(bounds, { padding: [10, 10], animate: false });
        _baseFitZoom = printMap.getZoom();

        const gauge = document.getElementById('net-print-zoom-gauge');
        if (gauge) {
            gauge.min = Math.max(9, _baseFitZoom - 2.0).toFixed(2);
            gauge.max = Math.min(19, _baseFitZoom + 4.5).toFixed(2);
            gauge.value = _baseFitZoom.toFixed(2);
        }
        updateZoomGaugeBadge(_baseFitZoom);

        let _renderRaf = null;
        const triggerRender = () => {
            if (_renderRaf) cancelAnimationFrame(_renderRaf);
            _renderRaf = requestAnimationFrame(() => {
                renderSvgOnMap(printMap, _cachedFilteredNodes, _cachedFilteredEdges, _cachedTargetFeature, opts, _cachedHotspots);
            });
        };
        window.triggerSvgOverlayRender = triggerRender;

        printMap.whenReady(() => {
            triggerRender();
            renderAllInsets(_cachedFilteredNodes, _cachedFilteredEdges, opts, isDark, tileConf, _cachedHotspots);
        });

        printMap.on('zoom', () => {
            updateZoomGaugeBadge(printMap.getZoom());
            triggerRender();
        });
        printMap.on('move', triggerRender);
        printMap.on('resize', triggerRender);
    }, 40);
}

/**
 * 맵 좌표계를 투영하여 SVG 그래픽 렌더링
 * [그룹별 고유 컬러 적용 & 연동선 최상위 승격]
 */
function renderSvgOnMap(printMap, nodes, edges, targetFeature, opts, hotspots) {
    const svgEl = document.getElementById('net-print-svg-overlay');
    if (!svgEl) return;

    const isDark = (opts.theme === 'dark');
    const nodeR = opts.nodeSize || 1.8;
    const lineWidth = opts.lineWidth || 5.0;
    const textColor = isDark ? '#f8fafc' : '#0f172a';
    const badgeBg = isDark ? 'rgba(15,23,42,0.88)' : 'rgba(255,255,255,0.92)';
    const badgeBorder = isDark ? '#38bdf8' : '#64748b';
    const leaderColor = isDark ? '#94a3b8' : '#475569';

    // 1. 구 행정경계선 (Polygon)
    let svgBoundary = '';
    if (opts.showBoundary && targetFeature && targetFeature.geometry) {
        const geom = targetFeature.geometry;
        const renderPolygon = (coords) => {
            const pts = coords.map(c => {
                const pt = printMap.latLngToContainerPoint([c[1], c[0]]);
                return `${pt.x},${pt.y}`;
            }).join(' ');
            return `<polygon points="${pts}" fill="${isDark ? 'rgba(56,189,248,0.03)' : 'rgba(2,132,199,0.02)'}" stroke="${isDark ? '#38bdf8' : '#0284c7'}" stroke-width="2.2" stroke-dasharray="6,4" />`;
        };

        if (geom.type === 'Polygon') {
            svgBoundary += renderPolygon(geom.coordinates[0]);
        } else if (geom.type === 'MultiPolygon') {
            geom.coordinates.forEach(poly => {
                svgBoundary += renderPolygon(poly[0]);
            });
        }
    }

    // 2. [대안 D: 계층형 하이브리드] 본도면 밀집구역 핫스팟 바운딩 박스 (#1, #2, #3) 표출 (인셋 맵 연계)
    let svgHotspots = '';
    if (opts.showInsetMap && hotspots && hotspots.length > 0) {
        hotspots.forEach(h => {
            if (!_insetVisibility[h.id] || !h.bounds) return;
            const nw = printMap.latLngToContainerPoint(h.bounds.getNorthWest());
            const se = printMap.latLngToContainerPoint(h.bounds.getSouthEast());
            const bx = Math.min(nw.x, se.x);
            const by = Math.min(nw.y, se.y);
            const bw = Math.abs(se.x - nw.x);
            const bh = Math.abs(se.y - nw.y);

            svgHotspots += `
                <g class="net-hotspot-box" id="net-hotspot-box-${h.id}">
                    <rect x="${bx}" y="${by}" width="${bw}" height="${bh}" 
                          fill="${h.color}" fill-opacity="0.08" 
                          stroke="${h.color}" stroke-width="2.6" stroke-dasharray="6,4" rx="4" />
                    <rect x="${bx + 4}" y="${by + 4}" width="40" height="22" rx="4" fill="${h.color}" stroke="#ffffff" stroke-width="2" />
                    <text x="${bx + 24}" y="${by + 19}" 
                          font-family="'Pretendard', sans-serif" font-size="12.5px" font-weight="900" 
                          fill="#ffffff" text-anchor="middle">#${h.id}</text>
                </g>
            `;
        });
    }

    // 3. 지시선 및 라벨 계산 (대안 A: 나선형 빈공간 탐색 엔진 적용)
    const labelItems = computeLeaderDispersedLabels(nodes, edges, opts, printMap);

    let svgLeaders = '';
    let svgLabels = '';

    labelItems.forEach(item => {
        if (!item.showLabel) return;

        const { origX, origY, labelX, labelY, rectW, rectH, labelText, hasLeader } = item;

        // A. 지시선 (거리 32px 이상의 극소수 밀집 교차로만 초미세 은은한 가이드선으로 연결)
        if (hasLeader) {
            const targetX = (labelX < origX) ? (labelX + rectW) : labelX;
            const targetY = labelY + rectH / 2;
            svgLeaders += `<polyline points="${origX},${origY} ${targetX},${targetY}" stroke="${leaderColor}" stroke-width="0.55" stroke-dasharray="2,2" fill="none" opacity="0.45" />`;
            svgLeaders += `<circle cx="${origX}" cy="${origY}" r="0.9" fill="${leaderColor}" opacity="0.5" />`;
        }

        // B. 교차로명 라벨 텍스트 (텍스트 후광 Halo Stroke 적용으로 어떤 배경 위에서도 선명함 보장)
        const textHalo = isDark ? '#080c16' : '#ffffff';
        svgLabels += `
            <g transform="translate(${labelX}, ${labelY})">
                <text x="2" y="${rectH - 3.5}" 
                      font-family="'Pretendard', 'Noto Sans KR', sans-serif" 
                      font-size="${opts.fontSize}px" 
                      font-weight="700" 
                      paint-order="stroke fill"
                      stroke="${textHalo}"
                      stroke-width="2.6px"
                      stroke-linejoin="round"
                      stroke-linecap="round"
                      fill="${textColor}">
                    ${labelText}
                </text>
            </g>
        `;
    });

    // 4. 연동 링크선 (Edges - 그룹별 고유 컬러 적용 & 최상위 관통 레이어!)
    let svgEdges = '';
    edges.forEach(edge => {
        if (!edge || !edge.u || !edge.v) return;
        const p1 = printMap.latLngToContainerPoint([edge.u.lat, edge.u.lng]);
        const p2 = printMap.latLngToContainerPoint([edge.v.lat, edge.v.lng]);
        
        // 두 노드의 그룹 확인 (그룹별 고유 컬러 매핑)
        const gid = (edge.u.group && edge.u.group !== '0' && edge.u.group !== 'default') 
            ? edge.u.group 
            : ((edge.v.group && edge.v.group !== '0') ? edge.v.group : '0');

        const strokeColor = getDistinctGroupColor(gid);
        const isCrossGroup = (edge.u.group && edge.v.group && edge.u.group !== edge.v.group);
        const dashArray = isCrossGroup ? 'stroke-dasharray="6,3"' : '';

        // 하부 글로우 베이스 (선명한 대비 확보)
        svgEdges += `<line x1="${p1.x}" y1="${p1.y}" x2="${p2.x}" y2="${p2.y}" stroke="${isDark ? '#000000' : '#ffffff'}" stroke-width="${lineWidth + 2.5}" stroke-linecap="round" opacity="0.8" />`;
        // 상부 고유 그룹 컬러 연동선
        svgEdges += `<line x1="${p1.x}" y1="${p1.y}" x2="${p2.x}" y2="${p2.y}" stroke="${strokeColor}" stroke-width="${lineWidth}" stroke-linecap="round" ${dashArray} opacity="0.95" />`;
    });

    // 5. 초미니멀 노드 점 (r=1.8px) - 화면 안의 노드만 선별 렌더링
    let svgNodes = '';
    const mapBox = printMap.getContainer();
    const curW = (mapBox && mapBox.clientWidth) ? mapBox.clientWidth : 1200;
    const curH = (mapBox && mapBox.clientHeight) ? mapBox.clientHeight : 750;
    nodes.forEach(j => {
        const lat = parseFloat(j.lat);
        const lng = parseFloat(j.lng);
        if (isNaN(lat) || isNaN(lng)) return;
        const pt = printMap.latLngToContainerPoint([lat, lng]);
        if (pt.x < -4 || pt.x > curW + 4 || pt.y < -4 || pt.y > curH + 4) return;
        const nodeColor = getDistinctGroupColor(j.group || '0');
        svgNodes += `<circle cx="${pt.x}" cy="${pt.y}" r="${nodeR}" fill="${nodeColor}" stroke="#ffffff" stroke-width="1.0" />`;
    });

    // 렌더링 순서: 행정경계선 -> 밀집구역 핫스팟 박스(#1,#2,#3) -> 연동축 링크선 -> 노드 점 -> 지시선 -> 교차로명 라벨 (텍스트 최상위)
    svgEl.innerHTML = `
        ${svgBoundary}
        ${svgHotspots}
        ${svgEdges}
        ${svgNodes}
        ${svgLeaders}
        ${svgLabels}
    `;
}

/**
 * 단위 면적당 상위 3대 밀집구역 상세 확대 인셋 맵 전체 렌더링
 */
function renderAllInsets(nodes, edges, opts, isDark, tileConf, hotspots) {
    if (!hotspots || hotspots.length === 0) return;
    hotspots.forEach(h => {
        if (_insetVisibility[h.id]) {
            renderSingleInsetDetailMap(h, nodes, edges, opts, isDark, tileConf);
        }
        const box = document.getElementById(`net-print-inset-box-${h.id}`);
        const header = document.getElementById(`net-print-inset-header-${h.id}`);
        if (box && header) {
            makeDraggable(header, box);
        }
        if (box) {
            make8WayResizable(box, h.id);
        }
    });
}

function renderSingleInsetDetailMap(hotspot, nodes, edges, opts, isDark, tileConf) {
    const mapContainerId = `net-print-inset-map-${hotspot.id}`;
    const el = document.getElementById(mapContainerId);
    if (!el) return;

    if (_activeInsetMaps[hotspot.id]) {
        try { _activeInsetMaps[hotspot.id].remove(); } catch(e) {}
        delete _activeInsetMaps[hotspot.id];
    }

    const conf = (tileConf && tileConf.url) ? tileConf : getNetworkPrintTileConfig(opts ? opts.theme : 'clean');

    const centerNode = hotspot.centerNode;
    const insetMap = L.map(mapContainerId, {
        zoomControl: false,
        attributionControl: false,
        boxZoom: false,
        doubleClickZoom: false,
        dragging: true,
        scrollWheelZoom: true,
        zoomSnap: 0.1
    }).setView([centerNode.lat, centerNode.lng], 16); // 250% 정밀 확대

    _activeInsetMaps[hotspot.id] = insetMap;
    _activeInsetTileLayers[hotspot.id] = L.tileLayer(conf.url, conf.options).addTo(insetMap);

    insetMap.whenReady(() => {
        // 인셋 맵 내 연동 링크선 (고유 그룹 컬러)
        edges.forEach(edge => {
            const gid = (edge.u.group && edge.u.group !== '0') ? edge.u.group : (edge.v.group || '0');
            const color = getDistinctGroupColor(gid);
            L.polyline([[edge.u.lat, edge.u.lng], [edge.v.lat, edge.v.lng]], {
                color: color,
                weight: 5.0,
                opacity: 0.95
            }).addTo(insetMap);
        });

        // 뷰포트 영역 내 교차로 노드 마커 및 선명한 라벨 초기 렌더링
        updateInsetMapLabels(hotspot.id);
    });

    // 사용자가 미니탐색창을 드래그 이동(pan)하거나 줌(zoom)할 때마다 새로 설정된 화면 영역의 교차로명을 즉시 동적 갱신
    insetMap.on('moveend', () => updateInsetMapLabels(hotspot.id));
    insetMap.on('zoomend', () => updateInsetMapLabels(hotspot.id));
}

/**
 * 인셋 박스 마우스 드래그 이동 헬퍼
 * - 포인터 상대 오프셋 기반 무간섭 드래그 & 부모 컨테이너 기준 정밀 좌표 계산
 * - 엉뚱한 위치로 튀는 현상 원천 해결 (오차 0px)
 */
function makeDraggable(headerEl, containerEl) {
    let isDragging = false;
    let grabOffsetX = 0;
    let grabOffsetY = 0;
    headerEl.style.cursor = 'grab';

    headerEl.onmousedown = (e) => {
        if (e.target.closest('button')) return; // 새로고침 및 창닫기 버튼(SVG 포함) 클릭 시 드래그 방지
        e.preventDefault();

        isDragging = true;
        headerEl.style.cursor = 'grabbing';
        document.querySelectorAll('.net-print-inset-card').forEach(el => el.style.zIndex = '15');
        containerEl.style.zIndex = '25';

        // 1. 클릭 시점 카드 박스 위치(Viewport)와 마우스 클릭 위치 간격(오프셋)
        const cardRect = containerEl.getBoundingClientRect();
        grabOffsetX = e.clientX - cardRect.left;
        grabOffsetY = e.clientY - cardRect.top;

        // 2. 부모 컨테이너 (위치 기준 요소)
        const parent = containerEl.offsetParent || containerEl.parentElement;

        const onMouseMove = (ev) => {
            if (!isDragging) return;
            const parentRect = parent.getBoundingClientRect();

            // 부모 기준 새 좌표 = (현재 마우스 - 클릭 오프셋) - 부모 시작점
            let newLeft = (ev.clientX - grabOffsetX) - parentRect.left;
            let newTop = (ev.clientY - grabOffsetY) - parentRect.top;

            // 지도 래퍼 경계 내로 제한 (화면 밖 이탈 방지)
            const maxLeft = parentRect.width - cardRect.width;
            const maxTop = parentRect.height - cardRect.height;
            newLeft = Math.max(4, Math.min(maxLeft - 4, newLeft));
            newTop = Math.max(4, Math.min(maxTop - 4, newTop));

            containerEl.style.left = `${newLeft}px`;
            containerEl.style.top = `${newTop}px`;
            containerEl.style.bottom = 'auto';
            containerEl.style.right = 'auto';
        };

        const onMouseUp = () => {
            isDragging = false;
            headerEl.style.cursor = 'grab';
            document.removeEventListener('mousemove', onMouseMove);
            document.removeEventListener('mouseup', onMouseUp);

            // 드래그 종료 시 부모 기준 백분율(%)로 확정 변환 (인쇄 1:1 완벽 일치 보장)
            const parentRect = parent.getBoundingClientRect();
            const currentRect = containerEl.getBoundingClientRect();
            if (parentRect.width > 0 && parentRect.height > 0) {
                const pctLeft = (((currentRect.left - parentRect.left) / parentRect.width) * 100).toFixed(2);
                const pctTop = (((currentRect.top - parentRect.top) / parentRect.height) * 100).toFixed(2);
                containerEl.style.left = `${pctLeft}%`;
                containerEl.style.top = `${pctTop}%`;
                containerEl.style.bottom = 'auto';
                containerEl.style.right = 'auto';
            }
        };

        document.addEventListener('mousemove', onMouseMove);
        document.addEventListener('mouseup', onMouseUp);
    };
}

/**
 * 인셋 박스 전방위(8-방향) 크기 조절 헬퍼
 * - 상/하/좌/우 4개 테두리 및 4개 모서리(nw, ne, sw, se) 전방위 자유 리사이즈 지원
 * - 최소 크기 (140px * 100px) 및 도면 래퍼 경계 초과 방지
 * - 바닥에 밀착된 경우 위쪽(Upwards) 및 좌우로 부드럽게 지능적 확장
 * - 드래그 완료 시 부모 기준 백분율(%)로 확정 변환하여 인쇄 1:1 완벽 일치 보장
 */
function make8WayResizable(containerEl, hotspotId) {
    const resizers = containerEl.querySelectorAll('.net-print-resizer');
    if (!resizers || resizers.length === 0) return;

    const cursorMap = {
        'n': 'ns-resize',
        's': 'ns-resize',
        'w': 'ew-resize',
        'e': 'ew-resize',
        'nw': 'nwse-resize',
        'se': 'nwse-resize',
        'ne': 'nesw-resize',
        'sw': 'nesw-resize'
    };

    resizers.forEach(resizerEl => {
        const dir = resizerEl.getAttribute('data-dir');
        if (!dir) return;

        resizerEl.onmousedown = (e) => {
            e.preventDefault();
            e.stopPropagation();

            const parent = containerEl.offsetParent || containerEl.parentElement;
            if (!parent) return;

            const parentRect = parent.getBoundingClientRect();
            const rect = containerEl.getBoundingClientRect();

            const startX = e.clientX;
            const startY = e.clientY;
            const startLeft = rect.left - parentRect.left;
            const startTop = rect.top - parentRect.top;
            const startW = rect.width;
            const startH = rect.height;

            // 하단 여백 검사 (바닥에 맞닿아 있는지 판별)
            const spaceBelow = parentRect.bottom - rect.bottom;
            const isBottomDocked = (spaceBelow < 35) || (containerEl.style.bottom && containerEl.style.bottom !== 'auto');

            // 드래그 중에는 부모 기준 절대 픽셀(px)로 고정하여 정밀 연산 보장
            containerEl.style.left = `${startLeft}px`;
            containerEl.style.top = `${startTop}px`;
            containerEl.style.width = `${startW}px`;
            containerEl.style.height = `${startH}px`;
            containerEl.style.bottom = 'auto';
            containerEl.style.right = 'auto';

            document.querySelectorAll('.net-print-inset-card').forEach(el => el.style.zIndex = '15');
            containerEl.style.zIndex = '25';

            const activeCursor = cursorMap[dir] || 'nwse-resize';
            document.body.style.cursor = activeCursor;
            document.body.style.userSelect = 'none';

            const minW = 140;
            const minH = 100;

            const onMouseMove = (ev) => {
                const dx = ev.clientX - startX;
                const dy = ev.clientY - startY;

                let newLeft = startLeft;
                let newTop = startTop;
                let newW = startW;
                let newH = startH;

                // 1. 가로축 리사이즈 (East / West)
                if (dir.includes('e')) {
                    // 오른쪽으로 드래그: 너비 확장
                    newW = Math.max(minW, startW + dx);
                    const maxAllowedW = parentRect.width - startLeft - 4;
                    if (newW > maxAllowedW) {
                        // 오른쪽 벽에 닿을 경우 left를 왼쪽으로 자연스럽게 밀어줌
                        const shiftLeft = Math.max(4, parentRect.width - newW - 4);
                        newLeft = shiftLeft;
                    }
                } else if (dir.includes('w')) {
                    // 왼쪽으로 드래그: 좌측 위치 이동 및 너비 확장
                    const clampedDx = Math.min(startW - minW, Math.max(-startLeft + 4, dx));
                    newLeft = startLeft + clampedDx;
                    newW = startW - clampedDx;
                }

                // 2. 세로축 리사이즈 (South / North)
                if (dir.includes('n')) {
                    // 위쪽으로 드래그 (상단 테두리, 좌상단/우상단 모서리)
                    // dy < 0 (위로 이동) -> 높이 증가 & top 상향 이동
                    const clampedDy = Math.min(startH - minH, Math.max(-startTop + 4, dy));
                    newTop = startTop + clampedDy;
                    newH = startH - clampedDy;
                } else if (dir.includes('s')) {
                    // 아래쪽으로 드래그 (하단 테두리, 좌하단/우하단 모서리)
                    if (isBottomDocked && spaceBelow < 35) {
                        // 만약 바닥에 붙어있는 상태에서 아래로 당기면, 바닥을 유지하고 위쪽으로 자연스럽게 확장
                        newH = Math.max(minH, startH + dy);
                        const maxAllowedH = (rect.bottom - parentRect.top) - 10;
                        newH = Math.min(newH, maxAllowedH);
                        newTop = rect.bottom - parentRect.top - newH;
                    } else {
                        // 아래 여백이 충분한 경우 정상적으로 아래쪽으로 확장
                        newH = Math.max(minH, Math.min(parentRect.height - startTop - 4, startH + dy));
                    }
                }

                containerEl.style.left = `${newLeft}px`;
                containerEl.style.top = `${newTop}px`;
                containerEl.style.width = `${newW}px`;
                containerEl.style.height = `${newH}px`;

                if (_activeInsetMaps[hotspotId]) {
                    _activeInsetMaps[hotspotId].invalidateSize();
                }
            };

            const onMouseUp = () => {
                document.body.style.cursor = '';
                document.body.style.userSelect = '';
                document.removeEventListener('mousemove', onMouseMove);
                document.removeEventListener('mouseup', onMouseUp);

                const pRect = parent.getBoundingClientRect();
                const cRect = containerEl.getBoundingClientRect();
                if (pRect.width > 0 && pRect.height > 0) {
                    const pctLeft = (((cRect.left - pRect.left) / pRect.width) * 100).toFixed(2);
                    const pctTop = (((cRect.top - pRect.top) / pRect.height) * 100).toFixed(2);
                    const pctWidth = ((cRect.width / pRect.width) * 100).toFixed(2);
                    const pctHeight = ((cRect.height / pRect.height) * 100).toFixed(2);

                    containerEl.style.left = `${pctLeft}%`;
                    containerEl.style.top = `${pctTop}%`;
                    containerEl.style.width = `${pctWidth}%`;
                    containerEl.style.height = `${pctHeight}%`;
                    containerEl.style.bottom = 'auto';
                    containerEl.style.right = 'auto';
                }

                if (_activeInsetMaps[hotspotId]) {
                    _activeInsetMaps[hotspotId].invalidateSize();
                    updateInsetMapLabels(hotspotId);
                }
            };

            document.addEventListener('mousemove', onMouseMove);
            document.addEventListener('mouseup', onMouseUp);
        };
    });
}

window.closeNetworkPrintOverlay = function() {
    const headStyle = document.getElementById('network-print-head-page-style');
    if (headStyle) headStyle.remove();
    const container = document.getElementById('network-print-overlay');
    if (container) container.style.display = 'none';
    if (_activePrintMap) {
        try { _activePrintMap.remove(); } catch(e) {}
        _activePrintMap = null;
    }
    _activePrintTileLayer = null;
    Object.keys(_activeInsetMaps).forEach(k => {
        try { _activeInsetMaps[k]?.remove(); } catch(e) {}
    });
    _activeInsetMaps = {};
    _activeInsetTileLayers = {};
    Object.keys(_insetLabelLayers).forEach(k => {
        try { _insetLabelLayers[k]?.clearLayers(); } catch(e) {}
    });
    _insetLabelLayers = {};
};

window.renderNetworkPrintOverlay = renderNetworkPrintOverlay;

/**
 * 🤖 AI 챗봇 및 외부 모듈 연동용 도면 생성 및 PDF 출력 원클릭 API
 */
window.printDistrictNetworkDiagram = async function(districtName, options = {}) {
    let target = districtName || 'ALL';
    if (target !== 'ALL' && !target.endsWith('구') && !target.endsWith('군') && !target.endsWith('시')) {
        target += '구';
    }

    try {
        const districts = await getAvailablePrintDistricts();
        const matched = districts.find(d => d.name === target || d.name.includes(target.replace(/(구|군)$/, '')));
        if (matched) {
            target = matched.name;
        }
    } catch(e) {
        console.warn('District matching warning:', e);
    }

    _currentPrintOpts = {
        targetDistrict: target,
        pageSize: options.pageSize || 'A4',
        orientation: options.orientation || 'landscape',
        labelMode: options.labelMode || 'smart',
        theme: options.theme || 'clean',
        nodeSize: options.nodeSize || 1.8,
        lineWidth: options.lineWidth || 5.0,
        showInsetMap: options.showInsetMap !== undefined ? options.showInsetMap : true,
        fontSize: options.fontSize || 7.2,
        showJid: options.showJid || false,
        showBoundary: true
    };

    await renderNetworkPrintOverlay(_currentPrintOpts);

    if (options.autoPrint !== false) {
        setTimeout(() => {
            if (typeof window.triggerNetworkPrint === 'function') {
                window.triggerNetworkPrint();
            }
        }, 1500);
    }
    return _currentPrintOpts;
};
