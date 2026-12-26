const path = require('path');
require('dotenv').config({ path: path.join(__dirname, '.env') });
const { createClient } = require('@supabase/supabase-js');

const supabaseUrl = process.env.SUPABASE_URL;
const supabaseKey = process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_KEY;

if (!supabaseUrl || !supabaseKey) {
  console.warn('⚠️ Supabase 설정이 비어있습니다. .env 파일을 확인해주세요.');
}

const dbSecret = process.env.DB_SECRET || '';
if (!dbSecret) {
  console.warn('[SECURITY WARN] DB_SECRET 환경변수가 설정되지 않았습니다. x-db-secret 헤더 없이 연결합니다.');
}
const clientOptions = dbSecret
  ? { global: { headers: { 'x-db-secret': dbSecret } } }
  : {};
const supabase = createClient(supabaseUrl || 'http://dummy.url', supabaseKey || 'dummy_key', clientOptions);

module.exports = supabase;

