import { NextResponse, type NextRequest } from 'next/server'
import { createHash } from 'node:crypto'
import { createSupabaseAdminClient } from '@/lib/supabase/server'
import { describeIssues } from '@/lib/signals/schema'
import { verifyMasterRequest } from '@/lib/signals/verify'
import { clientIpFrom, rateLimit } from '@/lib/rate-limit'
import { logger } from '@/lib/logging'
import { isBotId } from '@/lib/bots/catalog'
import { DEFAULT_BOT_ID } from '@/lib/bots/types'
import { mergeBotTrades, syncHistorySchema } from '@/lib/bots/trades'

/**
 * Historical trade sync.
 *
 * The master EA walks MT5's own History tab on start-up (and on demand) and
 * posts every closed deal here, so the web app reflects exactly what the
 * terminal shows. The payload re-authenticates with the same master secret as
 * the heartbeat / signal webhooks, and the merge is idempotent per trade id, so
 * re-posting the same deals is harmless.
 */
export const runtime = 'nodejs'
export const maxDuration = 60
export const dynamic = 'force-dynamic'

const ROUTE = '/api/webhook/sync-history'

function hashPayload(body: string): string {
  return createHash('sha256').update(body, 'utf8').digest('hex').slice(0, 32)
}

export async function POST(request: NextRequest): Promise<NextResponse> {
  const ipLimit = rateLimit(`webhook:sync-history:${clientIpFrom(request.headers)}`, {
    limit: 120,
    windowMs: 60_000,
  })
  if (!ipLimit.ok) {
    return NextResponse.json({ error: 'Too many requests' }, { status: 429 })
  }

  const rawBody = await request.text()
  const payloadHash = hashPayload(rawBody)

  let admin: ReturnType<typeof createSupabaseAdminClient>
  try {
    admin = createSupabaseAdminClient()
  } catch (error) {
    logger.error(
      { error: error instanceof Error ? error.message : 'unknown' },
      'sync-history: no admin client',
    )
    return NextResponse.json({ error: 'Server is not configured' }, { status: 503 })
  }

  const logRejected = async (statusCode: number, errorMessage: string) => {
    const { error } = await admin.from('webhook_logs').insert({
      direction: 'inbound',
      route: ROUTE,
      status_code: statusCode,
      payload_hash: payloadHash,
      error: errorMessage,
    })
    if (error) logger.error({ error: error.message }, 'cannot write webhook log')
  }

  const verification = verifyMasterRequest({
    headers: request.headers,
    rawBody,
    secret: process.env.MASTER_WEBHOOK_SECRET,
  })

  if (!verification.ok) {
    logger.warn({ reason: verification.reason, hash: payloadHash }, 'sync-history rejected')
    await logRejected(401, verification.reason)
    return NextResponse.json(
      { error: 'Unauthorized', reason: verification.reason },
      { status: 401 },
    )
  }

  let json: unknown
  try {
    json = JSON.parse(rawBody)
  } catch {
    await logRejected(400, 'invalid_json')
    return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 })
  }

  const parsed = syncHistorySchema.safeParse(json)
  if (!parsed.success) {
    const detail = describeIssues(parsed.error)
    await logRejected(400, detail)
    return NextResponse.json({ error: 'Invalid payload', detail }, { status: 400 })
  }

  const botId = isBotId(parsed.data.bot_id) ? parsed.data.bot_id : DEFAULT_BOT_ID

  try {
    const result = await mergeBotTrades(admin, botId, parsed.data.trades)

    const { error: logError } = await admin.from('webhook_logs').insert({
      direction: 'inbound',
      route: ROUTE,
      status_code: 200,
      payload_hash: payloadHash,
      error: null,
    })
    if (logError) logger.error({ error: logError.message }, 'cannot write webhook log')

    logger.info({ botId, ...result }, 'history synced')

    return NextResponse.json(
      {
        ok: true,
        bot_id: botId,
        account_number: parsed.data.account_number ?? null,
        ...result,
        mode: verification.mode,
      },
      { status: 200 },
    )
  } catch (error) {
    const message = error instanceof Error ? error.message : 'unknown error'
    logger.error({ error: message, botId }, 'sync-history failed')
    await logRejected(500, message)
    return NextResponse.json({ error: 'Failed to store trade history' }, { status: 500 })
  }
}

export async function GET(): Promise<NextResponse> {
  return NextResponse.json(
    { error: 'Method not allowed', hint: 'POST closed trades from the bot terminal.' },
    { status: 405 },
  )
}
