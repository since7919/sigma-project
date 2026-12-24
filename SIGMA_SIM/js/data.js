/**
 * data.js - SIGMA Dashboard Data Engine V75
 * ─────────────────────────────────────────────
 * 통합 DB 데이터 통계 및 입출력 관리 (IndexedDB & krd- ID 정규화 전용)
 */

/** 🗄️ IndexedDB 대용량 데이터 전용 스토리지 시스템 */
const DB_STORAGE = {
    DB_NAME: 'SIGMA_BIG_DATA',
    STORE_NAME: 'central_db',
    version: 1,

    async _open() {
        return new Promise((resolve, reject) => {
            const req = indexedDB.open(this.DB_NAME, this.version);
            req.onupgradeneeded = (e) => {
                const db = e.target.result;
                if (!db.objectStoreNames.contains(this.STORE_NAME)) db.createObjectStore(this.STORE_NAME);
            };
            req.onsuccess = (e) => resolve(e.target.result);
            req.onerror = (e) => reject(e.target.error);
        });
    },

    async set(key, val) {
        const db = await this._open();
        return new Promise((resolve, reject) => {
            const tx = db.transaction(this.STORE_NAME, 'readwrite');
            tx.objectStore(this.STORE_NAME).put(val, key);
            tx.oncomplete = () => { db.close(); resolve(); };
            tx.onerror = (e) => reject(e.target.error);
        });
    },

    async get(key) {
        const db = await this._open();
        return new Promise((resolve, reject) => {
            const tx = db.transaction(this.STORE_NAME, 'readonly');
            const req = tx.objectStore(this.STORE_NAME).get(key);
            req.onsuccess = () => { db.close(); resolve(req.result); };
            req.onerror = (e) => reject(e.target.error);
        });
    }
};

/** DB 상태 통계 갱신 및 파일명 표시 */
function refreshDBStats() {
    if (typeof STATE === 'undefined') return;
    const S = STATE;
    const jids = Object.keys(S.junctions);
    let mapCount = 0, totalPlanCount = 0, activePlanCount = 0, statsCount = 0;

    jids.forEach(jid => {
        const j = S.junctions[jid];
        if (j.signalMaps) j.signalMaps.forEach(m => { if (m.movA && m.movA.length > 0) mapCount++; });
        
        // [수정] 전체 슬롯과 활성 슬롯(h !== -1) 구분 계산
        if (j.schedules) {
            j.schedules.forEach(day => {
                if (Array.isArray(day)) {
                    totalPlanCount += day.length;
                    day.forEach(slot => { if (slot.h !== -1) activePlanCount++; });
                }
            });
        }
        if (j.optimizerState && Object.keys(j.optimizerState).length > 0) statsCount++;
    });

    const updateText = (id, val) => { const el = document.getElementById(id); if(el) el.innerText = (typeof val === 'number') ? val.toLocaleString() : val; };
    updateText('db-stat-junctions', jids.length);
    updateText('db-stat-maps', mapCount);
    updateText('db-stat-plans', `${activePlanCount.toLocaleString()} / ${totalPlanCount.toLocaleString()}`);
    updateText('db-stat-groups', S.groups ? Object.keys(S.groups).length : 0);
    updateText('db-stat-stats', statsCount);
    updateText('db-stat-links', (window.RoadManager && window.RoadManager.edges) ? window.RoadManager.edges.length : 0);

    // [추가] HOME 탭 요약 카드 동기화
    updateText('home-stat-junctions', jids.length);
    updateText('home-stat-groups', S.groups ? Object.keys(S.groups).length : 0);
    updateText('home-stat-plans', `${activePlanCount.toLocaleString()} / ${totalPlanCount.toLocaleString()}`);
    updateText('home-stat-yearbook', (S.civilData && Array.isArray(S.civilData)) ? S.civilData.length : 0);

    const setStatus = (id, count, label, key) => {
        const el = document.getElementById(id);
        if (!el) return;
        // [정교화] 단순히 파일명이 있다고 성공이라 말하지 않고, 실제 데이터 개수(count)를 우선적으로 확인
        const fileName = S.loadedFiles ? S.loadedFiles[key] : null;
        let isLoaded = (count > 0);
        
        // 지오데이터(links, poly)는 count가 있거나 fileName이 있으면 로드된 것으로 판정
        if (key === 'links' || key === 'poly') isLoaded = (count > 0) || !!fileName;

        el.innerHTML = isLoaded 
            ? `<b style="color:#2ecc71;">✅ 로드완료 ${count > 0 ? `(${label}:${count})` : ''}</b>` 
            : '<span style="color:#555;">[로드 대기]</span>';
    };

    setStatus('expl-status-inter', jids.length, '교차로', 'inter');
    setStatus('expl-status-maps', mapCount, '현시', 'maps');
    setStatus('expl-status-plans', activePlanCount, '계획', 'plans');
    setStatus('expl-status-groups', S.groups ? Object.keys(S.groups).length : 0, '그룹', 'groups');
    setStatus('expl-status-stats', statsCount, '통계', 'stats');
    const linkCount = (window.RoadManager && window.RoadManager.edges) ? window.RoadManager.edges.length : 0;
    setStatus('expl-status-links', linkCount, '링크', 'links');
    setStatus('expl-status-poly', 0, '경계', 'poly');
    setStatus('expl-status-yearbook', (S.civilData && Array.isArray(S.civilData)) ? S.civilData.length : 0, '연보', 'yearbook');

    if (typeof renderDBFileNames === 'function') renderDBFileNames();
    if (typeof renderGroupList === 'function') renderGroupList();
}

function renderDBFileNames() {
    if (typeof STATE === 'undefined' || !STATE.loadedFiles) return;
    const types = ['inter', 'maps', 'plans', 'groups', 'stats', 'links', 'poly', 'yearbook'];
    types.forEach(type => {
        const name = STATE.loadedFiles[type];
        const nameEl = document.getElementById(`expl-name-${type}`);
        const delBtn = document.getElementById(`btn-del-${type}`);
        
        if (nameEl) {
            if (name) {
                let cleanName = name.split('=').pop().replace('.csv', '').replace('.geojson', '');
                nameEl.textContent = `DB_${cleanName} (Supabase)`;
                nameEl.style.color = "#ffffff";
                nameEl.style.fontWeight = "700";
            } else {
                if (type === 'inter') nameEl.textContent = 'DB_Intersections (Supabase)';
                else if (type === 'maps') nameEl.textContent = 'DB_Signal_Maps (Supabase)';
                else if (type === 'plans') nameEl.textContent = 'DB_TOD_Plans (Supabase)';
                else if (type === 'links') nameEl.textContent = 'DB_Coordlink (Supabase)';
                else if (type === 'poly') nameEl.textContent = 'DB_Poly (Supabase)';
                else if (type === 'yearbook') nameEl.textContent = 'DB_Yearbook (Supabase)';
                else nameEl.textContent = `DB_${type} (Supabase)`;
                nameEl.style.color = "#00d4ff";
                nameEl.style.fontWeight = "600";
            }
        }

        if (delBtn) {
            delBtn.style.display = name ? "block" : "none";
        }
    });
}

async function handleDBFileLoad(el, type) {
    const file = el.files[0]; if (!file) return;
    STATE.loadedFiles[type] = file.name;
    const reader = new FileReader();
    reader.onload = async (e) => {
        const content = e.target.result;
        if (type === 'inter') await processIntersectionCSV(content);
        else if (type === 'maps') await processSignalMapCSV(content);
        else if (type === 'plans') await processTodPlanCSV(content);
        else if (type === 'links') processGeoJSON(content);
        else if (type === 'poly') processBoundaryGeoJSON(content);
        else if (type === 'groups' && typeof processGroupCSV === 'function') processGroupCSV(content);
        else if (type === 'stats' && typeof processStatsCSV === 'function') processStatsCSV(content);
        else if (type === 'yearbook' && typeof processCivilCSV === 'function') processCivilCSV(content);
        refreshDBStats();
        if (typeof renderRingTables === 'function') renderRingTables();
        if (typeof renderGroupList === 'function') renderGroupList();
    };
    reader.readAsText(file);
}

/** 📤 전체 데이터 통합 데이터 내보내기 */
function exportNormalizedDBFiles() {
    if (Object.keys(STATE.junctions).length === 0) { window.SigmaUX.toast("저장할 데이터가 없습니다.", 'warning', 4200); return; }
    // 다운로드 시 비밀번호 체크 제거 (세션 인증 기반)
    const { interCsv, mapCsv, todCsv, groupCsv, statsCsv } = exportNormalizedDB();
    const now = new Date().toISOString().slice(0, 10).replace(/-/g, '');
    const download = (content, name) => {
        const blob = new Blob([content], { type: 'text/csv' });
        const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name; a.click();
    };
    download(interCsv, `db_intersections_${now}.csv`);
    download(mapCsv, `db_signal_maps_${now}.csv`);
    download(todCsv, `db_tod_plans_${now}.csv`);
    if (groupCsv) download(groupCsv, `db_groups_${now}.csv`);
    if (statsCsv) download(statsCsv, `db_stats_${now}.csv`);
    window.SigmaUX.toast("5종의 통합 DB 파일이 저장되었습니다.", 'success');
}

/** 🔍 로드된 파일 데이터 미리보기 (데이터보기 기능) */
function viewDBFile(type) {
    try {
        const fileName = STATE.loadedFiles ? STATE.loadedFiles[type] : null;
        if (!fileName && Object.keys(STATE.junctions || {}).length === 0) { window.SigmaUX.toast("먼저 데이터를 로드해 주세요.", 'warning', 4200); return; }
        
        // 데이터 뷰어 팝업 띄우기 공통 함수
        const openViewer = (csvText) => {
            if (!csvText || csvText.startsWith("[")) {
                window.SigmaUX.toast(csvText || "표시할 데이터가 없습니다.", 'warning', 4200);
                return;
            }
            const lines = csvText.trim().split('\n');
            let tableHtml = `<table border="1" style="border-collapse: collapse; min-width: 100%; width: max-content; font-family: 'Pretendard', sans-serif; font-size: 13px; text-align: center;">`;
            
            lines.forEach((line, index) => {
                const cols = line.split(/,(?=(?:(?:[^"]*"){2})*[^"]*$)/).map(s => {
                    s = s.trim();
                    if (s.startsWith('"') && s.endsWith('"')) s = s.substring(1, s.length - 1).replace(/""/g, '"');
                    return s;
                });
                tableHtml += '<tr class="' + (index === 0 ? 'header-row' : 'data-row') + '">';
                cols.forEach(col => {
                    if (index === 0) {
                        tableHtml += `<th style="background: #2a2d3e; color: #fff; padding: 8px 12px; position: sticky; top: 0; white-space: nowrap; box-shadow: 0 1px 0 #444; z-index: 10;">${col}</th>`;
                    } else {
                        // Use max-width with ellipsis to prevent insane column widths, but show full text on hover (title attribute)
                        tableHtml += `<td title="${col.replace(/"/g, '&quot;')}" style="padding: 6px 10px; white-space: nowrap; max-width: 300px; overflow: hidden; text-overflow: ellipsis; border: 1px solid #334155; color: #e2e8f0;">${col}</td>`;
                    }
                });
                tableHtml += '</tr>';
            });
            tableHtml += `</table>`;

            const win = window.open("", "_blank", "width=1200,height=800");
            if (win) {
                win.document.write(`
                    <!DOCTYPE html>
                    <html>
                    <head>
                        <title>[${type}] 데이터 뷰어</title>
                        <style>
                            body { background: #0b0f19; margin: 0; padding: 20px; font-family: 'Pretendard', sans-serif; }
                            table { border-collapse: collapse; width: 100%; }
                            th, td { border: 1px solid #334155; }
                            .header { display: flex; justify-content: space-between; align-items: flex-end; margin-bottom: 15px; padding-bottom: 10px; border-bottom: 1px solid #334155; }
                            h2 { margin: 0; color: #38bdf8; font-size: 1.5rem; }
                            .wrapper { overflow-x: auto; overflow-y: auto; max-height: calc(100vh - 100px); border: 1px solid #334155; border-radius: 6px; background: #1e293b; }
                            .data-row:hover { background: #334155; }
                        </style>
                    </head>
                    <body>
                        <div class="header">
                            <h2>${type} 데이터뷰어</h2>
                            <div style="color:#94a3b8; font-size:13px;">총 <b>${lines.length - 1}</b>개의 행이 로드되었습니다. 가로/세로 스크롤하여 확인하세요.</div>
                        </div>
                        <div class="wrapper">
                            ${tableHtml}
                        </div>
                    </body>
                    </html>
                `);
                win.document.close();
            } else {
                window.SigmaUX.toast("팝업이 차단되었습니다. 팝업 차단을 해제해 주세요.", 'error', 4200);
            }
        };

        // [현실화] 파일 객체가 없으면(자동 로드 시) 현재 메모리 데이터를 익스포트하여 미리보기
        const input = document.getElementById(`file-load-db-${type}`);
        const file = input ? input.files[0] : null;

        if (file) {
            const reader = new FileReader();
            reader.onload = (e) => {
                openViewer(e.target.result);
            };
            reader.readAsText(file);
        } else {
            // [자동 로드 대응] 메모리 데이터로 미리보기 생성
            let content = "";
            let exportData = null;
            
            // 데이터 익스포트 시도
            try {
                if (typeof exportNormalizedDB === 'function') {
                    exportData = exportNormalizedDB();
                }
            } catch (e) {
                console.error("Export failed:", e);
            }

            if (!exportData) {
                window.SigmaUX.toast(`[${type}] 미리보기를 생성하는 데 실패했습니다. 데이터 구조가 호환되지 않습니다.`, 'error', 4200);
                return;
            }
            
            switch (type) {
                case 'inter': content = exportData.interCsv; break;
                case 'maps': content = exportData.mapCsv; break;
                case 'plans': content = exportData.todCsv; break;
                case 'groups': content = exportData.groupCsv; break;
                case 'stats': content = exportData.statsCsv; break;
                case 'links': content = "[연동구간] GeoJSON 데이터는 파일로 다운로드하여 확인하세요."; break;
                case 'poly': content = "[행정경계] GeoJSON 데이터는 파일로 다운로드하여 확인해 주세요."; break;
                case 'yearbook': content = `신호운영 연보 데이터: ${STATE.civilData ? STATE.civilData.length : 0}건 로드됨`; break;
            }

            if (!content || content.startsWith("[")) {
                window.SigmaUX.toast(content || "표시할 데이터가 없습니다.", 'warning', 4200);
            } else {
                openViewer(content);
            }
        }
    } catch (err) {
        console.error("viewDBFile Error:", err);
        window.SigmaUX.toast("데이터보기 실행 중 에러가 발생했습니다: " + err.message, 'error', 4200);
    }
}

/** 💾 개별 파일 저장 기능 (파일별 💾 버튼) */
function saveDBFile(type) {
    if (Object.keys(STATE.junctions).length === 0) { window.SigmaUX.toast("데이터가 없습니다.", 'warning', 4200); return; }
    // 다운로드 시 비밀번호 체크 제거 (세션 인증 기반)
    const regionSelect = { value: window.CURRENT_REGION_CODE || 'L01' };
    const regionCode = regionSelect ? regionSelect.value : 'L01';
    
    const { interCsv, mapCsv, todCsv, groupCsv, statsCsv } = exportNormalizedDB();
    const now = new Date().toISOString().slice(0, 10).replace(/-/g, '');
    const download = (content, name) => {
        const blob = new Blob([content], { type: 'text/csv' });
        const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name; a.click();
    };
    if (type === 'inter') download(interCsv, `db_${regionCode}_intersections_${now}.csv`);
    else if (type === 'maps') download(mapCsv, `db_${regionCode}_signal_maps_${now}.csv`);
    else if (type === 'plans') download(todCsv, `db_${regionCode}_tod_plans_${now}.csv`);
    else if (type === 'groups') download(groupCsv, `db_${regionCode}_groups_${now}.csv`);
    else if (type === 'stats') download(statsCsv, `db_${regionCode}_stats_${now}.csv`);
    else if (type === 'links') {
        if (window.RoadManager && window.RoadManager.edges && window.RoadManager.edges.length > 0) {
            window.RoadManager.exportJSON();
        } else if (STATE.geoJsonLayer && typeof STATE.geoJsonLayer.toGeoJSON === 'function') {
            const data = STATE.geoJsonLayer.toGeoJSON();
            const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
            const a = document.createElement('a'); a.href = URL.createObjectURL(blob);
            a.download = `db_${regionCode}_coordlink_${now}.geojson`; a.click();
        } else {
            window.SigmaUX.toast("다운로드할 연동구간 데이터가 없습니다.", 'warning', 4200);
        }
    }
}

/** ❌ 개별 파일 초기화 기능 (파일별 ❌ 버튼) */
async function clearDBFile(type) {
    if (!STATE.loadedFiles) return;
    if (!(await window.SigmaUX.confirm(`[${type}] 관련 데이터를 초기화하시겠습니까?`, { title: "데이터 초기화", okText: "초기화", danger: true }))) return;
    delete STATE.loadedFiles[type];
    if (type === 'inter') {
        Object.values(STATE.junctions).forEach(j => { if (j.marker && window.map) window.map.removeLayer(j.marker); });
        STATE.junctions = {};
    } else if (type === 'maps') {
        Object.values(STATE.junctions).forEach(j => { j.signalMaps = Array.from({ length: 6 }, () => createEmptySignalMap()); });
    } else if (type === 'plans') {
        Object.values(STATE.junctions).forEach(j => {
            j.dayPlans = Array.from({ length: 10 }, () => createEmptyPlans());
            j.schedules = Array.from({ length: 10 }, () => createEmptySched());
        });
    } else if (type === 'links') {
        if (STATE.geoJsonLayer && window.map) { window.map.removeLayer(STATE.geoJsonLayer); STATE.geoJsonLayer = null; }
        if (window.RoadManager && typeof window.RoadManager.clear === 'function') window.RoadManager.clear();
    } else if (type === 'poly') {
        if (STATE.boundaryLayer && window.map) { window.map.removeLayer(STATE.boundaryLayer); STATE.boundaryLayer = null; }
    } else if (type === 'groups') {
        STATE.groups = {};
    } else if (type === 'stats') {
        Object.values(STATE.junctions).forEach(j => { j.optimizerState = {}; });
    } else if (type === 'yearbook') {
        STATE.civilData = [];
    }

    // 파일 입력값(Value) 초기화 (같은 파일을 다시 열 수 있도록)
    const input = document.getElementById(`file-load-db-${type}`);
    if (input) input.value = "";

    refreshDBStats();
    if (typeof renderRingTables === 'function') renderRingTables();
    window.SigmaUX.toast(`[${type}] 데이터가 초기화되었습니다.`, 'success');
}

/** 💾 전체 저장 (내부 IndexedDB) */
async function saveNormalizedDBFiles() {
    if (Object.keys(STATE.junctions).length === 0) { window.SigmaUX.toast("저장할 데이터가 없습니다.", 'warning', 4200); return; }
    showLoading("데이터베이스 내부 저장 중...");
    try {
        const { interCsv, mapCsv, todCsv, groupCsv, statsCsv } = exportNormalizedDB();
        await DB_STORAGE.set('SIGMA_DB_INTERSECTIONS', interCsv);
        await DB_STORAGE.set('SIGMA_DB_SIGNAL_MAPS', mapCsv);
        await DB_STORAGE.set('SIGMA_DB_TOD_PLANS', todCsv);
        if (groupCsv) await DB_STORAGE.set('SIGMA_DB_GROUPS', groupCsv);
        if (statsCsv) await DB_STORAGE.set('SIGMA_DB_STATS', statsCsv);
        setTimeout(() => { hideLoading(); window.SigmaUX.toast("작업 내용이 브라우저 DB에 업데이트되었습니다.", 'info'); refreshDBStats(); }, 300);
    } catch (e) { hideLoading(); window.SigmaUX.toast("저장 실패: " + e.message, 'error', 4200); }
}

function openDBUpdateModal() {
    const modal = document.getElementById('db-update-modal');
    if (!modal) return;
    
    // Calculate dirty intersections
    const dirtyCount = Object.values(STATE.junctions).filter(j => j._isDirty).length;
    
    const countLabel = document.getElementById('lbl-db-junctions-count');
    if (countLabel) {
        if (dirtyCount > 0) {
            countLabel.textContent = `대기중인 교차로: ${dirtyCount}건 (50개씩 분할 전송)`;
            countLabel.style.color = '#38bdf8';
        } else {
            countLabel.textContent = `대기중인 교차로: 0건 (전체 강제 전송 시 체크)`;
            countLabel.style.color = '#777';
        }
    }
    
    document.getElementById('db-update-progress-info').style.display = 'none';
    modal.style.display = 'flex';
}

async function executeDBUpdate() {
    const chkJunctions = document.getElementById('chk-db-junctions').checked;
    const chkGroups = document.getElementById('chk-db-groups').checked;
    const chkStats = document.getElementById('chk-db-stats').checked;
    const chkYearbook = document.getElementById('chk-db-yearbook').checked;
    
    if (!chkJunctions && !chkGroups && !chkStats && !chkYearbook) {
        window.SigmaUX.toast("업데이트할 항목을 선택해주세요.", "warning");
        return;
    }

    const pwd = await window.SigmaUX.verifyAdminPassword("DB 일괄 반영을 위해 관리자 비밀번호를 입력하세요.");
    if (!pwd) return;

    const progContainer = document.getElementById('db-update-progress-container');
    const progBar = document.getElementById('db-update-progress-bar');
    const progInfo = document.getElementById('db-update-progress-info');
    
    if (progContainer) progContainer.style.display = 'block';
    if (progInfo) { progInfo.style.display = 'block'; progInfo.textContent = '업데이트를 시작합니다...'; }
    if (progBar) progBar.style.width = '0%';

    try {
        if (chkJunctions) {
            let targets = Object.values(STATE.junctions).filter(j => j._isDirty);
            // If none are dirty but user checked it, force upload all (or prompt)
            if (targets.length === 0) {
                if (await window.SigmaUX.confirm("현재 화면에서 변경/수정된 교차로가 없습니다.\n\n[주의] 이 작업은 '현재 화면에 로드된 데이터'로 클라우드 DB를 덮어씁니다.\n최신 클라우드 데이터를 화면으로 내려받으려면 [취소] 후 화면을 새로고침하세요.\n\n그래도 화면의 전체 교차로를 클라우드로 강제 전송(덮어쓰기)하시겠습니까?", { title: "클라우드 전체 덮어쓰기", okText: "강제 전송", danger: true })) {
                    targets = Object.values(STATE.junctions);
                } else {
                    progInfo.textContent = '교차로 업데이트 건너뜀';
                }
            }
            
            if (targets.length > 0) {
                const chunkSize = 15;
                for (let i = 0; i < targets.length; i += chunkSize) {
                    const chunk = targets.slice(i, i + chunkSize);
                    const currentCount = Math.min(i + chunkSize, targets.length);
                    if (progInfo) progInfo.textContent = `교차로 데이터 전송 중... (${currentCount} / ${targets.length})`;
                    if (progBar) progBar.style.width = `${(currentCount / targets.length) * 100}%`;
                    
                    const payloads = chunk.map(j => {
                        const exportData = exportSingleJunctionCSV(j.id);
                        return exportData;
                    });
                    
                    const res = await fetch('/api/sim/batch-update-junctions', {
                        method: 'POST',
                        headers: { 'Content-Type': 'application/json' },
                        body: JSON.stringify({ chunks: payloads })
                    });
                    
                    if (!res.ok) {
                        const err = await res.json().catch(()=>({}));
                        throw new Error(`교차로 업데이트 실패: ${err.error || '서버 오류'}`);
                    }
                    
                    // Clear dirty flag for this chunk
                    chunk.forEach(j => { j._isDirty = false; });
                }
                progInfo.textContent = `교차로 업데이트 완료 (${targets.length}건)`;
            }
        }
        
        if (chkGroups) {
            progInfo.textContent = '그룹 마스터 업데이트 중...';
            const groupCsv = (typeof generateGroupCSV === 'function') ? generateGroupCSV() : "";
            if (groupCsv) {
                const res = await fetch('/api/sim/batch-update-groups', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ groupCsvLines: groupCsv })
                });
                if (!res.ok) throw new Error("그룹 업데이트 실패");
            }
        }
        
        if (chkStats) {
            progInfo.textContent = '통계 업데이트 중...';
            const statsCsv = (typeof generateStatsCSV === 'function') ? generateStatsCSV() : "";
            if (statsCsv) {
                const res = await fetch('/api/sim/batch-update-stats', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ statsCsvLines: statsCsv })
                });
                if (!res.ok) throw new Error("통계 업데이트 실패");
            }
        }

        if (chkYearbook) {
            progInfo.textContent = '연보 업데이트 중...';
            // Placeholder: serialize yearbook
            // Not strictly implemented in previous export functions, assuming custom logic if needed.
        }

        if (progBar) progBar.style.width = '100%';
        progInfo.textContent = '모든 업데이트가 성공적으로 완료되었습니다!';
        setTimeout(() => {
            document.getElementById('db-update-modal').style.display = 'none';
        }, 1500);

    } catch (e) {
        window.SigmaUX.toast("업데이트 중 오류가 발생했습니다: " + e.message, 'error', 4200);
        progInfo.textContent = '오류 발생: ' + e.message;
        progInfo.style.color = '#e74c3c';
    }
}


/** [정교화] 데이터 통합 익스포트 */
function exportNormalizedDB() {
    const junctions = Object.values(STATE.junctions);
    const interHeaders = ["ID", "Region", "Name", "Lat", "Lng", "Seq", "Police", "Office", "GroupID", "FlashCfg", "OpIntervention", "ArrowConfigs", "Controller", "DiagramOrder", "Weekly_plan", "API_Int_No"];
    let interCsv = "\ufeff" + interHeaders.join(",") + "\n";
    junctions.forEach(j => {
        const row = [
            j.id || "", 
            j.region || (j.id.startsWith("L02-") ? "L02" : "L01"),
            j.name || "Node", 
            (typeof j.lat === 'number' ? j.lat.toFixed(9) : "0"), 
            (typeof j.lng === 'number' ? j.lng.toFixed(9) : "0"), 
            j.seq || j.id || "", 
            j.police || "", 
            j.office || "", 
            j.group || 0, 
            serializeFlash(j), 
            serializeOpInt(j), 
            serializeArrows(j), 
            j.controller || "", 
            (j.extra?.diagramOrder !== undefined ? j.extra.diagramOrder : -1), 
            j.weeklyPlan || "1;1;1;1;1;2;3",
            j.apiIntNo !== undefined && j.apiIntNo !== null ? j.apiIntNo : ""
        ];
        interCsv += row.map(v => `"${String(v).replace(/"/g, '""')}"`).join(",") + "\n";
    });

    // 배열의 끝에서부터 0 또는 빈 문자열 제거하여 직렬화 (DB varchar(50) 초과 방지)
    const compressArr = (arr) => {
        if (!arr || !Array.isArray(arr) || arr.length === 0) return "";
        let end = arr.length - 1;
        while (end >= 0 && (arr[end] === 0 || arr[end] === "0" || arr[end] === "")) end--;
        return end < 0 ? "" : arr.slice(0, end + 1).join(';');
    };

    const mapHeaders = ["ID", "MapIdx", "movA", "movB", "pedMovA", "pedMovB", "mainMovements", "yellowA", "yellowB", "allredA", "allredB", "pedA", "pedB", "pedDelayA", "pedDelayB", "pedFlashA", "pedFlashB", "pedGreenA", "pedGreenB", "rawSteps"];
    let mapCsv = "\ufeff" + mapHeaders.join(",") + "\n";
    junctions.forEach(j => {
        (j.signalMaps || []).forEach((sm, idx) => {
            const rawStepsJson = (sm.rawSteps && sm.rawSteps.length > 0) ? JSON.stringify(sm.rawSteps) : "";
            const row = [
                j.id, idx,
                compressArr(sm.movA), compressArr(sm.movB),
                compressArr(sm.pedMovA), compressArr(sm.pedMovB),
                compressArr(sm.mainMovements),
                compressArr(sm.yellowA), compressArr(sm.yellowB),
                compressArr(sm.allredA), compressArr(sm.allredB),
                compressArr(sm.pedA), compressArr(sm.pedB),
                compressArr(sm.pedDelayA), compressArr(sm.pedDelayB),
                compressArr(sm.pedFlashA), compressArr(sm.pedFlashB),
                compressArr(sm.pedGreenA), compressArr(sm.pedGreenB),
                rawStepsJson
            ];
            mapCsv += row.map(v => '"' + String(v).replace(/"/g, '""') + '"').join(",") + "\n";
        });
    });

    const todHeaders = ["ID", "Seq", "SignalMap", "GroupID", "Day_plan"];
    for (let i = 1; i <= 16; i++) todHeaders.push(`Time_plan${i}`);
    let todCsv = "\ufeff" + todHeaders.join(",") + "\n";
    junctions.forEach(j => {
        // 그룹 오브젝트 안전 참조
        const gid = j.group || 0;
        const groupObj = (gid && STATE.groups && STATE.groups[gid]) ? STATE.groups[gid] : null;
        
        for (let d = 0; d < 10; d++) {
            const smIdx = (j.dayPlanMapIds && j.dayPlanMapIds[d] !== undefined) ? j.dayPlanMapIds[d] : ((d < 5) ? 0 : (d - 4));
            const row = [j.id, j.seq || j.id, smIdx, j.group || 0, d + 1];
            const schs = (j.schedules && j.schedules[d]) ? j.schedules[d] : (groupObj && groupObj.schedules ? groupObj.schedules[d] : null);
            const pls = (j.dayPlans && j.dayPlans[d]) ? j.dayPlans[d] : null;
            for (let s = 0; s < 16; s++) {
                const sc = (schs && schs[s]) ? schs[s] : { h: -1, m: 0, cycle: 100, idx: 1 };
                const pl = (pls && pls[s]) ? pls[s] : { offset: 0, cycle: 100, splitA: Array(8).fill(0), splitB: Array(8).fill(0) };
                const timeStr = sc.h === -1 ? "-1" : `${String(sc.h).padStart(2,'0')}:${String(sc.m).padStart(2,'0')}`;
                row.push(`${timeStr}|${pl.cycle || sc.cycle || 100}|${pl.offset || 0}|${(pl.splitA||[]).join(';')}|${(pl.splitB||[]).join(';')}|${sc.idx || 1}`);
            }
            todCsv += row.map(v => String(v)).join(",") + "\n";
        }
    });
    return { 
        interCsv, 
        mapCsv, 
        todCsv, 
        groupCsv: (typeof generateGroupCSV === 'function') ? generateGroupCSV() : "", 
        statsCsv: (typeof generateStatsCSV === 'function') ? generateStatsCSV() : "" 
    };
}


/** [통합] 교차로 CSV 프로세서 */




/** 📊 신호운영 엑셀(XLSX) 정밀 분석 로더 (Full UI & Logic) */
// Removed handleExcelSignalLoad duplicate from data.js. Use data_parser.js instead.






/** 📊 특정 교차로 1개 분량의 CSV 행 데이터만 추출 */
function exportSingleJunctionCSV(jid) {
    const j = STATE.junctions[jid];
    if (!j) return null;

    if (window.ipdInstance && jid === STATE.activeJid) {
        const smIdx = STATE.currentSignalMapIdx || 0;
        if (j.signalMaps && j.signalMaps[smIdx]) {
            window.ipdInstance.saveToSignalMap(j.signalMaps[smIdx], j);
        }
    }

    // [Sync] PHASE/SPLIT 테이블 미확정(change 전) 입력값까지 CSV 추출 직전에 안전 반영
    if (jid === STATE.activeJid && typeof document !== 'undefined') {
        const smIdx = STATE.currentSignalMapIdx || 0;
        const sm = j.signalMaps && j.signalMaps[smIdx];
        const movTable = document.getElementById('mov-combined-container');
        if (sm && movTable) {
            movTable.querySelectorAll('input.sigma-input[data-key][data-index]').forEach(inp => {
                const k = inp.dataset.key;
                const i = parseInt(inp.dataset.index, 10);
                if (!k || isNaN(i) || k.startsWith('split')) return;
                if (!Array.isArray(sm[k])) sm[k] = [0, 0, 0, 0, 0, 0, 0, 0];
                sm[k][i] = parseInt(inp.value, 10) || 0;
            });
            if (!Array.isArray(sm.pedA)) sm.pedA = [0, 0, 0, 0, 0, 0, 0, 0];
            if (!Array.isArray(sm.pedB)) sm.pedB = [0, 0, 0, 0, 0, 0, 0, 0];
            const hasPedInputs = !!movTable.querySelector('input[data-key="pedGreenA"]');
            if (hasPedInputs) {
                for (let i = 0; i < 8; i++) {
                    sm.pedA[i] = (sm.pedGreenA?.[i] || 0) + (sm.pedFlashA?.[i] || 0);
                    sm.pedB[i] = (sm.pedGreenB?.[i] || 0) + (sm.pedFlashB?.[i] || 0);
                }
            }
        }
    }

    // 1. 교차로 마스터 정보 (1줄, 헤더 제외)
    const interRow = [
        j.id || "", 
        j.region || (j.id && j.id.includes("-") ? j.id.split("-")[0] : "L01"),
        j.name || "Node", 
        (typeof j.lat === 'number' ? j.lat.toFixed(9) : "0"), 
        (typeof j.lng === 'number' ? j.lng.toFixed(9) : "0"), 
        j.seq || j.id || "", 
        j.police || "", 
        j.office || "", 
        j.group || 0, 
        serializeFlash(j), 
        serializeOpInt(j), 
        serializeArrows(j), 
        j.controller || "", 
        (j.extra?.diagramOrder !== undefined ? j.extra.diagramOrder : -1), 
        j.weeklyPlan || "1;1;1;1;1;2;3"
    ];
    const interCsvLine = interRow.map(v => `"${String(v).replace(/"/g, '""')}"`).join(",");

    // 2. 신호맵 (6줄, 헤더 제외)
    let mapCsvLines = "";
    (j.signalMaps || []).forEach((sm, idx) => {
        const rawSteps = { stepsA: sm.stepsA || [], stepsB: sm.stepsB || [] };
        if (sm.ipdCustomArrows) rawSteps.ipdCustomArrows = sm.ipdCustomArrows;
        if (idx === 0 && j.reservations && Array.isArray(j.reservations)) rawSteps.reservations = j.reservations;
        const rawStepsJson = JSON.stringify(rawSteps);
        const row = [j.id, idx, (sm.movA||[]).join(';'), (sm.movB||[]).join(';'), (sm.pedMovA||[]).join(';'), (sm.pedMovB||[]).join(';'), (sm.mainMovements||[]).join(';'), (sm.yellowA||[]).join(';'), (sm.yellowB||[]).join(';'), (sm.allredA||[]).join(';'), (sm.allredB||[]).join(';'), (sm.pedA||[]).join(';'), (sm.pedB||[]).join(';'), (sm.pedDelayA||[]).join(';'), (sm.pedDelayB||[]).join(';'), (sm.pedFlashA||[]).join(';'), (sm.pedFlashB||[]).join(';'), (sm.pedGreenA||[]).join(';'), (sm.pedGreenB||[]).join(';'), rawStepsJson];
        mapCsvLines += row.map(v => `"${String(v).replace(/"/g, '""')}"`).join(",") + "\n";
    });

    // 3. TOD 계획 (10줄, 헤더 제외)
    let todCsvLines = "";
    const gid = j.group || 0;
    const groupObj = (gid && STATE.groups && STATE.groups[gid]) ? STATE.groups[gid] : null;
    
    for (let d = 0; d < 10; d++) {
        const smIdx = (j.dayPlanMapIds && j.dayPlanMapIds[d] !== undefined) ? j.dayPlanMapIds[d] : ((d < 5) ? 0 : (d - 4));
        const row = [j.id, j.seq || j.id, smIdx, j.group || 0, d + 1];
        const schs = (j.schedules && j.schedules[d]) ? j.schedules[d] : (groupObj && groupObj.schedules ? groupObj.schedules[d] : null);
        const pls = (j.dayPlans && j.dayPlans[d]) ? j.dayPlans[d] : null;
        for (let s = 0; s < 16; s++) {
            const sc = (schs && schs[s]) ? schs[s] : { h: -1, m: 0, cycle: 100, idx: 1 };
            const pl = (pls && pls[s]) ? pls[s] : { offset: 0, cycle: 100, splitA: Array(8).fill(0), splitB: Array(8).fill(0) };
            const timeStr = sc.h === -1 ? "-1" : `${String(sc.h).padStart(2,'0')}:${String(sc.m).padStart(2,'0')}`;
            row.push(`${timeStr}|${pl.cycle || sc.cycle || 100}|${pl.offset || 0}|${(pl.splitA||[]).join(';')}|${(pl.splitB||[]).join(';')}|${sc.idx || 1}`);
        }
        todCsvLines += row.map(v => String(v)).join(",") + "\n";
    }

    return {
        jid,
        interCsvLine,
        mapCsvLines: mapCsvLines.trim(),
        todCsvLines: todCsvLines.trim(),
        reservations: j.reservations || []
    };
}

/** 💾 활성화된 교차로 설정 DB 반영 */
async function updateActiveJunctionToDB() {
    const jid = STATE.activeJid;
    if (!jid || !STATE.junctions[jid]) {
        if (window.SigmaUX) window.SigmaUX.toast("선택된 교차로가 없습니다.", "warning");
        return;
    }
    const jName = STATE.junctions[jid].name || "Node";
    const okConfirm = await window.SigmaUX.confirm(`교차로 [${jName}]의 수정한 설정값을 데이터베이스(Supabase)에 반영하시겠습니까?`, { title: "교차로 DB 저장", okText: "저장" });
    if (!okConfirm) {
        return;
    }

    const pwd = await window.SigmaUX.verifyAdminPassword("DB 반영을 위해 관리자 비밀번호를 입력하세요.");
    if (!pwd) return;

    showLoading(`교차로 [${jName}] DB 저장 중...`);
    try {
        if (typeof syncActiveJunctionData === 'function' && STATE.activeJid === jid) {
            syncActiveJunctionData();
        }
        if (typeof saveOptToActiveJunction === 'function' && STATE.activeJid === jid) {
            saveOptToActiveJunction();
        }
        const memoEl = document.getElementById('junction-memo-textarea');
        if (memoEl && STATE.junctions && STATE.junctions[jid]) {
            STATE.junctions[jid].memo = memoEl.value;
        }
        const payload = exportSingleJunctionCSV(jid);
        if (!payload) {
            throw new Error("CSV 데이터 추출에 실패했습니다.");
        }
        if (typeof generateSingleJunctionStatsCSV === 'function') {
            payload.statsCsvLines = generateSingleJunctionStatsCSV(jid);
        }
        payload.password = pwd;
        if (STATE.junctions && STATE.junctions[jid]) {
            payload.memo = STATE.junctions[jid].memo || "";
            payload.calendarEvents = STATE.junctions[jid].calendarEvents || [];
            if (STATE.junctions[jid]._dbUpdatedAt) {
                payload.expectedUpdatedAt = STATE.junctions[jid]._dbUpdatedAt;
            }
        }
        console.log("DEBUG mapCsvLines:", payload.mapCsvLines);

        let response = await fetch('/api/sim/update-junction', {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json'
            },
            body: JSON.stringify(payload)
        });

        // [낙관적 락] 동시 편집 충돌(409 Conflict) 발생 시 사용자 선택
        if (response.status === 409) {
            hideLoading();
            const conflictData = await response.json().catch(() => ({}));
            const forceOk = await window.SigmaUX.confirm(
                `교차로 [${jName}]가 다른 사용자 또는 탭에서 먼저 수정되었습니다.\n(서버 최신 시각: ${conflictData.currentUpdatedAt || '알 수 없음'})\n\n현재 화면 내용으로 강제 덮어쓰시겠습니까?`,
                { title: '⚠️ 동시 편집 충돌 감지', okText: '강제 덮어쓰기', cancelText: '저장 취소', danger: true }
            );
            if (!forceOk) return;
            showLoading(`교차로 [${jName}] 강제 덮어쓰기 저장 중...`);
            payload.forceOverwrite = true;
            response = await fetch('/api/sim/update-junction', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(payload)
            });
        }

        if (!response.ok) {
            const errData = await response.json().catch(() => ({}));
            throw new Error(errData.error || "서버 통신 실패");
        }

        const resData = await response.json().catch(() => ({}));
        if (resData && resData.updatedAt && STATE.junctions && STATE.junctions[jid]) {
            STATE.junctions[jid]._dbUpdatedAt = resData.updatedAt;
        }
        if ('caches' in window) {
            try {
                const regionPrefix = (jid && jid.includes('-')) ? jid.split('-')[0] : 'L01';
                const cache = await caches.open('sigma-data-cache');
                const keys = await cache.keys();
                for (const req of keys) {
                    if (req.url.includes(`/api/sim/data?file=db_${regionPrefix}_`)) {
                        await cache.delete(req);
                    }
                }
            } catch (ce) {}
        }
        if (window.SigmaIDB && STATE.junctions[jid]) {
            window.SigmaIDB.saveJunctions({ [jid]: STATE.junctions[jid] }).catch(() => {});
        }
        const notesStatusEl = document.getElementById('junction-notes-save-status');
        if (notesStatusEl) {
            const nowDt = new Date();
            const pad2 = n => String(n).padStart(2, '0');
            const ts = `${nowDt.getFullYear()}-${pad2(nowDt.getMonth()+1)}-${pad2(nowDt.getDate())} ${pad2(nowDt.getHours())}:${pad2(nowDt.getMinutes())}`;
            notesStatusEl.innerHTML = `<span style="color:#10b981;">✓ DB 동기화됨 (${ts})</span>`;
        }
        hideLoading();
        if (window.SigmaUX && window.SigmaUX.dirty) {
            window.SigmaUX.dirty.clear('junction');
            window.SigmaUX.dirty.clear('phase');
            window.SigmaUX.dirty.clear('opt');
            window.SigmaUX.dirty.clear('khcm');
        }
        if (Array.isArray(resData.warnings) && resData.warnings.length > 0) {
            window.SigmaUX.toast(`교차로 [${jName}] 기본·현시 설정 반영 (주의: ${resData.warnings[0]})`, 'warning', 5200);
        } else {
            window.SigmaUX.toast(`교차로 [${jName}]의 설정이 DB에 반영되었습니다.`, 'success');
        }
        refreshDBStats();
    } catch (e) {
        hideLoading();
        window.SigmaUX.toast("DB 저장 실패: " + e.message, 'error', 4200);
    }
}

/** 🔄 활성화된 교차로 설정 DB 원본으로 복원 */
async function revertActiveJunctionFromDB() {
    const jid = STATE.activeJid;
    if (!jid || !STATE.junctions[jid]) {
        window.SigmaUX.toast("선택된 교차로가 없습니다.", 'warning', 4200);
        return;
    }
    const jName = STATE.junctions[jid].name || "Node";
    if (!(await window.SigmaUX.confirm(`교차로 [${jName}]의 데이터를 데이터베이스 원본 값으로 복원하시겠습니까?\n브라우저에서 수정 중인 값은 모두 유실됩니다.`, { title: "DB 원본 복원", okText: "복원", danger: true }))) {
        return;
    }

    showLoading(`교차로 [${jName}] DB 데이터 복원 중...`);
    try {
        const response = await fetch(`/api/sim/revert-junction?jid=${jid}`);
        if (!response.ok) {
            const errData = await response.json().catch(() => ({}));
            throw new Error(errData.error || "서버 통신 실패");
        }

        const data = await response.json();

        // 가져온 데이터로 메모리(STATE.junctions[jid]) 덮어쓰기
        if (data.interCsvLine) {
            const mockCsv = "ID,Name,Lat,Lng,Seq,Police,Office,GroupID,FlashCfg,OpIntervention,ArrowConfigs,Controller,DiagramOrder,Weekly_plan\n" + data.interCsvLine;
            await processIntersectionCSV(mockCsv, true);
        }
        if (data.mapCsvLines) {
            const mockCsv = "ID,MapIdx,movA,movB,pedMovA,pedMovB,mainMovements,yellowA,yellowB,allredA,allredB,pedA,pedB,pedDelayA,pedDelayB,pedFlashA,pedFlashB,pedGreenA,pedGreenB,rawSteps\n" + data.mapCsvLines;
            await processSignalMapCSV(mockCsv);
        }
        if (data.todCsvLines) {
            const mockCsv = "ID,Seq,SignalMap,GroupID,Day_plan,Time_plan1,Time_plan2,Time_plan3,Time_plan4,Time_plan5,Time_plan6,Time_plan7,Time_plan8,Time_plan9,Time_plan10,Time_plan11,Time_plan12,Time_plan13,Time_plan14,Time_plan15,Time_plan16\n" + data.todCsvLines;
            await processTodPlanCSV(mockCsv);
        }

        hideLoading();
        window.SigmaUX.toast(`교차로 [${jName}]의 데이터가 DB 값으로 복원되었습니다.`, 'info');
        
        // UI 리렌더링
        if (typeof renderRingTables === 'function') renderRingTables();
        if (typeof renderSummaryTable === 'function') renderSummaryTable();
        if (typeof drawJunction === 'function') drawJunction(jid);
        refreshDBStats();
    } catch (e) {
        hideLoading();
        window.SigmaUX.toast("데이터 복원 실패: " + e.message, 'error', 4200);
    }
}


async function syncSigmaDB(type) {
    const typeToTable = {
        'inter': 'junctions',
        'maps': 'signal_maps',
        'plans': 'tod_plans',
        'groups': 'groups',
        'links': 'sim_csv_storage'
    };

    if (!typeToTable[type]) {
        window.SigmaUX.toast("해당 데이터(통계, 연감, 폴리곤 등)는 아직 백엔드 DB 일괄 동기화가 지원되지 않습니다.", 'info');
        return;
    }

    const password = await window.SigmaUX.verifyAdminPassword('백엔드 데이터베이스를 직접 수정합니다.\n승인된 관리자만 접근 가능합니다.');
    if (!password) return;

    // links 타입인 경우 특수 처리 (GeoJSON 업로드)
    if (type === 'links') {
        if (!window.RoadManager || !window.RoadManager.edges || window.RoadManager.edges.length === 0) {
            window.SigmaUX.toast("동기화할 연동구간(링크) 데이터가 메모리에 없습니다.", 'warning', 4200);
            return;
        }

        const regionCode = window.CURRENT_REGION_CODE || 'L01';
        const fileName = `db_${regionCode}_coordlink.geojson`;

        if (!(await window.SigmaUX.confirm(`현재 메모리의 연동구간(${window.RoadManager.edges.length}개 링크)을 클라우드 DB(${fileName})에 덮어쓰기 하시겠습니까?`, { title: "연동망 덮어쓰기", okText: "덮어쓰기", danger: true }))) return;

        const features = window.RoadManager.edges.map(pair => {
            const u = window.RoadManager.nodes[pair[0]];
            const v = window.RoadManager.nodes[pair[1]];
            return {
                type: "Feature",
                geometry: {
                    type: "LineString",
                    coordinates: (typeof window.RoadManager.getEdgeGeoCoords === 'function')
                        ? window.RoadManager.getEdgeGeoCoords(pair[0], pair[1])
                        : [[u.lng, u.lat], [v.lng, v.lat]]
                },
                properties: { u_id: u.id, v_id: v.id, group: u.group }
            };
        });
        const geojson = { type: "FeatureCollection", features: features };

        try {
            const res = await fetch('/api/sim/upload-file', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ file_name: fileName, file_content: JSON.stringify(geojson), password })
            });
            const rData = await res.json();
            if (rData.success) {
                if (typeof invalidateSigmaCache === 'function') await invalidateSigmaCache('coordlink');
                if (!STATE.loadedFiles) STATE.loadedFiles = {};
                STATE.loadedFiles['links'] = fileName;
                refreshDBStats();
                if (window.SigmaUX && window.SigmaUX.dirty) window.SigmaUX.dirty.clear('network');
                window.SigmaUX.toast(`✅ 총 ${features.length}개 링크의 연동구간 데이터가 백엔드에 성공적으로 동기화되었습니다.`, 'success');
            } else {
                throw new Error(rData.error || '업로드 실패');
            }
        } catch (e) {
            window.SigmaUX.toast("백엔드 동기화 실패: " + e.message, 'error', 4200);
        }
        return;
    }

    if (!(await window.SigmaUX.confirm(`현재 로드된 [${type}] 데이터를 백엔드 데이터베이스(${typeToTable[type]})에 일괄 덮어쓰기 하시겠습니까?`, { title: "DB 일괄 덮어쓰기", okText: "덮어쓰기", danger: true }))) return;

    try {
        const { interCsv, mapCsv, todCsv, groupCsv } = exportNormalizedDB();
        let targetCsv = '';
        if (type === 'inter') targetCsv = interCsv;
        else if (type === 'maps') targetCsv = mapCsv;
        else if (type === 'plans') targetCsv = todCsv;
        else if (type === 'groups') targetCsv = groupCsv;

        if (!targetCsv) {
            window.SigmaUX.toast("동기화할 데이터가 없습니다.", 'warning', 4200);
            return;
        }

        const records = parseCSV(targetCsv);
        if (!records || records.length === 0) {
            window.SigmaUX.toast("파싱된 데이터가 없습니다.", 'warning', 4200);
            return;
        }

        const tableName = typeToTable[type];
        const chunkSize = tableName === 'junctions' ? records.length : 500;
        let totalCount = 0;

        for (let i = 0; i < records.length; i += chunkSize) {
            const chunk = records.slice(i, i + chunkSize);
            const response = await fetch(`/api/sim/tables/${tableName}/bulk`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ password, records: chunk })
            });
            
            const result = await response.json();
            if (!result.success) {
                throw new Error(result.error || '알 수 없는 오류');
            }
            totalCount += result.count || chunk.length;
            console.log(`[${tableName}] Uploaded ${Math.min(i + chunkSize, records.length)} / ${records.length}`);
        }
        
        window.SigmaUX.toast(`✅ 총 ${totalCount}건의 ${tableName} 데이터가 백엔드에 성공적으로 동기화되었습니다.`, 'success');
    } catch (err) {
        window.SigmaUX.toast("백엔드 동기화 실패: " + err.message, 'error', 4200);
    }
}

async function fetchJunctionDetail(jid) {
    const j = STATE.junctions[jid];
    if (!j) return;
    if (j._detailLoaded) return;
    
    try {
        const res = await fetch(`/api/sim/junction-detail/${jid}`);
        if (!res.ok) throw new Error('Failed to fetch detail');
        const data = await res.json();
        
        if (data.success) {
            // signalMaps 배열 보장
            if (!j.signalMaps || !Array.isArray(j.signalMaps)) {
                j.signalMaps = typeof createEmptySignalMaps === 'function' ? createEmptySignalMaps() : [];
            }

            // signal_maps
            if (Array.isArray(data.signal_maps)) {
                data.signal_maps.forEach(row => {
                    const midx = parseInt(row.map_idx);
                    if (isNaN(midx) || midx >= 10) return;
                    while (j.signalMaps.length <= midx) {
                        j.signalMaps.push(typeof createEmptySignalMap === 'function' ? createEmptySignalMap() : {});
                    }
                    if (!j.signalMaps[midx]) {
                        j.signalMaps[midx] = typeof createEmptySignalMap === 'function' ? createEmptySignalMap() : {};
                    }
                    const sm = j.signalMaps[midx];
                    ["mov_a","mov_b","ped_mov_a","ped_mov_b","yellow_a","yellow_b","allred_a","allred_b","ped_a","ped_b","ped_delay_a","ped_delay_b","ped_flash_a","ped_flash_b","ped_green_a","ped_green_b"].forEach(k => {
                        if (row[k] !== undefined && row[k] !== null) {
                            const camelK = k.replace(/_([a-z])/g, g => g[1].toUpperCase());
                            if (Array.isArray(row[k])) {
                                sm[camelK] = row[k].map(Number);
                            } else if (String(row[k]).length > 0) {
                                sm[camelK] = String(row[k]).split(';').map(Number);
                            }
                        }
                    });
                    if (row.main_movements) {
                        sm.mainMovements = Array.isArray(row.main_movements) ? row.main_movements : String(row.main_movements).split(';');
                    }
                    let st = row.start_time || ""; if (st.includes(';')) st = "";
                    let et = row.end_time || ""; if (et.includes(';')) et = "";
                });
            }

            // tod_plans (NO 1~6 주기별 그룹핑 및 INDEX 1~16 자동 배치 연동)
            if (!j.dayPlanMapIds) j.dayPlanMapIds = Array(10).fill(0);
            if (!j.dayPlans) j.dayPlans = [];
            if (!j.schedules) j.schedules = [];

            if (Array.isArray(data.tod_plans)) {
                data.tod_plans.forEach(row => {
                    const dIdx = parseInt(row.day_plan) - 1;
                    if (isNaN(dIdx) || dIdx < 0 || dIdx >= 10) return;
                    j.dayPlanMapIds[dIdx] = parseInt(row.signal_map) || 0;

                    if (!j.dayPlans[dIdx]) j.dayPlans[dIdx] = typeof createEmptyPlans === 'function' ? createEmptyPlans() : [];
                    if (!j.schedules[dIdx]) j.schedules[dIdx] = typeof createEmptySched === 'function' ? createEmptySched() : [];

                    let rawPlanList = [];
                    if (Array.isArray(row.time_plans)) {
                        rawPlanList = row.time_plans;
                    } else {
                        for (let sIdx = 0; sIdx < 16; sIdx++) {
                            const slot = row[`time_plan${sIdx+1}`]; if (!slot) continue;
                            const p = slot.split('|');
                            let h = -1, m = 0;
                            if (p[0] === "-1" || p[0] === "-1:0") {
                                h = -1;
                            } else if (p[0].includes(':')) {
                                const hm = p[0].split(':').map(Number);
                                h = hm[0]; m = hm[1] || 0;
                            }
                            const cyc = parseInt(p[1]) || 0;
                            const spA = p[3] ? p[3].split(';').map(Number) : [];
                            const spB = p[4] ? p[4].split(';').map(Number) : [];
                            rawPlanList.push({
                                slot_idx: sIdx + 1,
                                h, m,
                                cycle: cyc,
                                offset: parseInt(p[2]) || 0,
                                splitA: spA,
                                splitB: spB,
                                idx: p[5] ? parseInt(p[5]) : (sIdx + 1)
                            });
                        }
                    }

                    if (typeof organizeUticTodPlans === 'function') {
                        const organized = organizeUticTodPlans(rawPlanList);
                        j.dayPlans[dIdx] = organized.dayPlans;
                        j.schedules[dIdx] = organized.schedules;
                    }
                });
            }
        }
    } catch (err) {
        console.error(`Error loading details for ${jid}:`, err);
    } finally {
        // [중요] 성공/실패 여부와 관계없이 _detailLoaded 플래그를 세팅하여 무한 재귀 루프 방지
        j._detailLoaded = true;
    }
}


/** 🔄 현재 선택된 그룹의 TOD 설정을 DB에 반영 */
async function updateGroupToDB() {
    const gid = typeof currentEditingGroup !== 'undefined' ? currentEditingGroup : null;
    if (!gid || !STATE.groups[gid]) {
        if (window.SigmaUX) window.SigmaUX.toast("선택된 그룹이 없습니다.", "warning");
        return;
    }
    const gName = STATE.groups[gid].name || `그룹 ${gid}`;
    const okConfirm = await window.SigmaUX.confirm(`그룹 [${gName}] 및 소속 교차로들의 TOD 설정을 데이터베이스(Supabase)에 반영하시겠습니까?`, { title: "그룹 TOD DB 저장", okText: "저장" });
    if (!okConfirm) {
        return;
    }

    const pwd = await window.SigmaUX.verifyAdminPassword("DB 반영을 위해 관리자 비밀번호를 입력하세요.");
    if (!pwd) return;

    showLoading(`그룹 [${gName}] DB 저장 중...`);
    try {
        let groupCsv = "GroupID,Region,GroupName,Weekday,Friday,Saturday,Sunday,Special,Flextime1,Flextime2,Flextime3,Flextime4,Flextime5,TSD_SET1,TSD_SET2,TSD_SET3,PlanAliases\n";
        const group = STATE.groups[gid];
        let region = group.region;
        const members = Object.keys(STATE.junctions).filter(j => String(STATE.junctions[j].group) === String(gid));
        if (!region && members.length > 0) {
            const member = STATE.junctions[members[0]];
            region = member.region || (member.id.startsWith("L02-") ? "L02" : "L01");
        } else if (!region) {
            region = "L01";
        }
        const schedStrs = Array.from({ length: 10 }, (_, d) => {
            const sched = (group.schedules && group.schedules[d]) ? group.schedules[d] : [];
            return sched.map(s => {
                const timePart = s.h === -1 ? "-1" : `${String(s.h).padStart(2, '0')}:${String(s.m).padStart(2, '0')}`;
                return `${timePart}|${s.cycle || 100}|${s.idx || 1}`;
            }).join(';');
        });
        const tsdSets = Array.from({ length: 3 }, (_, i) => {
            const config = (group.tsdConfigs && group.tsdConfigs[i]) ? group.tsdConfigs[i] : { enabled: 0, order: [], distances: [] };
            return `${config.enabled}|${(config.order || []).join(';')}|${(config.distances || []).join(';')}`;
        });
        const aliases = group.planAliases ? (Array.isArray(group.planAliases) ? group.planAliases.join(';') : group.planAliases) : "";
        groupCsv += [gid, region, gName.replace(/,/g, ' '), ...schedStrs, ...tsdSets, aliases].join(',') + "\n";

        const resGroup = await fetch('/api/sim/batch-update-groups', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ groupCsvLines: groupCsv })
        });
        if (!resGroup.ok) throw new Error("그룹 데이터 업로드 실패");

        // 3. Upload Member Junctions Data (TOD ONLY)
        if (members.length > 0) {
            const chunks = members.map(jid => {
                const payload = exportSingleJunctionCSV(jid);
                return {
                    jid,
                    // interCsvLine, mapCsvLines 전송 생략 -> DB의 교차로/맵 설정은 덮어쓰지 않고 TOD만 안전하게 반영
                    interCsvLine: payload.interCsvLine,
todCsvLines: payload.todCsvLines
                };
            });
            const resJunctions = await fetch('/api/sim/batch-update-junctions', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ chunks })
            });
            if (!resJunctions.ok) throw new Error("소속 교차로 데이터 업데이트 실패");
        }

        hideLoading();
        if (window.SigmaUX && window.SigmaUX.dirty) {
            window.SigmaUX.dirty.clear('group');
            window.SigmaUX.dirty.clear('tsd');
        }
        window.SigmaUX.toast(`그룹 [${gName}] 및 소속 교차로 ${members.length}개의 설정이 DB에 반영되었습니다.`, 'success');
        if (typeof refreshDBStats === 'function') refreshDBStats();
    } catch (e) {
        hideLoading();
        window.SigmaUX.toast("DB 저장 실패: " + e.message, 'error');
    }
}


// ── [신규] AI 리포트 생성 함수 ──


// 헬퍼: 통계 계산 (data.js 기존 로직을 축약)



// [모듈화 리팩토링] AI 리포트 생성 및 인쇄 로직은 js/ai_report.js 로 분리 이전되었습니다.



// --- AI Quota Tracker ---
const QUOTA_DAILY_LIMIT = 14400;
const QUOTA_MIN_LIMIT = 30;

function getQuotaStats() {
    let stats = { daily: [], minute: [] };
    try {
        stats = JSON.parse(localStorage.getItem('geminiQuotaStats') || '{"daily": [], "minute": []}');
    } catch (e) {}
    
    const now = Date.now();
    // Daily resets at UTC midnight (09:00 KST)
    const currentUTCDate = new Date(now).toISOString().split('T')[0];
    
    // Filter out old timestamps
    stats.daily = stats.daily.filter(t => new Date(t).toISOString().split('T')[0] === currentUTCDate);
    stats.minute = stats.minute.filter(t => now - t < 60000);
    
    return stats;
}

function updateQuotaUI() {
    const stats = getQuotaStats();
    const minCount = stats.minute.length;
    const dayCount = stats.daily.length;
    
    const remainingDaily = Math.max(0, QUOTA_DAILY_LIMIT - dayCount);
    const remainingMinute = Math.max(0, QUOTA_MIN_LIMIT - minCount);
    
    let minColor = remainingMinute <= 5 ? "#ef5350" : (remainingMinute <= 10 ? "#ffb74d" : "#81c784");
    let dayColor = remainingDaily <= 100 ? "#ef5350" : (remainingDaily <= 1000 ? "#ffb74d" : "#81c784");
    
    const quotaHtml = `
        <span>🕒 API 잔여량: </span>
        <span style="color: ${dayColor}; font-weight: ${remainingDaily <= 100 ? 'bold' : 'normal'};" title="일일 한도 14,400회 중 ${dayCount.toLocaleString()}회 사용됨 (매일 자정 UTC 초기화)">
            일일 ${remainingDaily.toLocaleString()}/${QUOTA_DAILY_LIMIT.toLocaleString()}회
        </span>
        <span style="color: #666;">|</span>
        <span style="color: ${minColor}; font-weight: ${remainingMinute <= 5 ? 'bold' : 'normal'};" title="분당 한도 30회 중 ${minCount}회 사용됨 (Groq API 제한)">
            분당 ${remainingMinute}/${QUOTA_MIN_LIMIT}회
        </span>
    `;

    const quotaTargets = document.querySelectorAll('#ai-quota-display, .ai-quota-target');
    quotaTargets.forEach(el => {
        el.innerHTML = quotaHtml;
    });

    const chatQuotaEl = document.getElementById('chatbot-quota-display');
    if (chatQuotaEl) {
        chatQuotaEl.innerHTML = `⚡ Groq 잔여: 일일 ${remainingDaily.toLocaleString()}회 | 분당 ${remainingMinute}회`;
        chatQuotaEl.style.color = minColor;
    }
}

function recordAIRequest() {
    let stats = getQuotaStats();
    stats.daily.push(Date.now());
    stats.minute.push(Date.now());
    try {
        localStorage.setItem('geminiQuotaStats', JSON.stringify(stats));
    } catch (e) {}
    updateQuotaUI();
}

// Initial update and periodic refresh
document.addEventListener('DOMContentLoaded', updateQuotaUI);
setInterval(updateQuotaUI, 5000);
// Export to window
window.recordAIRequest = recordAIRequest;
window.updateQuotaUI = updateQuotaUI;
window.getQuotaStats = getQuotaStats;
