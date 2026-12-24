/**
 * SIGMA - Intersection Search Module
 * Handles junction listing, filtering, and map navigation.
 */

function toggleLeftSidebar() {
    const sidebar = document.getElementById('left-search-sidebar');
    if (!sidebar) return;

    const isHidden = sidebar.classList.toggle('hidden');
    document.body.classList.toggle('left-sidebar-open', !isHidden);
    
    if (!isHidden) {
        renderJunctionList();
        // Focus search input when opening
        const searchInput = document.getElementById('j-sidebar-search');
        if (searchInput) searchInput.focus();
    }
}

/**
 * 지역 필터 함수 (공통 - SIGMA API 연동 24개 관할 지자체)
 */
window.REGION_MAP = {
    'L01': '서울시', 'L02': '인천시', 'L03': '평택시', 'L04': '화성시',
    'L05': '동두천시', 'L06': '강릉시', 'L07': '원주시', 'L08': '용인시',
    'L09': '성남시', 'L10': '고양시', 'L11': '시흥시', 'L12': '천안시',
    'L13': '청주시', 'L14': '전주시', 'L15': '군산시', 'L16': '의왕시',
    'L17': '익산시', 'L18': '경주시', 'L19': '수원시', 'L20': '제주시',
    'L21': '서귀포시', 'L23': '부산시', 'L29': '대구시', 'L30': '대전시'
};

window.REGION_ORDER = [
    'L01', 'L02', 'L03', 'L04', 'L05', 'L06', 'L07', 'L08',
    'L09', 'L10', 'L11', 'L12', 'L13', 'L14', 'L15', 'L16',
    'L17', 'L18', 'L19', 'L20', 'L21', 'L23', 'L29', 'L30'
];

window.REGION_SUBTITLE = {
    'L01': '수도권 교통허브',
    'L02': '경인 광역교통망',
    'L03': '경기 남부 연동망',
    'L04': '신규 개발지구 거점',
    'L05': '경기 북부 거점',
    'L06': '강원 동해안 거점',
    'L07': '강원 영서 거점',
    'L08': '경기 남부 거점',
    'L09': '수도권 동남부 거점',
    'L10': '수도권 서북부 거점',
    'L11': '경기 서남부 거점',
    'L12': '충남 중부 거점',
    'L13': '충북 중부 거점',
    'L14': '전북 거점',
    'L15': '전북 서해안 거점',
    'L16': '수도권 연계망',
    'L17': '전북 호남 거점',
    'L18': '경북 동남부 거점',
    'L19': '경기 남부 수부도시',
    'L20': '제주 북부 거점',
    'L21': '제주 남부 거점',
    'L23': '동남권 광역망',
    'L29': '대경권 광역망',
    'L30': '충청권 광역망'
};

// SIGMA API에서 지자체 목록 최신화 가져오기
async function syncRegionsFromApi() {
    try {
        const res = await fetch('/api/sim/regions');
        if (res.ok) {
            const data = await res.json();
            if (data && data.success && data.regions) {
                window.REGION_MAP = Object.assign({}, window.REGION_MAP, data.regions);
                if (data.order && Array.isArray(data.order)) {
                    window.REGION_ORDER = data.order;
                }
                if (typeof window.renderModalRegionCards === 'function') {
                    window.renderModalRegionCards();
                }
            }
        }
    } catch (e) {
        // 백엔드 통신 실패 시 기본 24개 지역 사용
    }
}
syncRegionsFromApi();

let _openAccordions = {};
window.CURRENT_REGION_CODE = localStorage.getItem('sigma_selected_region') || 'L01';
_openAccordions[window.CURRENT_REGION_CODE] = true;

window.renderModalRegionCards = function() {
    const grid = document.getElementById('modal-region-cards-grid');
    if (!grid) return;

    const savedRegion = localStorage.getItem('sigma_selected_region') || window.CURRENT_REGION_CODE || 'L01';
    let html = '';
    window.REGION_ORDER.forEach(code => {
        const name = window.REGION_MAP[code] || code;
        const isSelected = (code === savedRegion);
        const borderStyle = isSelected ? 'border: 1px solid #38bdf8; box-shadow: 0 0 15px rgba(56, 189, 248, 0.4); background: rgba(56, 189, 248, 0.18);' : 'border: 1px solid rgba(255,255,255,0.12); background: rgba(255,255,255,0.04);';

        html += `
            <button class="region-card-btn" data-region="${code}" onclick="selectRegion('${code}')" style="display: flex; align-items: center; justify-content: space-between; width: 100%; padding: 11px 14px; border-radius: 10px; ${borderStyle} color: #fff; cursor: pointer; transition: all 0.2s; text-align: left;">
                <span style="font-weight: 800; font-size: 14px; color: #f8fafc;">${name}</span>
                <span style="font-size: 10px; background: rgba(56,189,248,0.2); color: #38bdf8; padding: 2px 6px; border-radius: 4px; font-weight: bold; border: 1px solid rgba(56,189,248,0.3);">${code}</span>
            </button>
        `;
    });
    grid.innerHTML = html;

    // 드롭다운 갱신
    const dd = document.getElementById('modal-all-regions-select');
    if (dd) {
        dd.innerHTML = '';
        window.REGION_ORDER.forEach(code => {
            const opt = document.createElement('option');
            opt.value = code;
            opt.textContent = `${code} - ${window.REGION_MAP[code] || code}`;
            dd.appendChild(opt);
        });
        if (savedRegion) dd.value = savedRegion;
    }

    // UTIC 일괄 동기화 드롭다운도 갱신
    const selBatch = document.getElementById('sel-utic-batch-region');
    if (selBatch) {
        selBatch.innerHTML = '';
        window.REGION_ORDER.forEach(code => {
            const opt = document.createElement('option');
            opt.value = code;
            opt.textContent = `${window.REGION_MAP[code] || code} (${code})`;
            selBatch.appendChild(opt);
        });
        if (savedRegion) selBatch.value = savedRegion;
    }
};

window.filterModalRegionCards = function(q) {
    const query = (q || '').trim().toLowerCase();
    const cards = document.querySelectorAll('#modal-region-cards-grid .region-card-btn');
    cards.forEach(card => {
        const text = (card.textContent || '').toLowerCase();
        const code = (card.getAttribute('data-region') || '').toLowerCase();
        if (!query || text.includes(query) || code.includes(query)) {
            card.style.display = 'flex';
        } else {
            card.style.display = 'none';
        }
    });
};

window.openRegionSelectModal = function(isStartup = false) {
    const modal = document.getElementById('region-select-modal');
    if (!modal) return;

    modal.style.display = 'flex';

    // 카드 목록 렌더링
    if (typeof window.renderModalRegionCards === 'function') {
        window.renderModalRegionCards();
    }

    // 검색창 초기화
    const searchInput = document.getElementById('modal-region-search-input');
    if (searchInput) {
        searchInput.value = '';
        window.filterModalRegionCards('');
    }

    // 닫기 버튼: 초기 시작 시에는 강제로 선택하도록 숨김, 앱 사용 중에는 닫기 허용
    const closeBtn = document.getElementById('btn-close-region-modal');
    if (closeBtn) {
        closeBtn.style.display = isStartup ? 'none' : 'block';
    }

    // 전국 전체 지자체 드롭다운 채우기 (처음 1회)
    const dd = document.getElementById('modal-all-regions-select');
    if (dd && dd.options.length <= 1) {
        dd.innerHTML = '';
        window.REGION_ORDER.forEach(code => {
            const opt = document.createElement('option');
            opt.value = code;
            opt.textContent = `${code} - ${window.REGION_MAP[code] || code}`;
            dd.appendChild(opt);
        });
    }

    // 최근 작업 지역 강조
    const savedRegion = localStorage.getItem('sigma_selected_region') || window.CURRENT_REGION_CODE || 'L01';
    document.querySelectorAll('.region-card-btn').forEach(btn => {
        const code = btn.getAttribute('data-region');
        if (code === savedRegion) {
            btn.style.borderColor = '#38bdf8';
            btn.style.boxShadow = '0 0 15px rgba(56, 189, 248, 0.4)';
            btn.style.background = 'rgba(56, 189, 248, 0.18)';
        } else {
            btn.style.borderColor = 'rgba(255, 255, 255, 0.12)';
            btn.style.boxShadow = 'none';
            btn.style.background = 'rgba(255, 255, 255, 0.04)';
        }
    });

    if (dd && savedRegion) {
        dd.value = savedRegion;
    }
};

window.closeRegionSelectModal = function() {
    const modal = document.getElementById('region-select-modal');
    if (modal) modal.style.display = 'none';
};

window.selectRegionFromModalDropdown = function() {
    const dd = document.getElementById('modal-all-regions-select');
    if (dd && dd.value) {
        window.selectRegion(dd.value);
    }
};

window.updateCurrentRegionLabel = function(regionCode) {
    const lbl = document.getElementById('current-region-label');
    const rName = (window.REGION_MAP && window.REGION_MAP[regionCode]) || regionCode;
    if (lbl) lbl.textContent = rName;
    const selBatch = document.getElementById('sel-utic-batch-region');
    if (selBatch) selBatch.value = regionCode;
};

window.selectRegion = function(regionCode) {
    if (!regionCode) return;
    
    // 모달 닫기
    window.closeRegionSelectModal();

    window.CURRENT_REGION_CODE = regionCode;
    _openAccordions = {};
    _openAccordions[regionCode] = true;
    localStorage.setItem('sigma_selected_region', regionCode);

    window.updateCurrentRegionLabel(regionCode);

    // 기존 데이터 및 마커/레이어 초기화
    if (typeof STATE !== 'undefined') {
        if (STATE.junctions) {
            Object.values(STATE.junctions).forEach(j => {
                if (j.marker && window.map) {
                    window.map.removeLayer(j.marker);
                }
            });
            STATE.junctions = {};
            STATE.sortedJunctions = null;
        }
        STATE.activeJid = null;
        STATE.loadedFiles = {};
        STATE.groups = {};
        STATE.civilData = [];
        STATE.civilDataByJid = {};
        if (STATE.geoJsonLayer && window.map) {
            window.map.removeLayer(STATE.geoJsonLayer);
            STATE.geoJsonLayer = null;
        }
        if (STATE.boundaryLayer && window.map) {
            window.map.removeLayer(STATE.boundaryLayer);
            STATE.boundaryLayer = null;
        }
    }
    if (window.markers) window.markers.clearLayers();
    if (window.roadNetworkLayer) window.roadNetworkLayer.clearLayers();
    if (window.map) window.map.closePopup();
    if (typeof closeDetailOverlay === 'function') closeDetailOverlay();
    if (typeof closeStatsOverlay === 'function') closeStatsOverlay();
    if (typeof renderDashboard === 'function') {
        const dbContainer = document.getElementById('dashboard-container');
        if (dbContainer) dbContainer.innerHTML = ''; 
    }

    renderJunctionList();

    if (typeof window.updateChatbotChips === 'function') {
        window.updateChatbotChips(regionCode);
    }

    const rName = (window.REGION_MAP && window.REGION_MAP[regionCode]) || regionCode;
    if (typeof showLoading === 'function') {
        showLoading(`[${rName}] 신호데이터 및 교차로 네트워크 로딩 중...`);
    }

    if (typeof autoLoadFiles === 'function') {
        autoLoadFiles();
    }
};

window.toggleAccordion = function(regionCode) {
    if (window.CURRENT_REGION_CODE !== regionCode) {
        window.selectRegion(regionCode);
    } else {
        _openAccordions[regionCode] = !_openAccordions[regionCode];
        renderJunctionList();
    }
};

/**
 * Helper to determine region of a junction based on ID if region is missing
 */
function getJunctionRegion(j) {
    if (j.region) return j.region;
    const jid = String(j.id);
    if (jid.startsWith('L01-') || jid.startsWith('krd-') || jid.startsWith('110-')) return 'L01';
    if (jid.startsWith('L02-') || jid === '1001') return 'L02';
    for (const code of Object.keys(window.REGION_MAP)) {
        if (jid.startsWith(`${code}-`)) return code;
    }
    return 'UNKNOWN';
}

/**
 * Renders the full list of junctions from STATE.junctions grouped by region (Accordion)
 */

// --- 가상 스크롤 전역 변수 ---
let _virtualListItems = [];
let _virtualListTotalHeight = 0;
let _scrollContainer = null;
let _scrollContent = null;
let _isVirtualScrollInitialized = false;

const HEADER_HEIGHT = 43;
const ITEM_HEIGHT = 32;

function buildVirtualListData() {
    const s = (typeof STATE !== 'undefined') ? STATE : window.STATE;
    const junctions = (s && s.junctions) ? s.junctions : {};
    const searchInput = document.getElementById('j-sidebar-search');
    const query = (searchInput ? searchInput.value.toLowerCase().trim() : '');
    
    _virtualListItems = [];
    _virtualListTotalHeight = 0;

    // Cache pre-sorted junctions list
    const jKeys = Object.keys(junctions);
    if (!s.sortedJunctions || s.sortedJunctions.length !== jKeys.length) {
        s.sortedJunctions = Object.values(junctions).sort((a, b) => {
            const rA = getJunctionRegion(a);
            const rB = getJunctionRegion(b);
            const rNameA = window.REGION_MAP[rA] || rA;
            const rNameB = window.REGION_MAP[rB] || rB;
            const regionCompare = rNameA.localeCompare(rNameB, 'ko');
            if (regionCompare !== 0) return regionCompare;
            return (a.name || '').localeCompare(b.name || '', 'ko');
        });
    }
    
    let filtered = s.sortedJunctions || [];
    let hasSearchResult = true;
    
    if (query) {
        filtered = filtered.filter(j => (j.name||'').toLowerCase().includes(query) || String(j.id).toLowerCase().includes(query));
        if (filtered.length === 0) hasSearchResult = false;
    }

    if (filtered.length === 0 && query) {
        return hasSearchResult;
    }

    const grouped = {};
    const regionCodes = [];
    
    // 강제로 모든 기본 지역 추가 (검색 중이 아닐 때만, 또는 검색어와 무관하게 표시를 원하므로)
    window.REGION_ORDER.forEach(code => {
        grouped[code] = [];
        regionCodes.push(code);
    });
    
    filtered.forEach(j => {
        const rCode = getJunctionRegion(j);
        if (!grouped[rCode]) {
            grouped[rCode] = [];
            regionCodes.push(rCode);
        }
        grouped[rCode].push(j);
    });
    
    // 검색 중이고, 그룹에 아이템이 하나도 없다면 빈 그룹은 숨기기 (원래 동작 유지)
    // 하지만 "교차로 목록이 없더라도 지역목록만 추가해"라는 요구사항을 반영하기 위해,
    // 검색어가 없을 때는 무조건 빈 그룹도 보여준다.
    if (query) {
        for (let i = regionCodes.length - 1; i >= 0; i--) {
            if (grouped[regionCodes[i]].length === 0) {
                regionCodes.splice(i, 1);
            }
        }
    }

    let currentTop = 0;
    
    regionCodes.forEach(rCode => {
        const rName = window.REGION_MAP[rCode] || rCode;
        const items = grouped[rCode]; // already sorted!
        const isOpen = query ? true : !!_openAccordions[rCode];
        
        _virtualListItems.push({
            type: 'header',
            rCode: rCode,
            rName: rName,
            count: items.length,
            isOpen: isOpen,
            top: currentTop,
            height: HEADER_HEIGHT
        });
        currentTop += HEADER_HEIGHT;
        
        if (isOpen) {
            if (items.length === 0) {
                _virtualListItems.push({
                    type: 'empty',
                    top: currentTop,
                    height: 60
                });
                currentTop += 60;
            } else {
                items.forEach(j => {
                    _virtualListItems.push({
                        type: 'item',
                        j: j,
                        top: currentTop,
                        height: ITEM_HEIGHT
                    });
                    currentTop += ITEM_HEIGHT;
                });
            }
        }
    });
    
    _virtualListTotalHeight = currentTop;
    return hasSearchResult;
}

function updateVirtualListDOM() {
    if (!_scrollContainer || !_scrollContent) return;
    
    if (_virtualListItems.length === 0) {
        _scrollContent.innerHTML = '';
        _scrollContent.style.height = 'auto';
        return;
    }

    _scrollContent.style.height = _virtualListTotalHeight + 'px';
    
    const scrollTop = _scrollContainer.scrollTop;
    const clientHeight = _scrollContainer.clientHeight || 800;
    
    let startIndex = 0;
    let endIndex = _virtualListItems.length - 1;
    
    let low = 0, high = _virtualListItems.length - 1;
    while(low <= high) {
        let mid = Math.floor((low + high) / 2);
        if (_virtualListItems[mid].top + _virtualListItems[mid].height < scrollTop - 200) {
            low = mid + 1;
        } else {
            startIndex = mid;
            high = mid - 1;
        }
    }
    
    low = startIndex; high = _virtualListItems.length - 1;
    while(low <= high) {
        let mid = Math.floor((low + high) / 2);
        if (_virtualListItems[mid].top > scrollTop + clientHeight + 200) {
            endIndex = mid;
            high = mid - 1;
        } else {
            low = mid + 1;
        }
    }
    
    const s = (typeof STATE !== 'undefined') ? STATE : window.STATE;
    const activeJid = String(s.activeJid || "");
    
    let html = '';
    for (let i = startIndex; i <= endIndex; i++) {
        const item = _virtualListItems[i];
        if (item.type === 'header') {
            html += `
            <div class="acc-group" style="position:absolute; top:${item.top}px; left:0; right:0; height:${item.height}px; margin:0; border-bottom: 1px solid rgba(255,255,255,0.05);">
                <div class="acc-header" onclick="toggleAccordion('${item.rCode}')" style="height:100%; box-sizing:border-box; margin:0;">
                    <span class="acc-icon" style="width:20px;">${item.isOpen ? '▼' : '▶'}</span>
                    ${item.rName} <span class="acc-count">${(item.rCode === window.CURRENT_REGION_CODE || item.count > 0) ? '(' + item.count + ')' : ''}</span>
                </div>
            </div>`;
        } else if (item.type === 'empty') {
            html += `
            <div style="position:absolute; top:${item.top}px; left:0; right:0; height:${item.height}px; box-sizing:border-box; margin:0; padding:15px; text-align:center; color:#666; font-size:12px;">
                교차로 데이터가 없습니다.<br>(Supabase 또는 CSV 확인)
            </div>`;
        } else {
            const j = item.j;
            const isActive = activeJid === String(j.id);
            html += `
            <div class="tree-item j-list-item ${isActive ? 'selected' : ''}" onclick="flyToIntersection('${j.id}')" data-id="${j.id}" style="position:absolute; top:${item.top}px; left:0; right:0; height:${item.height}px; box-sizing:border-box; margin:0;">
                <div class="status-dot" style="background: ${isActive ? '#38bdf8' : '#64748b'}; width:8px; height:8px; border-radius:50%; margin-right:8px; flex-shrink:0;"></div>
                <span style="color:#94a3b8; font-size:10px; margin-right:4px; flex-shrink:0;">[${j.id}]</span> 
                <span style="flex:1; white-space:nowrap; overflow:hidden; text-overflow:ellipsis;">${j.name || '-'}</span>
            </div>`;
        }
    }
    
    _scrollContent.innerHTML = html;
}

function scrollToRegionInList(regionCode) {
    if (!_scrollContainer || !regionCode) return;
    const hdr = _virtualListItems.find(it => it.type === 'header' && it.rCode === regionCode);
    if (hdr) {
        _scrollContainer.scrollTop = Math.max(0, hdr.top);
        updateVirtualListDOM();
    }
}
window.scrollToRegionInList = scrollToRegionInList;

function renderJunctionList() {
    const listEl = document.getElementById('accordion-container');
    if (!listEl) return;

    const s = (typeof STATE !== 'undefined') ? STATE : window.STATE;
    const junctions = (s && s.junctions) ? s.junctions : {};
    


    if (!_isVirtualScrollInitialized) {
        _scrollContainer = listEl;
        _scrollContainer.style.position = 'relative';
        _scrollContainer.innerHTML = '<div id="virtual-scroll-content" style="position:relative; width:100%;"></div>';
        _scrollContent = document.getElementById('virtual-scroll-content');
        
        _scrollContainer.addEventListener('scroll', () => {
            window.requestAnimationFrame(updateVirtualListDOM);
        });
        _isVirtualScrollInitialized = true;
    }
    
    const hasResult = buildVirtualListData();
    updateVirtualListDOM();
    
    handleNoSearchResult(!hasResult);
}

function filterJunctionList(event) {
    renderJunctionList(); // 가상스크롤에서는 렌더링 자체가 필터링을 포함하며 즉시(Zero-lag) 반영됩니다.
    
    const searchInput = document.getElementById('j-sidebar-search');
    const query = (searchInput ? searchInput.value.toLowerCase().trim() : '');
    if (event && event.key === 'Enter' && query !== '') {
        const hasResult = _virtualListItems.length > 0;
        if (!hasResult) searchAndMoveToLocation(query);
    }
}

function handleNoSearchResult(show) {
    const query = (document.getElementById('j-sidebar-search')?.value || '').trim();
    let noResultEl = document.getElementById('j-sidebar-no-result');
    
    if (show && query !== '') {
        if (!noResultEl) {
            noResultEl = document.createElement('div');
            noResultEl.id = 'j-sidebar-no-result';
            noResultEl.style.padding = '15px';
            noResultEl.style.textAlign = 'center';
            noResultEl.style.color = '#bbb';
            noResultEl.style.fontSize = '12px';
            document.getElementById('accordion-container').appendChild(noResultEl);
        }
        noResultEl.innerHTML = `
            <div style="margin-bottom:10px;">교차로 검색 결과가 없습니다.</div>
            <button class="btn-neon" onclick="searchAndMoveToLocation('${query}')" style="width:100%; font-size:11px;">
                🌍 '${query}' 장소 검색 (Enter)
            </button>
        `;
        noResultEl.style.display = 'block';
    } else {
        if (noResultEl) noResultEl.style.display = 'none';
    }
}

let _placeSearchMarker = null;

/**
 * Nominatim API를 활용한 장소 검색 및 지도 이동 함수
 * @param {string} location - 사용자가 입력한 장소명 (예: "종로구청")
 */
async function searchAndMoveToLocation(location) {
    const url = `https://nominatim.openstreetmap.org/search?format=json&q=${encodeURIComponent(location)}&limit=1&addressdetails=1`;
    const searchBtn = document.querySelector('#j-sidebar-no-result button');
    if (searchBtn) searchBtn.innerHTML = "⏳ 검색 중...";

    try {
        const response = await fetch(url, {
            headers: {
                'User-Agent': 'SigmaDashboardApp/1.0' // Nominatim 정책상 User-Agent 필수
            }
        });
        const data = await response.json();

        if (data && data.length > 0) {
            const { lat, lon, display_name } = data[0];
            const targetMap = (typeof map !== 'undefined') ? map : window.map;

            if (targetMap) {
                // 2. 대시보드 지도 이동
                targetMap.flyTo([parseFloat(lat), parseFloat(lon)], 16, {
                    animate: true,
                    duration: 1.5
                });

                // 기존 마커 제거
                if (_placeSearchMarker) {
                    targetMap.removeLayer(_placeSearchMarker);
                }

                // 3. 검색 지점에 마커 표시 및 팝업
                _placeSearchMarker = L.marker([lat, lon]).addTo(targetMap)
                    .bindPopup(`<b>${location}</b><br><span style="font-size:10px;">${display_name}</span>`)
                    .openPopup();
                
                console.log(`이동 완료: ${display_name}`);
            }
            if (searchBtn) searchBtn.innerHTML = "✅ 장소 이동 완료";
        } else {
            window.SigmaUX.toast(`'${location}' 장소를 찾을 수 없습니다.`, 'error', 4200);
            if (searchBtn) searchBtn.innerHTML = "❌ 장소를 찾을 수 없습니다.";
        }
    } catch (error) {
        console.error("Nominatim API 호출 중 오류 발생:", error);
        window.SigmaUX.toast("장소 검색 API 호출 중 오류가 발생했습니다.", 'error', 4200);
        if (searchBtn) searchBtn.innerHTML = "❌ 검색 오류 발생";
    }
}

/**
 * Navigates the map to the selected junction and selects it in the UI
 * @param {string} jid Junction ID
 */
function flyToIntersection(jid) {
    const s = (typeof STATE !== 'undefined') ? STATE : window.STATE;
    if (!s || !s.junctions || !s.junctions[jid]) return;
    
    const j = s.junctions[jid];
    
    // Use global map object
    const targetMap = (typeof map !== 'undefined') ? map : window.map;
    
    // [사용자 요청] 화면 흔들림 애니메이션 삭제 (빠른 이동)
    if (targetMap) {
        try {
            targetMap.setView([j.lat, j.lng], 17, { animate: false });
        } catch (e) {
            console.warn('SIGMA - Map setView failed (possibly hidden):', e);
        }
    } else {
        console.warn('SIGMA - Map object not found. Skipping map view update.');
    }

    // 지도 존재/오류 여부와 무관하게 선택 로직은 무조건 실행 (Phase/Split 등 타 탭 지원)
    const selFunc = (typeof selectJunction === 'function') ? selectJunction : window.selectJunction;
    if (typeof selFunc === 'function') {
        selFunc(jid);
    }

    // On mobile/small screens, close sidebar after selection
    if (window.innerWidth < 768) {
        if (typeof toggleLeftSidebar === 'function') toggleLeftSidebar();
    }
}

/**
 * [고도화] Phase/Split 탭 전용 실시간 검색 핸들러
 * @param {string} query 검색어
 * @param {boolean} isForceSelect 즉시 선택 여부 (조회 버튼 클릭 시)
 */
function handlePhaseSearch(query, isForceSelect = false) {
    const resultsEl = document.getElementById('phase-search-results');
    if (!resultsEl) return;

    query = query.trim().toLowerCase();
    
    // 검색어가 없으면 드롭다운 숨김
    if (!query) {
        resultsEl.classList.add('hidden');
        resultsEl.innerHTML = "";
        return;
    }

    const s = (typeof STATE !== 'undefined') ? STATE : window.STATE;
    if (!s || !s.junctions) return;

    const regionSelect = { value: window.CURRENT_REGION_CODE || 'L01' };
    const regionCode = regionSelect ? regionSelect.value : '110';

    // 통합 검색 필터링 (ID, 명칭, 연등번호 포함, 그리고 지역 선택 반영)
    const junctions = Object.values(s.junctions);
    const filtered = junctions.filter(j => {
        const idStr = String(j.id).toLowerCase();
        
        // 지역 필터
        let matchRegion = isMatchingRegion(j);
        if (!matchRegion) return false;

        const nameStr = (j.name || "").toLowerCase();
        const seqStr = String(j.seq || "").toLowerCase();
        const officeStr = (j.office || "").toLowerCase();
        return idStr.includes(query) || nameStr.includes(query) || seqStr.includes(query) || officeStr.includes(query);
    });

    if (isForceSelect && filtered.length > 0) {
        // '조회' 버튼 클릭 시 첫 번째 결과로 즉시 이동
        flyToIntersection(filtered[0].id);
        resultsEl.classList.add('hidden');
        document.getElementById('inp-search-phase-jid').value = filtered[0].name || filtered[0].id;
        return;
    }

    if (filtered.length === 0) {
        resultsEl.innerHTML = `<div style="padding:15px; color:#666; font-size:11px; text-align:center;">검색 결과가 없습니다.</div>`;
    } else {
        resultsEl.innerHTML = filtered.slice(0, 50).map(j => `
            <div class="j-list-item" onclick="selectPhaseSearchResult('${j.id}', '${j.name}')">
                <div class="j-item-id">ID: ${j.id}</div>
                <div class="j-item-name">${j.name || '-'}</div>
                <div class="j-item-info">${j.office || ''} | 연등: ${j.seq || '없음'}</div>
            </div>
        `).join('');
    }

    resultsEl.classList.remove('hidden');
}

/** 검색 결과 항목 클릭 시 처리 */
function selectPhaseSearchResult(jid, name) {
    flyToIntersection(jid);
    const resultsEl = document.getElementById('phase-search-results');
    const inputEl = document.getElementById('inp-search-phase-jid');
    
    if (resultsEl) resultsEl.classList.add('hidden');
    if (inputEl) inputEl.value = name || jid;
}

// 클릭 이벤트 리스너 추가 (바깥 클릭 시 드롭다운 닫기)
document.addEventListener('click', function(e) {
    const resultsEl = document.getElementById('phase-search-results');
    const inputEl = document.getElementById('inp-search-phase-jid');
    if (resultsEl && inputEl && !resultsEl.contains(e.target) && e.target !== inputEl) {
        resultsEl.classList.add('hidden');
    }
});
