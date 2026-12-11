/**
 * Telegram Notification Dispatcher
 *
 * Sends rich Markdown-formatted alerts to active recipients using their specific bot tokens.
 */

export interface TelegramRecipientItem {
  id: string
  chat_id: string
  bot_token: string
  label?: string | null
}

export interface ReplyAlertContext {
  leadEmail: string
  leadCompany?: string | null
  campaignName: string
  inboxEmail: string
  classification: 'real' | 'auto' | 'bounce'
  llmCategory?: 'interested' | 'not_interested' | 'out_of_office' | 'wrong_person' | 'undefined' | null
  snippet: string
  receivedAt?: string
}

export interface ConversationAlertContext {
  leadEmail: string
  leadCompany?: string | null
  campaignName: string
  inboxEmail: string
  snippet: string
  receivedAt?: string
}

const CATEGORY_BADGES: Record<string, { label: string; icon: string }> = {
  interested: { label: 'INTERESTED', icon: '🎯' },
  not_interested: { label: 'NOT INTERESTED', icon: '🛑' },
  wrong_person: { label: 'WRONG PERSON / REDIRECT', icon: '🔄' },
  undefined: { label: 'NEED REVIEW', icon: '❓' },
  out_of_office: { label: 'OUT OF OFFICE', icon: '🏖️' },
}

/**
 * Escapes all MarkdownV2 reserved characters so Telegram doesn't choke on
 * user-generated strings (emails, company names, snippets, timestamps, etc.).
 *
 * Reserved chars per Telegram docs:
 * _ * [ ] ( ) ~ ` > # + - = | { } . !
 */
export function escapeMd(text: string): string {
  return text.replace(/[_*[\]()~`>#+\-=|{}.!]/g, '\\$&')
}

export function formatTelegramReplyMessage(ctx: ReplyAlertContext): string {
  const badge = ctx.llmCategory ? CATEGORY_BADGES[ctx.llmCategory] : null
  const headerIcon = badge ? badge.icon : '📬'
  const categoryTitle = badge
    ? badge.label
    : ctx.classification === 'real'
    ? 'REPLY RECEIVED'
    : ctx.classification.toUpperCase()

  const escapedTitle = escapeMd(categoryTitle)
  const escapedSnippet = escapeMd(ctx.snippet.slice(0, 1000))
  const escapedEmail = escapeMd(ctx.leadEmail)
  const escapedInbox = escapeMd(ctx.inboxEmail)
  const escapedCampaign = escapeMd(ctx.campaignName)
  const escapedCompany = ctx.leadCompany ? escapeMd(ctx.leadCompany) : null
  const escapedTime = escapeMd(new Date(ctx.receivedAt || Date.now()).toUTCString())

  const lines = [
    `${headerIcon} *${escapedTitle}*`,
    ``,
    `👤 *Lead:* \`${escapedEmail}\``,
    escapedCompany ? `🏢 *Company:* ${escapedCompany}` : null,
    `📢 *Campaign:* ${escapedCampaign}`,
    `📧 *Inbox:* \`${escapedInbox}\``,
    ``,
    `💬 *Reply Snippet:*`,
    `> ${escapedSnippet}`,
    ``,
    `⏱️ _${escapedTime}_`,
  ].filter(Boolean)

  return lines.join('\n')
}

export async function sendTelegramNotification(
  botToken: string,
  chatId: string,
  text: string,
  parseMode: 'MarkdownV2' | 'HTML' | 'plain' = 'plain'
): Promise<{ success: boolean; error?: string }> {
  if (!botToken || !chatId) {
    return { success: false, error: 'Missing Bot Token or Chat ID' }
  }

  try {
    const body: Record<string, unknown> = {
      chat_id: chatId,
      text,
      disable_web_page_preview: true,
    }

    // Only set parse_mode when explicitly requested — omitting it means plain text
    // and avoids 400 errors from unescaped special characters.
    if (parseMode !== 'plain') {
      body.parse_mode = parseMode
    }

    const res = await fetch(`https://api.telegram.org/bot${botToken}/sendMessage`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    })

    if (!res.ok) {
      const errText = await res.text()
      return { success: false, error: `Telegram API error (${res.status}): ${errText}` }
    }

    return { success: true }
  } catch (err: unknown) {
    return { success: false, error: err instanceof Error ? err.message : 'Unknown Telegram error' }
  }
}

export function formatConversationContinueMessage(ctx: ConversationAlertContext): string {
  const escapedSnippet = escapeMd(ctx.snippet.slice(0, 1000))
  const escapedEmail = escapeMd(ctx.leadEmail)
  const escapedInbox = escapeMd(ctx.inboxEmail)
  const escapedCampaign = escapeMd(ctx.campaignName)
  const escapedCompany = ctx.leadCompany ? escapeMd(ctx.leadCompany) : null
  const escapedTime = escapeMd(new Date(ctx.receivedAt || Date.now()).toUTCString())

  const lines = [
    `🔔 *CONVERSATION CONTINUES*`,
    ``,
    `👤 *Lead:* \`${escapedEmail}\``,
    escapedCompany ? `🏢 *Company:* ${escapedCompany}` : null,
    `📢 *Campaign:* ${escapedCampaign}`,
    `📧 *Inbox:* \`${escapedInbox}\``,
    ``,
    `💬 *Reply Snippet:*`,
    `> ${escapedSnippet}`,
    ``,
    `⏱️ _${escapedTime}_`,
  ].filter(Boolean)

  return lines.join('\n')
}

export async function notifyAllRecipients(
  recipients: TelegramRecipientItem[],
  ctx: ReplyAlertContext | ConversationAlertContext,
  fallbackBotToken?: string,
  mode: 'reply' | 'conversation' = 'reply'
): Promise<{ sentCount: number; errors: string[] }> {
  const message = mode === 'conversation'
    ? formatConversationContinueMessage(ctx as ConversationAlertContext)
    : formatTelegramReplyMessage(ctx as ReplyAlertContext)
  let sentCount = 0
  const errors: string[] = []

  for (const recipient of recipients) {
    const token = recipient.bot_token || fallbackBotToken || ''
    if (!token) {
      errors.push(`Recipient ${recipient.label || recipient.chat_id}: Missing Bot Token`)
      continue
    }

    const res = await sendTelegramNotification(token, recipient.chat_id, message, 'MarkdownV2')
    if (res.success) {
      sentCount++
    } else if (res.error) {
      errors.push(`Recipient ${recipient.label || recipient.chat_id}: ${res.error}`)
    }
  }

  return { sentCount, errors }
}

export function formatTelegramCrmReminderMessage(params: {
  type: 'no_response' | 'meeting' | 'follow_up' | 'custom'
  leadEmail: string
  leadCompany?: string | null
  campaignName?: string | null
  statusDisplayName?: string | null
  meetingAt?: string | null
  customNote?: string | null
  delayHours?: number
}): string {
  const email = escapeMd(params.leadEmail)
  const company = params.leadCompany ? escapeMd(params.leadCompany) : null
  const campaign = params.campaignName ? escapeMd(params.campaignName) : null
  const statusName = params.statusDisplayName ? escapeMd(params.statusDisplayName) : null
  const note = params.customNote ? escapeMd(params.customNote) : null

  if (params.type === 'no_response') {
    const delay = params.delayHours === 24 ? '24 hours' : `${params.delayHours || 24} hours`
    const lines = [
      `⏰ *NO\\-RESPONSE REMINDER*`,
      ``,
      `👤 *Lead:* \`${email}\``,
      company ? `🏢 *Company:* ${company}` : null,
      campaign ? `📢 *Campaign:* ${campaign}` : null,
      ``,
      `⚠️ _Interested lead has not been followed up in ${escapeMd(delay)}\\._`,
      `💡 _Reply to them before they go cold\\._`,
    ].filter(Boolean)
    return lines.join('\n')
  }

  if (params.type === 'meeting') {
    const meetingTimeStr = params.meetingAt
      ? escapeMd(new Date(params.meetingAt).toLocaleString('en-US', { dateStyle: 'medium', timeStyle: 'short' }))
      : 'Upcoming'
    const lines = [
      `📅 *MEETING REMINDER*`,
      ``,
      `👤 *Lead:* \`${email}\``,
      company ? `🏢 *Company:* ${company}` : null,
      campaign ? `📢 *Campaign:* ${campaign}` : null,
      ``,
      `🕒 *Scheduled Meeting:* \`${meetingTimeStr}\``,
      note ? `📝 *Note:* ${note}` : null,
    ].filter(Boolean)
    return lines.join('\n')
  }

  if (params.type === 'follow_up') {
    const lines = [
      `📋 *FOLLOW\\-UP REMINDER*`,
      ``,
      `👤 *Lead:* \`${email}\``,
      company ? `🏢 *Company:* ${company}` : null,
      campaign ? `📢 *Campaign:* ${campaign}` : null,
      statusName ? `📌 *Status:* ${statusName}` : null,
      ``,
      note ? `📝 *Note:* ${note}` : `🔔 _Time to follow up with this lead\\._`,
    ].filter(Boolean)
    return lines.join('\n')
  }

  // Custom reminder
  const lines = [
    `🔔 *CRM REMINDER*`,
    ``,
    `👤 *Lead:* \`${email}\``,
    company ? `🏢 *Company:* ${company}` : null,
    campaign ? `📢 *Campaign:* ${campaign}` : null,
    statusName ? `📌 *Status:* ${statusName}` : null,
    ``,
    note ? `📝 *Note:* ${note}` : `⏰ _Reminder triggered\\._`,
  ].filter(Boolean)
  return lines.join('\n')
}

