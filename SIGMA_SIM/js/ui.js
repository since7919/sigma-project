/**
 * ui.js
 * ─────────────────────────────────────────────
 * UI 제어, DOM 캐시, 탭/섹션 관리, 사이드바 리사이저,
 * 스케일/스타일 업데이트, 툴팁 관리, 편집 모드 UI
 * 의존: config.js, utils.js
 */

/* ══════════════════════════════════════════
 *  DOM 캐시 객체
 * ══════════════════════════════════════════ */
const UI = {
    clock: document.getElementById('clock'),
    timeSlider: document.getElementById('timeSlider'),
    stat: document.getElementById('stat'),
    simSpeed: document.getElementById('sim-speed-display'),
    editForm: document.getElementById('edit-form'),
    editor: document.getElementById('dual-ring-editor'),
    noSelectMsg: document.getElementById('no-select-msg'),
    planIdx: document.getElementById('current-plan-idx'),
    nodeSizeVal: document.getElementById('val-node-size-bottom'),
    arrowSizeVal: document.getElementById('val-arrow-size-bottom'),
    nameSizeVal: document.getElementById('val-name-size-bottom'),
    btnSignalMode: document.getElementById('btn-signal-mode'),
    btnCycleMode: document.getElementById('btn-cycle-mode'),
    btnMapTheme: document.getElementById('btn-map-theme'),
    todDisplayTime: document.getElementById('tod-display-time'),
    todInpCycle: document.getElementById('tod-inp-cycle'),
    todInpOffset: document.getElementById('tod-inp-offset'),
    movBody: document.getElementById('mov-combined-body'),
    btnToggleNames: document.getElementById('btn-toggle-names'),
    btnToggleCycles: document.getElementById('btn-toggle-cycles')
};

/* ══════════════════════════════════════════
 *  플랜 선택기 초기화
 * ══════════════════════════════════════════ */
const initPlanSelector = () => {
    if (!UI.planIdx) return;
    let html = '';
    for (let i = 0; i < 16; i++) {
        html += `<option value="${i}">Plan ${i + 1}</option>`;
    }
    UI.planIdx.innerHTML = html;
};

/* ══════════════════════════════════════════
 *  섹션 접기/펼치기
 * ══════════════════════════════════════════ */
function toggleSection(header) {
    const content = header.nextElementSibling;
    if (!content) return;
    content.classList.toggle('collapsed');
    header.classList.toggle('collapsed');
    const icon = header.querySelector('.fold-icon');
    if (icon) icon.textContent = content.classList.contains('collapsed') ? '▼' : '▲';
}

/* ══════════════════════════════════════════
 *  메인 컨트롤러 숨김/펼침 토글
 * ══════════════════════════════════════════ */
function toggleControls() {
    const controls = document.getElementById('sim-controls');
    const btn = document.getElementById('btn-toggle-controls');
    if (!controls || !btn) return;

    controls.classList.toggle('minimized');
    const isMinimized = controls.classList.contains('minimized');
    
    if (isMinimized) {
        btn.style.display = '';
        btn.innerHTML = '<span class="handle-icon">🚦</span><span class="handle-text-bottom">신호 시뮬레이터</span>';
        btn.title = "신호 시뮬레이터 펼치기";
        // [연계] 시뮬레이터를 닫으면 신호등 모드도 종료 (이미 켜져 있는 경우만)
        if (STATE.showSignalArrows) {
            toggleSignalMode();
        }
    } else {
        btn.style.display = 'none';
        // [연계] 신호시뮬레이터를 열면 실행 시점의 현재 시간(now)으로 설정
        if (typeof STATE !== 'undefined') STATE.isManualTimeMode = false;
        if (typeof goToCurrentTime === 'function') goToCurrentTime();
        // [연계] 시뮬레이터를 열면 신호등 모드 자동 활성화 (아직 꺼져 있는 경우만)
        if (!STATE.showSignalArrows) {
            toggleSignalMode();
        }
    }
}

/* ══════════════════════════════════════════
 *  탭 전환
 * ══════════════════════════════════════════ */
function openTab(evt, tabName) {
    const targetTab = document.getElementById(tabName);
    // [강제 규칙] 유효한 탭 대상이 없는 경우 전환을 무시하여 최소 하나 이상의 탭이 항상 열려있도록 보장
    if (!targetTab) return;

    // [사용자 요구] 그룹 편집(선택) 상태에서 다른 탭으로 넘어가는 경우 자동으로 그룹 선택 상태 취소
    if (tabName !== 'tab-group') {
        if (typeof window.clearGroupSelection === 'function') {
            window.clearGroupSelection();
        }
    }

    document.querySelectorAll('.tab-content').forEach(c => c.classList.remove('active'));
    document.querySelectorAll('.tab').forEach(t => t.classList.remove('active'));

    targetTab.classList.add('active');

    if (evt && evt.currentTarget) {
        evt.currentTarget.classList.add('active');
    } else {
        document.querySelectorAll('.tabs .tab').forEach(btn => {
            if (btn.getAttribute('onclick')?.includes(tabName)) {
                btn.classList.add('active');
            }
        });
    }

    if (tabName === 'tab-home') { if (typeof renderHomeDashboard === 'function') renderHomeDashboard(); }
    if (tabName === 'tab-stats') renderStats();
    if (tabName === 'tab-group') { 
        const groupListEl = document.getElementById('group-list-container');
        if ((window._groupListDirty || (groupListEl && !groupListEl.children.length)) && typeof renderGroupList === 'function') {
            renderGroupList(true);
        }
        if (typeof STATE !== 'undefined' && STATE.activeJid && STATE.junctions[STATE.activeJid]) {
            const jGroup = parseInt(STATE.junctions[STATE.activeJid].group);
            if (!isNaN(jGroup) && jGroup > 0) {
                const alreadySame = typeof currentEditingGroup !== 'undefined' && currentEditingGroup !== null && String(currentEditingGroup) === String(jGroup);
                if (!alreadySame) {
                    loadGroupInfo(true, jGroup);
                } else if (typeof window.syncGroupMemberHighlight === 'function') {
                    window.syncGroupMemberHighlight(STATE.activeJid);
                }
            }
        }
        // 사용자가 교차로나 그룹을 선택하기 전에는 1번 그룹을 자동 선택하거나 지도를 이동하지 않습니다.
    }
    if (tabName === 'tab-sigmap') {
        if (typeof renderSignalMapTab === 'function') renderSignalMapTab();
    }
    if (tabName === 'tab-phase') { 
        if (typeof renderRingTables === 'function') renderRingTables();
        if (typeof renderSummaryTable === 'function') renderSummaryTable();
    }
    if (tabName === 'tab-db') { 
        if(typeof refreshDBStats === 'function') refreshDBStats(); 
        setTimeout(() => { if(typeof renderDBFileNames === "function") renderDBFileNames(); }, 50);
        setTimeout(() => { if(typeof renderDBFileNames === "function") renderDBFileNames(); }, 250);
        if(typeof checkAndAttachBatchSync === 'function') checkAndAttachBatchSync();
    }
    if (tabName === 'tab-civil') { 
        if (typeof renderCivilSummary === 'function') renderCivilSummary(); 
        if (STATE.activeJid && STATE.junctions && STATE.junctions[STATE.activeJid] && typeof renderCivilStats === 'function') renderCivilStats(STATE.activeJid);
    }
    if (tabName === 'tab-info') {
        const movContainer = document.getElementById('info-mov-combined-container');
        if (movContainer) {
            movContainer.style.display = STATE.isMapEditMode ? 'block' : 'none';
        }
        if (typeof renderRingTables === 'function' && STATE.activeJid && STATE.junctions && STATE.junctions[STATE.activeJid]) {
            renderRingTables();
        }
    }
}

/**
 * 사이드바 확장/숨김 토글 (3단계: Normal -> Expanded -> Hidden)
 */
function toggleSidebarExpand() {
    const sidebar = document.querySelector('.sidebar');
    const textEl = document.getElementById('sidebar-expand-text');
    const iconEl = document.querySelector('.sidebar-expand-handle .handle-icon');
    if (!sidebar) return;

    const isCollapsed = sidebar.classList.contains('collapsed');

    document.body.classList.remove('sidebar-expanded', 'sidebar-collapsed');
    sidebar.classList.remove('expanded');

    if (!isCollapsed) {
        sidebar.classList.add('collapsed');
        document.body.classList.add('sidebar-collapsed');
        if (iconEl) iconEl.innerText = '≪';
    } else {
        sidebar.classList.remove('collapsed');
        if (iconEl) iconEl.innerText = '≫';
    }

    setTimeout(() => {
        if (typeof map !== 'undefined' && map && map.invalidateSize) {
            map.invalidateSize();
        }
    }, 350);
}


/* ══════════════════════════════════════════
 *  App 상태 머신 (AppStateMachine)
 * ══════════════════════════════════════════ */
const AppStateMachine = {
    /** 모드 변경 메인 함수 */
    setMode: function (newMode) {
        if (STATE.appMode === newMode) return;

        console.log(`[AppStateMachine] Switching Mode: ${STATE.appMode} -> ${newMode}`);

        // 1. 이전 모드 정리 (Cleanup)
        this.exitMode(STATE.appMode);

        // 2. 상태 업데이트
        STATE.appMode = newMode;

        // 3. 새 모드 실행 (Init)
        this.enterMode(newMode);

        // 4. 전역 버튼 UI 업데이트
        this.updateGlobalUI(newMode);
    },

    /** 모드 진입 시 */
    enterMode: function (mode) {
        switch (mode) {
            case CONFIG.APP_MODE.SELECT:
                // 기본 선택 모드: 별도 초기화 없음 (Cleanup 후 순수 상태)
                break;

            case CONFIG.APP_MODE.NETWORK_EDIT:
                if (typeof window.RoadManager !== 'undefined') {
                    window.RoadManager.isEditMode = true;
                    // [최종 수정] 여기서 분석을 호출하던 잔여 로직 완전 삭제 (수동 제어권 확보)
                    window.RoadManager.render();
                }
                break;

            case CONFIG.APP_MODE.MAP_EDIT:
                STATE.isMapEditMode = true;
                if (STATE.activeJid && window.ArrowEditManager) {
                    window.ArrowEditManager.enter(STATE.activeJid);
                }
                this.refreshAllJunctions();
                const movContainer = document.getElementById('info-mov-combined-container');
                if (movContainer) movContainer.style.display = 'block';
                const guideWrapper = document.getElementById('arrow-edit-guide-wrapper');
                if (guideWrapper) guideWrapper.style.display = 'block';
                if (typeof renderRingTables === 'function' && STATE.activeJid) renderRingTables();
                break;

            case CONFIG.APP_MODE.ADD_NODE:
                STATE.isAddMode = true;
                map.getContainer().style.cursor = 'crosshair';
                break;
        }
    },

    /** 모드 이탈 시 (Cleanup) */
    exitMode: function (prevMode) {
        switch (prevMode) {
            case CONFIG.APP_MODE.NETWORK_EDIT:
                if (typeof window.RoadManager !== 'undefined') {
                    window.RoadManager.isEditMode = false;
                    window.RoadManager.selectedNode = null;
                    window.RoadManager.highlightGroupId = null;
                    window.RoadManager.render();
                }
                break;

            case CONFIG.APP_MODE.MAP_EDIT:
                STATE.isMapEditMode = false;
                STATE.focusedArrow = null;
                if (window.ArrowEditManager) {
                    window.ArrowEditManager.exit(true);
                }
                this.refreshAllJunctions();
                const movContainerExit = document.getElementById('info-mov-combined-container');
                if (movContainerExit) movContainerExit.style.display = 'none';
                break;

            case CONFIG.APP_MODE.ADD_NODE:
                STATE.isAddMode = false;
                map.getContainer().style.cursor = '';
                break;
        }
    },

    /** 각 교차로 마커 재렌더링 (편집/해제 상태 반영용) */
    /** 모든 교차로 마커 재렌더링 (편집 모드 시 성능 최적화를 위한 분할 처리) */
    refreshAllJunctions: function () {
        if (typeof drawJunction !== 'function') return;
        const jids = Object.keys(STATE.junctions);
        let idx = 0;
        const chunkSize = 30; // 프레임당 처리할 교차로 수

        const process = () => {
            const limit = Math.min(idx + chunkSize, jids.length);
            for (; idx < limit; idx++) {
                drawJunction(jids[idx]);
            }
            if (idx < jids.length) {
                requestAnimationFrame(process);
            } else {
                // 가시 영역 화살표 최적화 호출
                if (typeof refreshVisibleArrows === 'function') refreshVisibleArrows();
            }
        };
        requestAnimationFrame(process);
    },

    /** 모드에 따른 전역 버튼 UI 상태 업데이트 */
    updateGlobalUI: function (mode) {
        const btnAdd = document.getElementById('btn-add-junction');
        const btnMapEdit = document.getElementById('btn-map-edit');
        const btnNetworkEdit = document.getElementById('btn-edit-network');
        const btnResetArrows = document.getElementById('btn-reset-arrows');

        // 모든 버튼 초기화
        if (btnAdd) { btnAdd.className = 'phase-action-btn phase-btn-green'; btnAdd.innerHTML = '➕ 교차로 추가'; }
        if (btnMapEdit) { btnMapEdit.className = 'phase-action-btn phase-btn-purple'; btnMapEdit.innerText = "🔧 신호화살표 편집"; }
        if (btnResetArrows) {
            btnResetArrows.disabled = true;
            btnResetArrows.style.opacity = '0.5';
            btnResetArrows.style.pointerEvents = 'none';
        }
        if (btnNetworkEdit) {
            btnNetworkEdit.className = 'phase-action-btn phase-btn-purple';
            btnNetworkEdit.style.background = '';
            btnNetworkEdit.style.color = '';
            btnNetworkEdit.style.borderColor = '';
            btnNetworkEdit.style.boxShadow = '';
            btnNetworkEdit.textContent = '✏️ 편집 모드';
        }

        // 현재 모드 강조
        switch (mode) {
            case CONFIG.APP_MODE.ADD_NODE:
                if (btnAdd) { btnAdd.className = 'phase-action-btn phase-btn-red'; btnAdd.innerHTML = '⏹ 취소(종료)'; }
                break;
            case CONFIG.APP_MODE.MAP_EDIT:
                if (btnMapEdit) { btnMapEdit.className = 'phase-action-btn phase-btn-green'; btnMapEdit.innerText = "💾 편집 완료"; }
                if (btnResetArrows) {
                    btnResetArrows.disabled = false;
                    btnResetArrows.style.opacity = '1';
                    btnResetArrows.style.pointerEvents = 'auto';
                }
                break;
            case CONFIG.APP_MODE.NETWORK_EDIT:
                if (btnNetworkEdit) {
                    btnNetworkEdit.className = 'phase-action-btn phase-btn-green';
                    btnNetworkEdit.textContent = '⏹️ 편집 종료';
                }
                break;
        }
    }
};

/* ══════════════════════════════════════════
 *  Phase/Split 편집 모드 토글
 * ══════════════════════════════════════════ */
function syncConfigEditUI() {
    const btnApply = document.getElementById('btn-config-apply');
    const dot = document.getElementById('editor-active-dot');

    // 입력 요소 활성/비활성 (항상 편집 가능 상태 유지)
    document.querySelectorAll('#tab-phase input, #tab-phase select').forEach(el => {
        el.disabled = false;
    });
    document.querySelectorAll('#tab-phase .editor-input').forEach(el => {
        el.disabled = false;
    });

    if (btnApply) {
        btnApply.style.opacity = '1';
        btnApply.style.pointerEvents = 'auto';
        btnApply.style.cursor = 'pointer';
    }
    if (dot) dot.style.display = 'block';
}

/* ══════════════════════════════════════════
 *  사이드바 리사이저
 * ══════════════════════════════════════════ */
let isResizing = false;

function initSidebarResizer() {
    const resizer = document.getElementById('resizer');
    if (!resizer) return;

    let rafId = null;

    const onMouseDown = (e) => {
        isResizing = true;
        document.body.classList.add('resizing');
        
        window.addEventListener('mousemove', onMouseMove);
        window.addEventListener('mouseup', onMouseUp);
    };

    const onMouseMove = (e) => {
        if (!isResizing) return;
        
        // requestAnimationFrame으로 프레임당 한 번만 업데이트하여 부하 감소
        if (rafId) cancelAnimationFrame(rafId);
        
        rafId = requestAnimationFrame(() => {
            const newWidth = window.innerWidth - e.clientX;
            // [경계 설정] 좌측 사이드바(220px)와 핸들을 고려하여 최대 너비 제한
            const maxWidth = window.innerWidth - 250;
            if (newWidth > 320 && newWidth < maxWidth) {
                document.documentElement.style.setProperty('--sidebar-width', newWidth + 'px');
                if (typeof map !== 'undefined' && map.invalidateSize) {
                    map.invalidateSize({ animate: false });
                }
            }
        });
    };

    const onMouseUp = () => {
        isResizing = false;
        document.body.classList.remove('resizing');
        window.removeEventListener('mousemove', onMouseMove);
        window.removeEventListener('mouseup', onMouseUp);
        
        if (typeof map !== 'undefined' && map.invalidateSize) {
            map.invalidateSize();
        }
    };

    resizer.addEventListener('mousedown', onMouseDown);
}

/* ══════════════════════════════════════════
 *  스케일(크기) 업데이트
 * ══════════════════════════════════════════ */
function updateScales() {
    try {
        const saved = localStorage.getItem('sigma_arrow_scale');
        if (saved) {
            const num = parseFloat(saved);
            if (!isNaN(num) && num >= 0.4 && num <= 3.0) {
                STATE.arrowScale = num;
            }
        }
    } catch(e) {}

    syncScaleNode(STATE.nodeScale);
    syncScaleArrow(STATE.arrowScale);
}

function syncScaleNode(val) {
    if (val !== undefined) STATE.nodeScale = val;
    document.documentElement.style.setProperty('--node-scale', STATE.nodeScale);
    if (STATE.junctions) {
        Object.values(STATE.junctions).forEach(j => {
            if (j.marker && j.marker.setRadius) {
                const isSelected = (j.id === STATE.activeJid);
                j.marker.setRadius((isSelected ? 11 : 6) * STATE.nodeScale);
            }
        });
    }
}

function syncScaleArrow(val) {
    if (val !== undefined) {
        const parsed = parseFloat(val);
        if (!isNaN(parsed)) {
            STATE.arrowScale = Math.max(0.4, Math.min(3.0, Math.round(parsed * 10) / 10));
        }
    }
    document.documentElement.style.setProperty('--arrow-scale', STATE.arrowScale);

    // 1) 신호 시뮬레이터 플로팅 바 UI 동기화
    const rangeEl = document.getElementById('sim-arrow-scale-range');
    const textEl = document.getElementById('sim-arrow-scale-text');
    if (rangeEl && Math.abs(parseFloat(rangeEl.value) - STATE.arrowScale) > 0.01) {
        rangeEl.value = STATE.arrowScale;
    }
    if (textEl) {
        textEl.textContent = STATE.arrowScale.toFixed(1) + 'x';
    }

    // 2) 프리셋 버튼 활성 상태 동기화
    document.querySelectorAll('.btn-arrow-scale-preset').forEach(btn => {
        const pScale = parseFloat(btn.getAttribute('data-scale'));
        btn.classList.toggle('active', Math.abs(pScale - STATE.arrowScale) < 0.05);
    });

    // 3) 좌측 사이드바 시각화 설정(신호등 크기 슬라이더) 동기화
    const valSpan = document.getElementById('val-arrow-size-bottom');
    if (valSpan) {
        let label = '보통';
        if (STATE.arrowScale <= 1.0) label = '작게';
        else if (STATE.arrowScale >= 2.0) label = '크게';
        valSpan.innerText = label;
    }
    document.querySelectorAll('.step-slider').forEach(container => {
        const onclickAttr = container.getAttribute('onclick') || '';
        if (onclickAttr.includes("'arrow'") && typeof window.updateStepSliderUI === 'function') {
            const step = STATE.arrowScale <= 1.0 ? 0 : (STATE.arrowScale >= 2.0 ? 2 : 1);
            window.updateStepSliderUI(container, step);
        }
    });

    // 4) 로컬스토리지 영구 보존
    try {
        localStorage.setItem('sigma_arrow_scale', String(STATE.arrowScale));
    } catch(e) {}
}

/**
 * 신호 시뮬레이터: 화살표 크기 절대값 설정
 */
function setSimArrowScale(val) {
    syncScaleArrow(val);
}

/**
 * 신호 시뮬레이터: 화살표 크기 증감 (+0.1 or -0.1)
 */
function adjustSimArrowScale(delta) {
    const cur = (typeof STATE !== 'undefined' && STATE.arrowScale) ? STATE.arrowScale : 1.5;
    syncScaleArrow(cur + delta);
}

/**
 * 신호 시뮬레이터: 슬라이더 oninput 실시간 변경
 */
function onSimArrowScaleChange(val) {
    syncScaleArrow(val);
}

/* ══════════════════════════════════════════
 *  시간 표시 막대: 1시간 눈금선 및 정각 자석 스냅(Magnetic Snap)
 * ══════════════════════════════════════════ */

/**
 * 1시간 단위 눈금선(0시~24시) 생성 및 이벤트 초기화
 */
function renderTimeTicks() {
    const ticksContainer = document.getElementById('timeTicks');
    if (!ticksContainer) return;

    // 만약 HTML에 미리 렌더링되어 있지 않다면 동적 생성 (SSR/초기 미생성 대비)
    if (ticksContainer.children.length === 0) {
        let html = '';
        for (let h = 0; h <= 24; h++) {
            const isMajor = (h % 3 === 0);
            const pct = (h / 24 * 100).toFixed(4);
            const cls = isMajor ? 'time-tick major' : 'time-tick minor';
            const title = `${String(h).padStart(2, '0')}:00 (클릭 시 정각 이동)`;
            html += `<div class="${cls}" data-hour="${h}" style="left: ${pct}%;" title="${title}"></div>`;
        }
        ticksContainer.innerHTML = html;
    }

    // 각 눈금 클릭 시 해당 정각으로 이동 이벤트 연결
    ticksContainer.querySelectorAll('.time-tick').forEach(tick => {
        tick.onclick = (e) => {
            e.stopPropagation();
            const h = parseInt(tick.getAttribute('data-hour'), 10);
            if (!isNaN(h)) {
                snapTimeSliderToHour(h, true);
            }
        };
    });
}

/**
 * 슬라이더를 지정한 시간(0~24) 정각으로 정확히 맞추고 피드백 제공
 * @param {number} hour - 0부터 24까지의 정각 시간
 * @param {boolean} showFeedback - 피드백 표시 여부
 */
function snapTimeSliderToHour(hour, showFeedback = true) {
    if (typeof STATE !== 'undefined') STATE.isManualTimeMode = true;
    const slider = (typeof UI !== 'undefined' && UI.timeSlider) ? UI.timeSlider : document.getElementById('timeSlider');
    if (!slider) return;
    const targetSec = (hour >= 24) ? 86399 : Math.max(0, Math.floor(hour * 3600));
    slider.value = targetSec;
    
    if (typeof updateSim === 'function') {
        updateSim();
    }

    if (showFeedback) {
        // 1. 시계 펄스 애니메이션 피드백
        const clock = (typeof UI !== 'undefined' && UI.clock) ? UI.clock : document.getElementById('clock');
        if (clock) {
            clock.classList.remove('snap-pulse');
            void clock.offsetWidth; // Reflow 트리거
            clock.classList.add('snap-pulse');
        }

        // 2. 상태 텍스트에 정각 스냅 안내 표출
        const stat = (typeof UI !== 'undefined' && UI.stat) ? UI.stat : document.getElementById('stat');
        if (stat) {
            const hStr = String(hour >= 24 ? 24 : hour).padStart(2, '0');
            stat.innerText = `⏱ ${hStr}:00 정각 스냅`;
            stat.style.color = '#38bdf8';
            
            clearTimeout(window._snapFeedbackTimer);
            window._snapFeedbackTimer = setTimeout(() => {
                if (typeof STATE !== 'undefined' && !STATE.simTimer) {
                    stat.innerText = "MANUAL";
                    stat.style.color = "var(--accent)";
                } else {
                    stat.innerText = "RUNNING";
                    stat.style.color = "var(--accent)";
                }
            }, 1200);
        }
    }
}

/**
 * 현재 슬라이더 값이 정각 근처일 경우 가장 가까운 정각으로 자석 스냅
 * @param {number} thresholdSec - 스냅 판정 반경(초 단위, 기본 ±900초 = 15분)
 * @returns {boolean} 스냅 수행 여부
 */
function checkAndSnapTimeSlider(thresholdSec = 900) {
    const slider = (typeof UI !== 'undefined' && UI.timeSlider) ? UI.timeSlider : document.getElementById('timeSlider');
    if (!slider) return false;
    const curSec = parseInt(slider.value, 10);
    if (isNaN(curSec)) return false;

    // 가장 가까운 정각 시간(0~24) 계산
    const nearestHour = Math.round(curSec / 3600);
    const nearestSec = (nearestHour >= 24) ? 86399 : (nearestHour * 3600);
    const diff = Math.abs(curSec - nearestSec);

    // 정각 근처(15분 이내)이며 이미 딱 맞추어져 있지 않은 경우 스냅
    if (diff > 0 && diff <= thresholdSec) {
        snapTimeSliderToHour(nearestHour, true);
        return true;
    }
    return false;
}

/**
 * 타임슬라이더 눈금선 및 스냅 인터랙션 초기화
 */
function initTimeSliderTicks() {
    renderTimeTicks();

    const slider = (typeof UI !== 'undefined' && UI.timeSlider) ? UI.timeSlider : document.getElementById('timeSlider');
    if (slider) {
        // 드래그 종료 또는 클릭 확정 시 정각 근처면 자석 스냅 (change)
        slider.addEventListener('change', () => {
            checkAndSnapTimeSlider(900); // ±15분 이내 정각 스냅
        });

        // 포인터(마우스/터치)를 뗐을 때 즉시 스냅 판정
        slider.addEventListener('pointerup', () => {
            setTimeout(() => {
                checkAndSnapTimeSlider(900);
            }, 10);
        });

        // 타임슬라이더 컨테이너 클릭 시 스냅 대응
        const container = document.getElementById('timeSliderContainer');
        if (container) {
            container.addEventListener('click', () => {
                setTimeout(() => {
                    checkAndSnapTimeSlider(900);
                }, 50);
            });
        }
    }
}

/* ══════════════════════════════════════════
 *  명칭 스타일 업데이트
 * ══════════════════════════════════════════ */
function updateNameStyles() {
    syncScaleName(window._currentNameSize || 11);
}

function syncScaleName(val) {
    if (val !== undefined) window._currentNameSize = val;
    else val = window._currentNameSize || 11;
    document.documentElement.style.setProperty('--name-size', val + 'px');
    document.querySelectorAll('.leaflet-tooltip-own').forEach(el => {
        el.style.fontSize = val + 'px';
    });
}
function syncColorName(val) {
    document.documentElement.style.setProperty('--name-color', val);
    document.querySelectorAll('.leaflet-tooltip-own').forEach(el => {
        el.style.color = val;
    });
}

/* ══════════════════════════════════════════
 *  툴팁 관리
 * ══════════════════════════════════════════ */
// refreshVisibleArrows → junction.js 정본 사용

function refreshVisibleTooltips() {
    if (typeof window.syncInfoDropdownUI === 'function') window.syncInfoDropdownUI();
    const zoom = map.getZoom();
    const bounds = map.getBounds();

    STATE.showId = document.getElementById('chk-show-id')?.checked || false;
    STATE.showName = document.getElementById('chk-show-name')?.checked || false;
    STATE.showSeq = document.getElementById('chk-show-seq')?.checked || false;
    STATE.showPolice = document.getElementById('chk-show-police')?.checked || false;
    STATE.showOffice = document.getElementById('chk-show-office')?.checked || false;
    STATE.showCycle = document.getElementById('chk-show-cycle')?.checked || false;
    STATE.showOffset = document.getElementById('chk-show-offset')?.checked || false;
    STATE.showLatLng = document.getElementById('chk-show-latlng')?.checked || false;
    STATE.showGroup = document.getElementById('chk-show-group')?.checked || false;
    STATE.showController = document.getElementById('chk-show-controller')?.checked || false;

    // [최적화] 줌 레벨 14 미만(축소 상태)에서는 성능 보호를 위해 모든 교차로 라벨 숨김
    let visibleCount = 0;
    const minZoom = (typeof CONFIG !== 'undefined' && CONFIG.MIN_ZOOM_FOR_TEXT) ? CONFIG.MIN_ZOOM_FOR_TEXT : 14;
    const isZoomValid = zoom >= minZoom;
    
    if (isZoomValid) {
        Object.keys(STATE.junctions).forEach(jid => {
            const j = STATE.junctions[jid];
            if (bounds.contains([j.lat, j.lng])) visibleCount++;
        });
    }

    // 화면에 400개 이상의 교차로가 한 번에 보일 때는 DOM 부하(메모리 렉) 방지를 위해 툴팁 강제 숨김
    const MAX_TOOLTIPS = 400;
    const forceHide = visibleCount > MAX_TOOLTIPS;

    if (forceHide && isZoomValid && (STATE.showName || STATE.showCycleColors)) {
        if (!window._toastShownForLimit) {
            const div = document.createElement('div');
            div.style.position = 'absolute';
            div.style.top = '80px';
            div.style.left = '50%';
            div.style.transform = 'translateX(-50%)';
            div.style.background = 'rgba(231, 76, 60, 0.9)';
            div.style.color = '#fff';
            div.style.padding = '8px 16px';
            div.style.borderRadius = '20px';
            div.style.zIndex = '9999';
            div.style.fontSize = '12px';
            div.style.fontWeight = 'bold';
            div.style.pointerEvents = 'none';
            div.style.boxShadow = '0 4px 6px rgba(0,0,0,0.3)';
            div.innerText = '화면에 교차로가 너무 많아 텍스트 표시가 생략되었습니다. (지도를 확대해주세요)';
            document.body.appendChild(div);
            window._toastShownForLimit = true;
            setTimeout(() => {
                div.style.opacity = '0';
                div.style.transition = 'opacity 1s';
                setTimeout(() => div.remove(), 1000);
            }, 3000);
            setTimeout(() => { window._toastShownForLimit = false; }, 8000); // 8초 쿨타임
        }
    }

    // 현재 체크박스 상태를 강제로 STATE에 반영 (동기화 보장)
    Object.keys(STATE.junctions).forEach(jid => {
        const j = STATE.junctions[jid];
        if (!j.marker) return;

        const isVisible = isZoomValid && !forceHide && bounds.contains([j.lat, j.lng]);

        if (!isVisible) {
            if (j.marker.getTooltip()) {
                j.marker.unbindTooltip();
                j.lastTooltipContent = null;
            }
            return;
        }
        refreshJunctionTooltip(jid);
    });
}

function refreshJunctionTooltip(jid) {
    const j = STATE.junctions[jid];
    if (!j || !j.marker) return;

    // [성능 극대화] 처음 생성 시점에 줌 레벨과 화면 영역을 무시하고 수만 개의 툴팁을 DOM에
    // 강제 주입하는 병목 현상을 막기 위해, 렌더링 전 최우선으로 가시성을 검사합니다.
    if (window.map) {
        const zoom = map.getZoom();
        const bounds = map.getBounds();
        const minZoom = (typeof CONFIG !== 'undefined' && CONFIG.MIN_ZOOM_FOR_TEXT) ? CONFIG.MIN_ZOOM_FOR_TEXT : 14;
        if (zoom < minZoom || !bounds.contains([j.lat, j.lng])) {
            if (j.marker.getTooltip()) {
                j.marker.unbindTooltip();
                j.lastTooltipContent = null;
            }
            return; // 화면 밖이거나 줌아웃 상태면 아예 렌더링 연산을 수행하지 않음
        }
    }

    // [Fix] 주기 모드가 켜져 있으면 그룹ID와 주기를 강제로 표시
    const forceCycleInfo = STATE.showCycleColors;
    let { showId, showName, showSeq, showPolice, showOffice, showCycle, showOffset, showLatLng, showGroup, showController } = STATE;

    if (forceCycleInfo) {
        showGroup = true;
        showCycle = true;
    }

    if (!showId && !showName && !showSeq && !showPolice && !showOffice && !showCycle && !showOffset && !showLatLng && !showGroup && !showController) {
        j.marker.unbindTooltip();
        return;
    }

    const t = parseInt(UI.timeSlider.value);
    const simDayIdx = STATE.currentJunctionDayTypeIdx;
    const cycle = j._simCycle || getCurrentOperatingCycle(j, t, simDayIdx);

    let parts = [];
    if (showName) parts.push(`<span style="color:var(--name-color);">${j.name}</span>`);
    if (showId) parts.push(`ID: ${j.id}`);
    if (showSeq) parts.push(`SEQ: ${j.seq}`);
    if (showPolice) parts.push(`POL: ${j.police}`);
    if (showOffice) parts.push(`OFF: ${j.office}`);
    if (showGroup) parts.push(`GRP: ${j.group || 0}`);
    if (showCycle) {
        // [수정] 신호등 모드가 활성화되었을 때만 상세 잔여 시간(괄호 부분)을 표시함
        const cycleProgress = (j._simCycle && STATE.showSignalArrows) ? ` (${j._simPos || 0}/${j._simCycle}s)` : '';
        parts.push(`CYC: ${cycle}s${cycleProgress}`);
    }
    if (showOffset) parts.push(`OFS: ${getCurrentOperatingOffset(j, t, simDayIdx)}`);
    if (showController) parts.push(`CON: ${j.controller || '-'}`);
    if (showLatLng) parts.push(`${j.lat.toFixed(6)}, ${j.lng.toFixed(6)}`);

    const content = parts.join('<br>');

    // [성능최적화] 이전 내용과 동일하고 툴팁이 이미 존재하면 업데이트 건너뜀
    const z = window.map ? window.map.getZoom() : 18;
    const currentPermanent = (z >= 16) && (STATE.showAllTooltips || STATE.showCycleColors || STATE.showName || STATE.showId || STATE.showSeq || STATE.showPolice || STATE.showOffice || STATE.showCycle || STATE.showOffset || STATE.showLatLng || STATE.showGroup || STATE.showController);
    const hasTooltip = !!j.marker.getTooltip();
    
    if (hasTooltip && j.lastTooltipContent === content && j.lastPermanentState === currentPermanent) {
        return;
    }
    j.lastTooltipContent = content;
    j.lastPermanentState = currentPermanent;

    if (j.marker.getTooltip()) {
        j.marker.setTooltipContent(content);
        if (j.marker.getTooltip().options.permanent !== j.lastPermanentState) {
            j.marker.unbindTooltip();
            bindNewTooltip(j, jid, content);
        }
    } else {
        bindNewTooltip(j, jid, content);
    }
}

function bindNewTooltip(j, jid, content) {
    const z = window.map ? window.map.getZoom() : 18;
    const isPermanent = (z >= 16) && (STATE.showAllTooltips || STATE.showCycleColors || STATE.showName || STATE.showId || STATE.showSeq || STATE.showPolice || STATE.showOffice || STATE.showCycle || STATE.showOffset || STATE.showLatLng || STATE.showGroup || STATE.showController);
    j.lastPermanentState = isPermanent;
    j.marker.bindTooltip(content, {
        permanent: isPermanent,
        direction: 'top',
        className: 'leaflet-tooltip-own',
        offset: [0, -10],
        opacity: isPermanent ? 1 : 0.8
    });
}

function toggleAllTooltips() {
    STATE.showAllTooltips = !STATE.showAllTooltips;
    const btn = document.getElementById('btn-tooltip-all');
    if (btn) btn.classList.toggle('active', STATE.showAllTooltips);
    refreshVisibleTooltips();
}

/* ══════════════════════════════════════════
 *  신호등 / 주기 모드 토글
 * ══════════════════════════════════════════ */
function toggleSignalMode() {
    STATE.showSignalArrows = !STATE.showSignalArrows;
    if (UI.btnSignalMode) UI.btnSignalMode.classList.toggle('active', STATE.showSignalArrows);
    if (typeof window.syncSignalPopoverUI === 'function') window.syncSignalPopoverUI();
    refreshVisibleArrows();

    // [New] 신호등 On 시 교차로 크기 1.5 확대, Off 시 0.5 축소
    const val = STATE.showSignalArrows ? 1.5 : 0.5;
    if (typeof syncScaleNode === 'function') {
        syncScaleNode(val);
        const labels = ['작게', '보통', '크게'];
        const step = (val === 1.5) ? 2 : 0;
        const valSpan = document.getElementById('val-node-size-bottom');
        if (valSpan) valSpan.innerText = labels[step];
        document.querySelectorAll('.step-slider').forEach(container => {
            const onclickAttr = container.getAttribute('onclick') || '';
            if (onclickAttr.includes("'node'") && typeof window.updateStepSliderUI === 'function') {
                window.updateStepSliderUI(container, step);
            }
        });
    }

    // [New] 신호등 On 시 컨트롤러(슬라이더) 표시, Off 시 숨김
    const controls = document.getElementById('sim-controls');
    if (controls) {
        const isMinimized = controls.classList.contains('minimized');
        if (STATE.showSignalArrows && isMinimized) {
            toggleControls(); // 펼치기
        } else if (!STATE.showSignalArrows && !isMinimized) {
            toggleControls(); // 숨기기
        }
    }

    // 신호등 On 시 자동 재생 & 4배속 기본값 설정, Off 시 자동 멈춤
    if (STATE.showSignalArrows) {
        // [연계] 신호시뮬레이터를 실행했을 때는 실행 시점의 현재 시간(now)에서 실행
        if (typeof STATE !== 'undefined') STATE.isManualTimeMode = false;
        if (typeof goToCurrentTime === 'function') goToCurrentTime();
        if (typeof setSpeed === 'function') setSpeed(4); // [New] 기본 4배속 강제
        if (typeof startSim === 'function') startSim();
    } else {
        if (typeof pauseSim === 'function') pauseSim();
    }
}

function toggleCycleMode() {
    STATE.showCycleColors = !STATE.showCycleColors;
    UI.btnCycleMode.innerHTML = `🎨 주기`;
    UI.btnCycleMode.classList.toggle('active', STATE.showCycleColors);

    // [New] 주기 모드 활성화 시 체크박스 연동 및 STATE 강제 동기화
    if (STATE.showCycleColors) {
        const ids = ['chk-show-group', 'chk-show-cycle', 'chk-show-name'];
        ids.forEach(id => {
            const el = document.getElementById(id);
            if (el) el.checked = true;
        });
        STATE.showGroup = true;
        STATE.showCycle = true;
        STATE.showName = true;
    }

    const leg = document.getElementById('legend-cycle-colors');
    if (leg) {
        leg.style.display = STATE.showCycleColors ? 'block' : 'none';
        if (STATE.showCycleColors) updateCycleLegend();
    }

    Object.keys(STATE.junctions).forEach(jid => drawJunction(jid, true));
    refreshVisibleTooltips(); // 강제 툴팁 갱신
}

function updateCycleLegend() {
    const leg = document.getElementById('legend-cycle-colors');
    let html = '<div style="font-weight:bold; margin-bottom:5px; border-bottom:1px solid #555; padding-bottom:3px;">신호주기 (초)</div>';
    [50, 100, 150, 200, 250].forEach(s => {
        html += `<div class="legend-item"><div class="legend-color" style="background:${getCycleColor(s)}"></div>${s}s</div>`;
    });
    leg.innerHTML = html;
}

/* ══════════════════════════════════════════
 *  TOD 모드 (현재 비활성 – 그룹 선택기 항상 표시)
 * ══════════════════════════════════════════ */
function toggleTodMode() {
    // 그룹 선택기는 항상 표시되도록 변경됨
}

/* ══════════════════════════════════════════
 *  주기 표시 업데이트 (Split 합계 vs 목표)
 * ══════════════════════════════════════════ */
function updateCycleDisplay(p, s) {
    const sA = p.splitA.reduce((a, b) => a + b, 0);
    const sB = p.splitB.reduce((a, b) => a + b, 0);
    const target = s.cycle || 100;
    const isMatch = (sA === target && sB === target);

    const cycInp = document.getElementById('tod-inp-cycle');
    if (cycInp) {
        cycInp.value = target;
        cycInp.style.color = isMatch ? '#00ff88' : '#ff4444';
    }

    const cycleInputInfo = document.getElementById('inp-cycle');
    if (cycleInputInfo) cycleInputInfo.value = isMatch ? target : 0;

    if (isMatch && STATE.junctions[STATE.activeJid]?.marker) {
        const color = getCycleColor(target);
        const inner = STATE.junctions[STATE.activeJid].marker.getElement()?.querySelector('div');
        if (inner) inner.style.backgroundColor = color;
    }
}

/* ══════════════════════════════════════════
 *  범용 데이터 테이블 뷰어 (Virtualized, Searchable, Editable)
 * ──────────────────────────────────────────
 *  Yearbook의 고성능 테이블 UI를 범용으로 확장
 * ══════════════════════════════════════════ */
/**
 * 범용 데이터 테이블 팝업 창 열기
 * @param {Object} options - { title, headers, data, type, onSync, existingIds }
 */
function goHome() {
    console.log("[UI] Resetting to post-load state...");

    // 1. 모든 선택 상태 해제
    if (typeof deselectJunction === 'function') deselectJunction();
    STATE.selectedJids = [];
    STATE.highlightedGroupId = null;

    // 2. 앱 모드 및 편집 상태 초기화
    if (typeof AppStateMachine !== 'undefined') {
        AppStateMachine.setMode(CONFIG.APP_MODE.SELECT);
    }
    STATE.isMapEditMode = false;
    STATE.isAddMode = false;
    STATE.isManualPlanView = false;

    // 3. 지도 및 시각화 레이어 초기화
    if (typeof map !== 'undefined') {
        if (CONFIG.DEFAULT_LATLNG) map.setView(CONFIG.DEFAULT_LATLNG, 13);
        
        // 연동 그룹 하이라이트 제거
        if (STATE.geoJsonLayer && typeof updateGeoJsonStyle === 'function') {
            updateGeoJsonStyle();
        }
    }

    // 4. 시간 및 시뮬레이션 초기화
    if (typeof goToCurrentTime === 'function') goToCurrentTime();
    if (typeof pauseSim === 'function') pauseSim();

    // 5. 탭 및 UI 패널 초기화
    openTab(null, 'tab-home');
    const leftSidebar = document.getElementById('left-search-sidebar');
    if (leftSidebar && !leftSidebar.classList.contains('hidden')) {
        if (typeof toggleLeftSidebar === 'function') toggleLeftSidebar();
    }

    // 6. 데이터 연동 UI 컴포넌트 강제 리프레시
    if (typeof refreshDBStats === 'function') refreshDBStats();
    if (typeof renderRingTables === 'function') renderRingTables();
    if (typeof renderSummaryTable === 'function') renderSummaryTable();
    if (typeof renderHomeDashboard === 'function') renderHomeDashboard();
    if (typeof renderStats === 'function') renderStats();
    
    // 7. 지도 객체(마커/툴팁/화살표) 갱신
    if (typeof refreshVisibleTooltips === 'function') refreshVisibleTooltips();
    if (typeof refreshVisibleArrows === 'function') refreshVisibleArrows();
    
    // 8. 모든 마커 스타일 원복 (하이라이트 제거)
    Object.keys(STATE.junctions).forEach(jid => {
        if (typeof drawJunction === 'function') drawJunction(jid, true);
    });

    // 9. [추가] RoadManager (연동 도로망) 선택 및 하이라이트 초기화
    if (window.RoadManager) {
        window.RoadManager.selectedNode = null;
        window.RoadManager.highlightGroupId = null;
        if (typeof window.RoadManager.render === 'function') {
            window.RoadManager.render();
        }
    }

    // 10. [추가] Group TOD 탭의 멤버 하이라이트 제거
    if (typeof highlightGroupMembers === 'function') {
        highlightGroupMembers([]);
    }

    // 11. [추가] Yearbook (민원) 관련 가시 레이어 제거
    if (typeof clearCivilHighlight === 'function') {
        clearCivilHighlight();
    }
    if (STATE.showCivilMap && typeof toggleCivilMapLayer === 'function') {
        toggleCivilMapLayer(); // 맵 레이어 끄기
    }

    console.log("[UI] System successfully reset to home state.");
}
window.goHome = goHome;

/**
 * 경찰청 UTIC 신호데이터 수신 및 교차로 객체 바인딩 헬퍼
 */
function applyUticDataToJunction(j, resData) {
    if (!j || !resData) return;

    // 1. 주간 요일 계획 업데이트 (월;화;수;목;금;토;일)
    if (resData.weeklyPlan) {
        j.weeklyPlan = resData.weeklyPlan;
    }

    // 2. TOD 1~10 일계획 및 1~16 슬롯 스케줄 업데이트 (NO 1~6 주기별 그룹핑 및 INDEX 1~16 자동 배치)
    if (Array.isArray(resData.todPlans)) {
        if (!j.dayPlans) j.dayPlans = Array.from({ length: 10 }, () => (typeof createEmptyPlans === 'function' ? createEmptyPlans() : []));
        if (!j.schedules) j.schedules = Array.from({ length: 10 }, () => (typeof createEmptySched === 'function' ? createEmptySched() : []));

        resData.todPlans.forEach(tpItem => {
            const dayIdx = (tpItem.day_plan !== undefined ? tpItem.day_plan : tpItem.dayPlan) - 1;
            if (dayIdx < 0 || dayIdx >= 10) return;

            if (Array.isArray(tpItem.time_plans)) {
                if (typeof organizeUticTodPlans === 'function') {
                    const organized = organizeUticTodPlans(tpItem.time_plans);
                    j.dayPlans[dayIdx] = organized.dayPlans;
                    j.schedules[dayIdx] = organized.schedules;
                } else {
                    tpItem.time_plans.forEach(tp => {
                        const sIdx = (tp.slot_idx !== undefined ? tp.slot_idx : tp.slotIdx) - 1;
                        if (sIdx < 0 || sIdx >= 16) return;
                        const rawH = parseInt(tp.h);
                        const rawM = parseInt(tp.m) || 0;
                        const cycleVal = parseInt(tp.cycle) || 0;
                        const splitsA = Array.isArray(tp.splitA) ? tp.splitA : [];
                        const splitsB = Array.isArray(tp.splitB) ? tp.splitB : [];
                        const sumA = splitsA.reduce((a, b) => a + b, 0);
                        const sumB = splitsB.reduce((a, b) => a + b, 0);
                        const isBlank = (rawH === -1) || ((rawH === 0 || isNaN(rawH)) && rawM === 0 && sumA === 0 && sumB === 0) || (cycleVal === 0 && sumA === 0 && sumB === 0);

                        if (!j.schedules[dayIdx][sIdx]) {
                            j.schedules[dayIdx][sIdx] = { sIdx, h: -1, m: 0, cycle: 0, idx: 1 };
                        }
                        if (isBlank) {
                            j.schedules[dayIdx][sIdx].h = -1;
                            j.schedules[dayIdx][sIdx].m = 0;
                            j.schedules[dayIdx][sIdx].cycle = 0;
                            j.schedules[dayIdx][sIdx].idx = tp.idx || 1;
                        } else {
                            j.schedules[dayIdx][sIdx].h = isNaN(rawH) ? 0 : rawH;
                            j.schedules[dayIdx][sIdx].m = rawM;
                            j.schedules[dayIdx][sIdx].cycle = cycleVal > 0 ? cycleVal : (sumA > 0 ? sumA : 100);
                            j.schedules[dayIdx][sIdx].idx = tp.idx || 1;
                        }

                        if (!j.dayPlans[dayIdx][sIdx]) {
                            j.dayPlans[dayIdx][sIdx] = { cycle: 0, offset: 0, splitA: [0,0,0,0,0,0,0,0], splitB: [0,0,0,0,0,0,0,0] };
                        }
                        j.dayPlans[dayIdx][sIdx].cycle = isBlank ? 0 : (cycleVal > 0 ? cycleVal : (sumA > 0 ? sumA : 100));
                        j.dayPlans[dayIdx][sIdx].offset = isBlank ? 0 : (tp.offset || 0);
                        if (Array.isArray(tp.splitA)) j.dayPlans[dayIdx][sIdx].splitA = [...tp.splitA];
                        if (Array.isArray(tp.splitB)) j.dayPlans[dayIdx][sIdx].splitB = [...tp.splitB];
                    });
                }
            }
        });
    }

    // 3. 시그널맵 업데이트 (플랜 1~6, Ring A/B)
    if (Array.isArray(resData.signalMaps)) {
        if (!j.signalMaps) {
            j.signalMaps = Array.from({ length: 6 }, () => ({
                stepsA: [], stepsB: [],
                movA: [1,2,3,4,0,0,0,0], movB: [5,6,7,8,0,0,0,0],
                pedMovA: [101,102,0,0,0,0,0,0], pedMovB: [105,106,0,0,0,0,0,0],
                yellowA: [3,3,3,3,0,0,0,0], yellowB: [3,3,3,3,0,0,0,0],
                allredA: [2,2,2,2,0,0,0,0], allredB: [2,2,2,2,0,0,0,0],
                pedA: [0,15,0,15,0,0,0,0], pedB: [0,15,0,15,0,0,0,0],
                pedDelayA: [0,2,0,2,0,0,0,0], pedDelayB: [0,2,0,2,0,0,0,0],
                mainMovements: ['A0', 'B0']
            }));
        }

        resData.signalMaps.forEach(m => {
            const mIdx = m.map_idx !== undefined ? m.map_idx : m.mapIdx;
            if (mIdx >= 0 && mIdx < 6) {
                const sm = j.signalMaps[mIdx];
                if (m.raw_steps) {
                    sm.stepsA = m.raw_steps.stepsA || [];
                    sm.stepsB = m.raw_steps.stepsB || [];
                }
                if (Array.isArray(m.mov_a)) sm.movA = [...m.mov_a];
                if (Array.isArray(m.mov_b)) sm.movB = [...m.mov_b];
                if (Array.isArray(m.ped_mov_a)) sm.pedMovA = [...m.ped_mov_a];
                if (Array.isArray(m.ped_mov_b)) sm.pedMovB = [...m.ped_mov_b];
                if (Array.isArray(m.yellow_a)) sm.yellowA = [...m.yellow_a];
                if (Array.isArray(m.yellow_b)) sm.yellowB = [...m.yellow_b];
                if (Array.isArray(m.allred_a)) sm.allredA = [...m.allred_a];
                if (Array.isArray(m.allred_b)) sm.allredB = [...m.allred_b];
                if (Array.isArray(m.ped_a)) sm.pedA = [...m.ped_a];
                if (Array.isArray(m.ped_b)) sm.pedB = [...m.ped_b];
                if (Array.isArray(m.ped_delay_a)) sm.pedDelayA = [...m.ped_delay_a];
                if (Array.isArray(m.ped_delay_b)) sm.pedDelayB = [...m.ped_delay_b];
                if (Array.isArray(m.ped_flash_a)) sm.pedFlashA = [...m.ped_flash_a];
                if (Array.isArray(m.ped_flash_b)) sm.pedFlashB = [...m.ped_flash_b];
                if (Array.isArray(m.ped_green_a)) sm.pedGreenA = [...m.ped_green_a];
                if (Array.isArray(m.ped_green_b)) sm.pedGreenB = [...m.ped_green_b];

                if (typeof window.parseStepsToSignalMap === 'function' && sm.stepsA && sm.stepsA.length > 0) {
                    window.parseStepsToSignalMap(sm, sm.stepsA, sm.stepsB || []);
                }
            }
        });
    }

    // 4. 주현시(Main Phase) 정보 반영 -> 각 시그널맵 mainMovements 동기화
    if (resData.mainPhase !== undefined && resData.mainPhase !== null) {
        j.mainPhase = resData.mainPhase;
        const phaseNum = parseInt(String(resData.mainPhase).replace(/[^0-9]/g, ''), 10);
        if (!Number.isNaN(phaseNum) && phaseNum >= 1 && phaseNum <= 8) {
            const pIdx = phaseNum - 1;
            const mainMovs = [`A${pIdx}`, `B${pIdx}`];
            j.mainMovements = [...mainMovs];
            if (Array.isArray(j.signalMaps)) {
                j.signalMaps.forEach(sm => {
                    if (sm) sm.mainMovements = [...mainMovs];
                });
            }
        }
    }

    j._detailLoaded = true;
}
window.applyUticDataToJunction = applyUticDataToJunction;

/**
 * 1. 단일 교차로 신호데이터 가져오기 (시그마 클라우드 DB 연동)
 * 현재 편집 중인 교차로의 TOD 운영계획(1~10 일계획), 주간계획, 시그널맵, 주현시 정보를 가져와 편집 버퍼에 반영
 */
window.importActiveJunctionUTIC = async function() {
    if (!STATE.activeJid) {
        window.SigmaUX.toast("선택된 교차로가 없습니다. 먼저 지도나 검색창에서 교차로를 선택해주세요.", 'warning', 4200);
        return;
    }
    const j = STATE.junctions[STATE.activeJid];
    if (!j) return;

    const regionCode = (j.id && j.id.includes('-')) ? j.id.split('-')[0] : (window.CURRENT_REGION_CODE || 'L02');
    const regionName = (window.REGION_MAP && window.REGION_MAP[regionCode]) || regionCode;

    const confirmMsg = `[${j.name} (${j.id} / ${regionName})] 교차로의 신호데이터를 가져오시겠습니까?\n\n`
        + `• 데이터 출처: 시그마 클라우드 DB (Supabase 시그마API 연동)\n`
        + `• 가져올 데이터: TOD 운영계획(1~10 일계획), 주간계획, 시그널맵(Ring A/B), 주현시\n`
        + `• 일반 사용자 모드: 현재 편집창에 즉시 불러오며, 확인 후 상단의 [💾 DB 저장]을 눌러 서버에 영구 반영할 수 있습니다.`;

    if (!(await window.SigmaUX.confirm(confirmMsg, { title: "UTIC 데이터 가져오기", okText: "가져오기" }))) {
        return;
    }

    if (typeof showLoading === 'function') {
        showLoading(`[${j.name}] 시그마 클라우드 신호데이터 로딩 중...`);
    }

    try {
        const response = await fetch('/api/sim/sync-utic-plan', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ jid: j.id, itstNm: j.name, regionCode, saveToDb: false })
        });

        if (!response.ok) {
            const errData = await response.json();
            throw new Error(errData.error || "동기화 실패");
        }

        const resData = await response.json();
        if (!resData.success) {
            throw new Error(resData.error || "응답 데이터가 올바르지 않습니다.");
        }

        // 수신된 데이터를 현재 교차로 메모리 객체에 적용
        applyUticDataToJunction(j, resData);

        // 시뮬레이터 UI 실시간 갱신
        if (typeof renderRingTables === 'function') renderRingTables();
        if (typeof renderSignalMapTab === 'function') renderSignalMapTab();
        if (typeof renderWeeklyPlanTable === 'function') renderWeeklyPlanTable();
        if (typeof renderTodPlanInfoTable === 'function') renderTodPlanInfoTable();
        if (typeof renderSummaryTable === 'function') renderSummaryTable();
        if (typeof updateJunctionDayUI === 'function') updateJunctionDayUI();
        if (typeof updateActiveJunctionDisplay === 'function') updateActiveJunctionDisplay();
        if (typeof renderOverlayPlanInfo === 'function') renderOverlayPlanInfo(j.id);
        if (typeof updateOverlayPhaseDiagram === 'function') updateOverlayPhaseDiagram(j.id);

        // 수정 상태 플래그 및 클라우드 저장 버튼 활성화
        window._isDirty = true;
        const btnSave = document.getElementById('btn-junction-db-update');
        if (btnSave) {
            btnSave.disabled = false;
            btnSave.style.opacity = '1';
            btnSave.style.cursor = 'pointer';
        }

        const srcTxt = resData.source === 'supabase_sigma_api' ? '시그마 클라우드 DB' : '경찰청 UTIC';
        window.SigmaUX.toast(`[${j.name} (${regionName})] ${srcTxt}에서 신호데이터(시그널맵 ${resData.signalMapsCount || 6}개 플랜, TOD 1~10 일계획, 주간계획${resData.mainPhase ? `, 주현시: ${resData.mainPhase}` : ''})를 성공적으로 불러왔습니다!\n\n편집 화면에서 검토 후 [💾 DB 저장]을 누르면 영구 보존됩니다.`, 'success');
    } catch (err) {
        window.SigmaUX.toast("신호데이터 가져오기 실패: " + err.message, 'error', 4200);
    } finally {
        if (typeof hideLoading === 'function') {
            hideLoading();
        }
    }
};
// 기존 트리거 호환용 별칭
window.triggerUticPlanSync = window.importActiveJunctionUTIC;

/**
 * 2. 관리자 전용 UTIC 신호데이터 대량/일괄 동기화 (DB Center 기능 - 전국 지자체 지원)
 */
let _uticBatchTimer = null;

window.startUticBatchSync = async function() {
    const selMode = document.getElementById('sel-utic-batch-mode');
    const selRegion = document.getElementById('sel-utic-batch-region');
    const mode = selMode ? selMode.value : 'safe';
    const regionCode = selRegion ? selRegion.value : (window.CURRENT_REGION_CODE || 'L02');
    const regionName = (window.REGION_MAP && window.REGION_MAP[regionCode]) || regionCode;

    const confirmMsg = `[시그마 클라우드 데이터 일괄 동기화]\n\n`
        + `• 대상 지역: ${regionName} (${regionCode})\n`
        + `• 데이터 출처: 시그마API가 Supabase에 구축한 신호데이터 (TOD 1~10 일계획, 시그널맵, 주현시)\n`
        + `• 안내: 외부 경찰청 API를 경유하지 않고 수파베이스로부터 초고속으로 동기화됩니다.\n\n`
        + `동기화를 진행하시겠습니까?`;

    const okSync = await window.SigmaUX.confirm(confirmMsg, { title: "시그마 클라우드 일괄 동기화", okText: "동기화 시작" });
    if (!okSync) {
        return;
    }

    const pwd = await window.SigmaUX.verifyAdminPassword("일괄 동기화를 진행하기 위해 관리자 비밀번호를 입력하세요.");
    if (!pwd) return;

    const progBox = document.getElementById('utic-batch-progress-box');
    const statusText = document.getElementById('utic-batch-status-text');
    const countsText = document.getElementById('utic-batch-counts-text');
    const progressBar = document.getElementById('utic-batch-progress-bar');
    const logsBox = document.getElementById('utic-batch-logs');
    const btnStop = document.getElementById('btn-utic-batch-stop');

    if (progBox) progBox.style.display = 'block';
    if (btnStop) btnStop.style.display = 'inline-block';
    if (statusText) statusText.innerText = "서버에 동기화 요청 전송 중...";
    if (progressBar) progressBar.style.width = '0%';
    if (logsBox) logsBox.innerHTML = '<div>동기화 세션 시작 요청 중...</div>';

    try {
        const response = await fetch('/api/sim/batch-sync-utic', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ password: pwd, regionCode, mode })
        });

        if (!response.ok) {
            const errData = await response.json();
            // 이미 서버에서 동기화가 진행 중인 경우, 에러 팝업 대신 기존 진행 세션에 즉시 재연결
            if (response.status === 409) {
                if (statusText) statusText.innerText = "서버에서 진행 중인 동기화 세션에 실시간 연결합니다...";
                if (btnStop) btnStop.style.display = 'inline-block';
                if (_uticBatchTimer) clearInterval(_uticBatchTimer);
                _uticBatchTimer = setInterval(pollUticBatchStatus, 1500);
                pollUticBatchStatus();
                return;
            }
            throw new Error(errData.error || "일괄 동기화 요청 실패");
        }

        // 상태 폴링 시작
        if (_uticBatchTimer) clearInterval(_uticBatchTimer);
        _uticBatchTimer = setInterval(pollUticBatchStatus, 1500);
    } catch (err) {
        window.SigmaUX.toast("일괄 동기화 시작 실패: " + err.message, 'error', 4200);
        if (btnStop) btnStop.style.display = 'none';
        if (statusText) statusText.innerText = "오류: " + err.message;
    }
};

async function pollUticBatchStatus() {
    const progBox = document.getElementById('utic-batch-progress-box');
    const statusText = document.getElementById('utic-batch-status-text');
    const countsText = document.getElementById('utic-batch-counts-text');
    const progressBar = document.getElementById('utic-batch-progress-bar');
    const logsBox = document.getElementById('utic-batch-logs');
    const btnStop = document.getElementById('btn-utic-batch-stop');

    try {
        const res = await fetch('/api/sim/batch-sync-utic/status');
        if (!res.ok) return;
        const st = await res.json();

        if (st.isRunning) {
            if (progBox) progBox.style.display = 'block';
            if (btnStop) btnStop.style.display = 'inline-block';
        }

        const pct = st.total > 0 ? Math.round((st.processed / st.total) * 100) : 0;
        if (progressBar) progressBar.style.width = pct + '%';
        if (countsText) countsText.innerText = `${st.processed} / ${st.total} (${pct}%) [성공: ${st.successCount}, 미보유: ${st.skipCount}, 실패: ${st.failCount}]`;
        if (statusText) {
            statusText.innerText = st.isRunning ? `동기화 진행 중: ${st.currentJunction}` : `동기화 완료`;
        }

        if (logsBox && Array.isArray(st.logs)) {
            logsBox.innerHTML = st.logs.slice(-50).map(l => `<div>${l}</div>`).join('');
            logsBox.scrollTop = logsBox.scrollHeight;
        }

        if (!st.isRunning) {
            const wasRunning = !!_uticBatchTimer;
            if (_uticBatchTimer) {
                clearInterval(_uticBatchTimer);
                _uticBatchTimer = null;
            }
            if (btnStop) btnStop.style.display = 'none';

            if (wasRunning && st.processed > 0) {
                setTimeout(async () => {
                    const ok = await window.SigmaUX.confirm(`Supabase 시그마 클라우드 데이터 동기화가 완료되었습니다! (성공: ${st.successCount}건)\n\n브라우저 로컬 캐시를 초기화하고 최신 데이터를 화면에 불러오시겠습니까?`, { title: "동기화 완료", okText: "최신 데이터 불러오기" });
                    if (ok) {
                        try {
                            if ('caches' in window) {
                                await caches.delete('sigma-data-cache');
                            }
                        } catch(e) {}
                        window.location.href = window.location.pathname + '?refresh=' + Date.now();
                    }
                }, 500);
            }
        }
    } catch (e) {
        console.error("폴링 오류:", e);
    }
}
window.pollUticBatchStatus = pollUticBatchStatus;

window.stopUticBatchSync = async function() {
    if (!(await window.SigmaUX.confirm("진행 중인 일괄 동기화를 중단하시겠습니까?", { title: "동기화 중단", okText: "중단", danger: true }))) return;
    try {
        const statusText = document.getElementById('utic-batch-status-text');
        if (statusText) statusText.innerText = "중단 요청 전송 완료. 잔여 작업 정리 중...";
        await fetch('/api/sim/batch-sync-utic/stop', { method: 'POST' });
        setTimeout(pollUticBatchStatus, 500);
    } catch (e) {
        window.SigmaUX.toast("중단 요청 실패: " + e.message, 'error', 4200);
    }
};

// 페이지 로드 시 또는 DB 센터 탭 오픈 시 백엔드 진행 상태 자동 감지 및 UI 연결 함수
async function checkAndAttachBatchSync() {
    const progBox = document.getElementById('utic-batch-progress-box');
    const btnStop = document.getElementById('btn-utic-batch-stop');
    try {
        const res = await fetch('/api/sim/batch-sync-utic/status');
        if (!res.ok) return;
        const st = await res.json();
        if (st.isRunning) {
            if (progBox) progBox.style.display = 'block';
            if (btnStop) btnStop.style.display = 'inline-block';
            if (!_uticBatchTimer) {
                _uticBatchTimer = setInterval(pollUticBatchStatus, 1500);
            }
            pollUticBatchStatus();
        }
    } catch (e) {
        // 무시
    }
}
window.checkAndAttachBatchSync = checkAndAttachBatchSync;

// 초기화 시 1회 자동 체크
setTimeout(() => { checkAndAttachBatchSync(); }, 1000);


window.handleStepSlider = function(e, container, paramType) {
    const rect = container.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const ratio = Math.max(0, Math.min(1, x / rect.width));
    
    let step = 0;
    if (ratio < 0.33) step = 0;
    else if (ratio < 0.66) step = 1;
    else step = 2;
    
    window.updateStepSliderUI(container, step);
    
    const labels = ['작게', '보통', '크게'];
    if (paramType === 'node') {
        const vals = [0.5, 1.0, 1.5];
        document.getElementById('val-node-size-bottom').innerText = labels[step];
        if (typeof syncScaleNode === 'function') syncScaleNode(vals[step]);
    } else if (paramType === 'arrow') {
        const vals = [1.0, 1.5, 2.0]; 
        document.getElementById('val-arrow-size-bottom').innerText = labels[step];
        if (typeof syncScaleArrow === 'function') syncScaleArrow(vals[step]);
    } else if (paramType === 'weight') {
        const vals = [3, 8, 16]; 
        document.getElementById('txt-network-weight').innerText = labels[step];
        updateGroupLineWeight(vals[step]);
    } else if (paramType === 'name') {
        const vals = [9, 11, 14]; 
        document.getElementById('val-name-size-bottom').innerText = labels[step];
        if (typeof syncScaleName === 'function') syncScaleName(vals[step]);
    }
};

window.updateStepSliderUI = function(container, step) {
    const fill = container.querySelector('.step-slider-fill');
    const dots = container.querySelectorAll('.step-slider-dot');
    
    if (step === 0) fill.style.width = '0%';
    else if (step === 1) fill.style.width = '50%';
    else fill.style.width = 'calc(100% - 8px)';
    
    dots.forEach((dot, idx) => {
        if (idx <= step) {
            dot.style.background = '#38bdf8';
            if (idx === step) {
                dot.classList.add('active');
            } else {
                dot.classList.remove('active');
            }
        } else {
            dot.style.background = '#475569';
            dot.classList.remove('active');
        }
    });
};

/* ── 시각화 스타일 설정 원클릭 세그먼트 & 프리셋 색상 컨트롤러 ── */
window.setVizStyleStep = function(paramType, step, btn) {
    const group = btn && btn.parentElement;
    if (group) {
        group.querySelectorAll('.viz-seg-btn').forEach(b => b.classList.remove('is-active'));
        btn.classList.add('is-active');
    }
    const labels = ['작게', '보통', '크게'];
    const weightLabels = ['얇게', '보통', '굵게'];
    if (paramType === 'node') {
        const vals = [0.5, 1.0, 1.5];
        const el = document.getElementById('val-node-size-bottom');
        if (el) el.innerText = labels[step];
        if (typeof syncScaleNode === 'function') syncScaleNode(vals[step]);
    } else if (paramType === 'arrow') {
        const vals = [1.0, 1.5, 2.0];
        const el = document.getElementById('val-arrow-size-bottom');
        if (el) el.innerText = labels[step];
        if (typeof syncScaleArrow === 'function') syncScaleArrow(vals[step]);
    } else if (paramType === 'weight') {
        const vals = [3, 8, 16];
        const el = document.getElementById('txt-network-weight');
        if (el) el.innerText = weightLabels[step];
        if (typeof updateGroupLineWeight === 'function') updateGroupLineWeight(vals[step]);
    } else if (paramType === 'name') {
        const vals = [9, 11, 14];
        const el = document.getElementById('val-name-size-bottom');
        if (el) el.innerText = labels[step];
        if (typeof syncScaleName === 'function') syncScaleName(vals[step]);
    }
};

window.pickVizTextColor = function(hex) {
    const inp = document.getElementById('color-name-bottom');
    if (inp) inp.value = hex;
    if (typeof syncColorName === 'function') syncColorName(hex);
};

/* ── 앱 전역 다크 / 소프트 라이트 테마 일괄 전환 컨트롤러 ── */
(function initAppThemeToggle() {
    const THEME_KEY = 'sigma_app_theme';
    const SUN_SVG = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M4.93 19.07l1.41-1.41M17.66 6.34l1.41-1.41"/></svg>';
    const MOON_SVG = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z"/></svg>';

    window.applyAppTheme = function (mode, persist = true) {
        const next = mode === 'light' ? 'light' : 'dark';
        document.documentElement.setAttribute('data-theme', next);
        if (persist) {
            try { localStorage.setItem(THEME_KEY, next); } catch (_) {}
        }

        const btn = document.getElementById('btn-app-theme');
        if (btn) {
            btn.innerHTML = next === 'light' ? MOON_SVG : SUN_SVG;
            btn.setAttribute('data-tip', next === 'light' ? '다크 테마' : '라이트 테마');
            btn.title = next === 'light' ? '다크 테마로 전환' : '라이트 테마로 전환';
            btn.classList.toggle('active', next === 'light');
        }

        if (typeof window.syncMapThemeToAppMode === 'function') {
            window.syncMapThemeToAppMode(next);
        }

        if (typeof TSD_ENGINE !== 'undefined' && TSD_ENGINE && TSD_ENGINE.themes && TSD_ENGINE.config) {
            const targetTheme = next === 'light' ? TSD_ENGINE.themes.editorialLight : TSD_ENGINE.themes.nordicDark;
            if (targetTheme) {
                TSD_ENGINE.config.colors = Object.assign({}, targetTheme);
                if (typeof TSD_ENGINE.render === 'function') TSD_ENGINE.render();
            }
        }
    };

    window.toggleAppTheme = function () {
        const cur = document.documentElement.getAttribute('data-theme') === 'light' ? 'light' : 'dark';
        window.applyAppTheme(cur === 'light' ? 'dark' : 'light', true);
    };

    if (typeof document !== 'undefined') {
        const init = () => {
            let saved = 'dark';
            try { saved = localStorage.getItem(THEME_KEY) || 'dark'; } catch (_) {}
            window.applyAppTheme(saved, false);
        };
        if (document.readyState === 'loading') {
            document.addEventListener('DOMContentLoaded', init);
        } else {
            init();
        }
    }
})();


window.updateGroupLineWeight = function(val) {
    if (typeof STATE !== 'undefined') {
        STATE.groupLineWeight = val;
        
        // CSS 변수로 강제 제어 (100% 확실한 반영)
        document.documentElement.style.setProperty('--group-line-weight', val + 'px');
        
        // 1. 일반 geoJsonLayer (기본 연동구간 표시) - Leaflet style 객체로도 업데이트
        if (STATE.geoJsonLayer && typeof STATE.geoJsonLayer.setStyle === 'function') {
            STATE.geoJsonLayer.setStyle({ weight: val });
        }
        
        // 2. RoadManager 에디터 캔버스 (우측 상단 '연동' 버튼 활성화 시 오버레이되는 라인)
        if (window.RoadManager) {
            window.RoadManager.baseWeight = val;
            if (window.RoadManager.isActive && typeof window.RoadManager.render === 'function') {
                window.RoadManager.render();
            }
        }
    }
};

/* ── 경량 정보표시(라벨) 토글 칩 팝오버 (저사양 PC 최적화: blur/animation 없음) ── */
(function initLightweightInfoDropdown() {
    const STORAGE_KEY = 'sigma_info_fields_v1';
    const FIELD_IDS = [
        'chk-show-id', 'chk-show-name', 'chk-show-seq',
        'chk-show-police', 'chk-show-office', 'chk-show-group',
        'chk-show-cycle', 'chk-show-offset', 'chk-show-controller'
    ];
    const PRESETS = {
        default: ['chk-show-name'],
        coord: ['chk-show-name', 'chk-show-group', 'chk-show-cycle', 'chk-show-offset'],
        admin: ['chk-show-id', 'chk-show-name', 'chk-show-police', 'chk-show-office'],
        none: []
    };
    const PREVIEW_MAP = {
        'chk-show-id': 'L29-1',
        'chk-show-name': '교동네거리',
        'chk-show-seq': '#1',
        'chk-show-police': '중부서',
        'chk-show-office': '중구',
        'chk-show-group': 'G12',
        'chk-show-cycle': 'C180',
        'chk-show-offset': 'O15',
        'chk-show-controller': '표준'
    };

    function ensureInfoChipStyles() {
        if (typeof document === 'undefined' || document.getElementById('sigma-info-chip-styles')) return;
        const st = document.createElement('style');
        st.id = 'sigma-info-chip-styles';
        st.textContent = `
            .info-preset-btn { height:24px; padding:0 4px; font-size:11px; font-weight:700; color:#cbd5e1; background:#1e293b; border:1px solid #334155; border-radius:4px; cursor:pointer; }
            .info-preset-btn:hover { background:#334155; color:#fff; }
            .info-group-row { display:flex; align-items:center; gap:6px; }
            .info-group-lbl { width:28px; flex-shrink:0; font-size:10.5px; font-weight:700; color:#94a3b8; }
            .info-chip-grid { flex:1; display:grid; grid-template-columns:repeat(3,1fr); gap:4px; }
            .info-chip { position:relative; display:flex; align-items:center; justify-content:center; height:24px; padding:0 4px; font-size:11px; color:#94a3b8; background:#1e293b; border:1px solid #334155; border-radius:4px; cursor:pointer; user-select:none; white-space:nowrap; }
            .info-chip input { position:absolute; opacity:0; width:0; height:0; pointer-events:none; }
            .info-chip.is-on { color:#fff; font-weight:700; background:#0284c7; border-color:#38bdf8; }
        `;
        document.head.appendChild(st);
    }

    function saveFields() {
        try {
            const active = FIELD_IDS.filter(id => document.getElementById(id)?.checked);
            localStorage.setItem(STORAGE_KEY, JSON.stringify(active));
        } catch (e) {}
    }

    window.syncInfoDropdownUI = function () {
        if (typeof document === 'undefined') return;
        ensureInfoChipStyles();
        let activeCount = 0;
        const previewParts = [];
        for (let i = 0; i < FIELD_IDS.length; i++) {
            const id = FIELD_IDS[i];
            const chk = document.getElementById(id);
            if (!chk) continue;
            const label = chk.closest('.info-chip');
            if (label) label.classList.toggle('is-on', !!chk.checked);
            if (chk.checked) {
                activeCount++;
                previewParts.push(PREVIEW_MAP[id]);
            }
        }
        const badge = document.getElementById('info-count-badge');
        if (badge) {
            badge.textContent = String(activeCount);
            badge.style.background = activeCount > 0 ? '#0284c7' : '#475569';
        }
        const preview = document.getElementById('info-label-preview');
        if (preview) {
            preview.textContent = previewParts.length > 0 ? ('예) ' + previewParts.join(' · ')) : '표시 항목 없음';
        }
    };

    window.toggleInfoDropdown = function (ev) {
        if (ev && typeof ev.stopPropagation === 'function') ev.stopPropagation();
        ensureInfoChipStyles();
        const el = document.getElementById('info-dropdown');
        if (!el) return;
        const sigPop = document.getElementById('signal-size-popover');
        if (sigPop) sigPop.style.display = 'none';
        const nextShow = el.style.display === 'none' || !el.style.display;
        el.style.display = nextShow ? 'flex' : 'none';
        if (nextShow) window.syncInfoDropdownUI();
    };

    window.onInfoFieldToggle = function () {
        window.syncInfoDropdownUI();
        saveFields();
        if (typeof refreshVisibleTooltips === 'function') refreshVisibleTooltips();
    };

    window.applyInfoPreset = function (presetKey) {
        const target = PRESETS[presetKey] || [];
        const targetSet = new Set(target);
        for (let i = 0; i < FIELD_IDS.length; i++) {
            const chk = document.getElementById(FIELD_IDS[i]);
            if (chk) chk.checked = targetSet.has(FIELD_IDS[i]);
        }
        window.syncInfoDropdownUI();
        saveFields();
        if (typeof refreshVisibleTooltips === 'function') refreshVisibleTooltips();
    };

    if (typeof document !== 'undefined') {
        document.addEventListener('click', (ev) => {
            const wrap = document.getElementById('info-dropdown-wrapper');
            const dd = document.getElementById('info-dropdown');
            if (dd && dd.style.display !== 'none' && wrap && !wrap.contains(ev.target)) {
                dd.style.display = 'none';
            }
        });
        document.addEventListener('DOMContentLoaded', () => {
            ensureInfoChipStyles();
            try {
                const saved = JSON.parse(localStorage.getItem(STORAGE_KEY) || 'null');
                if (Array.isArray(saved)) {
                    const set = new Set(saved);
                    FIELD_IDS.forEach(id => {
                        const chk = document.getElementById(id);
                        if (chk) chk.checked = set.has(id);
                    });
                }
            } catch (e) {}
            window.syncInfoDropdownUI();
        });
    }
})();

/* ── 신호등 버튼 소/중/대 크기 & 적신호 표시 팝오버 컨트롤러 ── */
(function initSignalSizePopover() {
    const RED_STORAGE_KEY = 'sigma_show_red_signal';

    function isRedVisible() {
        return !document.body.classList.contains('hide-red-signals');
    }

    window.syncSignalPopoverUI = function () {
        const isOn = !!(typeof STATE !== 'undefined' && STATE.showSignalArrows);
        const tBtn = document.getElementById('btn-signal-popover-toggle');
        if (tBtn) {
            tBtn.classList.toggle('is-on', isOn);
            tBtn.textContent = isOn ? '신호등 끄기' : '신호등 켜기';
        }
        const redBtn = document.getElementById('btn-signal-red-toggle');
        if (redBtn) {
            const redOn = isRedVisible();
            redBtn.classList.toggle('is-active', redOn);
            redBtn.textContent = redOn ? '적신호 표시' : '적신호 숨김';
        }
        const curScale = (typeof STATE !== 'undefined' && STATE.arrowScale) ? Number(STATE.arrowScale) : 1.5;
        document.querySelectorAll('.sig-pop-btn').forEach(b => {
            const v = Number(b.getAttribute('data-sig-size'));
            b.classList.toggle('is-active', Math.abs(v - curScale) < 0.25);
        });
    };

    window.toggleRedSignals = function () {
        const nextShow = !isRedVisible();
        document.body.classList.toggle('hide-red-signals', !nextShow);
        try { localStorage.setItem(RED_STORAGE_KEY, nextShow ? '1' : '0'); } catch (_) {}
        window.syncSignalPopoverUI();
    };

    window.toggleSignalPopover = function (ev) {
        if (ev && typeof ev.stopPropagation === 'function') ev.stopPropagation();
        const pop = document.getElementById('signal-size-popover');
        if (!pop) { if (typeof toggleSignalMode === 'function') toggleSignalMode(); return; }
        const infoPop = document.getElementById('info-dropdown');
        if (infoPop) infoPop.style.display = 'none';
        const nextShow = pop.style.display === 'none' || !pop.style.display;
        if (nextShow && typeof STATE !== 'undefined' && !STATE.showSignalArrows && typeof toggleSignalMode === 'function') {
            toggleSignalMode();
        }
        pop.style.display = nextShow ? 'flex' : 'none';
        if (nextShow) window.syncSignalPopoverUI();
    };

    window.handleSignalPopoverToggle = function () {
        if (typeof toggleSignalMode === 'function') toggleSignalMode();
        window.syncSignalPopoverUI();
    };

    window.selectSignalArrowSize = function (scale) {
        const val = Number(scale) || 1.5;
        if (typeof setSimArrowScale === 'function') {
            setSimArrowScale(val);
        } else if (typeof syncScaleArrow === 'function') {
            syncScaleArrow(val);
        } else {
            document.documentElement.style.setProperty('--arrow-scale', val);
            if (typeof STATE !== 'undefined') STATE.arrowScale = val;
        }
        window.syncSignalPopoverUI();
    };

    if (typeof document !== 'undefined') {
        document.addEventListener('DOMContentLoaded', () => {
            try {
                if (localStorage.getItem(RED_STORAGE_KEY) === '0') {
                    document.body.classList.add('hide-red-signals');
                }
            } catch (_) {}
            window.syncSignalPopoverUI();
        });
        document.addEventListener('click', (ev) => {
            const wrap = document.getElementById('signal-dropdown-wrapper');
            const pop = document.getElementById('signal-size-popover');
            if (pop && pop.style.display !== 'none' && wrap && !wrap.contains(ev.target)) {
                pop.style.display = 'none';
            }
        });
    }
})();
