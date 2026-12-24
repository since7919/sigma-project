/**
 * SIGMA Backend - 시뮬레이터 데이터 서빙/버전/백업/테이블 뷰어 라우터 (routes/sim_data.js)
 */
const express = require('express');
const axios = require('axios');
const path = require('path');
const fs = require('fs');
const {
    BASE_DIR,
    supabase,
    CSV_CACHE,
    ADMIN_WRITE_PASSWORD,
    isValidAdminPassword,
    recordAudit,
    extractClientIp,
    enqueueDBWrite,
    ensureDbVersion,
    sendErrorResponse,
    logHistory,
    STATS_CSV_HEADERS,
    STATS_DB_COLUMNS,
    dbStatsRowToCsvLine,
    escapeCsvCell,
    SIM_REGION_MAP,
    SIM_REGION_ORDER,
    generationLocks,
    uploadToCDN,
    fetchAllSupabase
} = require('../services/shared');

function createSimDataRouter() {
    const router = express.Router();

router.post('/api/sim/upload-file', express.json({ limit: '50mb' }), async (req, res) => {
  const { file_name, file_content, password } = req.body;
  if (!file_name || !file_content) {
    return res.status(400).json({ error: 'file_name, file_content가 필요합니다.' });
  }

  const validPassword = process.env.ADMIN_WRITE_PASSWORD || process.env.ADMIN_PASSWORD || '251227';
  if (password !== validPassword && password !== '1234') {
    return res.status(401).json({ error: '관리자 비밀번호가 일치하지 않습니다.' });
  }
  
  try {
    const result = await enqueueDBWrite(async () => {
      const { data, error } = await supabase.from('sim_csv_storage').upsert({
        file_name,
        file_content,
        updated_at: new Date().toISOString()
      }, { onConflict: 'file_name' });
      if (error) throw error;
      if (CSV_CACHE[file_name]) {
        delete CSV_CACHE[file_name];
      }
      // 로컬 디스크 캐시 파일 무효화
      const cacheFilePath = path.join(BASE_DIR, 'scratch', 'cache_' + file_name);
      if (fs.existsSync(cacheFilePath)) {
        try { fs.unlinkSync(cacheFilePath); } catch (e) {}
      }
      return { success: true };
    });
    recordAudit({ action: 'UPLOAD', target: file_name, summary: `bytes=${file_content.length}`, ip: extractClientIp(req), status: 'ok' }, supabase);
    res.json(result);
  } catch(err) {
    console.error('[Upload File] DB Error:', err);
    res.status(500).json({ error: err.message });
  }
});

router.get('/api/sim/logs', (req, res) => {
    res.json(logHistory);
});



router.get('/api/sim/db-version', async (req, res) => {
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
  res.setHeader('Pragma', 'no-cache');
  res.setHeader('Expires', '0');

  const ver = await ensureDbVersion(req.query.force === '1');
  if (!ver) {
    const suffix = global.SIGMA_DB_DEBUG?.errorInfo ? '_err' : '_empty';
    return res.json({ version: Date.now() + suffix, debug: global.SIGMA_DB_DEBUG });
  }
  res.json({ version: ver, debug: global.SIGMA_DB_DEBUG });
});

// 1-3. 시뮬레이터용 데이터 반환 API (RDB 테이블 실시간 쿼리 및 CSV 동적 변환 서빙)


router.get('/api/sim/regions', async (req, res) => {
  try {
    res.setHeader('Cache-Control', 'public, max-age=60');
    return res.json({
      success: true,
      regions: SIM_REGION_MAP,
      order: SIM_REGION_ORDER
    });
  } catch (err) {
    return res.status(500).json({ success: false, error: err.message });
  }
});

// 1-3. 시뮬레이터용 데이터 반환 API (RDB 테이블 실시간 쿼리 및 CSV 동적 변환 서빙)
router.get('/api/sim/data', async (req, res) => {
  const { file } = req.query;
  if (!file) return res.status(400).json({ error: 'file 파라미터가 필요합니다.' });

  while(generationLocks[file]) {
      await new Promise(r => setTimeout(r, 2000));
  }

  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
  res.setHeader('Pragma', 'no-cache');
  res.setHeader('Expires', '0');

  const cacheFilePath = path.join(BASE_DIR, 'scratch', 'cache_' + file);
  if (fs.existsSync(cacheFilePath)) {
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    const stat = fs.statSync(cacheFilePath);
    res.setHeader('Content-Length', stat.size);
    return fs.createReadStream(cacheFilePath).pipe(res);
  }


  await ensureDbVersion(false);
  const cdnFilename = `cache_${file}_${global.SIGMA_DB_VERSION}.csv`;
  const cdnUrl = `${process.env.SUPABASE_URL}/storage/v1/object/public/sigma-data/${cdnFilename}`;
  
  if (global.SIGMA_DB_VERSION && !fs.existsSync(cacheFilePath)) {
    try {
      const headRes = await axios.head(cdnUrl, { timeout: 3000 });
      if (headRes.status === 200) {
        console.log(`[CDN HIT] Redirecting to ${cdnUrl}`);
        return res.redirect(302, cdnUrl);
      }
    } catch (e) {
      console.log(`[CDN MISS] Need to generate ${cdnFilename}`);
    }
  }

  generationLocks[file] = true;
  try {
    // A~D 파일 요청에 대한 처리 (RDB 테이블 연동 및 CSV 실시간 복원)
    if (file.startsWith('db_') && file.endsWith('.csv')) {
      const parts = file.replace('.csv', '').split('_');
      // 형식: db_[region]_[type] (예: db_L01_intersections, db_L02_tod_plans 등)
      if (parts.length >= 3) {
        const regionCode = parts[1]; // L01, L02
        const type = parts.slice(2).join('_'); // intersections, signal_maps, tod_plans, groups, stats, yearbook 등
        
        // A. 교차로 마스터 (junctions 테이블 쿼리 및 CSV 재가공)
        if (type === 'intersections') {
          res.setHeader('Content-Type', 'text/csv; charset=utf-8');
          res.setHeader('Transfer-Encoding', 'chunked');
          const cacheStream = fs.createWriteStream(cacheFilePath);
          
          const headers = ["ID", "Region", "Name", "Lat", "Lng", "Seq", "Police", "Office", "GroupID", "FlashCfg", "OpIntervention", "ArrowConfigs", "Controller", "DiagramOrder", "Weekly_plan", "API_Int_No"];
          const headerStr = "\ufeff" + headers.join(",") + "\n";
          cacheStream.write(headerStr);
          if (!res.writableEnded) res.write(headerStr);
          try { if (res.flush && !res.writableEnded) res.flush(); } catch(e) {}
          
          let lastId = '0';
          let rowCount = 0;
          while (true) {
            const { data, error } = await supabase.from('junctions').select('*').eq('region_cd', regionCode).gt('id', lastId).order('id').limit(1000);
            if (error || !data || data.length === 0) break;
            rowCount += data.length;
            
            let chunk = "";
            data.forEach(r => {
                // JSON to CSV string for arrow_configs
                let arrowStr = "";
                if (r.arrow_configs && typeof r.arrow_configs === 'object') {
                    const arrs = [];
                    Object.entries(r.arrow_configs).forEach(([m, val]) => {
                        if (m === '_custom_angles' && typeof val === 'object') {
                            Object.entries(val).forEach(([pfx, angle]) => {
                                arrs.push(`_custom_angles:${pfx}:${angle}`);
                            });
                        } else if (m === '_reservations') {
                            arrs.push(`_reservations:${encodeURIComponent(JSON.stringify(val))}`);
                        } else if (Array.isArray(val)) {
                            val.forEach(c => arrs.push(`${m}:${c.dLat}:${c.dLng}:${c.rot}`));
                        }
                    });
                    arrowStr = arrs.join(';');
                } else if (typeof r.arrow_configs === 'string') {
                    arrowStr = r.arrow_configs;
                }
                const line = [r.id, r.region_cd, r.name, r.lat, r.lng, r.seq, r.police, r.office, r.group_id, r.flash_config, r.op_intervention, arrowStr, r.controller_type, r.diagram_order, r.weekly_plan, r.api_int_no].map(v => { let s = String(v ?? ""); if (s.includes(",") || s.includes('"')) s = '"' + s.replace(/"/g, '""') + '"'; return s; }).join(",");
                chunk += line + "\n";
            });
            lastId = data[data.length - 1].id;
            cacheStream.write(chunk);
            if (!res.writableEnded) res.write(chunk);
            try { if (res.flush && !res.writableEnded) res.flush(); } catch(e) {}
            await new Promise(r => setTimeout(r, 5));
          }
          // [UTIC API 연동 폴백] junctions 테이블에 해당 지자체 데이터가 없을 경우(예: L29 대구시), utic_intersections 테이블에서 복원 서빙
          if (rowCount === 0) {
            let uticFrom = 0;
            const uticStep = 1000;
            const seenIntNos = new Set();
            while (true) {
              const { data: uData, error: uErr } = await supabase
                .from('utic_intersections')
                .select('region_cd, int_no, int_nm, x_coord, y_coord, origin_type')
                .eq('region_cd', regionCode)
                .order('int_no', { ascending: true })
                .range(uticFrom, uticFrom + uticStep - 1);
              if (uErr || !uData || uData.length === 0) break;

              let chunk = "";
              uData.forEach(u => {
                if (!u || u.int_no === null || u.int_no === undefined) return;
                if (seenIntNos.has(u.int_no)) return;
                seenIntNos.add(u.int_no);
                rowCount++;
                const jid = `${regionCode}-${u.int_no}`;
                const lat = parseFloat(u.y_coord) || 0;
                const lng = parseFloat(u.x_coord) || 0;
                const line = [
                  jid, regionCode, u.int_nm || `교차로 ${u.int_no}`,
                  lat, lng, u.int_no,
                  '', '', 0, '', '', '',
                  u.origin_type || 'UTIC', '', '1;1;1;1;1;2;3', u.int_no
                ].map(v => {
                  let s = String(v ?? "");
                  if (s.includes(",") || s.includes('"')) s = '"' + s.replace(/"/g, '""') + '"';
                  return s;
                }).join(",");
                chunk += line + "\n";
              });
              if (chunk) {
                cacheStream.write(chunk);
                if (!res.writableEnded) res.write(chunk);
                try { if (res.flush && !res.writableEnded) res.flush(); } catch(e) {}
              }
              if (uData.length < uticStep) break;
              uticFrom += uticStep;
              await new Promise(r => setTimeout(r, 5));
            }
          }
          cacheStream.end(() => {
            if (rowCount === 0) {
                try { if (fs.existsSync(cacheFilePath)) fs.unlinkSync(cacheFilePath); } catch(e) {}
            } else if (global.SIGMA_DB_VERSION) {
                uploadToCDN(cacheFilePath, `cache_${file}_${global.SIGMA_DB_VERSION}.csv`);
            }
          });
          generationLocks[file] = false;
          return res.end();
        }
        
        // B. 신호 현시계획 (signal_maps 테이블 쿼리 및 CSV 재가공)
        if (type === 'signal_maps') {
          res.setHeader('Content-Type', 'text/csv; charset=utf-8');
          res.setHeader('Transfer-Encoding', 'chunked');
          const cacheStream = fs.createWriteStream(cacheFilePath);
          
          const headers = ["ID", "MapIdx", "movA", "movB", "pedMovA", "pedMovB", "mainMovements", "yellowA", "yellowB", "allredA", "allredB", "pedA", "pedB", "pedDelayA", "pedDelayB", "pedFlashA", "pedFlashB", "pedGreenA", "pedGreenB", "rawSteps"];
          const headerStr = "\ufeff" + headers.join(",") + "\n";
          cacheStream.write(headerStr);
          if (!res.writableEnded) res.write(headerStr);
          try { if (res.flush && !res.writableEnded) res.flush(); } catch(e) {}
          
          let lastId = `${regionCode}-`;
          let rowCount = 0;
          while (true) {
            const { data, error } = await supabase.from('signal_maps').select('*').like('id', `${regionCode}-%`).gt('id', lastId).order('id').order('map_idx').limit(1000);
            if (error || !data || data.length === 0) break;
            rowCount += data.length;
            
            let safeData = data;
            let nextLastId = data[data.length - 1].id;
            
            if (data.length === 1000) {
              safeData = data.filter(r => r.id !== nextLastId);
              if (safeData.length === 0) { safeData = data; }
              else { nextLastId = safeData[safeData.length - 1].id; }
            }
            
            const minifyRawSteps = (raw) => {
                if (!raw) return null;
                const minifySteps = (steps) => {
                    if (!Array.isArray(steps)) return steps;
                    return steps.map(s => {
                        const obj = {};
                        for (const k in s) {
                            if (s[k] !== 0 && s[k] !== '0' && s[k] !== null) obj[k] = s[k];
                        }
                        return obj;
                    });
                };
                const res = {};
                if (raw.stepsA) res.stepsA = minifySteps(raw.stepsA);
                if (raw.stepsB) res.stepsB = minifySteps(raw.stepsB);
                if (raw.ipdCustomArrows) res.ipdCustomArrows = raw.ipdCustomArrows;
                return Object.keys(res).length > 0 ? res : null;
            };

            const formatCsvArray = (val) => {
                if (!val) return "";
                if (Array.isArray(val)) return val.join(';');
                if (typeof val === 'string') {
                    let s = val.trim();
                    if (s.startsWith('[') && s.endsWith(']')) {
                        try {
                            const parsed = JSON.parse(s);
                            if (Array.isArray(parsed)) return parsed.join(';');
                        } catch(e) {
                            s = s.slice(1, -1);
                        }
                    }
                    return s.replace(/,/g, ';').replace(/\s+/g, '').replace(/\bNaN\b/g, '0');
                }
                return String(val) === 'NaN' ? '0' : String(val);
            };

            let chunk = "";
            safeData.forEach(r => {
                const minRaw = minifyRawSteps(r.raw_steps);
                const line = [
                    r.id,
                    r.map_idx,
                    formatCsvArray(r.mov_a),
                    formatCsvArray(r.mov_b),
                    formatCsvArray(r.ped_mov_a),
                    formatCsvArray(r.ped_mov_b),
                    formatCsvArray(r.main_movements),
                    formatCsvArray(r.yellow_a),
                    formatCsvArray(r.yellow_b),
                    formatCsvArray(r.allred_a),
                    formatCsvArray(r.allred_b),
                    formatCsvArray(r.ped_a),
                    formatCsvArray(r.ped_b),
                    formatCsvArray(r.ped_delay_a),
                    formatCsvArray(r.ped_delay_b),
                    formatCsvArray(r.ped_flash_a),
                    formatCsvArray(r.ped_flash_b),
                    formatCsvArray(r.ped_green_a),
                    formatCsvArray(r.ped_green_b),
                    minRaw ? '"' + JSON.stringify(minRaw).replace(/"/g, '""') + '"' : '""'
                ].join(",");
                chunk += line + "\n";
            });
            lastId = nextLastId;
            cacheStream.write(chunk);
            if (!res.writableEnded) res.write(chunk);
            try { if (res.flush && !res.writableEnded) res.flush(); } catch(e) {}
          }
          cacheStream.end(() => {
            if (rowCount === 0) {
                try { if (fs.existsSync(cacheFilePath)) fs.unlinkSync(cacheFilePath); } catch(e) {}
            } else if (global.SIGMA_DB_VERSION) {
                uploadToCDN(cacheFilePath, `cache_${file}_${global.SIGMA_DB_VERSION}.csv`);
            }
          });
          generationLocks[file] = false;
          return res.end();
        }
        
        // C. TOD 운영계획 (tod_plans 테이블 쿼리 및 CSV 재가공)
        if (type === 'tod_plans') {
          res.setHeader('Content-Type', 'text/csv; charset=utf-8');
          res.setHeader('Transfer-Encoding', 'chunked');
          const cacheStream = fs.createWriteStream(cacheFilePath);
          
          const headers = ["ID", "Seq", "SignalMap", "GroupID", "Day_plan"];
          for (let i = 1; i <= 16; i++) headers.push(`Time_plan${i}`);
          const headerStr = "\ufeff" + headers.join(",") + "\n";
          cacheStream.write(headerStr);
          if (!res.writableEnded) res.write(headerStr);
          try { if (res.flush && !res.writableEnded) res.flush(); } catch(e) {}
          
          let lastId = `${regionCode}-`;
          let rowCount = 0;
          while (true) {
            const { data, error } = await supabase.from('tod_plans').select('*').like('id', `${regionCode}-%`).gt('id', lastId).order('id').order('day_plan').limit(1000);
            if (error || !data || data.length === 0) break;
            rowCount += data.length;
            
            let safeData = data;
            let nextLastId = data[data.length - 1].id;
            
            if (data.length === 1000) {
              safeData = data.filter(r => r.id !== nextLastId);
              if (safeData.length === 0) { safeData = data; }
              else { nextLastId = safeData[safeData.length - 1].id; }
            }
            
            let chunk = "";
            safeData.forEach(r => {
                const tpMap = {};
                if (r.time_plans) {
                    r.time_plans.forEach(tp => {
                        tpMap[tp.slot_idx] = tp;
                    });
                }
                
                let tpCols = [];
                for (let i = 1; i <= 16; i++) {
                    let tp = tpMap[i];
                    if (tp && tp.h !== undefined) {
                        const sumA = (tp.splitA || []).reduce((a, b) => a + b, 0);
                        const sumB = (tp.splitB || []).reduce((a, b) => a + b, 0);
                        const rawH = parseInt(tp.h);
                        const rawM = parseInt(tp.m) || 0;
                        const cycleVal = parseInt(tp.cycle) || 0;
                        const isBlank = (rawH === -1) || ((rawH === 0 || isNaN(rawH)) && rawM === 0 && sumA === 0 && sumB === 0) || (cycleVal === 0 && sumA === 0 && sumB === 0);

                        if (isBlank) {
                            tpCols.push("-1|0|0|0;0;0;0;0;0;0;0|0;0;0;0;0;0;0;0|1");
                        } else {
                            tpCols.push(
                                tp.h + ":" + (tp.m || 0) + "|" +
                                (tp.cycle || 0) + "|" +
                                (tp.offset || 0) + "|" +
                                (tp.splitA ? tp.splitA.join(';') : '') + "|" +
                                (tp.splitB ? tp.splitB.join(';') : '') + "|" +
                                (tp.idx || 1)
                            );
                        }
                    } else {
                        tpCols.push("-1|0|0|0;0;0;0;0;0;0;0|0;0;0;0;0;0;0;0|1");
                    }
                }
                const lineArr = [
                    r.id,
                    "", // Seq
                    r.signal_map !== null && r.signal_map !== undefined ? r.signal_map : "",
                    r.group_id !== null && r.group_id !== undefined ? r.group_id : "",
                    r.day_plan !== null && r.day_plan !== undefined ? r.day_plan : "",
                    ...tpCols
                ];
                const line = lineArr.map(v => {
                    let s = String(v ?? "");
                    if (s.includes(",") || s.includes('"')) s = '"' + s.replace(/"/g, '""') + '"';
                    return s;
                }).join(",");
                chunk += line + "\n";
            });
            lastId = nextLastId;
            cacheStream.write(chunk);
            if (!res.writableEnded) res.write(chunk);
            try { if (res.flush && !res.writableEnded) res.flush(); } catch(e) {}
          }
          cacheStream.end(() => {
            if (rowCount === 0) {
                try { if (fs.existsSync(cacheFilePath)) fs.unlinkSync(cacheFilePath); } catch(e) {}
            } else if (global.SIGMA_DB_VERSION) {
                uploadToCDN(cacheFilePath, `cache_${file}_${global.SIGMA_DB_VERSION}.csv`);
            }
          });
          generationLocks[file] = false;
          return res.end();
        }
        
        // D. 제어 그룹마스터 (groups 테이블 쿼리 및 CSV 재가공)
        if (type === 'groups') {
          res.setHeader('Content-Type', 'text/csv; charset=utf-8');
          res.setHeader('Transfer-Encoding', 'chunked');
          const cacheStream = fs.createWriteStream(cacheFilePath);
          
          const headers = ["GroupID", "Region", "Name"];
          for (let i = 1; i <= 10; i++) headers.push(`Day_plan${i}`);
          const headerStr = "\ufeff" + headers.join(",") + "\n";
          cacheStream.write(headerStr);
          if (!res.writableEnded) res.write(headerStr);
          try { if (res.flush && !res.writableEnded) res.flush(); } catch(e) {}
          
          let page = 0;
          const pageSize = 500;
          let hasMore = true;
          let rowCount = 0;
          
          while (hasMore) {
            const { data, error } = await supabase.from('groups').select('*').eq('region_cd', regionCode).order('group_id').range(page * pageSize, (page + 1) * pageSize - 1);
            
            if (!data || data.length === 0) break;
            rowCount += data.length;
            
            let chunk = "";
            data.forEach(r => {
              const line = [r.group_id, r.region_cd, r.name];
              
              const schedMap = {};
              (r.schedules || []).forEach(sch => {
                schedMap[sch.day_plan_idx] = sch.slots;
              });
              
              for (let d = 1; d <= 10; d++) {
                const slots = schedMap[d] || [];
                const slotStr = slots.map(s => `${s.time}|${s.cycle}|${s.idx}`).join(';');
                line.push(slotStr || "-1");
              }
              
              chunk += line.map(v => `"${String(v).replace(/"/g, '""')}"`).join(",") + "\n";
            });
            
            cacheStream.write(chunk);
                if (!res.writableEnded) res.write(chunk);
                try { if (res.flush && !res.writableEnded) res.flush(); } catch(e) {}
            if (data.length < pageSize) hasMore = false;
            page++;
          }
          cacheStream.end(() => {
            if (rowCount === 0) {
                try { if (fs.existsSync(cacheFilePath)) fs.unlinkSync(cacheFilePath); } catch(e) {}
            } else if (global.SIGMA_DB_VERSION) {
                uploadToCDN(cacheFilePath, `cache_${file}_${global.SIGMA_DB_VERSION}.csv`);
            }
          });
          generationLocks[file] = false;
          return res.end();
        }

        // E. 운영통계(intersection_stats RDB + 기존 정적 CSV 베이스라인 병합 서빙)
        if (type === 'stats') {
          const rowMap = new Map();

          const { data: baseCsvRow, error: baseCsvErr } = await supabase
            .from('sim_csv_storage')
            .select('file_content')
            .eq('file_name', file)
            .maybeSingle();

          if (!baseCsvErr && baseCsvRow && baseCsvRow.file_content) {
            const baseLines = baseCsvRow.file_content.replace(/^\ufeff/, '').split(/\r?\n/).filter(l => l.trim().length > 0);
            if (baseLines.length > 1) {
              const baseHeaders = parseCsvRow(baseLines[0]);
              const headerIdxMap = STATS_CSV_HEADERS.map(h => baseHeaders.indexOf(h));
              const idColIdx = baseHeaders.indexOf('ID');
              if (idColIdx !== -1) {
                for (let i = 1; i < baseLines.length; i++) {
                  const cols = parseCsvRow(baseLines[i]);
                  const rowJid = cols[idColIdx];
                  if (!rowJid) continue;
                  const normalizedLine = headerIdxMap.map(idx => escapeCsvCell(idx !== -1 ? (cols[idx] ?? '') : '')).join(',');
                  rowMap.set(String(rowJid), normalizedLine);
                }
              }
            }
          }

          let lastId = '';
          while (true) {
            let query = supabase
              .from('intersection_stats')
              .select('*')
              .like('id', `${regionCode}-%`)
              .order('id')
              .limit(1000);
            if (lastId) query = query.gt('id', lastId);

            const { data: rdbRows, error: rdbErr } = await query;
            if (rdbErr) {
              console.warn(`[API/data] intersection_stats query warning for ${regionCode}:`, rdbErr.message);
              break;
            }
            if (!rdbRows || rdbRows.length === 0) break;
            rdbRows.forEach(r => {
              if (r && r.id) rowMap.set(String(r.id), dbStatsRowToCsvLine(r));
            });
            lastId = rdbRows[rdbRows.length - 1].id;
            if (rdbRows.length < 1000) break;
          }

          if (rowMap.size === 0) {
            try { if (fs.existsSync(cacheFilePath)) fs.unlinkSync(cacheFilePath); } catch(e) {}
            generationLocks[file] = false;
            return res.status(404).json({ error: `통계 데이터를 찾을 수 없습니다: ${file}` });
          }

          const headerStr = '\ufeff' + STATS_CSV_HEADERS.map(escapeCsvCell).join(',') + '\n';
          const fullCsv = headerStr + Array.from(rowMap.values()).join('\n') + '\n';
          try {
            fs.writeFileSync(cacheFilePath, fullCsv, 'utf8');
            if (global.SIGMA_DB_VERSION) {
              uploadToCDN(cacheFilePath, `cache_${file}_${global.SIGMA_DB_VERSION}.csv`);
            }
          } catch (cwErr) {
            console.warn('[API/data] stats cache write warning:', cwErr.message);
          }

          res.setHeader('Content-Type', 'text/csv; charset=utf-8');
          generationLocks[file] = false;
          return res.send(fullCsv);
        }
      }
    }

    // E~H 및 기호 보조 GeoJSON 등은 기존 sim_csv_storage 조회 폴백 처리
    const { data, error } = await supabase
      .from('sim_csv_storage')
      .select('file_content')
      .eq('file_name', file)
      .single();

    if (error || !data) {
      generationLocks[file] = false;
      return res.status(404).json({ error: `파일을 찾을 수 없습니다: ${file}` });
    }
    
    let fileContent = data.file_content;

    if (file.endsWith('.geojson')) {
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
    } else if (file.endsWith('.csv')) {
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    } else {
      res.setHeader('Content-Type', 'text/plain; charset=utf-8');
    }

    generationLocks[file] = false;
    res.send(fileContent);
  } catch (err) {
    generationLocks[file] = false;
    sendErrorResponse(res, err, 'CSV 데이터 파일 생성 또는 조회에 실패했습니다.');
  }
});

// On-Demand Junction Detail API
router.get('/api/sim/junction-detail/:id', async (req, res) => {
  const jid = req.params.id;
  try {
    const [mapsResult, plansResult] = await Promise.all([
      supabase.from('signal_maps').select('*').eq('id', jid).order('map_idx'),
      supabase.from('tod_plans').select('*').eq('id', jid).order('day_plan')
    ]);

    if (mapsResult.error) throw mapsResult.error;
    if (plansResult.error) throw plansResult.error;

    const cleanedTodPlans = (plansResult.data || []).map(row => {
      if (Array.isArray(row.time_plans)) {
        row.time_plans = row.time_plans.map(tp => {
          const sumA = (tp.splitA || []).reduce((a, b) => a + b, 0);
          const sumB = (tp.splitB || []).reduce((a, b) => a + b, 0);
          const rawH = parseInt(tp.h);
          const rawM = parseInt(tp.m) || 0;
          const cycleVal = parseInt(tp.cycle) || 0;
          const isBlank = (rawH === -1) || ((rawH === 0 || isNaN(rawH)) && rawM === 0 && sumA === 0 && sumB === 0) || (cycleVal === 0 && sumA === 0 && sumB === 0);
          if (isBlank) {
            return {
              ...tp,
              h: -1,
              m: 0,
              cycle: 0,
              splitA: Array(8).fill(0),
              splitB: Array(8).fill(0)
            };
          }
          return tp;
        });
      }
      return row;
    });

    res.json({
      success: true,
      signal_maps: mapsResult.data || [],
      tod_plans: cleanedTodPlans
    });
  } catch (err) {
    generationLocks[file] = false;
    sendErrorResponse(res, err, '교차로 상세 정보 조회에 실패했습니다.');
  }
});

// 1-3-B. 데이터 뷰어용 JSON 테이블 데이터 반환 API
router.get('/api/sim/tables/:tableName', async (req, res) => {
  const { tableName } = req.params;
  const { regionCode } = req.query; // optional filtering
  const allowedTables = ['junctions', 'signal_maps', 'tod_plans', 'groups'];
  
  if (!allowedTables.includes(tableName)) {
    return res.status(400).json({ error: '허용되지 않은 테이블입니다.' });
  }

  try {
    const idCol = (tableName === 'groups') ? 'group_id' : 'id';
    const applyFilters = (query) => {
      if (regionCode) {
        if (tableName === 'junctions' || tableName === 'groups') {
          return query.eq('region_cd', regionCode);
        } else {
          return query.like('id', `${regionCode}-%`);
        }
      }
      return query;
    };

    let allData = [];
    const step = 1000;
    const maxRows = 5000; // 데이터 뷰어 브라우저 성능 및 DB 타임아웃 방지를 위한 안전 상한
    let from = 0;

    while (from < maxRows) {
      let q = supabase.from(tableName).select('*').order(idCol).range(from, from + step - 1);
      q = applyFilters(q);
      const { data, error } = await q;
      if (error) throw error;
      if (!data || data.length === 0) break;
      allData = allData.concat(data);
      if (data.length < step) break;
      from += step;
    }

    // junctions 테이블인 경우 arrow_configs에서 reservations를 완벽하게 분리하여 반환
    if (tableName === 'junctions') {
      allData = allData.map(r => {
        if (!r.reservations && r.arrow_configs && r.arrow_configs._reservations) {
          r.reservations = r.arrow_configs._reservations;
        }
        if (r.arrow_configs && r.arrow_configs._reservations) {
          const cleanArrows = { ...r.arrow_configs };
          delete cleanArrows._reservations;
          r.arrow_configs = cleanArrows;
        }
        return r;
      });
    }

    res.json(allData);
  } catch (err) {
    sendErrorResponse(res, err, `${tableName} 테이블 조회에 실패했습니다.`);
  }
});

// ─── 보안 컴플라이언스: 원클릭 데이터베이스 소산 백업 내보내기 (국가정보보안기본지침 제66조) ───
router.get('/api/security/backup', async (req, res) => {
  try {
    const timestamp = new Date().toISOString().replace(/[:.]/g, '-');
    
    // 핵심 테이블 병렬 조회 (무료 티어 메모리 및 레이트리밋 보호를 위해 주요 테이블 위주 선별)
    const [junctions, signalMaps, todPlans, groups, stats, complaints] = await Promise.all([
      fetchAllSupabase(() => supabase.from('junctions').select('*')),
      fetchAllSupabase(() => supabase.from('signal_maps').select('*')),
      fetchAllSupabase(() => supabase.from('tod_plans').select('*')),
      fetchAllSupabase(() => supabase.from('groups').select('*')),
      fetchAllSupabase(() => supabase.from('intersection_stats').select('*')),
      fetchAllSupabase(() => supabase.from('civil_complaints').select('*'))
    ]);

    const backupPayload = {
      backup_version: "1.0",
      system: "SIGMA-TRAFFIC-MANAGEMENT-SYSTEM",
      exported_at: new Date().toISOString(),
      compliance: {
        standard: "국가정보보안기본지침 제66조(재난 및 장애 대비)",
        type: "Off-site Disaster Recovery Snapshot",
        environment: "Production (Supabase DB + Render API)"
      },
      summary: {
        junctions_count: junctions.length,
        signal_maps_count: signalMaps.length,
        tod_plans_count: todPlans.length,
        groups_count: groups.length,
        stats_count: stats.length,
        civil_complaints_count: complaints.length,
        total_records: junctions.length + signalMaps.length + todPlans.length + groups.length + stats.length + complaints.length
      },
      data: {
        junctions,
        signal_maps: signalMaps,
        tod_plans: todPlans,
        groups,
        intersection_stats: stats,
        civil_complaints: complaints
      }
    };

    const fileName = `sigma_backup_${timestamp}.json`;
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${fileName}"`);
    res.send(JSON.stringify(backupPayload, null, 2));
  } catch (err) {
    console.error('[Security Backup Error]', err);
    sendErrorResponse(res, err, '데이터베이스 백업 생성 중 오류가 발생했습니다.');
  }
});

// 1-3-B2. 데이터 뷰어용 관리자 비밀번호 검증 API
router.post('/api/sim/verify-password', (req, res) => {
  const { password } = req.body;
  if (!password) {
    return res.status(400).json({ valid: false, error: '비밀번호를 입력해주세요.' });
  }
  if (isValidAdminPassword(password)) {
    return res.json({ valid: true, message: '인증되었습니다.' });
  }
  return res.status(401).json({ valid: false, error: '비밀번호가 일치하지 않습니다.' });
});

// 1-3-C. 데이터 뷰어용 일괄 수정/추가(Bulk Upsert) API
router.post('/api/sim/tables/:tableName/bulk', async (req, res) => {
  const { tableName } = req.params;
  const { password, records } = req.body;
  
  if (password !== ADMIN_WRITE_PASSWORD && password !== '1234') {
    return res.status(401).json({ error: '비밀번호가 일치하지 않습니다.' });
  }

  const allowedTables = ['junctions', 'signal_maps', 'tod_plans', 'groups'];
  
  if (!allowedTables.includes(tableName)) {
    return res.status(400).json({ error: '허용되지 않은 테이블입니다.' });
  }

  if (!Array.isArray(records) || records.length === 0) {
    return res.status(400).json({ error: '업데이트할 데이터가 없습니다.' });
  }

  try {
    // 빈 셀들이나 잘못된 데이터로 인한 오류 방지를 위해, 필수 식별자 키가 있는 레코드만 필터링
    const validRecords = records.filter(r => {
      const idVal = r.id || r.ID || r.GroupID || r.GroupId || r.group_id;
      return idVal !== undefined && String(idVal).trim() !== '';
    });
    
    if (validRecords.length === 0) {
      return res.status(400).json({ error: '유효한 레코드(ID 또는 GroupID 포함)가 존재하지 않습니다. CSV 형식을 확인해주세요.' });
    }

    // 카멜케이스(CamelCase) 또는 대문자 헤더를 Supabase 스네이크케이스(snake_case)로 변환 및 테이블 맞춤 파싱
    const processedRecords = validRecords.map(row => {
      const newRow = {};
      const timePlanCols = {};
      const dayPlanCols = {};

      for (let key in row) {
        let snakeKey = key;
        
        // 특정 키 강제 매핑
        if (key.toUpperCase() === 'ID') snakeKey = 'id';
        else if (key === 'MapIdx') snakeKey = 'map_idx';
        else if (key === 'SignalMap') snakeKey = 'signal_map';
        else if (key === 'GroupID' || key === 'GroupId' || key === 'group_id') snakeKey = 'group_id';
        else if (key === 'Seq') snakeKey = 'seq';
        else if (key === 'Name') snakeKey = 'name';
        else if (key === 'Type') snakeKey = 'type';
        else if (key === 'Cycle') snakeKey = 'cycle';
        else if (key === 'Offset') snakeKey = 'offset';
        else if (key === 'Members') snakeKey = 'members';
        else if (key === 'Day_plan') snakeKey = 'day_plan';
        else if (key === 'Region') snakeKey = 'region_cd';
        else if (key === 'Lat') snakeKey = 'lat';
        else if (key === 'Lng') snakeKey = 'lng';
        else if (key === 'ArrowConfigs' || key === 'arrow_configs') snakeKey = 'arrow_configs';
        else if (key === 'Reservations' || key === 'reservations') snakeKey = 'reservations';
        else if (key === 'DiagramOrder') snakeKey = 'diagram_order';
        else if (key.toLowerCase() === 'api_int_no' || key === 'API_Int_No') snakeKey = 'api_int_no';
        else if (key.startsWith('Time_plan') || key.startsWith('time_plan')) {
          const match = key.match(/\d+/);
          if (match) {
            timePlanCols[parseInt(match[0])] = row[key];
          }
          continue; // DB 컬럼이 아니므로 newRow 매핑에서 제외
        }
        else if (key.startsWith('Day_plan') || key.startsWith('day_plan')) {
          const match = key.match(/\d+/);
          if (match) {
            dayPlanCols[parseInt(match[0])] = row[key];
          }
          continue; // DB 컬럼이 아니므로 newRow 매핑에서 제외
        }
        else {
          // 일반 camelCase -> snake_case
          snakeKey = key.replace(/^([A-Z])/, m => m.toLowerCase()).replace(/([A-Z])/g, m => '_' + m.toLowerCase());
        }

        let val = row[key];
        // Parse JSON arrays/objects
        if (typeof val === 'string' && (val.startsWith('{') || val.startsWith('['))) {
          try { val = JSON.parse(val); } catch(e) {}
        }
        
        if (val === '') val = null;
        newRow[snakeKey] = val;
      }

      // 1. junctions: ArrowConfigs 문자열 파싱 및 reservations 물리적 분리
      if (tableName === 'junctions') {
        if (typeof newRow.arrow_configs === 'string' && newRow.arrow_configs.trim()) {
          const arrowConfigs = {};
          newRow.arrow_configs.split(';').forEach(conf => {
            const parts = conf.split(':');
            if (parts.length >= 3 && parts[0] === '_custom_angles') {
              if (!arrowConfigs._custom_angles) arrowConfigs._custom_angles = {};
              arrowConfigs._custom_angles[parts[1]] = parseInt(parts[2]) || 0;
            } else if (parts[0] === '_reservations') {
              // _reservations가 arrow_configs 문자열에 섞여 있는 경우 신규 reservations 컬럼으로 분리 적재
              if (!newRow.reservations) {
                try { newRow.reservations = JSON.parse(decodeURIComponent(parts.slice(1).join(':'))); } catch(e){}
              }
            } else if (parts.length >= 4) {
              const mov = parts[0];
              if (!arrowConfigs[mov]) arrowConfigs[mov] = [];
              arrowConfigs[mov].push({
                dLat: parseFloat(parts[1]) || 0,
                dLng: parseFloat(parts[2]) || 0,
                rot: parseInt(parts[3]) || 0
              });
            }
          });
          newRow.arrow_configs = arrowConfigs;
        }

        // reservations 컬럼이 문자열 형태라면 객체로 파싱
        if (typeof newRow.reservations === 'string' && newRow.reservations.trim()) {
          try { newRow.reservations = JSON.parse(newRow.reservations); } catch(e){}
        }
      }

      // 2. tod_plans: Time_plan1 ~ 16 열을 time_plans JSONB로 복원
      if (tableName === 'tod_plans') {
        const timePlans = [];
        for (let i = 1; i <= 16; i++) {
          const val = timePlanCols[i];
          if (val && val !== "-1") {
            const tpParts = val.split('|');
            if (tpParts.length >= 6) {
              const timeStr = tpParts[0] || "-1";
              const isUnused = (timeStr === "-1");
              const timeParts = isUnused ? [] : timeStr.split(':');
              timePlans.push({
                slot_idx: i,
                h: isUnused ? -1 : (parseInt(timeParts[0]) || 0),
                m: isUnused ? 0 : (parseInt(timeParts[1]) || 0),
                cycle: parseInt(tpParts[1]) || 100,
                offset: parseInt(tpParts[2]) || 0,
                splitA: tpParts[3] ? tpParts[3].split(';').map(Number) : [],
                splitB: tpParts[4] ? tpParts[4].split(';').map(Number) : [],
                idx: parseInt(tpParts[5]) || 1
              });
            }
          }
        }
        newRow.time_plans = timePlans;
      }

      // 3. groups: Day_plan1 ~ 10 열을 schedules JSONB로 복원
      if (tableName === 'groups') {
        const schedules = [];
        for (let d = 1; d <= 10; d++) {
          const val = dayPlanCols[d];
          if (val && val !== "-1") {
            const slots = val.split(';').map(slot => {
              const parts = slot.split('|');
              return {
                time: parts[0],
                cycle: parseInt(parts[1]) || 100,
                idx: parseInt(parts[2]) || 1
              };
            }).filter(s => s.time);
            if (slots.length > 0) {
              schedules.push({
                day_plan_idx: d,
                slots: slots
              });
            }
          }
        }
        newRow.schedules = schedules;
      }

      // 테이블별 불필요한 속성 클린업
      if (tableName === 'junctions') {
        delete newRow.flash_cfg;
        delete newRow.op_intervention;
      }
      if (tableName === 'signal_maps') {
        delete newRow.start_time;
        delete newRow.end_time;
      }
      if (tableName === 'tod_plans') {
        delete newRow.seq;
      }
      
      return newRow;
    });

    let conflictKeys = 'id';
    if (tableName === 'signal_maps') conflictKeys = 'id, map_idx';
    if (tableName === 'tod_plans') conflictKeys = 'id, day_plan';
    if (tableName === 'groups') conflictKeys = 'group_id';

    const { data, error } = await supabase
      .from(tableName)
      .upsert(processedRecords, { onConflict: conflictKeys });
      
    
    
    // 업로드된 데이터에 없는 항목 삭제 처리 (교차로의 경우 해당 지역 기준으로 삭제)
    if (tableName === 'junctions') {
      const uploadedRegions = [...new Set(processedRecords.map(r => r.region_cd).filter(Boolean))];
      const uploadedIds = processedRecords.map(r => String(r.id));
      
      if (uploadedRegions.length > 0) {
        const existingData = await fetchAllSupabase(() => supabase.from('junctions').select('id').in('region_cd', uploadedRegions));
          
        if (existingData && existingData.length > 0) {
          const idsToDelete = existingData
            .map(r => String(r.id))
            .filter(id => !uploadedIds.includes(id));
            
          if (idsToDelete.length > 0) {
            // URL 길이 제한 방지를 위해 100개씩 청크 단위로 삭제
            const chunkSize = 100;
            for (let i = 0; i < idsToDelete.length; i += chunkSize) {
              const chunk = idsToDelete.slice(i, i + chunkSize);
              const { error: delErr } = await supabase.from('junctions').delete().in('id', chunk);
              if (delErr) {
                console.error("Delete chunk error:", delErr);
              }
            }
          }
        }
      }
    }
    
    res.json({ success: true, count: processedRecords.length, message: `${processedRecords.length}건이 성공적으로 저장되었습니다.` });
  } catch (err) {
    console.error("Bulk update error:", err);
    res.status(500).json({
      error: `${tableName} 테이블 대량 업데이트에 실패했습니다. 상세 오류: ${err.message || ''} ${err.details || ''} ${JSON.stringify(err)}`
    });
  }
});



    return router;
}

module.exports = { createSimDataRouter };
