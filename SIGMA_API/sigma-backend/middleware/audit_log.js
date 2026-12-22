/**
 * SIGMA Backend - 경량 감사 로그 미들웨어 (middleware/audit_log.js)
 * - 인메모리 링 버퍼(최대 500건) + 구조화 콘솔 로그
 * - Supabase audit_logs 테이블 존재 시 비동기 best-effort 적재 (스키마 부재 시 무시)
 */
const MAX_AUDIT_ENTRIES = 500;
const _auditRing = [];

function recordAudit(entry, supabaseClient = null) {
    const safeEntry = {
        ts: new Date().toISOString(),
        action: String(entry.action || 'UNKNOWN').toUpperCase(),
        target: String(entry.target || ''),
        summary: String(entry.summary || ''),
        ip: String(entry.ip || ''),
        status: entry.status || 'ok'
    };

    _auditRing.push(safeEntry);
    if (_auditRing.length > MAX_AUDIT_ENTRIES) {
        _auditRing.shift();
    }

    console.log(`[AUDIT] ${JSON.stringify(safeEntry)}`);

    if (supabaseClient && typeof supabaseClient.from === 'function') {
        Promise.resolve()
            .then(() => supabaseClient.from('audit_logs').insert([safeEntry]))
            .catch(() => {
                // audit_logs 테이블 미생성 환경에서도 본 저장 작업은 절대 중단하지 않음
            });
    }

    return safeEntry;
}

function getAuditLogs(limit = 100) {
    const n = Math.max(1, Math.min(MAX_AUDIT_ENTRIES, parseInt(limit, 10) || 100));
    return _auditRing.slice(-n).reverse();
}

function extractClientIp(req) {
    if (!req) return '';
    return (req.headers && req.headers['x-forwarded-for'] && String(req.headers['x-forwarded-for']).split(',')[0].trim())
        || (req.socket && req.socket.remoteAddress)
        || '';
}

module.exports = {
    recordAudit,
    getAuditLogs,
    extractClientIp
};
