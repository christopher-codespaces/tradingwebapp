import { NextResponse, type NextRequest } from 'next/server'
import { createSupabaseAdminClient, createSupabaseServerClient } from '@/lib/supabase/server'
import { logger } from '@/lib/logging'
import { resolveBotId } from '@/lib/bots/catalog'
import {
  JOURNAL_CATEGORIES,
  JOURNAL_FEED_LIMIT,
  loadJournalEvents,
  type JournalFilter,
} from '@/lib/journal/events'

/**
 * Live trader journal feed.
 *
 * Polled every 10 seconds by /dashboard/journal. The browser never queries
 * Supabase directly: membership is checked here, then the service role reads
 * the rows. `?bot=<bot_id>&category=ALL|TRADES|SCAN|...` narrows the feed.
 */
export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

const NO_STORE = { 'Cache-Control': 'no-store, max-age=0' } as const

function parseFilter(value: string | null): JournalFilter {
  if (!value) return 'ALL'
  const upper = value.trim().toUpperCase()
  if (upper === 'ALL' || upper === 'TRADES') return upper
  if (upper === 'SKIP' || upper === 'SKIPPED') return 'SKIP'
  if ((JOURNAL_CATEGORIES as readonly string[]).includes(upper)) {
    return upper as JournalFilter
  }
  return 'ALL'
}

export async function GET(request: NextRequest): Promise<NextResponse> {
  const botId = resolveBotId(request.nextUrl.searchParams.get('bot'))
  const filter = parseFilter(request.nextUrl.searchParams.get('category'))

  let supabase: Awaited<ReturnType<typeof createSupabaseServerClient>>
  try {
    supabase = await createSupabaseServerClient()
  } catch (error) {
    logger.error({ error: error instanceof Error ? error.message : 'unknown' }, 'journal: no client')
    return NextResponse.json({ error: 'Server is not configured' }, { status: 503, headers: NO_STORE })
  }

  const {
    data: { user },
  } = await supabase.auth.getUser()

  if (!user) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401, headers: NO_STORE })
  }

  let admin: ReturnType<typeof createSupabaseAdminClient>
  try {
    admin = createSupabaseAdminClient()
  } catch (error) {
    logger.error(
      { error: error instanceof Error ? error.message : 'unknown' },
      'journal: no admin client',
    )
    return NextResponse.json({ error: 'Server is not configured' }, { status: 503, headers: NO_STORE })
  }

  try {
    const [profileResult, subscriptionResult] = await Promise.all([
      admin.from('profiles').select('role').eq('id', user.id).maybeSingle(),
      admin.from('subscriptions').select('status').eq('user_id', user.id).maybeSingle(),
    ])

    const isAdmin = profileResult.data?.role === 'admin'
    const isMember =
      subscriptionResult.data?.status === 'active' || subscriptionResult.data?.status === 'trialing'

    if (!isAdmin && !isMember) {
      return NextResponse.json({ error: 'Forbidden' }, { status: 403, headers: NO_STORE })
    }
  } catch (error) {
    logger.error(
      { error: error instanceof Error ? error.message : 'unknown' },
      'journal: cannot read entitlement',
    )
    return NextResponse.json({ error: 'Forbidden' }, { status: 403, headers: NO_STORE })
  }

  try {
    const entries = await loadJournalEvents(admin, botId, filter, JOURNAL_FEED_LIMIT)
    return NextResponse.json(
      {
        ok: true,
        bot_id: botId,
        category: filter,
        fetched_at: new Date().toISOString(),
        count: entries.length,
        entries,
      },
      { status: 200, headers: NO_STORE },
    )
  } catch (error) {
    logger.error(
      { error: error instanceof Error ? error.message : 'unknown' },
      'journal: feed read failed',
    )
    return NextResponse.json(
      { error: 'Journal is unavailable right now' },
      { status: 503, headers: NO_STORE },
    )
  }
}
