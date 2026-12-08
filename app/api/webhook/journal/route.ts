import { NextResponse, type NextRequest } from 'next/server'
import { createHash } from 'node:crypto'
import { createSupabaseAdminClient } from '@/lib/supabase/server'
import { describeIssues } from '@/lib/signals/schema'
import { verifyMasterRequest } from '@/lib/signals/verify'
import { clientIpFrom, rateLimit } from '@/lib/rate-limit'
import { logger } from '@/lib/logging'
import {
  JOURNAL_RETENTION_DAYS,
  normaliseJournalBatch,
  parseJournalBatch,
} from '@/lib/journal/events'

/**
 * Trader journal ingest from the master EA.
 *
 * Same authentication as every other master webhook: `X-MASTER-SECRET` or the
 * HMAC pair `X-MASTER-TIMESTAMP` + `X-MASTER-SIGNATURE`. Payload is an array of
 * entries (or `{ bot_id, entries }`).
 *
 * Ingest is idempotent: a retried batch collides on the (bot_id, occurred_at,
 * category, headline) unique key and is ignored. Every batch also prunes rows
 * older than 14 days, and the migration adds a nightly pg_cron sweep.
 */
export const runtime = 'nodejs'
export const maxDuration = 30
export const dynamic = 'force-dynamic'

const ROUTE = '/api/webhook/journal'

function hashPayload(body: string): string {
  return createHash('sha256').update(body, 'utf8').digest('hex').slice(0, 32)
}

export async function POST(request: NextRequest): Promise<NextResponse> {
  const ipLimit = rateLimit(`webhook:journal:${clientIpFrom(request.headers)}`, {
    limit: 240,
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
      'journal: no admin client',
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
    if (error) logger.error({ error: error.message }, 'cannot write journal webhook log')
  }

  const verification = verifyMasterRequest({
    headers: request.headers,
    rawBody,
    secret: process.env.MASTER_WEBHOOK_SECRET,
  })

  if (!verification.ok) {
    logger.warn({ reason: verification.reason, hash: payloadHash }, 'journal rejected')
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

  let batch: ReturnType<typeof parseJournalBatch>
  try {
    batch = parseJournalBatch(json)
  } catch (error) {
    const detail =
      error && typeof error === 'object' && 'issues' in error
        ? describeIssues(error as Parameters<typeof describeIssues>[0])
        : 'invalid payload'
    await logRejected(400, detail)
    return NextResponse.json({ error: 'Invalid payload', detail }, { status: 400 })
  }

  const normalised = normaliseJournalBatch(batch)
  if (normalised.rows.length === 0) {
    await logRejected(400, 'no_usable_entries')
    return NextResponse.json({ error: 'No usable journal entries' }, { status: 400 })
  }

  const { error: insertError } = await admin
    .from('bot_journal_events')
    .upsert(normalised.rows, {
      onConflict: 'bot_id,occurred_at,category,headline',
      ignoreDuplicates: true,
    })

  if (insertError) {
    logger.error({ error: insertError.message, botId: normalised.botId }, 'journal: insert failed')
    await logRejected(500, insertError.message)
    return NextResponse.json({ error: 'Failed to store journal entries' }, { status: 500 })
  }

  // Keep the feed fast: 14-day retention, enforced on every ingest (the nightly
  // cron is a backstop for quiet weekends).
  const cutoff = new Date(Date.now() - JOURNAL_RETENTION_DAYS * 24 * 60 * 60 * 1000).toISOString()
  const { error: pruneError } = await admin
    .from('bot_journal_events')
    .delete()
    .lt('occurred_at', cutoff)
  if (pruneError) logger.warn({ error: pruneError.message }, 'journal: prune failed')

  const { error: logError } = await admin.from('webhook_logs').insert({
    direction: 'inbound',
    route: ROUTE,
    status_code: 200,
    payload_hash: payloadHash,
    error: null,
  })
  if (logError) logger.error({ error: logError.message }, 'cannot write journal webhook log')

  return NextResponse.json(
    {
      ok: true,
      bot_id: normalised.botId,
      received: batch.entries.length,
      stored: normalised.rows.length,
      skipped: normalised.skipped,
      mode: verification.mode,
    },
    { status: 200 },
  )
}

export async function GET(): Promise<NextResponse> {
  return NextResponse.json(
    { error: 'Method not allowed', hint: 'POST journal entries from the master EA.' },
    { status: 405 },
  )
}
