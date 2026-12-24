/**
 * SIGMA Backend - 서울 T-Data 실시간 SPaT 워커 & 주현시 라우터 (routes/realtime.js)
 */
const express = require('express');
const https = require('https');
const axios = require('axios');
const { supabase, SEOUL_API_KEY, sendErrorResponse } = require('../services/shared');

const seoulHttpsAgent = new https.Agent({ keepAlive: true });
global.activeIntersections = global.activeIntersections || {};

// --- 서울 T-Data 지원 교차로 화이트리스트 캐싱 ---
let seoulWhitelist = [];
let seoulWhitelistLastFetch = 0;

// --- Supabase Realtime Worker ---
// 최근 15초 이내에 활성화된 교차로 정보만 필터링하여 Supabase에 Upsert 합니다.
let lastMsgCreatDs = {};
const startSeoulSpatWorker = () => {
  const POLLING_INTERVAL = 1500; // 1.5초 대기 (이전 요청 완료 후)
  
  const pollSeoulApi = async () => {
    if (!SEOUL_API_KEY) {
      setTimeout(pollSeoulApi, POLLING_INTERVAL);
      return;
    }
    try {
      const now = Date.now();
      
      const activeIds = Object.keys(global.activeIntersections).filter(id => {
        const isActive = (now - global.activeIntersections[id]) < 15000;
        if (!isActive) delete global.activeIntersections[id];
        return isActive;
      });

      if (activeIds.length > 0) {
        const url10339 = `https://t-data.seoul.go.kr/apig/apiman-gateway/tapi/v2xSignalPhaseTimingFusionInformation/1.0?apiKey=${SEOUL_API_KEY}&type=json&numOfRows=1000`;
        const response = await axios.get(url10339, { httpsAgent: seoulHttpsAgent, timeout: 4000 });
        
        if (response.data && Array.isArray(response.data)) {
          const upsertPayload = [];
          const timestampISO = new Date().toISOString();

          response.data.forEach(item => {
            const id = String(item.itstId);
            if (activeIds.includes(id)) {
              const ds = item.msgCreatDs;
              if (lastMsgCreatDs[id] !== ds) {
                lastMsgCreatDs[id] = ds;
                upsertPayload.push({
                  itstId: id,
                  data: item,
                  msgCreatDs: ds,
                  updated_at: timestampISO
                });
              }
            }
          });

          if (upsertPayload.length > 0) {
            const { error } = await supabase.from('seoul_spat_realtime').upsert(upsertPayload, { onConflict: 'itstId' });
            if (error) console.error('Supabase Upsert Error:', error.message);
          }
        }
      }
    } catch (err) {
      // ignore timeout/network errors
    } finally {
      setTimeout(pollSeoulApi, POLLING_INTERVAL);
    }
  };

  pollSeoulApi();
};

function createRealtimeRouter({ startWorker = false } = {}) {
    const router = express.Router();
    if (startWorker) startSeoulSpatWorker();

router.post('/api/ping', express.json(), (req, res) => {
  const { ids } = req.body;
  if (!ids || !Array.isArray(ids)) return res.json({ success: false });
  
  const now = Date.now();
  ids.forEach(id => {
    global.activeIntersections[String(id)] = now;
  });
  
  res.json({ success: true });
});

router.get('/api/seoul-active-ids', async (req, res) => {
  const now = Date.now();
  // 5분 캐시
  if (now - seoulWhitelistLastFetch < 5 * 60 * 1000 && seoulWhitelist.length > 0) {
    return res.json(seoulWhitelist);
  }

  if (!SEOUL_API_KEY) {
    return res.json([]);
  }

  try {
    const url = `https://t-data.seoul.go.kr/apig/apiman-gateway/tapi/v2xSignalPhaseTimingFusionInformation/1.0?apiKey=${SEOUL_API_KEY}&type=json&numOfRows=1000`;
    const response = await axios.get(url, { httpsAgent: seoulHttpsAgent, timeout: 5000 });
    if (response.data && Array.isArray(response.data)) {
      const ids = response.data.map(item => String(item.itstId));
      seoulWhitelist = [...new Set(ids)]; // 중복 제거
      seoulWhitelistLastFetch = now;
    }
  } catch (error) {
    console.error('Seoul whitelist fetch error:', error.message);
  }
  res.json(seoulWhitelist);
});

// --------------------------------
// 주현시(Main Phase) 관리 API
// --------------------------------

router.get('/api/main-phases', async (req, res) => {
  try {
    const { data, error } = await supabase
      .from('intersection_main_phases')
      .select('int_no, main_phase');
    
    if (error) {
      console.error('Error fetching main phases:', error);
      return res.status(500).json({ error: error.message });
    }
    
    const phaseMap = {};
    if (data) {
      data.forEach(item => {
        phaseMap[item.int_no] = item.main_phase;
      });
    }
    
    res.json(phaseMap);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.post('/api/main-phases', async (req, res) => {
  try {
    const { int_no, main_phase, password } = req.body;
    
    if (!int_no || !main_phase || !password) {
      return res.status(400).json({ error: '교차로 번호, 주현시, 비밀번호를 모두 입력해주세요.' });
    }
    
    // Check password
    const { data: adminData, error: adminErr } = await supabase
      .from('admin_settings')
      .select('setting_value')
      .eq('setting_key', 'main_phase_password')
      .single();
      
    if (adminErr || !adminData || adminData.setting_value !== password) {
      return res.status(401).json({ error: '비밀번호가 일치하지 않습니다.' });
    }
    
    // Upsert main phase
    const { error: upsertErr } = await supabase
      .from('intersection_main_phases')
      .upsert({ int_no: String(int_no), main_phase: Number(main_phase), updated_at: new Date().toISOString() }, { onConflict: 'int_no' });
      
    if (upsertErr) {
      console.error('Error saving main phase:', upsertErr);
      return res.status(500).json({ error: upsertErr.message });
    }
    
    res.json({ success: true, message: '주현시가 저장되었습니다.' });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

    return router;
}

module.exports = { createRealtimeRouter, startSeoulSpatWorker };
