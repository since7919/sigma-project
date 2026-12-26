/**
 * SIGMA Backend - 공용 설정 / 캐시 / DB 쓰기 큐 / CSV 유틸리티 (services/shared.js)
 */
const axios = require('axios');
const path = require('path');
const fs = require('fs');
const supabase = require('../db');
const { ADMIN_WRITE_PASSWORD, isValidAdminPassword, requireAdminPassword } = require('../middleware/auth');
const { recordAudit, getAuditLogs, getAuditLogsAsync, extractClientIp } = require('../middleware/audit_log');

const BASE_DIR = path.resolve(__dirname, '..');
const CSV_CACHE = {};
const PORT = process.env.PORT || 3000;
const HOST = '0.0.0.0';
const UTIC_API_KEY = process.env.UTIC_API_KEY;
const UTIC_SERVICE_KEY = process.env.UTIC_SERVICE_KEY;
const SEOUL_API_KEY = process.env.SEOUL_API_KEY;
const DOTHOME_BRIDGE_URL = process.env.DOTHOME_BRIDGE_URL || '';
const BRIDGE_SECRET_KEY = process.env.BRIDGE_SECRET_KEY;


function isValidProxyUrl(urlStr) {
  try {
    const parsed = new URL(urlStr);
    const allowedHosts = ['tsihub.utic.go.kr', 't-data.seoul.go.kr'];
    return allowedHosts.includes(parsed.hostname);
  } catch (e) {
    return false;
  }
}

function sendErrorResponse(res, error, defaultMessage = '서버 내부 오류가 발생했습니다.') {
  console.error(error);
  res.status(500).json({
    error: error.message || defaultMessage,
    details: error.stack
  });
}

async function fetchAllSupabase(queryBuilderFn) {
  let allData = [];
  let from = 0;
  const step = 1000;
  while (true) {
    const { data, error } = await queryBuilderFn().range(from, from + step - 1);
    
    if (!data || data.length === 0) break;
    allData = allData.concat(data);
    if (data.length < step) break;
    from += step;
  }
  return allData;
}

async function fetchUrl(url, timeoutMs = 12000) {
  if (!isValidProxyUrl(url)) {
    throw new Error('허용되지 않은 외부 URL 요청입니다.');
  }
  if (DOTHOME_BRIDGE_URL && !DOTHOME_BRIDGE_URL.includes('your-dothome-domain') && DOTHOME_BRIDGE_URL.trim() !== '') {
    if (!BRIDGE_SECRET_KEY) {
      throw new Error('BRIDGE_SECRET_KEY가 설정되지 않았습니다.');
    }
    return await axios.get(DOTHOME_BRIDGE_URL, {
      params: { url: url },
      headers: { 'X-Secret-Token': BRIDGE_SECRET_KEY },
      timeout: timeoutMs
    });
  }
  // 브릿지 설정이 없으면 백엔드(Node.js)에서 직접 호출 (CORS 제한 없음)
  return await axios.get(url, { timeout: timeoutMs });
}

// 하버사인 거리 계산 함수 (단위: km)
function getDistance(lat1, lon1, lat2, lon2) {
  const R = 6371; // 지구 반지름
  const dLat = (lat2 - lat1) * Math.PI / 180;
  const dLon = (lon2 - lon1) * Math.PI / 180;
  const a = 
    Math.sin(dLat/2) * Math.sin(dLat/2) +
    Math.cos(lat1 * Math.PI / 180) * Math.cos(lat2 * Math.PI / 180) * 
    Math.sin(dLon/2) * Math.sin(dLon/2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1-a));
  return R * c;
}

// 1-2-N. 가장 가까운 API 교차로 조회 (위치 기반)


const logHistory = [];
const originalLog = console.log;
const originalError = console.error;
console.log = function(...args) {
    logHistory.push('[LOG] ' + args.map(a => typeof a === 'object' ? JSON.stringify(a) : a).join(' '));
    if (logHistory.length > 200) logHistory.shift();
    originalLog.apply(console, args);
};
console.error = function(...args) {
    logHistory.push('[ERR] ' + args.map(a => typeof a === 'object' ? JSON.stringify(a) : a).join(' '));
    if (logHistory.length > 200) logHistory.shift();
    originalError.apply(console, args);
};

async function ensureDbVersion(force = false) {
  if (global.SIGMA_DB_VERSION && !force) return global.SIGMA_DB_VERSION;
  let debugInfo = null;
  let errorInfo = null;
  try {
    const [jRes, sRes, mRes, metaRes] = await Promise.all([
      supabase.from('junctions').select('updated_at').order('updated_at', { ascending: false }).limit(1),
      supabase.from('intersection_stats').select('updated_at').order('updated_at', { ascending: false }).limit(1),
      supabase.from('signal_maps').select('updated_at').order('updated_at', { ascending: false }).limit(1),
      supabase.from('sim_csv_storage').select('updated_at').eq('file_name', '_db_meta_version.json').maybeSingle()
    ]);
    const dates = [
      jRes.data?.[0]?.updated_at,
      sRes.data?.[0]?.updated_at,
      mRes.data?.[0]?.updated_at,
      metaRes.data?.updated_at
    ].filter(d => d).map(d => new Date(d).getTime());
    debugInfo = { j: jRes, s: sRes, m: mRes, meta: metaRes };

    if (dates.length > 0) {
      global.SIGMA_DB_VERSION = Math.max(...dates) + "_v6";
    } else {
      global.SIGMA_DB_VERSION = null;
    }
  } catch (e) {
    errorInfo = e.message;
    global.SIGMA_DB_VERSION = null;
  }
  global.SIGMA_DB_DEBUG = { debugInfo, errorInfo };
  return global.SIGMA_DB_VERSION;
}


const STATS_CSV_HEADERS = [
  'ID', 'Seq', 'PlanType',
  'FlashGreen', 'FlashAll', 'FlashTimed', 'EmgFireSt', 'EmgFireTr', 'EtcOper', 'EtcSpare1',
  'lane_N', 'lane_E', 'lane_S', 'lane_W', 'lane_NE', 'lane_SE', 'lane_SW', 'lane_NW',
  'ZoneChild', 'ZoneOld', 'ZoneDis', 'cwDiag', 'cwTwo', 'cwIsland',
  'ResRed', 'ResGreen', 'AuxLeft', 'AuxRight', 'FloorSignal',
  'leftProt', 'leftPerm', 'leftPplt', 'leftPdlt', 'leftST', 'Leadlag', 'UtSig', 'rightSig', 'channelSig',
  'PedEarly', 'pedLpi', 'pedSpd07', 'PedExtend', 'pedMulti', 'PedSync', 'PedAutoExtend', 'pedLag'
];

const csvHeaderToStatsDbCol = (h) => {
  if (String(h).toUpperCase() === 'ID') return 'id';
  return String(h).replace(/^([A-Z])/, m => m.toLowerCase()).replace(/([A-Z])/g, m => '_' + m.toLowerCase());
};

const escapeCsvCell = (v) => '"' + String(v ?? '').replace(/"/g, '""') + '"';
const STATS_DB_COLUMNS = STATS_CSV_HEADERS.map(csvHeaderToStatsDbCol);
const dbStatsRowToCsvLine = (r) => STATS_DB_COLUMNS.map(col => escapeCsvCell(r[col] ?? '')).join(',');

const stripCsvRowsByJid = (lines, jid) => {
  const target = String(jid);
  return lines.filter(l => {
    const trimmed = l.replace(/^\ufeff/, '').trim();
    if (!trimmed) return false;
    const firstCol = trimmed.split(',')[0].trim().replace(/^"|"$/g, '');
    return firstCol !== target;
  });
};

const patchLocalCsvCache = async (updates) => {
    try {
        const scratchDir = path.join(BASE_DIR, 'scratch');
        let patchedAny = false;
        const patchedFiles = [];

        if (fs.existsSync(scratchDir)) {
            const updatesByRegion = new Map();
            for (const update of updates) {
                const m = String(update.jid || '').match(/^([A-Za-z0-9]+)-/);
                const regionCode = m ? m[1] : 'L01';
                if (!updatesByRegion.has(regionCode)) updatesByRegion.set(regionCode, []);
                updatesByRegion.get(regionCode).push(update);
            }

            for (const [regionCode, regionUpdates] of updatesByRegion.entries()) {
                const filesToPatch = [
                    `db_${regionCode}_intersections.csv`,
                    `db_${regionCode}_signal_maps.csv`,
                    `db_${regionCode}_tod_plans.csv`,
                    `db_${regionCode}_stats.csv`
                ];

                for (const file of filesToPatch) {
                    const cacheFilePath = path.join(scratchDir, 'cache_' + file);
                    if (!fs.existsSync(cacheFilePath)) continue;

                    let lines = fs.readFileSync(cacheFilePath, 'utf8').split(/\r?\n/);

                    for (const update of regionUpdates) {
                        const { jid, interCsvLine, mapCsvLines, todCsvLines, statsCsvLines } = update;
                        if (file === `db_${regionCode}_intersections.csv` && interCsvLine) {
                            lines = stripCsvRowsByJid(lines, jid);
                            lines.push(interCsvLine);
                        } else if (file === `db_${regionCode}_signal_maps.csv` && mapCsvLines) {
                            lines = stripCsvRowsByJid(lines, jid);
                            mapCsvLines.split(/\r?\n/).filter(l => l.trim()).forEach(l => lines.push(l));
                        } else if (file === `db_${regionCode}_tod_plans.csv` && todCsvLines) {
                            lines = stripCsvRowsByJid(lines, jid);
                            todCsvLines.split(/\r?\n/).filter(l => l.trim()).forEach(l => lines.push(l));
                        } else if (file === `db_${regionCode}_stats.csv` && statsCsvLines) {
                            lines = stripCsvRowsByJid(lines, jid);
                            const statLines = statsCsvLines.split(/\r?\n/).filter(l => l.trim());
                            for (let i = 1; i < statLines.length; i++) {
                                lines.push(statLines[i]);
                            }
                        }
                    }
                    fs.writeFileSync(cacheFilePath, lines.join('\n'));
                    patchedAny = true;
                    patchedFiles.push({ file, cacheFilePath });
                }
            }
        }

        global.SIGMA_DB_VERSION = Date.now() + '_v5';
        try {
            const metaNow = new Date().toISOString();
            await supabase.from('sim_csv_storage').upsert({
                file_name: '_db_meta_version.json',
                file_content: JSON.stringify({ updatedAt: metaNow, version: global.SIGMA_DB_VERSION }),
                updated_at: metaNow
            }, { onConflict: 'file_name' });
        } catch (metaErr) {
            console.warn('[Cache] _db_meta_version upsert warning:', metaErr.message);
        }
        if (patchedAny) {
            (async () => {
                for (const { file, cacheFilePath } of patchedFiles) {
                    if (fs.existsSync(cacheFilePath)) {
                        await uploadToCDN(cacheFilePath, `cache_${file}_${global.SIGMA_DB_VERSION}.csv`).catch(console.error);
                    }
                }
            })();
            console.log('[Cache] Successfully patched CSV cache and updated SIGMA_DB_VERSION to', global.SIGMA_DB_VERSION);
        } else {
            console.log('[Cache] Bumped SIGMA_DB_VERSION after DB update:', global.SIGMA_DB_VERSION);
        }
        return true;
    } catch(e) {
        console.error('[Cache] Error patching cache:', e);
        return false;
    }
};


const uploadToCDN = async (filePath, cdnFilename) => {
    try {
        const fileBuffer = fs.readFileSync(filePath);
        const { data, error } = await supabase.storage.from('sigma-data').upload(cdnFilename, fileBuffer, {
            contentType: 'text/csv; charset=utf-8',
            upsert: true
        });
        if (error) {
            if (error.message && (error.message.includes('bucket') || error.message.includes('not found') || error.message.includes('find'))) {
                console.log("[CDN] Bucket sigma-data not found, creating...");
                await supabase.storage.createBucket('sigma-data', { public: true });
                const { error: retryErr } = await supabase.storage.from('sigma-data').upload(cdnFilename, fileBuffer, {
                    contentType: 'text/csv; charset=utf-8',
                    upsert: true
                });
                if (retryErr) console.error("[CDN Retry Error]", retryErr);
                else console.log(`[CDN] Created bucket and uploaded ${cdnFilename}`);
            } else {
                console.error("[CDN Upload Error]", error);
            }
        } else {
            console.log(`[CDN] Successfully uploaded ${cdnFilename}`);
        }
    } catch(err) {
        console.error("[CDN Exception]", err);
    }
};
const deleteJunctionFromLocalCsvCache = (jid) => {
    try {
        const scratchDir = path.join(BASE_DIR, 'scratch');
        if (fs.existsSync(scratchDir)) {
            const files = fs.readdirSync(scratchDir);
            for (const file of files) {
                if (file.startsWith('cache_db_') && file.endsWith('.csv')) {
                    const filePath = path.join(scratchDir, file);
                    try {
                        const content = fs.readFileSync(filePath, 'utf8');
                        if (content.includes(jid)) {
                            const lines = content.split(/\r?\n/).filter(line => {
                                const trimmed = line.replace(/^\ufeff/, '').trim();
                                if (!trimmed) return false;
                                return !trimmed.startsWith(jid + ',') && !trimmed.startsWith('"' + jid + '",') && !trimmed.startsWith(jid + ';') && !trimmed.startsWith('"' + jid + '";');
                            });
                            fs.writeFileSync(filePath, lines.join('\n'));
                            console.log(`[Cache] Successfully removed ${jid} from ${file}`);
                        }
                    } catch (fe) {
                        try { fs.unlinkSync(filePath); } catch (ue) {}
                    }
                }
            }
        }
    } catch(e) {
        console.error('[Cache] Error cleaning junction from cache:', e);
    }

    // 무조건 최신 고유 버전으로 강제 업데이트하여 클라이언트 Cache-Busting 보장
    global.SIGMA_DB_VERSION = Date.now() + '_v5';
    console.log('[Cache] Updated global.SIGMA_DB_VERSION to', global.SIGMA_DB_VERSION);
    return true;
};

const generationLocks = {};

// 1-2. 시뮬레이터 및 API 공통 관할 지자체 목록 제공 API (24개 지자체)
const SIM_REGION_MAP = {
  'L01': '서울시', 'L02': '인천시', 'L03': '평택시', 'L04': '화성시',
  'L05': '동두천시', 'L06': '강릉시', 'L07': '원주시', 'L08': '용인시',
  'L09': '성남시', 'L10': '고양시', 'L11': '시흥시', 'L12': '천안시',
  'L13': '청주시', 'L14': '전주시', 'L15': '군산시', 'L16': '의왕시',
  'L17': '익산시', 'L18': '경주시', 'L19': '수원시', 'L20': '제주시',
  'L21': '서귀포시', 'L23': '부산시', 'L29': '대구시', 'L30': '대전시'
};

const SIM_REGION_ORDER = [
  'L01', 'L02', 'L03', 'L04', 'L05', 'L06', 'L07', 'L08',
  'L09', 'L10', 'L11', 'L12', 'L13', 'L14', 'L15', 'L16',
  'L17', 'L18', 'L19', 'L20', 'L21', 'L23', 'L29', 'L30'
];

// --- 동시성 제어 큐 (Lost Update 방지용) ---
let dbWriteQueue = Promise.resolve();
const enqueueDBWrite = (taskFn) => {
  return new Promise((resolve, reject) => {
    dbWriteQueue = dbWriteQueue.then(async () => {
      try {
        const result = await taskFn();
        resolve(result);
      } catch (err) {
        reject(err);
      }
    });
  });
};

// 복잡한 CSV 파싱 헬퍼
function parseCsvRow(line) {
  const cols = [];
  let start = 0, inQ = false;
  const parseVal = (str) => {
    let v = str.trim();
    if (v.startsWith('"') && v.endsWith('"')) {
      return v.substring(1, v.length - 1).replace(/""/g, '"');
    }
    return v;
  };
  for (let c = 0; c < line.length; c++) {
    if (line[c] === '"') inQ = !inQ;
    else if (line[c] === ',' && !inQ) {
      cols.push(parseVal(line.substring(start, c)));
      start = c + 1;
    }
  }
  cols.push(parseVal(line.substring(start)));
  return cols;
}

// CSV 특정 교차로 ID(jid) 부분 업데이트 헬퍼
function updateCSVContent(originalCsv, jid, newCsvLines) {
  const lines = originalCsv.split(/\r?\n/);
  if (lines.length === 0) return originalCsv;
  
  const header = lines[0];
  const remainingLines = [];
  
  for (let i = 1; i < lines.length; i++) {
    const line = lines[i];
    if (!line.trim()) continue;
    const firstCol = line.split(',')[0].trim().replace(/^"|"$/g, '');
    if (firstCol !== String(jid)) {
      remainingLines.push(line);
    }
  }
  
  const toAdd = Array.isArray(newCsvLines) ? newCsvLines : [newCsvLines];
  toAdd.forEach(l => {
    if (l && l.trim()) {
      remainingLines.push(l.trim());
    }
  });
  
  return header + '\n' + remainingLines.join('\n') + '\n';
}


// 지자체별 로컬 CSV 캐시 및 메모리 캐시 무효화 함수
function invalidateRegionCsvCache(regionCode) {
  try {
    global.SIGMA_DB_VERSION = null;
    global.SIGMA_DB_DEBUG = null;

    const scratchDir = path.join(BASE_DIR, 'scratch');
    if (fs.existsSync(scratchDir)) {
      const files = fs.readdirSync(scratchDir);
      files.forEach(cf => {
        if (cf.startsWith(`cache_db_${regionCode}_`) || cf.includes(regionCode)) {
          try { fs.unlinkSync(path.join(scratchDir, cf)); } catch (e) {}
        }
      });
    }

    const rootFiles = fs.readdirSync(BASE_DIR);
    rootFiles.forEach(cf => {
      if (cf.startsWith(`cache_db_${regionCode}_`)) {
        try { fs.unlinkSync(path.join(BASE_DIR, cf)); } catch (e) {}
      }
    });

    if (typeof CSV_CACHE === 'object' && CSV_CACHE) {
      Object.keys(CSV_CACHE).forEach(k => {
        if (k.includes(`db_${regionCode}_`) || k.includes(regionCode)) delete CSV_CACHE[k];
      });
    }
    console.log(`[Cache] Successfully invalidated disk and memory CSV caches for ${regionCode}`);
  } catch (e) {
    console.warn(`[Cache] Error invalidating cache for ${regionCode}:`, e.message);
  }
}

// UTIC 스텝 데이터를 SIGMA 시그널맵 속성으로 변환하는 순수 파서

module.exports = {
    BASE_DIR,
    supabase,
    CSV_CACHE,
    PORT,
    HOST,
    UTIC_API_KEY,
    UTIC_SERVICE_KEY,
    SEOUL_API_KEY,
    DOTHOME_BRIDGE_URL,
    BRIDGE_SECRET_KEY,
    ADMIN_WRITE_PASSWORD,
    isValidAdminPassword,
    requireAdminPassword,
    recordAudit,
    getAuditLogs,
    getAuditLogsAsync,
    extractClientIp,
    isValidProxyUrl,
    sendErrorResponse,
    fetchAllSupabase,
    fetchUrl,
    getDistance,
    logHistory,
    ensureDbVersion,
    STATS_CSV_HEADERS,
    csvHeaderToStatsDbCol,
    escapeCsvCell,
    STATS_DB_COLUMNS,
    dbStatsRowToCsvLine,
    stripCsvRowsByJid,
    patchLocalCsvCache,
    uploadToCDN,
    deleteJunctionFromLocalCsvCache,
    generationLocks,
    SIM_REGION_MAP,
    SIM_REGION_ORDER,
    enqueueDBWrite,
    parseCsvRow,
    updateCSVContent,
    invalidateRegionCsvCache
};
