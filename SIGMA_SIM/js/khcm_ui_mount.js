/**
 * ==============================================================================
 * SIGMA_SIM - KHCM 2026 Overlay Mount & Tab Hooks Module
 * ==============================================================================
 * @file khcm_ui_mount.js
 * @description
 * - 도로조건 차로 드래그 그리드 등록, 탭 전환 라우팅, 오버레이 마운트 및 후킹
 * - khcm_analysis.js(코어 상태·동기화)로부터 단일 책임 원칙에 따라 분리된 마운트 모듈
 * ==============================================================================
 */
(function () {
    'use strict';

    window.KHCM = window.KHCM || {};
    const KHCM = window.KHCM;

    function registerKhcmRoadGrids(jid, dirIds) {
        if (typeof window.SIGMA_LANE_DRAW === 'undefined' || typeof window.SIGMA_LANE_DRAW.registerGrid !== 'function') return;
        const targetJid = jid || KHCM.currentJid;
        (dirIds || KHCM.getActiveDirIds(targetJid)).forEach(dirId => {
            window.SIGMA_LANE_DRAW.registerGrid(`khcm-${dirId}`, {
                dirId,
                getMovements: () => {
                    const cur = KHCM.getJunctionData(targetJid || KHCM.currentJid);
                    return (cur && cur[dirId] && cur[dirId].geom && cur[dirId].geom.movements) || [];
                },
                isDisabled: () => !KHCM.isApproachActive(targetJid || KHCM.currentJid, dirId),
                onApplyBatch: (dId, changes) => KHCM.updateMovementBatch(dId, changes)
            });
        });
    }

    KHCM.syncExpandedTabs = function (jid) {
        const targetJid = jid || KHCM.currentJid || (typeof STATE !== 'undefined' ? STATE.activeJid : null);
        if (!targetJid) return;
        ['khcm-road', 'khcm-traffic', 'khcm-signal'].forEach(t => {
            KHCM.renderTab(t, targetJid);
        });
    };

    /**
     * 특정 탭 렌더링 함수
     */
    KHCM.renderTab = function (tabName, jid) {
        KHCM.injectStyles();
        if (jid) KHCM.currentJid = jid;
        if (!KHCM.currentJid && typeof STATE !== 'undefined') {
            KHCM.currentJid = STATE.activeJid;
        }
        if (!KHCM.currentJid) return;

        const data = KHCM.getJunctionData(KHCM.currentJid);
        const analysis = KHCM.calculate(KHCM.currentJid);
        const dirIds = KHCM.getActiveDirIds(KHCM.currentJid);

        if (tabName === 'khcm-road') {
            const container = document.getElementById('overlay-tab-khcm-road');
            if (container) {
                container.innerHTML = KHCM.renderRoadPageHtml(data, analysis, dirIds);
                registerKhcmRoadGrids(KHCM.currentJid, dirIds);
            }
        } else if (tabName === 'khcm-traffic') {
            const container = document.getElementById('overlay-tab-khcm-traffic');
            if (container) container.innerHTML = KHCM.renderTrafficPageHtml(data, analysis, dirIds);
        } else if (tabName === 'khcm-signal') {
            const container = document.getElementById('overlay-tab-khcm-signal');
            if (container) container.innerHTML = KHCM.renderSignalPageHtml(data, analysis, dirIds);
        }
    };

    /**
     * 메인/단일 컨테이너 렌더링 함수 (호환용)
     */
    KHCM.render = function (containerId, jid) {
        KHCM.injectStyles();
        const container = (typeof containerId === 'string') ? document.getElementById(containerId) : containerId;
        if (!container) return;

        if (jid) KHCM.currentJid = jid;
        if (!KHCM.currentJid && typeof STATE !== 'undefined') {
            KHCM.currentJid = STATE.activeJid;
        }
        if (!KHCM.currentJid) {
            container.innerHTML = `<div style="padding:40px; text-align:center; color:#94a3b8;">교차로를 먼저 선택해 주십시오.</div>`;
            return;
        }

        const data = KHCM.getJunctionData(KHCM.currentJid);
        const analysis = KHCM.calculate(KHCM.currentJid);
        const dirIds = KHCM.getActiveDirIds(KHCM.currentJid);

        container.innerHTML = KHCM.renderSignalPageHtml(data, analysis, dirIds);
    };


    KHCM.mountToOverlay = function (jid) {
        KHCM.currentJid = jid;

        // 1. 기존 임시 서브탭 네비게이션이 남아있다면 완전히 제거 (운영통계 탭 원상 복원)
        const oldNav = document.getElementById('optstats-subnav');
        if (oldNav) oldNav.remove();
        const oldKhcm = document.getElementById('khcm-analysis-container');
        if (oldKhcm) oldKhcm.remove();

        // 2. 운영통계 탭 내부의 기본 컨트롤들 표시 복원
        const optTab = document.getElementById('overlay-tab-optstats');
        if (optTab) {
            optTab.querySelectorAll('.sigma-panel, div').forEach(el => {
                if (el.id !== 'opt-controls' && el.id !== 'lane-fields-unified') {
                    if (el.style.display === 'none' && !el.classList.contains('foldable-content')) {
                        el.style.display = '';
                    }
                }
            });
        }

        // 3. 운영통계 횡단보도 길이 -> 도로조건 횡단보도 유무 동기화 (프리셋 제외)
        const jObj = (typeof STATE !== 'undefined' && STATE.junctions && jid) ? STATE.junctions[jid] : null;
        const mData = KHCM.getJunctionData(jid);
        if (mData && jObj && jObj.optimizerState && !(mData._meta && mData._meta.activePreset)) {
            KHCM.APPROACHES.forEach(app => {
                const legOpt = jObj.optimizerState[app.optId];
                if (mData[app.id] && mData[app.id].geom && legOpt) {
                    mData[app.id].geom.crosswalk = KHCM.hasOptCrosswalkLength(legOpt);
                }
            });
            KHCM.saveJunctionData(jid);
        }

        // 4. 도로조건, 교통조건, 신호조건 3개 컨테이너에 각각 선제적 렌더링
        KHCM.renderTab('khcm-road', jid);
        KHCM.renderTab('khcm-traffic', jid);
        KHCM.renderTab('khcm-signal', jid);
    };

    // 글로벌 노출

    window.KHCM = KHCM;

    // 자동 후킹 및 마운트 감지기
    function installHooks() {
        if (typeof window.openStatsOverlay === 'function' && !window.openStatsOverlay.__khcmHooked) {
            const origStats = window.openStatsOverlay;
            window.openStatsOverlay = function (jid) {
                origStats.apply(this, arguments);
                const activeJid = jid || (typeof STATE !== 'undefined' ? STATE.activeJid : null) || window._currentOverlayJid;
                
                // 4개 탭 버튼('운영통계', '도로조건', '교통조건', '신호조건') 활성화
                ['optstats', 'khcm-road', 'khcm-traffic', 'khcm-signal'].forEach(t => {
                    const btn = document.getElementById('tab-btn-' + t);
                    if (btn) btn.style.display = '';
                });
                ['phase', 'sigmap', 'baseinfo', 'khcm'].forEach(t => {
                    const btn = document.getElementById('tab-btn-' + t);
                    if (btn) btn.style.display = 'none';
                });

                setTimeout(() => {
                    if (KHCM && typeof KHCM.mountToOverlay === 'function') {
                        KHCM.mountToOverlay(activeJid);
                    }
                }, 50);
            };
            window.openStatsOverlay.__khcmHooked = true;
        }

        if (typeof window.switchOverlayTab === 'function' && !window.switchOverlayTab.__khcmHooked) {
            const origSwitch = window.switchOverlayTab;
            window.switchOverlayTab = function (tabName) {
                origSwitch.apply(this, arguments);
                if (tabName.startsWith('khcm-')) {
                    const activeJid = (typeof STATE !== 'undefined' ? STATE.activeJid : null) || window._currentOverlayJid;
                    setTimeout(() => {
                        if (KHCM && typeof KHCM.renderTab === 'function') {
                            KHCM.renderTab(tabName, activeJid);
                        }
                    }, 20);
                }
            };
            window.switchOverlayTab.__khcmHooked = true;
        }
    }

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', installHooks);
    } else {
        installHooks();
    }
    setInterval(installHooks, 1000);

})();

