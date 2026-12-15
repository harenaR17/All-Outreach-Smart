import { type NextRequest, NextResponse } from 'next/server'
import { supabaseAdmin } from '@/lib/supabase/server'
import { calculateAndSaveInboxForecast } from '@/lib/forecast/inbox-usage'

export const dynamic = 'force-dynamic'

async function verifyCronAuth(
  req: NextRequest,
  supabase: ReturnType<typeof supabaseAdmin>,
): Promise<boolean> {
  const headerSecret =
    req.headers.get('x-cron-secret')?.trim() ||
    req.headers.get('cron-secret')?.trim() ||
    req.headers.get('authorization')?.replace(/^Bearer\s+/i, '').trim() ||
    req.nextUrl.searchParams.get('secret')?.trim()

  const cronSecretEnv = process.env.CRON_SECRET?.trim()
  if (cronSecretEnv && headerSecret === cronSecretEnv) {
    return true
  }

  try {
    const { data } = await (supabase as unknown as {
      from: (table: string) => {
        select: (cols: string) => {
          eq: (col: string, val: string) => {
            maybeSingle: () => Promise<{ data: { value?: string } | null }>
          }
        }
      }
    })
      .from('cron_config.settings')
      .select('value')
      .eq('key', 'cron_secret')
      .maybeSingle()

    const dbSecret = data?.value?.trim()
    if (dbSecret && headerSecret === dbSecret) {
      return true
    }
  } catch {
    // cron_config.settings not exposed via PostgREST or not present
  }

  return false
}

async function handleInboxForecastCron(req: NextRequest) {
  const supabase = supabaseAdmin()

  const isAuthorized = await verifyCronAuth(req, supabase)
  if (!isAuthorized) {
    return NextResponse.json(
      { error: 'Unauthorized: invalid or missing cron secret' },
      { status: 401 },
    )
  }

  if (req.nextUrl.searchParams.get('ping') === 'true') {
    return NextResponse.json({
      status: 'ok',
      worker: 'inbox-forecast',
      timestamp: new Date().toISOString(),
    })
  }

  const now = new Date()
  const results = {
    usersProcessed: 0,
    errors: [] as string[],
    timestamp: now.toISOString(),
  }

  try {
    // Collect distinct user_ids that own at least one inbox or campaign
    const [inboxesUsersRes, campaignsUsersRes] = await Promise.all([
      supabase.from('email_accounts').select('user_id'),
      supabase.from('campaigns').select('user_id'),
    ])

    if (inboxesUsersRes.error) {
      throw new Error(`Failed to fetch inbox owners: ${inboxesUsersRes.error.message}`)
    }
    if (campaignsUsersRes.error) {
      throw new Error(`Failed to fetch campaign owners: ${campaignsUsersRes.error.message}`)
    }

    const userIds = new Set<string>()
    for (const row of (inboxesUsersRes.data ?? []) as Array<{ user_id: string }>) {
      if (row.user_id) userIds.add(row.user_id)
    }
    for (const row of (campaignsUsersRes.data ?? []) as Array<{ user_id: string }>) {
      if (row.user_id) userIds.add(row.user_id)
    }

    for (const userId of userIds) {
      try {
        await calculateAndSaveInboxForecast(userId, 'cron', now)
        results.usersProcessed++
      } catch (err: unknown) {
        const msg = err instanceof Error ? err.message : String(err)
        results.errors.push(`User ${userId}: ${msg}`)
      }
    }

    return NextResponse.json({ status: 'ok', ...results })
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err)
    return NextResponse.json({ error: msg, ...results }, { status: 500 })
  }
}

export async function POST(req: NextRequest) {
  return handleInboxForecastCron(req)
}

export async function GET(req: NextRequest) {
  return handleInboxForecastCron(req)
}
