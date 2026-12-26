-- SIGMA 감사 로그 영속화 테이블 (Supabase PostgreSQL)
-- Supabase Dashboard > SQL Editor에서 실행하여 적용하십시오.

CREATE TABLE IF NOT EXISTS public.audit_logs (
    id BIGSERIAL PRIMARY KEY,
    ts TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    action TEXT NOT NULL,
    target TEXT NOT NULL DEFAULT '',
    summary TEXT NOT NULL DEFAULT '',
    ip TEXT NOT NULL DEFAULT '',
    status TEXT NOT NULL DEFAULT 'ok'
);

CREATE INDEX IF NOT EXISTS idx_audit_logs_ts_desc ON public.audit_logs (ts DESC);
CREATE INDEX IF NOT EXISTS idx_audit_logs_action ON public.audit_logs (action);

-- RLS 활성화 (백엔드 service_role 또는 서버 키를 통해 접근)
ALTER TABLE public.audit_logs ENABLE ROW LEVEL SECURITY;

-- 필요 시 서버 키 정책 (anon 키로 백엔드를 운용 중인 경우에만 제한적으로 허용)
DROP POLICY IF EXISTS "allow_backend_insert_audit_logs" ON public.audit_logs;
CREATE POLICY "allow_backend_insert_audit_logs"
    ON public.audit_logs FOR INSERT
    WITH CHECK (true);

DROP POLICY IF EXISTS "allow_backend_select_audit_logs" ON public.audit_logs;
CREATE POLICY "allow_backend_select_audit_logs"
    ON public.audit_logs FOR SELECT
    USING (true);
