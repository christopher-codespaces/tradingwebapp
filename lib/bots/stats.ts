import type { BotTrade, BotTradeStats } from '@/lib/bots/types'

/**
 * Performance summary of a bot's closed trades. Pure and dependency-free so
 * both server loaders and client tables can use it.
 */
export function summariseTrades(trades: readonly BotTrade[]): BotTradeStats {
  const closed = trades.filter((trade) => Number.isFinite(trade.netProfit))
  const wins = closed.filter((trade) => trade.netProfit > 0)
  const losses = closed.filter((trade) => trade.netProfit < 0)
  const grossProfit = Number(wins.reduce((total, trade) => total + trade.netProfit, 0).toFixed(2))
  const grossLoss = Number(
    Math.abs(losses.reduce((total, trade) => total + trade.netProfit, 0)).toFixed(2),
  )
  const netProfit = Number((grossProfit - grossLoss).toFixed(2))
  const totalTrades = closed.length

  return {
    totalTrades,
    winningTrades: wins.length,
    losingTrades: losses.length,
    winRate: totalTrades > 0 ? Number(((wins.length / totalTrades) * 100).toFixed(2)) : 0,
    profitFactor:
      grossLoss > 0 ? Number((grossProfit / grossLoss).toFixed(2)) : grossProfit > 0 ? 99.99 : 0,
    netProfit,
    grossProfit,
    grossLoss,
    bestTrade: totalTrades > 0 ? Math.max(...closed.map((trade) => trade.netProfit)) : 0,
    worstTrade: totalTrades > 0 ? Math.min(...closed.map((trade) => trade.netProfit)) : 0,
    averageWin: wins.length > 0 ? Number((grossProfit / wins.length).toFixed(2)) : 0,
    averageLoss: losses.length > 0 ? Number((-grossLoss / losses.length).toFixed(2)) : 0,
  }
}
