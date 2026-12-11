/**
 * Outreach Smart — Reply Checker Edge Function
 *
 * Invoked periodically (every ~30 minutes via Supabase Cron).
 * 1. Checks open threads for active leads.
 * 2. Identifies inbound messages (bounces, auto-replies, and genuine replies).
 * 3. Runs Gemini LLM classification across 5 categories:
 *    ('interested', 'not_interested', 'out_of_office', 'wrong_person', 'undefined').
 * 4. Honors campaign.stop_on_auto_reply (default: true).
 * 5. Dispatches rich Markdown alerts to all active Telegram recipients.
 * 6. Immediately syncs the thread into `thread_messages` (SmartBox unified
 *    inbox) whenever it logs a new non-bounce reply for a lead.
 * 7. [CRM] Auto-creates or updates a crm_pipeline_entries row for real replies
 *    classified as interested / not_interested / undefined and schedules the
 *    appropriate first Telegram reminder via crm_reminders.
 */

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2'
import { classifyReplyWithGemini, type GeminiKeyItem, type ReplyCategory } from '../_shared/gemini.ts'
import { notifyAllRecipients, sendTelegramNotification, escapeMd, type TelegramRecipientItem, type ReplyAlertContext, type ConversationAlertContext } from '../_shared/telegram.ts'
import {
  getGmailAccessToken,
  getHeader,
  extractPlainTextBody,
  fetchGmailThread,
  syncThreadMessages,
  type GmailMessage,
} from '../_shared/gmail.ts'

// ─── CRM Pipeline Auto-Entry ─────────────────────────────────────────────────

type CrmAutoStatus = 'new_interested' | 'not_interested_replied' | 'needs_review'

/**
 * Upserts a crm_pipeline_entries row for the given lead/user, then schedules
 * an auto-reminder if appropriate.
 *
 * Rules:
 *  - If no entry exists → insert with the given status and schedule first reminder.
 *  - If a non-terminal entry already exists → update reply_id/campaign_id only
 *    and fire a "follow-up reply received" Telegram alert (no new pipeline row).
 *  - If a terminal entry (closed_won / closed_lost) exists → insert a NEW entry
 *    so the lead can be re-worked.
 *
 * Returns the pipeline entry id (new or existing).
 */
async function upsertCrmPipelineEntry(
  supabase: ReturnType<typeof createClient>,
  params: {
    userId: string
    leadId: string
    replyId: string | null
    campaignId: string
    crmStatus: CrmAutoStatus
    leadEmail: string
    leadCompany: string | null
    campaignName: string
    noResponseDelayHours: number
    telegramRecipients: TelegramRecipientItem[]
    fallbackBotToken?: string
  }
): Promise<void> {
  const {
    userId, leadId, replyId, campaignId, crmStatus,
    leadEmail, leadCompany, campaignName,
    noResponseDelayHours, telegramRecipients, fallbackBotToken,
  } = params

  const now = new Date()

  // 1. Check for an existing pipeline entry for this (user, lead)
  const { data: existing } = await supabase
    .from('crm_pipeline_entries')
    .select('id, status_id, closed_at')
    .eq('user_id', userId)
    .eq('lead_id', leadId)
    .maybeSingle()

  const TERMINAL_STATUSES = ['closed_won', 'closed_lost']
  const isTerminal = existing?.closed_at != null || TERMINAL_STATUSES.includes(existing?.status_id ?? '')

  if (existing && !isTerminal) {
    // ── Existing open entry — update reply reference only ──
    await supabase
      .from('crm_pipeline_entries')
      .update({ reply_id: replyId, campaign_id: campaignId })
      .eq('id', existing.id)

    // Fire a "follow-up reply received" Telegram alert
    if (telegramRecipients.length > 0) {
      const co = leadCompany ? escapeMd(leadCompany) : null
      const lines = [
        `🔁 *FOLLOW\\-UP REPLY RECEIVED*`,
        ``,
        `👤 *Lead:* \`${escapeMd(leadEmail)}\``,
        co ? `🏢 *Company:* ${co}` : null,
        `📢 *Campaign:* ${escapeMd(campaignName)}`,
        ``,
        `ℹ️ _Already in pipeline — current status: ${escapeMd(existing.status_id)}_`,
      ].filter(Boolean).join('\n')

      for (const r of telegramRecipients) {
        const token = r.bot_token || fallbackBotToken || ''
        if (token) await sendTelegramNotification(token, r.chat_id, lines)
      }
    }
    return
  }

  // 2. No entry (or the existing one is terminal) — insert fresh entry
  const { data: newEntry, error: insertError } = await supabase
    .from('crm_pipeline_entries')
    .insert({
      user_id: userId,
      lead_id: leadId,
      reply_id: replyId,
      campaign_id: campaignId,
      status_id: crmStatus,
      entered_at: now.toISOString(),
      status_changed_at: now.toISOString(),
    })
    .select('id')
    .single()

  if (insertError || !newEntry) {
    console.error(`[crm] Failed to insert pipeline entry for lead ${leadId}:`, insertError?.message)
    return
  }

  const entryId = newEntry.id

  // 3. Log first status history row
  await supabase.from('crm_status_history').insert({
    entry_id: entryId,
    from_status: null,
    to_status: crmStatus,
    changed_by: null, // system-triggered
  })

  // 4. Log auto activity note
  const autoNoteText = crmStatus === 'new_interested'
    ? `Lead entered pipeline — classified as Interested by Gemini (campaign: ${campaignName})`
    : crmStatus === 'not_interested_replied'
    ? `Lead entered pipeline — classified as Not Interested (recoverable) — campaign: ${campaignName}`
    : `Lead entered pipeline — reply classified as Undefined / Needs Review — campaign: ${campaignName}`

  await supabase.from('crm_status_activity_log').insert({
    entry_id: entryId,
    user_id: userId,
    note: autoNoteText,
    source: 'auto',
  })

  // 5. Schedule auto-reminder only for 'new_interested'
  //    (not_interested and needs_review get no auto-reminder — manual review only)
  if (crmStatus === 'new_interested') {
    const fireAt = new Date(now.getTime() + noResponseDelayHours * 60 * 60 * 1000)

    const co = leadCompany ? escapeMd(leadCompany) : null
    const delayLabel = noResponseDelayHours === 24 ? '24 hours' : `${noResponseDelayHours} hours`
    const reminderMsg = [
      `⏰ *NO\\-RESPONSE REMINDER*`,
      ``,
      `👤 *Lead:* \`${escapeMd(leadEmail)}\``,
      co ? `🏢 *Company:* ${co}` : null,
      `📢 *Campaign:* ${escapeMd(campaignName)}`,
      ``,
      `⚠️ _Interested lead has not been followed up in ${delayLabel}\\._`,
      `💡 Reply to them before they go cold\\.`,
    ].filter(Boolean).join('\n')

    await supabase.from('crm_reminders').insert({
      user_id: userId,
      entry_id: entryId,
      reminder_type: 'no_response',
      fire_at: fireAt.toISOString(),
      message: reminderMsg,
      status: 'pending',
    })
  }
}

// (sendTelegramNotification and escapeMd are already imported above from telegram.ts)

const UNSUBSCRIBE_KEYWORDS = [
  'unsubscribe',
  'remove me',
  'opt out',
  'opt-out',
  'stop emailing',
  'take me off',
  'please remove',
  'do not contact',
  'cancel subscription',
]

interface CampaignLeadRow {
  id: string
  campaign_id: string
  lead_id: string
  email_account_id: string | null
  thread_id: string
  status: string
  conversation_monitoring: boolean
  current_step: number
  last_reply_checked_at?: string | null
  campaigns: {
    id: string
    name: string
    user_id: string
    stop_on_auto_reply?: boolean
  }
  leads: {
    id: string
    email: string
    variables: Record<string, unknown>
    status: string
  }
  email_accounts: {
    id: string
    email_address: string
    service_account_client_email: string
    service_account_private_key: string
  }
}

// ─── Queue Batching & Concurrency ────────────────────────────────────────────

const BATCH_SIZE = 150
const CONCURRENCY = 5

// ─── Thread Transcript Helper ────────────────────────────────────────────────

function formatThreadTranscript(
  messages: GmailMessage[],
  currentIdx: number,
  inboxEmail: string,
): string {
  const parts: string[] = []
  for (let idx = 0; idx < currentIdx; idx++) {
    const m = messages[idx]
    const headers = m.payload?.headers || []
    const from = getHeader(headers, 'from') || ''
    const isSentByUs = (m.labelIds && m.labelIds.includes('SENT')) || from.includes(inboxEmail)
    const role = isSentByUs ? 'Outreach Team' : 'Lead'
    const body = extractPlainTextBody(m.payload) || m.snippet || ''
    if (body.trim()) {
      parts.push(`[${role}]:\n${body.trim()}`)
    }
  }
  return parts.join('\n\n')
}

Deno.serve(async (req: Request) => {
  // 1. Shared secret check
  const authHeader = req.headers.get('x-cron-secret')
  const expectedSecret = Deno.env.get('CRON_SECRET')

  if (expectedSecret && authHeader !== expectedSecret) {
    return new Response(JSON.stringify({ error: 'Unauthorized' }), {
      status: 401,
      headers: { 'Content-Type': 'application/json' },
    })
  }

  const supabase = createClient(
    Deno.env.get('SUPABASE_URL')!,
    Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!
  )

  const telegramBotToken = Deno.env.get('TELEGRAM_BOT_TOKEN')

  const results = {
    threadsChecked: 0,
    newRepliesFound: 0,
    bounces: 0,
    autoReplies: 0,
    realReplies: 0,
    telegramNotificationsSent: 0,
    conversationAlertsSent: 0,
    errors: [] as string[],
    timestamp: new Date().toISOString(),
  }

  try {
    // 2. Fetch all active Gemini API keys, Telegram recipients, campaign recipient assignments,
    //    and CRM settings (for no_response_delay_hours per user)
    const [keysRes, tgRes, campaignRecipsRes, crmSettingsRes] = await Promise.all([
      supabase.from('gemini_api_keys').select('id, api_key, label, user_id').eq('is_active', true),
      supabase.from('telegram_notify_recipients').select('id, chat_id, bot_token, label, user_id').eq('is_active', true),
      supabase.from('campaign_telegram_recipients').select('campaign_id, recipient_id'),
      supabase.from('crm_settings').select('user_id, no_response_delay_hours'),
    ])

    // Index CRM settings by user_id — default to 24h if no row exists yet
    const crmSettingsByUser = new Map<string, number>()
    for (const row of (crmSettingsRes.data || []) as { user_id: string; no_response_delay_hours: number }[]) {
      crmSettingsByUser.set(row.user_id, row.no_response_delay_hours)
    }

    const geminiKeysByUser = new Map<string, GeminiKeyItem[]>()
    for (const key of (keysRes.data || []) as unknown as (GeminiKeyItem & { user_id: string })[]) {
      if (!geminiKeysByUser.has(key.user_id)) {
        geminiKeysByUser.set(key.user_id, [])
      }
      geminiKeysByUser.get(key.user_id)!.push(key)
    }

    const telegramRecipientsByUser = new Map<string, TelegramRecipientItem[]>()
    for (const recip of (tgRes.data || []) as unknown as (TelegramRecipientItem & { user_id: string })[]) {
      if (!telegramRecipientsByUser.has(recip.user_id)) {
        telegramRecipientsByUser.set(recip.user_id, [])
      }
      telegramRecipientsByUser.get(recip.user_id)!.push(recip)
    }

    const campaignRecipientsMap = new Map<string, Set<string>>()
    for (const row of (campaignRecipsRes.data || []) as { campaign_id: string; recipient_id: string }[]) {
      if (!campaignRecipientsMap.has(row.campaign_id)) {
        campaignRecipientsMap.set(row.campaign_id, new Set())
      }
      campaignRecipientsMap.get(row.campaign_id)!.add(row.recipient_id)
    }

    // 3. Fetch candidate campaign_leads with an open thread_id, ordered by
    // least-recently-checked (nulls first) to implement round-robin fair queueing.
    const [threadsRes, repliesRes, syncedMsgsRes] = await Promise.all([
      supabase
        .from('campaign_leads')
        .select('*, campaigns!inner(*), leads!inner(*), email_accounts!inner(*)')
        .in('status', ['active', 'completed', 'replied'])
        .not('thread_id', 'is', null)
        .order('last_reply_checked_at', { ascending: true, nullsFirst: true }),
      supabase
        .from('replies')
        .select('campaign_lead_id, gmail_message_id, classification, llm_category'),
      supabase
        .from('thread_messages')
        .select('campaign_lead_id, gmail_message_id, telegram_notified_at'),
    ])

    if (threadsRes.error) throw threadsRes.error
    const candidateThreads = threadsRes.data || []

    const existingReplies = repliesRes.data || []
    const existingMsgIds = new Set(
      (existingReplies as Array<{ gmail_message_id: string | null }>)
        .map((r) => r.gmail_message_id)
        .filter(Boolean),
    )

    // Build Map<campaignLeadId, Set<gmailMessageId>> of already-synced messages in SmartBox
    // and Map<campaignLeadId, Set<gmailMessageId>> of messages already alerted to Telegram
    const syncedMsgsByLead = new Map<string, Set<string>>()
    const notifiedMsgsByLead = new Map<string, Set<string>>()
    for (const row of (syncedMsgsRes.data || []) as Array<{ campaign_lead_id: string; gmail_message_id: string; telegram_notified_at: string | null }>) {
      const set = syncedMsgsByLead.get(row.campaign_lead_id) ?? new Set<string>()
      set.add(row.gmail_message_id)
      syncedMsgsByLead.set(row.campaign_lead_id, set)

      if (row.telegram_notified_at) {
        const nSet = notifiedMsgsByLead.get(row.campaign_lead_id) ?? new Set<string>()
        nSet.add(row.gmail_message_id)
        notifiedMsgsByLead.set(row.campaign_lead_id, nSet)
      }
    }

    // Index replies by campaign_lead_id to evaluate reply/bounce history
    const repliesByLeadId = new Map<string, Array<{ classification: string; llm_category: string | null }>>()
    for (const r of existingReplies as Array<{ campaign_lead_id: string | null; classification: string; llm_category: string | null }>) {
      if (!r.campaign_lead_id) continue
      const list = repliesByLeadId.get(r.campaign_lead_id) || []
      list.push(r)
      repliesByLeadId.set(r.campaign_lead_id, list)
    }

    // Filter threads to check based on criteria:
    // - Check active leads in sequence
    // - Check leads marked completed that have not received any real reply
    // - Check leads marked out of office (auto/out_of_office reply, awaiting potential real reply)
    // - Check leads with a real reply IF conversation_monitoring is enabled (ongoing conversation watch)
    // - Skip any leads that bounced (status/lead status bounced or has bounce reply)
    const eligibleThreads = (candidateThreads as unknown as CampaignLeadRow[]).filter((cl) => {
      if (!cl.email_accounts) return false

      const leadReplies = repliesByLeadId.get(cl.id) || []
      const hasRealReply = leadReplies.some((r) => r.classification === 'real')
      const hasBounce =
        cl.status === 'bounced' ||
        cl.leads?.status === 'bounced' ||
        leadReplies.some((r) => r.classification === 'bounce')

      if (hasBounce) return false

      if (hasRealReply) {
        // Include only if conversation monitoring is enabled (defaults to true)
        return cl.conversation_monitoring !== false
      }

      // 1. Active sequence leads
      if (cl.status === 'active') return true

      // 2. Completed leads that haven't received a real reply
      if (cl.status === 'completed') return true

      // 3. Leads marked out-of-office (auto-reply received, checking if real reply arrives later)
      const isOutOfOffice = leadReplies.some(
        (r) => r.llm_category === 'out_of_office' || r.classification === 'auto',
      )
      if (cl.status === 'replied' && isOutOfOffice) return true

      return false
    })

    const conversationWatchLeadIds = new Set<string>(
      (candidateThreads as unknown as CampaignLeadRow[])
        .filter((cl) => {
          const leadReplies = repliesByLeadId.get(cl.id) || []
          return leadReplies.some((r) => r.classification === 'real') && cl.conversation_monitoring !== false
        })
        .map((cl) => cl.id)
    )

    // Take top BATCH_SIZE (150) from the round-robin queue
    const openThreads = eligibleThreads.slice(0, BATCH_SIZE)

    if (openThreads.length === 0) {
      return jsonResponse({ status: 'ok', message: 'No candidate threads to check', ...results })
    }

    results.threadsChecked = openThreads.length

    // 4. Process threads with micro-concurrency (5 at a time) for speed
    for (let chunkStart = 0; chunkStart < openThreads.length; chunkStart += CONCURRENCY) {
      const chunk = openThreads.slice(chunkStart, chunkStart + CONCURRENCY)
      await Promise.all(
        chunk.map(async (cl) => {
          try {
            const inbox = cl.email_accounts
            const lead = cl.leads
            const campaign = cl.campaigns
            const stopOnAutoReply = campaign.stop_on_auto_reply ?? true // Default to true per requirement

            // Get Gmail access token for this inbox
            const token = await getGmailAccessToken(
              inbox.service_account_client_email,
              inbox.service_account_private_key,
              inbox.email_address
            )

            // Fetch the Gmail thread
            const threadRes = await fetchGmailThread(cl.thread_id, token)
            if (!threadRes.ok) {
              results.errors.push(threadRes.error)
              return
            }

            const messages = threadRes.messages
            if (messages.length <= 1) return // Only our original outbound email exists

            const isConvoWatch = conversationWatchLeadIds.has(cl.id)

            if (isConvoWatch) {
              // ── Conversation-watch path (no Gemini, no replies table insert) ──
              const syncedIds = syncedMsgsByLead.get(cl.id) ?? new Set<string>()
              const notifiedIds = notifiedMsgsByLead.get(cl.id) ?? new Set<string>()
              const newlyNotifiedIds = new Set<string>()

              for (let i = 1; i < messages.length; i++) {
                const msg = messages[i]
                if (existingMsgIds.has(msg.id)) continue // already logged in replies table
                if (notifiedIds.has(msg.id)) continue    // already notified on Telegram

                const headers = msg.payload?.headers || []
                const fromHeader = getHeader(headers, 'from') || ''
                const isSentByUs = (msg.labelIds && msg.labelIds.includes('SENT')) || fromHeader.includes(inbox.email_address)
                if (isSentByUs) continue

                // Check bounce heuristic for follow-ups
                const subjectHeader = getHeader(headers, 'subject') || ''
                const isBounce =
                  fromHeader.toLowerCase().includes('mailer-daemon') ||
                  fromHeader.toLowerCase().includes('postmaster') ||
                  fromHeader.toLowerCase().includes('mail-delivery-system') ||
                  subjectHeader.toLowerCase().includes('delivery status notification') ||
                  subjectHeader.toLowerCase().includes('undelivered mail returned') ||
                  subjectHeader.toLowerCase().includes('delivery failure')
                if (isBounce) continue

                // Atomic claim: if the message is already present in thread_messages (e.g. from thread-sync or UI),
                // atomically claim it by setting telegram_notified_at = now()
                let canNotify = true
                if (syncedIds.has(msg.id)) {
                  const { data: claimed } = await supabase
                    .from('thread_messages')
                    .update({ telegram_notified_at: new Date().toISOString() })
                    .eq('campaign_lead_id', cl.id)
                    .eq('gmail_message_id', msg.id)
                    .is('telegram_notified_at', null)
                    .select('id')

                  if (!claimed || claimed.length === 0) {
                    // Another process concurrently claimed or already notified it
                    canNotify = false
                  }
                }

                if (!canNotify) continue

                const snippet = msg.snippet || ''
                const fullBody = extractPlainTextBody(msg.payload) || snippet
                const company = (lead.variables?.company as string) || null

                const userTelegramRecipients = telegramRecipientsByUser.get(campaign.user_id) ?? []
                const assignedRecipIds = campaignRecipientsMap.get(campaign.id)
                const targetsToNotify = (assignedRecipIds && assignedRecipIds.size > 0)
                  ? userTelegramRecipients.filter((r) => assignedRecipIds.has(r.id))
                  : userTelegramRecipients

                if (targetsToNotify.length > 0) {
                  const alertCtx: ConversationAlertContext = {
                    leadEmail: lead.email,
                    leadCompany: company,
                    campaignName: campaign.name,
                    inboxEmail: inbox.email_address,
                    snippet: snippet || fullBody.slice(0, 300),
                    receivedAt: new Date().toISOString(),
                  }
                  const tgResult = await notifyAllRecipients(targetsToNotify, alertCtx, telegramBotToken, 'conversation')
                  results.telegramNotificationsSent += tgResult.sentCount
                  results.conversationAlertsSent += tgResult.sentCount
                  if (tgResult.errors.length > 0) {
                    results.errors.push(...tgResult.errors)
                  }

                  if (tgResult.sentCount > 0) {
                    notifiedIds.add(msg.id)
                    newlyNotifiedIds.add(msg.id)
                  } else if (syncedIds.has(msg.id)) {
                    // Revert atomic claim if dispatch failed so retry can happen
                    await supabase
                      .from('thread_messages')
                      .update({ telegram_notified_at: null })
                      .eq('campaign_lead_id', cl.id)
                      .eq('gmail_message_id', msg.id)
                  }
                } else {
                  // No recipients configured, mark notified to avoid repeated checks
                  notifiedIds.add(msg.id)
                  newlyNotifiedIds.add(msg.id)
                }
              }

              // Always sync thread_messages with newlyNotifiedIds
              const syncResult = await syncThreadMessages(supabase, cl.id, messages, inbox.email_address, newlyNotifiedIds)
              if (syncResult.error) {
                results.errors.push(`thread_messages sync failed for lead ${cl.lead_id}: ${syncResult.error}`)
              } else {
                await supabase
                  .from('campaign_leads')
                  .update({ last_thread_synced_at: new Date().toISOString() })
                  .eq('id', cl.id)
              }
              return
            }

            let hasNewNonBounceReply = false

        // 6. Inspect messages after the first one for inbound replies
        for (let i = 1; i < messages.length; i++) {
          const msg = messages[i]
          if (existingMsgIds.has(msg.id)) continue // Already processed

          const headers = msg.payload?.headers || []
          const fromHeader = getHeader(headers, 'from') || ''
          const subjectHeader = getHeader(headers, 'subject') || ''
          const isSentByUs = (msg.labelIds && msg.labelIds.includes('SENT')) || fromHeader.includes(inbox.email_address)

          if (isSentByUs) continue // Outbound follow-up sent by us

          results.newRepliesFound++
          const snippet = msg.snippet || ''
          const fullBody = extractPlainTextBody(msg.payload) || snippet

          // --- Step A: Bounce Heuristic ---
          const isBounce =
            fromHeader.toLowerCase().includes('mailer-daemon') ||
            fromHeader.toLowerCase().includes('postmaster') ||
            fromHeader.toLowerCase().includes('mail-delivery-system') ||
            subjectHeader.toLowerCase().includes('delivery status notification') ||
            subjectHeader.toLowerCase().includes('undelivered mail returned') ||
            subjectHeader.toLowerCase().includes('delivery failure')

          if (isBounce) {
            results.bounces++
            await supabase.from('replies').insert({
              campaign_lead_id: cl.id,
              gmail_message_id: msg.id,
              classification: 'bounce',
              snippet: snippet.slice(0, 500),
              received_at: new Date().toISOString(),
            })

            await supabase.from('campaign_leads').update({
              status: 'bounced',
              next_send_at: null,
            }).eq('id', cl.id)

            await supabase.from('leads').update({
              status: 'bounced',
              status_reason: `Bounce: ${snippet.slice(0, 200)}`,
              status_changed_at: new Date().toISOString(),
            }).eq('id', lead.id)

            existingMsgIds.add(msg.id)
            break // Stop thread processing on bounce
          }

          // --- Step B: Auto-Reply Heuristic ---
          const autoSubmitted = getHeader(headers, 'auto-submitted') || ''
          const xAutoreply = getHeader(headers, 'x-autoreply') || ''
          const precedence = getHeader(headers, 'precedence') || ''
          const subjectLower = subjectHeader.toLowerCase()

          const isAutoReply =
            (autoSubmitted && autoSubmitted.toLowerCase() !== 'no') ||
            xAutoreply.toLowerCase() === 'yes' ||
            precedence.toLowerCase() === 'bulk' ||
            subjectLower.startsWith('automatic reply:') ||
            subjectLower.startsWith('out of office:') ||
            subjectLower.startsWith('auto:')

          if (isAutoReply) {
            results.autoReplies++
            await supabase.from('replies').insert({
              campaign_lead_id: cl.id,
              gmail_message_id: msg.id,
              classification: 'auto',
              llm_category: 'out_of_office',
              snippet: snippet.slice(0, 500),
              received_at: new Date().toISOString(),
            })

            // Respect campaign.stop_on_auto_reply (default TRUE)
            if (stopOnAutoReply) {
              await supabase.from('campaign_leads').update({
                status: 'replied',
                next_send_at: null,
                replied_at: new Date().toISOString(),
              }).eq('id', cl.id)
            }

            existingMsgIds.add(msg.id)
            hasNewNonBounceReply = true
            continue
          }

          // --- Step C: Real Reply & Gemini LLM Classification ---
          let llmCategory: ReplyCategory | null = null
          const company = (lead.variables?.company as string) || null

          const userGeminiKeys = geminiKeysByUser.get(campaign.user_id) ?? []
          if (userGeminiKeys.length > 0) {
            const llmRes = await classifyReplyWithGemini(fullBody, { leadCompany: company }, userGeminiKeys)
            llmCategory = llmRes.category
            if (llmCategory === null) {
              console.warn(
                `[reply-checker] Gemini classification returned null for lead ${cl.lead_id} (msg ${msg.id}). ` +
                `Reply will be stored with llm_category=null (shows as Undefined in UI). ` +
                `Check Gemini key availability or model quota.`
              )
            }

            // Ambiguity retry: if single reply returns 'undefined' and earlier messages exist in thread
            if (llmCategory === 'undefined' && i > 0) {
              const threadTranscript = formatThreadTranscript(messages, i, inbox.email_address)
              if (threadTranscript.trim()) {
                const retryRes = await classifyReplyWithGemini(
                  fullBody,
                  { leadCompany: company, threadHistory: threadTranscript },
                  userGeminiKeys,
                )
                if (retryRes.category && retryRes.category !== 'undefined') {
                  llmCategory = retryRes.category
                }
              }
            }
          }

          // If Gemini identified it as out_of_office, treat like auto-reply
          if (llmCategory === 'out_of_office') {
            results.autoReplies++
            await supabase.from('replies').insert({
              campaign_lead_id: cl.id,
              gmail_message_id: msg.id,
              classification: 'auto',
              llm_category: 'out_of_office',
              snippet: snippet.slice(0, 500),
              received_at: new Date().toISOString(),
            })

            if (stopOnAutoReply) {
              await supabase.from('campaign_leads').update({
                status: 'replied',
                next_send_at: null,
                replied_at: new Date().toISOString(),
              }).eq('id', cl.id)
            }

            existingMsgIds.add(msg.id)
            hasNewNonBounceReply = true
            continue
          }

          // Genuine real reply ('interested', 'not_interested', 'wrong_person', 'undefined', or fallback real)
          results.realReplies++

          // 1. Insert reply record
          const { data: insertedReply } = await supabase.from('replies').insert({
            campaign_lead_id: cl.id,
            gmail_message_id: msg.id,
            classification: 'real',
            llm_category: llmCategory,
            snippet: snippet.slice(0, 500),
            received_at: new Date().toISOString(),
          }).select('id').single()

          // 2. Mark campaign lead as replied (clearing next_send_at to halt sequence)
          await supabase.from('campaign_leads').update({
            status: 'replied',
            next_send_at: null,
            replied_at: new Date().toISOString(),
          }).eq('id', cl.id)

          // 3. Unsubscribe keyword check
          const contentLower = `${subjectHeader} ${fullBody}`.toLowerCase()
          const matchedUnsub = UNSUBSCRIBE_KEYWORDS.find((k) => contentLower.includes(k))
          if (matchedUnsub) {
            await supabase.from('leads').update({
              status: 'do_not_contact',
              status_reason: `Unsubscribe keyword matched: "${matchedUnsub}"`,
              status_changed_at: new Date().toISOString(),
            }).eq('id', lead.id)
          }

          // 4. Dispatch Telegram notifications to campaign-assigned recipients (or all active if none specified)
          const userTelegramRecipients = telegramRecipientsByUser.get(campaign.user_id) ?? []
          const assignedRecipIds = campaignRecipientsMap.get(campaign.id)
          const targetsToNotify = (assignedRecipIds && assignedRecipIds.size > 0)
            ? userTelegramRecipients.filter((r) => assignedRecipIds.has(r.id))
            : userTelegramRecipients

          if (targetsToNotify.length > 0) {
            const alertCtx: ReplyAlertContext = {
              leadEmail: lead.email,
              leadCompany: company,
              campaignName: campaign.name,
              inboxEmail: inbox.email_address,
              classification: 'real',
              llmCategory,
              snippet: snippet || fullBody.slice(0, 300),
              receivedAt: new Date().toISOString(),
            }

            const tgResult = await notifyAllRecipients(targetsToNotify, alertCtx, telegramBotToken)
            results.telegramNotificationsSent += tgResult.sentCount
            if (tgResult.errors.length > 0) {
              results.errors.push(...tgResult.errors)
            }

            if (insertedReply?.id && tgResult.sentCount > 0) {
              await supabase.from('replies').update({ notified_at: new Date().toISOString() }).eq('id', insertedReply.id)
            }
          }

          // ── [CRM] Auto-create / update pipeline entry ──────────────────────
          // 'interested'      → new_interested  (auto-reminder after delay)
          // 'not_interested'  → not_interested_replied (no auto-reminder)
          // 'undefined' / null→ needs_review    (no auto-reminder)
          // 'wrong_person' and out_of_office do NOT enter the pipeline.
          if (llmCategory === 'interested' || llmCategory === 'not_interested' || llmCategory === 'undefined' || llmCategory === null) {
            const crmStatus =
              llmCategory === 'interested'     ? 'new_interested'         :
              llmCategory === 'not_interested' ? 'not_interested_replied' :
              /* undefined / null */             'needs_review'

            const noResponseDelayHours = crmSettingsByUser.get(campaign.user_id) ?? 24
            const userTgRecipients = telegramRecipientsByUser.get(campaign.user_id) ?? []

            await upsertCrmPipelineEntry(supabase, {
              userId: campaign.user_id,
              leadId: lead.id,
              replyId: insertedReply?.id ?? null,
              campaignId: campaign.id,
              crmStatus: crmStatus as 'new_interested' | 'not_interested_replied' | 'needs_review',
              leadEmail: lead.email,
              leadCompany: company,
              campaignName: campaign.name,
              noResponseDelayHours,
              telegramRecipients: userTgRecipients,
              fallbackBotToken: telegramBotToken,
            })
          }

          existingMsgIds.add(msg.id)
          hasNewNonBounceReply = true
        }

            // 7. Immediate SmartBox thread sync
            if (hasNewNonBounceReply) {
              const notifiedSet = new Set<string>()
              for (const r of messages) {
                if (existingMsgIds.has(r.id)) notifiedSet.add(r.id)
              }
              const syncResult = await syncThreadMessages(supabase, cl.id, messages, inbox.email_address, notifiedSet)
              if (syncResult.error) {
                results.errors.push(`thread_messages sync failed for lead ${cl.lead_id}: ${syncResult.error}`)
              } else {
                await supabase
                  .from('campaign_leads')
                  .update({ last_thread_synced_at: new Date().toISOString() })
                  .eq('id', cl.id)
              }

              // Also ensure any existing row for this message in thread_messages is marked notified
              if (notifiedSet.size > 0) {
                await supabase
                  .from('thread_messages')
                  .update({ telegram_notified_at: new Date().toISOString() })
                  .eq('campaign_lead_id', cl.id)
                  .in('gmail_message_id', Array.from(notifiedSet))
                  .is('telegram_notified_at', null)
              }
            }
          } catch (err: unknown) {
            const message = err instanceof Error ? err.message : String(err)
            results.errors.push(`Error processing lead ${cl.lead_id} thread ${cl.thread_id}: ${message}`)
          }
        })
      )
    }

    // 8. Update last_reply_checked_at for all polled leads so the next tick rotates to the next batch
    const checkedLeadIds = openThreads.map((cl) => cl.id)
    if (checkedLeadIds.length > 0) {
      await supabase
        .from('campaign_leads')
        .update({ last_reply_checked_at: new Date().toISOString() })
        .in('id', checkedLeadIds)
    }
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : String(err)
    return jsonResponse({ error: message, ...results }, 500)
  }

  return jsonResponse({ status: 'ok', ...results })
})

// ─── Helpers ─────────────────────────────────────────────────────────────────

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  })
}
