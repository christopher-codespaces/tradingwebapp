#!/usr/bin/env node
/**
 * One-time historical seed for the multi-bot history.
 *
 * Seeds:
 *   1. The 5 verified GoldM1Scalper (Master) trades from 2–4 Dec 2026.
 *   2. The 30 closed trades from the ApexEMA 50 Touch V29 strategy-test report
 *      (default: Desktop\Sanele_EMA50_Bot\Backtest\Gold_EMA50_Touch_V29_Backtest.html).
 *
 * Usage:
 *   node --env-file=.env.local scripts/seed-history.mjs [--dry-run] [path-to-backtest.html]
 *
 * The 5 master trades are statement-verified P&L only: the statement supplied
 * to us has no entry/exit prices or sides, so those fields stay null rather
 * than being invented. Dates are mapped across the 2–4 Dec range in the order
 * the results were supplied.
 *
 * Writes one `system_flags` row per bot (key `bot_trades:<bot_id>`), the same
 * store the EA history sync and the web app read. Safe to re-run.
 */

import { readFileSync } from 'node:fs'

const MASTER_BOT_ID = 'goldm1_master'
const APEX_BOT_ID = 'apex_ema50_v29'
const DEFAULT_BACKTEST_PATH =
  'C:\\Users\\Admin\\Desktop\\Sanele_EMA50_Bot\\Backtest\\Gold_EMA50_Touch_V29_Backtest.html'

const args = process.argv.slice(2)
const dryRun = args.includes('--dry-run')
const explicitPath = args.find((arg) => !arg.startsWith('--'))
const backtestPath = explicitPath ?? DEFAULT_BACKTEST_PATH

/** Statement-verified GoldM1Scalper results, 2–4 Dec 2026. */
const MASTER_RESULTS = [
  { date: '2026-12-02', profit: -740.4 },
  { date: '2026-12-02', profit: -735.6 },
  { date: '2026-12-03', profit: 1440.96 },
  { date: '2026-12-03', profit: -740.4 },
  { date: '2026-12-04', profit: 354.96 },
]

function masterTrades() {
  return MASTER_RESULTS.map((result, index) => ({
    id: `manual:goldm1:${result.date}:${index + 1}`,
    ticket: null,
    position_id: null,
    symbol: 'XAUUSD',
    side: null,
    lots: 0,
    entry_price: null,
    exit_price: null,
    net_profit: result.profit,
    currency: 'USD',
    opened_at: null,
    closed_at: `${result.date}T00:00:00Z`,
    date_only: true,
    source: 'manual',
    strategy: 'Verified statement',
    entry_comment: null,
    exit_comment: null,
  }))
}

function toIso(mtTime) {
  // "2026.11.02 02:16:40" → "2026-11-02T02:16:40Z"
  const normalised = String(mtTime).trim().replace(/\./g, '-').replace(' ', 'T')
  const parsed = new Date(`${normalised}Z`)
  return Number.isNaN(parsed.getTime()) ? null : parsed.toISOString()
}

function numberOf(value) {
  const cleaned = String(value ?? '').replace(/\s/g, '')
  const parsed = Number(cleaned)
  return Number.isFinite(parsed) ? parsed : 0
}

/** Parse Strategy Tester "Deals" rows and pair entries with exits FIFO. */
function parseBacktestTrades(htmlPath) {
  const buffer = readFileSync(htmlPath)
  const html = buffer[0] === 0xff && buffer[1] === 0xfe ? buffer.toString('utf16le') : buffer.toString('utf8')

  const rows = [...html.matchAll(/<tr[^>]*>([\s\S]*?)<\/tr>/g)]
    .map((match) =>
      [...match[1].matchAll(/<td[^>]*>([\s\S]*?)<\/td>/g)].map((cell) =>
        cell[1].replace(/<[^>]*>/g, '').trim(),
      ),
    )
    .filter((cells) => cells.length >= 13 && cells[3] && cells[3] !== 'balance')

  const open = []
  const trades = []

  for (const cells of rows) {
    const [, , , type, direction, volume, price, , commission, swap, profit, , comment] = cells
    const deal = {
      side: type.toLowerCase() === 'buy' ? 'BUY' : 'SELL',
      volume: numberOf(volume),
      price: numberOf(price),
      commission: numberOf(commission),
      swap: numberOf(swap),
      profit: numberOf(profit),
      comment,
      time: toIso(cells[0]),
    }

    if (direction === 'in') {
      open.push(deal)
      continue
    }

    const entry = open.shift()
    if (!entry) continue

    trades.push({
      id: `backtest:v29:${trades.length + 1}`,
      ticket: null,
      position_id: null,
      symbol: 'XAUUSD',
      side: entry.side,
      lots: entry.volume,
      entry_price: entry.price || null,
      exit_price: deal.price || null,
      net_profit: Number((deal.profit + deal.swap + deal.commission + entry.commission).toFixed(2)),
      currency: 'USD',
      opened_at: entry.time,
      closed_at: deal.time,
      date_only: false,
      source: 'backtest',
      strategy: entry.comment || 'ApexEMA 50 Touch V29',
      entry_comment: entry.comment || null,
      exit_comment: deal.comment || null,
    })
  }

  return trades
}

function summarise(trades) {
  const wins = trades.filter((trade) => trade.net_profit > 0)
  const losses = trades.filter((trade) => trade.net_profit < 0)
  const grossProfit = wins.reduce((total, trade) => total + trade.net_profit, 0)
  const grossLoss = Math.abs(losses.reduce((total, trade) => total + trade.net_profit, 0))
  const net = Number((grossProfit - grossLoss).toFixed(2))
  return {
    total: trades.length,
    wins: wins.length,
    losses: losses.length,
    winRate: trades.length ? Number(((wins.length / trades.length) * 100).toFixed(2)) : 0,
    profitFactor: grossLoss > 0 ? Number((grossProfit / grossLoss).toFixed(2)) : grossProfit > 0 ? 99.99 : 0,
    net,
  }
}

function describe(name, trades) {
  const stats = summarise(trades)
  console.log(
    `${name}: ${stats.total} trades · ${stats.wins}W/${stats.losses}L · win rate ${stats.winRate}% · ` +
      `PF ${stats.profitFactor} · net ${stats.net >= 0 ? '+' : ''}${stats.net} USD`,
  )
}

async function upsertFlag(baseUrl, serviceKey, key, value) {
  const response = await fetch(`${baseUrl}/rest/v1/system_flags?on_conflict=key`, {
    method: 'POST',
    headers: {
      apikey: serviceKey,
      Authorization: `Bearer ${serviceKey}`,
      'Content-Type': 'application/json',
      Prefer: 'resolution=merge-duplicates,return=minimal',
    },
    body: JSON.stringify({ key, value }),
  })

  if (!response.ok) {
    throw new Error(`cannot write ${key}: HTTP ${response.status} ${await response.text()}`)
  }
}

async function main() {
  const master = masterTrades()
  const apex = parseBacktestTrades(backtestPath)

  describe('GoldPulse M1 Scalper (Master)', master)
  describe('ApexEMA 50 Touch V29 (backtest)', apex)

  if (apex.length === 0) {
    throw new Error(`No deals parsed from ${backtestPath}`)
  }

  if (dryRun) {
    console.log('\n--dry-run: nothing written.')
    return
  }

  const baseUrl = (process.env.NEXT_PUBLIC_SUPABASE_URL ?? '').replace(/\/+$/, '')
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY ?? process.env.SUPABASE_SECRET_KEY

  if (!baseUrl || !serviceKey) {
    throw new Error(
      'Missing NEXT_PUBLIC_SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY. Run with --env-file=.env.local',
    )
  }

  const updatedAt = new Date().toISOString()
  await upsertFlag(baseUrl, serviceKey, `bot_trades:${MASTER_BOT_ID}`, {
    version: 1,
    bot_id: MASTER_BOT_ID,
    updated_at: updatedAt,
    trades: master,
  })
  await upsertFlag(baseUrl, serviceKey, `bot_trades:${APEX_BOT_ID}`, {
    version: 1,
    bot_id: APEX_BOT_ID,
    updated_at: updatedAt,
    trades: apex,
  })

  console.log('\n✓ Seeded both bots. Open /dashboard/trades or /admin/master-monitor.')
}

main().catch((error) => {
  console.error('✗ Seed failed:', error instanceof Error ? error.message : error)
  process.exit(1)
})
