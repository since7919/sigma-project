/**
 * SIGMA Backend - 교차로 검색/동기화/RTI 프록시 라우터 (routes/intersections.js)
 */
const express = require('express');
const axios = require('axios');
const path = require('path');
const fs = require('fs');
const csv = require('csv-parser');
const iconv = require('iconv-lite');
const {
    BASE_DIR,
    supabase,
    isValidAdminPassword,
    generationLocks,
    fetchUrl,
    fetchAllSupabase,
    sendErrorResponse,
    getDistance,
    UTIC_API_KEY
} = require('../services/shared');
const { syncUticIntersections } = require('./safetyzone');

function createIntersectionsRouter() {
    const router = express.Router();

// ==========================================
// [RTI] 행정안전부 전국지자체 실시간 신호정보 API 연동
// ==========================================
router.get('/api/rti/intersections', async (req, res) => {
  const { stdgCd } = req.query;
  if (!stdgCd) return res.status(400).json({ error: 'stdgCd is required' });
  
  const serviceKey = process.env.RTI_API_KEY || process.env.UTIC_API_KEY ;
  const url = `https://apis.data.go.kr/B551962/rti/crsrd_map_info?serviceKey=${serviceKey}&pageNo=1&numOfRows=999&type=json&stdgCd=${stdgCd}`;
  
  try {
    const response = await axios.get(url, { timeout: 15000 });
    // 공공데이터포털 에러 응답 처리
    if (response.data?.OpenAPI_ServiceResponse?.cmmMsgHeader?.errMsg) {
      throw new Error(response.data.OpenAPI_ServiceResponse.cmmMsgHeader.returnAuthMsg);
    }
    
    let items = response.data?.response?.body?.items?.item || response.data?.body?.items?.item || [];
    if (!Array.isArray(items)) items = [items];
    
    res.json({ success: true, count: items.length, data: items });
  } catch (error) {
    const msg = error.response ? `HTTP ${error.response.status}` : error.message;
    console.error('[RTI API Error]', msg);
    res.status(500).json({ success: false, error: msg });
  }
});

router.get('/api/rti/signals', async (req, res) => {
  const { stdgCd } = req.query;
  if (!stdgCd) return res.status(400).json({ error: 'stdgCd is required' });
  
  const serviceKey = process.env.RTI_API_KEY || process.env.UTIC_API_KEY ;
  const url = `https://apis.data.go.kr/B551962/rti/tl_drct_info?serviceKey=${serviceKey}&pageNo=1&numOfRows=9999&type=json&stdgCd=${stdgCd}`;
  
  try {
    const response = await axios.get(url, { timeout: 10000 });
    if (response.data?.OpenAPI_ServiceResponse?.cmmMsgHeader?.errMsg) {
      throw new Error(response.data.OpenAPI_ServiceResponse.cmmMsgHeader.returnAuthMsg);
    }
    
    let items = response.data?.response?.body?.items?.item || response.data?.body?.items?.item || [];
    if (!Array.isArray(items)) items = [items];
    
    res.json({ success: true, count: items.length, data: items });
  } catch (error) {
    const msg = error.response ? `HTTP ${error.response.status}` : error.message;
    res.status(500).json({ success: false, error: msg });
  }
});

// 1-1. 교차로 마스터 데이터 수동 갱신 (UTIC -> DB)
router.get('/api/intersections/sync', async (req, res) => {
  const { regionCode } = req.query;
  if (!regionCode) return res.status(400).json({ error: 'regionCode가 필요합니다.' });
  try {
    const records = await syncUticIntersections(regionCode);
    res.json({ success: true, count: records.length, data: records });
  } catch (error) {
    sendErrorResponse(res, error, '교차로 동기화에 실패했습니다.');
  }
});


// 1-1-S. 서울 T-Data 교차로 마스터 데이터 수동 갱신 (CSV -> DB)
router.get('/api/intersections/sync-seoul', async (req, res) => {
  const results = [];
  const seoulCsvPath = path.join(BASE_DIR, 'seoul_map.csv');
  
  if (!fs.existsSync(seoulCsvPath)) {
    return res.status(404).json({ error: 'seoul_map.csv 파일을 찾을 수 없습니다.' });
  }

  const parseCoord = (val) => {
    if (!val) return 0;
    const num = parseFloat(val);
    return isNaN(num) ? 0 : num;
  };

  const now = new Date();
  
  fs.createReadStream(seoulCsvPath)
    .pipe(csv())
    .on('data', (data) => {
      // BOM 제거 처리
      const keys = Object.keys(data);
      keys.forEach(k => {
        if (k.charCodeAt(0) === 0xFEFF) {
          data[k.substring(1)] = data[k];
        }
      });

      const itstId = data.itstId || data['교차로ID'];
      if (!itstId) return;

      results.push({
        region_cd: 'seoul',
        int_no: parseInt(itstId, 10),
        int_nm: data.itstNm || data['교차로명'],
        x_coord: parseCoord(data.mapCtptIntLot || data['경도']),
        y_coord: parseCoord(data.mapCtptIntLat || data['위도']),
        node_id: data.rgtrId || null,
        origin_type: '서울tdata',
        updated_at: now
      });
    })
    .on('end', async () => {
      try {
        // 기존 서울 데이터 삭제
        await supabase.from('utic_intersections').delete().eq('origin_type', '서울tdata');
        
        const chunkSize = 1000;
        let insertedCount = 0;
        
        for (let i = 0; i < results.length; i += chunkSize) {
          const chunk = results.slice(i, i + chunkSize);
          const { error } = await supabase.from('utic_intersections').insert(chunk);
          if (error) console.error('Seoul Insert chunk error:', error);
          else insertedCount += chunk.length;
        }
        
        res.json({ success: true, count: insertedCount });
      } catch (err) {
        sendErrorResponse(res, err, '서울 교차로 동기화에 실패했습니다.');
      }
    });
});

// 1-1-S. 시그마 시뮬레이터(SIGMA_SIM) 대량 동기화 API (JSON -> DB)
router.post('/api/intersections/sync-sim', express.json({ limit: '50mb' }), async (req, res) => {
  const { password, intersections } = req.body;
  if (!isValidAdminPassword(password)) {
    return res.status(401).json({ error: '비밀번호가 일치하지 않습니다.' });
  }
  if (!Array.isArray(intersections)) {
    return res.status(400).json({ error: '유효하지 않은 데이터 형식입니다.' });
  }

  try {
    const now = new Date().toISOString();
    const records = intersections.map(item => ({
      region_cd: item.region || 'L01',
      int_no: parseInt(String(item.id).replace(/\D/g, '').slice(-8), 10) || 0,
      int_nm: item.name || 'Node',
      x_coord: parseFloat(item.lng) || 0,
      y_coord: parseFloat(item.lat) || 0,
      node_id: item.id || null,
      origin_type: 'SIGMA_SIM',
      updated_at: now
    }));

    // 기존 SIGMA_SIM 데이터 삭제
    await supabase.from('utic_intersections').delete().eq('origin_type', 'SIGMA_SIM');

    const chunkSize = 1000;
    let insertedCount = 0;
    for (let i = 0; i < records.length; i += chunkSize) {
      const chunk = records.slice(i, i + chunkSize);
      const { error } = await supabase.from('utic_intersections').insert(chunk);
      if (error) {
        console.error('Supabase Insert Error Details:', JSON.stringify(error, null, 2));
        throw error;
      }
      insertedCount += chunk.length;
    }

    res.json({ success: true, count: insertedCount });
  } catch (error) {
    console.error('sync-sim Catch Error:', error);
    sendErrorResponse(res, error, 'SIGMA_SIM 교차로 동기화에 실패했습니다.');
  }
});



router.get('/api/intersections/nearest', async (req, res) => {
  const { lat, lng, regionCode } = req.query;
  if (!lat || !lng) {
    return res.status(400).json({ error: '위도(lat)와 경도(lng)는 필수 입력 항목입니다.' });
  }

  try {
    const targetLat = parseFloat(lat);
    const targetLng = parseFloat(lng);
    const region = regionCode || 'L01';

    // 해당 지역의 교차로 마스터 전체 조회
    const { data: list, error } = await supabase
      .from('utic_intersections')
      .select('id, region_cd, int_no, int_nm, x_coord, y_coord, node_id, origin_type')
      .eq('region_cd', region)
      .limit(5000);

    
    if (!list || list.length === 0) {
      return res.json({ success: false, message: '비교할 API 교차로가 존재하지 않습니다.' });
    }

    let nearest = null;
    let minDistance = Infinity;

    for (const item of list) {
      if (!item.y_coord || !item.x_coord) continue;
      const distance = getDistance(targetLat, targetLng, parseFloat(item.y_coord), parseFloat(item.x_coord));
      if (distance < minDistance) {
        minDistance = distance;
        nearest = item;
      }
    }

    if (nearest) {
      res.json({
        success: true,
        int_no: nearest.int_no,
        int_nm: nearest.int_nm,
        distance: minDistance, // km
        origin_type: nearest.origin_type
      });
    } else {
      res.json({ success: false, message: '가장 가까운 교차로를 찾을 수 없습니다.' });
    }
  } catch (err) {
    generationLocks[file] = false;
    sendErrorResponse(res, err, '가장 가까운 교차로 조회 중 오류가 발생했습니다.');
  }
});


// 1-2. 교차로 마스터 데이터 조회 (Supabase)
router.get('/api/intersections', async (req, res) => {
  let { regionCode } = req.query;

  try {
    let countQuery = supabase.from('utic_intersections').select('int_no', { count: 'exact', head: true });
    if (regionCode) countQuery = countQuery.eq('region_cd', regionCode);
    const { count, error: countError } = await countQuery;
    if (countError) throw countError;

    if (!count || count === 0) {
      if (regionCode) {
        console.log(`[Sync] ${regionCode} 교차로 데이터 자동 갱신 수행`);
        const syncedData = await syncUticIntersections(regionCode);
        return res.json(syncedData);
      }
      return res.json([]);
    }

    const step = 1000;
    const promises = [];
    for (let i = 0; i < count; i += step) {
      let q = supabase.from('utic_intersections')
        .select('id, region_cd, int_no, int_nm, x_coord, y_coord, origin_type, updated_at, custom_angles')
        .range(i, i + step - 1)
        .order('region_cd')
        .order('int_no');
      if (regionCode) q = q.eq('region_cd', regionCode);
      promises.push(q);
    }

    const results = await Promise.all(promises);
    let allData = [];
    for (const r of results) {
      if (r.error) throw r.error;
      if (r.data) allData = allData.concat(r.data);
    }
    
    // 데이터가 없거나 24시간이 지났으면 자동 갱신
    if (regionCode && (allData.length === 0 || (new Date() - new Date(allData[0].updated_at) > 24 * 60 * 60 * 1000))) {
      console.log(`[Sync] ${regionCode} 교차로 데이터 자동 갱신 수행`);
      const syncedData = await syncUticIntersections(regionCode);
      if (syncedData.length > 0) {
        return res.json(syncedData);
      } else if (allData.length > 0) {
        console.log(`[Sync] 갱신 실패로 기존 캐시 데이터(${allData.length}건)를 반환합니다.`);
        return res.json(allData);
      }
    }
    
    res.json(allData);
  } catch (err) {
    generationLocks[file] = false;
    sendErrorResponse(res, err, '교차로 데이터 조회 중 오류가 발생했습니다.');
  }
});

// 1-3. 교차로 신호등 각도 사용자 맞춤 설정 (지역코드별 격리 저장)
router.post('/api/intersections/:int_no/angles', express.json(), async (req, res) => {
  const { int_no } = req.params;
  const { custom_angles, region_cd } = req.body;
  if (!int_no || custom_angles === undefined) {
    return res.status(400).json({ error: 'int_no와 custom_angles 데이터가 필요합니다.' });
  }

  try {
    let q = supabase
      .from('utic_intersections')
      .update({ custom_angles: custom_angles })
      .eq('int_no', Number(int_no));
    if (region_cd) q = q.eq('region_cd', String(region_cd));

    const { error } = await q;
    if (error) throw error;
    
    res.json({ success: true, message: '각도 설정이 저장되었습니다.' });
  } catch (err) {
    sendErrorResponse(res, err, '각도 설정 저장 중 오류가 발생했습니다.');
  }
});

// 모든 POST 요청 시 DB 버전 강제 무효화 로직 제거 (이제 개별 API에서 직접 패치하고 버전 갱신함)

    return router;
}

module.exports = { createIntersectionsRouter };
