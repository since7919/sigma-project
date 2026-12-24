/**
 * Time-Space Diagram (TSD) Engine v3.2 — Max Band Theory (Final)
 * - Max Band 전수 탐색 (0.25s 해상도)
 * - 듀얼 링(Dual-Ring) Miovision-style 시각화
 * - 하이브리드 렌더링: 밴드 폴리곤 + 비연동 궤적선
 * - 오프셋 드래그 → 실시간 밴드 이동
 * - 차량군(Platoon) 주행 및 대기행렬 실시간 시뮬레이션
 */

// ── [전역 안전 바인딩] 인라인 HTML onclick 이벤트 보호 및 조기 노출 ──
if (typeof window !== 'undefined') {
    // [신규] 교통량 프로필 (원활, 보통, 혼잡, 정체) 및 대기행렬 시뮬레이션 파라미터
    window.TSD_TRAFFIC_PROFILES = {
        low: {
            label: '원활',
            coordCars: 2,       // 연동 녹색 통과 차량 수 (소대당 2대)
            uncoordCars: 1,     // 비연동 적신호 유입 차량 수 (1대 대기)
            headway: 2.6,       // 차량 간 차두시간 (초)
            color: '#38bdf8',   // 사이언 (원활)
            badge: '원활 (소형)'
        },
        medium: {
            label: '보통',
            coordCars: 4,       // 연동 녹색 통과 차량 수 (소대당 4대)
            uncoordCars: 3,     // 비연동 적신호 유입 차량 수 (3대 대기)
            headway: 2.2,       // 차량 간 차두시간 (초)
            color: '#10b981',   // 에메랄드/그린 (표준)
            badge: '보통 (표준)'
        },
        heavy: {
            label: '혼잡',
            coordCars: 7,       // 연동 녹색 통과 차량 수 (소대당 7대)
            uncoordCars: 5,     // 비연동 적신호 유입 차량 수 (5대 대기행렬)
            headway: 1.8,       // 차량 간 차두시간 (초)
            color: '#f59e0b',   // 앰버/오렌지 (혼잡)
            badge: '혼잡 (대형)'
        },
        congested: {
            label: '정체',
            coordCars: 10,      // 연동 녹색 통과 차량 수 (소대당 10대)
            uncoordCars: 8,     // 비연동 적신호 유입 차량 수 (8~10대 대규모 대기행렬)
            headway: 1.5,       // 차량 간 차두시간 (초)
            color: '#ef4444',   // 레드 (정체/극심)
            badge: '정체 (과포화)'
        }
    };

    window.setTsdTrafficVolume = function(vol) {
        if (typeof TSD_ENGINE !== 'undefined' && TSD_ENGINE) {
            TSD_ENGINE.setTrafficVolume(vol);
        } else if (typeof window.STATE !== 'undefined') {
            window.STATE.tsdTrafficVolume = vol;
        }
    };

    window.toggleTsdPlatoonAnimation = function() {
        if (typeof TSD_ENGINE !== 'undefined' && TSD_ENGINE) {
            TSD_ENGINE.togglePlatoonAnimation();
        } else {
            console.warn('[TSD] TSD_ENGINE이 아직 초기화되지 않았습니다.');
        }
    };
    window.setTsdScaleMode = function(mode) {
        if (typeof TSD_ENGINE !== 'undefined' && TSD_ENGINE) {
            TSD_ENGINE.setScaleMode(mode);
        }
    };
    window.stepTsdOffset = function(delta) {
        if (typeof TSD_ENGINE !== 'undefined' && TSD_ENGINE) {
            TSD_ENGINE.stepOffset(delta);
        }
    };
    window.autoOptimizeTsdOffsets = function() {
        if (typeof TSD_ENGINE !== 'undefined' && TSD_ENGINE) {
            TSD_ENGINE.autoOptimizeOffsets();
        }
    };
    window.exportTsdEngineeringDiagram = function() {
        if (typeof TSD_ENGINE !== 'undefined' && TSD_ENGINE) {
            TSD_ENGINE.exportEngineeringDiagram();
        }
    };
    window.toggleTsdChip = function(jid, nextInclude) {
        if (typeof toggleJunctionTsdInclusion === 'function') {
            toggleJunctionTsdInclusion(jid, nextInclude);
        } else if (typeof STATE !== 'undefined' && STATE.junctions && STATE.junctions[jid]) {
            if (!STATE.junctions[jid].extra) STATE.junctions[jid].extra = {};
            STATE.junctions[jid].extra.excludeFromTsd = !nextInclude;
        }
        if (typeof renderTimeSpaceDiagram === 'function') {
            renderTimeSpaceDiagram();
        }
    };
    window.renderTsdMemberChipBar = function(gid) {
        const bar = document.getElementById('tsd-member-chip-bar');
        if (!bar) return;
        const targetGid = gid || (typeof TSD_ENGINE !== 'undefined' && TSD_ENGINE && TSD_ENGINE.state ? TSD_ENGINE.state.gid : null);
        if (!targetGid || typeof STATE === 'undefined' || !STATE.junctions) {
            bar.style.display = 'none';
            bar.innerHTML = '';
            return;
        }
        const all = Object.values(STATE.junctions)
            .filter(j => String(j.group) === String(targetGid))
            .sort((a, b) => {
                const ao = (a.extra && a.extra.diagramOrder !== undefined) ? a.extra.diagramOrder : 9999;
                const bo = (b.extra && b.extra.diagramOrder !== undefined) ? b.extra.diagramOrder : 9999;
                if (ao !== bo) return ao - bo;
                return String(a.id).localeCompare(String(b.id));
            });
        if (all.length === 0) {
            bar.style.display = 'none';
            bar.innerHTML = '';
            return;
        }
        const incCount = all.filter(j => !(j.extra && j.extra.excludeFromTsd === true)).length;
        const label = `<span style="font-size:9.5px; color:#94a3b8; font-weight:700; margin-right:4px; white-space:nowrap;">교차로 (${incCount}/${all.length})</span>`;
        const chips = all.map(j => {
            const excluded = !!(j.extra && j.extra.excludeFromTsd === true);
            const name = String(j.name || j.id).replace(/"/g, '&quot;');
            const jidEsc = String(j.id).replace(/'/g, "\\'");
            const bg = excluded ? 'rgba(30,41,59,0.5)' : 'rgba(14,116,144,0.28)';
            const bd = excluded ? 'rgba(100,116,139,0.35)' : 'rgba(56,189,248,0.55)';
            const col = excluded ? '#64748b' : '#e0f2fe';
            const deco = excluded ? 'text-decoration:line-through;' : '';
            const mark = excluded ? '' : '✓ ';
            return `<button type="button" onclick="window.toggleTsdChip('${jidEsc}', ${excluded ? 'true' : 'false'})" title="${excluded ? '클릭 시 시공도에 포함' : '클릭 시 시공도에서 제외'}" style="height:21px; padding:0 7px; font-size:9.5px; font-weight:600; border-radius:999px; border:1px solid ${bd}; background:${bg}; color:${col}; ${deco} cursor:pointer; white-space:nowrap; transition:all 0.15s;">${mark}${name}</button>`;
        }).join('');
        bar.innerHTML = label + chips;
        bar.style.display = 'flex';
    };
}

// ── TSDAnalyzer: Max Band 대역폭 계산 엔진 ──
// TSDAnalyzer 코어 엔진은 js/tsd_analyzer.js 모듈로 분리됨

// ── TSDEngine: 렌더링 & 인터랙션 ──
class TSDEngine {
    constructor(canvasId) {
        this.canvas = document.getElementById(canvasId);
        if (!this.canvas) return;
        this.ctx = this.canvas.getContext('2d');

        this.themes = {
            nordicDark: {
                isLight: false,
                bg: '#0f172a',
                sidebarBg: 'rgba(15, 23, 42, 0.96)',
                sidebarBorder: 'rgba(148, 163, 184, 0.16)',
                grid: 'rgba(148, 163, 184, 0.12)',
                gridMajor: 'rgba(96, 165, 250, 0.28)',
                axisText: '#64748b',
                axisBadgeBg: 'rgba(96, 165, 250, 0.14)',
                axisBadgeBorder: 'rgba(96, 165, 250, 0.35)',
                axisBadgeText: '#93c5fd',
                cardBg: 'rgba(30, 41, 59, 0.65)',
                cardBorder: 'rgba(148, 163, 184, 0.18)',
                cardSelBg: 'rgba(59, 130, 246, 0.16)',
                cardSelBorder: '#60a5fa',
                cardText: '#e2e8f0',
                cardDistText: '#34d399',
                barTrackBg: 'rgba(30, 41, 59, 0.7)',
                proceedTop: '#10b981',
                proceedBottom: '#3b82f6',
                blocked: 'rgba(148, 163, 184, 0.42)',
                otherMov: '#a78bfa',
                yellow: '#f59e0b',
                red: '#e11d48',
                accent: '#60a5fa',
                green: '#10b981',
                bandUp: 'rgba(96, 165, 250, 0.22)',
                bandDown: 'rgba(52, 211, 153, 0.22)',
                bandUpStroke: '#60a5fa',
                bandDownStroke: '#34d399',
                trajUp: 'rgba(96, 165, 250, 0.85)',
                trajDown: 'rgba(52, 211, 153, 0.85)',
                wait: '#f43f5e'
            },
            editorialLight: {
                isLight: true,
                bg: '#f8fafc',
                sidebarBg: '#ffffff',
                sidebarBorder: '#cbd5e1',
                grid: '#e2e8f0',
                gridMajor: '#94a3b8',
                axisText: '#475569',
                axisBadgeBg: '#e0f2fe',
                axisBadgeBorder: '#7dd3fc',
                axisBadgeText: '#0369a1',
                cardBg: '#ffffff',
                cardBorder: '#cbd5e1',
                cardSelBg: '#e0f2fe',
                cardSelBorder: '#0284c7',
                cardText: '#0f172a',
                cardDistText: '#059669',
                barTrackBg: '#e2e8f0',
                proceedTop: '#10b981',
                proceedBottom: '#0ea5e9',
                blocked: '#e11d48',
                otherMov: '#6366f1',
                yellow: '#d97706',
                red: '#e11d48',
                accent: '#0284c7',
                green: '#059669',
                bandUp: 'rgba(2, 132, 199, 0.16)',
                bandDown: 'rgba(5, 150, 105, 0.16)',
                bandUpStroke: '#0284c7',
                bandDownStroke: '#059669',
                trajUp: 'rgba(2, 132, 199, 0.85)',
                trajDown: 'rgba(5, 150, 105, 0.85)',
                wait: '#e11d48'
            }
        };

        this.config = {
            padding: { top: 32, bottom: 42, left: 185, right: 28 },
            colors: Object.assign({}, this.themes.nordicDark),
            trajectories: { up: '#60a5fa', down: '#34d399' },
            font: {
                base: '12px "Outfit", "Inter", sans-serif',
                bold: 'bold 13px "Outfit", "Inter", sans-serif',
                mono: '11px "JetBrains Mono", monospace'
            }
        };

        this.state = {
            gid: null, members: [], totalDist: 0, distances: [],
            cycle: 100, viewOffsetT: 0,
            isDragging: false, isDraggingOffset: false,
            dragJid: null, lastX: 0,
            yCoords: [], todIdx: 0,
            segSpeeds: [],    // 구간별 속도 (km/h), 길이 = members.length - 1
            travelTimes: [],   // 누적 주행시간 (초), 길이 = members.length
            scaleMode: 'proportional', // 'proportional' (거리 비례) | 'schematic' (균등 간격)
            trafficVolume: 'medium',   // [신규] 교통량 수준: 'low' | 'medium' | 'heavy' | 'congested'
            selectedJid: null,  // 오프셋 미세조정/선택 교차로 ID
            hoveredJid: null,   // 마우스 호버 교차로 ID (지도 연동용)
            isPlatoonSimActive: false, // [신규] 차량군 주행 시뮬레이션 애니메이션 여부
            simClock: 0,               // 시뮬레이션 가상 시계 (초)
            lastSimTimestamp: 0        // 프레임 델타 타임스탬프
        };

        this.animFrameId = null;
        if (typeof this.initEvents === 'function') this.initEvents();
                window.addEventListener('resize', () => this.render());

        // 툴팁 초기화
        this.tooltip = document.createElement('div');
        this.tooltip.style.position = 'absolute';
        this.tooltip.style.pointerEvents = 'none';
        this.tooltip.style.backgroundColor = 'rgba(20, 20, 20, 0.9)';
        this.tooltip.style.color = '#fff';
        this.tooltip.style.padding = '8px 12px';
        this.tooltip.style.borderRadius = '6px';
        this.tooltip.style.fontSize = '12px';
        this.tooltip.style.fontFamily = this.config.font.base;
        this.tooltip.style.zIndex = '9999';
        this.tooltip.style.display = 'none';
        this.tooltip.style.boxShadow = '0 4px 6px rgba(0,0,0,0.5)';
        this.tooltip.style.border = '1px solid rgba(255,255,255,0.1)';
        document.body.appendChild(this.tooltip);
    }


    update(gid) {
        if (!gid) return;
        this.state.gid = gid;
        
        // [신규] 선택된 설정 세트 인덱스 확인
        const setSelector = document.getElementById('tsd-config-set');
        const setIdx = setSelector ? parseInt(setSelector.value) : 0;
        const group = STATE.groups[gid];
        const config = (group && group.tsdConfigs) ? group.tsdConfigs[setIdx] : null;

        let members = [];
        let dists = [];
        let total = 0;

        // [A] 저장된 설정 세트가 활성화된 경우 (순서 및 거리 데이터 존재 시)
        if (config && config.enabled && config.order && config.order.length >= 2) {
            members = config.order.map(jid => STATE.junctions[jid]).filter(Boolean);
            
            if (members.length >= 2) {
                dists = [0];
                for (let i = 0; i < members.length - 1; i++) {
                    const d = parseFloat(config.distances[i]) || 0;
                    total += d;
                    dists.push(total);
                }
            }
        }

        // [B] 설정 세트가 없거나 유효하지 않은 경우: 기존 로직(자동 순서/거리) 사용
        if (members.length < 2) {
            members = Object.values(STATE.junctions).filter(j => String(j.group) === String(gid));
            const valid = members.filter(j => 
                j.extra && 
                j.extra.diagramOrder !== undefined && 
                j.extra.diagramOrder !== -1 && 
                !j.extra.excludeFromTsd
            );
            members = (valid.length >= 2)
                ? valid.sort((a, b) => (a.extra.diagramOrder || 0) - (b.extra.diagramOrder || 0))
                : members.sort((a, b) => String(a.id).localeCompare(String(b.id)));

            if (members.length >= 2) {
                dists = [0];
                for (let i = 1; i < members.length; i++) {
                    const m = members[i];
                    const edgeArcDist = (window.RoadManager && typeof window.RoadManager.getEdgeLengthByIds === 'function')
                        ? window.RoadManager.getEdgeLengthByIds(members[i - 1].id, m.id)
                        : null;
                    let d = (m.extra && m.extra.diagramDistDisp !== undefined && m.extra.diagramDistDisp !== null)
                        ? m.extra.diagramDistDisp
                        : (edgeArcDist !== null ? Math.round(edgeArcDist) : getHaversineDistance(members[i - 1].lat, members[i - 1].lng, m.lat, m.lng));
                    total += d;
                    dists.push(total);
                }
            }
        }

        if (members.length < 2) {
            this.state.members = [];
            const info = document.getElementById('tsd-info-text');
            if (info) info.innerText = "교차로가 2개 이상인 그룹을 선택하세요.";
            if (typeof window.renderTsdMemberChipBar === 'function') window.renderTsdMemberChipBar(gid);
            this.render();
            return;
        }

        this.state.members = members;
        this.state.distances = dists;
        if (typeof window.renderTsdMemberChipBar === 'function') window.renderTsdMemberChipBar(gid);
        this.state.totalDist = total;

        // [개선] 콘솔의 선택기(Selectors) 값을 우선적으로 사용
        const daySelector = document.getElementById('tsd-day-plan');
        const timeSelector = document.getElementById('tsd-time-slot');
        
        const dayIdx = (daySelector) ? parseInt(daySelector.value) : (STATE.currentGroupDayTypeIdx || 0);
        const pIdx = (timeSelector && timeSelector.value !== "") ? parseInt(timeSelector.value) : ((typeof STATE !== 'undefined' && STATE.selectedTodPlanIdx !== undefined) ? STATE.selectedTodPlanIdx : 0);

        this.state.todIdx = pIdx;
        this.state.cycle = (members[0].schedules && members[0].schedules[dayIdx] && members[0].schedules[dayIdx][pIdx])
            ? (members[0].schedules[dayIdx][pIdx].cycle || 100) : 100;

        // 속도 설정을 segSpeeds에 반영하여 기울기(주행시간)가 변하도록 함
        const defaultSpd = parseFloat(document.getElementById('tsd-speed').value) || 50;
        this.state.segSpeeds = new Array(Math.max(0, members.length - 1)).fill(defaultSpd);
        
        this.invalidateBandCache();
        this._updateTravelTimes();
        this.render();
    }

    /** [추가] 구간별 속도(segSpeeds)를 바탕으로 누적 주행시간(travelTimes) 계산 */
    _updateTravelTimes() {
        if (!this.state.members || this.state.members.length < 2) return;
        const dists = this.state.distances;
        const speeds = this.state.segSpeeds;
        const tt = [0];
        let acc = 0;
        for (let i = 1; i < dists.length; i++) {
            const d = dists[i] - dists[i - 1];
            const v = (speeds[i - 1] || 50) / 3.6; // km/h -> m/s
            acc += d / v;
            tt.push(acc);
        }
        this.state.travelTimes = tt;
    }

    /**
     * [신규] 스마트 라벨 충돌 완화 알고리즘 (Smart Label Anti-Collision & Relaxation)
     * 거리비례 모드에서 교차로가 밀집될 때 라벨 카드들이 서로 겹치지 않도록 최소 간격(minGap)을 보장하고
     * 원래 물리적 신호선 Y좌표와 베지어 유도선(Leader Line)으로 매끄럽게 연결
     */
    _computeLabelYPositions(realYArray, minGap = 34, topBound = 32, bottomBound = 780) {
        const n = realYArray.length;
        if (n === 0) return [];
        if (n === 1) return [Math.max(topBound, Math.min(bottomBound, realYArray[0]))];

        // 1. 위에서 아래로(Y 오름차순) 정렬 인덱스
        const items = realYArray.map((y, idx) => ({ idx, origY: y, y }))
            .sort((a, b) => a.origY - b.origY);

        // 전체 필요 높이가 가용 범위를 초과할 경우 minGap을 동적으로 완화 (최소 26px까지)
        const availH = bottomBound - topBound;
        const reqH = (n - 1) * minGap;
        let actualGap = minGap;
        if (reqH > availH && n > 1) {
            actualGap = Math.max(26, availH / (n - 1));
        }

        // 2. 1차 순방향 패스: 위에서 아래로 밀어내기 (Downwards pass)
        items[0].y = Math.max(topBound, items[0].origY);
        for (let k = 1; k < n; k++) {
            if (items[k].y < items[k - 1].y + actualGap) {
                items[k].y = items[k - 1].y + actualGap;
            }
        }

        // 3. 2차 역방향 패스: 하단 경계 초과 시 위로 당기기 (Upwards pass)
        if (items[n - 1].y > bottomBound) {
            items[n - 1].y = bottomBound;
            for (let k = n - 2; k >= 0; k--) {
                if (items[k].y > items[k + 1].y - actualGap) {
                    items[k].y = items[k + 1].y - actualGap;
                }
            }
        }

        // 4. 상단 경계 보호
        if (items[0].y < topBound) {
            const shift = topBound - items[0].y;
            for (let k = 0; k < n; k++) {
                items[k].y += shift;
            }
        }

        // 5. 원래 인덱스 순서로 복원
        const result = new Array(n);
        for (let k = 0; k < n; k++) {
            result[items[k].idx] = items[k].y;
        }

        return result;
    }

    invalidateBandCache() {
        this._bandCacheInvalid = true;
        this.lastBandUp = null;
        this.lastBandDown = null;
    }


    setTrafficVolume(vol) {
        if (!vol) return;
        this.state.trafficVolume = vol;
        if (typeof window !== 'undefined' && window.STATE) {
            window.STATE.tsdTrafficVolume = vol;
        }
        const sel = document.getElementById('tsd-traffic-volume');
        if (sel) {
            if (sel.value !== vol) sel.value = vol;
            const prof = (window.TSD_TRAFFIC_PROFILES && window.TSD_TRAFFIC_PROFILES[vol]) || {};
            if (prof.color) sel.style.color = prof.color;
        }
        if (!this.state.isPlatoonSimActive) {
            this.render();
        }
    }

    setScaleMode(mode) {
        this.state.scaleMode = mode;
        this.render();
    }


    autoOptimizeOffsets() {
        if (!this.state.members || this.state.members.length < 2) {
            window.SigmaUX.toast("최적화할 교차로 데이터가 없습니다. 교차로가 2개 이상인 그룹을 먼저 선택하세요.", 'warning', 4200);
            return;
        }
        this.pushOffsetSnapshot();

        const axisEl = document.querySelector('input[name="tsd-axis"]:checked');
        const axis = axisEl ? axisEl.value : 'ew';
        const daySelector = document.getElementById('tsd-day-plan');
        const dayIdx = daySelector ? parseInt(daySelector.value) : (STATE.currentGroupDayTypeIdx || 0);
        const pIdx = this.state.todIdx || 0;
        const cycle = this.state.cycle || 100;

        const res = TSDAnalyzer.optimizeOffsets(
            this.state.members,
            this.state.distances,
            this.state.totalDist,
            cycle,
            this.state.travelTimes,
            dayIdx,
            pIdx,
            axis
        );

        if (!res || !res.offsets) {
            window.SigmaUX.toast("오프셋 최적화 연산에 실패했습니다.", 'error', 4200);
            return;
        }

        // 최적 오프셋 적용
        this.state.members.forEach((m, i) => {
            const newOff = res.offsets[i];
            if (m.dayPlans && m.dayPlans[dayIdx] && m.dayPlans[dayIdx][pIdx]) {
                m.dayPlans[dayIdx][pIdx].offset = newOff;
            }
        });

        this.invalidateBandCache();
        if (typeof renderGroupTODTable === 'function') renderGroupTODTable();
        if (window.SigmaUX && window.SigmaUX.dirty) window.SigmaUX.dirty.mark('tsd', '시공도 오프셋');
        this.render();

        const effUp = cycle > 0 ? (res.upWidth / cycle * 100).toFixed(1) : 0;
        const effDown = cycle > 0 ? (res.downWidth / cycle * 100).toFixed(1) : 0;
        window.SigmaUX.toast(`✨ MaxBand 자동 최적화 완료!\n\n• 상행 대역폭: ${res.upWidth.toFixed(1)}초 (${effUp}%)\n• 하행 대역폭: ${res.downWidth.toFixed(1)}초 (${effDown}%)\n• 양방향 총 대역폭: ${res.totalScore.toFixed(1)}초 (기존: ${res.initialScore.toFixed(1)}초)`, 'success');
    }

}

const TSD_ENGINE = new TSDEngine('tsd-canvas');

// 초기 오프셋 스냅샷 저장소
let _tsdOffsetSnapshot = {};

/**
 * [추가] TSD 콘솔의 시간대(Time Slot) 선택기 업데이트
 */
function updateTsdTimeSlots() {
    if (typeof currentEditingGroup === 'undefined' || !currentEditingGroup) return;
    const gid = currentEditingGroup;
    const daySelector = document.getElementById('tsd-day-plan');
    const timeSelector = document.getElementById('tsd-time-slot');
    if (!daySelector || !timeSelector) return;

    const dayIdx = parseInt(daySelector.value);
    
    // 그룹 소속 교차로 중 스케줄이 있는 첫 번째 교차로 기준
    const members = Object.values(STATE.junctions).filter(j => String(j.group) === String(gid));
    if (members.length === 0) return;
    
    // [핵심 수정] 시간(h, m) 정보는 dayPlans가 아닌 schedules 배열에 저장되어 있음
    const referenceJ = members[0];
    const schedArr = (referenceJ.schedules && referenceJ.schedules[dayIdx]) ? referenceJ.schedules[dayIdx] : [];
    
    let html = '';
    schedArr.forEach((p, idx) => {
        // h가 -1이 아니면 유효한 시작 시간이 있는 슬롯임
        if (p.h !== undefined && p.h !== -1) {
            const label = `${String(p.h).padStart(2, '0')}:${String(p.m || 0).padStart(2, '0')}`;
            const selected = (idx === TSD_ENGINE.state.todIdx) ? 'selected' : '';
            html += `<option value="${idx}" ${selected}>${label} (#${idx+1})</option>`;
        }
    });
    
    if (html === '') html = '<option value="0">스케줄 없음</option>';
    timeSelector.innerHTML = html;
}

function renderTimeSpaceDiagram() {
    if (typeof currentEditingGroup === 'undefined' || !currentEditingGroup) {
        TSD_ENGINE.drawMessage("그룹을 먼저 선택하세요.");
        return;
    }

    const gid = String(currentEditingGroup);
    const daySelector = document.getElementById('tsd-day-plan');
    const dayIdx = daySelector ? parseInt(daySelector.value) : 0;

    // [개선] 그룹 또는 일계획이 변경된 경우 데이터 동기화 및 스냅샷 갱신 수행
    if (TSD_ENGINE.state.gid !== gid || TSD_ENGINE.state.lastDayIdx !== dayIdx) {
        
        // 1. 일계획이 바뀐 경우 시간대 목록 갱신 (선택 인덱스 보존 시도)
        const prevTodIdx = TSD_ENGINE.state.todIdx;
        updateTsdTimeSlots();
        
        // 2. 목록 갱신 후, 기존 인덱스가 유효한지 확인하여 재설정
        const timeSelector = document.getElementById('tsd-time-slot');
        if (timeSelector) {
            const options = Array.from(timeSelector.options);
            const hasPrev = options.find(opt => parseInt(opt.value) === prevTodIdx);
            if (hasPrev) {
                timeSelector.value = prevTodIdx;
            } else if (options.length > 0) {
                timeSelector.value = options[0].value;
            }
        }

        // 3. 오프셋 초기화용 스냅샷 갱신 (현재 요일 기준)
        _tsdOffsetSnapshot = {};
        const members = Object.values(STATE.junctions).filter(j => String(j.group) === gid);
        members.forEach(j => {
            if (j.dayPlans && j.dayPlans[dayIdx]) {
                _tsdOffsetSnapshot[j.id] = j.dayPlans[dayIdx].map(p => p.offset || 0);
            }
        });

        // 상태값 저장
        TSD_ENGINE.state.gid = gid;
        TSD_ENGINE.state.lastDayIdx = dayIdx;
    }

    // 엔진 업데이트 및 렌더링
    TSD_ENGINE.update(gid);
}

/**
 * 오프셋 초기화 (RESET 버튼)
 */
function resetTsdOffsets() {
    if (!currentEditingGroup || Object.keys(_tsdOffsetSnapshot).length === 0) {
        window.SigmaUX.toast('초기화할 오프셋 정보가 없습니다. ANALYZE를 먼저 실행하세요.', 'warning', 4200);
        return;
    }
    const dayIdx = STATE.currentGroupDayTypeIdx || 0;
    Object.entries(_tsdOffsetSnapshot).forEach(([jid, offsets]) => {
        const j = STATE.junctions[jid];
        if (!j || !j.dayPlans || !j.dayPlans[dayIdx]) return;
        offsets.forEach((off, pIdx) => {
            if (j.dayPlans[dayIdx][pIdx]) j.dayPlans[dayIdx][pIdx].offset = off;
        });
    });
    if (typeof renderGroupTODTable === 'function') renderGroupTODTable();
    TSD_ENGINE.render();
    console.log('[TSD] 오프셋 초기화 완료');
}

/**
 * 시공도 크게보기 (새 창)
 */
let _tsdPopupWindow = null;

function openTsdPopup() {
    // 이미 열려 있으면 최신 데이터 주입 후 포커스
    if (_tsdPopupWindow && !_tsdPopupWindow.closed) {
        _injectToPopup(_tsdPopupWindow);
        _tsdPopupWindow.focus();
        return;
    }

    const pw = Math.min(screen.width - 40, 1600);
    const ph = Math.min(screen.height - 80, 900);
    const pl = Math.round((screen.width  - pw) / 2);
    const pt = Math.round((screen.height - ph) / 2);

    _tsdPopupWindow = window.open(
        'tsd_popup.html', 'TSD_POPUP',
        `width=${pw},height=${ph},left=${pl},top=${pt},resizable=yes,scrollbars=no`
    );

    if (!_tsdPopupWindow) {
        window.SigmaUX.toast('팝업이 차단되었습니다. 브라우저 팝업 허용 설정을 확인해주세요.', 'error', 4200);
        return;
    }

    // [보안 우회] 직접 함수 호출 대신 localStorage를 통해 데이터 전달 (file:// 프로토콜 대응)
    const cleanMembers = TSD_ENGINE.state.members.map(m => {
        const { marker, ...rest } = m;
        return rest;
    });

    const transferData = {
        gid: TSD_ENGINE.state.gid,
        dayIdx: STATE.currentGroupDayTypeIdx || 0,
        todIdx: TSD_ENGINE.state.todIdx || 0,
        cycle: TSD_ENGINE.state.cycle,
        members: cleanMembers,
        distances: TSD_ENGINE.state.distances,
        totalDist: TSD_ENGINE.state.totalDist,
        travelTimes: TSD_ENGINE.state.travelTimes,
        scaleMode: TSD_ENGINE.state.scaleMode || 'proportional',
        segSpeeds: TSD_ENGINE.state.segSpeeds || [],
        speed: parseFloat(document.getElementById('tsd-speed')?.value) || 50,
        axis: document.querySelector('input[name="tsd-axis"]:checked')?.value || 'ew',
        offsets: _tsdOffsetSnapshot,
        timestamp: Date.now()
    };
    try {
        localStorage.setItem('SIGMA_TSD_TRANSFER', JSON.stringify(transferData));
    } catch(e) { console.error('TSD Data Transfer Failed:', e); }
}

function _injectToPopup(popup) {
    const cleanMembers = TSD_ENGINE.state.members.map(m => {
        const { marker, ...rest } = m; // marker 제외
        return rest;
    });

    const transferData = {
        gid: TSD_ENGINE.state.gid,
        dayIdx: STATE.currentGroupDayTypeIdx || 0,
        todIdx: TSD_ENGINE.state.todIdx || 0,
        cycle: TSD_ENGINE.state.cycle,
        members: cleanMembers,
        distances: TSD_ENGINE.state.distances,
        totalDist: TSD_ENGINE.state.totalDist,
        travelTimes: TSD_ENGINE.state.travelTimes,
        scaleMode: TSD_ENGINE.state.scaleMode || 'proportional',
        segSpeeds: TSD_ENGINE.state.segSpeeds || [],
        speed: parseFloat(document.getElementById('tsd-speed')?.value) || 50,
        axis: document.querySelector('input[name="tsd-axis"]:checked')?.value || 'ew',
        offsets: _tsdOffsetSnapshot,
        timestamp: Date.now()
    };
    try {
        localStorage.setItem('SIGMA_TSD_TRANSFER', JSON.stringify(transferData));
    } catch(e) {
        console.error('[TSD Popup] Data Serialization Failed (possibly circular reference):', e);
    }
}

/** [보안 대응] 팝업창에서 수정한 오프셋을 부모 창의 STATE에 반영하는 리스너 (file:// 대응) */
window.addEventListener('storage', (e) => {
    if (e.key === 'SIGMA_TSD_APPLY' && e.newValue) {
        try {
            const data = JSON.parse(e.newValue);
            const dayIdx = data.dayIdx;
            Object.entries(data.offsets).forEach(([jid, offsets]) => {
                const j = STATE.junctions[jid];
                if (!j || !j.dayPlans || !j.dayPlans[dayIdx]) return;
                offsets.forEach((off, pIdx) => {
                    if (j.dayPlans[dayIdx][pIdx]) j.dayPlans[dayIdx][pIdx].offset = off;
                });
            });
            console.log('[TSD] 팝업으로부터 오프셋 반영 완료');
            if (typeof renderGroupTODTable === 'function') renderGroupTODTable();
            if (typeof TSD_ENGINE !== 'undefined') TSD_ENGINE.render();
        } catch(err) {
            console.error('[TSD Apply Error]', err);
        }
    }
});

// 전역 엔진 및 분석기 클래스 외부 노출 (AI 그룹 리포트 연동용)
if (typeof window !== 'undefined') {
    window.TSDAnalyzer = TSDAnalyzer;
    window.TSDEngine = TSDEngine;

    // [신규] 차량군(Platoon) 주행 애니메이션 재생/정지 토글
    window.toggleTsdPlatoonAnimation = function() {
        if (!TSD_ENGINE) return;
        TSD_ENGINE.togglePlatoonAnimation();
    };

    // [신규] 시뮬레이션 교통량 및 대기행렬 규모 조절 ('low' | 'medium' | 'heavy' | 'congested')
    window.setTsdTrafficVolume = function(vol) {
        if (TSD_ENGINE) {
            TSD_ENGINE.setTrafficVolume(vol);
        } else if (typeof window.STATE !== 'undefined') {
            window.STATE.tsdTrafficVolume = vol;
        }
    };

    // [신규] 스케일 모드 토글 (거리비례 vs 균등간격 모식도)
    window.setTsdScaleMode = function(mode) {
        if (!TSD_ENGINE) return;
        TSD_ENGINE.setScaleMode(mode);
    };

    // [신규] 오프셋 1초/5초 단위 미세조정 스테퍼
    window.stepTsdOffset = function(delta) {
        if (!TSD_ENGINE) return;
        TSD_ENGINE.stepOffset(delta);
    };

    // [신규] 지능형 MaxBand 원클릭 오프셋 자동 최적화
    window.autoOptimizeTsdOffsets = function() {
        if (!TSD_ENGINE) return;
        TSD_ENGINE.autoOptimizeOffsets();
    };

    // [신규] GIS 지도 동기화 호버링 (시공도 -> 지도)
    window.syncTsdHoverToMap = function(jid) {
        if (!STATE || !STATE.junctions) return;
        if (window._tsdLastHoveredMarker) {
            try {
                window._tsdLastHoveredMarker.setStyle({
                    radius: window._tsdLastHoveredMarker._origRadius || 6,
                    color: window._tsdLastHoveredMarker._origColor || '#38bdf8',
                    weight: window._tsdLastHoveredMarker._origWeight || 1.5,
                    fillColor: window._tsdLastHoveredMarker._origFillColor || '#38bdf8'
                });
            } catch(e){}
            window._tsdLastHoveredMarker = null;
        }

        if (!jid) return;
        const j = STATE.junctions[jid];
        if (!j) return;

        const marker = j.marker || (window.markers && window.markers[jid]);
        if (marker && typeof marker.setStyle === 'function') {
            marker._origRadius = marker._origRadius || marker.getRadius?.() || 6;
            marker._origColor = marker.options?.color;
            marker._origWeight = marker.options?.weight;
            marker._origFillColor = marker.options?.fillColor;
            marker.setStyle({
                radius: 11,
                color: '#ffd700',
                weight: 3,
                fillColor: '#ffd700'
            });
            window._tsdLastHoveredMarker = marker;
        }
    };

    // [신규] 지도 클릭 -> 시공도 포커스 하이라이트 (지도 -> 시공도)
    window.highlightTsdJunction = function(jid) {
        if (!TSD_ENGINE) return;
        TSD_ENGINE.state.selectedJid = jid;
        TSD_ENGINE.render();
    };

    // [신규] 고해상도 정규 공학 시공도 도면(PNG) 내보내기
    window.exportTsdEngineeringDiagram = function() {
        if (!TSD_ENGINE) return;
        TSD_ENGINE.exportEngineeringDiagram();
    };
}


