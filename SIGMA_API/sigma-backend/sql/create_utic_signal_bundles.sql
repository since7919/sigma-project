-- ============================================================================
-- SIGMA_API 전용 원천 신호 데이터 테이블 (SIGMA_SIM 테이블과 완전 분리)
-- 목적: 경찰청 UTIC 원천 API(CRWD·CROP·SigMap)를 하루 1회 증분 저장하여
--       SIGMA_API가 안정적으로 읽기 전용 제공하고, SIGMA_SIM은 이를 참조만 함.
--       자동 갱신 배치는 SIGMA_SIM의 junctions / tod_plans / signal_maps를
--       절대 수정하거나 덮어쓰지 않음.
-- ============================================================================

CREATE TABLE IF NOT EXISTS public.utic_signal_bundles (
    region_cd        TEXT        NOT NULL,
    int_no           TEXT        NOT NULL,
    int_nm           TEXT,
    upd_dtime        TEXT,
    source           TEXT        NOT NULL DEFAULT 'utic',
    weekly_plans     JSONB       NOT NULL DEFAULT '{}'::jsonb,
    all_tod_plans    JSONB       NOT NULL DEFAULT '{}'::jsonb,
    global_phase_plans JSONB     NOT NULL DEFAULT '[]'::jsonb,
    sig_map_data_list  JSONB     NOT NULL DEFAULT '[]'::jsonb,
    synced_at        TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at       TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    PRIMARY KEY (region_cd, int_no)
);

CREATE INDEX IF NOT EXISTS idx_utic_signal_bundles_region
    ON public.utic_signal_bundles (region_cd);

CREATE INDEX IF NOT EXISTS idx_utic_signal_bundles_updated
    ON public.utic_signal_bundles (region_cd, updated_at DESC);

-- utic_intersections의 기존 custom_angles 보존 및 upd_dtime 활용 인덱스
CREATE INDEX IF NOT EXISTS idx_utic_intersections_region_int
    ON public.utic_intersections (region_cd, int_no);

-- RLS 설정: 조회는 공개, 쓰기는 service_role 전용 (보안 준수)
ALTER TABLE public.utic_signal_bundles ENABLE ROW LEVEL SECURITY;

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_policies
        WHERE schemaname = 'public'
          AND tablename = 'utic_signal_bundles'
          AND policyname = 'utic_signal_bundles_read_all'
    ) THEN
        CREATE POLICY utic_signal_bundles_read_all
            ON public.utic_signal_bundles
            FOR SELECT
            USING (true);
    END IF;
END $$;
