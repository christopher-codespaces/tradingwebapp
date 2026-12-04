/**
 * Master → broker symbol resolution.
 *
 * The master always trades `XAUUSD`, but every broker names gold slightly
 * differently: `XAUUSD`, `XAUUSDm` (Exness), `XAUUSD.`, `GOLD`, `XAUUSDmicro`…
 *
 * Resolution order:
 *   1. Manual `symbol_override` on the account (explicit user choice wins).
 *   2. A ranked candidate list against the symbols the account actually offers.
 *
 * Candidates are cached per account for 10 minutes to avoid hammering the
 * broker's symbol list on every signal.
 */

export const MASTER_SYMBOL = 'XAUUSD'

/** Higher score = better match. Ordered so the standard contract beats variants. */
const CANDIDATE_PRIORITY: Array<{ pattern: RegExp; score: number }> = [
  { pattern: /^XAUUSD$/, score: 100 },
  { pattern: /^XAUUSD[M.]$/, score: 95 },
  { pattern: /^XAU\/USD$/, score: 92 },
  { pattern: /^XAUUSD[C.]?$/, score: 90 },
  { pattern: /^GOLD$/, score: 85 },
  { pattern: /^GOLD[M.]$/, score: 80 },
  { pattern: /^XAUUSD/i, score: 70 },
  { pattern: /^XAU/i, score: 60 },
  { pattern: /GOLD/i, score: 50 },
]

export function scoreSymbol(symbol: string): number {
  const normalized = symbol.trim().toUpperCase()
  for (const candidate of CANDIDATE_PRIORITY) {
    if (candidate.pattern.test(normalized)) return candidate.score
  }
  return 0
}

/**
 * Pick the best gold symbol from the broker's available symbols.
 * Ties are broken by shortest name, then alphabetically, for deterministic output.
 */
export function resolveGoldSymbol(
  availableSymbols: readonly string[],
  override?: string | null,
): string | null {
  const overrideTrimmed = override?.trim()
  if (overrideTrimmed) {
    const exact = availableSymbols.find(
      (symbol) => symbol.toUpperCase() === overrideTrimmed.toUpperCase(),
    )
    // An explicit override is authoritative even if the list is stale/empty.
    return exact ?? (availableSymbols.length === 0 ? overrideTrimmed : exact ?? overrideTrimmed)
  }

  const scored = availableSymbols
    .map((symbol) => ({ symbol, score: scoreSymbol(symbol) }))
    .filter((entry) => entry.score > 0)

  if (scored.length === 0) return null

  scored.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score
    if (a.symbol.length !== b.symbol.length) return a.symbol.length - b.symbol.length
    return a.symbol.localeCompare(b.symbol)
  })

  return scored[0]?.symbol ?? null
}

/** True when the symbol looks like gold (used for guard rails / display). */
export function isGoldSymbol(symbol: string): boolean {
  return scoreSymbol(symbol) > 0
}

interface CacheEntry {
  symbols: string[]
  fetchedAt: number
}

const SYMBOL_CACHE_TTL_MS = 10 * 60 * 1000
const cache = new Map<string, CacheEntry>()

export function getCachedSymbols(accountId: string): string[] | null {
  const entry = cache.get(accountId)
  if (!entry) return null
  if (Date.now() - entry.fetchedAt > SYMBOL_CACHE_TTL_MS) {
    cache.delete(accountId)
    return null
  }
  return entry.symbols
}

export function setCachedSymbols(accountId: string, symbols: string[]): void {
  cache.set(accountId, { symbols, fetchedAt: Date.now() })
}

export function invalidateSymbolCache(accountId: string): void {
  cache.delete(accountId)
}

/**
 * Resolve a gold symbol, using the cache when warm and calling `loadSymbols`
 * (the adapter) only on a miss.
 */
export async function resolveSymbolForAccount(
  accountId: string,
  loadSymbols: () => Promise<string[]>,
  override?: string | null,
): Promise<string | null> {
  const cached = getCachedSymbols(accountId)
  if (cached) return resolveGoldSymbol(cached, override)

  const symbols = await loadSymbols()
  setCachedSymbols(accountId, symbols)
  return resolveGoldSymbol(symbols, override)
}
