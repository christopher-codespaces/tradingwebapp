/**
 * Broker-agnostic MetaTrader 5 execution contract.
 *
 * Everything above this layer (fan-out, reconcile, connect flow) talks only to
 * this interface, which keeps the execution path unit-testable with a fake
 * adapter and keeps MetaApi-specific quirks contained in one file.
 */

export type TradeSideValue = 'BUY' | 'SELL'

export interface ProvisionInput {
  login: string
  /** Plaintext trading password. Encrypted before it is persisted; never logged. */
  password: string
  server: string
  accountName: string
  currency?: string
}

export interface SymbolSpec {
  symbol: string
  tickSize: number
  /** Value of one tick for one lot, already in the account currency. */
  tickValue: number
  contractSize: number
  minLot: number
  maxLot: number
  lotStep: number
  digits: number
  stopsLevel: number
}

export interface AccountInfo {
  balance: number
  equity: number
  floatingPnl: number
  currency: string
  tradeAllowed: boolean
}

export interface Position {
  ticket: string
  symbol: string
  side: TradeSideValue
  lots: number
  openPrice: number
  currentPrice: number
  stopLoss: number | null
  takeProfit: number | null
  profit: number
  clientId: string | null
  magic: number
}

export interface PriceQuote {
  bid: number
  ask: number
  /** Spread in points. */
  spreadPoints: number
}

export interface OpenMarketRequest {
  symbol: string
  side: TradeSideValue
  lots: number
  stopLoss?: number
  takeProfit?: number
  /** <= 26 characters; used to map a master signal to the slave position. */
  clientId: string
  comment?: string
}

export interface OpenMarketResult {
  ticket: string
  price: number
}

export interface ModifyPositionRequest {
  stopLoss?: number
  takeProfit?: number
}

export interface ClosePositionResult {
  exitPrice: number
  profit: number
}

export interface VerifyConnectionResult {
  ok: boolean
  accountNumber?: string
  balance?: number
  equity?: number
  currency?: string
  error?: string
}

export interface Mt5Adapter {
  provisionAccount(input: ProvisionInput): Promise<{ accountId: string }>
  verifyConnection(accountId: string): Promise<VerifyConnectionResult>
  getAccountInfo(accountId: string): Promise<AccountInfo>
  getSymbolSpec(accountId: string, symbol: string): Promise<SymbolSpec>
  getSymbols(accountId: string): Promise<string[]>
  getPrice(accountId: string, symbol: string): Promise<PriceQuote>
  openMarket(accountId: string, request: OpenMarketRequest): Promise<OpenMarketResult>
  modifyPosition(accountId: string, ticket: string, request: ModifyPositionRequest): Promise<void>
  closePosition(accountId: string, ticket: string): Promise<ClosePositionResult>
  /**
   * Realised economics of a ticket that is no longer open. Used by the
   * reconcile cron to repair a CLOSE event the webhook never received.
   */
  getClosedPositionResult(accountId: string, ticket: string): Promise<ClosePositionResult | null>
  getOpenPositions(accountId: string): Promise<Position[]>
  deprovisionAccount(accountId: string): Promise<void>
}

/** Errors that must never be retried (the broker said "no"). */
export class BrokerRejectionError extends Error {
  readonly code: string
  constructor(message: string, code = 'BROKER_REJECTION') {
    super(message)
    this.name = 'BrokerRejectionError'
    this.code = code
  }
}

/** Errors that are safe to retry with backoff. */
export class TransientBrokerError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'TransientBrokerError'
  }
}

export class InvalidCredentialsError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'InvalidCredentialsError'
  }
}

export class InvestorPasswordError extends Error {
  constructor(message = 'This looks like an investor (read-only) password. Please use the master trading password so trades can be mirrored.') {
    super(message)
    this.name = 'InvestorPasswordError'
  }
}

export class AccountNotConnectedError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'AccountNotConnectedError'
  }
}

/**
 * Deterministic client id for a (signal, account) pair.
 * MetaApi limits clientId to 26 characters, so we use a short hash.
 */
export function buildClientId(signalId: string, accountId: string): string {
  // FNV-1a 64-bit-ish over signal+account, hex encoded, truncated to 22 chars.
  let h1 = 0x811c9dc5
  let h2 = 0xc2b2ae35
  const source = `${signalId}:${accountId}`
  for (let i = 0; i < source.length; i += 1) {
    const code = source.charCodeAt(i)
    h1 = Math.imul(h1 ^ code, 0x01000193) >>> 0
    h2 = Math.imul(h2 ^ (code + i), 0x85ebca6b) >>> 0
  }
  const hex = `${h1.toString(16).padStart(8, '0')}${h2.toString(16).padStart(8, '0')}`
  return `gp_${hex}`.slice(0, 26)
}
