/**
 * Outreach Smart — Inbox Usage Forecast Edge Function
 *
 * Scheduled via pg_cron at 00:01 UTC ('1 0 * * *'), 1 minute after
 * reset-daily-send-counts resets email_accounts.daily_send_count to 0.
 *
 * Computes each user's schedule-aware daily inbox capacity forecast until
 * the next 00:00 UTC reset, subtracting due follow-ups and queued pending
 * leads, and upserts the snapshot into `public.inbox_usage_forecasts`.
 */

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2'

// ─── Free-mail domain exclusion (mirrors sender/index.ts) ────────────────────

const FREE_MAIL_DOMAINS = new Set<string>([
  'gmail.com', 'googlemail.com',
  'yahoo.com', 'yahoo.co.uk', 'yahoo.fr', 'yahoo.de', 'yahoo.es', 'yahoo.it',
  'yahoo.ca', 'yahoo.com.au', 'yahoo.co.in', 'ymail.com', 'rocketmail.com',
  'outlook.com', 'outlook.fr', 'outlook.de', 'hotmail.com', 'hotmail.fr',
  'hotmail.co.uk', 'hotmail.de', 'hotmail.it', 'hotmail.es', 'live.com',
  'live.fr', 'live.co.uk', 'msn.com',
  'icloud.com', 'me.com', 'mac.com',
  'aol.com', 'aim.com',
  'protonmail.com', 'proton.me', 'pm.me', 'tutanota.com', 'tuta.io',
  'zoho.com', 'fastmail.com', 'hushmail.com', 'mail.com', 'email.com',
  'gmx.com', 'gmx.net', 'gmx.de', 'gmx.fr', 'web.de', 't-online.de',
  'yandex.com', 'yandex.ru', 'mail.ru', 'inbox.ru', 'bk.ru', 'list.ru',
  'qq.com', '163.com', '126.com', 'sina.com', 'naver.com', 'daum.net',
  'free.fr', 'orange.fr', 'wanadoo.fr', 'laposte.net', 'sfr.fr', 'bbox.fr',
  'neuf.fr', 'aliceadsl.fr', 'numericable.fr',
  'comcast.net', 'verizon.net', 'att.net', 'sbcglobal.net', 'bellsouth.net',
  'cox.net', 'charter.net', 'shaw.ca', 'rogers.com', 'sympatico.ca',
  'btinternet.com', 'sky.com', 'virginmedia.com', 'talktalk.net',
  'bigpond.com', 'optusnet.com.au',
])

const AVG_SEND_JITTER_SECONDS = 240

function companyKeyForEmail(email: string | null | undefined): string | null {
  if (!email) return null
  const at = email.lastIndexOf('@')
  if (at < 0) return null
  const domain = email.slice(at + 1).trim().toLowerCase()
  if (!domain || domain.includes('@')) return null
  if (FREE_MAIL_DOMAINS.has(domain)) return null
  return domain
}

// ─── Timezone & UTC Window Helpers ───────────────────────────────────────────

interface UtcInterval {
  startMs: number
  endMs: number
}

interface LocalDateParts {
  year: number
  month: number
  day: number
  hour: number
  minute: number
  second: number
  isoWeekday: number
}

const WEEKDAY_MAP: Record<string, number> = {
  Mon: 1,
  Tue: 2,
  Wed: 3,
  Thu: 4,
  Fri: 5,
  Sat: 6,
  Sun: 7,
}

function getLocalParts(ms: number, timeZone: string): LocalDateParts {
  const formatter = new Intl.DateTimeFormat('en-US', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    weekday: 'short',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23',
  })

  const parts = formatter.formatToParts(new Date(ms))
  const get = (type: string, fallback = '0') =>
    parts.find((p) => p.type === type)?.value ?? fallback

  return {
    year: parseInt(get('year'), 10),
    month: parseInt(get('month'), 10),
    day: parseInt(get('day'), 10),
    hour: parseInt(get('hour'), 10) % 24,
    minute: parseInt(get('minute'), 10),
    second: parseInt(get('second'), 10),
    isoWeekday: WEEKDAY_MAP[get('weekday', 'Mon')] ?? 1,
  }
}

function zonedWallClockToUtcMs(
  year: number,
  month: number,
  day: number,
  hour: number,
  minute: number,
  timeZone: string,
): number {
  const targetAsUtc = Date.UTC(year, month - 1, day, hour, minute, 0, 0)
  let candidate = targetAsUtc

  for (let pass = 0; pass < 2; pass++) {
    const local = getLocalParts(candidate, timeZone)
    const localAsUtc = Date.UTC(
      local.year,
      local.month - 1,
      local.day,
      local.hour,
      local.minute,
      local.second,
      0,
    )
    candidate += targetAsUtc - localAsUtc
  }

  return candidate
}

function parseTimeParts(timeStr: string): { hour: number; minute: number } {
  const [hStr, mStr] = (timeStr || '09:00').split(':')
  const hour = Number.isFinite(Number(hStr)) ? Math.max(0, Math.min(23, Number(hStr))) : 9
  const minute = Number.isFinite(Number(mStr)) ? Math.max(0, Math.min(59, Number(mStr))) : 0
  return { hour, minute }
}

function addCalendarDay(year: number, month: number, day: number): { year: number; month: number; day: number } {
  const next = new Date(Date.UTC(year, month - 1, day + 1, 12, 0, 0))
  return {
    year: next.getUTCFullYear(),
    month: next.getUTCMonth() + 1,
    day: next.getUTCDate(),
  }
}

function mergeIntervals(intervals: UtcInterval[]): UtcInterval[] {
  if (intervals.length <= 1) return intervals
  const sorted = [...intervals].sort((a, b) => a.startMs - b.startMs)
  const merged: UtcInterval[] = [{ ...sorted[0] }]
  for (let i = 1; i < sorted.length; i++) {
    const prev = merged[merged.length - 1]
    const curr = sorted[i]
    if (curr.startMs <= prev.endMs) {
      prev.endMs = Math.max(prev.endMs, curr.endMs)
    } else {
      merged.push({ ...curr })
    }
  }
  return merged
}

function sumIntervalMs(intervals: UtcInterval[]): number {
  return intervals.reduce((acc, iv) => acc + Math.max(0, iv.endMs - iv.startMs), 0)
}

function clampIntervalsFrom(intervals: UtcInterval[], earliestMs: number): UtcInterval[] {
  const out: UtcInterval[] = []
  for (const iv of intervals) {
    const startMs = Math.max(iv.startMs, earliestMs)
    if (iv.endMs > startMs) {
      out.push({ startMs, endMs: iv.endMs })
    }
  }
  return out
}

function getRemainingCampaignIntervals(
  campaign: {
    timezone: string
    working_days: number[]
    working_hours_start: string
    working_hours_end: string
  },
  nowMs: number,
  nextUtcMidnightMs: number,
): { intervals: UtcInterval[]; outsideWorkingDaysOnly: boolean } {
  try {
    const startTime = parseTimeParts(campaign.working_hours_start)
    const endTime = parseTimeParts(campaign.working_hours_end)
    if (endTime.hour * 60 + endTime.minute <= startTime.hour * 60 + startTime.minute) {
      return { intervals: [], outsideWorkingDaysOnly: false }
    }

    const startLocal = getLocalParts(nowMs, campaign.timezone)
    const endLocal = getLocalParts(Math.max(nowMs, nextUtcMidnightMs - 1), campaign.timezone)

    const localDates: Array<{ year: number; month: number; day: number }> = [
      { year: startLocal.year, month: startLocal.month, day: startLocal.day },
    ]
    if (
      endLocal.year !== startLocal.year ||
      endLocal.month !== startLocal.month ||
      endLocal.day !== startLocal.day
    ) {
      localDates.push(addCalendarDay(startLocal.year, startLocal.month, startLocal.day))
    }

    const intervals: UtcInterval[] = []
    let hadWorkingDayOverlap = false

    for (const d of localDates) {
      const middayMs = zonedWallClockToUtcMs(d.year, d.month, d.day, 12, 0, campaign.timezone)
      const middayLocal = getLocalParts(middayMs, campaign.timezone)
      if (!campaign.working_days.includes(middayLocal.isoWeekday)) {
        continue
      }
      hadWorkingDayOverlap = true

      const winStartMs = zonedWallClockToUtcMs(
        d.year,
        d.month,
        d.day,
        startTime.hour,
        startTime.minute,
        campaign.timezone,
      )
      const winEndMs = zonedWallClockToUtcMs(
        d.year,
        d.month,
        d.day,
        endTime.hour,
        endTime.minute,
        campaign.timezone,
      )

      const clampedStart = Math.max(winStartMs, nowMs)
      const clampedEnd = Math.min(winEndMs, nextUtcMidnightMs)
      if (clampedEnd > clampedStart) {
        intervals.push({ startMs: clampedStart, endMs: clampedEnd })
      }
    }

    return {
      intervals: mergeIntervals(intervals),
      outsideWorkingDaysOnly: !hadWorkingDayOverlap,
    }
  } catch {
    return { intervals: [], outsideWorkingDaysOnly: false }
  }
}

// ─── Types ───────────────────────────────────────────────────────────────────

interface InboxRow {
  id: string
  email_address: string
  daily_send_limit: number
  daily_send_count: number
  min_seconds_between_sends: number
  next_available_at: string | null
  last_new_lead_sent_at: string | null
  is_active: boolean
  status: string
  can_send_new_leads: boolean
  can_send_follow_ups: boolean
}

interface CampaignRow {
  id: string
  name: string
  status: string
  timezone: string
  working_days: number[]
  working_hours_start: string
  working_hours_end: string
  send_priority: 'new_leads' | 'follow_ups'
  limit_emails_per_company: number | null
}

interface CampaignInboxLinkRow {
  campaign_id: string
  email_account_id: string
  can_send_new_leads: boolean
  can_send_follow_ups: boolean
}

interface ForecastLeadRow {
  id: string
  campaign_id: string
  email_account_id: string | null
  status: string
  current_step: number
  next_send_at: string | null
  leads: {
    email: string
    status: string
  } | null
}

// ─── Paginated Queries ───────────────────────────────────────────────────────

type AdminClient = ReturnType<typeof createClient>

async function fetchActiveAndPendingLeads(
  supabase: AdminClient,
  campaignIds: string[],
): Promise<ForecastLeadRow[]> {
  if (campaignIds.length === 0) return []
  const pageSize = 1000
  const allRows: ForecastLeadRow[] = []

  for (let offset = 0; ; offset += pageSize) {
    const { data, error } = await supabase
      .from('campaign_leads')
      .select('id, campaign_id, email_account_id, status, current_step, next_send_at, leads!inner(email, status)')
      .in('campaign_id', campaignIds)
      .in('status', ['active', 'pending'])
      .eq('leads.status', 'active')
      .order('next_send_at', { ascending: true, nullsFirst: false })
      .range(offset, offset + pageSize - 1)

    if (error) throw new Error(`Failed to fetch campaign leads: ${error.message}`)

    const batch = (data ?? []) as unknown as ForecastLeadRow[]
    allRows.push(...batch)
    if (batch.length < pageSize) break
  }

  return allRows
}

async function fetchTodaysCompanySends(
  supabase: AdminClient,
  campaignIds: string[],
  todayUtcStartIso: string,
): Promise<Map<string, Map<string, number>>> {
  const result = new Map<string, Map<string, number>>()
  if (campaignIds.length === 0) return result

  const pageSize = 1000
  for (let offset = 0; ; offset += pageSize) {
    const { data, error } = await supabase
      .from('sends')
      .select('campaign_leads!inner(campaign_id, leads!inner(email))')
      .eq('status', 'sent')
      .gte('sent_at', todayUtcStartIso)
      .in('campaign_leads.campaign_id', campaignIds)
      .range(offset, offset + pageSize - 1)

    if (error) throw new Error(`Failed to fetch today's sends: ${error.message}`)

    const batch = (data ?? []) as unknown as Array<{
      campaign_leads?: { campaign_id?: string; leads?: { email?: string } | null } | null
    }>

    for (const row of batch) {
      const cId = row.campaign_leads?.campaign_id
      const email = row.campaign_leads?.leads?.email
      if (!cId) continue
      const key = companyKeyForEmail(email)
      if (!key) continue
      let campMap = result.get(cId)
      if (!campMap) {
        campMap = new Map<string, number>()
        result.set(cId, campMap)
      }
      campMap.set(key, (campMap.get(key) ?? 0) + 1)
    }

    if (batch.length < pageSize) break
  }

  return result
}

// ─── Per-User Forecast Computation & Upsert ──────────────────────────────────

async function calculateAndSaveForUser(
  supabase: AdminClient,
  userId: string,
  now: Date,
): Promise<void> {
  const nowMs = now.getTime()
  const todayUtcStartMs = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate(), 0, 0, 0, 0)
  const nextUtcMidnightMs = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1, 0, 0, 0, 0)
  const forecastDate = now.toISOString().slice(0, 10)

  const [inboxesRes, campaignsRes] = await Promise.all([
    supabase
      .from('email_accounts')
      .select(
        'id, email_address, daily_send_limit, daily_send_count, min_seconds_between_sends, next_available_at, last_new_lead_sent_at, is_active, status, can_send_new_leads, can_send_follow_ups',
      )
      .eq('user_id', userId)
      .order('email_address', { ascending: true }),
    supabase
      .from('campaigns')
      .select(
        'id, name, status, timezone, working_days, working_hours_start, working_hours_end, send_priority, limit_emails_per_company',
      )
      .eq('user_id', userId)
      .eq('status', 'active')
      .order('created_at', { ascending: true }),
  ])

  if (inboxesRes.error) throw new Error(`Failed to fetch inboxes: ${inboxesRes.error.message}`)
  if (campaignsRes.error) throw new Error(`Failed to fetch campaigns: ${campaignsRes.error.message}`)

  const allInboxes = (inboxesRes.data ?? []) as unknown as InboxRow[]
  const activeInboxes = allInboxes.filter((i) => i.is_active && i.status === 'active')
  const activeInboxMap = new Map<string, InboxRow>(activeInboxes.map((i) => [i.id, i]))

  const activeCampaigns = (campaignsRes.data ?? []) as unknown as CampaignRow[]
  const activeCampaignIds = activeCampaigns.map((c) => c.id)

  const stepCountByCampaign = new Map<string, number>()
  const linksByCampaign = new Map<string, CampaignInboxLinkRow[]>()

  if (activeCampaignIds.length > 0) {
    const [stepsRes, linksRes] = await Promise.all([
      supabase.from('campaign_steps').select('campaign_id').in('campaign_id', activeCampaignIds),
      supabase
        .from('campaign_email_accounts')
        .select('campaign_id, email_account_id, can_send_new_leads, can_send_follow_ups')
        .in('campaign_id', activeCampaignIds),
    ])

    if (stepsRes.error) throw new Error(`Failed to fetch steps: ${stepsRes.error.message}`)
    if (linksRes.error) throw new Error(`Failed to fetch campaign inboxes: ${linksRes.error.message}`)

    for (const s of (stepsRes.data ?? []) as Array<{ campaign_id: string }>) {
      stepCountByCampaign.set(s.campaign_id, (stepCountByCampaign.get(s.campaign_id) ?? 0) + 1)
    }
    for (const l of (linksRes.data ?? []) as CampaignInboxLinkRow[]) {
      const arr = linksByCampaign.get(l.campaign_id) ?? []
      arr.push(l)
      linksByCampaign.set(l.campaign_id, arr)
    }
  }

  interface RunnableCampaignInfo {
    campaign: CampaignRow
    stepCount: number
    intervals: UtcInterval[]
    latestWindowEndMs: number
    remainingWindowMinutes: number
    linksByInboxId: Map<string, CampaignInboxLinkRow>
    newLeadInboxIds: string[]
    followUpInboxIds: Set<string>
    companyLimit: number
  }

  interface CampaignSummary {
    campaignId: string
    campaignName: string
    timezone: string
    sendPriority: 'new_leads' | 'follow_ups'
    isRunnableToday: boolean
    reasonIfNotRunnable?: 'no_steps' | 'outside_working_days' | 'window_ended_today'
    remainingWindowMinutes: number
    dueFollowUps: number
    queuedPending: number
    deferredByCompanyCap: number
    queuedPendingOverflow: number
  }

  const runnableCampaigns = new Map<string, RunnableCampaignInfo>()
  const campaignSummaries = new Map<string, CampaignSummary>()

  for (const camp of activeCampaigns) {
    const stepCount = stepCountByCampaign.get(camp.id) ?? 0
    if (stepCount === 0) {
      campaignSummaries.set(camp.id, {
        campaignId: camp.id,
        campaignName: camp.name,
        timezone: camp.timezone,
        sendPriority: camp.send_priority ?? 'new_leads',
        isRunnableToday: false,
        reasonIfNotRunnable: 'no_steps',
        remainingWindowMinutes: 0,
        dueFollowUps: 0,
        queuedPending: 0,
        deferredByCompanyCap: 0,
        queuedPendingOverflow: 0,
      })
      continue
    }

    const { intervals, outsideWorkingDaysOnly } = getRemainingCampaignIntervals(
      camp,
      nowMs,
      nextUtcMidnightMs,
    )

    if (intervals.length === 0) {
      campaignSummaries.set(camp.id, {
        campaignId: camp.id,
        campaignName: camp.name,
        timezone: camp.timezone,
        sendPriority: camp.send_priority ?? 'new_leads',
        isRunnableToday: false,
        reasonIfNotRunnable: outsideWorkingDaysOnly ? 'outside_working_days' : 'window_ended_today',
        remainingWindowMinutes: 0,
        dueFollowUps: 0,
        queuedPending: 0,
        deferredByCompanyCap: 0,
        queuedPendingOverflow: 0,
      })
      continue
    }

    const remainingWindowMinutes = Math.round(sumIntervalMs(intervals) / 60_000)
    const latestWindowEndMs = Math.max(...intervals.map((iv) => iv.endMs))

    const links = linksByCampaign.get(camp.id) ?? []
    const linksByInboxId = new Map<string, CampaignInboxLinkRow>()
    const newLeadInboxIds: string[] = []
    const followUpInboxIds = new Set<string>()

    for (const link of links) {
      const inbox = activeInboxMap.get(link.email_account_id)
      if (!inbox) continue
      linksByInboxId.set(link.email_account_id, link)
      if ((inbox.can_send_new_leads ?? true) && (link.can_send_new_leads ?? true)) {
        newLeadInboxIds.push(link.email_account_id)
      }
      if ((inbox.can_send_follow_ups ?? true) && (link.can_send_follow_ups ?? true)) {
        followUpInboxIds.add(link.email_account_id)
      }
    }

    runnableCampaigns.set(camp.id, {
      campaign: camp,
      stepCount,
      intervals,
      latestWindowEndMs,
      remainingWindowMinutes,
      linksByInboxId,
      newLeadInboxIds,
      followUpInboxIds,
      companyLimit: Math.max(0, Math.floor(camp.limit_emails_per_company ?? 0)),
    })

    campaignSummaries.set(camp.id, {
      campaignId: camp.id,
      campaignName: camp.name,
      timezone: camp.timezone,
      sendPriority: camp.send_priority ?? 'new_leads',
      isRunnableToday: true,
      remainingWindowMinutes,
      dueFollowUps: 0,
      queuedPending: 0,
      deferredByCompanyCap: 0,
      queuedPendingOverflow: 0,
    })
  }

  const runnableCampaignIds = Array.from(runnableCampaigns.keys())
  const companyLimitedIds = runnableCampaignIds.filter(
    (id) => (runnableCampaigns.get(id)?.companyLimit ?? 0) > 0,
  )

  const [leadsRows, companySendsTodayMap] = await Promise.all([
    fetchActiveAndPendingLeads(supabase, runnableCampaignIds),
    fetchTodaysCompanySends(supabase, companyLimitedIds, new Date(todayUtcStartMs).toISOString()),
  ])

  interface InboxAccumulator {
    inbox: InboxRow
    dailyLimit: number
    sentToday: number
    remainingAfterSent: number
    dueFollowUps: number
    followUpsScheduledToday: number
    followUpsOverflow: number
    remainingAfterFollowUps: number
    queuedPendingAllocated: number
    remainingForNewLeads: number
    assignedToRunnableCampaign: boolean
    assignedToNewLeadCampaign: boolean
    windowIntervals: UtcInterval[]
    maxPacedSendsRemaining: number
    pacingCappedNewLeads: number
  }

  const inboxAccMap = new Map<string, InboxAccumulator>()
  for (const inbox of activeInboxes) {
    const dailyLimit = Math.max(0, inbox.daily_send_limit ?? 0)
    const sentToday = Math.max(0, inbox.daily_send_count ?? 0)
    const remainingAfterSent = Math.max(0, dailyLimit - sentToday)
    inboxAccMap.set(inbox.id, {
      inbox,
      dailyLimit,
      sentToday,
      remainingAfterSent,
      dueFollowUps: 0,
      followUpsScheduledToday: 0,
      followUpsOverflow: 0,
      remainingAfterFollowUps: remainingAfterSent,
      queuedPendingAllocated: 0,
      remainingForNewLeads: remainingAfterSent,
      assignedToRunnableCampaign: false,
      assignedToNewLeadCampaign: false,
      windowIntervals: [],
      maxPacedSendsRemaining: 0,
      pacingCappedNewLeads: 0,
    })
  }

  for (const info of runnableCampaigns.values()) {
    for (const [inboxId, link] of info.linksByInboxId.entries()) {
      const acc = inboxAccMap.get(inboxId)
      if (!acc) continue
      const effNew = (acc.inbox.can_send_new_leads ?? true) && (link.can_send_new_leads ?? true)
      const effFollow = (acc.inbox.can_send_follow_ups ?? true) && (link.can_send_follow_ups ?? true)
      if (effNew || effFollow) {
        acc.assignedToRunnableCampaign = true
        acc.windowIntervals.push(...info.intervals)
      }
      if (effNew) {
        acc.assignedToNewLeadCampaign = true
      }
    }
  }

  for (const acc of inboxAccMap.values()) {
    const merged = mergeIntervals(acc.windowIntervals)
    const earliestMs = acc.inbox.next_available_at
      ? Math.max(nowMs, new Date(acc.inbox.next_available_at).getTime())
      : nowMs
    acc.windowIntervals = clampIntervalsFrom(merged, earliestMs)

    const remainingSeconds = Math.floor(sumIntervalMs(acc.windowIntervals) / 1000)
    if (remainingSeconds <= 0 || !acc.assignedToRunnableCampaign) {
      acc.maxPacedSendsRemaining = 0
    } else {
      const stepSeconds = Math.max(60, (acc.inbox.min_seconds_between_sends ?? 180) + AVG_SEND_JITTER_SECONDS)
      acc.maxPacedSendsRemaining = 1 + Math.floor(Math.max(0, remainingSeconds - 60) / stepSeconds)
    }
  }

  const dueFollowUpsByCampaign = new Map<string, ForecastLeadRow[]>()
  const queuedPendingByCampaign = new Map<string, ForecastLeadRow[]>()
  let totalDeferredByCompanyCap = 0

  const activeLeads = leadsRows.filter((r) => r.status === 'active')
  const pendingLeads = leadsRows.filter((r) => r.status === 'pending' && r.current_step === 0 && r.next_send_at === null)

  for (const cl of activeLeads) {
    const info = runnableCampaigns.get(cl.campaign_id)
    if (!info) continue
    if (cl.current_step >= info.stepCount) continue
    if (!cl.email_account_id || !info.followUpInboxIds.has(cl.email_account_id)) continue
    if (cl.next_send_at && new Date(cl.next_send_at).getTime() > info.latestWindowEndMs) continue

    const summary = campaignSummaries.get(cl.campaign_id)!
    if (info.companyLimit > 0) {
      const companyKey = companyKeyForEmail(cl.leads?.email)
      if (companyKey) {
        let campCompanyMap = companySendsTodayMap.get(cl.campaign_id)
        if (!campCompanyMap) {
          campCompanyMap = new Map<string, number>()
          companySendsTodayMap.set(cl.campaign_id, campCompanyMap)
        }
        const count = campCompanyMap.get(companyKey) ?? 0
        if (count >= info.companyLimit) {
          summary.deferredByCompanyCap++
          totalDeferredByCompanyCap++
          continue
        }
        campCompanyMap.set(companyKey, count + 1)
      }
    }

    summary.dueFollowUps++
    const list = dueFollowUpsByCampaign.get(cl.campaign_id) ?? []
    list.push(cl)
    dueFollowUpsByCampaign.set(cl.campaign_id, list)
  }

  for (const cl of pendingLeads) {
    const info = runnableCampaigns.get(cl.campaign_id)
    if (!info) continue
    if (info.stepCount === 0 || info.newLeadInboxIds.length === 0) continue

    const summary = campaignSummaries.get(cl.campaign_id)!
    if (info.companyLimit > 0) {
      const companyKey = companyKeyForEmail(cl.leads?.email)
      if (companyKey) {
        let campCompanyMap = companySendsTodayMap.get(cl.campaign_id)
        if (!campCompanyMap) {
          campCompanyMap = new Map<string, number>()
          companySendsTodayMap.set(cl.campaign_id, campCompanyMap)
        }
        const count = campCompanyMap.get(companyKey) ?? 0
        if (count >= info.companyLimit) {
          summary.deferredByCompanyCap++
          totalDeferredByCompanyCap++
          continue
        }
        campCompanyMap.set(companyKey, count + 1)
      }
    }

    summary.queuedPending++
    const list = queuedPendingByCampaign.get(cl.campaign_id) ?? []
    list.push(cl)
    queuedPendingByCampaign.set(cl.campaign_id, list)
  }

  // Pass 1: Pinned due follow-ups
  for (const rows of dueFollowUpsByCampaign.values()) {
    for (const cl of rows) {
      if (!cl.email_account_id) continue
      const acc = inboxAccMap.get(cl.email_account_id)
      if (acc) acc.dueFollowUps++
    }
  }

  for (const acc of inboxAccMap.values()) {
    acc.followUpsScheduledToday = Math.min(acc.remainingAfterSent, acc.dueFollowUps)
    acc.followUpsOverflow = Math.max(0, acc.dueFollowUps - acc.remainingAfterSent)
    acc.remainingAfterFollowUps = Math.max(0, acc.remainingAfterSent - acc.followUpsScheduledToday)
    acc.remainingForNewLeads = acc.remainingAfterFollowUps
  }

  // Pass 2: Queued pending leads via round-robin
  const orderedCampaignsForPending = Array.from(runnableCampaigns.values()).sort(
    (a, b) => a.newLeadInboxIds.length - b.newLeadInboxIds.length,
  )

  const rrOrderMs = new Map<string, number>()
  for (const acc of inboxAccMap.values()) {
    rrOrderMs.set(
      acc.inbox.id,
      acc.inbox.last_new_lead_sent_at ? new Date(acc.inbox.last_new_lead_sent_at).getTime() : 0,
    )
  }

  let syntheticTick = nowMs
  for (const info of orderedCampaignsForPending) {
    const pendingList = queuedPendingByCampaign.get(info.campaign.id) ?? []
    const summary = campaignSummaries.get(info.campaign.id)!

    for (let i = 0; i < pendingList.length; i++) {
      let chosen: InboxAccumulator | null = null
      let chosenTime = Infinity

      for (const inboxId of info.newLeadInboxIds) {
        const acc = inboxAccMap.get(inboxId)
        if (!acc || acc.remainingForNewLeads <= 0) continue
        const t = rrOrderMs.get(inboxId) ?? 0
        if (t < chosenTime) {
          chosenTime = t
          chosen = acc
        }
      }

      if (!chosen) {
        summary.queuedPendingOverflow += pendingList.length - i
        break
      }

      chosen.queuedPendingAllocated++
      chosen.remainingForNewLeads--
      syntheticTick += 1000
      rrOrderMs.set(chosen.inbox.id, syntheticTick)
    }
  }

  // Pass 3: Aggregate & build details
  let totalDailyCapacity = 0
  let sentTodayTotal = 0
  let dueFollowUpsTodayTotal = 0
  let followUpsOverflowTotal = 0
  let queuedPendingTodayTotal = 0
  let queuedPendingOverflowTotal = 0
  let remainingNewLeadCapacity = 0
  let pacingCappedCapacity = 0
  let unassignedNewLeadCapacity = 0

  const inboxDetails: Array<Record<string, unknown>> = []

  for (const acc of inboxAccMap.values()) {
    totalDailyCapacity += acc.dailyLimit
    sentTodayTotal += acc.sentToday
    dueFollowUpsTodayTotal += acc.followUpsScheduledToday
    followUpsOverflowTotal += acc.followUpsOverflow
    queuedPendingTodayTotal += acc.queuedPendingAllocated

    const windowMinutes = Math.round(sumIntervalMs(acc.windowIntervals) / 60_000)
    const pacingLeft = Math.max(
      0,
      acc.maxPacedSendsRemaining - acc.followUpsScheduledToday - acc.queuedPendingAllocated,
    )
    acc.pacingCappedNewLeads = acc.assignedToNewLeadCampaign
      ? Math.min(acc.remainingForNewLeads, pacingLeft)
      : 0

    if (acc.assignedToNewLeadCampaign) {
      remainingNewLeadCapacity += acc.remainingForNewLeads
      pacingCappedCapacity += acc.pacingCappedNewLeads
    } else if (acc.inbox.can_send_new_leads && acc.remainingForNewLeads > 0) {
      unassignedNewLeadCapacity += acc.remainingForNewLeads
    }

    let statusReason = 'ready'
    if (acc.remainingAfterSent === 0) {
      statusReason = 'saturated_by_sent'
    } else if (acc.remainingAfterFollowUps === 0) {
      statusReason = 'saturated_by_follow_ups'
    } else if (acc.remainingForNewLeads === 0) {
      statusReason = 'saturated_by_queued'
    } else if (!acc.inbox.can_send_new_leads) {
      statusReason = 'follow_ups_only'
    } else if (!acc.assignedToRunnableCampaign) {
      statusReason = 'unassigned_to_runnable_campaign'
    } else if (!acc.assignedToNewLeadCampaign) {
      statusReason = 'follow_ups_only'
    } else if (acc.maxPacedSendsRemaining === 0) {
      statusReason = 'window_closed'
    } else if (acc.remainingForNewLeads <= Math.max(2, Math.floor(acc.dailyLimit * 0.15))) {
      statusReason = 'tight'
    }

    inboxDetails.push({
      inboxId: acc.inbox.id,
      emailAddress: acc.inbox.email_address,
      dailyLimit: acc.dailyLimit,
      sentToday: acc.sentToday,
      dueFollowUps: acc.dueFollowUps,
      followUpsScheduledToday: acc.followUpsScheduledToday,
      followUpsOverflow: acc.followUpsOverflow,
      queuedPendingAllocated: acc.queuedPendingAllocated,
      remainingForNewLeads: acc.assignedToNewLeadCampaign ? acc.remainingForNewLeads : 0,
      pacingCappedNewLeads: acc.pacingCappedNewLeads,
      canSendNewLeads: acc.inbox.can_send_new_leads ?? true,
      canSendFollowUps: acc.inbox.can_send_follow_ups ?? true,
      assignedToRunnableCampaign: acc.assignedToRunnableCampaign,
      assignedToNewLeadCampaign: acc.assignedToNewLeadCampaign,
      remainingWindowMinutes: windowMinutes,
      statusReason,
    })
  }

  for (const s of campaignSummaries.values()) {
    queuedPendingOverflowTotal += s.queuedPendingOverflow
  }

  const hasNewLeadPriorityWarning = Array.from(runnableCampaigns.values()).some(
    (info) =>
      info.campaign.send_priority === 'new_leads' &&
      (campaignSummaries.get(info.campaign.id)?.dueFollowUps ?? 0) > 0 &&
      remainingNewLeadCapacity === 0,
  )

  const runnableCampaignCount = runnableCampaigns.size
  const inactiveWindowCampaignCount = activeCampaigns.length - runnableCampaignCount

  let verdict: 'can_import' | 'tight' | 'saturated' | 'no_active_window' = 'can_import'
  if (activeInboxes.length === 0 || runnableCampaignCount === 0) {
    verdict = 'no_active_window'
  } else if (remainingNewLeadCapacity === 0 || pacingCappedCapacity === 0) {
    verdict = 'saturated'
  } else if (
    followUpsOverflowTotal > 0 ||
    queuedPendingOverflowTotal > 0 ||
    pacingCappedCapacity <= Math.max(5, Math.floor(totalDailyCapacity * 0.15))
  ) {
    verdict = 'tight'
  }

  const details = {
    inboxes: inboxDetails,
    campaigns: Array.from(campaignSummaries.values()),
    activeCampaignCount: activeCampaigns.length,
    runnableCampaignCount,
    inactiveWindowCampaignCount,
    activeInboxCount: activeInboxes.length,
    unassignedNewLeadCapacity,
    deferredByCompanyCap: totalDeferredByCompanyCap,
    hasNewLeadPriorityWarning,
  }

  const { error: upsertErr } = await supabase
    .from('inbox_usage_forecasts')
    .upsert(
      {
        user_id: userId,
        forecast_date: forecastDate,
        calculated_at: now.toISOString(),
        trigger_source: 'cron',
        total_daily_capacity: totalDailyCapacity,
        sent_today: sentTodayTotal,
        due_follow_ups_today: dueFollowUpsTodayTotal,
        follow_ups_overflow: followUpsOverflowTotal,
        queued_pending_today: queuedPendingTodayTotal,
        queued_pending_overflow: queuedPendingOverflowTotal,
        remaining_new_lead_capacity: remainingNewLeadCapacity,
        pacing_capped_capacity: pacingCappedCapacity,
        verdict,
        details,
      },
      { onConflict: 'user_id,forecast_date' },
    )

  if (upsertErr) {
    throw new Error(`Failed to upsert forecast: ${upsertErr.message}`)
  }
}

// ─── Main Handler ────────────────────────────────────────────────────────────

Deno.serve(async (req: Request) => {
  const authHeader = req.headers.get('x-cron-secret')
  const expectedSecret = Deno.env.get('CRON_SECRET')

  if (expectedSecret && authHeader !== expectedSecret) {
    return jsonResponse({ error: 'Unauthorized' }, 401)
  }

  const url = new URL(req.url)
  if (url.searchParams.get('ping') === 'true') {
    return jsonResponse({
      status: 'ok',
      worker: 'inbox-forecast',
      timestamp: new Date().toISOString(),
    })
  }

  const supabase = createClient(
    Deno.env.get('SUPABASE_URL')!,
    Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!,
  )

  const now = new Date()
  const results = {
    usersProcessed: 0,
    errors: [] as string[],
    timestamp: now.toISOString(),
  }

  try {
    const [inboxesUsersRes, campaignsUsersRes] = await Promise.all([
      supabase.from('email_accounts').select('user_id'),
      supabase.from('campaigns').select('user_id'),
    ])

    if (inboxesUsersRes.error) throw inboxesUsersRes.error
    if (campaignsUsersRes.error) throw campaignsUsersRes.error

    const userIds = new Set<string>()
    for (const row of (inboxesUsersRes.data ?? []) as Array<{ user_id: string }>) {
      if (row.user_id) userIds.add(row.user_id)
    }
    for (const row of (campaignsUsersRes.data ?? []) as Array<{ user_id: string }>) {
      if (row.user_id) userIds.add(row.user_id)
    }

    for (const userId of userIds) {
      try {
        await calculateAndSaveForUser(supabase, userId, now)
        results.usersProcessed++
      } catch (err: unknown) {
        const msg = err instanceof Error ? err.message : String(err)
        results.errors.push(`User ${userId}: ${msg}`)
      }
    }

    return jsonResponse({ status: 'ok', ...results })
  } catch (err: unknown) {
    return jsonResponse({ error: String(err), ...results }, 500)
  }
})

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  })
}
