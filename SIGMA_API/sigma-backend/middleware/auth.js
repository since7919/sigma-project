/**
 * SIGMA Backend - 관리자 인증 미들웨어 (middleware/auth.js)
 * - 레거시 암호('1234') 우회 완전 제거
 * - timingSafeEqual 기반 상수시간 비교
 */
const crypto = require('crypto');

const _envPassword = process.env.ADMIN_WRITE_PASSWORD || process.env.ADMIN_PASSWORD || '';
if (!_envPassword) {
    console.warn('[SECURITY WARN] ADMIN_WRITE_PASSWORD 환경변수가 설정되지 않았습니다. 관리자 쓰기 API가 차단됩니다(fail-closed).');
}
const ADMIN_WRITE_PASSWORD = _envPassword;

function safeEquals(a, b) {
    const ba = Buffer.from(String(a), 'utf8');
    const bb = Buffer.from(String(b), 'utf8');
    if (ba.length !== bb.length) return false;
    return crypto.timingSafeEqual(ba, bb);
}

function isValidAdminPassword(password) {
    if (!ADMIN_WRITE_PASSWORD || !password || typeof password !== 'string') return false;
    return safeEquals(password, ADMIN_WRITE_PASSWORD);
}

function requireAdminPassword(req, res, next) {
    const password = (req.body && req.body.password) || req.headers['x-admin-password'] || (req.query && req.query.password);
    if (!isValidAdminPassword(password)) {
        return res.status(401).json({ error: '관리자 비밀번호가 일치하지 않습니다.' });
    }
    return next();
}

module.exports = {
    ADMIN_WRITE_PASSWORD,
    isValidAdminPassword,
    requireAdminPassword
};
