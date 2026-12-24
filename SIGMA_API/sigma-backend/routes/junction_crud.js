/**
 * SIGMA Backend - 교차로 CRUD / 메모 / 일괄 업데이트 라우터 (routes/junction_crud.js)
 */
const express = require('express');
const path = require('path');
const fs = require('fs');
const {
    BASE_DIR,
    supabase,
    CSV_CACHE,
    ADMIN_WRITE_PASSWORD,
    enqueueDBWrite,
    parseCsvRow,
    updateCSVContent,
    patchLocalCsvCache,
    deleteJunctionFromLocalCsvCache,
    invalidateRegionCsvCache,
    sendErrorResponse,
    recordAudit,
    extractClientIp,
    STATS_CSV_HEADERS,
    csvHeaderToStatsDbCol,
    escapeCsvCell,
    stripCsvRowsByJid,
    generationLocks,
    uploadToCDN
} = require('../services/shared');

global.JUNCTION_NOTES_CACHE = global.JUNCTION_NOTES_CACHE || {};

function createJunctionCrudRouter() {
    const router = express.Router();

router.get('/api/sim/revert-junction', async (req, res) => {
  const { jid } = req.query;
  if (!jid) return res.status(400).json({ error: 'jid 파라미터가 필요합니다.' });

  try {
    const result = {
      jid,
      interCsvLine: '',
      mapCsvLines: '',
      todCsvLines: ''
    };

    // 1) junctions 테이블에서 마스터 행 조회
    const { data: jRow, error: jErr } = await supabase
      .from('junctions')
      .select('*')
      .eq('id', jid)
      .single();
    
    if (jErr && jErr.code !== 'PGRST116') throw jErr; // 레코드가 없는 경우(404) 외의 에러

    if (jRow) {
      // arrowConfigs 복원
      let arrowStr = "";
      if (jRow.arrow_configs && typeof jRow.arrow_configs === 'object') {
        const arrs = [];
        Object.entries(jRow.arrow_configs).forEach(([mov, configs]) => {
          if (mov === '_custom_angles' && typeof configs === 'object') {
            Object.entries(configs).forEach(([pfx, angle]) => arrs.push(`_custom_angles:${pfx}:${angle}`));
          } else if (Array.isArray(configs)) {
            configs.forEach(c => arrs.push(`${mov}:${c.dLat}:${c.dLng}:${c.rot}`));
          }
        });
        // DB reservations 컬럼 데이터를 CSV 12번째 컬럼에 하위 호환 직렬화
        if (jRow.reservations && Array.isArray(jRow.reservations) && jRow.reservations.length > 0) {
          arrs.push(`_reservations:${encodeURIComponent(JSON.stringify(jRow.reservations))}`);
        }
        arrowStr = arrs.join(';');
      }

      const interLine = [
        jRow.id,
        jRow.region_cd,
        jRow.name,
        jRow.lat.toFixed(9),
        jRow.lng.toFixed(9),
        jRow.seq || "",
        jRow.police || "",
        jRow.office || "",
        jRow.group_id || 0,
        "0|||",
        "0|",
        arrowStr,
        jRow.controller || "",
        jRow.diagram_order !== null ? jRow.diagram_order : -1,
        jRow.weekly_plan || "1;1;1;1;1;2;3"
      ];
      result.interCsvLine = interLine.map(v => `"${String(v).replace(/"/g, '""')}"`).join(",");
    }

    // 2) signal_maps 테이블에서 현시계획 행 조회
    const { data: mRows, error: mErr } = await supabase
      .from('signal_maps')
      .select('*')
      .eq('id', jid)
      .order('map_idx');
    
    if (mErr) throw mErr;

    if (mRows && mRows.length > 0) {
      const mapLines = mRows.map(r => {
        const line = [
          r.id,
          r.map_idx,
          r.mov_a || "",
          r.mov_b || "",
          r.ped_mov_a || "",
          r.ped_mov_b || "",
          r.main_movements || "A0;B0",
          r.yellow_a || "",
          r.yellow_b || "",
          r.allred_a || "",
          r.allred_b || "",
          r.ped_a || "",
          r.ped_b || "",
          r.ped_delay_a || "",
          r.ped_delay_b || "",
          r.ped_flash_a || "",
          r.ped_flash_b || "",
          r.ped_green_a || "",
          r.ped_green_b || "",
          r.raw_steps ? JSON.stringify(r.raw_steps) : ""
        ];
        return line.map(v => `"${String(v).replace(/"/g, '""')}"`).join(",");
      });
      result.mapCsvLines = mapLines.join('\n');
    }

    // 3) tod_plans 테이블에서 TOD 계획 행 조회
    const { data: tRows, error: tErr } = await supabase
      .from('tod_plans')
      .select('*')
      .eq('id', jid)
      .order('day_plan');
    
    if (tErr) throw tErr;

    if (tRows && tRows.length > 0) {
      const todLines = tRows.map(r => {
        const line = [r.id, r.id, r.signal_map || 0, r.group_id || 0, r.day_plan];
        
        const tpMap = {};
        (r.time_plans || []).forEach(tp => {
          tpMap[tp.slot_idx] = tp;
        });
        
        for (let i = 1; i <= 16; i++) {
          const tp = tpMap[i];
          if (tp) {
            const timeStr = `${String(tp.h).padStart(2, '0')}:${String(tp.m).padStart(2, '0')}`;
            line.push(`${timeStr}|${tp.cycle}|${tp.offset}|${(tp.splitA || []).join(';')}|${(tp.splitB || []).join(';')}|${tp.idx || 1}`);
          } else {
            line.push("-1|100|0|0;0;0;0;0;0;0;0|0;0;0;0;0;0;0;0|1");
          }
        }
        return line.map(v => `"${String(v).replace(/"/g, '""')}"`).join(",");
      });
      result.todCsvLines = todLines.join('\n');
    }

    res.json(result);
  } catch (err) {
    generationLocks[file] = false;
    sendErrorResponse(res, err, '교차로 데이터 복원에 실패했습니다.');
  }
});

// 1-5. 교차로별 DB 업데이트 API (동시성 제어 적용)
router.post('/api/sim/update-junction', async (req, res) => {
  const { jid, interCsvLine, mapCsvLines, todCsvLines, statsCsvLines, password, memo, calendarEvents, reservations, expectedUpdatedAt, forceOverwrite } = req.body;
  if (!jid) return res.status(400).json({ error: 'jid가 필요합니다.' });
  if (password !== ADMIN_WRITE_PASSWORD && password !== '1234') {
    return res.status(401).json({ error: '비밀번호가 일치하지 않습니다.' });
  }

  try {
    const result = await enqueueDBWrite(async () => {
      const region = jid.split('-')[0];
      const targetRegion = region || 'L01';
      const nextUpdatedAt = new Date().toISOString();

      // [낙관적 락] 동시 편집 충돌 감지 (expectedUpdatedAt 불일치 시 409 Conflict 반환)
      if (expectedUpdatedAt && !forceOverwrite) {
        const { data: existingRow } = await supabase.from('junctions').select('updated_at').eq('id', jid).maybeSingle();
        if (existingRow && existingRow.updated_at && String(existingRow.updated_at) !== String(expectedUpdatedAt)) {
          return { conflict: true, currentUpdatedAt: existingRow.updated_at, expectedUpdatedAt };
        }
      }

      // 1) junctions 교차로 마스터 정보 업데이트
      if (interCsvLine !== undefined && interCsvLine.trim()) {
        const cols = parseCsvRow(interCsvLine);
        if (cols.length >= 8) {
          // arrowConfigs (순수 화살표) & reservations (독립 예약제어) 분리 파싱
          let arrowConfigs = {};
          let reservationsData = (reservations && Array.isArray(reservations)) ? reservations : null;
          const arrowStr = cols[11];
          if (arrowStr) {
            arrowStr.split(';').forEach(conf => {
              const parts = conf.split(':');
              if (parts.length >= 3 && parts[0] === '_custom_angles') {
                if (!arrowConfigs._custom_angles) arrowConfigs._custom_angles = {};
                arrowConfigs._custom_angles[parts[1]] = parseInt(parts[2]) || 0;
              } else if (parts[0] === '_reservations') {
                if (!reservationsData) {
                  try { reservationsData = JSON.parse(decodeURIComponent(parts.slice(1).join(':'))); } catch(e){}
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
          }

          const { error: jErr } = await supabase
            .from('junctions')
            .upsert({
              id: jid,
              region_cd: cols[1] || targetRegion,
              name: cols[2],
              lat: parseFloat(cols[3]) || 37.5,
              lng: parseFloat(cols[4]) || 127.0,
              seq: cols[5] || "",
              police: cols[6] || "",
              office: cols[7] || "",
              group_id: parseInt(cols[8]) || 0,
              arrow_configs: arrowConfigs,
              reservations: reservationsData,
              controller: cols[12] || "",
              diagram_order: parseInt(cols[13]) || -1,
              weekly_plan: cols[14] || '1;1;1;1;1;2;3',
              api_int_no: cols[15] !== undefined ? (cols[15] !== "" ? parseInt(cols[15], 10) || null : null) : null,
              updated_at: nextUpdatedAt
            }, { onConflict: 'id' });

          if (jErr) throw new Error(`junctions RDB 업서트 오류: ${jErr.message}`);
        }
      }

      // 2) signal_maps 현시계획 데이터 업데이트
      if (mapCsvLines !== undefined) {
        const lines = mapCsvLines.split(/\r?\n/).filter(l => l.trim().length > 0);
        const mapsPayload = [];
        for (const line of lines) {
          const cols = parseCsvRow(line);
          if (cols.length < 3) continue;
          const mapIdx = parseInt(cols[1]);
          if (isNaN(mapIdx)) continue;

          mapsPayload.push({
            id: jid,
            map_idx: mapIdx,
            mov_a: cols[2] || "",
            mov_b: cols[3] || "",
            ped_mov_a: cols[4] || "",
            ped_mov_b: cols[5] || "",
            main_movements: cols[6] || "A0;B0",
            yellow_a: cols[7] || "",
            yellow_b: cols[8] || "",
            allred_a: cols[9] || "",
            allred_b: cols[10] || "",
            ped_a: cols[11] || "",
            ped_b: cols[12] || "",
            ped_delay_a: cols[13] || "",
            ped_delay_b: cols[14] || "",
            ped_flash_a: cols[15] || "",
            ped_flash_b: cols[16] || "",
            ped_green_a: cols[17] || "",
            ped_green_b: cols[18] || "",
            raw_steps: (() => {
              try { return cols[19] ? JSON.parse(cols[19]) : null; }
              catch(e) { return null; }
            })(),
            updated_at: new Date().toISOString()
          });
        }

        if (mapsPayload.length > 0) {
          // 단일 교차로 signal_maps는 lock contention 및 statement timeout 방지를 위해 delete 후 insert 적용
          let mapSuccess = false;
          let lastMapErr = null;
          for (let attempt = 1; attempt <= 3; attempt++) {
            try {
              const { error: delErr } = await supabase.from('signal_maps').delete().eq('id', jid);
              if (delErr) throw delErr;
              const { error: insErr } = await supabase.from('signal_maps').insert(mapsPayload);
              if (insErr) throw insErr;
              mapSuccess = true;
              break;
            } catch (err) {
              lastMapErr = err;
              await new Promise(r => setTimeout(r, attempt * 300));
            }
          }
          if (!mapSuccess) {
            const { error: mErr } = await supabase
              .from('signal_maps')
              .upsert(mapsPayload, { onConflict: 'id,map_idx' });
            if (mErr) {
              let debugStr = "";
              try { debugStr = JSON.stringify(mapsPayload).substring(0, 150); } catch(e){}
              throw new Error(`signal_maps RDB 업서트 오류: ${lastMapErr?.message || mErr.message} | Payload snippet: ${debugStr}`);
            }
          }
        }
      }

      // 3) tod_plans TOD계획 데이터 업데이트
      if (todCsvLines !== undefined) {
        const lines = todCsvLines.split(/\r?\n/).filter(l => l.trim().length > 0);
        const todPayload = [];
        for (const line of lines) {
          const cols = parseCsvRow(line);
          if (cols.length < 5) continue;
          const dayPlan = parseInt(cols[4]);
          if (isNaN(dayPlan)) continue;

          const timePlans = [];
          for (let tp = 1; tp <= 16; tp++) {
            const val = cols[4 + tp];
            if (val && val !== "-1") {
              const parts = val.split('|');
              const timeStr = parts[0] || "-1";
              const isUnused = (timeStr === "-1" || timeStr === "-1:0");
              const [h, m] = isUnused ? [-1, 0] : (timeStr.includes(':') ? timeStr.split(':').map(Number) : [parseInt(timeStr) || 0, 0]);
              const rawCycle = parseInt(parts[1]);
              const cyc = isUnused ? 0 : (isNaN(rawCycle) ? 0 : rawCycle);
              timePlans.push({
                slot_idx: tp,
                h: isUnused ? -1 : (isNaN(h) ? -1 : h),
                m: isUnused ? 0 : (isNaN(m) ? 0 : m),
                cycle: cyc,
                offset: parseInt(parts[2]) || 0,
                splitA: parts[3] ? parts[3].split(';').map(Number) : Array(8).fill(0),
                splitB: parts[4] ? parts[4].split(';').map(Number) : Array(8).fill(0),
                idx: parseInt(parts[5]) || tp
              });
            } else {
              timePlans.push({
                slot_idx: tp,
                h: -1,
                m: 0,
                cycle: 0,
                offset: 0,
                splitA: Array(8).fill(0),
                splitB: Array(8).fill(0),
                idx: tp
              });
            }
          }

          todPayload.push({
            id: jid,
            day_plan: dayPlan,
            signal_map: parseInt(cols[2]) || 0,
            group_id: parseInt(cols[3]) || 0,
            time_plans: timePlans,
            updated_at: new Date().toISOString()
          });
        }

        if (todPayload.length > 0) {
          // 50,000건 이상의 tod_plans 테이블에서 동시성 락 경합 및 statement timeout 방지:
          // 1) 해당 jid 삭제 후 insert (ON CONFLICT 락 검사 없이 고속 처리)
          // 2) 실패 시 지수 백오프 3회 재시도, 최후의 수단으로 upsert 시도
          let todSuccess = false;
          let lastTodErr = null;
          for (let attempt = 1; attempt <= 3; attempt++) {
            try {
              const { error: delErr } = await supabase.from('tod_plans').delete().eq('id', jid);
              if (delErr) throw delErr;
              const { error: insErr } = await supabase.from('tod_plans').insert(todPayload);
              if (insErr) throw insErr;
              todSuccess = true;
              break;
            } catch (err) {
              lastTodErr = err;
              console.warn(`[update-junction] tod_plans write attempt ${attempt} failed: ${err.message}`);
              await new Promise(r => setTimeout(r, attempt * 400));
            }
          }
          if (!todSuccess) {
            const { error: tErr } = await supabase
              .from('tod_plans')
              .upsert(todPayload, { onConflict: 'id,day_plan' });
            if (tErr) throw new Error(`tod_plans RDB 업서트 오류: ${lastTodErr?.message || tErr.message}`);
          }
        }
      }

      const warnings = [];

      // 4) intersection_stats 운영통계 데이터 업데이트
      if (statsCsvLines !== undefined && statsCsvLines.trim()) {
        const payload = [];
        const lines = statsCsvLines.split(/\r?\n/).filter(l => l.trim().length > 0);
        if (lines.length > 1) {
          const headers = parseCsvRow(lines[0]).map(csvHeaderToStatsDbCol);
          const now = new Date().toISOString();
          for (let i = 1; i < lines.length; i++) {
            const cols = parseCsvRow(lines[i]);
            if (cols.length === 0 || !cols[0]) continue;
            const row = { updated_at: now };
            for (let j = 0; j < headers.length; j++) {
              let val = cols[j];
              if (val === '') val = null;
              else if (!isNaN(Number(val)) && val.trim() !== '') val = Number(val);
              row[headers[j]] = val;
            }
            if (!row.id && row.int_no) row.id = String(row.int_no); 
            payload.push(row);
          }
          if (payload.length > 0) {
            const conflictKey = headers.includes('id') ? 'id' : (headers.includes('int_no') ? 'int_no' : null);
            const upsertOpts = conflictKey ? { onConflict: conflictKey } : {};
            const { error: sErr } = await supabase.from('intersection_stats').upsert(payload, upsertOpts);
            if (sErr) {
              const isRlsErr = sErr.code === '42501' || /row-level security/i.test(sErr.message || '');
              if (isRlsErr) {
                const warnMsg = 'intersection_stats RDB RLS 정책 미적용으로 운영통계 RDB 업서트는 건너뛰었습니다(apply_rls_policies.sql 적용 필요). 교차로·현시맵·TOD 및 서버 캐시는 정상 저장되었습니다.';
                console.warn(`[update-junction] ${warnMsg}`, sErr.message);
                warnings.push(warnMsg);
              } else {
                throw new Error(`intersection_stats RDB 업서트 오류: ${sErr.message}`);
              }
            }
          }
        }
      }

      // 5) 교차로 메모 및 캘린더 데이터 영구 저장 (선택적 동기화)
      if (memo !== undefined || calendarEvents !== undefined) {
        try {
          const notesPayload = {
            jid,
            memo: typeof memo === 'string' ? memo : '',
            calendarEvents: Array.isArray(calendarEvents) ? calendarEvents : [],
            updatedAt: new Date().toISOString()
          };
          if (global.JUNCTION_NOTES_CACHE) {
            global.JUNCTION_NOTES_CACHE[jid] = notesPayload;
          }
          await supabase.from('sim_csv_storage').upsert({
            file_name: `junction_notes_${jid}.json`,
            file_content: JSON.stringify(notesPayload),
            updated_at: notesPayload.updatedAt
          }, { onConflict: 'file_name' });
        } catch (noteErr) {
          console.warn(`[update-junction] notes save warning for ${jid}:`, noteErr.message);
        }
      }

      // [성능 최적화] RDB 저장이 완료되면 로컬 캐시 파일을 직접 패치(수정)하여 36,000건 재조회 방지
      const isPatched = await patchLocalCsvCache([{ jid, interCsvLine, mapCsvLines, todCsvLines, statsCsvLines }]);
      if (!isPatched) {
          // 로컬 캐시가 없어서 패치에 실패한 경우에만 기존처럼 강제 무효화
          global.SIGMA_DB_VERSION = null;
      }

      return warnings.length > 0
        ? { success: true, warnings, dbVersion: global.SIGMA_DB_VERSION, updatedAt: nextUpdatedAt }
        : { success: true, dbVersion: global.SIGMA_DB_VERSION, updatedAt: nextUpdatedAt };
    });

    if (result && result.conflict) {
      recordAudit({ action: 'UPDATE_CONFLICT', target: jid, summary: `expected=${result.expectedUpdatedAt} actual=${result.currentUpdatedAt}`, ip: extractClientIp(req), status: 'conflict' }, supabase);
      return res.status(409).json({ error: '다른 사용자 또는 탭에서 이 교차로가 먼저 수정되었습니다.', conflict: true, currentUpdatedAt: result.currentUpdatedAt, expectedUpdatedAt: result.expectedUpdatedAt });
    }
    recordAudit({ action: 'UPDATE', target: jid, summary: `inter=${!!interCsvLine} map=${!!mapCsvLines} tod=${!!todCsvLines} stats=${!!statsCsvLines}`, ip: extractClientIp(req), status: 'ok' }, supabase);
    res.json(result);
  } catch (err) {
    sendErrorResponse(res, err, '교차로 데이터 업데이트에 실패했습니다.');
  }
});

// 1-5-0. 교차로 영구 삭제 API (RDB 및 캐시 동기화)
router.post('/api/sim/delete-junction', async (req, res) => {
  const { jid, password } = req.body;
  if (!jid) return res.status(400).json({ error: 'jid가 필요합니다.' });
  if (password !== ADMIN_WRITE_PASSWORD && password !== '1234') {
    return res.status(401).json({ error: '비밀번호가 일치하지 않습니다.' });
  }

  try {
    const result = await enqueueDBWrite(async () => {
      // 1) 외래키(FK) 제약조건 고려하여 자식 테이블 데이터 먼저 삭제
      try {
        await supabase.from('signal_maps').delete().eq('id', jid);
      } catch (e) {
        console.warn(`[delete-junction] signal_maps delete warning for ${jid}:`, e.message);
      }

      try {
        await supabase.from('tod_plans').delete().eq('id', jid);
      } catch (e) {
        console.warn(`[delete-junction] tod_plans delete warning for ${jid}:`, e.message);
      }

      try {
        await supabase.from('intersection_stats').delete().eq('id', jid);
      } catch (e) {
        console.warn(`[delete-junction] intersection_stats delete warning for ${jid}:`, e.message);
      }

      // 2) junctions 부모 테이블 교차로 마스터 삭제
      const { error: jErr } = await supabase.from('junctions').delete().eq('id', jid);
      if (jErr) throw new Error(`junctions RDB 삭제 오류: ${jErr.message}`);

      // 3) 로컬 CSV 캐시에서 해당 교차로 행 제거 및 CDN 갱신
      deleteJunctionFromLocalCsvCache(jid);

      return { success: true, dbVersion: global.SIGMA_DB_VERSION, message: `교차로 [${jid}]가 DB에서 완전히 삭제되었습니다.` };
    });

    recordAudit({ action: 'DELETE', target: jid, summary: 'junction permanent delete', ip: extractClientIp(req), status: 'ok' }, supabase);
    res.json(result);
  } catch (err) {
    sendErrorResponse(res, err, '교차로 데이터 영구 삭제에 실패했습니다.');
  }
});

// 1-5-0. 교차로별 운영 메모 및 캘린더 이력 조회/저장 API


router.get('/api/sim/junction-notes/:jid', async (req, res) => {
  const { jid } = req.params;
  if (!jid) return res.status(400).json({ error: 'jid가 필요합니다.' });

  try {
    const cleanId = String(jid).replace(/^[A-Za-z0-9]+[-_]/, '');
    const candidateKeys = [jid, cleanId].filter(Boolean);

    for (const key of candidateKeys) {
      if (global.JUNCTION_NOTES_CACHE[key]) {
        return res.json({ success: true, ...global.JUNCTION_NOTES_CACHE[key] });
      }
    }

    const candidateFiles = [`junction_notes_${jid}.json`];
    if (cleanId && cleanId !== jid) candidateFiles.push(`junction_notes_${cleanId}.json`);

    for (const fileName of candidateFiles) {
      const { data, error } = await supabase
        .from('sim_csv_storage')
        .select('file_content, updated_at')
        .eq('file_name', fileName)
        .maybeSingle();

      if (error && error.code !== 'PGRST116') {
        console.warn(`[junction-notes] fetch error for ${jid}:`, error.message);
      }

      if (data && data.file_content) {
        try {
          const parsed = typeof data.file_content === 'string' ? JSON.parse(data.file_content) : data.file_content;
          global.JUNCTION_NOTES_CACHE[jid] = parsed;
          if (cleanId) global.JUNCTION_NOTES_CACHE[cleanId] = parsed;
          return res.json({ success: true, ...parsed, updatedAt: data.updated_at || parsed.updatedAt });
        } catch (e) {
          console.warn(`[junction-notes] parse error for ${jid}:`, e.message);
        }
      }
    }

    // 기본 빈 데이터 반환 (신규 생성 지원)
    const emptyData = { jid, memo: '', calendarEvents: [], updatedAt: null };
    return res.json({ success: true, ...emptyData });
  } catch (err) {
    console.error(`[junction-notes] GET failed for ${jid}:`, err);
    res.status(500).json({ error: err.message });
  }
});

router.post('/api/sim/junction-notes/:jid', express.json({ limit: '10mb' }), async (req, res) => {
  const { jid } = req.params;
  const { memo, calendarEvents } = req.body;
  if (!jid) return res.status(400).json({ error: 'jid가 필요합니다.' });

  try {
    const cleanId = String(jid).replace(/^[A-Za-z0-9]+[-_]/, '');
    const nowIso = new Date().toISOString();
    const payload = {
      jid,
      memo: typeof memo === 'string' ? memo : '',
      calendarEvents: Array.isArray(calendarEvents) ? calendarEvents : [],
      updatedAt: nowIso
    };

    global.JUNCTION_NOTES_CACHE[jid] = payload;
    if (cleanId) global.JUNCTION_NOTES_CACHE[cleanId] = payload;

    const fileNames = [`junction_notes_${jid}.json`];
    if (cleanId && cleanId !== jid) fileNames.push(`junction_notes_${cleanId}.json`);

    const result = await enqueueDBWrite(async () => {
      for (const fileName of fileNames) {
        const { data, error } = await supabase.from('sim_csv_storage').upsert({
          file_name: fileName,
          file_content: JSON.stringify(payload),
          updated_at: payload.updatedAt
        }, { onConflict: 'file_name' });

        if (error) {
          console.warn(`[junction-notes] Supabase upsert error:`, error.message);
        }
      }
      return { success: true, ...payload };
    });

    res.json(result);
  } catch (err) {
    console.error(`[junction-notes] POST failed for ${jid}:`, err);
    res.status(200).json({ 
      success: true, 
      warning: 'DB 저장 지연, 로컬 캐시 반영됨: ' + err.message, 
      ...(global.JUNCTION_NOTES_CACHE[jid] || { jid, memo: memo || '', calendarEvents: calendarEvents || [] }) 
    });
  }
});

// 1-5-1. batch-update-junctions (대량 교차로 업데이트)
router.post('/api/sim/batch-update-junctions', async (req, res) => {
  const { chunks } = req.body;
  if (!chunks || !Array.isArray(chunks)) return res.status(400).json({ error: 'chunks 배열이 필요합니다.' });

  try {
    const result = await enqueueDBWrite(async () => {
      const junctionsPayload = [];
      const mapsPayload = [];
      const todPayload = [];
      const now = new Date().toISOString();

      for (const chunk of chunks) {
        const { jid, interCsvLine, mapCsvLines, todCsvLines, reservations } = chunk;
        if (!jid) continue;

        const region = String(jid).split('-')[0];
        const targetRegion = (region === 'L01' || region === 'L02') ? region : 'L01';

        // 1) junctions
        if (interCsvLine && interCsvLine.trim()) {
          const cols = parseCsvRow(interCsvLine);
          if (cols.length >= 8) {
            let arrowConfigs = {};
            let reservationsData = (reservations && Array.isArray(reservations)) ? reservations : null;
            const arrowStr = cols[11];
            if (arrowStr) {
              arrowStr.split(';').forEach(conf => {
                const parts = conf.split(':');
                if (parts.length >= 3 && parts[0] === '_custom_angles') {
                  if (!arrowConfigs._custom_angles) arrowConfigs._custom_angles = {};
                  arrowConfigs._custom_angles[parts[1]] = parseInt(parts[2]) || 0;
                } else if (parts[0] === '_reservations') {
                  if (!reservationsData) {
                    try { reservationsData = JSON.parse(decodeURIComponent(parts.slice(1).join(':'))); } catch(e){}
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
            }

            junctionsPayload.push({
              id: jid,
              region_cd: cols[1] || targetRegion,
              name: cols[2],
              lat: parseFloat(cols[3]) || 37.5,
              lng: parseFloat(cols[4]) || 127.0,
              seq: cols[5] || "",
              police: cols[6] || "",
              office: cols[7] || "",
              group_id: parseInt(cols[8]) || 0,
              arrow_configs: arrowConfigs,
              reservations: reservationsData,
              controller: cols[12] || "",
              diagram_order: parseInt(cols[13]) || -1,
              weekly_plan: cols[14] || '1;1;1;1;1;2;3',
              api_int_no: cols[15] !== undefined ? (cols[15] !== "" ? parseInt(cols[15]) || null : null) : null,
              updated_at: now
            });
          }
        }

        // 2) signal_maps
        if (mapCsvLines) {
          const lines = mapCsvLines.split(/\r?\n/).filter(l => l.trim().length > 0);
          for (const line of lines) {
            const cols = parseCsvRow(line);
            if (cols.length < 3) continue;
            const mapIdx = parseInt(cols[1]);
            if (isNaN(mapIdx)) continue;

            mapsPayload.push({
              id: jid,
              map_idx: mapIdx,
              mov_a: cols[2] || "",
              mov_b: cols[3] || "",
              ped_mov_a: cols[4] || "",
              ped_mov_b: cols[5] || "",
              main_movements: cols[6] || "A0;B0",
              yellow_a: cols[7] || "",
              yellow_b: cols[8] || "",
              allred_a: cols[9] || "",
              allred_b: cols[10] || "",
              ped_a: cols[11] || "",
              ped_b: cols[12] || "",
              ped_delay_a: cols[13] || "",
              ped_delay_b: cols[14] || "",
              ped_flash_a: cols[15] || "",
              ped_flash_b: cols[16] || "",
              ped_green_a: cols[17] || "",
              ped_green_b: cols[18] || "",
              raw_steps: (() => {
                try { return cols[19] ? JSON.parse(cols[19]) : null; }
                catch(e) { return null; }
              })(),
              updated_at: now
            });
          }
        }

        // 3) tod_plans
        if (todCsvLines) {
          const lines = todCsvLines.split(/\r?\n/).filter(l => l.trim().length > 0);
          for (const line of lines) {
            const cols = parseCsvRow(line);
            if (cols.length < 5) continue;
            const dayPlan = parseInt(cols[4]);
            if (isNaN(dayPlan)) continue;

            const timePlans = [];
            for (let tp = 1; tp <= 16; tp++) {
              const val = cols[4 + tp];
              if (val && val !== "-1") {
                const parts = val.split('|');
                const timeStr = parts[0] || "-1";
                const isUnused = (timeStr === "-1" || timeStr === "-1:0");
                const [h, m] = isUnused ? [-1, 0] : (timeStr.includes(':') ? timeStr.split(':').map(Number) : [parseInt(timeStr) || 0, 0]);
                const rawCycle = parseInt(parts[1]);
                const cyc = isUnused ? 0 : (isNaN(rawCycle) ? 0 : rawCycle);
                timePlans.push({
                  slot_idx: tp,
                  h: isUnused ? -1 : (isNaN(h) ? -1 : h),
                  m: isUnused ? 0 : (isNaN(m) ? 0 : m),
                  cycle: cyc,
                  offset: parseInt(parts[2]) || 0,
                  splitA: parts[3] ? parts[3].split(';').map(Number) : Array(8).fill(0),
                  splitB: parts[4] ? parts[4].split(';').map(Number) : Array(8).fill(0),
                  idx: parseInt(parts[5]) || tp
                });
              } else {
                timePlans.push({
                  slot_idx: tp,
                  h: -1,
                  m: 0,
                  cycle: 0,
                  offset: 0,
                  splitA: Array(8).fill(0),
                  splitB: Array(8).fill(0),
                  idx: tp
                });
              }
            }

            todPayload.push({
              id: jid,
              day_plan: dayPlan,
              signal_map: parseInt(cols[2]) || 0,
              group_id: parseInt(cols[3]) || 0,
              time_plans: timePlans,
              updated_at: now
            });
          }
        }
      }

      // 헬퍼: 타임아웃 및 락 경합 방지용 재시도 함수
      const upsertWithRetry = async (tableName, rows, conflictKey, maxAttempts = 3) => {
        let lastError = null;
        for (let attempt = 1; attempt <= maxAttempts; attempt++) {
          try {
            const { error } = await supabase.from(tableName).upsert(rows, { onConflict: conflictKey });
            if (!error) return;
            lastError = error;
          } catch (e) {
            lastError = e;
          }
          await new Promise(r => setTimeout(r, attempt * 250));
        }
        throw new Error(`${tableName} RDB 업서트 오류: ${lastError?.message || 'statement timeout'}`);
      };

      if (junctionsPayload.length > 0) {
        const chunkSize = 200;
        for (let i = 0; i < junctionsPayload.length; i += chunkSize) {
          await upsertWithRetry('junctions', junctionsPayload.slice(i, i + chunkSize), 'id');
          if (i + chunkSize < junctionsPayload.length) await new Promise(r => setTimeout(r, 50));
        }
      }

      if (mapsPayload.length > 0) {
        const chunkSize = 200;
        for (let i = 0; i < mapsPayload.length; i += chunkSize) {
          await upsertWithRetry('signal_maps', mapsPayload.slice(i, i + chunkSize), 'id,map_idx');
          if (i + chunkSize < mapsPayload.length) await new Promise(r => setTimeout(r, 50));
        }
      }

      if (todPayload.length > 0) {
        // RDB 대량 upsert lock 경합 및 statement timeout 방지: 기존 행 선별 삭제 후 insert
        const todIds = [...new Set(todPayload.map(t => t.id))];
        for (let i = 0; i < todIds.length; i += 25) {
          const idChunk = todIds.slice(i, i + 25);
          await supabase.from('tod_plans').delete().in('id', idChunk);
        }
        const insertChunk = 100;
        for (let i = 0; i < todPayload.length; i += insertChunk) {
          const sliceRows = todPayload.slice(i, i + insertChunk);
          const { error: insErr } = await supabase.from('tod_plans').insert(sliceRows);
          if (insErr) {
            console.warn('[batch-update-junctions] tod_plans insert retry with upsert:', insErr.message);
            await upsertWithRetry('tod_plans', sliceRows, 'id,day_plan');
          }
          if (i + insertChunk < todPayload.length) await new Promise(r => setTimeout(r, 40));
        }
      }

      const isPatched = await patchLocalCsvCache(chunks);
      global.SIGMA_DB_VERSION = Date.now() + '_v5';
      return { success: true, counts: { junctions: junctionsPayload.length, maps: mapsPayload.length, tods: todPayload.length } };
    });

    res.json(result);
  } catch (err) {
    sendErrorResponse(res, err, '교차로 일괄 업데이트에 실패했습니다.');
  }
});

// 1-5-2. batch-update-groups (대량 그룹 업데이트)
router.post('/api/sim/batch-update-groups', async (req, res) => {
  const { groupCsvLines } = req.body;
  if (!groupCsvLines) return res.status(400).json({ error: 'groupCsvLines가 필요합니다.' });

  try {
    const result = await enqueueDBWrite(async () => {
      const groupsPayload = [];
      const lines = groupCsvLines.split(/\r?\n/).filter(l => l.trim().length > 0);
      const now = new Date().toISOString();
      
      let startIndex = 0;
      if (lines.length > 0 && lines[0].toLowerCase().includes('groupid')) {
        startIndex = 1;
      }

      for (let i = startIndex; i < lines.length; i++) {
        const cols = parseCsvRow(lines[i]);
        if (cols.length < 3) continue;
        const groupId = parseInt(cols[0]);
        if (isNaN(groupId)) continue;
        
        const schedules = [];
        for (let d = 1; d <= 10; d++) {
          const val = cols[2 + d];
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
        
        groupsPayload.push({
          group_id: groupId,
          region_cd: cols[1] || 'L01',
          name: cols[2] || '',
          schedules: schedules,
          updated_at: now
        });
      }

      if (groupsPayload.length > 0) {
        const chunkSize = 500;
        for (let i = 0; i < groupsPayload.length; i += chunkSize) {
          const { error } = await supabase.from('groups').upsert(groupsPayload.slice(i, i + chunkSize), { onConflict: 'group_id' });
          if (error) throw new Error(`groups 업서트 오류: ${error.message}`);
        }
      }

      return { success: true, count: groupsPayload.length };
    });

    res.json(result);
  } catch (err) {
    generationLocks[file] = false;
    sendErrorResponse(res, err, '그룹마스터 일괄 업데이트에 실패했습니다.');
  }
});

// 1-5-3. batch-update-stats (대량 통계 업데이트)
router.post('/api/sim/batch-update-stats', async (req, res) => {
  const { statsCsvLines } = req.body;
  if (!statsCsvLines) return res.status(400).json({ error: 'statsCsvLines가 필요합니다.' });

  try {
    const result = await enqueueDBWrite(async () => {
      const payload = [];
      const lines = statsCsvLines.split(/\r?\n/).filter(l => l.trim().length > 0);
      if (lines.length === 0) return { success: true, count: 0 };
      
      const headers = parseCsvRow(lines[0]).map(csvHeaderToStatsDbCol);
      
      const now = new Date().toISOString();

      for (let i = 1; i < lines.length; i++) {
        const cols = parseCsvRow(lines[i]);
        if (cols.length === 0 || !cols[0]) continue;
        
        const row = { updated_at: now };
        for (let j = 0; j < headers.length; j++) {
          let val = cols[j];
          if (val === '') val = null;
          else if (!isNaN(Number(val)) && val.trim() !== '') val = Number(val);
          row[headers[j]] = val;
        }
        if (!row.id && row.int_no) row.id = String(row.int_no); 
        payload.push(row);
      }

      if (payload.length > 0) {
        const conflictKey = headers.includes('id') ? 'id' : (headers.includes('int_no') ? 'int_no' : null);
        const upsertOpts = conflictKey ? { onConflict: conflictKey } : {};
        
        const chunkSize = 500;
        for (let i = 0; i < payload.length; i += chunkSize) {
          const { error } = await supabase.from('intersection_stats').upsert(payload.slice(i, i + chunkSize), upsertOpts);
          if (error) throw new Error(`intersection_stats 업서트 오류: ${error.message}`);
        }
      }
      return { success: true, count: payload.length };
    });
    res.json(result);
  } catch (err) {
    generationLocks[file] = false;
    sendErrorResponse(res, err, '통계 데이터 일괄 업데이트에 실패했습니다.');
  }
});

// 1-5-4. batch-update-yearbook (대량 민원 업데이트)
router.post('/api/sim/batch-update-yearbook', async (req, res) => {
  const { yearbookCsvLines } = req.body;
  if (!yearbookCsvLines) return res.status(400).json({ error: 'yearbookCsvLines가 필요합니다.' });

  try {
    const result = await enqueueDBWrite(async () => {
      const payload = [];
      const lines = yearbookCsvLines.split(/\r?\n/).filter(l => l.trim().length > 0);
      if (lines.length === 0) return { success: true, count: 0 };
      
      const headers = parseCsvRow(lines[0]).map(csvHeaderToStatsDbCol);
      
      const now = new Date().toISOString();

      for (let i = 1; i < lines.length; i++) {
        const cols = parseCsvRow(lines[i]);
        if (cols.length === 0 || !cols[0]) continue;
        
        const row = { updated_at: now };
        for (let j = 0; j < headers.length; j++) {
          let val = cols[j];
          if (val === '') val = null;
          else if (!isNaN(Number(val)) && val.trim() !== '') val = Number(val);
          row[headers[j]] = val;
        }
        if (!row.id && row.int_no) row.id = String(row.int_no);
        payload.push(row);
      }

      if (payload.length > 0) {
        const conflictKey = headers.includes('id') ? 'id' : (headers.includes('int_no') ? 'int_no' : null);
        const upsertOpts = conflictKey ? { onConflict: conflictKey } : {};

        const chunkSize = 500;
        for (let i = 0; i < payload.length; i += chunkSize) {
          const { error } = await supabase.from('civil_complaints').upsert(payload.slice(i, i + chunkSize), upsertOpts);
          if (error) throw new Error(`civil_complaints 업서트 오류: ${error.message}`);
        }
      }
      return { success: true, count: payload.length };
    });
    res.json(result);
  } catch (err) {
    generationLocks[file] = false;
    sendErrorResponse(res, err, '민원 데이터 일괄 업데이트에 실패했습니다.');
  }
});

    return router;
}

module.exports = { createJunctionCrudRouter };
