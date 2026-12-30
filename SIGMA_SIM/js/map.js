/**
 * map.js
 * ─────────────────────────────────────────────
 * Leaflet 지도 초기화, 타일 레이어, 테마 전환,
 * GeoJSON 스타일, 지도 편집 모드
 * 의존: config.js, utils.js, ui.js
 */

/* ══════════════════════════════════════════
 *  지도 초기화 (Canvas 최적화 활성화)
 * ══════════════════════════════════════════ */
const map = L.map('map', { zoomControl: false, maxZoom: 22, preferCanvas: true, boxZoom: false }).setView(CONFIG.DEFAULT_LATLNG, 18);
window.map = map; // [중요] 전역 객체 명시적 할당 (t.addLayer 에러 방지)
const darkLayer = L.tileLayer('https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Dark_Gray_Base/MapServer/tile/{z}/{y}/{x}', {
    maxZoom: 22,
    maxNativeZoom: 16,
    attribution: '&copy; Esri, HERE, Garmin, &copy; OpenStreetMap contributors'
});
const lightLayer = L.tileLayer('https://server.arcgisonline.com/ArcGIS/rest/services/World_Street_Map/MapServer/tile/{z}/{y}/{x}', {
    maxZoom: 22,
    maxNativeZoom: 17,
    className: 'sigma-light-tile',
    attribution: '&copy; Esri, HERE, Garmin, &copy; OpenStreetMap contributors'
});
const googleSatLayer = L.tileLayer('https://mt1.google.com/vt/lyrs=s&x={x}&y={y}&z={z}', {
    maxZoom: 22,
    maxNativeZoom: 20,
    attribution: '&copy; Google Maps'
});

darkLayer.addTo(map);
window._sigmaMapLayers = { darkLayer, lightLayer, googleSatLayer };

// 민원 전용 레이어(Pane) 생성 - zIndex를 매우 높게 설정하여 노드/화살표보다 항상 위에 오도록 함
if (!map.getPane('civil-pane')) {
    map.createPane('civil-pane');
    map.getPane('civil-pane').style.zIndex = 1000; // 기본 markerPane(600)보다 상층
    map.getPane('civil-pane').style.pointerEvents = 'auto'; // 클릭 이벤트 허용
}

/* ══════════════════════════════════════════
 *  테마 전환
 * ══════════════════════════════════════════ */
function toggleMapTheme() {
    const appTheme = document.documentElement.getAttribute('data-theme') === 'light' ? 'light' : 'dark';
    if (STATE.currentTheme !== 'satellite') {
        if (map.hasLayer(darkLayer)) map.removeLayer(darkLayer);
        if (map.hasLayer(lightLayer)) map.removeLayer(lightLayer);
        googleSatLayer.addTo(map);
        STATE.currentTheme = 'satellite';
        if (UI.btnMapTheme) UI.btnMapTheme.classList.add('active');
    } else {
        if (map.hasLayer(googleSatLayer)) map.removeLayer(googleSatLayer);
        if (appTheme === 'light') {
            lightLayer.addTo(map);
            STATE.currentTheme = 'light';
        } else {
            darkLayer.addTo(map);
            STATE.currentTheme = 'dark';
        }
        if (UI.btnMapTheme) UI.btnMapTheme.classList.remove('active');
    }
    updateGeoJsonStyle();
}

window.syncMapThemeToAppMode = function(appMode) {
    if (STATE.currentTheme === 'satellite') return;
    if (appMode === 'light') {
        if (map.hasLayer(darkLayer)) map.removeLayer(darkLayer);
        if (!map.hasLayer(lightLayer)) lightLayer.addTo(map);
        STATE.currentTheme = 'light';
    } else {
        if (map.hasLayer(lightLayer)) map.removeLayer(lightLayer);
        if (!map.hasLayer(darkLayer)) darkLayer.addTo(map);
        STATE.currentTheme = 'dark';
    }
    updateGeoJsonStyle();
};

/* ══════════════════════════════════════════
 *  GeoJSON 스타일
 * ══════════════════════════════════════════ */
function updateGeoJsonStyle() {
    if (!STATE.geoJsonLayer) return;
    const isNone = (STATE.currentTheme === 'none');
    // 테마가 바뀌어도 연동그룹 색상과 두께를 유지하도록 제거 (혹은 최소한만 업데이트)
    // STATE.geoJsonLayer.setStyle({...});
    STATE.geoJsonLayer.bringToBack();
}

/* ══════════════════════════════════════════
 *  지도 편집 모드
 * ══════════════════════════════════════════ */
function toggleMapEdit() {
    if (STATE.appMode === CONFIG.APP_MODE.MAP_EDIT) {
        AppStateMachine.setMode(CONFIG.APP_MODE.SELECT);
        if (typeof applyInfo === 'function') applyInfo();
        window.SigmaUX.toast("신호화살표 편집이 완료되어 변경사항이 적용되었습니다.", 'success');
    } else {
        if (!STATE.activeJid) {
            window.SigmaUX.toast("편집할 교차로를 먼저 지도나 목록에서 선택해주세요.", 'warning', 4200);
            return;
        }
        if (STATE.simTimer) pauseSim();
        openTab(null, 'tab-info');
        AppStateMachine.setMode(CONFIG.APP_MODE.MAP_EDIT);
    }
}

/* ══════════════════════════════════════════
 *  지도 클릭 이벤트 (교차로 추가)
 * ══════════════════════════════════════════ */
function initMapClickHandlers() {
    // [사용자 요구] 연동 네트워크 편집화면 중에는 어떤 방식으로든 상세보기 팝업이 열리지 않도록 전역 차단
    map.on('popupopen', () => {
        if (typeof window.isNetworkEditScreen === 'function' && window.isNetworkEditScreen()) {
            map.closePopup();
        }
    });

    map.on('click', (e) => {
        if (STATE.appMode === CONFIG.APP_MODE.ADD_NODE) {
            const regionCode = (typeof window.CURRENT_REGION_CODE === 'string' && window.CURRENT_REGION_CODE.trim())
                ? window.CURRENT_REGION_CODE.trim()
                : 'L01';
            let jid = `${regionCode}-N${Date.now().toString().slice(-5)}`;
            let seqSuffix = 1;
            while (STATE.junctions[jid]) {
                jid = `${regionCode}-N${Date.now().toString().slice(-4)}${seqSuffix++}`;
            }
            const cache = JSON.parse(JSON.stringify(DEFAULT_PLAN_CACHE));
            const map0 = cache.signalMaps[0];

            STATE.junctions[jid] = {
                id: jid, region: regionCode, name: '새 교차로', seq: '0', police: '', office: '',
                lat: e.latlng.lat, lng: e.latlng.lng,
                dayPlans: cache.dayPlans,
                schedules: cache.schedules,
                signalMaps: cache.signalMaps,
                // 호환성용 루트 필드 동기화
                movA: [...map0.movA], movB: [...map0.movB],
                pedMovA: [...map0.pedMovA], pedMovB: [...map0.pedMovB],
                mainMovements: [...map0.mainMovements],
                marker: null, arrows: {}, arrowConfigs: {},
                flashEnable: false, flashTimes: [],
                flashYellows: [], flashReds: [],
                opIntervention: { enable: false, rows: [] },
                _detailLoaded: true,
                _isNew: true
            };
            if (typeof STATE !== 'undefined') STATE.sortedJunctions = null;
            if (e && e.originalEvent) e.originalEvent._sigmaMarkerHandled = true;
            window._sigmaMarkerClickTs = (typeof performance !== 'undefined') ? performance.now() : Date.now();
            drawJunction(jid); selectJunction(jid);
            if (typeof renderJunctionList === 'function') renderJunctionList();
            AppStateMachine.setMode(CONFIG.APP_MODE.SELECT); // 추가 후 기본 모드로 복귀
        } else {
            // Canvas 마커 클릭 이벤트 직후 동일 클릭 사이클에서 map.on('click')이 즉시 선택 해제하는 현상 방지
            const nowTs = (typeof performance !== 'undefined') ? performance.now() : Date.now();
            if ((e && e.originalEvent && e.originalEvent._sigmaMarkerHandled) || (nowTs - (window._sigmaMarkerClickTs || 0) < 120)) {
                return;
            }
            // [New] 지도 클릭 시 연동 그룹 선택 해제
            if (STATE.highlightedGroupId !== null) {
                STATE.highlightedGroupId = null;
                if (STATE.geoJsonLayer) STATE.geoJsonLayer.setStyle({});
            }

            // [편집 모드] 지도 빈 공간 클릭 시 화살표 개별 포커스 해제
            if (STATE.isMapEditMode && window.ArrowEditManager && window.ArrowEditManager.focusedArrow) {
                window.ArrowEditManager.focusedArrow = null;
                window.ArrowEditManager.render();
            }

            // [복구] 지도 빈 공간 클릭 시 선택된 교차로 해제
            if (STATE.activeJid && STATE.appMode === CONFIG.APP_MODE.SELECT) deselectJunction();
        }
    });

    map.on('dblclick', () => {
        if (STATE.highlightedGroupId !== null) {
            STATE.highlightedGroupId = null;
            if (STATE.geoJsonLayer) STATE.geoJsonLayer.setStyle({});
        }
        if (STATE.activeJid && !STATE.isMapEditMode) deselectJunction();
    });

    map.doubleClickZoom.disable();
}

/* ══════════════════════════════════════════
 *  뷰포트 변경 시 화살표/툴팁 갱신
 * ══════════════════════════════════════════ */
function initMapMoveHandlers() {
    let lastZ = map.getZoom();
    map.on('moveend zoomend', () => {
        refreshVisibleArrows();
        
        const currentZ = map.getZoom();
        const zoomIndicator = document.getElementById('zoom-indicator');
        if (zoomIndicator) {
            zoomIndicator.innerHTML = `🔍 줌 레벨: ${currentZ}`;
        }
        
        // 줌 레벨 16 경계(15 <-> 16)를 넘나들 때 교차로명 툴팁 일괄 업데이트
        if ((lastZ < 16 && currentZ >= 16) || (lastZ >= 16 && currentZ < 16)) {
            for (const jid in STATE.junctions) {
                if (typeof updateMarkerTooltip === 'function') {
                    updateMarkerTooltip(jid);
                }
            }
        }
        lastZ = currentZ;
        
        // 보호구역 툴팁 가시성 CSS 토글
        if (currentZ >= 16) {
            document.body.classList.remove('zoom-15-minus');
        } else {
            document.body.classList.add('zoom-15-minus');
        }
    });
    
    // 초기 줌 상태 설정
    if (map.getZoom() < 16) document.body.classList.add('zoom-15-minus');

}

