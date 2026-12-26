import { useState, useEffect, useMemo } from 'react';
import axios from 'axios';

const API_BASE = (window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1')
  ? 'http://localhost:4000' : 'https://sigma-project-245n.onrender.com';

const requestCache = new Map();
const REQUEST_CACHE_TTL_MS = 30 * 60 * 1000; // 30분 TTL
const REQUEST_CACHE_MAX = 300; // 최대 300개 유지 (메모리 누수 방지)
const MAX_CONCURRENT_REQUESTS = 8;
let activeRequestCount = 0;
const requestQueue = [];

function enqueueClientGet(url) {
  return new Promise((resolve, reject) => {
    const run = async () => {
      activeRequestCount++;
      try {
        let lastErr;
        for (let attempt = 0; attempt < 2; attempt++) {
          try {
            const res = await axios.get(url, { timeout: 25000 });
            resolve(res);
            return;
          } catch (err) {
            lastErr = err;
            if (attempt === 0) {
              await new Promise(r => setTimeout(r, 500));
            }
          }
        }
        reject(lastErr);
      } finally {
        activeRequestCount--;
        if (requestQueue.length > 0) {
          const next = requestQueue.shift();
          next();
        }
      }
    };

    if (activeRequestCount < MAX_CONCURRENT_REQUESTS) {
      run();
    } else {
      requestQueue.push(run);
    }
  });
}

async function cachedGet(url) {
  const now = Date.now();
  const cached = requestCache.get(url);
  if (cached) {
    if (now - cached.timestamp < REQUEST_CACHE_TTL_MS) {
      return cached.promise;
    }
    requestCache.delete(url);
  }

  const promise = enqueueClientGet(url).catch(err => {
    requestCache.delete(url);
    throw err;
  });
  requestCache.set(url, { timestamp: now, promise });

  if (requestCache.size > REQUEST_CACHE_MAX) {
    const oldestKey = requestCache.keys().next().value;
    requestCache.delete(oldestKey);
  }
  return promise;
}

function pickActivePlan(allTodPlans, weeklyPlans, nowDate) {
  if (!allTodPlans || Object.keys(allTodPlans).length === 0) return null;
  const jsDay = nowDate.getDay();
  const todayUticDy = String(jsDay + 1); // 일요일:1, 월요일:2 ... 토요일:7
  const todayPlanNo = weeklyPlans?.[todayUticDy];
  const todaysPlans = todayPlanNo ? allTodPlans[todayPlanNo] : null;
  if (!todaysPlans || todaysPlans.length === 0) return null;

  const currentMins = nowDate.getHours() * 60 + nowDate.getMinutes();
  let activePlan = todaysPlans[0] || null;
  for (let i = 0; i < todaysPlans.length; i++) {
    if (currentMins >= todaysPlans[i].startMins) {
      activePlan = todaysPlans[i];
    } else {
      break;
    }
  }
  return activePlan;
}

export function useRealtimeSignal({ intersection, mainPhases }) {
  const [cropData, setCropData] = useState(null);
  const [phaseA, setPhaseA] = useState(1);
  const [phaseB, setPhaseB] = useState(1);
  const [remainA, setRemainA] = useState(0);
  const [remainB, setRemainB] = useState(0);

  const [sigMapDataList, setSigMapDataList] = useState([]);
  const [weeklyPlans, setWeeklyPlans] = useState({});
  const [allTodPlans, setAllTodPlans] = useState({});
  const [globalPhasePlans, setGlobalPhasePlans] = useState([]);
  const [isSigMapLoading, setIsSigMapLoading] = useState(false);

  const isSeoul = useMemo(() => {
    return intersection?.origin_type?.toLowerCase().includes('tdata') || false;
  }, [intersection]);

  const currentMainPhase = mainPhases?.[intersection?.id] || 1;

  // 1. 통합 신호 번들 1회 조회 (백엔드 24h 캐시 -> Supabase DB 우선 -> 미적재 지역만 UTIC 폴백)
  useEffect(() => {
    if (isSeoul || !intersection) {
      setWeeklyPlans({});
      setAllTodPlans({});
      setGlobalPhasePlans([]);
      setCropData(null);
      setSigMapDataList([]);
      setIsSigMapLoading(false);
      return;
    }

    let cancelled = false;
    const fetchBundle = async () => {
      setIsSigMapLoading(true);
      try {
        const regionCode = intersection.region_cd || 'L02';
        const intNo = intersection.int_no || '';
        const intNm = intersection.int_nm || '';
        const url = `${API_BASE}/api/utic/signal-bundle?regionCode=${encodeURIComponent(regionCode)}&intNo=${encodeURIComponent(intNo)}&intNm=${encodeURIComponent(intNm)}`;
        const res = await cachedGet(url);

        if (cancelled) return;

        if (res.headers && res.headers.date) {
          const serverTime = new Date(res.headers.date).getTime();
          if (!isNaN(serverTime)) {
            window.SIGMA_TIME_OFFSET = serverTime - Date.now();
          }
        }

        const bundle = res.data || {};
        const nextWeekly = bundle.weeklyPlans || {};
        const nextTod = bundle.allTodPlans || {};
        const nextGlobal = Array.isArray(bundle.globalPhasePlans) ? bundle.globalPhasePlans : [];
        const nextSigMaps = Array.isArray(bundle.sigMapDataList) ? bundle.sigMapDataList : [];

        setWeeklyPlans(nextWeekly);
        setAllTodPlans(nextTod);
        setGlobalPhasePlans(nextGlobal);
        setSigMapDataList(nextSigMaps);

        const now = new Date(Date.now() + (window.SIGMA_TIME_OFFSET || 0));
        setCropData(pickActivePlan(nextTod, nextWeekly, now));
      } catch (err) {
        if (!cancelled) {
          console.error('Error fetching UTIC signal bundle (useRealtimeSignal):', err);
          setWeeklyPlans({});
          setAllTodPlans({});
          setGlobalPhasePlans([]);
          setCropData(null);
          setSigMapDataList([]);
        }
      } finally {
        if (!cancelled) setIsSigMapLoading(false);
      }
    };

    fetchBundle();
    return () => {
      cancelled = true;
    };
  }, [intersection, isSeoul]);

  // 2. 실시간 타이머 및 TOD 계획 갱신 (1초마다)
  useEffect(() => {
    const updateRealtime = () => {
      if (isSeoul) return;
      const now = new Date(Date.now() + (window.SIGMA_TIME_OFFSET || 0));

      let activePlan = cropData;
      const currentActive = pickActivePlan(allTodPlans, weeklyPlans, now);
      if (currentActive) {
        if (!cropData || currentActive.planIdxNo !== cropData.planIdxNo || currentActive.planNo !== cropData.planNo) {
          setCropData(currentActive);
          return;
        }
        activePlan = currentActive;
      }

      if (!activePlan || !activePlan.cycle) return;

      const cycle = activePlan.cycle;
      const offset = activePlan.offset || 0;

      let splitSum = 0;
      if (currentMainPhase > 1 && activePlan) {
        for (let i = 1; i < currentMainPhase; i++) {
          splitSum += (activePlan[`A_RING_${i}_PHASE_VAL`] || 0);
        }
      }
      const adjustedOffset = (offset - splitSum + cycle * 10) % cycle;

      const kstTimeStr = now.toLocaleString("en-US", { timeZone: "Asia/Seoul" });
      const kstNow = new Date(kstTimeStr);

      const midnight = new Date(kstNow.getFullYear(), kstNow.getMonth(), kstNow.getDate(), 0, 0, 0, 0);
      const secondsSinceMidnight = Math.floor((kstNow.getTime() - midnight.getTime()) / 1000);

      const timeInCycle = (secondsSinceMidnight - adjustedOffset + cycle * 10) % cycle;

      const calcRingState = (ringPrefix) => {
        let cumulativeTime = 0;
        let currentPhaseIdx = 1;
        let remainingTime = 0;
        for (let i = 1; i <= 8; i++) {
          const split = activePlan[`${ringPrefix}_${i}_PHASE_VAL`] || 0;
          if (split === 0) continue;
          if (timeInCycle < cumulativeTime + split) {
            currentPhaseIdx = i;
            remainingTime = (cumulativeTime + split) - timeInCycle;
            break;
          }
          cumulativeTime += split;
        }
        return { currentPhaseIdx, remainingTime };
      };

      const ringA = calcRingState('A_RING');
      const ringB = calcRingState('B_RING');

      setPhaseA(ringA.currentPhaseIdx);
      setRemainA(ringA.remainingTime);
      setPhaseB(ringB.currentPhaseIdx);
      setRemainB(ringB.remainingTime);
    };

    updateRealtime();
    const interval = setInterval(updateRealtime, 1000);
    return () => clearInterval(interval);
  }, [cropData, isSeoul, allTodPlans, weeklyPlans, currentMainPhase]);

  // 현재 CROP PlanTp에 매칭되는 SigMap 반환
  const sigMapData = useMemo(() => {
    if (!sigMapDataList || sigMapDataList.length === 0) return { ringA: [], ringB: [] };
    if (!cropData || cropData.planTp === undefined) return sigMapDataList[0];
    const planTp = cropData.planTp ?? cropData.plan_tp ?? cropData.PLAN_TP;
    const active = sigMapDataList.find(p => String(p.planTp) === String(planTp));
    return active || sigMapDataList[0];
  }, [sigMapDataList, cropData]);

  return {
    cropData,
    phaseA,
    phaseB,
    remainA,
    remainB,
    sigMapData,
    sigMapDataList,
    weeklyPlans,
    allTodPlans,
    globalPhasePlans,
    isSigMapLoading
  };
}
