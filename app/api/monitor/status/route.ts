import { NextResponse, type NextRequest } from 'next/server'
import { createSupabaseAdminClient, createSupabaseServerClient } from '@/lib/supabase/server'
import { loadMasterMonitor } from '@/lib/monitor/load'
import { defaultMonitorPayload } from '@/lib/monitor/types'
import { resolveBotId } from '@/lib/bots/catalog'
import { logger } from '@/lib/logging'

/**
 * Live master-monitor snapshot for admin/monitor accounts.
 *
 * Polled every 10 seconds by the monitor page and the dashboard widget. The
 * browser never talks to Supabase for this data, so the entitlement and role
 * checks below are the only gate.
 *
 * Availability contract: once the caller is an authenticated admin this route
 * always answers 200 with a renderable payload. Before the EA's first pulse the
 * payload carries the WAITING_FOR_MARKET placeholder, so the UI never has to
 * interpret a 500 or a half-built body.
 */
export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

const NO_STORE = { 'Cache-Control': 'no-store, max-age=0' } as const

function fallback(reason: string, botId: Parameters<typeof defaultMonitorPayload>[1]): NextResponse {
  logger.warn({ reason, botId }, 'monitor status: serving default snapshot')
  return NextResponse.json(defaultMonitorPayload(new Date().toISOString(), botId), {
    status: 200,
    headers: NO_STORE,
  })
}

export async function GET(request: NextRequest): Promise<NextResponse> {
  // ?bot=<bot_id> selects the bot; unknown ids fall back to the flagship master.
  const botId = resolveBotId(request.nextUrl.searchParams.get('bot'))
  let supabase: Awaited<ReturnType<typeof createSupabaseServerClient>>
  try {
    supabase = await createSupabaseServerClient()
  } catch (error) {
    logger.error({ error: error instanceof Error ? error.message : 'unknown' }, 'monitor: no client')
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
      'monitor: no admin client',
    )
    return fallback('admin_client_unavailable', botId)
  }

  try {
    const { data: profile } = await admin
      .from('profiles')
      .select('role')
      .eq('id', user.id)
      .maybeSingle()

    if (profile?.role !== 'admin') {
      return NextResponse.json({ error: 'Forbidden' }, { status: 403, headers: NO_STORE })
    }
  } catch (error) {
    logger.error(
      { error: error instanceof Error ? error.message : 'unknown' },
      'monitor: cannot read role',
    )
    return fallback('role_lookup_failed', botId)
  }

  try {
    const payload = await loadMasterMonitor(admin, botId)
    return NextResponse.json(payload, { status: 200, headers: NO_STORE })
  } catch (error) {
    logger.error(
      { error: error instanceof Error ? error.message : 'unknown' },
      'monitor: snapshot failed',
    )
    return fallback('snapshot_failed', botId)
  }
}
