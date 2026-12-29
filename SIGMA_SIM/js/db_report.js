// js/db_report.js
function openDbReportOverlay(jid, mapIdx = 0) {
    const globalState = (typeof window !== 'undefined' && window.STATE) ? window.STATE : (typeof STATE !== 'undefined' ? STATE : null);
    let j = (globalState && globalState.junctions) ? globalState.junctions[jid] : null;
    if (!j && globalState && globalState.junctions) {
        const cleanId = String(jid).replace(/^[A-Za-z0-9]+[-_]/, '');
        for (const k of Object.keys(globalState.junctions)) {
            const cleanK = String(k).replace(/^[A-Za-z0-9]+[-_]/, '');
            if (k === jid || cleanK === cleanId || String(globalState.junctions[k].id) === String(jid)) {
                j = globalState.junctions[k];
                break;
            }
        }
    }
    if (!j) return window.SigmaUX.toast("교차로 데이터를 찾을 수 없습니다.", 'error', 4200);
    
    // 로컬 스토리지 캐시에서 최신 메모/캘린더 복원 연동 (다중 키 보정 검색)
    try {
        const cleanId = String(jid).replace(/^[A-Za-z0-9]+[-_]/, '');
        const candidateKeys = [
            'sigma_junction_notes_' + jid,
            j.id ? 'sigma_junction_notes_' + j.id : null,
            cleanId ? 'sigma_junction_notes_' + cleanId : null,
            (j.id && j.id.includes('-')) ? 'sigma_junction_notes_' + j.id.split('-')[1] : null
        ].filter(Boolean);

        for (const key of candidateKeys) {
            const localRaw = localStorage.getItem(key);
            if (localRaw) {
                const localData = JSON.parse(localRaw);
                if (localData) {
                    if (typeof localData.memo === 'string' && (!j.memo || localData.memo.length > (j.memo || '').length)) {
                        j.memo = localData.memo;
                    }
                    if (Array.isArray(localData.calendarEvents) && (!j.calendarEvents || localData.calendarEvents.length > (j.calendarEvents || []).length)) {
                        j.calendarEvents = localData.calendarEvents;
                    }
                }
            }
        }
    } catch(e) {}

    const escapeHtml = (str) => {
        if (!str) return '';
        return String(str)
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;')
            .replace(/'/g, '&#039;');
    };

    // 종합 메모 텍스트 포맷팅
    const rawMemo = (j.memo || '').trim();
    const memoContentHtml = rawMemo 
        ? escapeHtml(rawMemo) 
        : '<span style="color:#666;">○ 등록된 운영 메모가 없습니다.</span>';

    // 캘린더 일자별 메모 최신순 정렬 및 포맷팅
    const events = Array.isArray(j.calendarEvents) ? [...j.calendarEvents] : [];
    events.sort((a, b) => {
        const dateCmp = (b.date || '').localeCompare(a.date || '');
        if (dateCmp !== 0) return dateCmp;
        return (b.time || '').localeCompare(a.time || '');
    });

    const calendarEventsHtml = events.length > 0 
        ? events.map(ev => {
            const timeStr = ev.time ? ' ' + escapeHtml(ev.time) : '';
            const catStr = ev.category ? '[' + escapeHtml(ev.category) + '] ' : '';
            return '<div style="word-break:break-all; line-height:1.4; margin-bottom:2px;">• <b>' + escapeHtml(ev.date || '') + timeStr + '</b> <span style="color:#0055aa; font-weight:bold;">' + catStr + '</span>' + escapeHtml(ev.content || '') + '</div>';
        }).join('')
        : '<span style="color:#666;">○ 등록된 일자별 캘린더 메모가 없습니다.</span>';
    
    // Create container if not exists
    let container = document.getElementById('db-report-container');
    if (!container) {
        container = document.createElement('div');
        container.id = 'db-report-container';
        document.body.appendChild(container);
    }
    
    // Build Google Maps static iframe or URL
    const lat = j.lat || 37.5665;
    const lng = j.lng || 126.9780;
    const mapHtml = `<div id="db-report-map-mount" style="position:absolute; top:0; left:0; right:0; bottom:0; background:#333;"></div>`;
    
    // TOD Plans
    const plansHTML = [1,2,3,4].map(idx => {
        const todNum = idx + (mapIdx * 5);
        const schedIdx = (idx - 1) + (mapIdx * 5);
        return `
        <div class="db-tod-table">
            <div class="db-tod-title">TOD PLAN ${todNum} ${idx===1?'(평일)':idx===2?'(토요일)':idx===3?'(일요일)':'(특수일)'}</div>
            <table class="db-table db-table-small">
                <thead><tr><th>번호</th><th>시각</th><th>주기</th><th>패턴</th></tr></thead>
                <tbody>
                    ${Array.from({length:16}).map((_, i) => {
                        const plan = (j.schedules && j.schedules[schedIdx] && j.schedules[schedIdx][i]) || null;
                        if (plan && plan.h !== -1) {
                            return `<tr><td>${i+1}</td><td>${String(plan.h).padStart(2,'0')}:${String(plan.m).padStart(2,'0')}</td><td>${plan.cycle}</td><td>${plan.idx}</td></tr>`;
                        } else {
                            return `<tr><td>${i+1}</td><td></td><td></td><td></td></tr>`;
                        }
                    }).join('')}
                </tbody>
            </table>
        </div>
    `}).join('');

    const dayPlans = j.dayPlans || [];
    const sm = (j.signalMaps && j.signalMaps[mapIdx]) ? j.signalMaps[mapIdx] : {};
    
    // Formatting helper
    const fmt = (arr1, arr2) => {
        if(!arr1 || !arr2) return '-<br>-';
        return `${arr1.slice(0,4).map(v=>String(v).padStart(2,'0')).join(':')}<br>${arr2.slice(0,4).map(v=>String(v).padStart(2,'0')).join(':')}`;
    };
    
    // Build HTML
    const html = `
        <div class="db-report-tabs no-print" style="max-width: 900px; margin: 0 auto 10px auto; display: flex; gap: 5px; justify-content: flex-start; background: rgba(0,0,0,0.5); padding: 10px; border-radius: 5px;">
            ${[0,1,2,3,4,5].map(i => {
                const labels = ['일반', '시차1', '시차2', '시차3', '시차4', '시차5'];
                const isExists = j.signalMaps && j.signalMaps[i];
                if (i > 0 && !isExists) return '';
                const bg = i === mapIdx ? '#0078D7' : '#444';
                const color = i === mapIdx ? '#fff' : '#ddd';
                const border = i === mapIdx ? '#0078D7' : '#666';
                return `<button style="background:${bg}; color:${color}; border:1px solid ${border}; border-radius:3px; padding:5px 15px; cursor:pointer; font-size:14px; font-weight:bold;" onclick="openDbReportOverlay('${jid}', ${i})">${labels[i]}</button>`;
            }).join('')}
        </div>
        <div class="db-report-wrapper">
            <div class="db-report-header">
                <h2>표준신호제어기데이터베이스(${j.controller || "알수없음"})</h2>
                <div class="db-report-actions no-print">
                    
                    <button class="btn-primary" onclick="window.print()">PDF로 저장 (Print)</button>
                    <button class="btn-secondary" onclick="closeDbReportOverlay()">닫기</button>
                </div>
            </div>
            
            
            
            <table class="db-table db-table-bordered">
                <tr>
                    <td rowspan="2" style="width:250px; padding:0; position:relative; vertical-align:top; height: 100%; min-height: 250px;">${mapHtml}</td>
                    <th colspan="4">교차로번호: ${jid.replace('L01-','')}</th>
                    <th colspan="4">교차로명: ${j.name || ''}</th>
                </tr>
                <tr>
                    <td colspan="8" style="padding: 0; background: #fff;">
                        <!-- Mount point for Interactive Phase Diagram -->
                        <div id="db-ipd-mount" style="pointer-events: none;"></div>
                    </td>
                </tr>
            </table>
            
            <table class="db-table db-table-bordered" style="margin-top:5px;">
                <tr>
                    <th>주현시</th><th>최소녹색<br>(MIN)</th><th>맵최대녹색<br>(MAP MAX)</th><th>중앙최대녹색<br>(HOST MAX)</th><th>보행녹색</th><th>보행점멸</th><th>황색신호</th><th>전적색신호</th><th>보행전시간</th><th>MDS</th>
                </tr>
                <tr>
                    <td>20:10:10:10<br>20:10:10:10</td>
                    <td>${fmt(sm.pedA, sm.pedB)}</td>
                    <td>100:080:060:050<br>100:080:060:050</td>
                    <td>120:080:070:050<br>120:080:070:050</td>
                    <td>${fmt(sm.pedGreenA, sm.pedGreenB)}</td>
                    <td>${fmt(sm.pedFlashA, sm.pedFlashB)}</td>
                    <td>${fmt(sm.yellowA, sm.yellowB)}</td>
                    <td>${fmt(sm.allredA, sm.allredB)}</td>
                    <td>${fmt(sm.pedDelayA, sm.pedDelayB)}</td>
                    <td>00:00:00:00<br>00:00:00:00</td>
                </tr>
            </table>
            
            <div class="db-tod-flex" style="display:flex; justify-content:space-between; margin-top:5px;">
                ${plansHTML}
                <div class="db-tod-table">
                    <div class="db-tod-title">특수일</div>
                    <table class="db-table db-table-small">
                        <thead><tr><th>번호</th><th style="text-align:left; padding-left:5px;">DAY</th><th>TOD</th></tr></thead>
                        <tbody>
                            ${Array.from({length:16}).map((_, i) => {
                                const holidays = [
                                    {name:"신정", d:"1.1"}, {name:"설날", d:"2.16"}, {name:"설날", d:"2.17"}, {name:"설날", d:"2.18"},
                                    {name:"삼일절", d:"3.1"}, {name:"어린이날", d:"5.5"}, {name:"석가탄신일", d:"5.24"}, {name:"현충일", d:"6.6"},
                                    {name:"광복절", d:"8.15"}, {name:"추석", d:"9.24"}, {name:"추석", d:"9.25"}, {name:"추석", d:"9.26"},
                                    {name:"개천절", d:"10.3"}, {name:"한글날", d:"10.9"}, {name:"성탄절", d:"12.25"}
                                ];
                                const h = holidays[i];
                                if (h) {
                                    return `<tr><td>${i+1}</td><td style="text-align:left; padding-left:5px;">${h.name} ${h.d}</td><td>4</td></tr>`;
                                } else {
                                    return `<tr><td>${i+1}</td><td style="text-align:left; padding-left:5px;"></td><td></td></tr>`;
                                }
                            }).join('')}
                        </tbody>
                    </table>
                </div>
            </div>
            
            <div style="margin-top:5px; display:flex; justify-content:space-between; align-items:stretch;">
                <table class="db-table db-table-bordered" style="width: 59.5%; height:100%;">
                    <tr><th>번호</th><th>주기</th><th>패턴</th><th>연동</th><th>현시값</th></tr>
                    ${(dayPlans[mapIdx * 5] || []).map((tp, rowI) => {
                        const splitsA = tp?.splitA || [0,0,0,0,0,0,0,0];
                        const splitsB = tp?.splitB || [0,0,0,0,0,0,0,0];
                        if (!tp || (splitsA.every(v=>v===0) && splitsB.every(v=>v===0) && tp.cycle === 100)) {
                            return `<tr><td>${rowI+1}</td><td></td><td></td><td></td><td></td></tr>`;
                        }
                        return `
                        <tr>
                            <td style="padding: 4px 0;">${rowI+1}</td>
                            <td style="padding: 4px 0;">${tp.cycle || 0}</td>
                            <td>${rowI+1}</td>
                            <td>${tp.offset || 0}</td>
                            <td>
                                ${splitsA.slice(0,4).map(v=>String(v).padStart(2,'0')).join(':')}<br>
                                ${splitsB.slice(0,4).map(v=>String(v).padStart(2,'0')).join(':')}
                            </td>
                        </tr>
                        `;
                    }).join('')}
                </table>
                <div style="width: 39.25%; border:1px solid #000; padding:6px 8px; font-size:10.5px; box-sizing:border-box; display:flex; flex-direction:column; justify-content:space-between; background:#fff; color:#000;">
                    <!-- 1. 상단: 교차로 종합 메모 영역 -->
                    <div style="flex: 1; padding-bottom: 5px; border-bottom: 1px dashed #777; margin-bottom: 5px; overflow-y: auto; max-height: 140px;">
                        <div style="font-weight: bold; font-size: 11px; margin-bottom: 3px; display: flex; align-items: center; justify-content: space-between; border-bottom: 1px solid #999; padding-bottom: 2px;">
                            <span>📝 참고 / 운영 메모</span>
                            <span style="font-size: 9.5px; color: #555; font-weight: normal;">(상세보기 메모)</span>
                        </div>
                        <div style="font-size: 10px; line-height: 1.45; color: #111; word-break: break-all; white-space: pre-wrap;">${memoContentHtml}</div>
                    </div>

                    <!-- 2. 하단: 캘린더 일자별 메모 영역 -->
                    <div style="flex: 1; overflow-y: auto; max-height: 140px;">
                        <div style="font-weight: bold; font-size: 11px; margin-bottom: 3px; display: flex; align-items: center; justify-content: space-between; border-bottom: 1px solid #999; padding-bottom: 2px;">
                            <span>📅 일자별 점검 및 운영 이력</span>
                            <span style="font-size: 9.5px; color: #555; font-weight: normal;">(캘린더 메모: ${events.length}건)</span>
                        </div>
                        <div style="font-size: 9.5px; line-height: 1.4; color: #111; display: flex; flex-direction: column; gap: 1px;">
                            ${calendarEventsHtml}
                        </div>
                    </div>
                </div>
            </div>
        </div>
    `;
    
    container.innerHTML = html;
    container.style.display = 'block';

    const mapMount = document.getElementById('db-report-map-mount');
    if (mapMount && typeof L !== 'undefined') {
        const miniMap = L.map(mapMount, {
            center: [lat, lng],
            zoom: 17,
            zoomControl: false,
            attributionControl: true,
            dragging: false,
            scrollWheelZoom: false,
            doubleClickZoom: false
        });
        L.tileLayer('https://mt1.google.com/vt/lyrs=s&x={x}&y={y}&z={z}', {
            maxZoom: 22,
            maxNativeZoom: 20,
            attribution: '&copy; Google Maps'
        }).addTo(miniMap);
        L.circleMarker([lat, lng], { color: '#ff4444', radius: 5, fillOpacity: 1, stroke: true, weight: 2, color: '#fff' }).addTo(miniMap);
        setTimeout(() => miniMap.invalidateSize(), 10);
        if (typeof ResizeObserver !== 'undefined') {
            const ro = new ResizeObserver(() => {
                miniMap.invalidateSize();
            });
            ro.observe(mapMount);
        }
    }

    
    // Mount original IPD exactly as-is!
    if (sm && typeof InteractivePhaseDiagram !== 'undefined') {
        const dbIpd = new InteractivePhaseDiagram('db-ipd-mount');
        dbIpd.loadFromSignalMap(sm);
        
        // Remove border for print friendly output
        const mount = document.getElementById('db-ipd-mount');
        if (mount) {
            mount.style.border = 'none';
        }
    }
    
    // Add print styles dynamically
    let style = document.getElementById('db-report-style');
    if (!style) {
        style = document.createElement('style');
        style.id = 'db-report-style';
        style.innerHTML = `
            #db-report-container { border-radius: 0 !important; position: fixed; top: 0; left: 0; width: 100%; height: 100%; background: rgba(0,0,0,0.6); padding: 40px 20px; color: black; z-index: 10000; overflow-y: auto; padding: 20px; box-sizing: border-box;
                font-family: "Malgun Gothic", sans-serif;
            }
            .db-report-wrapper { border-radius: 0 !important; color: #000; max-width: 900px; margin: 0 auto; background: #f0f2f5; padding: 10px; border: 1px solid #ccc; box-shadow: 0 4px 10px rgba(0,0,0,0.1); }
            .db-report-header { display: flex; justify-content: space-between; align-items: flex-end; border-bottom: 2px solid #000; padding-bottom: 3px; margin-bottom: 5px; }
            .db-report-header h2 { margin: 0; font-size: 24px; font-weight: bold; }
            .db-report-sub { text-align: right; margin-top: -25px; margin-bottom: 5px; font-size: 12px; }
            .db-table { border-radius: 0 !important; color: #000; font-weight: 600; width: 100%; border-collapse: collapse; text-align: center; font-size: 11px; line-height: 1.2; }
            .db-table th, .db-table td { color: #000; border: 1px solid #000; padding: 2px; }
            .db-table-small th, .db-table-small td { padding: 2px; font-size: 10.5px; line-height: 1.15; }
            .db-tod-title { text-align: center; font-weight: bold; font-size: 11.5px; margin-bottom: 1px; border: 1px solid #000; border-bottom: none; padding: 1px; }
            .db-tod-table { width: 19%; }
            .btn-primary { background: #3498db; color: white; border: none; padding: 5px 10px; cursor: pointer; border-radius: 0 !important; font-weight:bold; }
            .btn-secondary { background: #95a5a6; color: white; border: none; padding: 5px 10px; cursor: pointer; border-radius: 0 !important; font-weight:bold; }
            
            /* Overrides for IPD inside print view */
            #db-ipd-mount .ipd-grid { background: white !important; border-bottom: none !important; }
            #db-ipd-mount .ipd-header-cell, #db-ipd-mount .ipd-row-label { background: #f0f0f0 !important; color: black !important; border-color: #000 !important; font-size: 12px !important; font-weight: bold !important; }
            #db-ipd-mount .ipd-cell { background: white !important; border-color: #000 !important; }
            #db-ipd-mount .ipd-arrow { stroke: #aaa !important; }
            #db-ipd-mount .ipd-arrow.ipd-active { stroke: #000 !important; }
            #db-ipd-mount .ipd-legend { display: none !important; }
            #db-ipd-mount svg marker polygon { fill: #000 !important; }
            
            @media print {
                @page { margin: 10mm; size: A4 portrait; }
                body * { visibility: hidden; }
                #db-report-container, #db-report-container * { visibility: visible; }
                #db-report-container { background: white !important; border-radius: 0 !important; position: absolute; left: 0; top: 0; padding: 0; margin: 0; overflow: visible; width: 100%; box-shadow: none; border: none; }
                .db-report-wrapper { background: white !important; border-radius: 0 !important; color: #000; padding: 0; margin: 0; max-width: 100%; border: none; box-shadow: none; }
                .no-print { display: none !important; }
            }
        `;
        document.head.appendChild(style);
    }
}

function closeDbReportOverlay() {
    const container = document.getElementById('db-report-container');
    if (container) container.style.display = 'none';
}
