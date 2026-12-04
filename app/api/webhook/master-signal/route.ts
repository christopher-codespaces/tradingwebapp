import { NextResponse, type NextRequest, after } from 'next/server'
import { createHash } from 'node:crypto'
import { createSupabaseAdminClient } from '@/lib/supabase/server'
import { enqueueSignal, processSignal } from '@/lib/signals/fanout'
import { persistJournalEntry } from '@/lib/journal/persist'
import { describeIssues, isEntryEvent, masterSignalSchema } from '@/lib/signals/schema'
import { isSignalStale, verifyMasterRequest } from '@/lib/signals/verify'
import { clientIpFrom, rateLimit } from '@/lib/rate-limit'
import { hashForLog, logger } from '@/lib/logging'
import { getEnv } from '@/lib/env'

/**
 * Master signal ingest.
 *
 * Order of operations matters: verify → validate → de-duplicate → persist →
 * respond (fast) → fan out in the background. The master EA must never wait on
 * a slow broker, and a duplicate POST must never open a second trade.
 */
export const runtime = 'nodejs'
export const maxDuration = 60
export const dynamic = 'force-dynamic'

function hashPayload(body: string): string {
  return createHash('sha256').update(body, 'utf8').digest('hex').slice(0, 32)
}

export async function POST(request: NextRequest): Promise<NextResponse> {
  const startedAt = Date.now()

  const ipLimit = rateLimit(`webhook:master:${clientIpFrom(request.headers)}`, {
    limit: 300,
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
    logger.error({ error: error instanceof Error ? error.message : 'unknown' }, 'webhook: no admin client')
    return NextResponse.json({ error: 'Server is not configured' }, { status: 503 })
  }

  const logRejected = async (statusCode: number, errorMessage: string) => {
    const { error } = await admin.from('webhook_logs').insert({
      direction: 'inbound',
      route: '/api/webhook/master-signal',
      status_code: statusCode,
      payload_hash: payloadHash,
      error: errorMessage,
    })
    if (error) logger.error({ error: error.message }, 'cannot write webhook log')
  }

  const secret = process.env.MASTER_WEBHOOK_SECRET
  const verification = verifyMasterRequest({
    headers: request.headers,
    rawBody,
    secret,
  })

  if (!verification.ok) {
    logger.warn({ reason: verification.reason, hash: payloadHash }, 'master webhook rejected')
    await logRejected(401, verification.reason)
    return NextResponse.json({ error: 'Unauthorized', reason: verification.reason }, { status: 401 })
  }

  let json: unknown
  try {
    json = JSON.parse(rawBody)
  } catch {
    await logRejected(400, 'invalid_json')
    return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 })
  }

  const parsed = masterSignalSchema.safeParse(json)
  if (!parsed.success) {
    const detail = describeIssues(parsed.error)
    await logRejected(400, detail)
    return NextResponse.json({ error: 'Invalid payload', detail }, { status: 400 })
  }

  const signal = parsed.data
  const env = getEnv()

  if (isEntryEvent(signal.event) && isSignalStale(signal.ts, env.MAX_SIGNAL_AGE_MS)) {
    await logRejected(408, 'stale_entry_signal')
    return NextResponse.json({ error: 'Signal expired', reason: 'stale_entry' }, { status: 408 })
  }

  try {
    const result = await enqueueSignal(admin, signal, verification.mode === 'hmac')

    if (result.duplicate) {
      logger.info({ signalId: signal.signal_id, hash: payloadHash }, 'duplicate signal ignored')
      return NextResponse.json({ duplicate: true, signal_id: signal.signal_id }, { status: 200 })
    }

    if (result.signalRowId) {
      await persistJournalEntry(admin, signal, result.signalRowId).catch(() => undefined)
    }

    if (result.signalRowId && result.queued > 0) {
      const signalRowId = result.signalRowId
      // Background fan-out: the response below does not wait for broker calls.
      after(async () => {
        try {
          const outcome = await processSignal(admin, signalRowId)
          logger.info({ signalRowId, ...outcome, ms: Date.now() - startedAt }, 'signal fanned out')
        } catch (error) {
          logger.error(
            { signalRowId, error: error instanceof Error ? error.message : 'unknown' },
            'signal fan-out failed',
          )
        }
      })
    }

    const { error: logError } = await admin.from('webhook_logs').insert({
      direction: 'inbound',
      route: '/api/webhook/master-signal',
      status_code: 200,
      payload_hash: payloadHash,
      error: null,
    })
    if (logError) logger.error({ error: logError.message }, 'cannot write webhook log')

    return NextResponse.json(
      {
        accepted: true,
        signal_id: signal.signal_id,
        event: signal.event,
        queued: result.queued,
        skipped: result.skipped,
        mode: verification.mode,
      },
      { status: 200 },
    )
  } catch (error) {
    const message = error instanceof Error ? error.message : 'unknown error'
    logger.error({ error: message, hash: payloadHash }, 'master webhook failed')
    await logRejected(500, message)
    return NextResponse.json({ error: 'Failed to process signal' }, { status: 500 })
  }
}

export async function GET(): Promise<NextResponse> {
  return NextResponse.json(
    { error: 'Method not allowed', hint: hashForLog('/api/webhook/master-signal') },
    { status: 405 },
  )
}
