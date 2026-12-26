/**
 * services/utic_bundle.js
 * ──────────────────────────────────────────────────────────────
 * UTIC 교차로 신호계획(CRWD·CROP·SigMap) 통합 조회 서비스 (SIGMA_API 원천 계층)
 * 데이터 분리 원칙:
 *   - 쓰기 대상은 오직 SIGMA_API 전용 테이블(utic_signal_bundles)뿐.
 *   - SIGMA_SIM 테이블(junctions, tod_plans, signal_maps)은 절대 수정하지 않음.
 * 조회 우선순위:
 *   1순위: 24시간 서버 인메모리 캐시
 *   2순위: SIGMA_API 전용 원천 테이블 (utic_signal_bundles)
 *   3순위: (테이블 미생성 시 임시 호환) SIGMA_SIM 테이블 읽기 전용 폴백
 *   4순위: 외부 UTIC Open API 1회 수집 폴백 (성공 시 utic_signal_bundles에 저장)
 */

const DAY_CACHE_TTL_MS = 24 * 60 * 60 * 1000;
const MAX_CACHE_ENTRIES = 1500;
const signalBundleCache = new Map();

// weekly_plan 문자열 ("월;화;수;목;금;토;일") -> UTIC PLAN_DY ('1'=일, '2'=월 ... '7'=토)
const WEEKLY_IDX_TO_UTIC_DY = ['2', '3', '4', '5', '6', '7', '1'];

function parseWeeklyPlanStr(weeklyPlanStr) {
    const weeklyPlans = {};
    if (!weeklyPlanStr || typeof weeklyPlanStr !== 'string') return weeklyPlans;
    const parts = weeklyPlanStr.split(';').map(s => s.trim());
    for (let i = 0; i < 7; i++) {
        if (parts[i]) {
            weeklyPlans[WEEKLY_IDX_TO_UTIC_DY[i]] = String(parts[i]);
        }
    }
    return weeklyPlans;
}

function isSameSplit(p1, p2) {
    if (p1.cycle !== p2.cycle) return false;
    for (let i = 1; i <= 8; i++) {
        if (p1[`A_RING_${i}_PHASE_VAL`] !== p2[`A_RING_${i}_PHASE_VAL`]) return false;
        if (p1[`B_RING_${i}_PHASE_VAL`] !== p2[`B_RING_${i}_PHASE_VAL`]) return false;
    }
    return true;
}

function assignGlobalPhasePlans(plansMap) {
    for (const key of Object.keys(plansMap)) {
        plansMap[key] = plansMap[key].filter(p => p.cycle > 0);
        plansMap[key].sort((a, b) => a.startMins - b.startMins);
    }

    const uniqueSplits = [];
    for (const key of Object.keys(plansMap)) {
        for (const matched of plansMap[key]) {
            if (!uniqueSplits.find(gp => isSameSplit(gp, matched))) {
                uniqueSplits.push({ ...matched });
            }
        }
    }

    uniqueSplits.sort((a, b) => {
        if (a.cycle !== b.cycle) return a.cycle - b.cycle;
        if (a.offset !== b.offset) return a.offset - b.offset;
        return 0;
    });

    uniqueSplits.forEach((split, idx) => {
        split.globalIdx = idx + 1;
    });

    for (const key of Object.keys(plansMap)) {
        for (const matched of plansMap[key]) {
            const existing = uniqueSplits.find(gp => isSameSplit(gp, matched));
            if (existing) matched.planIdxNo = String(existing.globalIdx);
        }
    }

    return uniqueSplits;
}

function buildBundleFromDbRows(junctionRow, todRows, mapRows) {
    const weeklyPlans = parseWeeklyPlanStr(junctionRow?.weekly_plan);

    // 1. TOD 계획 변환 (tod_plans -> allTodPlans)
    const plansMap = {};
    for (let i = 1; i <= 10; i++) plansMap[String(i)] = [];

    for (const row of (todRows || [])) {
        const pno = String(row.day_plan);
        if (!plansMap[pno]) plansMap[pno] = [];
        const timePlans = Array.isArray(row.time_plans) ? row.time_plans : [];
        const planTp = row.signal_map !== undefined && row.signal_map !== null ? row.signal_map : 0;

        for (const tp of timePlans) {
            if (!tp || tp.h === undefined || tp.h < 0) continue;
            const hh = parseInt(tp.h, 10) || 0;
            const mm = parseInt(tp.m, 10) || 0;
            const startMins = hh * 60 + mm;

            const splitA = Array.isArray(tp.splitA) ? tp.splitA : [];
            const splitB = Array.isArray(tp.splitB) ? tp.splitB : [];

            const entry = {
                planNo: pno,
                planIdxNo: String(tp.idx || tp.slot_idx || '-'),
                planTp,
                operPlanTm: `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`,
                startMins,
                cycle: parseInt(tp.cycle, 10) || 0,
                offset: parseInt(tp.offset, 10) || 0
            };

            let sumA = 0;
            let sumB = 0;
            for (let i = 1; i <= 8; i++) {
                const aVal = parseInt(splitA[i - 1], 10) || 0;
                const bVal = parseInt(splitB[i - 1], 10) || 0;
                entry[`A_RING_${i}_PHASE_VAL`] = aVal;
                entry[`B_RING_${i}_PHASE_VAL`] = bVal;
                sumA += aVal;
                sumB += bVal;
            }
            const calculatedCycle = Math.max(sumA, sumB);
            if (calculatedCycle > 0) entry.cycle = calculatedCycle;

            if (entry.cycle > 0) plansMap[pno].push(entry);
        }
    }

    const hasTodData = Object.values(plansMap).some(arr => arr.length > 0);
    const globalPhasePlans = assignGlobalPhasePlans(plansMap);

    // 2. 만약 weekly_plan이 비어있으면 실제 존재하는 첫 번째 일계획을 기본값으로 채움
    if (Object.keys(weeklyPlans).length === 0 && hasTodData) {
        const firstPlanNo = Object.keys(plansMap).find(k => plansMap[k].length > 0);
        if (firstPlanNo) {
            for (let d = 1; d <= 7; d++) weeklyPlans[String(d)] = firstPlanNo;
        }
    }

    // 3. 시그널맵 변환 (signal_maps.raw_steps -> sigMapDataList)
    const sigMapDataList = [];
    for (const row of (mapRows || [])) {
        const raw = row.raw_steps || {};
        const ringA = Array.isArray(raw.stepsA) ? [...raw.stepsA] : [];
        const ringB = Array.isArray(raw.stepsB) ? [...raw.stepsB] : [];
        ringA.sort((a, b) => (a.stepNo || 0) - (b.stepNo || 0));
        ringB.sort((a, b) => (a.stepNo || 0) - (b.stepNo || 0));

        if (ringA.length > 0 || ringB.length > 0) {
            sigMapDataList.push({
                planTp: String(row.map_idx ?? 0),
                ringA,
                ringB
            });
        }
    }
    sigMapDataList.sort((a, b) => parseInt(a.planTp, 10) - parseInt(b.planTp, 10));

    return {
        hasData: hasTodData || sigMapDataList.length > 0,
        weeklyPlans,
        allTodPlans: plansMap,
        globalPhasePlans,
        sigMapDataList
    };
}

function buildBundleFromUticRaw(intNo, crwdItems, cropItems, sigMapItems) {
    // 1. CRWD -> weeklyPlans
    const weeklyPlans = {};
    for (const item of (crwdItems || [])) {
        if (intNo && item.INT_NO && String(item.INT_NO) !== String(intNo)) continue;
        if (item.PLAN_DY !== undefined && item.INT_PLAN_NO !== undefined) {
            weeklyPlans[String(item.PLAN_DY)] = String(item.INT_PLAN_NO);
        }
    }

    // 2. CROP -> allTodPlans
    const plansMap = {};
    for (let i = 1; i <= 10; i++) plansMap[String(i)] = [];

    for (const item of (cropItems || [])) {
        const itemIntNo = item.INT_NO || item.itstId;
        if (intNo && itemIntNo && String(itemIntNo) !== String(intNo)) continue;
        const pno = String(item.INT_PLAN_NO || item.planNo || '-');
        if (!plansMap[pno]) continue;

        const hh = parseInt(item.OPER_PLAN_HH || item.operPlanHh || 0, 10);
        const mm = parseInt(item.OPER_PLAN_MI || item.operPlanMi || 0, 10);
        const entry = {
            planNo: pno,
            planIdxNo: String(item.INT_PLAN_IDX_NO || item.planIdxNo || '-'),
            operPlanTm: `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`,
            startMins: hh * 60 + mm,
            cycle: parseInt(item.INT_OPER_CYCLE_VAL || item.cycle || 120, 10),
            offset: parseInt(item.INT_OPER_OFFSET_VAL || item.offset || 0, 10)
        };

        let sumA = 0;
        let sumB = 0;
        for (let i = 1; i <= 8; i++) {
            entry[`A_RING_${i}_PHASE_VAL`] = parseInt(item[`A_RING_${i}_PHASE_VAL`] || 0, 10);
            entry[`B_RING_${i}_PHASE_VAL`] = parseInt(item[`B_RING_${i}_PHASE_VAL`] || 0, 10);
            sumA += entry[`A_RING_${i}_PHASE_VAL`];
            sumB += entry[`B_RING_${i}_PHASE_VAL`];
        }
        const calculatedCycle = Math.max(sumA, sumB);
        if (calculatedCycle > 0) entry.cycle = calculatedCycle;
        if (entry.cycle > 0) plansMap[pno].push(entry);
    }

    const globalPhasePlans = assignGlobalPhasePlans(plansMap);

    // 3. SigMap -> sigMapDataList
    const plans = {};
    for (const item of (sigMapItems || [])) {
        if (intNo && item.INT_NO && String(item.INT_NO) !== String(intNo)) continue;
        const planTp = String(item.PLAN_TP ?? item.PLAN_NO ?? '0');
        const ringNo = parseInt(item.RING_NO || 0, 10);
        const step = {
            stepNo: parseInt(item.STEP_NO || 0, 10),
            minTm: parseInt(item.MIN_TM || 0, 10),
            maxTm: parseInt(item.MAX_TM || 0, 10),
            eop: parseInt(item.EOP || 0, 10)
        };
        for (let k = 1; k <= 8; k++) {
            step[`car${k}`] = parseInt(item[`CAR${k}`] || 0, 10);
            step[`ped${k}`] = parseInt(item[`PED${k}`] || 0, 10);
        }
        if (!plans[planTp]) plans[planTp] = { planTp, ringA: [], ringB: [] };
        if (ringNo === 0) plans[planTp].ringA.push(step);
        else if (ringNo === 1) plans[planTp].ringB.push(step);
    }

    const sigMapDataList = Object.values(plans).map(p => {
        p.ringA.sort((a, b) => a.stepNo - b.stepNo);
        p.ringB.sort((a, b) => a.stepNo - b.stepNo);
        return p;
    }).sort((a, b) => parseInt(a.planTp, 10) - parseInt(b.planTp, 10));

    const hasTod = Object.values(plansMap).some(arr => arr.length > 0);
    return {
        hasData: hasTod || sigMapDataList.length > 0,
        weeklyPlans,
        allTodPlans: plansMap,
        globalPhasePlans,
        sigMapDataList
    };
}

async function fetchUticJsonPages({ service, endpoint, regionCode, intNm, serviceKey, enqueueUticFetch, maxPages = 10, numOfRows = 100 }) {
    const allItems = [];
    let pageNo = 1;
    let totPage = 1;

    while (pageNo <= totPage && pageNo <= maxPages) {
        const url = `http://tsihub.utic.go.kr/tsi/api/${service}/${endpoint}?type=json&srchCTId=${encodeURIComponent(regionCode)}&srchCRNm=${encodeURIComponent(intNm)}&pageNo=${pageNo}&numOfRows=${numOfRows}&serviceKey=${serviceKey}`;
        const res = await enqueueUticFetch(url);
        let data = res && res.data;
        if (typeof data === 'string') {
            try { data = JSON.parse(data); } catch (e) { break; }
        }
        if (!Array.isArray(data) || data.length < 2) break;
        const meta = data[0];
        totPage = parseInt(meta.totPage, 10) || 1;
        allItems.push(...data.slice(1));
        pageNo++;
    }
    return allItems;
}

async function fetchFromUticBundleTable(supabase, regionCode, intNo) {
    if (!supabase || !intNo) return { exists: true, bundle: null };
    const { data, error } = await supabase
        .from('utic_signal_bundles')
        .select('region_cd, int_no, int_nm, upd_dtime, source, weekly_plans, all_tod_plans, global_phase_plans, sig_map_data_list, updated_at')
        .eq('region_cd', regionCode)
        .eq('int_no', String(intNo))
        .limit(1);

    if (error) {
        if (error.code === 'PGRST205') return { exists: false, bundle: null };
        throw error;
    }
    if (!data || data.length === 0) return { exists: true, bundle: null };

    const row = data[0];
    return {
        exists: true,
        bundle: {
            success: true,
            source: 'utic_db',
            junctionId: `${row.region_cd}-${row.int_no}`,
            updDtime: row.upd_dtime || null,
            serverTime: new Date().toISOString(),
            weeklyPlans: row.weekly_plans || {},
            allTodPlans: row.all_tod_plans || {},
            globalPhasePlans: Array.isArray(row.global_phase_plans) ? row.global_phase_plans : [],
            sigMapDataList: Array.isArray(row.sig_map_data_list) ? row.sig_map_data_list : []
        }
    };
}

async function saveToUticBundleTable(supabase, { regionCode, intNo, intNm, updDtime = null, bundle }) {
    if (!supabase || !intNo || !bundle) return false;
    const now = new Date().toISOString();
    const { error } = await supabase
        .from('utic_signal_bundles')
        .upsert({
            region_cd: String(regionCode),
            int_no: String(intNo),
            int_nm: intNm || null,
            upd_dtime: updDtime || null,
            source: bundle.source || 'utic',
            weekly_plans: bundle.weeklyPlans || {},
            all_tod_plans: bundle.allTodPlans || {},
            global_phase_plans: Array.isArray(bundle.globalPhasePlans) ? bundle.globalPhasePlans : [],
            sig_map_data_list: Array.isArray(bundle.sigMapDataList) ? bundle.sigMapDataList : [],
            synced_at: now,
            updated_at: now
        }, { onConflict: 'region_cd,int_no' });

    if (error) {
        if (error.code !== 'PGRST205') {
            console.warn(`[UTIC Bundle] upsert failed for ${regionCode}-${intNo}:`, error.message);
        }
        return false;
    }
    return true;
}

async function fetchFromSupabase(supabase, regionCode, intNo) {
    if (!supabase || !intNo) return null;
    const directId = `${regionCode}-${intNo}`;

    let junctionRow = null;
    let targetId = directId;

    const { data: jDirect } = await supabase
        .from('junctions')
        .select('id, region_cd, name, api_int_no, weekly_plan')
        .eq('id', directId)
        .limit(1);

    if (jDirect && jDirect.length > 0) {
        junctionRow = jDirect[0];
    } else {
        const { data: jByApi } = await supabase
            .from('junctions')
            .select('id, region_cd, name, api_int_no, weekly_plan')
            .eq('region_cd', regionCode)
            .eq('api_int_no', String(intNo))
            .limit(1);
        if (jByApi && jByApi.length > 0) {
            junctionRow = jByApi[0];
            targetId = junctionRow.id;
        }
    }

    const [todRes, mapRes] = await Promise.all([
        supabase.from('tod_plans').select('id, day_plan, signal_map, time_plans').eq('id', targetId).order('day_plan'),
        supabase.from('signal_maps').select('id, map_idx, raw_steps').eq('id', targetId).order('map_idx')
    ]);

    const todRows = (!todRes.error && Array.isArray(todRes.data)) ? todRes.data : [];
    const mapRows = (!mapRes.error && Array.isArray(mapRes.data)) ? mapRes.data : [];

    if (todRows.length === 0 && mapRows.length === 0) return null;

    const built = buildBundleFromDbRows(junctionRow, todRows, mapRows);
    if (!built.hasData) return null;

    return {
        success: true,
        source: 'db',
        junctionId: targetId,
        serverTime: new Date().toISOString(),
        weeklyPlans: built.weeklyPlans,
        allTodPlans: built.allTodPlans,
        globalPhasePlans: built.globalPhasePlans,
        sigMapDataList: built.sigMapDataList
    };
}

function setCacheEntry(cacheKey, promise) {
    signalBundleCache.set(cacheKey, { timestamp: Date.now(), promise });
    if (signalBundleCache.size > MAX_CACHE_ENTRIES) {
        signalBundleCache.delete(signalBundleCache.keys().next().value);
    }
}

function clearSignalBundleCache(prefix = null) {
    if (!prefix) {
        signalBundleCache.clear();
        return;
    }
    for (const key of signalBundleCache.keys()) {
        if (key.startsWith(prefix)) signalBundleCache.delete(key);
    }
}

async function getUticSignalBundle({
    supabase,
    regionCode,
    intNo,
    intNm,
    serviceKey,
    enqueueUticFetch,
    forceRefresh = false
}) {
    const rCode = String(regionCode || 'L02').trim();
    const iNo = String(intNo || '').trim();
    const iNm = String(intNm || '').trim();
    const cacheKey = `${rCode}:${iNo || iNm}`;

    const now = Date.now();
    if (!forceRefresh && signalBundleCache.has(cacheKey)) {
        const cached = signalBundleCache.get(cacheKey);
        if (now - cached.timestamp < DAY_CACHE_TTL_MS) {
            try {
                const payload = await cached.promise;
                return { ...payload, cached: true };
            } catch (e) {
                signalBundleCache.delete(cacheKey);
            }
        } else {
            signalBundleCache.delete(cacheKey);
        }
    }

    const fetchPromise = (async () => {
        let bundleTableAvailable = true;

        // 1. SIGMA_API 전용 원천 테이블(utic_signal_bundles) 최우선 조회
        if (!forceRefresh) {
            try {
                const { exists, bundle } = await fetchFromUticBundleTable(supabase, rCode, iNo);
                bundleTableAvailable = exists;
                if (bundle) return bundle;
            } catch (err) {
                console.warn(`[UTIC Bundle] utic_signal_bundles lookup failed for ${cacheKey}:`, err.message);
            }

            // 2. (전환기 읽기 전용 폴백) utic_signal_bundles 미생성 또는 미적재 시 기존 DB 읽기 전용 조회
            try {
                const dbBundle = await fetchFromSupabase(supabase, rCode, iNo);
                if (dbBundle) return dbBundle;
            } catch (err) {
                console.warn(`[UTIC Bundle] legacy DB read-only fallback failed for ${cacheKey}:`, err.message);
            }
        }

        // 3. DB 미적재 지역만 외부 UTIC Open API 1회 수집 폴백 (SIGMA_API 전용 테이블에만 저장)
        if (!iNm || !serviceKey) {
            return {
                success: true,
                source: 'empty',
                serverTime: new Date().toISOString(),
                weeklyPlans: {},
                allTodPlans: {},
                globalPhasePlans: [],
                sigMapDataList: []
            };
        }

        const [crwdItems, cropItems, sigMapItems] = await Promise.all([
            fetchUticJsonPages({
                service: 'PlanCrossRoadInfoService',
                endpoint: 'getPlanCRWDInfo',
                regionCode: rCode,
                intNm: iNm,
                serviceKey,
                enqueueUticFetch,
                maxPages: 1,
                numOfRows: 20
            }).catch(() => []),
            fetchUticJsonPages({
                service: 'PlanCrossRoadInfoService',
                endpoint: 'getPlanCROPInfo',
                regionCode: rCode,
                intNm: iNm,
                serviceKey,
                enqueueUticFetch,
                maxPages: 2,
                numOfRows: 200
            }).catch(() => []),
            fetchUticJsonPages({
                service: 'SigMapCrossRoadInfoService',
                endpoint: 'getSigMapCRInfo',
                regionCode: rCode,
                intNm: iNm,
                serviceKey,
                enqueueUticFetch,
                maxPages: 10,
                numOfRows: 100
            }).catch(() => [])
        ]);

        const built = buildBundleFromUticRaw(iNo, crwdItems, cropItems, sigMapItems);
        const resultBundle = {
            success: true,
            source: built.hasData ? 'utic' : 'empty',
            serverTime: new Date().toISOString(),
            weeklyPlans: built.weeklyPlans,
            allTodPlans: built.allTodPlans,
            globalPhasePlans: built.globalPhasePlans,
            sigMapDataList: built.sigMapDataList
        };

        if (built.hasData && bundleTableAvailable) {
            saveToUticBundleTable(supabase, {
                regionCode: rCode,
                intNo: iNo,
                intNm: iNm,
                bundle: resultBundle
            }).catch(() => {});
        }

        return resultBundle;
    })();

    setCacheEntry(cacheKey, fetchPromise);

    try {
        return await fetchPromise;
    } catch (err) {
        signalBundleCache.delete(cacheKey);
        throw err;
    }
}

module.exports = {
    getUticSignalBundle,
    clearSignalBundleCache,
    buildBundleFromDbRows,
    buildBundleFromUticRaw,
    fetchUticJsonPages,
    saveToUticBundleTable,
    parseWeeklyPlanStr
};
