/**
 * network_print.js - 연동 네트워크 도면 극대화 & 연동그룹별 고유 컬러 & 단위면적 최대밀집 확대도 모듈
 * ─────────────────────────────────────────────────────────────
 * 핵심 기능:
 * 1. 연동 그룹별 고유 컬러(High-contrast 16색 팔레트) 적용 (중첩/교차 연동구간 100% 식별)
 * 2. 단위 면적당 교차로 밀집도가 가장 높은 핫스팟 구역 자동 탐지 & 250% 상세 확대도 (Inset Map)
 * 3. 인셋 맵을 교차로가 없는 여백(한강 수면)에 자동 배치 + 마우스 드래그 이동 지원 (원래 교차로 0% 가림)
 * 4. 본 도면 지도 위에 [단위면적 최대 밀집 구역] 황금색 점선 사각형 표시
 * 5. 초미니멀 노드(r=1.8px) & 최상위 연동선 렌더링 & 지시선 분산 라벨링
 */

const SEOUL_DISTRICTS = [
    '강남구', '강동구', '강북구', '강서구', '관악구', '광진구', '구로구', '금천구',
    '노원구', '도봉구', '동대문구', '동작구', '마포구', '서대문구', '서초구', '성동구',
    '성북구', '송파구', '양천구', '영등포구', '용산구', '은평구', '종로구', '중구', '중랑구'
];

const INCHEON_DISTRICTS = [
    '중구', '동구', '미추홀구', '연수구', '남동구', '부평구', '계양구', '서구', '강화군', '옹진군'
];

/**
 * 교차로의 소속 지역 코드(Region Code)를 정확히 판별
 */
function resolveJunctionRegion(j, defaultRegion = 'L01') {
    if (!j) return defaultRegion;
    if (j.region) return j.region;
    const jid = String(j.id || '');
    if (jid.startsWith('L01-') || jid.startsWith('krd-') || jid.startsWith('110-')) return 'L01';
    if (jid.startsWith('L02-')) return 'L02';
    if (window.REGION_MAP) {
        for (const code of Object.keys(window.REGION_MAP)) {
            if (jid.startsWith(`${code}-`)) return code;
        }
    }
    return defaultRegion;
}

// 연동그룹 식별을 위한 16색 고대비 명확한 팔레트
const GROUP_PALETTE = [
    '#00d4ff', // 0: 시안 블루
    '#10b981', // 1: 에메랄드 그린
    '#f59e0b', // 2: 앰버 골드
    '#ec4899', // 3: 코랄 핑크
    '#8b5cf6', // 4: 로열 퍼플
    '#06b6d4', // 5: 청록
    '#f97316', // 6: 오렌지
    '#84cc16', // 7: 라임 그린
    '#a855f7', // 8: 바이올렛
    '#14b8a6', // 9: 틸
    '#e11d48', // 10: 로즈 레드
    '#3b82f6', // 11: 딥 블루
    '#eab308', // 12: 레몬 옐로우
    '#22c55e', // 13: 브라이트 그린
    '#d946ef', // 14: 푸시아
    '#6366f1'  // 15: 인디고
];

function getDistinctGroupColor(gid) {
    if (!gid || gid === '0' || gid === 'default') return '#00d4ff';
    const num = parseInt(gid);
    if (!isNaN(num)) {
        return GROUP_PALETTE[Math.abs(num) % GROUP_PALETTE.length];
    }
    let hash = 0;
    const str = String(gid);
    for (let i = 0; i < str.length; i++) {
        hash = ((hash << 5) - hash) + str.charCodeAt(i);
        hash |= 0;
    }
    return GROUP_PALETTE[Math.abs(hash) % GROUP_PALETTE.length];
}

/**
 * 고해상도 무키(No-Key)·무워터마크 타일 서버 설정
 * - clean (기본값): 그레이톤 도로망 캔버스 지도 (알록달록한 배경 색상 완전 배제, 도로망 윤곽 선명화, 무키·무워터마크)
 * - color: 대한민국 국토교통부 브이월드 표준 컬러 지도 (원본)
 * - osm: 글로벌 표준 오픈스트리트맵 모노톤 도로망 (API키 불필요)
 * - dark: OpenStreetMap 기반 고대비 야간 다크 필터 (API키 불필요)
 */
function getNetworkPrintTileConfig(theme) {
    if (theme === 'dark') {
        return {
            url: 'https://tile.openstreetmap.org/{z}/{x}/{y}.png',
            options: {
                maxZoom: 19,
                maxNativeZoom: 19,
                attribution: '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank">OpenStreetMap</a> contributors',
                className: 'leaflet-tile-dark'
            }
        };
    } else if (theme === 'color') {
        // 원본 컬러 지도 (풀컬러 VWorld)
        return {
            url: 'https://xdworld.vworld.kr/2d/Base/service/{z}/{x}/{y}.png',
            options: {
                maxZoom: 19,
                maxNativeZoom: 19,
                minZoom: 6,
                attribution: '&copy; 국토교통부 VWorld'
            }
        };
    } else if (theme === 'osm') {
        return {
            url: 'https://tile.openstreetmap.org/{z}/{x}/{y}.png',
            options: {
                maxZoom: 19,
                maxNativeZoom: 19,
                attribution: '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank">OpenStreetMap</a> contributors',
                className: 'leaflet-tile-grayscale'
            }
        };
    } else {
        // 기본값: 'clean' (대한민국 국토교통부 표준 그레이톤 도로망 캔버스 지도 - 무키·무워터마크)
        return {
            url: 'https://xdworld.vworld.kr/2d/Base/service/{z}/{x}/{y}.png',
            options: {
                maxZoom: 19,
                maxNativeZoom: 19,
                minZoom: 6,
                attribution: '&copy; 국토교통부 VWorld',
                className: 'leaflet-tile-grayscale'
            }
        };
    }
}

let _currentPrintOpts = {
    targetDistrict: 'ALL',
    pageSize: 'A3',
    orientation: 'landscape',
    labelMode: 'smart',      // 'smart' (스마트 겹침방지 - 기본값) | 'leader' (지시선 빈공간 분산)
    fontSize: 7.2,           // px (기본 7.2px)
    lineWidth: 5.0,          // px
    nodeSize: 1.8,           // px
    showInsetMap: true,      // 단위면적 최대밀집 확대도 표기 여부
    showJid: false,          // 교차로 번호(ID) 제거, 교차로명만 단독 표출
    showBoundary: true,
    theme: 'clean'           // 'clean' (그레이톤 도로망 - 기본값) | 'color' | 'osm' | 'dark'
};

let _activePrintMap = null;
let _activePrintTileLayer = null; // 메인 맵 활성 타일 레이어 (테마 변경 시 보존용)
let _baseFitZoom = null;
let _cachedHotspots = [];
let _activeInsetMaps = {}; // { [id]: L.Map }
let _activeInsetTileLayers = {}; // { [id]: L.TileLayer } - 인셋 맵별 타일 레이어 (테마 변경 시 보존용)
let _insetLabelLayers = {}; // { [id]: L.LayerGroup } - 인셋 맵별 동적 교차로 라벨/마커 레이어 그룹
let _insetVisibility = { 1: true, 2: true, 3: true };
let _insetBaseSizes = {}; // { [id]: { w, h, bottom, left } }
let _insetCurrentScale = { 1: 1.0, 2: 1.0, 3: 1.0 };
let _cachedFilteredNodes = [];
let _cachedFilteredEdges = [];
let _cachedTargetFeature = null;
let _cachedDistrictBounds = null;

// Point-in-Polygon (Ray-casting Algorithm)
function _isPointInPoly(pt, vs) {
    const x = pt[0], y = pt[1];
    let inside = false;
    for (let i = 0, j = vs.length - 1; i < vs.length; j = i++) {
        const xi = vs[i][0], yi = vs[i][1];
        const xj = vs[j][0], yj = vs[j][1];
        const intersect = ((yi > y) !== (yj > y)) &&
            (x < (xj - xi) * (y - yi) / (yj - yi) + xi);
        if (intersect) inside = !inside;
    }
    return inside;
}

function _checkPointInFeature(lng, lat, feature) {
    if (!feature || !feature.geometry) return false;
    const geom = feature.geometry;
    if (geom.type === 'Polygon') {
        return _isPointInPoly([lng, lat], geom.coordinates[0]);
    } else if (geom.type === 'MultiPolygon') {
        for (const poly of geom.coordinates) {
            if (_isPointInPoly([lng, lat], poly[0])) return true;
        }
    }
    return false;
}

function sanitizeJunctionName(raw) {
    if (!raw) return '';
    return raw
        .replace(/\(연등\)\d*/g, '')
        .replace(/\(보\)\d*/g, '')
        .replace(/\(보행\)\d*/g, '')
        .replace(/^서울/, '')
        .replace(/입구지하차도/, '지하차도')
        .replace(/주민센터/, '동')
        .trim();
}

/**
 * 단위 면적당 교차로 밀집도 상위 3대 중심점(Hotspot) 자동 계산 (반경 650m 기준, 상호 이격 1.3km 이상)
 */
function findTopDensityHotspots(nodes, maxCount = 3) {
    if (!nodes || nodes.length === 0) return [];

    const radiusKm = 0.65; // 약 650m 단위 면적 반경
    const minSeparationKm = 1.3; // 핫스팟 상호 간 최소 이격 거리 (영역 중복 방지)

    const scores = nodes.map(n => {
        let cnt = 0;
        nodes.forEach(other => {
            const d = Math.hypot((other.lat - n.lat) * 111, (other.lng - n.lng) * 88);
            if (d <= radiusKm) cnt++;
        });
        return { node: n, count: cnt };
    });

    scores.sort((a, b) => b.count - a.count);

    const colors = ['#ea580c', '#0284c7', '#e11d48']; // 1위: 진한 오렌지, 2위: 딥 오션블루, 3위: 딥 로즈레드 (고대비 선명한 식별)
    const hotspots = [];

    for (const item of scores) {
        if (hotspots.length >= maxCount) break;
        const tooClose = hotspots.some(h => {
            const d = Math.hypot((h.centerNode.lat - item.node.lat) * 111, (h.centerNode.lng - item.node.lng) * 88);
            return d < minSeparationKm;
        });

        if (!tooClose && item.count >= 2) {
            const id = hotspots.length + 1;
            const cleanName = sanitizeJunctionName(item.node.name);
            const dLat = (radiusKm / 111) * 0.95;
            const dLng = (radiusKm / 88) * 0.95;

            hotspots.push({
                id: id,
                name: cleanName,
                title: `제${id} 밀집구역 (${cleanName} 일대 ${item.count}개소)`,
                shortTitle: `#${id} ${cleanName} (${item.count}개소)`,
                centerNode: item.node,
                count: item.count,
                color: colors[id - 1] || '#38bdf8',
                bounds: L.latLngBounds(
                    [item.node.lat - dLat, item.node.lng - dLng],
                    [item.node.lat + dLat, item.node.lng + dLng]
                )
            });
        }
    }
    return hotspots;
}

/**
 * 선택 가능한 관할 구역 목록 추출
 */
async function getAvailablePrintDistricts() {
    const regionCode = window.CURRENT_REGION_CODE || 'L01';
    
    if (typeof STATE !== 'undefined' && !STATE.boundaryGeoJson) {
        try {
            const res = await fetch(`/api/sim/data?file=db_${regionCode}_poly.geojson`);
            if (res.ok) {
                const data = await res.json();
                if (data && data.features) STATE.boundaryGeoJson = data;
            }
        } catch(e) {}
    }

    const allJunctions = Object.values((typeof STATE !== 'undefined' && STATE.junctions) || {});
    // 현재 활성 지역 교차로만 선별 (타 지역 잔여 노드 혼입 100% 방지)
    const junctions = allJunctions.filter(j => {
        if (!j.lat || !j.lng || isNaN(j.lat) || isNaN(j.lng)) return false;
        if (j.lat < 33 || j.lat > 39 || j.lng < 124 || j.lng > 132) return false;
        return resolveJunctionRegion(j, regionCode) === regionCode;
    });

    const districtMap = new Map();

    if (regionCode === 'L01') {
        SEOUL_DISTRICTS.forEach(d => {
            districtMap.set(d, { name: d, count: 0, feature: null });
        });
    } else if (regionCode === 'L02') {
        INCHEON_DISTRICTS.forEach(d => {
            districtMap.set(d, { name: d, count: 0, feature: null });
        });
    }

    let geoFeatures = [];
    if (typeof STATE !== 'undefined' && STATE.boundaryGeoJson && STATE.boundaryGeoJson.features) {
        geoFeatures = STATE.boundaryGeoJson.features;
    } else if (typeof STATE !== 'undefined' && STATE.boundaryLayer && STATE.boundaryLayer.toGeoJSON) {
        try {
            const gj = STATE.boundaryLayer.toGeoJSON();
            if (gj && gj.features) geoFeatures = gj.features;
        } catch(e) {}
    }

    geoFeatures.forEach(f => {
        const name = (f.properties && (f.properties.SIG_KOR_NM || f.properties.sgg_nm || f.properties.name || f.properties.SIG_ENG_NM)) || '';
        if (name) {
            if (districtMap.has(name)) {
                districtMap.get(name).feature = f;
            } else {
                districtMap.set(name, { name, count: 0, feature: f });
            }
        }
    });

    junctions.forEach(j => {
        const off = (j.office || j.police || '').trim();
        let matched = false;

        for (const [dName, dObj] of districtMap.entries()) {
            if (dObj.feature && _checkPointInFeature(j.lng, j.lat, dObj.feature)) {
                dObj.count++;
                matched = true;
                break;
            }
        }

        if (!matched && off) {
            for (const [dName, dObj] of districtMap.entries()) {
                const pureName = dName.replace(/(구|군)$/, '');
                if (off === pureName || off === dName || off.includes(pureName)) {
                    dObj.count++;
                    matched = true;
                    break;
                }
            }
        }

        if (!matched && off) {
            const cleanName = (off.endsWith('구') || off.endsWith('군')) ? off : (off + '구');
            if (!districtMap.has(cleanName)) {
                districtMap.set(cleanName, { name: cleanName, count: 0, feature: null });
            }
            districtMap.get(cleanName).count++;
        }
    });

    const list = Array.from(districtMap.values());
    list.sort((a, b) => {
        if (b.count !== a.count) return b.count - a.count;
        return a.name.localeCompare(b.name, 'ko');
    });

    return list;
}

/**
 * [모달 열기] 연동 네트워크 도면 PDF 출력 설정 창
 */
window.openNetworkPrintModal = async function() {
    let modal = document.getElementById('network-print-modal');
    if (!modal) {
        modal = document.createElement('div');
        modal.id = 'network-print-modal';
        modal.className = 'overlay-fixed-full';
        modal.style.cssText = 'display:none; z-index:999999; backdrop-filter:blur(12px); background:rgba(8,12,22,0.88); align-items:center; justify-content:center;';
        document.body.appendChild(modal);
    }

    const currentRegionCode = window.CURRENT_REGION_CODE || 'L01';
    const currentRegion = (window.REGION_MAP && window.REGION_MAP[currentRegionCode]) || (currentRegionCode || '서울시');
    const districts = await getAvailablePrintDistricts();
    
    const allJunctions = Object.values((typeof STATE !== 'undefined' && STATE.junctions) || {});
    const totalJunctions = allJunctions.filter(j => {
        if (!j.lat || !j.lng || isNaN(j.lat) || isNaN(j.lng)) return false;
        if (j.lat < 33 || j.lat > 39 || j.lng < 124 || j.lng > 132) return false;
        return resolveJunctionRegion(j, currentRegionCode) === currentRegionCode;
    }).length;

    let districtOptions = `<option value="ALL">🌐 ${currentRegion} 전역 (전체 ${totalJunctions}개 교차로)</option>`;
    districts.forEach(d => {
        districtOptions += `<option value="${d.name}">${d.name} (${d.count}개 교차로)</option>`;
    });

    modal.innerHTML = `
        <div class="glass-panel-premium" style="position:relative; width:560px; max-width:92vw; background:rgba(15,23,42,0.96); border:1px solid rgba(56,189,248,0.4); box-shadow:0 25px 60px rgba(0,0,0,0.8), 0 0 30px rgba(56,189,248,0.25); border-radius:14px; padding:24px 28px; color:#fff;">
            <div style="display:flex; justify-content:space-between; align-items:center; border-bottom:1px solid rgba(255,255,255,0.1); padding-bottom:12px; margin-bottom:18px;">
                <div style="display:flex; align-items:center; gap:8px;">
                    <span style="font-size:22px;">🖨️</span>
                    <h3 style="margin:0; font-size:17px; font-weight:700; color:#f8fafc;">연동 네트워크 도면 PDF 출력 설정</h3>
                </div>
                <button onclick="closeNetworkPrintModal()" style="background:none; border:none; color:#94a3b8; font-size:20px; cursor:pointer; line-height:1;">✕</button>
            </div>

            <div style="display:flex; flex-direction:column; gap:16px;">
                <!-- 1. 대상 구역 선택 -->
                <div>
                    <label style="display:block; font-size:12px; font-weight:600; color:#38bdf8; margin-bottom:6px;">
                        📍 대상 관할 구역 선택
                    </label>
                    <select id="sel-print-target-district" class="phase-select" style="width:100%; height:38px; background:#0f172a; border:1px solid #38bdf8; color:#fff; border-radius:6px; padding:0 10px; font-size:13px; font-weight:600;">
                        ${districtOptions}
                    </select>
                </div>

                <!-- 2. 라벨 및 밀집 확대도 옵션 -->
                <div style="background:rgba(56,189,248,0.06); border:1px solid rgba(56,189,248,0.25); border-radius:8px; padding:12px 14px;">
                    <label style="display:block; font-size:12.5px; font-weight:700; color:#38bdf8; margin-bottom:6px;">
                        🏷️ 모든 교차로명 표기 & 밀집지역 확대 설정
                    </label>
                    <select id="sel-print-label-mode" class="phase-select" style="width:100%; height:36px; background:#0f172a; border:1px solid rgba(56,189,248,0.4); color:#fff; border-radius:6px; padding:0 8px; font-size:12.5px; font-weight:bold;">
                        <option value="smart" selected>🛡️ 스마트 겹침 방지 (기본 / 지시선 없이 깔끔함)</option>
                        <option value="leader">🎯 나선형 빈공간 지시선 분산 (모든 교차로명 100% 전수 표출)</option>
                    </select>
                    <div style="margin-top:8px; display:flex; align-items:center; gap:8px;">
                        <input type="checkbox" id="chk-print-show-inset" checked style="accent-color:#38bdf8; width:16px; height:16px; cursor:pointer;">
                        <label for="chk-print-show-inset" style="font-size:12px; color:#f8fafc; font-weight:bold; cursor:pointer;">
                            🔍 단위면적 최대밀집구역 상세 확대도(Inset Map) 포함
                        </label>
                    </div>
                    <div style="margin-top:6px; display:flex; align-items:center; gap:8px;">
                        <input type="checkbox" id="chk-print-show-jid" style="accent-color:#38bdf8; width:16px; height:16px; cursor:pointer;">
                        <label for="chk-print-show-jid" style="font-size:12px; color:#cbd5e1; cursor:pointer;">
                            교차로 번호([ID]) 포함하여 표기 (기본: 교차로명만 깔끔하게 표출)
                        </label>
                    </div>
                </div>

                <!-- 3. 배경 지도 및 테마 -->
                <div style="display:grid; grid-template-columns:1fr 1fr; gap:12px;">
                    <div>
                        <label style="display:block; font-size:12px; font-weight:600; color:#cbd5e1; margin-bottom:6px;">배경 지도 스타일</label>
                        <select id="sel-print-theme" class="phase-select" style="width:100%; height:36px; background:rgba(0,0,0,0.5); border:1px solid rgba(255,255,255,0.2); color:#fff; border-radius:6px; padding:0 8px; font-size:12px; font-weight:bold;">
                            <option value="clean" selected>📄 그레이톤 도로망 (기본 / 권장)</option>
                            <option value="color">🗺️ 컬러 도로 지도 (원본 풀컬러)</option>
                            <option value="osm">🌐 오픈스트리트맵 (OSM 그레이)</option>
                            <option value="dark">🌌 다크 지도 (고대비 야간 / 무키·무워터마크)</option>
                        </select>
                    </div>
                    <div>
                        <label style="display:block; font-size:12px; font-weight:600; color:#cbd5e1; margin-bottom:6px;">용지 규격 및 출력 방향</label>
                        <select id="sel-print-page-size" class="phase-select" style="width:100%; height:36px; background:rgba(0,0,0,0.5); border:1px solid #38bdf8; color:#fff; border-radius:6px; padding:0 8px; font-size:12.5px; font-weight:bold;">
                            <option value="A3_landscape" selected>📄 A3 가로 (대형 도면 - 기본 / 권장)</option>
                            <option value="A3_portrait">📑 A3 세로 (대형 수직 도면)</option>
                        </select>
                    </div>
                </div>

                <!-- 4. 연동선, 노드 및 글자 크기 -->
                <div style="display:grid; grid-template-columns:1fr 1fr 1fr; gap:10px;">
                    <div>
                        <label style="display:block; font-size:12px; font-weight:600; color:#cbd5e1; margin-bottom:6px;">라벨 글자 크기</label>
                        <select id="sel-print-font-size" class="phase-select" style="width:100%; height:36px; background:rgba(0,0,0,0.5); border:1px solid rgba(56,189,248,0.4); color:#fff; border-radius:6px; padding:0 6px; font-size:12px; font-weight:bold;">
                            <option value="6.0">초소형 (6.0px - 밀집용)</option>
                            <option value="7.2" selected>작게 (7.2px - 권장)</option>
                            <option value="8.5">보통 (8.5px)</option>
                            <option value="10.0">크게 (10.0px - A3용)</option>
                            <option value="12.0">특대 (12.0px)</option>
                        </select>
                    </div>
                    <div>
                        <label style="display:block; font-size:12px; font-weight:600; color:#cbd5e1; margin-bottom:6px;">교차로 노드 크기</label>
                        <select id="sel-print-node-size" class="phase-select" style="width:100%; height:36px; background:rgba(0,0,0,0.5); border:1px solid rgba(255,255,255,0.2); color:#fff; border-radius:6px; padding:0 6px; font-size:12px;">
                            <option value="1.8" selected>초미니 1.8px (0% 가림)</option>
                            <option value="2.5">보통 2.5px</option>
                        </select>
                    </div>
                    <div>
                        <label style="display:block; font-size:12px; font-weight:600; color:#cbd5e1; margin-bottom:6px;">연동선 굵기</label>
                        <select id="sel-print-line-width" class="phase-select" style="width:100%; height:36px; background:rgba(0,0,0,0.5); border:1px solid rgba(255,255,255,0.2); color:#fff; border-radius:6px; padding:0 6px; font-size:12px;">
                            <option value="4.0">보통 4.0px</option>
                            <option value="5.5" selected>굵게 5.5px (권장)</option>
                            <option value="7.0">매우 굵게 7.0px</option>
                        </select>
                    </div>
                </div>

                <!-- 버튼 -->
                <div style="display:flex; gap:10px; margin-top:8px;">
                    <button onclick="closeNetworkPrintModal()" class="phase-action-btn phase-btn-gray" style="flex:1; height:40px; font-size:13px;">취소</button>
                    <button onclick="executeNetworkPrint()" class="phase-action-btn phase-btn-blue" style="flex:2; height:40px; font-size:13.5px; font-weight:bold; background:linear-gradient(135deg, #0284c7 0%, #0369a1 100%);">
                        🚀 도면 생성 및 PDF 출력
                    </button>
                </div>
            </div>
        </div>
    `;

    modal.style.display = 'flex';
};

window.closeNetworkPrintModal = function() {
    const modal = document.getElementById('network-print-modal');
    if (modal) modal.style.display = 'none';
};

/**
 * 모달 설정값 수집 후 실행
 */
window.executeNetworkPrint = async function() {
    const selDistrict = document.getElementById('sel-print-target-district');
    const pageVal = document.getElementById('sel-print-page-size').value || 'A3_landscape';
    const [pSize, pOrient] = pageVal.includes('_') ? pageVal.split('_') : [pageVal, 'landscape'];
    const fontVal = document.getElementById('sel-print-font-size');

    _currentPrintOpts = {
        targetDistrict: selDistrict ? selDistrict.value : 'ALL',
        pageSize: pSize || 'A3',
        orientation: pOrient || 'landscape',
        labelMode: document.getElementById('sel-print-label-mode').value || 'smart',
        theme: document.getElementById('sel-print-theme').value || 'clean',
        nodeSize: parseFloat(document.getElementById('sel-print-node-size').value) || 1.8,
        lineWidth: parseFloat(document.getElementById('sel-print-line-width').value) || 5.0,
        showInsetMap: document.getElementById('chk-print-show-inset').checked,
        fontSize: fontVal ? parseFloat(fontVal.value) : 7.2,
        showJid: document.getElementById('chk-print-show-jid') ? document.getElementById('chk-print-show-jid').checked : false,
        showBoundary: true
    };

    closeNetworkPrintModal();
    await renderNetworkPrintOverlay(_currentPrintOpts);
};

window.updatePrintOption = async function(key, val) {
    _currentPrintOpts[key] = val;

    // 1. 단순 시각/스타일 속성 변경 (SVG 오버레이만 즉시 재연산)
    if (key === 'fontSize' || key === 'labelMode' || key === 'lineWidth' || key === 'nodeSize' || key === 'showJid') {
        if (_activePrintMap && window.triggerSvgOverlayRender) {
            window.triggerSvgOverlayRender();
        }
        [1, 2, 3].forEach(id => {
            if (_activeInsetMaps[id]) updateInsetMapLabels(id);
        });
        return;
    }

    // 2. [핵심 개선] 배경 지도 테마 변경 시 화면 세팅(배율, 화면 위치, 미니창 크기/위치) 100% 보존!
    if (key === 'theme') {
        const newConf = getNetworkPrintTileConfig(val);

        // A. 메인 맵 타일 레이어만 교체 (화면 뷰포트와 줌 레벨 완전 보존)
        if (_activePrintMap) {
            if (_activePrintTileLayer) {
                try { _activePrintMap.removeLayer(_activePrintTileLayer); } catch(e) {}
            }
            _activePrintTileLayer = L.tileLayer(newConf.url, newConf.options).addTo(_activePrintMap);
            if (_activePrintTileLayer.bringToBack) _activePrintTileLayer.bringToBack();
        }

        // B. 인셋 미니창들의 타일 레이어 교체 (크기 및 위치 완전 보존)
        Object.keys(_activeInsetMaps).forEach(id => {
            const m = _activeInsetMaps[id];
            if (m) {
                if (_activeInsetTileLayers[id]) {
                    try { m.removeLayer(_activeInsetTileLayers[id]); } catch(e) {}
                }
                _activeInsetTileLayers[id] = L.tileLayer(newConf.url, newConf.options).addTo(m);
                if (_activeInsetTileLayers[id].bringToBack) _activeInsetTileLayers[id].bringToBack();
            }
        });

        // C. 다크/라이트 테마에 따른 텍스트/Halo 색상 실시간 반영
        if (window.triggerSvgOverlayRender) {
            window.triggerSvgOverlayRender();
        }
        [1, 2, 3].forEach(id => {
            if (_activeInsetMaps[id]) updateInsetMapLabels(id);
        });
        return;
    }

    // 3. 구역(district) 또는 용지 규격/방향 변경 시에만 도면 전체 재구축
    await renderNetworkPrintOverlay(_currentPrintOpts);
};

window.resetPrintMapView = function() {
    if (_activePrintMap && _cachedDistrictBounds) {
        _activePrintMap.fitBounds(_cachedDistrictBounds, { padding: [10, 10], animate: true });
        setTimeout(() => {
            if (_activePrintMap) {
                _baseFitZoom = _activePrintMap.getZoom();
                const gauge = document.getElementById('net-print-zoom-gauge');
                if (gauge) {
                    gauge.min = Math.max(9, _baseFitZoom - 2.0).toFixed(2);
                    gauge.max = Math.min(19, _baseFitZoom + 4.5).toFixed(2);
                    gauge.value = _baseFitZoom.toFixed(2);
                }
                updateZoomGaugeBadge(_baseFitZoom);
            }
        }, 350);
    }
};

window.onZoomGaugeInput = function(zoomVal) {
    if (!_activePrintMap) return;
    _activePrintMap.setZoom(parseFloat(zoomVal), { animate: false });
    updateZoomGaugeBadge(parseFloat(zoomVal));
};

window.stepZoomGauge = function(delta) {
    if (!_activePrintMap) return;
    const cur = _activePrintMap.getZoom();
    const target = Math.min(19, Math.max(8, cur + delta));
    _activePrintMap.setZoom(target, { animate: false });
    updateZoomGaugeBadge(target);
};

function updateZoomGaugeBadge(currentZoom) {
    const badge = document.getElementById('net-print-zoom-badge');
    const gauge = document.getElementById('net-print-zoom-gauge');
    if (badge) {
        if (_baseFitZoom) {
            const pct = Math.round(Math.pow(2, currentZoom - _baseFitZoom) * 100);
            badge.textContent = `${pct}%`;
        } else {
            badge.textContent = `${currentZoom.toFixed(1)}x`;
        }
    }
    if (gauge && Math.abs(parseFloat(gauge.value) - currentZoom) > 0.02) {
        gauge.value = currentZoom.toFixed(2);
    }
}

window.closeInsetMap = function(id) {
    const box = document.getElementById(`net-print-inset-box-${id}`);
    if (box) box.style.display = 'none';
    _insetVisibility[id] = false;
    updateInsetToolbarBadges();
    if (window.triggerSvgOverlayRender) window.triggerSvgOverlayRender();
};

window.openInsetMap = function(id) {
    _insetVisibility[id] = true;
    const box = document.getElementById(`net-print-inset-box-${id}`);
    if (box) box.style.display = 'block';

    const map = _activeInsetMaps[id];
    if (map) {
        setTimeout(() => map.invalidateSize(), 50);
    } else {
        const hotspot = _cachedHotspots.find(h => h.id === id);
        if (hotspot) {
            const tileConf = getNetworkPrintTileConfig(_currentPrintOpts.theme);
            renderSingleInsetDetailMap(hotspot, _cachedFilteredNodes, _cachedFilteredEdges, _currentPrintOpts, _currentPrintOpts.theme === 'dark', tileConf);
        }
    }
    updateInsetToolbarBadges();
    if (window.triggerSvgOverlayRender) window.triggerSvgOverlayRender();
};

window.toggleInsetMap = function(id) {
    if (_insetVisibility[id]) {
        window.closeInsetMap(id);
    } else {
        window.openInsetMap(id);
    }
};

window.restoreAllInsets = function() {
    _cachedHotspots.forEach(h => {
        window.openInsetMap(h.id);
    });
};

function updateInsetToolbarBadges() {
    const container = document.getElementById('net-print-inset-toolbar-buttons');
    if (!container || !_cachedHotspots || _cachedHotspots.length === 0) return;
    container.innerHTML = _cachedHotspots.map(h => {
        const isOpen = !!_insetVisibility[h.id];
        return `
            <button onclick="toggleInsetMap(${h.id})" style="background:${isOpen ? h.color : '#0f172a'}; border:1px solid ${isOpen ? '#ffffff' : '#475569'}; color:${isOpen ? '#ffffff' : '#94a3b8'}; border-radius:3px; padding:1px 5px; font-size:10px; font-weight:900; cursor:pointer; box-shadow:${isOpen ? '0 1px 3px rgba(0,0,0,0.5)' : 'none'}; white-space:nowrap;" title="${isOpen ? '확대창 닫기' : '확대창 열기'}">
                #${h.id} ${isOpen ? 'ON' : 'OFF'}
            </button>
        `;
    }).join('');
}

/**
 * 미니창 전체 크기 일괄 변경 (툴바 드롭다운)
 * @param {string|number} scaleVal - '1.0' | '1.35' | '1.7' | '2.1'
 */
window.changeAllInsetScale = function(scaleVal) {
    const scale = parseFloat(scaleVal) || 1.0;
    [1, 2, 3].forEach(id => {
        applyInsetScale(id, scale);
    });
};

/**
 * 개별 미니창 크기 순환 변경 (헤더 ⤢ 버튼)
 * 100% -> 135% -> 170% -> 210% -> 100%
 */
window.toggleSingleInsetScale = function(id) {
    const curScale = _insetCurrentScale[id] || 1.0;
    const scaleCycle = [1.0, 1.35, 1.7, 2.1];
    let nextIdx = 0;
    const currentIdx = scaleCycle.findIndex(s => Math.abs(s - curScale) < 0.05);
    if (currentIdx >= 0) {
        nextIdx = (currentIdx + 1) % scaleCycle.length;
    } else {
        nextIdx = 1;
    }
    const nextScale = scaleCycle[nextIdx];
    applyInsetScale(id, nextScale);
};

/**
 * 특정 인셋 미니창에 배율 적용
 */
function applyInsetScale(id, scale) {
    _insetCurrentScale[id] = scale;
    const box = document.getElementById(`net-print-inset-box-${id}`);
    if (!box) return;

    const base = _insetBaseSizes[id] || { w: 29.5, h: 31.0, bottom: 1.5, left: 1.2 + (id - 1) * 30.5 };
    
    const newW = parseFloat((base.w * scale).toFixed(1));
    const newH = parseFloat((base.h * scale).toFixed(1));

    box.style.width = `${newW}%`;
    box.style.height = `${newH}%`;

    // 가로 범위 검사: 우측 경계(99%) 초과 방지 및 left 자동 보정
    const currentLeft = parseFloat(box.style.left) || base.left;
    if (currentLeft + newW > 99.0) {
        const adjustedLeft = Math.max(1.0, 99.0 - newW).toFixed(1);
        box.style.left = `${adjustedLeft}%`;
    }

    // 만약 상단(top)으로 임의 이동된 상태가 아니라면 기본 하단(bottom) 도킹 유지 -> 자연스럽게 위쪽으로 확장
    if (!box.style.top || box.style.top === 'auto') {
        box.style.bottom = `${base.bottom}%`;
    } else {
        // 이미 사용자가 top 위치로 이동시킨 경우: 아래로 넘치지 않도록 top 보정
        const curTop = parseFloat(box.style.top) || 0;
        if (curTop + newH > 99.0) {
            box.style.top = `${Math.max(1.0, 99.0 - newH).toFixed(1)}%`;
        }
    }

    // 맵 캔버스 리사이징 갱신 및 라벨 재동기화
    if (_activeInsetMaps[id]) {
        setTimeout(() => {
            _activeInsetMaps[id].invalidateSize();
            updateInsetMapLabels(id);
        }, 50);
    }
}

/**
 * 인셋 맵의 현재 뷰포트 영역(화면 좌표)에 위치한 교차로 노드 및 라벨 동적 렌더링
 * - 초기 설정 영역을 벗어나 임의 위치로 패닝(드래그 이동)하거나 줌을 변경해도 
 *   새로 설정된 화면 영역의 모든 교차로명을 100% 누락 없이 자동 표출
 */
function updateInsetMapLabels(id) {
    const insetMap = _activeInsetMaps[id];
    if (!insetMap || !insetMap.getBounds) return;

    if (!_insetLabelLayers[id]) {
        _insetLabelLayers[id] = L.layerGroup().addTo(insetMap);
    }
    const layerGroup = _insetLabelLayers[id];
    layerGroup.clearLayers();

    const bounds = insetMap.getBounds().pad(0.06);
    const nodes = _cachedFilteredNodes || [];
    const isDark = (_currentPrintOpts && _currentPrintOpts.theme === 'dark');

    nodes.forEach(j => {
        if (!j.lat || !j.lng || !bounds.contains([j.lat, j.lng])) return;

        const shortId = String(j.id).replace(/^[A-Za-z0-9]+-/, '');
        const cleanName = sanitizeJunctionName(j.name);
        const color = getDistinctGroupColor(j.group || '0');
        const showJid = !!(_currentPrintOpts && _currentPrintOpts.showJid);
        const labelText = showJid ? `[${shortId}] ${cleanName}` : cleanName;

        // 원형 노드 마커 (r=3.5px)
        L.circleMarker([j.lat, j.lng], {
            radius: 3.5,
            color: '#ffffff',
            weight: 1.5,
            fillColor: color,
            fillOpacity: 1
        }).addTo(layerGroup);

        // 선명한 교차로명 라벨 (텍스트 후광 Halo 효과 적용)
        const icon = L.divIcon({
            className: 'custom-inset-label',
            html: `<div style="background:transparent; color:${isDark ? '#ffffff' : '#0f172a'}; border:none; padding:0; font-size:9.5px; font-weight:700; text-shadow:${isDark ? '0 0 3px #000, 0 0 3px #000, 1px 1px 2px #000' : '0 0 3px #fff, 0 0 3px #fff, 1px 1px 2px #fff'}; white-space:nowrap;">${labelText}</div>`,
            iconSize: [90, 18],
            iconAnchor: [-6, 12]
        });
        L.marker([j.lat, j.lng], { icon, interactive: false }).addTo(layerGroup);
    });
}

/**
 * 단일 미니탐색창(인셋 맵) 강제 새로고침
 * - 현재 화면 영역을 기준으로 교차로명 및 노드 마커 즉각 재연산 & 재표출
 */
window.refreshSingleInsetMap = function(id) {
    const map = _activeInsetMaps[id];
    if (!map) return;

    map.invalidateSize({ animate: false });
    updateInsetMapLabels(id);

    // 버튼 회전 시각 피드백
    const btn = document.getElementById(`net-print-inset-refresh-${id}`);
    if (btn) {
        btn.style.transform = 'rotate(360deg)';
        btn.style.transition = 'transform 0.45s ease';
        setTimeout(() => {
            btn.style.transform = '';
            btn.style.transition = '';
        }, 500);
    }
};

let _savedPrintBounds = null;
let _savedInsetBounds = {};

window.triggerNetworkPrint = function() {
    if (_activePrintMap) {
        _savedPrintBounds = _activePrintMap.getBounds();
    }
    Object.entries(_activeInsetMaps).forEach(([id, m]) => {
        if (m) _savedInsetBounds[id] = m.getBounds();
    });
    setTimeout(() => {
        window.print();
    }, 120);
};

if (typeof window !== 'undefined' && !window._netPrintEventsBound) {
    window._netPrintEventsBound = true;
    window.addEventListener('beforeprint', () => {
        if (_activePrintMap) {
            if (!_savedPrintBounds) {
                _savedPrintBounds = _activePrintMap.getBounds();
            }
            _activePrintMap.invalidateSize({ animate: false });
            if (_savedPrintBounds) {
                // 화면에 보이는 구역 범위와 1:1 완벽 일치하도록 타이트 피팅 (인쇄 시 불필요한 외곽 영역 노출 원천 차단)
                _activePrintMap.fitBounds(_savedPrintBounds, { padding: [0, 0], animate: false });
            }
            if (window.triggerSvgOverlayRender) window.triggerSvgOverlayRender();
        }
        Object.entries(_activeInsetMaps).forEach(([id, m]) => {
            if (m) {
                if (!_savedInsetBounds[id]) _savedInsetBounds[id] = m.getBounds();
                m.invalidateSize({ animate: false });
                if (_savedInsetBounds[id]) {
                    m.fitBounds(_savedInsetBounds[id], { padding: [0, 0], animate: false });
                }
            }
        });
    });
    window.addEventListener('afterprint', () => {
        if (_activePrintMap && _savedPrintBounds) {
            _activePrintMap.invalidateSize({ animate: false });
            _activePrintMap.fitBounds(_savedPrintBounds, { padding: [0, 0], animate: false });
            if (window.triggerSvgOverlayRender) window.triggerSvgOverlayRender();
        }
        Object.entries(_activeInsetMaps).forEach(([id, m]) => {
            if (m && _savedInsetBounds[id]) {
                m.invalidateSize({ animate: false });
                m.fitBounds(_savedInsetBounds[id], { padding: [0, 0], animate: false });
            }
        });
    });
    window.addEventListener('resize', () => {
        if (_activePrintMap) {
            _activePrintMap.invalidateSize({ animate: false });
            if (window.triggerSvgOverlayRender) window.triggerSvgOverlayRender();
        }
        Object.entries(_activeInsetMaps).forEach(([id, m]) => {
            if (m) {
                m.invalidateSize({ animate: false });
                if (typeof updateInsetMapLabels === 'function') updateInsetMapLabels(id);
            }
        });
    });
}

