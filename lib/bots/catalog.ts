import { BOT_IDS, DEFAULT_BOT_ID, type BotId } from '@/lib/bots/types'

export interface BotDefinition {
  id: BotId
  name: string
  shortName: string
  /** One-line role, rendered next to the tab. */
  tagline: string
  symbol: string
  timeframe: string
  description: string
  /** Strategy rules, rendered as chips on the overview card. */
  rules: string[]
  /** Where the live status comes from. */
  live: 'heartbeat' | 'manual-sync'
  accent: 'gold' | 'sky'
}

export const BOTS: readonly BotDefinition[] = [
  {
    id: 'goldm1_master',
    name: 'GoldPulse M1 Scalper (Master)',
    shortName: 'M1 Scalper',
    tagline: 'Flagship · 24/7 AWS',
    symbol: 'XAUUSD',
    timeframe: 'M1',
    description:
      'The flagship AWS master. Momentum + breakout scalper that arms OCO stop orders around micro structure, ' +
      'then manages the position with a breakeven lock and a tick trailing stop. Broadcasts every heartbeat, ' +
      'level and closed deal to this dashboard.',
    rules: [
      '0.75% risk per trade',
      'OCO stop orders',
      '25-pt breakeven lock',
      '35-pt tick trailing stop',
      'Max 2 trades / day',
      'Session + 50-EMA filter',
    ],
    live: 'heartbeat',
    accent: 'gold',
  },
  {
    id: 'apex_ema50_v29',
    name: 'ApexEMA 50 Touch V29',
    shortName: 'ApexEMA V29',
    tagline: "Sanele's 15M strategy",
    symbol: 'XAUUSD',
    timeframe: 'M15',
    description:
      'Sanele\'s 15-minute 50-EMA touch + liquidity sweep strategy. Waits for price to sweep liquidity into the ' +
      '50-EMA band, enters on the reclaim, and locks the day after three EMA touches or when the daily ' +
      'profit / loss guard trips. Runs in ZAR or USD accounts.',
    rules: [
      '15M 50-EMA touch',
      'Liquidity sweep entry',
      'Max 3 EMA touches lock',
      'Daily profit / loss lockout',
      'ZAR / USD support',
      'Backtest verified',
    ],
    live: 'manual-sync',
    accent: 'sky',
  },
]

export function isBotId(value: unknown): value is BotId {
  return typeof value === 'string' && (BOT_IDS as readonly string[]).includes(value)
}

/** Falls back to the flagship bot for a missing or unknown id. */
export function resolveBotId(value: unknown): BotId {
  return isBotId(value) ? value : DEFAULT_BOT_ID
}

export function getBot(id: BotId): BotDefinition {
  const bot = BOTS.find((entry) => entry.id === id)
  if (!bot) throw new Error(`Unknown bot id: ${id}`)
  return bot
}

/** Plain tab metadata for the client switcher. */
export function botTabs(): Array<Pick<BotDefinition, 'id' | 'name' | 'shortName' | 'tagline' | 'timeframe' | 'accent'>> {
  return BOTS.map(({ id, name, shortName, tagline, timeframe, accent }) => ({
    id,
    name,
    shortName,
    tagline,
    timeframe,
    accent,
  }))
}
