/**
 * SIGMA Backend - 보호구역 & UTIC 교차로 동기화 라우터 (routes/safetyzone.js)
 */
const express = require('express');
const axios = require('axios');
const { supabase, fetchUrl, fetchAllSupabase, sendErrorResponse, UTIC_API_KEY } = require('../services/shared');
const { parseXlsxBuffer, normalizeUpdDtime } = require('../services/xlsx_reader');

async function syncUticIntersections(regionCode) {
  const apiRegion = regionCode === 'L01' ? '110' : regionCode;
  // UTIC 교차로 기초정보 엑셀 파일 다운로드 URL
  const excelUrl = `http://tsihub.utic.go.kr/tsi/api/CrossRoadInfoService/download/crossInfo?serviceKey=${UTIC_API_KEY}&srchCTId=${apiRegion}`;
  
  let res;
  try {
    res = await axios.get(excelUrl, { responseType: 'arraybuffer', timeout: 20000 });
  } catch (err) {
    console.log(`[Sync] ${regionCode} 데이터가 없습니다 (API Error).`);
    return [];
  }

  let rawItems = [];
  try {
    rawItems = await parseXlsxBuffer(res.data);
  } catch (err) {
    console.log(`[Sync] ${regionCode} 엑셀 파싱 에러 (데이터가 없을 수 있음).`);
    return [];
  }

  if (!rawItems || rawItems.length === 0) {
    console.log(`[Sync] ${regionCode} 교차로 데이터가 0건입니다.`);
    return [];
  }

  // 기존 custom_angles 보존
  const existingAngles = new Map();
  try {
    const existingRows = await fetchAllSupabase(() =>
      supabase.from('utic_intersections').select('int_no, custom_angles').eq('region_cd', regionCode)
    );
    (existingRows || []).forEach(r => {
      if (r.custom_angles && Object.keys(r.custom_angles).length > 0) {
        existingAngles.set(String(r.int_no), r.custom_angles);
      }
    });
  } catch (e) {
    console.warn(`[Sync] ${regionCode} custom_angles 보존 조회 실패:`, e.message);
  }

  const seenIds = new Set();
  const records = [];
  const now = new Date().toISOString();
  
  const parseCoord = (val, intDigits) => {
    if (!val) return 0;
    let s = String(val).trim();
    if (s.includes('.')) return parseFloat(s);
    if (s.length > intDigits) s = s.substring(0, intDigits) + '.' + s.substring(intDigits);
    return parseFloat(s) || 0;
  };
  
  rawItems.forEach(item => {
    const int_no = item.INT_NO || item.itstId;
    if (!int_no || seenIds.has(int_no)) return;
    seenIds.add(int_no);

    const intNoStr = String(int_no);
    records.push({
      region_cd: regionCode,
      int_no: parseInt(int_no, 10),
      int_nm: item.INT_NM || item.itstNm,
      x_coord: parseCoord(item.X_COORD || item.lo, 3),
      y_coord: parseCoord(item.Y_COORD || item.la, 2),
      node_id: item.NODE_ID || null,
      origin_type: 'UTIC',
      upd_dtime: normalizeUpdDtime(item.UPD_DTIME),
      custom_angles: existingAngles.get(intNoStr) || {},
      updated_at: now
    });
  });
  
  // 기존 지역 데이터 삭제 후 1000개씩 청크로 나누어 삽입 (custom_angles 및 upd_dtime 보존)
  await supabase.from('utic_intersections').delete().eq('region_cd', regionCode);
  
  const insertedRecords = [];
  const chunkSize = 1000;
  for (let i = 0; i < records.length; i += chunkSize) {
    const chunk = records.slice(i, i + chunkSize);
    const { data, error } = await supabase.from('utic_intersections').insert(chunk).select();
    if (error) console.error('Insert chunk error:', error);
    if (data) insertedRecords.push(...data);
  }
  
  return insertedRecords;
}


let safetyZoneSummaryCache = { data: null, timestamp: 0, version: 3 };

// 1-0. 보호구역 데이터 로드 (지역별 온디맨드 분할 + 24시간 인메모리 캐싱)
const safetyZoneCache = {};
const safetyZoneCacheTime = {};

const SGG_MAP = {
  'L01': '11', 'L02': '28', '161': '26', '155': '27', '131': '30',
  '142': '31', '144': '29', '169': '36', '170': '41', '171': '42',
  '172': '43', '173': '44', '174': '45', '175': '46', '176': '47',
  '177': '48', '178': '50',
  'L03': '4122', 'L04': '4159', 'L05': '4125', 'L06': '4215', 'L07': '4213',
  'L08': '4146', 'L09': '4113', 'L10': '4128', 'L11': '4139', 'L12': '4413',
  'L13': '4311', 'L14': '4511', 'L15': '4513', 'L16': '4143', 'L17': '4514',
  'L18': '4713', 'L19': '4111', 'L20': '5011', 'L21': '5013', 'L23': '26',
  'L29': '27', 'L30': '30'
};

function roundCoords(coords) {
  if (!Array.isArray(coords)) return coords;
  if (typeof coords[0] === 'number') {
    return coords.map(n => (typeof n === 'number' ? Math.round(n * 1e5) / 1e5 : n));
  }
  return coords.map(roundCoords);
}

function compactGeojson(raw) {
  if (!raw) return null;
  let obj = raw;
  if (typeof raw === 'string') {
    try { obj = JSON.parse(raw); } catch (_) { return null; }
  }
  if (!obj || typeof obj !== 'object') return null;
  if (obj.type === 'FeatureCollection' && Array.isArray(obj.features)) {
    return {
      type: 'FeatureCollection',
      features: obj.features.map(f => ({
        type: 'Feature',
        geometry: f && f.geometry ? { type: f.geometry.type, coordinates: roundCoords(f.geometry.coordinates) } : null,
        properties: f && f.properties ? f.properties : {}
      }))
    };
  }
  if (obj.type === 'Feature') {
    return {
      type: 'Feature',
      geometry: obj.geometry ? { type: obj.geometry.type, coordinates: roundCoords(obj.geometry.coordinates) } : null,
      properties: obj.properties || {}
    };
  }
  if (obj.type && obj.coordinates) {
    return { type: obj.type, coordinates: roundCoords(obj.coordinates) };
  }
  return obj;
}

async function getCachedSafetyZones(regionCode = 'L01') {
  const cacheKey = regionCode;
  const now = Date.now();
  if (safetyZoneCache[cacheKey] && (now - safetyZoneCacheTime[cacheKey] < 86400000)) {
    return { items: safetyZoneCache[cacheKey], source: 'memory_cache' };
  }

  let sggPrefix = SGG_MAP[regionCode] || (regionCode.length >= 2 && !isNaN(regionCode) ? regionCode : null);
  let allData = [];

  if (regionCode === 'all') {
    allData = await fetchAllSupabase(() => supabase.from('safety_zones').select('ptznmngno, name, sggcd, type, geojson'));
  } else if (sggPrefix) {
    let from = 0;
    const step = 1000;
    while (true) {
      const { data, error } = await supabase
        .from('safety_zones')
        .select('ptznmngno, name, sggcd, type, geojson')
        .like('sggcd', sggPrefix + '%')
        .range(from, from + step - 1);

      if (error) throw error;
      if (!data || data.length === 0) break;
      allData = allData.concat(data);
      if (data.length < step) break;
      from += step;
    }
  } else {
    return { items: [], source: 'empty' };
  }

  const items = allData.map(row => ({
    ptznMngNo: row.ptznmngno,
    trgtFcltNm: row.name,
    sggCd: row.sggcd,
    fcltTypeCd: row.type,
    geojson: compactGeojson(row.geojson)
  }));

  safetyZoneCache[cacheKey] = items;
  safetyZoneCacheTime[cacheKey] = now;
  return { items, source: 'supabase' };
}


function createSafetyzoneRouter() {
    const router = express.Router();

let safetyZoneSummaryCache = { data: null, timestamp: 0, version: 3 };
router.get('/api/safetyzone/summary', async (req, res) => {
  if (safetyZoneSummaryCache.data && safetyZoneSummaryCache.version === 3 && Date.now() - safetyZoneSummaryCache.timestamp < 3600000) {
    return res.json({ success: true, data: safetyZoneSummaryCache.data });
  }

  const SGG_MAP = {
  'L01': '11', 'L02': '28', '161': '26', '155': '27', '131': '30',
  '142': '31', '144': '29', '169': '36', '170': '41', '171': '42',
  '172': '43', '173': '44', '174': '45', '175': '46', '176': '47',
  '177': '48', '178': '50',
  'L03': '4122', 'L04': '4159', 'L05': '4125', 'L06': '4215', 'L07': '4213',
  'L08': '4146', 'L09': '4113', 'L10': '4128', 'L11': '4139', 'L12': '4413',
  'L13': '4311', 'L14': '4511', 'L15': '4513', 'L16': '4143', 'L17': '4514',
  'L18': '4713', 'L19': '4111', 'L20': '5011', 'L21': '5013', 'L23': '26',
  'L29': '27', 'L30': '30'
};
  const result = {};
  try {
    const promises = Object.entries(SGG_MAP).map(async ([regionCode, prefix]) => {
      const { data, error } = await supabase.from('safety_zones').select('ptznmngno').like('sggcd', prefix + '%').limit(1);
      if (!error && data && data.length > 0) {
        result[regionCode] = true;
      } else {
        result[regionCode] = false;
      }
    });
    await Promise.all(promises);
    safetyZoneSummaryCache = { data: result, timestamp: Date.now(), version: 3 };
    res.json({ success: true, data: result });
  } catch (err) {
    console.error('Error fetching safety zone summary:', err);
    res.status(500).json({ error: err.message });
  }
});


router.get('/api/safetyzone', async (req, res) => {
  try {
    const regionCode = req.query.regionCode || 'L01';
    const { items, source } = await getCachedSafetyZones(regionCode);
    res.setHeader('Cache-Control', 'public, max-age=86400, stale-while-revalidate=604800');
    res.json({ success: true, count: items.length, items: items, source });
  } catch (err) {
    console.error('Error fetching safety zones:', err);
    res.status(500).json({ error: err.message });
  }
});


router.get('/api/sim/safetyzone', async (req, res) => {
  try {
    const regionCode = req.query.regionCode || req.query.region || 'L01';
    const { items, source } = await getCachedSafetyZones(regionCode);
    res.setHeader('Cache-Control', 'public, max-age=86400, stale-while-revalidate=604800');
    res.json({ success: true, count: items.length, items: items, source });
  } catch (err) {
    console.error("보호구역 DB 프록시 오류:", err);
    res.status(500).json({ error: err.message });
  }
});

    return router;
}

module.exports = { createSafetyzoneRouter, syncUticIntersections, getCachedSafetyZones };
