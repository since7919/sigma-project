/**
 * junction.js
 * ─────────────────────────────────────────────
 * 교차로 CRUD, 선택/해제, 마커 그리기, 화살표 관리
 * 의존: config.js, utils.js, ui.js, map.js
 */

let _arrowRefreshTask = null; // [성능 최적화] 화살표 렌더링 테스크 관리용

/* ══════════════════════════════════════════
 *  교차로 마커 그리기
 * ══════════════════════════════════════════ */


/* ══════════════════════════════════════════
 *  화살표 생성
 * ══════════════════════════════════════════ */


/* ══════════════════════════════════════════
 *  화살표 복제 / 삭제 / 제거
 * ══════════════════════════════════════════ */






/* ══════════════════════════════════════════
 *  화살표 위치 갱신 / 가시성 관리
 * ══════════════════════════════════════════ */








/**
 * 연동 네트워크 / 지도 편집 모드 감지 헬퍼
 * - NETWORK_EDIT 모드 (노드간 링크 연결/삭제 수동 편집)
 * - RoadManager.isEditMode 활성화 상태
 * - MAP_EDIT / ADD_NODE 등 지도 편집 중일 때만 상세보기 팝업 억제
 * (주의: NODE/LINK(#tab-info)나 GROUP/TSD(#tab-group) 탭이 단순히 열려있는 것만으로는
 *  편집모드 종료 후 교차로 클릭 시 상세보기 팝업이 정상 표시되어야 하므로 차단하지 않음)
 */
window.isNetworkEditScreen = function() {
    try {
        if (typeof STATE !== 'undefined') {
            if (STATE.appMode === (window.CONFIG?.APP_MODE?.NETWORK_EDIT || 'NETWORK_EDIT')) {
                return true;
            }
            if (STATE.isMapEditMode || STATE.isAddMode) {
                return true;
            }
        }
        if (typeof window !== 'undefined' && window.RoadManager && window.RoadManager.isEditMode) {
            return true;
        }
    } catch (e) {
        console.warn('isNetworkEditScreen check error:', e);
    }
    return false;
};

/* ══════════════════════════════════════════
 *  교차로 선택
 * ══════════════════════════════════════════ */
function selectJunction(jid, isMulti = false, suppressPopupArg = false) {
    if (!jid || !STATE.junctions[jid]) {
        deselectJunction();
        return;
    }

    // [On-Demand 로딩] 상세 데이터가 없으면 백엔드에서 비동기로 가져옵니다.
    if (!STATE.junctions[jid]._detailLoaded) {
        document.body.style.cursor = 'wait';
        fetchJunctionDetail(jid).then(() => {
            document.body.style.cursor = 'default';
            // 재귀 호출하여 이후 로직(사이드바 렌더링 등)을 수행합니다.
            selectJunction(jid, isMulti, suppressPopupArg);
        });
        return; // 데이터가 로드된 후 다시 실행되므로 여기서 일시 중지
    }


    if (window._selectJunctionSyncTimer) {
        clearTimeout(window._selectJunctionSyncTimer);
        window._selectJunctionSyncTimer = null;
    }

    // [추가] 새로운 교차로 선택 시 기존의 민원 강조(지도 상의 원형 표시)를 제거하여 가독성 확보
    if (typeof clearCivilHighlight === 'function') clearCivilHighlight();
    const oldJids = [...STATE.selectedJids];
    
    if (!isMulti) {
        STATE.selectedJids = [jid];
    } else {
        if (!STATE.selectedJids.includes(jid)) STATE.selectedJids.push(jid);
    }
    
    STATE.activeJid = jid;

    // 이전 선택된 마커들 스타일 갱신 및 화살표 가시성 처리
    oldJids.forEach(oid => {
        if (!STATE.selectedJids.includes(oid)) {
            drawJunction(oid);
            if (!STATE.showSignalArrows) {
                removeArrows(oid);
            }
        } else {
            drawJunction(oid, true); // 보더 컬러 등 스타일만 갱신
        }
    });

    // 편집 모드 상태에서 교차로 선택 시 편집 전용 레이어도 해당 교차로로 즉시 전환
    if (STATE.isMapEditMode && window.ArrowEditManager) {
        window.ArrowEditManager.enter(jid);
    }

    // 현재 선택된 목록들 갱신
    STATE.selectedJids.forEach(sjid => {
        drawJunction(sjid);
        createArrows(sjid);
    });

    // Sidebar List Highlight
    document.querySelectorAll('.j-list-item').forEach(el => {
        el.classList.toggle('active', STATE.selectedJids.includes(el.dataset.id));
    });

    if (UI.editor) UI.editor.style.display = 'block';

    const j = STATE.junctions[jid];

    // [신규] 편집기 제목 업데이트
    const titleEl = document.getElementById('phase-editor-title');
    if (titleEl) {
        const displayName = (j.name && j.name.trim() !== "") ? j.name : `교차로 #${j.id}`;
        console.log(`[selectJunction] ID: ${jid}, Name: ${j.name}, Display: ${displayName}`);
        titleEl.innerHTML = `<span style="opacity:0.6; font-size:12px; margin-right:5px;">EDITING:</span> ${displayName}`;
    }

    // 10일 데이터 구조 초기화 및 마이그레이션 (일계획 1~10 대응)
    if (!j.dayPlans || j.dayPlans.length < 10) {
        const oldPlans = (j.dayPlans && j.dayPlans.length > 0) ? j.dayPlans : (j.plans || Array.from({ length: 16 }, () => ({
            offset: 0, splitA: [0, 0, 0, 0, 0, 0, 0, 0], splitB: [0, 0, 0, 0, 0, 0, 0, 0],
            yellowA: [3, 3, 3, 3, 0, 0, 0, 0], yellowB: [3, 3, 3, 3, 0, 0, 0, 0],
            allredA: [2, 2, 2, 2, 0, 0, 0, 0], allredB: [2, 2, 2, 2, 0, 0, 0, 0],
            pedA: [0, 0, 0, 0, 0, 0, 0, 0], pedB: [0, 0, 0, 0, 0, 0, 0, 0],
            pedDelayA: [0, 0, 0, 0, 0, 0, 0, 0], pedDelayB: [0, 0, 0, 0, 0, 0, 0, 0]
        })));
        
        j.dayPlans = Array.from({ length: 10 }, (_, i) => {
            const src = Array.isArray(oldPlans[0]) ? oldPlans[i % oldPlans.length] : oldPlans;
            return JSON.parse(JSON.stringify(src));
        });
        delete j.plans;
    }
    if (!j.schedules || j.schedules.length < 10) {
        const oldSched = (j.schedules && j.schedules.length > 0) ? j.schedules : (j.schedule || Array.from({ length: 16 }, (_, i) => ({ h: i === 0 ? 0 : -1, m: 0, cycle: 100 })));
        j.schedules = Array.from({ length: 10 }, (_, i) => {
            const src = Array.isArray(oldSched[0]) ? oldSched[i % oldSched.length] : oldSched;
            return JSON.parse(JSON.stringify(src));
        });
        delete j.schedule;
    }
    if (!j.dayPlanMapIds || j.dayPlanMapIds.length < 10) {
        j.dayPlanMapIds = new Array(10).fill(0);
    }

    // 정보 채우기
    const setVal = (id, val) => { const el = document.getElementById(id); if (el) el.value = val ?? ''; };
    const setChk = (id, checked) => { const el = document.getElementById(id); if (el) el.checked = !!checked; };

    setVal('inp-id', j.id);
    setVal('inp-name', j.name);
    setVal('inp-seq', j.seq);
    setVal('inp-police', j.police);
    setVal('inp-office', j.office);
    setVal('inp-controller', j.controller || "");
    setVal('inp-api-int-no', (j.apiIntNo !== undefined && j.apiIntNo !== null) ? j.apiIntNo : "");



    const dayIdx = STATE.currentJunctionDayTypeIdx;
    const pIdx = parseInt(UI.planIdx ? UI.planIdx.value : 0) || 0;
    const p = (j.dayPlans && j.dayPlans[dayIdx]) ? j.dayPlans[dayIdx][pIdx] || {} : {};

    let s = (j.schedules && j.schedules[dayIdx]) ? j.schedules[dayIdx][pIdx] : null;
    if (j.group && STATE.groups[j.group] && STATE.groups[j.group].schedules) {
        s = STATE.groups[j.group].schedules[dayIdx][pIdx];
    }

    const t = parseInt(UI.timeSlider?.value) || 25200;
    const currentOpCycle = getCurrentOperatingCycle(j, t, dayIdx);
    const selectedPlanCycle = (p.splitA || []).reduce((a, b) => a + b, 0);

    setVal('tod-inp-cycle', selectedPlanCycle);
    setVal('inp-cycle', currentOpCycle);
    setVal('inp-offset', getCurrentOperatingOffset(j, t, dayIdx));
    setVal('tod-inp-offset', p.offset ?? 0);
    setVal('inp-lat', j.lat ? j.lat.toFixed(9) : '');
    setVal('inp-lng', j.lng ? j.lng.toFixed(9) : '');
    setVal('inp-group-id', j.group || 0);
    setVal('inp-group-assign', j.group || 0);

    // 플래시 설정 로드
    setChk('flash-enable', j.flashEnable);

    // 3개 시간 로드
    const fTimes = j.flashTimes || [];
    for (let k = 1; k <= 3; k++) {
        const tObj = fTimes[k - 1] || { s: "", e: "" };
        const startEl = document.getElementById(`flash-start-${k}`);
        const endEl = document.getElementById(`flash-end-${k}`);
        if (startEl) startEl.value = tObj.s || "";
        if (endEl) endEl.value = tObj.e || "";
    }

    // 이동류 텍스트 필드 로드
    const ylEl = document.getElementById('inp-flash-yellows');
    const rdEl = document.getElementById('inp-flash-reds');
    if (ylEl) ylEl.value = (j.flashYellows || []).join(', ');
    if (rdEl) rdEl.value = (j.flashReds || []).join(', ');

    // 운영자 개입 제어 로드
    const opTop = j.opIntervention || { enable: false, rows: [] };
    if (document.getElementById('op-enable')) document.getElementById('op-enable').checked = !!opTop.enable;

    const opRows = opTop.rows || [];
    for (let k = 1; k <= 3; k++) {
        const r = opRows[k - 1] || { s: "", e: "", cycle: 100, offset: 0, splitA: [], splitB: [] };
        const sEl = document.getElementById(`op-start-${k}`);
        const eEl = document.getElementById(`op-end-${k}`);
        const cEl = document.getElementById(`op-cycle-${k}`);
        const oEl = document.getElementById(`op-offset-${k}`);
        const spEl = document.getElementById(`op-splits-${k}`);

        if (sEl) sEl.value = r.s || "";
        if (eEl) eEl.value = r.e || "";
        if (cEl) cEl.value = r.cycle || 100;
        if (oEl) oEl.value = r.offset || 0;
        const spAEl = document.getElementById(`op-splits-a-${k}`);
        const spBEl = document.getElementById(`op-splits-b-${k}`);
        if (spAEl) spAEl.value = (r.splitA || []).join(',');
        if (spBEl) spBEl.value = (r.splitB || []).join(',');
    }

    SigmaUI.renderArrowCountGrid('arrow-count-grid', j);

    // [공지] Group TOD탭 활성화 시 연동 그룹ID 자동 입력 및 조회 (이미 같은 그룹이 선택된 경우 리렌더링 방지)
    const groupTabEl = document.getElementById('tab-group');
    const isGroupTabActive = !!(groupTabEl && groupTabEl.classList.contains('active'));
    const hasValidGroup = !!(j.group && j.group !== "0" && j.group !== 0);
    const isSameEditingGroup = hasValidGroup && typeof currentEditingGroup !== 'undefined' && currentEditingGroup !== null && String(currentEditingGroup) === String(j.group);

    if (isGroupTabActive && hasValidGroup) {
        if (!isSameEditingGroup) {
            if (typeof loadGroupInfo === 'function') loadGroupInfo(true, j.group);
        } else if (typeof window.syncGroupMemberHighlight === 'function') {
            window.syncGroupMemberHighlight(jid);
        }
    }

    // 운영 통계 로드
    // 8지 교차로 최적화 & 운영 요약 로드
    if (typeof loadOptStateFromJunction === 'function') {
        loadOptStateFromJunction(j);
    } else {
        renderOpStatsTable();
        renderJunctionStatsTable();
    }

    renderCivilStats(jid);

    if (typeof renderReservationPlan === 'function') renderReservationPlan();
    updateNameStyles();
    if (typeof renderJunctionNotes === 'function') {
        renderJunctionNotes(jid);
    }
    
    if (j.marker) {
        const suppressPopup = !!suppressPopupArg || ((typeof window.isNetworkEditScreen === 'function') ? window.isNetworkEditScreen() : false);
        if (suppressPopup) {
            // [사용자 요구] 연동 네트워크 편집화면에서는 교차로를 선택해도 상세보기 팝업이 나타나지 않도록 억제
            if (typeof map !== 'undefined' && map && typeof map.closePopup === 'function') {
                map.closePopup();
            }
            if (typeof j.marker.closePopup === 'function') {
                j.marker.closePopup();
            }
        } else {
            // [코딩 찌꺼기/깜빡임 완전 해결] 마커 재생성 후 즉시 단 1회만 깔끔하게 팝업 오픈 (setTimeout 50ms 딜레이 및 이중 팝업 제거)
            console.log(`[Popup] Opening single clean popup for ${jid}`);
            const popupHtml = `
              <div class="popup-content">
                <h3>${j.name}</h3>
                <div style="display:flex; flex-direction:column; gap:5px; margin-top:10px;">
                  <button class="btn-detail" onclick="STATE.activeJid='${jid}'; openDetailOverlay('${jid}'); map.closePopup();">상세보기</button>
                  <button class="btn-detail" style="background:#e67e22; margin-top:3px;" onclick="STATE.activeJid='${jid}'; openStatsOverlay('${jid}'); map.closePopup();">통계/분석</button>
                  <button class="btn-detail" style="background:#27ae60; margin-top:3px;" onclick="STATE.activeJid='${jid}'; if(typeof openDbReportOverlay === 'function') openDbReportOverlay('${jid}'); else window.SigmaUX.toast('준비중입니다.', 'warning'); map.closePopup();">DB보기</button>
                </div>
              </div>
            `;
            j.marker.bindPopup(popupHtml, { className: 'custom-popup', closeButton: true });
            j.marker.openPopup();
        }
    }
    
    // [Fix] UI 갱신을 100ms 지연 실행하여 데이터 로드 및 DOM 안정성 확보 (중복 타이머 취소로 떨림 방지)
    window._selectJunctionSyncTimer = setTimeout(() => {
        window._selectJunctionSyncTimer = null;
        if (String(STATE.activeJid) !== String(jid)) return;
        console.log(`[selectJunction] Executing Delayed Robust Sync for JID: ${jid}`);
        
        // 1. 현재 시간 기준 컨텍스트 감지
        if (typeof getSimContext === 'function') {
            const context = getSimContext(j, t);
            STATE.currentJunctionDayTypeIdx = context.dayIdx;
        }

        const tasks = [
            { name: 'Group Info', fn: () => {
                const gTabEl = document.getElementById('tab-group');
                if (gTabEl && gTabEl.classList.contains('active')) {
                    if (j.group && j.group !== "0" && j.group !== 0) {
                        const sameGroup = typeof currentEditingGroup !== 'undefined' && currentEditingGroup !== null && String(currentEditingGroup) === String(j.group);
                        if (!sameGroup) {
                            if (typeof loadGroupInfo === 'function') loadGroupInfo(true, j.group);
                        } else if (typeof window.syncGroupMemberHighlight === 'function') {
                            window.syncGroupMemberHighlight(jid);
                        }
                    }
                }
            }},
            { name: 'Optimizer Info', fn: () => {
                if (typeof loadOptStateFromJunction === 'function') {
                    loadOptStateFromJunction(j);
                } else {
                    if (typeof renderOpStatsTable === 'function') renderOpStatsTable();
                    if (typeof renderJunctionStatsTable === 'function') renderJunctionStatsTable();
                }
            }},
            { name: 'Civil Stats', fn: () => {
                if (typeof renderCivilStats === 'function') renderCivilStats(jid);
            }},
            { name: 'Name Styles', fn: () => {
                if (typeof updateNameStyles === 'function') updateNameStyles();
            }},
            { name: 'Phase/Split Sync', fn: () => {
                if (typeof changeJunctionDayType === 'function') {
                    changeJunctionDayType(STATE.currentJunctionDayTypeIdx);
                } else {
                    if (typeof renderRingTables === 'function') renderRingTables();
                    if (typeof renderSummaryTable === 'function') renderSummaryTable();
                    if (typeof updateJunctionDayUI === 'function') updateJunctionDayUI();
                }
            }},
            { name: 'Signal Map Sync', fn: () => {
                if (typeof renderSignalMapTab === 'function') renderSignalMapTab();
            }}
        ];

        tasks.forEach(task => {
            try { task.fn(); } 
            catch (e) { console.error(`[selectJunction] Task Failed: ${task.name}`, e); }
        });
        
        if (typeof syncConfigEditUI === 'function') {
            try { syncConfigEditUI(); } catch(e) {}
        }

        // [수정] 이동류 및 신호화살표 컨테이너는 화살표 편집 모드일 때만 표시
        const movContainer = document.getElementById('info-mov-combined-container');
        if (movContainer) {
            movContainer.style.display = (STATE.appMode === CONFIG.APP_MODE.MAP_EDIT) ? 'block' : 'none';
        }

        if (STATE.appMode === CONFIG.APP_MODE.MAP_EDIT && window.ArrowEditManager) {
            window.ArrowEditManager.enter(jid);
        }

        // [신규] GIS 지도 -> 시공도(TSD) 교차로 포커스 동기화
        if (typeof window.highlightTsdJunction === 'function') {
            window.highlightTsdJunction(jid);
        }

        // [추가] 현재 활성화된 탭이 있으면 해당 탭의 렌더링 함수를 한번 더 호출 (tab-group은 위에서 비파괴 동기화 완료)
        const activeTabBtn = document.querySelector('.tabs .tab.active, .menu-item.active');
        if (activeTabBtn) {
            const onclickStr = activeTabBtn.getAttribute('onclick') || "";
            const match = onclickStr.match(/openTab\([^,]+,\s*'([^']+)'\)/);
            if (match && match[1] && match[1] !== 'tab-group') {
                const tabName = match[1];
                console.log(`[selectJunction] Forcing final refresh for active tab: ${tabName}`);
                if (typeof openTab === 'function') openTab(null, tabName);
            }
        }
    }, 100);
}

/* ══════════════════════════════════════════
 *  교차로 선택 해제
 * ══════════════════════════════════════════ */
function deselectJunction() {
    if (window.ArrowEditManager && window.ArrowEditManager.isActive()) {
        window.ArrowEditManager.exit(true);
    }
    const movContainer = document.getElementById('info-mov-combined-container');
    if (movContainer) movContainer.style.display = 'none';
    const oldJids = [...STATE.selectedJids];
    STATE.activeJid = null;
    STATE.selectedJids = [];
    
    oldJids.forEach(jid => {
        if (STATE.junctions[jid]) {
            drawJunction(jid);
            if (!STATE.showSignalArrows) {
                removeArrows(jid);
            }
        }
    });

    ['inp-id', 'inp-name', 'inp-seq', 'inp-police', 'inp-office', 'inp-cycle', 'inp-lat', 'inp-lng', 'inp-group-id', 'inp-api-int-no'].forEach(id => {
        const el = document.getElementById(id);
        if (el) el.value = "";
    });

    const titleEl = document.getElementById('phase-editor-title');
    if (titleEl) {
        titleEl.innerHTML = `<span style="opacity:0.6; font-size:12px; margin-right:5px;">EDITING:</span> 교차로 미선택`;
    }

    const grid = document.getElementById('arrow-count-grid');
    if (grid) grid.innerHTML = '<div style="grid-column: span 8; color:#555; font-size:11.5px; padding:10px;">교차로를 선택하면 나타납니다.</div>';

    document.querySelectorAll('.inp-op-det-num').forEach(el => el.value = 0);
    document.querySelectorAll('.inp-op-det-chk').forEach(el => el.checked = false);
    document.querySelectorAll('.inp-op-global').forEach(el => el.checked = false);

    if (typeof loadOptStateFromJunction === 'function') {
        loadOptStateFromJunction(null);
    } else {
        if (typeof renderOpStatsTable === 'function') renderOpStatsTable();
        if (typeof renderJunctionStatsTable === 'function') renderJunctionStatsTable();
    }
    if (typeof renderCivilStats === 'function') renderCivilStats(null);
    if (typeof renderCivilSummary === 'function') renderCivilSummary();
    
    // [추가] 선택 해제 시 민원 강조 레이어도 함께 제거
    if (typeof clearCivilHighlight === 'function') clearCivilHighlight();

    renderRingTables();
}

/** [New] 다중 선택 토글 (Shift + Click) */
function toggleSelectJunction(jid) {
    if (!jid || !STATE.junctions[jid]) return;
    
    const idx = STATE.selectedJids.indexOf(jid);
    if (idx !== -1) {
        // 이미 선택된 경우 제거
        STATE.selectedJids.splice(idx, 1);
        drawJunction(jid);
        if (!STATE.showSignalArrows) {
            removeArrows(jid);
        }
        
        if (STATE.activeJid === jid) {
            STATE.activeJid = STATE.selectedJids.length > 0 ? STATE.selectedJids[STATE.selectedJids.length - 1] : null;
            if (STATE.activeJid) selectJunction(STATE.activeJid, true);
            else deselectJunction();
        }
    } else {
        // 새로 추가
        selectJunction(jid, true);
    }
}

/* ══════════════════════════════════════════
 *  교차로 추가 / 삭제
 * ══════════════════════════════════════════ */
function toggleAddMode() {
    if (STATE.appMode === CONFIG.APP_MODE.MAP_EDIT) {
        window.SigmaUX.toast("신호등 편집을 먼저 종료하세요.", 'warning', 4200);
        return;
    }
    
    if (STATE.appMode === CONFIG.APP_MODE.ADD_NODE) {
        AppStateMachine.setMode(CONFIG.APP_MODE.SELECT);
    } else {
        AppStateMachine.setMode(CONFIG.APP_MODE.ADD_NODE);
    }
}

async function deleteJunction(targetJid) {
    const jid = targetJid || STATE.activeJid;
    if (!jid || !STATE.junctions[jid]) {
        window.SigmaUX.toast("삭제할 교차로를 먼저 지도나 좌측 목록에서 선택해 주십시오.", 'warning', 4200);
        return;
    }

    const j = STATE.junctions[jid];
    const jName = (j && j.name) ? j.name : jid;

    // 교차로 영구 삭제 (RDB Supabase, IndexedDB, Cache API 및 화면 동시 반영)
    const okDel = await window.SigmaUX.confirm(`교차로 [${jName}] (${jid})을(를) 정말 삭제하시겠습니까?\n\n※ 확인 시 데이터베이스(Supabase) 및 화면에서 영구 삭제됩니다.`, { title: "교차로 영구 삭제", okText: "영구 삭제", danger: true });
    if (!okDel) {
        return;
    }

    const pwd = await window.SigmaUX.verifyAdminPassword("DB 영구 삭제 반영을 위해 관리자 비밀번호를 입력하세요.");
    if (!pwd) return;

    if (typeof showLoading === 'function') showLoading(`교차로 [${jName}] DB 영구 삭제 중...`);

    try {
        const response = await fetch('/api/sim/delete-junction', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ jid, password: pwd })
        });

        const resData = await response.json().catch(() => ({}));
        if (!response.ok || resData.error) {
            throw new Error(resData.error || '서버 삭제 요청 실패');
        }

        // 로컬 지도 레이어 및 메모리에서 제거
        if (j && j.marker && map) map.removeLayer(j.marker);
        if (typeof removeArrows === 'function') removeArrows(jid);
        delete STATE.junctions[jid];
        STATE.sortedJunctions = null;
        STATE.selectedJids = (STATE.selectedJids || []).filter(id => id !== jid);
        if (window.RoadManager) {
            if (window.RoadManager.selectedNode && window.RoadManager.selectedNode.id === jid) window.RoadManager.selectedNode = null;
            if (typeof window.RoadManager.render === 'function') window.RoadManager.render();
        }
        if (STATE.activeJid === jid) deselectJunction();
        if (map) map.closePopup();

        // [3단계 연동] IndexedDB에서도 해당 교차로 트랜잭션 즉시 삭제
        if (window.SigmaIDB) {
            window.SigmaIDB.deleteJunction(jid).catch(() => {});
        }

        // [1단계 혁신: 증분 캐시 패치] 전체 캐시 파기 대신 로컬 캐시 내 해당 jid 행만 즉시 정밀 삭감
        if ('caches' in window) {
            try {
                const cache = await caches.open('sigma-data-cache');
                const keys = await cache.keys();
                for (const req of keys) {
                    if (req.url.includes('/api/sim/data')) {
                        const cachedRes = await cache.match(req);
                        if (cachedRes) {
                            const text = await cachedRes.text();
                            if (text.includes(jid)) {
                                const newLines = text.split(/\r?\n/).filter(line => {
                                    const trimmed = line.replace(/^\ufeff/, '').trim();
                                    return trimmed && !trimmed.startsWith(jid + ',') && !trimmed.startsWith('"' + jid + '",') && !trimmed.startsWith(jid + ';') && !trimmed.startsWith('"' + jid + '";');
                                });
                                const newBody = newLines.join('\n');
                                await cache.put(req, new Response(newBody, {
                                    headers: cachedRes.headers
                                }));
                                console.log(`[Cache] Incremental patch: removed ${jid} from cached CSV (${req.url})`);
                            }
                        }
                    }
                }
            } catch (ce) {
                console.warn('[Cache] Incremental cache patch error:', ce);
            }
        }

        if (typeof renderJunctionList === 'function') renderJunctionList();
        if (typeof sendToDashboard === 'function') sendToDashboard();
        if (typeof refreshDBStats === 'function') refreshDBStats();

        if (typeof hideLoading === 'function') hideLoading();
        window.SigmaUX.toast(`교차로 [${jName}]이(가) 데이터베이스와 화면에서 성공적으로 삭제되었습니다.`, 'success');
    } catch (err) {
        if (typeof hideLoading === 'function') hideLoading();
        window.SigmaUX.toast(`교차로 DB 삭제 실패: ${err.message}`, 'error', 4200);
    }
}

/* ══════════════════════════════════════════
 *  교차로 정보 적용
 * ══════════════════════════════════════════ */
/**
 * 현재 활성화된 교차로의 UI 입력값을 STATE에 동기화 (저장 전 호출)
 */
function syncActiveJunctionData() {
    if (!STATE.activeJid) return;
    const j = STATE.junctions[STATE.activeJid];

    // 기본 정보 동기화
    const elId = document.getElementById('inp-id');
    const elName = document.getElementById('inp-name');
    const elSeq = document.getElementById('inp-seq');
    const elPolice = document.getElementById('inp-police');
    const elOffice = document.getElementById('inp-office');
    const elController = document.getElementById('inp-controller');
    const elCycle = document.getElementById('inp-cycle');
    const elLat = document.getElementById('inp-lat');
    const elLng = document.getElementById('inp-lng');
    const elApiIntNo = document.getElementById('inp-api-int-no');

    if (elId) {
        const nextId = elId.value.trim();
        const prevId = STATE.activeJid;
        if (nextId && nextId !== prevId && !STATE.junctions[nextId]) {
            j.id = nextId;
            if (nextId.includes('-')) j.region = nextId.split('-')[0];
            STATE.junctions[nextId] = j;
            delete STATE.junctions[prevId];
            STATE.activeJid = nextId;
            if (Array.isArray(STATE.selectedJids)) {
                STATE.selectedJids = STATE.selectedJids.map(id => id === prevId ? nextId : id);
            }
            STATE.sortedJunctions = null;
        } else {
            j.id = nextId || prevId;
        }
    }
    if (elName) {
        if (j.name !== elName.value) {
            j.name = elName.value;
            if (typeof STATE !== 'undefined') STATE.sortedJunctions = null;
        }
    }
    if (elSeq) j.seq = elSeq.value;
    if (elPolice) j.police = elPolice.value;
    if (elOffice) j.office = elOffice.value;
    if (elController) j.controller = elController.value;
    if (elCycle) j.cycle = parseInt(elCycle.value) || 100;
    if (elLat) j.lat = parseFloat(elLat.value) || 37.5;
    if (elLng) j.lng = parseFloat(elLng.value) || 127.0;
    if (elApiIntNo) {
        const val = elApiIntNo.value.trim();
        j.apiIntNo = val !== "" ? val : null;
    }

    // 점멸 설정 동기화
    const flEnable = document.getElementById('flash-enable');
    if (flEnable) j.flashEnable = flEnable.checked;

    j.flashTimes = [];
    for (let k = 1; k <= 3; k++) {
        const s = document.getElementById(`flash-start-${k}`)?.value || "";
        const e = document.getElementById(`flash-end-${k}`)?.value || "";
        if (s || e) j.flashTimes.push({ s, e });
    }

    const yStr = document.getElementById('inp-flash-yellows')?.value || "";
    const rStr = document.getElementById('inp-flash-reds')?.value || "";
    j.flashYellows = yStr.split(/[,; ]+/).filter(x => x).map(Number);
    j.flashReds = rStr.split(/[,; ]+/).filter(x => x).map(Number);

    // 운영자 개입 제어 동기화
    const opEn = document.getElementById('op-enable');
    const opTopData = { enable: opEn ? opEn.checked : false, rows: [] };
    for (let k = 1; k <= 3; k++) {
        const s = document.getElementById(`op-start-${k}`)?.value || "";
        const e = document.getElementById(`op-end-${k}`)?.value || "";
        const c = parseInt(document.getElementById(`op-cycle-${k}`)?.value) || 100;
        const o = parseInt(document.getElementById(`op-offset-${k}`)?.value) || 0;
        const spA = document.getElementById(`op-splits-a-${k}`)?.value || "";
        const spB = document.getElementById(`op-splits-b-${k}`)?.value || "";

        if (s || e || spA || spB) {
            const sA = spA.split(/[,; ]+/).filter(x => x).map(Number);
            const sB = spB.split(/[,; ]+/).filter(x => x).map(Number);
            opTopData.rows.push({ s, e, cycle: c, offset: o, splitA: sA, splitB: sB });
        }
    }
    j.opIntervention = opTopData;

    // 화살표 개수(위치 설정) 동기화
    document.querySelectorAll('.inp-arrow-count').forEach(el => {
        const m = parseInt(el.dataset.mov);
        const targetCount = parseInt(el.value) || 0;
        if (!j.arrowConfigs[m]) j.arrowConfigs[m] = [];
        if (!Array.isArray(j.arrowConfigs[m])) j.arrowConfigs[m] = [j.arrowConfigs[m]];

        const currentCount = j.arrowConfigs[m].length;
        if (targetCount > currentCount) {
            for (let k = 0; k < targetCount - currentCount; k++) {
                const last = j.arrowConfigs[m][j.arrowConfigs[m].length - 1] || { dLat: 0.0001, dLng: 0.0001, rot: 0 };
                j.arrowConfigs[m].push({ dLat: last.dLat + 0.00005, dLng: last.dLng + 0.00005, rot: last.rot });
            }
        } else if (targetCount < currentCount) {
            j.arrowConfigs[m].splice(targetCount);
        }
    });

    // Optimizer 및 상세 운영 통계 동기화
    if (typeof saveOptToActiveJunction === 'function') {
        saveOptToActiveJunction();
    }

    if (!j.opStatsDetailed) j.opStatsDetailed = { directional: {}, global: {} };
    const opData = j.opStatsDetailed;

    document.querySelectorAll('.inp-op-det-num').forEach(el => {
        const key = `${el.dataset.row}-${el.dataset.dir}`;
        opData.directional[key] = parseInt(el.value) || 0;
    });
    document.querySelectorAll('.inp-op-det-chk').forEach(el => {
        const key = `${el.dataset.row}-${el.dataset.dir}`;
        opData.directional[key] = el.checked;
    });
    document.querySelectorAll('.inp-op-global').forEach(el => {
        opData.global[el.dataset.key] = el.checked;
    });
}


window.saveInfoToDB = async function() {
    if (!STATE.activeJid) {
        window.SigmaUX.toast("선택된 교차로가 없습니다.\n\n💡 교차로 추가 / 삭제 저장 안내:\n• [교차로 추가]: '➕ 추가' 후 지도 클릭으로 생성된 교차로를 선택하고 '✅ DB 저장'을 누르면 Supabase에 영구 등록됩니다.\n• [교차로 삭제]: 지도나 목록에서 교차로를 선택한 후 '🗑️ 삭제' 버튼을 누르면 관리자 인증을 통해 DB에서 즉시 영구 삭제됩니다.", 'warning', 4200);
        return;
    }
    
    const pwd = await window.SigmaUX.verifyAdminPassword("DB(수파베이스) 반영을 위해 관리자 비밀번호를 입력하세요.");
    if (!pwd) return;

    // First, apply local changes
    syncActiveJunctionData();
    drawJunction(STATE.activeJid);
    createArrows(STATE.activeJid);
    
    // Convert to CSV lines
    if (typeof exportSingleJunctionCSV !== 'function') {
        window.SigmaUX.toast("exportSingleJunctionCSV 함수를 찾을 수 없습니다.", 'error', 4200);
        return;
    }
    const payload = exportSingleJunctionCSV(STATE.activeJid);
    if (!payload) {
        window.SigmaUX.toast("교차로 데이터 추출에 실패했습니다.", 'error', 4200);
        return;
    }
    payload.password = pwd;
    if (STATE.junctions[STATE.activeJid] && STATE.junctions[STATE.activeJid]._dbUpdatedAt) {
        payload.expectedUpdatedAt = STATE.junctions[STATE.activeJid]._dbUpdatedAt;
    }

    try {
        let response = await fetch('/api/sim/update-junction', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(payload)
        });
        if (response.status === 409) {
            const conflictData = await response.json().catch(() => ({}));
            const forceOk = await window.SigmaUX.confirm(
                `교차로 [${STATE.activeJid}]가 다른 사용자 또는 탭에서 먼저 수정되었습니다.\n(서버 최신 시각: ${conflictData.currentUpdatedAt || '알 수 없음'})\n\n현재 화면 내용으로 강제 덮어쓰시겠습니까?`,
                { title: '⚠️ 동시 편집 충돌 감지', okText: '강제 덮어쓰기', cancelText: '저장 취소', danger: true }
            );
            if (!forceOk) return;
            payload.forceOverwrite = true;
            response = await fetch('/api/sim/update-junction', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(payload)
            });
        }
        const result = await response.json();
        if (result.success) {
            if (STATE.junctions[STATE.activeJid]) {
                STATE.junctions[STATE.activeJid]._isNew = false;
                if (result.updatedAt) STATE.junctions[STATE.activeJid]._dbUpdatedAt = result.updatedAt;
                if (window.SigmaIDB) {
                    window.SigmaIDB.saveJunctions({ [STATE.activeJid]: STATE.junctions[STATE.activeJid] }).catch(() => {});
                }
            }
            STATE.sortedJunctions = null;
            if (typeof renderJunctionList === 'function') renderJunctionList();
            if (typeof refreshDBStats === 'function') refreshDBStats();
            if (typeof invalidateSigmaCache === 'function') {
                await invalidateSigmaCache('intersections');
                await invalidateSigmaCache('signal_maps');
                await invalidateSigmaCache('tod_plans');
            }
            if (window.SigmaUX && window.SigmaUX.dirty) {
                window.SigmaUX.dirty.clear('junction');
                window.SigmaUX.dirty.clear('phase');
                window.SigmaUX.dirty.clear('opt');
                window.SigmaUX.dirty.clear('khcm');
            }
            if (typeof sendToDashboard === 'function') sendToDashboard();
            window.SigmaUX.toast('DB(수파베이스)에 성공적으로 저장되었습니다.', 'success');
        } else {
            window.SigmaUX.toast('DB 저장 실패: ' + (result.error || '알 수 없는 오류'), 'error');
        }
    } catch (e) {
        window.SigmaUX.toast('DB 저장 오류: ' + e.message, 'error');
    }
};


/* ══════════════════════════════════════════
 *  교차로 선택 + 줌 이동
 * ══════════════════════════════════════════ */
/**
 * 교차로 선택 + 줌 이동
 */
function selectJunctionAndZoom(jid, noSwitchTab) {
    if (!jid || !STATE.junctions[jid]) return;
    
    if (typeof flyToIntersection === 'function') {
        flyToIntersection(jid);
    } else {
        const j = STATE.junctions[jid];
        map.flyTo([j.lat, j.lng], 17);
        selectJunction(jid);
    }
    
    if (!noSwitchTab) openTab(null, 'tab-info');
}

/* ══════════════════════════════════════════
 *  그룹 TOD 적용
 * ══════════════════════════════════════════ */
async function applyGroupTOD() {
    if (!STATE.activeJid) return;
    const gid = parseInt(document.getElementById('inp-group-assign').value);

    if (gid === 0) {
        if (!(await window.SigmaUX.confirm("현재 교차로를 그룹에서 해제하시겠습니까?", { title: "그룹 해제", okText: "해제", danger: true }))) return;
        STATE.junctions[STATE.activeJid].group = 0;
        document.getElementById('inp-group-id').value = 0;
        window.SigmaUX.toast("그룹 해제되었습니다.", 'success');
        return;
    }

    if (!gid || !STATE.groups[gid]) {
        window.SigmaUX.toast("존재하지 않는 그룹입니다.\nGroup TOD 탭에서 그룹을 먼저 생성한 후 그룹번호를 지정하세요.", 'warning', 4200);
        return;
    }
    if (!(await window.SigmaUX.confirm(`${gid}번 그룹(${STATE.groups[gid].name || ''})의 모든 요일 TOD 시간표를 현재 교차로에 적용하고 그룹을 지정하시겠습니까?`, { title: "그룹 TOD 적용", okText: "적용" }))) return;

    const j = STATE.junctions[STATE.activeJid];
    j.group = gid;
    document.getElementById('inp-group-id').value = gid;
    j.schedules = JSON.parse(JSON.stringify(STATE.groups[gid].schedules));
    renderRingTables();
    if (typeof sendToDashboard === 'function') sendToDashboard();
    window.SigmaUX.toast(`그룹 ${gid}번으로 지정 및 5일 TOD 일괄 적용되었습니다.`, 'success');
}

/**
 * 위치정보(lat, lng)를 기반으로 백엔드에서 가장 가까운 API 교차로를 조회하여
 * API 매칭번호(api_int_no) 입력창에 자동으로 입력한다.
 */
async function autoMatchNearestAPIIntersection() {
    const jid = STATE.activeJid;
    if (!jid || !STATE.junctions[jid]) {
        window.SigmaUX.toast("교차로를 먼저 선택해 주세요.", 'warning', 4200);
        return;
    }

    const j = STATE.junctions[jid];
    if (!j.lat || !j.lng) {
        window.SigmaUX.toast("교차로의 위도와 경도가 유효하지 않습니다.", 'info');
        return;
    }

    const region = j.region || (jid.startsWith("L02-") ? "L02" : "L01");

    try {
        const response = await fetch(`/api/intersections/nearest?lat=${j.lat}&lng=${j.lng}&regionCode=${region}`);
        const result = await response.json();
        
        if (result.success && result.int_no !== undefined) {
            if (result.distance <= 0.03) { // 30m 이내
                if (await window.SigmaUX.confirm(`가장 가까운 유틱 교차로를 찾았습니다.\n\n교차로명: ${result.int_nm} (${result.origin_type})\n번호: ${result.int_no}\n거리: ${(result.distance * 1000).toFixed(1)} m\n\n이 교차로 번호로 매칭하시겠습니까?`, { title: "UTIC 교차로 매칭", okText: "매칭" })) {
                    
                    const el = document.getElementById('inp-api-int-no');
                    if (el) {
                        el.value = result.int_no;
                        // 모델 데이터 동기화
                        j.apiIntNo = result.int_no;
                        syncActiveJunctionData();
                        window.SigmaUX.toast(`✅ 유틱 교차로 번호 [${result.int_no}]가 정상 매칭되었습니다.`, 'success');
                    }
                }
            } else {
                window.SigmaUX.toast("30m 이내에 유틱 교차로가 없습니다.", 'warning', 4200);
            }
        } else {
            window.SigmaUX.toast("30m 이내에 유틱 교차로가 없습니다.", 'warning', 4200);
        }
    } catch (e) {
        console.error("자동 매칭 중 오류 발생:", e);
        window.SigmaUX.toast("자동 매칭 요청 중 오류가 발생했습니다. 백엔드 서버 상태를 확인해 주세요.", 'error', 4200);
    }
}
