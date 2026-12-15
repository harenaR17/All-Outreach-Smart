-- ============================================================================
-- Migration 00023: Daily Inbox Usage Prediction & Forecast Snapshots
--
-- 1. Stores per-user daily capacity predictions (one row per user per UTC day).
-- 2. Enables strict multi-user RLS (auth.uid() = user_id).
-- 3. Schedules a nightly pg_cron job at 00:01 UTC (1 minute after
--    reset-daily-send-counts at 00:00 UTC) to compute each user's daily
--    inbox forecast via POST /api/cron/inbox-forecast.
-- ============================================================================

-- 1. Forecast snapshot table
CREATE TABLE IF NOT EXISTS public.inbox_usage_forecasts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  forecast_date date NOT NULL,
  calculated_at timestamptz NOT NULL DEFAULT now(),
  trigger_source text NOT NULL DEFAULT 'cron'
    CHECK (trigger_source IN ('cron', 'manual', 'auto')),

  total_daily_capacity integer NOT NULL DEFAULT 0,
  sent_today integer NOT NULL DEFAULT 0,
  due_follow_ups_today integer NOT NULL DEFAULT 0,
  follow_ups_overflow integer NOT NULL DEFAULT 0,
  queued_pending_today integer NOT NULL DEFAULT 0,
  queued_pending_overflow integer NOT NULL DEFAULT 0,
  remaining_new_lead_capacity integer NOT NULL DEFAULT 0,
  pacing_capped_capacity integer NOT NULL DEFAULT 0,

  verdict text NOT NULL DEFAULT 'can_import'
    CHECK (verdict IN ('can_import', 'tight', 'saturated', 'no_active_window')),
  details jsonb NOT NULL DEFAULT '{}'::jsonb,

  CONSTRAINT inbox_usage_forecasts_user_date_key UNIQUE (user_id, forecast_date)
);

CREATE INDEX IF NOT EXISTS idx_inbox_usage_forecasts_user_date
  ON public.inbox_usage_forecasts (user_id, forecast_date DESC);

COMMENT ON TABLE public.inbox_usage_forecasts IS
  'Daily schedule-aware inbox capacity forecast snapshots per user (UTC date). Populated at 00:01 UTC and updated on manual dashboard refresh.';

-- 2. Row Level Security
ALTER TABLE public.inbox_usage_forecasts ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "inbox_usage_forecasts_user_isolation" ON public.inbox_usage_forecasts;
CREATE POLICY "inbox_usage_forecasts_user_isolation" ON public.inbox_usage_forecasts
  FOR ALL TO authenticated
  USING (auth.uid() = user_id)
  WITH CHECK (auth.uid() = user_id);

-- 3. Nightly pg_cron schedule at 00:01 UTC (right after reset-daily-send-counts at 00:00 UTC)
--    Calls the Supabase Edge Function directly via Kong with anon_key auth + x-cron-secret.
SELECT cron.unschedule('inbox-usage-forecast')
  FROM cron.job
  WHERE jobname = 'inbox-usage-forecast';

SELECT cron.schedule(
  'inbox-usage-forecast',
  '1 0 * * *',
  $$
  SELECT
    net.http_post(
      url     := (SELECT value FROM cron_config.settings WHERE key = 'supabase_url') || '/functions/v1/inbox-forecast',
      headers := jsonb_build_object(
        'Content-Type',  'application/json',
        'Authorization', 'Bearer ' || (SELECT value FROM cron_config.settings WHERE key = 'anon_key'),
        'x-cron-secret', (SELECT value FROM cron_config.settings WHERE key = 'cron_secret')
      ),
      body                 := '{}'::jsonb,
      timeout_milliseconds := 60000
    )
  $$
);
