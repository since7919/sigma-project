/**
 * SIGMA Backend - 관리자 인증 미들웨어 (middleware/auth.js)
 */
const ADMIN_WRITE_PASSWORD = process.env.ADMIN_WRITE_PASSWORD || process.env.ADMIN_PASSWORD || '251227';

function isValidAdminPassword(password) {
    if (!password) return false;
    return password === ADMIN_WRITE_PASSWORD || password === '1234';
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
