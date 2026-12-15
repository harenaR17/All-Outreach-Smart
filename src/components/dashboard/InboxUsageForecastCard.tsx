'use client'

import { useState, useTransition } from 'react'
import {
  Gauge,
  RefreshCw,
  ChevronDown,
  ChevronUp,
  AlertTriangle,
  Info,
  Clock,
  Send,
  Repeat,
  UserPlus,
  CheckCircle2,
} from 'lucide-react'
import { refreshInboxUsageForecast } from '@/app/actions/forecast'
import type {
  ForecastVerdict,
  InboxForecastDetail,
  InboxUsageForecastData,
} from '@/lib/types/database'

interface Props {
  initialForecast: InboxUsageForecastData | null
  initialError?: string
}

const VERDICT_CONFIG: Record<
  ForecastVerdict,
  { label: string; bg: string; text: string; dot: string }
> = {
  can_import: {
    label: 'Safe to Import',
    bg: 'bg-emerald-500/10',
    text: 'text-emerald-400',
    dot: 'bg-emerald-400',
  },
  tight: {
    label: 'Tight Capacity',
    bg: 'bg-amber-500/10',
    text: 'text-amber-400',
    dot: 'bg-amber-400',
  },
  saturated: {
    label: 'At Capacity',
    bg: 'bg-rose-500/10',
    text: 'text-rose-400',
    dot: 'bg-rose-400',
  },
  no_active_window: {
    label: 'No Active Window Today',
    bg: 'bg-zinc-800',
    text: 'text-zinc-400',
    dot: 'bg-zinc-400',
  },
}

const INBOX_STATUS_BADGE: Record<
  InboxForecastDetail['statusReason'],
  { label: string; classes: string }
> = {
  ready: {
    label: 'Ready',
    classes: 'bg-emerald-500/10 text-emerald-400 border-emerald-500/20',
  },
  tight: {
    label: 'Tight',
    classes: 'bg-amber-500/10 text-amber-400 border-amber-500/20',
  },
  saturated_by_sent: {
    label: 'Daily Limit Hit',
    classes: 'bg-zinc-800 text-zinc-400 border-zinc-700',
  },
  saturated_by_follow_ups: {
    label: 'Full (Follow-ups)',
    classes: 'bg-rose-500/10 text-rose-400 border-rose-500/20',
  },
  saturated_by_queued: {
    label: 'Full (Queued)',
    classes: 'bg-amber-500/10 text-amber-400 border-amber-500/20',
  },
  follow_ups_only: {
    label: 'Follow-ups Only',
    classes: 'bg-indigo-500/10 text-indigo-400 border-indigo-500/20',
  },
  unassigned_to_runnable_campaign: {
    label: 'Not in Active Window',
    classes: 'bg-zinc-800 text-zinc-400 border-zinc-700',
  },
  window_closed: {
    label: 'Window Closed',
    classes: 'bg-zinc-800 text-zinc-400 border-zinc-700',
  },
}

function formatUtcTime(iso: string): string {
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return '—'
  const hh = String(d.getUTCHours()).padStart(2, '0')
  const mm = String(d.getUTCMinutes()).padStart(2, '0')
  return `${hh}:${mm} UTC`
}

export function InboxUsageForecastCard({ initialForecast, initialError }: Props) {
  const [forecast, setForecast] = useState<InboxUsageForecastData | null>(initialForecast)
  const [error, setError] = useState<string | undefined>(initialError)
  const [showBreakdown, setShowBreakdown] = useState(false)
  const [isPending, startTransition] = useTransition()

  const handleRefresh = () => {
    setError(undefined)
    startTransition(async () => {
      const res = await refreshInboxUsageForecast()
      if (res.success && res.data) {
        setForecast(res.data)
      } else {
        setError(res.error || 'Failed to refresh forecast')
      }
    })
  }

  if (!forecast) {
    return (
      <div className="rounded-2xl bg-zinc-900/40 border border-zinc-800/80 p-6 flex items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <div className="w-8 h-8 rounded-lg bg-rose-500/10 border border-rose-500/20 text-rose-400 flex items-center justify-center">
            <AlertTriangle className="w-4 h-4" />
          </div>
          <div>
            <h2 className="text-sm font-semibold text-zinc-100">Daily Inbox Usage Prediction</h2>
            <p className="text-xs text-rose-400 mt-0.5">
              {error || 'Unable to compute today’s forecast.'}
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={handleRefresh}
          disabled={isPending}
          className="px-3 py-1.5 rounded-xl bg-zinc-900 border border-zinc-800 hover:border-zinc-700 text-xs text-zinc-200 flex items-center gap-1.5 transition-colors cursor-pointer disabled:opacity-50"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${isPending ? 'animate-spin' : ''}`} />
          <span>Retry</span>
        </button>
      </div>
    )
  }

  const verdictStyle = VERDICT_CONFIG[forecast.verdict]
  const details = forecast.details
  const cap = Math.max(0, forecast.total_daily_capacity)
  const effectiveImportSlots =
    forecast.verdict === 'no_active_window' ? 0 : forecast.pacing_capped_capacity

  const sentPct = cap > 0 ? Math.min(100, (forecast.sent_today / cap) * 100) : 0
  const followUpPct =
    cap > 0 ? Math.min(100 - sentPct, (forecast.due_follow_ups_today / cap) * 100) : 0
  const queuedPct =
    cap > 0
      ? Math.min(100 - sentPct - followUpPct, (forecast.queued_pending_today / cap) * 100)
      : 0
  const freePct =
    cap > 0
      ? Math.min(
          100 - sentPct - followUpPct - queuedPct,
          (forecast.remaining_new_lead_capacity / cap) * 100,
        )
      : 0

  const sourceLabel =
    forecast.trigger_source === 'cron'
      ? 'Auto'
      : forecast.trigger_source === 'manual'
        ? 'Refreshed'
        : 'Live'

  const headlineText = (() => {
    if (details.activeInboxCount === 0) {
      return 'No active sending inboxes configured.'
    }
    if (forecast.verdict === 'no_active_window') {
      return 'No active campaign windows left before the 00:00 UTC reset.'
    }
    if (effectiveImportSlots > 0) {
      return `Safe to import up to ${effectiveImportSlots} new ${effectiveImportSlots === 1 ? 'lead' : 'leads'} today`
    }
    return 'Inboxes are at capacity today — follow-ups and queued leads fill remaining slots.'
  })()

  return (
    <div className="rounded-2xl bg-zinc-900/40 border border-zinc-800/80 p-6 space-y-5">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-zinc-800/80 pb-4">
        <div className="flex items-start gap-3">
          <div className="w-8 h-8 rounded-lg bg-indigo-500/10 border border-indigo-500/20 text-indigo-400 flex items-center justify-center shrink-0 mt-0.5">
            <Gauge className="w-4 h-4" />
          </div>
          <div>
            <div className="flex flex-wrap items-center gap-2.5">
              <h2 className="text-sm font-semibold text-zinc-100">
                Daily Inbox Usage Prediction
              </h2>
              <span
                className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-medium ${verdictStyle.bg} ${verdictStyle.text}`}
              >
                <span className={`w-1.5 h-1.5 rounded-full ${verdictStyle.dot}`} />
                {verdictStyle.label}
              </span>
            </div>
            <p className="text-xs text-zinc-400 mt-0.5">
              Schedule-aware forecast until <span className="font-mono text-zinc-300">00:00 UTC</span> reset · subtracts due follow-ups &amp; queued pending leads
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2.5 shrink-0">
          <span className="text-[11px] font-mono text-zinc-500 flex items-center gap-1">
            <Clock className="w-3 h-3" />
            {sourceLabel} · {formatUtcTime(forecast.calculated_at)}
          </span>
          <button
            type="button"
            onClick={handleRefresh}
            disabled={isPending}
            title="Recalculate live inbox capacity"
            className="px-3 py-1.5 rounded-xl bg-zinc-900 border border-zinc-800 hover:bg-zinc-800/80 hover:border-zinc-700 text-xs font-medium text-zinc-200 flex items-center gap-1.5 transition-colors cursor-pointer disabled:opacity-50"
          >
            <RefreshCw className={`w-3.5 h-3.5 text-indigo-400 ${isPending ? 'animate-spin' : ''}`} />
            <span>{isPending ? 'Refreshing...' : 'Refresh'}</span>
          </button>
        </div>
      </div>

      {error && (
        <div className="px-3.5 py-2.5 rounded-xl bg-rose-500/10 border border-rose-500/20 text-xs text-rose-400">
          {error}
        </div>
      )}

      {/* Headline Callout + Stacked Capacity Bar */}
      <div className="space-y-3">
        <div className="flex flex-col sm:flex-row sm:items-baseline justify-between gap-1">
          <p className="text-sm font-semibold text-zinc-100 flex items-center gap-2">
            {effectiveImportSlots > 0 ? (
              <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
            ) : (
              <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0" />
            )}
            <span>{headlineText}</span>
          </p>
          {forecast.pacing_capped_capacity < forecast.remaining_new_lead_capacity &&
            forecast.verdict !== 'no_active_window' && (
              <span className="text-[11px] text-amber-400 font-mono">
                {forecast.remaining_new_lead_capacity} quota left · capped to{' '}
                {forecast.pacing_capped_capacity} by remaining window hours
              </span>
            )}
        </div>

        {/* Stacked Progress Bar */}
        <div className="space-y-2">
          <div className="h-2.5 w-full rounded-full bg-zinc-950 border border-zinc-800 overflow-hidden flex">
            {sentPct > 0 && (
              <div
                style={{ width: `${sentPct}%` }}
                title={`Sent today: ${forecast.sent_today}`}
                className="bg-zinc-500 transition-all"
              />
            )}
            {followUpPct > 0 && (
              <div
                style={{ width: `${followUpPct}%` }}
                title={`Due follow-ups today: ${forecast.due_follow_ups_today}`}
                className="bg-indigo-500 transition-all"
              />
            )}
            {queuedPct > 0 && (
              <div
                style={{ width: `${queuedPct}%` }}
                title={`Queued pending leads today: ${forecast.queued_pending_today}`}
                className="bg-blue-500 transition-all"
              />
            )}
            {freePct > 0 && (
              <div
                style={{ width: `${freePct}%` }}
                title={`Available for new imports: ${forecast.remaining_new_lead_capacity}`}
                className="bg-emerald-500/75 transition-all"
              />
            )}
          </div>

          <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] text-zinc-400">
            <span className="flex items-center gap-1.5">
              <span className="w-2 h-2 rounded-full bg-zinc-500" />
              Sent today
            </span>
            <span className="flex items-center gap-1.5">
              <span className="w-2 h-2 rounded-full bg-indigo-500" />
              Due follow-ups
            </span>
            <span className="flex items-center gap-1.5">
              <span className="w-2 h-2 rounded-full bg-blue-500" />
              Queued pending
            </span>
            <span className="flex items-center gap-1.5">
              <span className="w-2 h-2 rounded-full bg-emerald-500/75" />
              Free for new imports
            </span>
          </div>
        </div>
      </div>

      {/* 4-Stat Breakdown Grid */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="rounded-xl bg-zinc-950/60 border border-zinc-800/80 p-3.5 space-y-1">
          <span className="flex items-center gap-1.5 text-[11px] text-zinc-400">
            <Send className="w-3 h-3 text-zinc-400" />
            Sent Today
          </span>
          <div className="flex items-baseline gap-1.5">
            <span className="text-lg font-bold font-mono text-zinc-100">
              {forecast.sent_today}
            </span>
            <span className="text-[11px] font-mono text-zinc-500">/ {cap} cap</span>
          </div>
        </div>

        <div className="rounded-xl bg-zinc-950/60 border border-zinc-800/80 p-3.5 space-y-1">
          <span className="flex items-center gap-1.5 text-[11px] text-zinc-400">
            <Repeat className="w-3 h-3 text-indigo-400" />
            Due Follow-ups
          </span>
          <div className="flex items-baseline gap-2">
            <span className="text-lg font-bold font-mono text-zinc-100">
              {forecast.due_follow_ups_today}
            </span>
            {forecast.follow_ups_overflow > 0 && (
              <span className="text-[11px] font-mono text-amber-400">
                +{forecast.follow_ups_overflow} tomorrow
              </span>
            )}
          </div>
        </div>

        <div className="rounded-xl bg-zinc-950/60 border border-zinc-800/80 p-3.5 space-y-1">
          <span className="flex items-center gap-1.5 text-[11px] text-zinc-400">
            <Clock className="w-3 h-3 text-blue-400" />
            Queued Pending
          </span>
          <div className="flex items-baseline gap-2">
            <span className="text-lg font-bold font-mono text-zinc-100">
              {forecast.queued_pending_today}
            </span>
            {forecast.queued_pending_overflow > 0 && (
              <span className="text-[11px] font-mono text-amber-400">
                +{forecast.queued_pending_overflow} backlogged
              </span>
            )}
          </div>
        </div>

        <div className="rounded-xl bg-zinc-950/60 border border-zinc-800/80 p-3.5 space-y-1">
          <span className="flex items-center gap-1.5 text-[11px] text-zinc-400">
            <UserPlus
              className={`w-3 h-3 ${
                effectiveImportSlots > 0 ? 'text-emerald-400' : 'text-rose-400'
              }`}
            />
            Import Headroom
          </span>
          <div className="flex items-baseline gap-1.5">
            <span
              className={`text-lg font-bold font-mono ${
                forecast.verdict === 'can_import'
                  ? 'text-emerald-400'
                  : forecast.verdict === 'tight'
                    ? 'text-amber-400'
                    : forecast.verdict === 'saturated'
                      ? 'text-rose-400'
                      : 'text-zinc-400'
              }`}
            >
              {effectiveImportSlots}
            </span>
            <span className="text-[11px] text-zinc-500">new lead slots</span>
          </div>
        </div>
      </div>

      {/* Contextual Schedule & Policy Advisories */}
      {(details.inactiveWindowCampaignCount > 0 ||
        details.unassignedNewLeadCapacity > 0 ||
        details.deferredByCompanyCap > 0 ||
        details.hasNewLeadPriorityWarning) && (
        <div className="space-y-2">
          {details.inactiveWindowCampaignCount > 0 && (
            <div className="flex items-center gap-2 px-3.5 py-2 rounded-xl bg-zinc-950/60 border border-zinc-800/80 text-[11px] text-zinc-400">
              <Info className="w-3.5 h-3.5 text-blue-400 shrink-0" />
              <span>
                {details.inactiveWindowCampaignCount} active{' '}
                {details.inactiveWindowCampaignCount === 1 ? 'campaign is' : 'campaigns are'}{' '}
                outside working days or past working hours for the rest of today and excluded from today&apos;s load.
              </span>
            </div>
          )}
          {details.unassignedNewLeadCapacity > 0 && (
            <div className="flex items-center gap-2 px-3.5 py-2 rounded-xl bg-blue-500/10 border border-blue-500/20 text-[11px] text-blue-300">
              <Info className="w-3.5 h-3.5 text-blue-400 shrink-0" />
              <span>
                +{details.unassignedNewLeadCapacity} extra quota slots exist on active inboxes not currently enabled for new leads in a runnable campaign today.
              </span>
            </div>
          )}
          {details.deferredByCompanyCap > 0 && (
            <div className="flex items-center gap-2 px-3.5 py-2 rounded-xl bg-zinc-950/60 border border-zinc-800/80 text-[11px] text-zinc-400">
              <Info className="w-3.5 h-3.5 text-zinc-400 shrink-0" />
              <span>
                {details.deferredByCompanyCap} due/pending{' '}
                {details.deferredByCompanyCap === 1 ? 'lead was' : 'leads were'} deferred by per-company daily limits.
              </span>
            </div>
          )}
          {details.hasNewLeadPriorityWarning && (
            <div className="flex items-center gap-2 px-3.5 py-2 rounded-xl bg-amber-500/10 border border-amber-500/20 text-[11px] text-amber-300">
              <AlertTriangle className="w-3.5 h-3.5 text-amber-400 shrink-0" />
              <span>
                At least one saturated campaign prioritizes <span className="font-mono">new_leads</span> over <span className="font-mono">follow_ups</span> — new leads may consume shared inbox slots ahead of follow-ups.
              </span>
            </div>
          )}
        </div>
      )}

      {/* Expandable Per-Inbox Breakdown */}
      {details.inboxes.length > 0 && (
        <div className="pt-1 border-t border-zinc-800/80">
          <button
            type="button"
            onClick={() => setShowBreakdown((v) => !v)}
            className="w-full flex items-center justify-between py-1.5 text-xs font-medium text-zinc-300 hover:text-zinc-100 transition-colors cursor-pointer"
          >
            <span>Per-inbox breakdown ({details.inboxes.length})</span>
            {showBreakdown ? (
              <ChevronUp className="w-4 h-4 text-zinc-400" />
            ) : (
              <ChevronDown className="w-4 h-4 text-zinc-400" />
            )}
          </button>

          {showBreakdown && (
            <div className="mt-3 overflow-x-auto rounded-xl border border-zinc-800/80 bg-zinc-950/50">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-zinc-800/80 text-[11px] font-medium text-zinc-400">
                    <th className="py-2.5 px-3.5">Inbox</th>
                    <th className="py-2.5 px-3 text-right">Sent / Cap</th>
                    <th className="py-2.5 px-3 text-right">Follow-ups</th>
                    <th className="py-2.5 px-3 text-right">Queued New</th>
                    <th className="py-2.5 px-3 text-right">Import Left</th>
                    <th className="py-2.5 px-3.5 text-right">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-zinc-800/60 text-xs">
                  {details.inboxes.map((inbox) => {
                    const badge = INBOX_STATUS_BADGE[inbox.statusReason]
                    const inboxImportLeft = Math.min(
                      inbox.remainingForNewLeads,
                      inbox.pacingCappedNewLeads,
                    )
                    return (
                      <tr key={inbox.inboxId} className="hover:bg-zinc-900/30 transition-colors">
                        <td className="py-2.5 px-3.5 font-mono text-zinc-200 whitespace-nowrap">
                          {inbox.emailAddress}
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono text-zinc-300">
                          {inbox.sentToday} / {inbox.dailyLimit}
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono text-zinc-200">
                          {inbox.followUpsScheduledToday}
                          {inbox.followUpsOverflow > 0 && (
                            <span className="ml-1 text-[11px] text-amber-400">
                              (+{inbox.followUpsOverflow})
                            </span>
                          )}
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono text-zinc-200">
                          {inbox.queuedPendingAllocated}
                        </td>
                        <td
                          className={`py-2.5 px-3 text-right font-mono font-medium ${
                            inboxImportLeft > 0 ? 'text-emerald-400' : 'text-zinc-500'
                          }`}
                        >
                          {inboxImportLeft}
                        </td>
                        <td className="py-2.5 px-3.5 text-right whitespace-nowrap">
                          <span
                            className={`inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-medium border ${badge.classes}`}
                          >
                            {badge.label}
                          </span>
                        </td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}
    </div>
  )
}
