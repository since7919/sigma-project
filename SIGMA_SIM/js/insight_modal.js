/**
 * insight_modal.js - SIGMA 거시/미시 교통운영 지표 & 목록 드릴다운 모달
 * ─────────────────────────────────────────────────────────────
 * 역할:
 * 1. 통계 지표 정의, 계산 방식, 산출 공식, 분석적 의미 딕셔너리 제공
 * 2. STATS VIEW 각 통계/운영현황 클릭 시 해당 교차로·연동그룹 전체 목록 제공
 * 3. 실시간 검색, 대용량 점진적 스크롤 렌더링, CSV 다운로드, 지도 즉시 이동 지원
 */

/* ══════════════════════════════════════════
 *  지표 상세 모달 (Insight Details)
 * ══════════════════════════════════════════ */
const INSIGHT_DETAILS = {
    "basic_total": {
        title: "📊 총 교차로 수 (Total Intersections)",
        def: "현재 선택된 필터(구청·경찰서·그룹) 조건에 해당하는 데이터베이스 내 전체 교차로 목록입니다.",
        calc: "필터 조건에 부합하는 STATE.junctions 엔터티 총합",
        meaning: "네트워크 분석 모수(N)를 구성하는 전체 교차로 현황이며, 목록에서 교차로를 클릭하면 해당 위치로 지도를 즉시 이동할 수 있습니다."
    },
    "basic_yeondeung": {
        title: "🔗 연등 교차로 수 (Slave / Linked Intersections)",
        def: "자체 교통신호제어기 없이 인접 주교차로(마스터)의 제어기에 종속 연결되어 동일 신호로 제어되는 교차로입니다.",
        calc: "교차로 명칭에 '연등'이 포함된 교차로 집합 추출",
        meaning: "연등 교차로는 단독 신호 변경이 불가하며 반드시 상위 주교차로와 함께 현시·TOD가 운영되므로 연동 및 민원 검토 시 주교차로와 일괄 확인해야 합니다."
    },
    "macro_coord": {
        title: "🌐 전체 망 연동화율 (Network Coordination Rate)",
        def: "도시 또는 특정 지역 내 전체 신호교차로 중, 단독(고립) 제어가 아닌 유효 연동 그룹(2개소 이상의 교차로가 묶여 신호 주기가 동기화된 그룹)에 속한 교차로의 비율입니다. (단독 1개소만 속한 그룹은 물리적 연동이 불가하므로 연동화 대상에서 제외)",
        calc: "(2개소 이상 유효 연동 그룹에 속한 교차로 수 / 전체 교차로 수) × 100",
        meaning: "이 수치가 높을수록 간선도로를 통과하는 차량이 연속적으로 녹색신호를 받을 확률이 높아지며, 도시 전체의 교통 흐름이 고도로 통제되고 있음을 뜻합니다. (단일 교차로 그룹은 제외되어 실질적인 연동 제어율만을 엄격히 반영합니다)"
    },
    "macro_scale": {
        title: "📏 평균 연동 규모 (Average Coordination Scale)",
        def: "구성된 1개의 유효 연동 그룹(2개소 이상)당 평균적으로 몇 개의 교차로가 묶여 있는지를 나타냅니다.",
        calc: "유효 연동 그룹에 속한 전체 교차로 수 / 유효 연동 그룹 수",
        meaning: "수치가 클수록 하나로 길게 뻗은 '거대 간선도로'가 잘 구축된 신도시 형태이며, 수치가 작을수록 교차로 간격이 좁고 블록이 잘게 쪼개진 구도심 형태일 가능성이 높습니다."
    },
    "macro_cycle": {
        title: "⏱️ 최빈 신호주기 (Most Frequent Cycle)",
        def: "해당 지역에서 가장 많은 교차로가 채택하여 사용 중인 신호 주기(최빈값)입니다.",
        calc: "전체 교차로의 주기(Cycle Length) 데이터를 집계하여 가장 빈도수가 높은 주기를 도출합니다.",
        meaning: "보통 140초 이상의 긴 주기는 교차로가 넓고 통행량이 많은 대도시형 간선도로망을 의미하며, 100초 이하의 짧은 주기는 보행자 친화적이거나 차량 소통량이 적은 지역임을 시사합니다."
    },
    "macro_avg_cycle": {
        title: "⏳ 평균 신호주기 (Average Cycle)",
        def: "해당 지역 내 모든 교차로에서 지정된 분석 시간대 동안 실제로 운영되는 일계획(TOD) 상의 신호주기 평균입니다.",
        calc: "단순히 등록된 N개의 일계획 주기의 산술평균을 구하지 않고, 실제 도로 상황을 반영하기 위해 <b>시간 가중 평균(Time-weighted average)</b>을 사용합니다.<br><br>• <b>지정된 분석 시간대(필터) 내의 매 정각마다 가동 중인 TOD 계획을 샘플링</b>합니다.<br>• 즉, 어떤 교차로가 100초 주기로 8시간, 160초 주기로 2시간 운영된다면 각각 8번, 2번 중복 누적되어 <b>해당 계획의 유지시간에 완벽히 비례한 가중치</b>가 부여됩니다.<br>• 전체 누적된 주기 총합을 (전체 교차로 수 × 분석 시간)으로 나누어 최종 평균값을 도출합니다.",
        meaning: "네트워크 전체의 평균적인 신호 대기 및 통행 템포를 파악할 수 있으며, 최빈 신호주기와의 차이를 통해 특정 시간대나 교차로에 예외적으로 긴 주기가 얼마나 분포하는지 유추할 수 있습니다."
    },
    "macro_max_cycle": {
        title: "📈 최대 신호주기 (Maximum Cycle)",
        def: "해당 지역 내에서 지정된 분석 시간대 동안 실제로 운영되는 일계획(TOD) 중 가장 긴 신호주기입니다.",
        calc: "전체 교차로의 일계획(TOD) 스케줄을 검사하여, 실제 운영되도록 스케줄링된 주기 중 가장 큰 값을 추출합니다.",
        meaning: "지역 내에서 교통량이 가장 폭증하는 시간대나 교차로의 처리 한계를 보여줍니다. 이 수치가 지나치게 높다면 해당 교차로 주변의 심각한 혼잡이나 보행자의 과도한 대기시간을 암시합니다."
    },
    "macro_max_scale": {
        title: "🛣️ 최대 연동축 규모 (Max Coordination Scale)",
        def: "분석 대상 네트워크(도시 전체 또는 특정 지역) 내에서 단일 연동 그룹으로 묶여있는 교차로 개수의 최댓값입니다.",
        calc: "연동 그룹(Group ID)별로 속한 교차로 수를 집계하여 가장 큰 값을 추출합니다.",
        meaning: "이 수치는 해당 도시에서 가장 길게 끊기지 않고 통행할 수 있는 주간선도로의 길이를 대변합니다. 수치가 클수록 대규모 관통 도로가 존재하며, 거시적인 소통 축이 뚜렷함을 의미합니다."
    },
    "micro_high_cycle": {
        title: "🚨 과포화 운영 (Oversaturated / High-Cycle Ratio)",
        def: "최대 주기가 180초 초과인 교차로의 비율을 나타냅니다.",
        calc: "(최대주기 180초 초과 교차로 수 / 전체 교차로 수) × 100",
        meaning: "통상적으로 180초를 초과하는 고주기 운영은 신호 최적화의 한계에 도달한 극심한 과포화 상태를 의미합니다. 이 비율이 높을 경우 신호 시간 조정만으로는 정체 해소가 어려울 수 있으며, 기하구조 개선(차로 확장, 입체화 등)이 필요할 수 있습니다."
    },
    "micro_flash": {
        title: "🌙 심야 점멸 운영 (Late Night Flash Ratio)",
        def: "교통량이 급감하는 심야 시간대에 황색 또는 적색 점멸 신호를 운영하는 교차로의 비율입니다.",
        calc: "(심야 점멸 운영 교차로 수 / 전체 교차로 수) × 100",
        meaning: "교통량이 적은 시간대 신호 대기를 없애 소통을 원활하게 하고 공회전에 의한 탄소 배출을 줄입니다. 다만, 점멸 운영 비율이 지나치게 높거나 주요 간선도로에 적용될 경우 심야 과속 및 추돌 사고 위험이 증가할 수 있습니다."
    },
    "micro_ped": {
        title: "🚶 평균 보행자 지체 및 서비스수준 (Pedestrian Delay & LOS)",
        def: "한국도로용량편람(KHCM)의 신호횡단보도 분석 절차에 따라 산출한 보행자 1인당 평균 지체시간과 그에 따른 서비스수준(LOS)입니다.",
        calc: "보행자 지체(d) = (C - g)² / 2C (C: 주기, g: 유효녹색시간)<br><br>• 평균 신호주기와 <b>동일하게 시간 가중 평균(Time-weighted)</b> 방식이 적용됩니다.<br>• 지정된 시간대(필터) 내에서 매 정각마다 가동 중인 보행자 신호를 샘플링하여, 유지시간이 길수록 지체 통계에 더 큰 가중치가 부여됩니다.",
        meaning: "서비스수준은 A(15초 미만)부터 F(90초 초과)까지로 분류되며, 지체시간이 길어질수록 보행자의 대기 피로도가 증가하고 무단횡단 등의 위험이 높아집니다."
    },
    "micro_clearance": {
        title: "⚠️ 황색시간 이상치 (Yellow Time Anomaly)",
        def: "황색신호가 3초 미만으로 비정상적으로 짧거나, 6초 이상으로 너무 길게 설정되어 전적색(All-Red) 처리가 누락된 위험 구간의 건수입니다.",
        calc: "현시의 황색시간(Yellow)이 3초 미만이거나 6초 이상으로 설정된 교차로 개수 합산",
        meaning: "짧은 황색은 운전자의 딜레마존을 악화시켜 급제동 사고를 유발하며, 한국 규정상 5초를 초과하는 황색은 원칙적으로 금지(전적색으로 분리해야 함)되어 있으므로 너무 긴 황색은 신호 설계 오류를 암시합니다."
    },
    "micro_balance": {
        title: "⚖️ A/B링 길이 무결성 (Dual-Ring Split Integrity)",
        def: "NEMA 듀얼 링(Dual-Ring) 신호체계에서 A링과 B링에 배분된 총 신호 시간(Split)의 합이 정확히 일치하는지(무결성)를 검증한 비율입니다.",
        calc: "(A링 총 시간과 B링 총 시간이 동일한 교차로 수 / 듀얼 링 교차로 수) × 100",
        meaning: "듀얼 링 구조에서 A링과 B링의 합계는 항상 신호주기(Cycle)와 동일해야 합니다. 목록에서 불일치 교차로를 확인하여 즉시 시간계획을 보정할 수 있습니다."
    },
    "move_left_prot": {
        title: "⬅️ 보호 좌회전 (Protected Left Turn)",
        def: "독립된 좌회전 화살표 신호를 부여하여 직진 차량과의 상충 없이 안전하게 좌회전할 수 있도록 운영하는 교차로입니다.",
        calc: "신호맵(SignalMap) 반응형 현시표 상의 보호 좌회전(실선) 화살표 보유 교차로 집계",
        meaning: "가장 기본적이고 안전한 좌회전 처리 방식이나, 교통량이 적은 시간대에는 불필요한 대기시간(지체)을 유발하여 전체 교차로의 효율을 저하시킬 수 있습니다."
    },
    "move_left_unprot": {
        title: "⚠️ 비보호 좌회전 (Permitted Left Turn)",
        def: "별도의 좌회전 신호 없이, 직진 녹색 신호 시 반대편 직진 차량의 빈틈(Gap)을 이용하여 좌회전하도록 허용하는 운영 방식입니다.",
        calc: "신호맵(SignalMap) 반응형 현시표 상의 비보호 좌회전(점선) 화살표 보유 교차로 집계",
        meaning: "좌회전 전용 현시를 생략할 수 있어 직진 방향에 더 많은 녹색시간을 부여할 수 있으므로 교차로 전체의 통행 효율을 크게 높일 수 있으나, 반대편 교통량이 많으면 사고 위험이 증가합니다."
    },
    "move_pplt": {
        title: "🔄 PPLT (Protected/Permitted Left Turn)",
        def: "보호 좌회전 신호와 비보호 좌회전을 병행하여 운영하는 방식입니다.",
        calc: "동일 방향에서 보호 및 비보호 좌회전 화살표가 모두 표출된 교차로 집계",
        meaning: "좌회전 교통량이 많을 때는 보호 신호로 처리하고, 직진 신호 시에도 비보호로 추가 통과를 허용하여 좌회전 대기행렬을 효과적으로 해소할 수 있는 선진화된 운영 기법입니다."
    },
    "move_diagonal": {
        title: "✖️ 대각선 횡단보도 (Scramble/Diagonal Crossing)",
        def: "모든 차량 신호를 적색으로 통제하고, 보행 신호를 동시에 부여하여 대각선 횡단까지 허용하는 방식입니다.",
        calc: "반응형 현시표 상에 대각선 횡단보도(X자형 횡단) 보행 마커 보유 교차로 집계",
        meaning: "차량 우회전 시 보행자와의 상충을 원천 차단하여 보행자 안전을 극대화하지만, 보행자 전용 현시를 위한 추가 시간이 필요하므로 차량의 지체시간이 다소 증가합니다."
    },
    "move_right_sig": {
        title: "➡️ 우회전 전용신호 (Right Turn Signal)",
        def: "우회전 전용 삼색등이나 사색등을 별도로 설치하여, 우회전 차량을 별도 현시로 엄격하게 통제하는 교차로입니다.",
        calc: "신호맵(SignalMap) 반응형 현시표 상의 우회전 전용 화살표 보유 교차로 집계",
        meaning: "우회전 사고 다발 구역이나 보행자 통행이 잦은 곳에 설치되어 안전을 도모하나, 적색 신호 시 빈 공간이 있어도 우회전할 수 없으므로 차량 흐름이 정체될 수 있습니다."
    },
    "move_lpi": {
        title: "🚶 LPI (보행조기출발, Leading Pedestrian Interval)",
        def: "차량 녹색 신호가 켜지기 3~7초 전에 보행자 신호를 먼저 점등하여 보행자가 횡단보도에 미리 진입하도록 하는 기법입니다.",
        calc: "교차로 운영특성(pedLpi)에 보행조기출발(LPI)이 활성화된 교차로 집계",
        meaning: "우회전 또는 비보호 좌회전 차량이 횡단 중인 보행자를 명확하게 인지하도록 하여 보행자 사고를 획기적으로 줄이는 저비용 고효율 안전 대책입니다."
    }
};

function _escapeHtml(str) {
    return String(str ?? '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
}

function _downloadInsightCsv(filename, items, isGroupMode) {
    const headers = isGroupMode
        ? ['순번', '그룹ID', '그룹명', '교차로수', '소속 교차로 요약']
        : ['순번', '교차로ID', '교차로명', '그룹', '구청', '경찰서', '세부내역'];

    const escCsv = (val) => `"${String(val ?? '').replace(/"/g, '""')}"`;
    const lines = [headers.map(escCsv).join(',')];

    items.forEach((item, idx) => {
        if (isGroupMode) {
            lines.push([idx + 1, item.id, item.name, item.count ?? '', item.detail ?? ''].map(escCsv).join(','));
        } else {
            lines.push([idx + 1, item.id, item.name, item.group ?? '-', item.office ?? '-', item.police ?? '-', item.detail ?? '-'].map(escCsv).join(','));
        }
    });

    const blob = new Blob(['\uFEFF' + lines.join('\r\n')], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${filename.replace(/[\\/:*?"<>|]/g, '_')}.csv`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
}

function _jumpToJunction(jid, switchToInfoTab, closeFn) {
    if (closeFn) closeFn();
    if (!jid) return;
    if (typeof selectJunctionAndZoom === 'function') {
        selectJunctionAndZoom(jid, !switchToInfoTab);
    } else if (typeof flyToIntersection === 'function') {
        flyToIntersection(jid);
        if (switchToInfoTab && typeof openTab === 'function') openTab(null, 'tab-info');
    } else if (typeof selectJunction === 'function') {
        selectJunction(jid);
        if (switchToInfoTab && typeof openTab === 'function') openTab(null, 'tab-info');
    }
}

function _jumpToGroup(gid, closeFn) {
    if (closeFn) closeFn();
    if (!gid) return;
    if (typeof openTab === 'function') openTab(null, 'tab-group');
    if (typeof loadGroupInfo === 'function') {
        loadGroupInfo(true, gid);
    }
}

function _renderStatModalCore({ id, title, def, calc, meaning, items, altItems, altLabels, isGroupMode, dynamicHtml, accentColor }) {
    const prevOverlay = document.getElementById('sigma-insight-modal-overlay');
    if (prevOverlay) prevOverlay.remove();

    const overlay = document.createElement('div');
    overlay.id = 'sigma-insight-modal-overlay';
    overlay.style.cssText = "position:fixed; top:0; left:0; width:100%; height:100%; background:rgba(0,0,0,0.72); z-index:99999; display:flex; align-items:center; justify-content:center; backdrop-filter:blur(4px); padding:16px; box-sizing:border-box;";

    const modal = document.createElement('div');
    modal.style.cssText = "background:#1e1e22; border:1px solid #3e3e46; border-radius:12px; width:min(980px, 96vw); height:min(84vh, 760px); max-height:92vh; box-shadow:0 16px 48px rgba(0,0,0,0.85); display:flex; flex-direction:column; overflow:hidden; font-family:'Pretendard', sans-serif;";

    const activeItemsInitial = Array.isArray(items) ? items : [];
    const altItemsList = Array.isArray(altItems) ? altItems : null;
    const totalBadgeText = isGroupMode ? `${activeItemsInitial.length.toLocaleString()}개 그룹` : `${activeItemsInitial.length.toLocaleString()}개소`;
    const color = accentColor || '#38bdf8';

    modal.innerHTML = `
        <div style="background:#151619; padding:14px 20px; border-bottom:1px solid #33363f; display:flex; justify-content:space-between; align-items:center; gap:12px; flex-shrink:0;">
            <div style="display:flex; align-items:center; gap:10px; min-width:0;">
                <span style="color:#ffffff; font-weight:700; font-size:16px; white-space:nowrap; overflow:hidden; text-overflow:ellipsis;">${_escapeHtml(title)}</span>
                <span id="insight-header-badge" style="background:rgba(56,189,248,0.16); color:${color}; border:1px solid rgba(56,189,248,0.35); font-size:12px; font-weight:700; padding:2px 10px; border-radius:999px; white-space:nowrap;">${totalBadgeText}</span>
            </div>
            <button id="insight-modal-close" type="button" style="background:none; border:none; color:#94a3b8; font-size:24px; cursor:pointer; line-height:1; padding:0 4px;">&times;</button>
        </div>

        <div style="display:flex; flex-direction:row; flex:1; min-height:0; overflow:hidden; flex-wrap:nowrap;">
            <!-- 좌측: 지표 설명 영역 -->
            <div style="width:320px; flex-shrink:0; background:#18191d; border-right:1px solid #2e3038; padding:16px; display:flex; flex-direction:column; gap:14px; overflow-y:auto;">
                <div>
                    <div style="color:#e5e7eb; font-weight:700; font-size:12.5px; margin-bottom:6px; display:flex; align-items:center; gap:6px;"><span style="color:#38bdf8;">📌</span> 지표 정의</div>
                    <div style="color:#cbd5e1; font-size:12.5px; line-height:1.55; background:rgba(0,0,0,0.32); padding:10px 12px; border-radius:8px; border:1px solid rgba(255,255,255,0.06);">${def}</div>
                </div>
                <div>
                    <div style="color:#e5e7eb; font-weight:700; font-size:12.5px; margin-bottom:6px; display:flex; align-items:center; gap:6px;"><span style="color:#34d399;">💡</span> 분석적 의미</div>
                    <div style="color:#cbd5e1; font-size:12.5px; line-height:1.55; background:rgba(0,0,0,0.32); padding:10px 12px; border-radius:8px; border:1px solid rgba(255,255,255,0.06);">${meaning}</div>
                </div>
                ${dynamicHtml ? `
                <div>
                    <div style="color:#e5e7eb; font-weight:700; font-size:12.5px; margin-bottom:6px; display:flex; align-items:center; gap:6px;"><span style="color:#fbbf24;">📊</span> 요약 통계 상세</div>
                    <div style="color:#e2e8f0; font-size:12px; line-height:1.55; background:rgba(251,191,36,0.08); padding:10px 12px; border-radius:8px; border:1px solid rgba(251,191,36,0.3);">${dynamicHtml}</div>
                </div>` : ''}
                ${calc ? `
                <div>
                    <button id="insight-calc-toggle" type="button" style="width:100%; text-align:left; padding:8px 12px; background:rgba(167,139,250,0.1); color:#c4b5fd; border:1px solid rgba(167,139,250,0.3); border-radius:6px; cursor:pointer; font-size:12px; font-weight:600; display:flex; justify-content:space-between; align-items:center;">
                        <span>🧮 계산 방식 및 산출 예시</span>
                        <span id="insight-calc-arrow">▼</span>
                    </button>
                    <div id="insight-calc-body" style="display:none; margin-top:6px; color:#cbd5e1; font-size:12px; line-height:1.55; background:rgba(0,0,0,0.35); padding:10px 12px; border-radius:8px; border:1px solid rgba(255,255,255,0.06);">${calc}</div>
                </div>` : ''}
            </div>

            <!-- 우측: 해당 목록 테이블 영역 -->
            <div style="flex:1; min-width:0; display:flex; flex-direction:column; background:#202126; overflow:hidden;">
                <div style="padding:12px 16px; border-bottom:1px solid #2e3038; background:#1b1c20; display:flex; flex-direction:column; gap:8px; flex-shrink:0;">
                    <div style="display:flex; align-items:center; gap:8px; flex-wrap:wrap;">
                        <div style="flex:1; min-width:180px; position:relative;">
                            <input id="insight-list-search" type="text" placeholder="🔍 ${isGroupMode ? '그룹 번호, 그룹명, 소속 교차로 검색...' : '교차로명, ID, 그룹, 구청, 경찰서, 세부내역 검색...'}"
                                   style="width:100%; height:32px; box-sizing:border-box; background:#121317; color:#f8fafc; border:1px solid #334155; border-radius:6px; padding:0 10px; font-size:12px; outline:none;" />
                        </div>
                        ${altItemsList ? `
                        <div style="display:flex; gap:4px;">
                            <button id="insight-tab-primary" type="button" style="height:32px; padding:0 10px; border-radius:6px; font-size:11.5px; font-weight:700; cursor:pointer; border:1px solid #ef4444; background:rgba(239,68,68,0.18); color:#fca5a5;">${_escapeHtml(altLabels[0])} (${activeItemsInitial.length.toLocaleString()})</button>
                            <button id="insight-tab-alt" type="button" style="height:32px; padding:0 10px; border-radius:6px; font-size:11.5px; font-weight:600; cursor:pointer; border:1px solid #334155; background:rgba(255,255,255,0.04); color:#94a3b8;">${_escapeHtml(altLabels[1])} (${altItemsList.length.toLocaleString()})</button>
                        </div>` : ''}
                        <span id="insight-list-count" style="font-size:11.5px; color:#94a3b8; white-space:nowrap;"></span>
                        <button id="insight-list-csv" type="button" style="height:32px; padding:0 12px; background:rgba(16,185,129,0.14); color:#34d399; border:1px solid rgba(16,185,129,0.38); border-radius:6px; cursor:pointer; font-size:11.5px; font-weight:700; white-space:nowrap;">📥 CSV</button>
                    </div>
                    <div style="font-size:11px; color:#64748b;">
                        ${isGroupMode
                            ? '💡 그룹 행을 클릭하면 해당 그룹의 [GROUP/TSD] 편집 화면으로 바로 이동합니다.'
                            : '💡 교차로 행을 클릭하면 지도에서 해당 교차로로 즉시 이동하며, [상세] 버튼으로 정보/신호 편집 탭을 열 수 있습니다.'}
                    </div>
                </div>

                <div id="insight-list-scroll" style="flex:1; overflow-y:auto; min-height:0;">
                    <table style="width:100%; border-collapse:collapse; font-size:12px; text-align:left;">
                        <thead style="position:sticky; top:0; z-index:2; background:#16171b; color:#94a3b8; border-bottom:1px solid #334155; font-size:11px;">
                            ${isGroupMode ? `
                            <tr>
                                <th style="padding:9px 8px; width:48px; text-align:center;">#</th>
                                <th style="padding:9px 10px; width:170px;">연동 그룹</th>
                                <th style="padding:9px 8px; width:75px; text-align:center;">교차로수</th>
                                <th style="padding:9px 10px;">소속 교차로 미리보기</th>
                                <th style="padding:9px 10px; width:74px; text-align:center;">이동</th>
                            </tr>` : `
                            <tr>
                                <th style="padding:9px 8px; width:46px; text-align:center;">#</th>
                                <th style="padding:9px 10px;">교차로명 / ID</th>
                                <th style="padding:9px 8px; width:135px;">그룹 / 관할</th>
                                <th style="padding:9px 8px; width:150px;">세부 수치 · 사유</th>
                                <th style="padding:9px 8px; width:72px; text-align:center;">이동</th>
                            </tr>`}
                        </thead>
                        <tbody id="insight-list-tbody"></tbody>
                    </table>
                    <div id="insight-list-footer" style="padding:12px; text-align:center; display:none;">
                        <button id="insight-list-more" type="button" style="padding:6px 18px; background:rgba(56,189,248,0.14); color:#38bdf8; border:1px solid rgba(56,189,248,0.35); border-radius:6px; cursor:pointer; font-size:12px; font-weight:600;">더 보기</button>
                    </div>
                </div>
            </div>
        </div>

        <div style="padding:10px 20px; background:#151619; border-top:1px solid #33363f; display:flex; justify-content:flex-end; align-items:center; flex-shrink:0;">
            <button id="insight-modal-btn-close" type="button" style="padding:8px 26px; background:#0284c7; color:#fff; font-weight:600; border:none; border-radius:6px; cursor:pointer; font-size:13px;">닫기</button>
        </div>
    `;

    overlay.appendChild(modal);
    document.body.appendChild(overlay);

    const closeFn = () => {
        document.removeEventListener('keydown', onKeyDown);
        if (overlay.parentNode) overlay.parentNode.removeChild(overlay);
    };
    const onKeyDown = (e) => {
        if (e.key === 'Escape') closeFn();
    };
    document.addEventListener('keydown', onKeyDown);

    modal.querySelector('#insight-modal-close').onclick = closeFn;
    modal.querySelector('#insight-modal-btn-close').onclick = closeFn;
    overlay.onclick = (e) => { if (e.target === overlay) closeFn(); };

    const calcToggle = modal.querySelector('#insight-calc-toggle');
    if (calcToggle) {
        calcToggle.onclick = () => {
            const body = modal.querySelector('#insight-calc-body');
            const arrow = modal.querySelector('#insight-calc-arrow');
            const open = body.style.display === 'none';
            body.style.display = open ? 'block' : 'none';
            arrow.textContent = open ? '▲' : '▼';
        };
    }

    // 목록 상태 및 점진적 렌더링 (대용량 모수 지연 0ms 보장)
    const PAGE_SIZE = 100;
    let sourceItems = activeItemsInitial;
    let filteredItems = sourceItems;
    let renderedCount = 0;

    const tbody = modal.querySelector('#insight-list-tbody');
    const scrollBox = modal.querySelector('#insight-list-scroll');
    const countEl = modal.querySelector('#insight-list-count');
    const footerEl = modal.querySelector('#insight-list-footer');
    const moreBtn = modal.querySelector('#insight-list-more');
    const searchInput = modal.querySelector('#insight-list-search');
    const badgeEl = modal.querySelector('#insight-header-badge');

    const renderNextChunk = () => {
        if (filteredItems.length === 0) {
            tbody.innerHTML = `<tr><td colspan="5" style="padding:40px 16px; text-align:center; color:#64748b;">조건에 해당하는 항목이 없습니다.</td></tr>`;
            footerEl.style.display = 'none';
            return;
        }

        const end = Math.min(renderedCount + PAGE_SIZE, filteredItems.length);
        const fragHtml = [];
        for (let i = renderedCount; i < end; i++) {
            const item = filteredItems[i];
            if (isGroupMode) {
                fragHtml.push(`
                <tr data-gid="${_escapeHtml(item.id)}" class="insight-row-item" style="border-bottom:1px solid rgba(255,255,255,0.05); cursor:pointer; transition:background 0.12s;"
                    onmouseover="this.style.background='rgba(56,189,248,0.08)'" onmouseout="this.style.background='transparent'">
                    <td style="padding:8px; text-align:center; color:#64748b; font-size:11px;">${i + 1}</td>
                    <td style="padding:8px 10px; font-weight:700; color:#f1f5f9;">
                        <span style="color:#38bdf8;">[${_escapeHtml(item.id)}]</span> ${_escapeHtml(item.name)}
                    </td>
                    <td style="padding:8px; text-align:center; font-weight:700; color:#fbbf24;">${item.count}개소</td>
                    <td style="padding:8px 10px; color:#94a3b8; font-size:11.5px;">${_escapeHtml(item.detail)}</td>
                    <td style="padding:8px 10px; text-align:center;">
                        <button type="button" data-action="group" data-gid="${_escapeHtml(item.id)}" style="padding:3px 8px; font-size:11px; background:rgba(56,189,248,0.16); color:#38bdf8; border:1px solid rgba(56,189,248,0.35); border-radius:4px; cursor:pointer;">편집</button>
                    </td>
                </tr>`);
            } else {
                const subOrg = [
                    item.group && item.group !== '-' ? `그룹 ${item.group}` : null,
                    item.office && item.office !== '-' ? item.office : null,
                    item.police && item.police !== '-' ? item.police : null
                ].filter(Boolean).join(' · ') || '-';
                fragHtml.push(`
                <tr data-jid="${_escapeHtml(item.id)}" class="insight-row-item" style="border-bottom:1px solid rgba(255,255,255,0.05); cursor:pointer; transition:background 0.12s;"
                    onmouseover="this.style.background='rgba(56,189,248,0.08)'" onmouseout="this.style.background='transparent'">
                    <td style="padding:8px; text-align:center; color:#64748b; font-size:11px;">${i + 1}</td>
                    <td style="padding:8px 10px;">
                        <div style="font-weight:700; color:#f1f5f9; font-size:12.5px;">${_escapeHtml(item.name)}</div>
                        <div style="font-size:10.5px; color:#64748b; font-family:monospace;">${_escapeHtml(item.id)}</div>
                    </td>
                    <td style="padding:8px; color:#94a3b8; font-size:11px; line-height:1.35;">${_escapeHtml(subOrg)}</td>
                    <td style="padding:8px; color:#38bdf8; font-size:11.5px; font-weight:600;">${_escapeHtml(item.detail || '-')}</td>
                    <td style="padding:8px; text-align:center; white-space:nowrap;">
                        <button type="button" data-action="detail" data-jid="${_escapeHtml(item.id)}" style="padding:3px 8px; font-size:11px; background:rgba(255,255,255,0.08); color:#e2e8f0; border:1px solid rgba(255,255,255,0.18); border-radius:4px; cursor:pointer;">상세</button>
                    </td>
                </tr>`);
            }
        }
        tbody.insertAdjacentHTML('beforeend', fragHtml.join(''));
        renderedCount = end;

        if (renderedCount < filteredItems.length) {
            footerEl.style.display = 'block';
            moreBtn.textContent = `+${Math.min(PAGE_SIZE, filteredItems.length - renderedCount)}개 더 보기 (${renderedCount.toLocaleString()} / ${filteredItems.length.toLocaleString()})`;
        } else {
            footerEl.style.display = 'none';
        }
    };

    const applyFilter = (resetScroll = true) => {
        const q = (searchInput.value || '').trim().toLowerCase();
        filteredItems = !q
            ? sourceItems
            : sourceItems.filter(it => {
                const hay = `${it.id} ${it.name} ${it.group || ''} ${it.office || ''} ${it.police || ''} ${it.detail || ''}`.toLowerCase();
                return hay.includes(q);
            });
        renderedCount = 0;
        tbody.innerHTML = '';
        if (resetScroll) scrollBox.scrollTop = 0;
        countEl.textContent = q
            ? `검색 ${filteredItems.length.toLocaleString()} / ${sourceItems.length.toLocaleString()}건`
            : `총 ${sourceItems.length.toLocaleString()}건`;
        renderNextChunk();
    };

    // 이벤트 위임 (행 클릭 및 버튼 클릭)
    tbody.onclick = (e) => {
        const btn = e.target.closest('button[data-action]');
        if (btn) {
            e.stopPropagation();
            if (btn.dataset.action === 'group') _jumpToGroup(btn.dataset.gid, closeFn);
            else if (btn.dataset.action === 'detail') _jumpToJunction(btn.dataset.jid, true, closeFn);
            return;
        }
        const row = e.target.closest('tr.insight-row-item');
        if (!row) return;
        if (isGroupMode && row.dataset.gid) {
            _jumpToGroup(row.dataset.gid, closeFn);
        } else if (row.dataset.jid) {
            _jumpToJunction(row.dataset.jid, false, closeFn);
        }
    };

    scrollBox.onscroll = () => {
        if (renderedCount < filteredItems.length && scrollBox.scrollTop + scrollBox.clientHeight >= scrollBox.scrollHeight - 120) {
            renderNextChunk();
        }
    };
    moreBtn.onclick = renderNextChunk;
    searchInput.oninput = () => applyFilter(true);

    modal.querySelector('#insight-list-csv').onclick = () => {
        _downloadInsightCsv(title, filteredItems, isGroupMode);
    };

    // 불일치 / 정상 탭 전환 지원 (예: micro_balance)
    if (altItemsList) {
        const tabPrimary = modal.querySelector('#insight-tab-primary');
        const tabAlt = modal.querySelector('#insight-tab-alt');
        const setTab = (useAlt) => {
            sourceItems = useAlt ? altItemsList : activeItemsInitial;
            badgeEl.textContent = `${sourceItems.length.toLocaleString()}개소`;
            tabPrimary.style.background = !useAlt ? 'rgba(239,68,68,0.18)' : 'rgba(255,255,255,0.04)';
            tabPrimary.style.borderColor = !useAlt ? '#ef4444' : '#334155';
            tabPrimary.style.color = !useAlt ? '#fca5a5' : '#94a3b8';
            tabAlt.style.background = useAlt ? 'rgba(16,185,129,0.18)' : 'rgba(255,255,255,0.04)';
            tabAlt.style.borderColor = useAlt ? '#10b981' : '#334155';
            tabAlt.style.color = useAlt ? '#6ee7b7' : '#94a3b8';
            applyFilter(true);
        };
        tabPrimary.onclick = () => setTab(false);
        tabAlt.onclick = () => setTab(true);
    }

    applyFilter(true);
    setTimeout(() => searchInput.focus(), 50);
}

window.showInsightDetail = function(id) {
    const data = INSIGHT_DETAILS[id];
    if (!data) return;

    const lists = window.LATEST_INSIGHT_LISTS || {};
    const items = lists[id] || [];
    const dyn = window.LATEST_INSIGHT_DYNAMIC;
    const isGroupMode = (id === 'macro_scale' || id === 'macro_max_scale');

    let dynamicHtml = '';
    if (dyn) {
        if (id === 'macro_max_cycle') {
            const list = (dyn.top5MaxCycles || []).map((j, i) => `<li>${i+1}위: ${_escapeHtml(j.name)} (${j.cycle}초)</li>`).join('');
            dynamicHtml = `<b>분석 모수:</b> 전체 ${dyn.totalJunctions.toLocaleString()}개 교차로<br><br><b style="color:#fbbf24;">📈 주기가 가장 긴 교차로 Top 5:</b><ul style="margin:5px 0 0 18px; padding:0;">${list || '<li>없음</li>'}</ul>`;
        } else if (id === 'macro_coord') {
            dynamicHtml = `<b>분석 모수:</b> 전체 ${dyn.totalJunctions.toLocaleString()}개 교차로 중 유효 연동 교차로 ${dyn.coordinatedJunctions.toLocaleString()}개`;
        } else if (id === 'macro_scale') {
            dynamicHtml = `<b>분석 모수:</b> 유효 연동 그룹 ${dyn.numGroups.toLocaleString()}개 (총 ${dyn.coordinatedJunctions.toLocaleString()}개 교차로)`;
        } else if (id === 'macro_max_scale') {
            const list = (dyn.top5Groups || []).map((g, i) => `<li>${i+1}위: 그룹 ${_escapeHtml(g[0])} (${g[1]}개소)</li>`).join('');
            dynamicHtml = `<b>분석 모수:</b> 유효 연동 그룹 ${dyn.numGroups.toLocaleString()}개<br><br><b style="color:#fbbf24;">🛣️ 최대 연동축 Top 5:</b><ul style="margin:5px 0 0 18px; padding:0;">${list || '<li>없음</li>'}</ul>`;
        } else if (id === 'macro_cycle' && dyn.baseCycle) {
            dynamicHtml = `<b>최빈 주기:</b> ${dyn.baseCycle}초 운영 교차로 ${items.length.toLocaleString()}개소`;
        } else if (id === 'micro_balance') {
            dynamicHtml = `<b>듀얼링 검증 대상:</b> ${(dyn.totalIntegrityCount || 0).toLocaleString()}개소 중 일치 ${(dyn.validIntegrityCount || 0).toLocaleString()}개소 / 불일치 ${items.length.toLocaleString()}개소`;
        } else if (id === 'micro_ped') {
            const list = (dyn.worstPedJunctions || []).map(x => `<li>${_escapeHtml(x.name)} (${x.val.toFixed(1)}초)</li>`).join('');
            dynamicHtml = `<b>분석 모수:</b> 보행 신호 보유 ${dyn.pedWaitJunctionCount.toLocaleString()}개 교차로<br><br><b style="color:#f87171;">⚠️ 보행자 지체 최악 Top 5:</b><ul style="margin:5px 0 0 18px; padding:0;">${list || '<li>없음</li>'}</ul>`;
        } else if (id === 'micro_clearance') {
            dynamicHtml = `<b>분석 모수:</b> ${dyn.hasSignalMapCount.toLocaleString()}개 교차로 중 이상치 ${items.length.toLocaleString()}건 검출`;
        }
    }

    const altItems = (id === 'micro_balance' && Array.isArray(lists.micro_balance_intact))
        ? lists.micro_balance_intact
        : null;

    _renderStatModalCore({
        id,
        title: data.title,
        def: data.def,
        calc: data.calc,
        meaning: data.meaning,
        items,
        altItems,
        altLabels: ['⚠️ 불일치', '✅ 정상 일치'],
        isGroupMode,
        dynamicHtml
    });
};

window.showAssetListDetail = function(token) {
    const assetStore = window.LATEST_ASSET_LISTS || {};
    const entry = assetStore[token];
    if (!entry) return;

    _renderStatModalCore({
        id: token,
        title: `📋 ${entry.title}`,
        def: `${entry.category} 분류에서 <b>${_escapeHtml(entry.title)}</b> 항목에 해당하는 교차로 전체 목록입니다.`,
        calc: `현재 적용된 STATS VIEW 필터(구청·경찰서·그룹) 내 일치 교차로 전수 집계`,
        meaning: `목록 내 교차로를 클릭하면 지도에서 위치를 즉시 확인할 수 있으며, 우측 상단 [CSV] 버튼으로 명단을 추출할 수 있습니다.`,
        items: entry.items || [],
        isGroupMode: false,
        accentColor: entry.color || '#38bdf8'
    });
};
