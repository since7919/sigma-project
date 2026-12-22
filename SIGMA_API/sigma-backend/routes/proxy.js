/**
 * SIGMA Backend - 외부 API 프록시 & 설정 라우터 (routes/proxy.js)
 */
const express = require('express');
const https = require('https');
const axios = require('axios');

function createProxyRouter({
    UTIC_API_KEY,
    UTIC_SERVICE_KEY,
    SEOUL_API_KEY,
    isValidProxyUrl,
    fetchUrl,
    sendErrorResponse
}) {
    const router = express.Router();
    const uticProxyCache = new Map();
    const UTIC_CACHE_TTL_MS = 5 * 60 * 1000;
    const UTIC_MAX_CONCURRENT = 12;
    let uticActiveCount = 0;
    const uticWaitQueue = [];

    function enqueueUticFetch(url) {
        return new Promise((resolve, reject) => {
            const run = async () => {
                uticActiveCount++;
                try {
                    let lastErr;
                    for (let attempt = 0; attempt < 2; attempt++) {
                        try {
                            const res = await fetchUrl(url, 20000);
                            resolve(res);
                            return;
                        } catch (err) {
                            lastErr = err;
                            if (attempt === 0) await new Promise(r => setTimeout(r, 400));
                        }
                    }
                    reject(lastErr);
                } finally {
                    uticActiveCount--;
                    if (uticWaitQueue.length > 0) uticWaitQueue.shift()();
                }
            };
            if (uticActiveCount < UTIC_MAX_CONCURRENT) run();
            else uticWaitQueue.push(run);
        });
    }

    router.get('/api/proxy/utic', async (req, res) => {
        let { url, regionCode, itstNm } = req.query;
        const targetServiceKey = UTIC_SERVICE_KEY || UTIC_API_KEY;
        const apiRegion = regionCode === 'L01' ? '110' : regionCode;

        if (!url) {
            if (apiRegion && itstNm) {
                url = `http://tsihub.utic.go.kr/tsi/api/PlanCrossRoadInfoService/getPlanCRRSInfo?regionCode=${apiRegion}&itstNm=${encodeURIComponent(itstNm)}&type=json`;
            } else {
                return res.status(400).json({ error: 'url 파라미터 또는 regionCode와 itstNm이 필요합니다.' });
            }
        }
        if (!url.includes('serviceKey=')) {
            const keyToUse = (url.includes('SigMapCrossRoadInfoService') || url.includes('PlanCrossRoadInfoService'))
                ? targetServiceKey
                : UTIC_API_KEY;
            url += (url.includes('?') ? '&' : '?') + 'serviceKey=' + keyToUse;
        }
        if (!isValidProxyUrl(url)) {
            return res.status(400).json({ error: '허용되지 않은 외부 URL 요청입니다.' });
        }

        const now = Date.now();
        if (uticProxyCache.has(url)) {
            const cached = uticProxyCache.get(url);
            if (now - cached.timestamp < UTIC_CACHE_TTL_MS) {
                try {
                    const data = await cached.promise;
                    return res.json(data);
                } catch (err) {
                    uticProxyCache.delete(url);
                }
            } else {
                uticProxyCache.delete(url);
            }
        }

        const fetchPromise = enqueueUticFetch(url).then(r => r.data);
        uticProxyCache.set(url, { timestamp: now, promise: fetchPromise });
        if (uticProxyCache.size > 500) {
            uticProxyCache.delete(uticProxyCache.keys().next().value);
        }

        try {
            const data = await fetchPromise;
            res.json(data);
        } catch (error) {
            uticProxyCache.delete(url);
            sendErrorResponse(res, error, 'UTIC API 통신에 실패했습니다.');
        }
    });

    const seoulHttpsAgent = new https.Agent({ keepAlive: true });
    const seoulCache = new Map();

    router.get('/api/proxy/seoul', async (req, res) => {
        const { intersectionId } = req.query;
        if (!SEOUL_API_KEY) {
            return res.status(500).json({ error: 'SEOUL_API_KEY가 설정되지 않았습니다.' });
        }
        const cacheKey = intersectionId || 'all';
        const now = Date.now();
        if (seoulCache.has(cacheKey)) {
            const cached = seoulCache.get(cacheKey);
            if (now - cached.timestamp < 1000) {
                try {
                    const data = await cached.promise;
                    return res.json(data);
                } catch (err) {}
            }
        }

        const fetchPromise = (async () => {
            const url10339 = intersectionId
                ? `https://t-data.seoul.go.kr/apig/apiman-gateway/tapi/v2xSignalPhaseTimingFusionInformation/1.0?apiKey=${SEOUL_API_KEY}&type=json&itstId=${intersectionId}&numOfRows=1`
                : `https://t-data.seoul.go.kr/apig/apiman-gateway/tapi/v2xSignalPhaseTimingFusionInformation/1.0?apiKey=${SEOUL_API_KEY}&type=json&numOfRows=100`;
            const resFusion = await axios.get(url10339, { httpsAgent: seoulHttpsAgent, timeout: 3000 }).catch(() => ({ data: [] }));
            return { status: resFusion.data, timing: resFusion.data };
        })();

        seoulCache.set(cacheKey, { timestamp: now, promise: fetchPromise });
        try {
            const data = await fetchPromise;
            res.json(data);
        } catch (error) {
            sendErrorResponse(res, error, '서울 T-Data API 통신에 실패했습니다.');
        }
    });

    router.get('/api/config', (req, res) => {
        res.json({
            SUPABASE_URL: process.env.SUPABASE_URL || '',
            SUPABASE_ANON_KEY: process.env.SUPABASE_KEY || ''
        });
    });

    return router;
}

module.exports = { createProxyRouter };
