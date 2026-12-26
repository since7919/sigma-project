/**
 * SIGMA Backend - 감사 로그 미들웨어 (middleware/audit_log.js)
 * - 인메모리 링 버퍼(최대 500건) + 구조화 콘솔 로그
 * - Supabase `public.audit_logs` 테이블 영속 적재 및 우선 조회 (미생성 시 자동 메모리 폴백)
 */
const MAX_AUDIT_ENTRIES = 500;
const _auditRing = [];
let _tableMissingWarned = false;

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
            .then((res) => {
                if (res && res.error && !_tableMissingWarned) {
                    _tableMissingWarned = true;
                    console.warn('[AUDIT] Supabase audit_logs 적재 대기 중 (DDL 적용 필요):', res.error.message);
                }
            })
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

async function getAuditLogsAsync(limit = 100, supabaseClient = null) {
    const n = Math.max(1, Math.min(MAX_AUDIT_ENTRIES, parseInt(limit, 10) || 100));
    if (supabaseClient && typeof supabaseClient.from === 'function') {
        try {
            const { data, error } = await supabaseClient
                .from('audit_logs')
                .select('ts, action, target, summary, ip, status')
                .order('ts', { ascending: false })
                .limit(n);
            if (!error && Array.isArray(data)) {
                return { logs: data, source: 'supabase' };
            }
        } catch (e) {}
    }
    return { logs: getAuditLogs(n), source: 'memory' };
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
    getAuditLogsAsync,
    extractClientIp
};
