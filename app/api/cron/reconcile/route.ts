import { NextResponse, type NextRequest } from 'next/server'
import { createHash, timingSafeEqual } from 'node:crypto'
import pLimit from 'p-limit'
import { createSupabaseAdminClient, type TypedSupabaseClient } from '@/lib/supabase/server'
import { getMt5Adapter } from '@/lib/mt5/tickerall.adapter'
import { AccountNotConnectedError, type Position } from '@/lib/mt5/adapter'
import { refreshDailyStats } from '@/lib/signals/fanout'
import { recomputeMasterStats } from '@/lib/signals/master-stats'
import { logger } from '@/lib/logging'
import { getEnv } from '@/lib/env'

/**
 * Reconciliation cron (Vercel Cron: every minute).
 *
 *  - Syncs open positions from the broker into `trades` (SL drift, sizes).
 *  - Repairs CLOSE events the webhook never received.
 *  - Closes orphaned positions that carry our magic but are not booked.
 *  - Refreshes balance / equity snapshots and daily counters.
 *  - Marks accounts that cannot connect as `disconnected`.
 *  - Recomputes master performance statistics.
 */
export const runtime = 'nodejs'
export const maxDuration = 60
export const dynamic = 'force-dynamic'

function isAuthorised(request: NextRequest): boolean {
  const expected = process.env.CRON_SECRET
  if (!expected) return false

  const header = request.headers.get('authorization') ?? ''
  const provided = header.startsWith('Bearer ') ? header.slice(7) : request.headers.get('x-cron-secret') ?? ''
  if (!provided) return false

  const digest = (value: string) => createHash('sha256').update(value, 'utf8').digest()
  return timingSafeEqual(digest(provided), digest(expected))
}

interface ReconcileSummary {
  accounts: number
  syncedTrades: number
  repairedCloses: number
  orphanClosed: number
  disconnected: number
  errors: string[]
}

async function reconcileAccount(
  admin: TypedSupabaseClient,
  account: {
    id: string
    user_id: string
    metaapi_account_id: string
    broker_server: string
    connection_status: string
  },
  summary: ReconcileSummary,
): Promise<void> {
  const adapter = getMt5Adapter()

  let positions: Position[]
  try {
    positions = await adapter.getOpenPositions(account.metaapi_account_id)
  } catch (error) {
    if (error instanceof AccountNotConnectedError) {
      const { error: updateError } = await admin
        .from('mt5_accounts')
        .update({ connection_status: 'disconnected' })
        .eq('id', account.id)
      if (updateError) summary.errors.push(`${account.id}: ${updateError.message}`)
      summary.disconnected += 1
      await admin.from('audit_log').insert({
        actor: 'cron:reconcile',
        action: 'account.disconnected',
        entity: `mt5_account:${account.id}`,
        metadata: { reason: error.message },
      })
      return
    }
    summary.errors.push(`${account.id}: ${error instanceof Error ? error.message : 'unknown'}`)
    return
  }

  const positionsByTicket = new Map(positions.map((position) => [position.ticket, position]))

  const { data: openTrades } = await admin
    .from('trades')
    .select('*')
    .eq('account_id', account.id)
    .eq('status', 'open')

  for (const trade of openTrades ?? []) {
    if (!trade.slave_ticket) continue
    const position = positionsByTicket.get(trade.slave_ticket)

    if (position) {
      // Keep the booked SL in step with the broker (e.g. broker-side trailing).
      if (position.stopLoss !== null && position.stopLoss !== trade.current_sl) {
        await admin
          .from('trades')
          .update({ current_sl: position.stopLoss })
          .eq('id', trade.id)
        summary.syncedTrades += 1
      }
      continue
    }

    // Position is gone but we never booked the close: repair it.
    const result = await adapter.getClosedPositionResult(account.metaapi_account_id, trade.slave_ticket)
    await admin
      .from('trades')
      .update({
        status: 'closed',
        exit_price: result?.exitPrice ?? null,
        net_profit: result?.profit ?? null,
        closed_at: new Date().toISOString(),
      })
      .eq('id', trade.id)

    await admin.from('audit_log').insert({
      actor: 'cron:reconcile',
      action: 'trade.repaired_close',
      entity: `trade:${trade.id}`,
      metadata: {
        accountId: account.id,
        slaveTicket: trade.slave_ticket,
        profit: result?.profit ?? null,
      },
    })
    summary.repairedCloses += 1
  }

  // Orphans: a position carrying our clientId prefix that is not booked would
  // never be managed (no CLOSE would reach it), so it is closed here.
  const bookedTickets = new Set(
    (openTrades ?? []).map((trade) => trade.slave_ticket).filter((ticket): ticket is string => Boolean(ticket)),
  )

  for (const position of positions) {
    const isOurs = position.clientId?.startsWith('gp_') ?? false
    if (!isOurs || bookedTickets.has(position.ticket)) continue

    try {
      await adapter.closePosition(account.metaapi_account_id, position.ticket)
      summary.orphanClosed += 1
      await admin.from('audit_log').insert({
        actor: 'cron:reconcile',
        action: 'trade.orphan_closed',
        entity: `mt5_account:${account.id}`,
        metadata: { ticket: position.ticket, clientId: position.clientId, profit: position.profit },
      })
    } catch (closeError) {
      summary.errors.push(
        `${account.id}: orphan close failed ${position.ticket} (${closeError instanceof Error ? closeError.message : 'unknown'})`,
      )
    }
  }

  try {
    const info = await adapter.getAccountInfo(account.metaapi_account_id)
    await admin
      .from('mt5_accounts')
      .update({
        balance: info.balance,
        equity: info.equity,
        floating_pnl: info.floatingPnl,
        connection_status: 'connected',
        last_verified_at: new Date().toISOString(),
      })
      .eq('id', account.id)
  } catch (error) {
    summary.errors.push(`${account.id}: account info ${error instanceof Error ? error.message : 'failed'}`)
  }

  await refreshDailyStats(admin, account.id)
}

export async function GET(request: NextRequest): Promise<NextResponse> {
  if (!isAuthorised(request)) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  const startedAt = Date.now()
  const admin = createSupabaseAdminClient()
  const summary: ReconcileSummary = {
    accounts: 0,
    syncedTrades: 0,
    repairedCloses: 0,
    orphanClosed: 0,
    disconnected: 0,
    errors: [],
  }

  const { data: accounts, error } = await admin
    .from('mt5_accounts')
    .select('id, user_id, metaapi_account_id, broker_server, connection_status')
    .eq('connection_status', 'connected')
    .limit(200)

  if (error) {
    logger.error({ error: error.message }, 'reconcile: cannot load accounts')
    return NextResponse.json({ error: 'Failed to load accounts' }, { status: 500 })
  }

  if (accounts && accounts.length > 0) {
    const adapterLimit = pLimit(10)
    await Promise.allSettled(
      accounts.map((account) =>
        adapterLimit(async () => {
          summary.accounts += 1
          try {
            await reconcileAccount(admin, account, summary)
          } catch (accountError) {
            summary.errors.push(
              `${account.id}: ${accountError instanceof Error ? accountError.message : 'unknown'}`,
            )
          }
        }),
      ),
    )
  }

  try {
    await recomputeMasterStats(admin)
  } catch (statsError) {
    summary.errors.push(
      `master-stats: ${statsError instanceof Error ? statsError.message : 'unknown'}`,
    )
  }

  const durationMs = Date.now() - startedAt
  logger.info({ ...summary, durationMs }, 'reconcile complete')

  if (summary.errors.length > 0) {
    await admin.from('webhook_logs').insert({
      direction: 'internal',
      route: '/api/cron/reconcile',
      status_code: 207,
      payload_hash: null,
      error: summary.errors.slice(0, 5).join(' | ').slice(0, 900),
    })
  }

  return NextResponse.json(
    { ok: true, ...summary, durationMs, env: getEnv().NODE_ENV },
    { status: 200 },
  )
}
