/**
 * SIGMA Backend Entrypoint (app.js)
 * - Express 보안/레이트리밋/정적서빙 및 도메인별 라우터 마운트
 */
process.on('uncaughtException', (err) => {
    console.error('[Fatal] Uncaught Exception:', err);
});
process.on('unhandledRejection', (reason) => {
    console.error('[Fatal] Unhandled Rejection:', reason);
});

const express = require('express');
const cors = require('cors');
const path = require('path');
const compression = require('compression');
require('dotenv').config();

const {
    PORT,
    HOST,
    UTIC_API_KEY,
    UTIC_SERVICE_KEY,
    SEOUL_API_KEY,
    isValidProxyUrl,
    fetchUrl,
    sendErrorResponse,
    supabase,
    requireAdminPassword,
    getAuditLogsAsync
} = require('./services/shared');
const { createSafetyzoneRouter } = require('./routes/safetyzone');
const { createIntersectionsRouter } = require('./routes/intersections');
const { createSimDataRouter } = require('./routes/sim_data');
const { createJunctionCrudRouter } = require('./routes/junction_crud');
const { createUticRouter } = require('./routes/utic');
const { createProxyRouter } = require('./routes/proxy');
const { createRealtimeRouter } = require('./routes/realtime');
const { createAiRouter } = require('./routes/ai');

const app = express();
app.use(compression());
app.use(cors());
app.use(express.json({ limit: '50mb' }));

// ── [KISA-06] 행정안전부/KISA 표준 웹 보안 헤더 설정 (Clickjacking, MIME Sniffing 방어) ──
app.use((req, res, next) => {
    res.setHeader('X-Frame-Options', 'SAMEORIGIN');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains; preload');
    res.setHeader('X-XSS-Protection', '1; mode=block');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    next();
});

// ── [RND-03] Render 인프라 보호 및 API Rate Limiting (무차별 대입 및 DoS 차단) ──
const _apiRateLimitMap = new Map();
setInterval(() => {
    const now = Date.now();
    for (const [ip, record] of _apiRateLimitMap.entries()) {
        if (now - record.resetTime > 60000) {
            _apiRateLimitMap.delete(ip);
        }
    }
}, 60000);

app.use('/api', (req, res, next) => {
    if (req.url === '/ping' || req.url === '/health' || req.path.startsWith('/utic/signal-bundle')) return next();

    const clientIp = req.headers['x-forwarded-for']?.split(',')[0].trim() || req.socket.remoteAddress || 'unknown';
    const now = Date.now();
    let record = _apiRateLimitMap.get(clientIp);

    if (!record || (now - record.resetTime > 60000)) {
        record = { count: 1, resetTime: now };
        _apiRateLimitMap.set(clientIp, record);
    } else {
        record.count++;
    }

    // IP당 1분 내 최대 180회 허용 (정상 사용자 무영향, 공격성 대량 요청 차단)
    if (record.count > 180) {
        return res.status(429).json({
            error: '단시간 내 과도한 요청이 발생했습니다. 1분 후 다시 시도해 주세요. (HTTP 429 Rate Limit Exceeded)'
        });
    }

    next();
});


// 캐시 무효화 미들웨어: 데이터 변경(POST/PUT/DELETE) 시 캐시를 날림
app.use('/api', (req, res, next) => {
    // [성능 개선] POST 요청 시 무조건 로컬 캐시 파일을 지우지 않고,
    // update-junction 등 개별 API에서 직접 메모리/디스크 파일을 패치(Patch)하도록 변경합니다.
    // 이는 수천건의 DB를 다시 쿼리하는 오버헤드를 없앱니다.
    if ((req.method === 'POST' || req.method === 'PUT' || req.method === 'DELETE') && !req.url.includes('/ping') && !req.url.includes('/logs')) {
        console.log(`[Cache] Update requested by ${req.method} ${req.url}. Cache will be patched or invalidated by the handler.`);
    }
    next();
});

// 통합 랜딩 페이지 및 서비스 서빙 설정
app.get('/favicon.ico', (req, res) => res.status(204).end());
app.get(['/', '/index.html'], (req, res) => {
  res.sendFile(path.join(__dirname, '../../index.html'));
});
app.use('/landing_assets', express.static(path.join(__dirname, '../../landing_assets'), {
  maxAge: '7d'
}));
app.use('/sim', express.static(path.join(__dirname, '../../SIGMA_SIM'), {
  maxAge: '1h',
  setHeaders: (res, filePath) => {
    if (filePath.endsWith('.html')) {
      // HTML은 즉각 갱신을 위해 no-cache 유지 (ETag 및 BFCache 지원)
      res.setHeader('Cache-Control', 'no-cache, must-revalidate');
      res.setHeader('Pragma', 'no-cache');
      res.setHeader('Expires', '0');
    } else if (/\.(js|css|png|jpg|jpeg|gif|svg|ico|woff2?|mp4)$/i.test(filePath)) {
      // 정적 자원(JS/CSS/이미지/비디오)은 1일 브라우저 캐싱 허용
      res.setHeader('Cache-Control', 'public, max-age=86400');
    }
  }
}));
app.use('/realtime', express.static(path.join(__dirname, '../sigma-frontend/dist'), {
  maxAge: '1h',
  setHeaders: (res, filePath) => {
    if (filePath.endsWith('.html')) {
      res.setHeader('Cache-Control', 'no-cache, must-revalidate');
      res.setHeader('Pragma', 'no-cache');
      res.setHeader('Expires', '0');
    } else if (/\.(js|css|png|jpg|jpeg|gif|svg|ico|woff2?)$/i.test(filePath)) {
      // Vite 해시 빌드 자원은 불변(immutable) 캐싱
      res.setHeader('Cache-Control', 'public, max-age=604800, immutable');
    }
  }
}));
const sendIndexHtml = (req, res) => {
  res.setHeader('Cache-Control', 'no-cache, must-revalidate');
  res.setHeader('Pragma', 'no-cache');
  res.setHeader('Expires', '0');
  res.sendFile(path.join(__dirname, '../sigma-frontend/dist/index.html'));
};
app.get('/realtime', sendIndexHtml);
app.get(/^\/realtime\/.*/, sendIndexHtml);


// 헬스 체크 엔드포인트 (Render 절전 방지용)
app.get('/health', (req, res) => {
    res.status(200).json({ status: 'ok', message: 'Sigma Backend is running' });
});

// 도메인별 라우터 마운트
app.use(createSafetyzoneRouter());
app.use(createIntersectionsRouter());
app.use(createSimDataRouter());
app.use(createJunctionCrudRouter());
app.use(createUticRouter());
app.use(createProxyRouter({ UTIC_API_KEY, UTIC_SERVICE_KEY, SEOUL_API_KEY, isValidProxyUrl, fetchUrl, sendErrorResponse }));
app.use(createRealtimeRouter({ startWorker: true }));
app.use(createAiRouter());

app.get('/api/sim/audit-logs', requireAdminPassword, async (req, res) => {
    const result = await getAuditLogsAsync(req.query.limit || 100, supabase);
    res.json(result);
});

app.listen(PORT, '0.0.0.0', () => {
    console.log(`🚀 Sigma Backend Server is running on http://${HOST}:${PORT}`);
});
