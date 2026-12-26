/**
 * scripts/sync_utic_daily.js
 * ──────────────────────────────────────────────────────────────
 * SIGMA_API 전용 원천 UTIC 데이터 일일 증분 동기화 배치 스크립트
 *
 * [데이터 분리 원칙 - 엄격 준수]
 *   - 쓰기 대상: 오직 SIGMA_API 전용 테이블
 *       1) utic_intersections  (교차로 마스터 + upd_dtime, custom_angles 보존)
 *       2) utic_signal_bundles (교차로별 원천 CRWD·CROP·SigMap JSON 번들)
 *   - SIGMA_SIM 테이블(junctions, tod_plans, signal_maps, groups 등)은
 *     절대 읽거나 쓰지 않습니다.
 *
 * [사용법]
 *   node scripts/sync_utic_daily.js --mode=daily --max-calls=200
 *   node scripts/sync_utic_daily.js --mode=daily --regions=L02,L29,L30 --dry-run
 *   node scripts/sync_utic_daily.js --mode=probe
 */

const path = require('path');
require('dotenv').config({ path: path.join(__dirname, '..', '.env') });

const axios = require('axios');
const xlsx = require('xlsx');
const supabase = require('../db');
const {
    buildBundleFromUticRaw,
    fetchUticJsonPages,
    saveToUticBundleTable
} = require('../services/utic_bundle');

// 현재 개방 확인된 활성 지역 (L02 인천, L29 대구, L30 대전)
const ACTIVE_REGIONS = ['L02', 'L29', 'L30'];

// 주 1회 개방 여부를 가볍게 탐침할 나머지 TSI 허브 대상 지역 코드
const PROBE_REGIONS = [
    'L03', 'L04', 'L05', 'L06', 'L07', 'L08', 'L09', 'L10', 'L11', 'L12',
    'L13', 'L14', 'L15', 'L16', 'L17', 'L18', 'L19', 'L20', 'L21', 'L23'
];

const UTIC_API_KEY = process.env.UTIC_API_KEY || '';
const UTIC_SERVICE_KEY = process.env.UTIC_SERVICE_KEY || UTIC_API_KEY;

const sleep = (ms) => new Promise(r => setTimeout(r, ms));

function parseArgs(argv) {
    const opts = {
        mode: 'daily',
        regions: null,
        maxCalls: 200,
        dryRun: false
    };
    for (const arg of argv.slice(2)) {
        if (arg.startsWith('--mode=')) opts.mode = arg.split('=')[1];
        else if (arg.startsWith('--regions=')) opts.regions = arg.split('=')[1].split(',').map(s => s.trim()).filter(Boolean);
        else if (arg.startsWith('--max-calls=')) opts.maxCalls = parseInt(arg.split('=')[1], 10) || 200;
        else if (arg === '--dry-run') opts.dryRun = true;
    }
    return opts;
}

function normalizeUpdDtime(val) {
    if (val === undefined || val === null || val === '') return null;
    if (typeof val === 'number' && !isNaN(val)) {
        return val;
    }
    const str = String(val).trim();
    if (!str) return null;
    const asNum = Number(str);
    if (!isNaN(asNum)) return asNum;
    // 날짜 문자열("YYYY-MM-DD HH:mm:ss") -> Excel serial date (double precision 호환)
    const isoLike = str.includes('T') ? str : str.replace(' ', 'T') + 'Z';
    const d = new Date(isoLike);
    if (!isNaN(d.getTime())) {
        return Math.round(((d.getTime() / 86400000) + 25569) * 1e6) / 1e6;
    }
    return null;
}

function parseCoord(val, intDigits) {
    if (!val) return 0;
    let s = String(val).trim();
    if (s.includes('.')) return parseFloat(s);
    if (s.length > intDigits) s = s.substring(0, intDigits) + '.' + s.substring(intDigits);
    return parseFloat(s) || 0;
}

async function fetchAllRows(buildQuery) {
    const all = [];
    let from = 0;
    const step = 1000;
    while (true) {
        const { data, error } = await buildQuery().range(from, from + step - 1);
        if (error) throw error;
        if (!data || data.length === 0) break;
        all.push(...data);
        if (data.length < step) break;
        from += step;
    }
    return all;
}

async function checkBundleTableExists() {
    const { error } = await supabase.from('utic_signal_bundles').select('region_cd').limit(1);
    if (error && error.code === 'PGRST205') return false;
    if (error) throw error;
    return true;
}

async function downloadCrossInfo(regionCode) {
    const apiRegion = regionCode === 'L01' ? '110' : regionCode;
    const url = `http://tsihub.utic.go.kr/tsi/api/CrossRoadInfoService/download/crossInfo?serviceKey=${UTIC_API_KEY}&srchCTId=${apiRegion}`;
    const res = await axios.get(url, { responseType: 'arraybuffer', timeout: 25000 });
    const wb = xlsx.read(res.data, { type: 'buffer' });
    const rows = xlsx.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]]);
    return Array.isArray(rows) ? rows : [];
}

async function syncRegionMaster(regionCode, dryRun) {
    const rawItems = await downloadCrossInfo(regionCode);
    if (rawItems.length === 0) {
        console.log(`[MASTER] ${regionCode}: 0건 반환 (건너뜀)`);
        return { records: [], changedItems: [] };
    }

    const existingRows = await fetchAllRows(() =>
        supabase.from('utic_intersections').select('int_no, upd_dtime, custom_angles').eq('region_cd', regionCode)
    );
    const existingMap = new Map();
    for (const r of existingRows) {
        existingMap.set(String(r.int_no), r);
    }

    const seen = new Set();
    const now = new Date().toISOString();
    const records = [];
    const changedItems = [];

    for (const item of rawItems) {
        const intNo = item.INT_NO || item.itstId;
        if (!intNo || seen.has(String(intNo))) continue;
        seen.add(String(intNo));

        const intNoStr = String(intNo);
        const updDtime = normalizeUpdDtime(item.UPD_DTIME);
        const prev = existingMap.get(intNoStr);

        const rec = {
            region_cd: regionCode,
            int_no: parseInt(intNo, 10),
            int_nm: item.INT_NM || item.itstNm,
            x_coord: parseCoord(item.X_COORD || item.lo, 3),
            y_coord: parseCoord(item.Y_COORD || item.la, 2),
            node_id: item.NODE_ID || null,
            origin_type: 'UTIC',
            upd_dtime: updDtime,
            custom_angles: (prev && prev.custom_angles) ? prev.custom_angles : {},
            updated_at: now
        };
        records.push(rec);

        // 신규 교차로이거나 upd_dtime이 변경된 경우만 신호 번들 증분 대상에 추가
        if (!prev || (updDtime !== null && String(prev.upd_dtime) !== String(updDtime))) {
            changedItems.push(rec);
        }
    }

    if (dryRun) {
        console.log(`[MASTER DRY-RUN] ${regionCode}: 총 ${records.length}건, 기존 ${existingRows.length}건, 신규/변경 ${changedItems.length}건`);
        return { records, changedItems };
    }

    // 기존 지역 레코드 교체 (custom_angles는 위에서 보존됨)
    await supabase.from('utic_intersections').delete().eq('region_cd', regionCode);
    const chunkSize = 1000;
    for (let i = 0; i < records.length; i += chunkSize) {
        const chunk = records.slice(i, i + chunkSize);
        const { error } = await supabase.from('utic_intersections').insert(chunk);
        if (error) throw new Error(`${regionCode} utic_intersections insert 실패: ${error.message}`);
    }

    console.log(`[MASTER OK] ${regionCode}: ${records.length}건 갱신 완료 (신규/변경 감지: ${changedItems.length}건)`);
    return { records, changedItems };
}

async function runDaily(opts) {
    if (!UTIC_API_KEY) {
        throw new Error('UTIC_API_KEY 환경변수가 설정되지 않았습니다.');
    }

    const regions = opts.regions || ACTIVE_REGIONS;
    let apiCalls = 0;

    console.log(`=== SIGMA_API 일일 증분 동기화 시작 (mode=daily, regions=${regions.join(',')}, maxCalls=${opts.maxCalls}, dryRun=${opts.dryRun}) ===`);

    const bundleTableExists = await checkBundleTableExists();
    if (!bundleTableExists) {
        console.warn('[WARN] public.utic_signal_bundles 테이블이 아직 생성되지 않았습니다.');
        console.warn('       sql/create_utic_signal_bundles.sql 을 Supabase SQL Editor에서 1회 실행해 주세요.');
        console.warn('       이번 실행은 utic_intersections(교차로 마스터 + upd_dtime)만 안전하게 갱신합니다.');
    }

    const enqueueWithBudget = async (url) => {
        if (apiCalls >= opts.maxCalls) {
            throw new Error('DAILY_BUDGET_EXCEEDED');
        }
        apiCalls++;
        const res = await axios.get(url, { timeout: 20000 });
        await sleep(300);
        return res;
    };

    for (const regionCode of regions) {
        try {
            apiCalls++; // download/crossInfo 1회
            const { changedItems } = await syncRegionMaster(regionCode, opts.dryRun);
            await sleep(500);

            if (!bundleTableExists || opts.dryRun) {
                if (opts.dryRun && bundleTableExists) {
                    console.log(`[BUNDLE DRY-RUN] ${regionCode}: 변경 대상 ${changedItems.length}건 (실제 호출 생략)`);
                }
                continue;
            }

            if (changedItems.length === 0) {
                console.log(`[BUNDLE SKIP] ${regionCode}: 변경된 교차로 없음 (외부 API 추가 호출 0회)`);
                continue;
            }

            // 기존 utic_signal_bundles의 upd_dtime 확인하여 이미 최신이면 스킵
            const existingBundles = await fetchAllRows(() =>
                supabase.from('utic_signal_bundles').select('int_no, upd_dtime').eq('region_cd', regionCode)
            );
            const bundleMap = new Map();
            existingBundles.forEach(b => bundleMap.set(String(b.int_no), b.upd_dtime));

            const targets = changedItems.filter(item => {
                const prevUpd = bundleMap.get(String(item.int_no));
                return prevUpd == null || (item.upd_dtime !== null && String(prevUpd) !== String(item.upd_dtime));
            });

            console.log(`[BUNDLE] ${regionCode}: 신호 번들 증분 수집 대상 ${targets.length}건 (잔여 호출 예산: ${opts.maxCalls - apiCalls}회)`);

            let savedCount = 0;
            for (const item of targets) {
                if (apiCalls + 3 > opts.maxCalls) {
                    console.log(`[BUDGET] 일일 호출 상한(${opts.maxCalls}회) 도달 → 다음 실행에서 이어서 수집합니다.`);
                    break;
                }

                try {
                    const [crwdItems, cropItems, sigMapItems] = await Promise.all([
                        fetchUticJsonPages({
                            service: 'PlanCrossRoadInfoService',
                            endpoint: 'getPlanCRWDInfo',
                            regionCode,
                            intNm: item.int_nm,
                            serviceKey: UTIC_SERVICE_KEY,
                            enqueueUticFetch: enqueueWithBudget,
                            maxPages: 1,
                            numOfRows: 20
                        }),
                        fetchUticJsonPages({
                            service: 'PlanCrossRoadInfoService',
                            endpoint: 'getPlanCROPInfo',
                            regionCode,
                            intNm: item.int_nm,
                            serviceKey: UTIC_SERVICE_KEY,
                            enqueueUticFetch: enqueueWithBudget,
                            maxPages: 2,
                            numOfRows: 200
                        }),
                        fetchUticJsonPages({
                            service: 'SigMapCrossRoadInfoService',
                            endpoint: 'getSigMapCRInfo',
                            regionCode,
                            intNm: item.int_nm,
                            serviceKey: UTIC_SERVICE_KEY,
                            enqueueUticFetch: enqueueWithBudget,
                            maxPages: 10,
                            numOfRows: 100
                        })
                    ]);

                    const built = buildBundleFromUticRaw(item.int_no, crwdItems, cropItems, sigMapItems);
                    if (built.hasData) {
                        const ok = await saveToUticBundleTable(supabase, {
                            regionCode,
                            intNo: item.int_no,
                            intNm: item.int_nm,
                            updDtime: item.upd_dtime !== null ? String(item.upd_dtime) : null,
                            bundle: {
                                source: 'utic',
                                weeklyPlans: built.weeklyPlans,
                                allTodPlans: built.allTodPlans,
                                globalPhasePlans: built.globalPhasePlans,
                                sigMapDataList: built.sigMapDataList
                            }
                        });
                        if (ok) savedCount++;
                    }
                } catch (err) {
                    if (err.message === 'DAILY_BUDGET_EXCEEDED') {
                        console.log(`[BUDGET] 일일 호출 상한(${opts.maxCalls}회) 도달 → 안전 종료.`);
                        break;
                    }
                    console.warn(`[BUNDLE ERR] ${regionCode}-${item.int_no} (${item.int_nm}):`, err.message);
                }
            }
            console.log(`[BUNDLE OK] ${regionCode}: ${savedCount}건 저장 완료`);
        } catch (err) {
            console.error(`[REGION ERR] ${regionCode}:`, err.response?.status || err.message);
        }
    }

    console.log(`=== 동기화 종료 (총 외부 UTIC API 호출: ${apiCalls} / ${opts.maxCalls}회) ===`);
}

async function runProbe(opts) {
    if (!UTIC_API_KEY) {
        throw new Error('UTIC_API_KEY 환경변수가 설정되지 않았습니다.');
    }
    const regions = opts.regions || PROBE_REGIONS;
    const newlyOpened = [];
    console.log(`=== TSI/UTIC 미개방 지역 주간 탐침 시작 (${regions.length}개 지역) ===`);

    for (const regionCode of regions) {
        try {
            const rows = await downloadCrossInfo(regionCode);
            if (rows.length > 0) {
                console.log(`[OPEN!] ${regionCode}: ${rows.length}건 개방 확인됨`);
                newlyOpened.push({ regionCode, count: rows.length });
            } else {
                console.log(`[EMPTY] ${regionCode}: 0건`);
            }
        } catch (err) {
            console.log(`[CLOSED] ${regionCode}: HTTP ${err.response?.status || err.message}`);
        }
        await sleep(500);
    }

    console.log(`=== 탐침 종료 (신규 개방 지역: ${newlyOpened.length}곳) ===`, newlyOpened);
}

async function main() {
    const opts = parseArgs(process.argv);
    if (opts.mode === 'probe') {
        await runProbe(opts);
    } else {
        await runDaily(opts);
    }
}

main().catch(err => {
    console.error('[FATAL]', err.message);
    process.exit(1);
});
