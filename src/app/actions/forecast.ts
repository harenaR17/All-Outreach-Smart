'use server'

import { revalidatePath } from 'next/cache'
import { getAuthenticatedUser, supabaseAdmin } from '@/lib/supabase/server'
import {
  calculateAndSaveInboxForecast,
  calculateInboxUsageForecast,
  getUtcDateString,
} from '@/lib/forecast/inbox-usage'
import type {
  InboxForecastDetailsJson,
  InboxUsageForecastData,
} from '@/lib/types/database'

/**
 * Loads today's (UTC) inbox usage forecast snapshot for the authenticated user.
 * If no snapshot exists yet for today (e.g., before the 00:01 UTC cron has run),
 * calculates and stores one automatically on first read.
 * Falls back to live in-memory calculation if migration 00023 has not been applied yet.
 */
export async function getInboxUsageForecast(): Promise<{
  success: boolean
  data?: InboxUsageForecastData
  error?: string
}> {
  try {
    const user = await getAuthenticatedUser()
    const supabase = supabaseAdmin()
    const todayUtc = getUtcDateString()

    const { data, error } = await supabase
      .from('inbox_usage_forecasts')
      .select('*')
      .eq('user_id', user.id)
      .eq('forecast_date', todayUtc)
      .maybeSingle()

    if (error) {
      // If table isn't migrated yet, compute live in-memory so Dashboard never breaks
      const live = await calculateInboxUsageForecast(user.id, 'auto')
      return { success: true, data: live }
    }

    if (data) {
      const normalized: InboxUsageForecastData = {
        id: data.id,
        user_id: data.user_id,
        forecast_date: data.forecast_date,
        calculated_at: data.calculated_at,
        trigger_source: data.trigger_source,
        total_daily_capacity: data.total_daily_capacity,
        sent_today: data.sent_today,
        due_follow_ups_today: data.due_follow_ups_today,
        follow_ups_overflow: data.follow_ups_overflow,
        queued_pending_today: data.queued_pending_today,
        queued_pending_overflow: data.queued_pending_overflow,
        remaining_new_lead_capacity: data.remaining_new_lead_capacity,
        pacing_capped_capacity: data.pacing_capped_capacity,
        verdict: data.verdict,
        details: data.details as unknown as InboxForecastDetailsJson,
      }
      return { success: true, data: normalized }
    }

    // No snapshot yet for today — compute and persist an initial auto snapshot
    try {
      const fresh = await calculateAndSaveInboxForecast(user.id, 'auto')
      return { success: true, data: fresh }
    } catch {
      const live = await calculateInboxUsageForecast(user.id, 'auto')
      return { success: true, data: live }
    }
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : 'Failed to load inbox usage forecast'
    return { success: false, error: msg }
  }
}

/**
 * Recomputes the live schedule-aware forecast for today (UTC) and updates the
 * persisted snapshot so the user immediately sees remaining capacity after
 * importing leads or changing campaign/inbox settings.
 */
export async function refreshInboxUsageForecast(): Promise<{
  success: boolean
  data?: InboxUsageForecastData
  error?: string
}> {
  try {
    const user = await getAuthenticatedUser()
    let fresh: InboxUsageForecastData
    try {
      fresh = await calculateAndSaveInboxForecast(user.id, 'manual')
    } catch {
      // Fallback if snapshot table isn't migrated yet
      fresh = await calculateInboxUsageForecast(user.id, 'manual')
    }
    revalidatePath('/')
    return { success: true, data: fresh }
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : 'Failed to refresh inbox usage forecast'
    return { success: false, error: msg }
  }
}
