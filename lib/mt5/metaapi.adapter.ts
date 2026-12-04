import MetaApi from 'metaapi.cloud-sdk'
import { logger } from '@/lib/logging'
import {
  AccountNotConnectedError,
  BrokerRejectionError,
  InvalidCredentialsError,
  InvestorPasswordError,
  TransientBrokerError,
  type AccountInfo,
  type ClosePositionResult,
  type ModifyPositionRequest,
  type Mt5Adapter,
  type OpenMarketRequest,
  type OpenMarketResult,
  type Position,
  type PriceQuote,
  type ProvisionInput,
  type SymbolSpec,
  type VerifyConnectionResult,
} from './adapter'
import { getEnv } from '@/lib/env'

/**
 * Structural typings for the subset of `metaapi.cloud-sdk` we use.
 *
 * The SDK ships hand-written d.ts files whose shapes drift between releases;
 * by declaring the exact surface we depend on (and casting once at the SDK
 * boundary) our own code stays strict and the blast radius of an SDK upgrade is
 * this single file.
 */
interface SdkDeal {
  price: number
  profit: number
  commission: number
  swap: number
}

interface SdkPosition {
  id: number
  type: string
  symbol: string
  openPrice: number
  currentPrice: number
  stopLoss?: number
  takeProfit?: number
  volume: number
  profit: number
  clientId?: string
  magic: number
}

interface SdkSymbolSpecification {
  symbol: string
  tickSize: number
  minVolume: number
  maxVolume: number
  volumeStep: number
  contractSize: number
  digits: number
  stopsLevel: number
}

interface SdkSymbolPrice {
  symbol: string
  bid: number
  ask: number
  profitTickValue: number
  lossTickValue: number
}

interface SdkTradeResponse {
  orderId?: string
  positionId?: string
  message?: string
  stringCode?: string
  numericCode?: number
}

interface SdkAccountInformation {
  currency: string
  balance: number
  equity: number
  tradeAllowed: boolean
}

interface SdkRpcConnection {
  connect(): Promise<void>
  close(): Promise<void>
  waitSynchronized(timeoutInSeconds?: number): Promise<void>
  getAccountInformation(): Promise<SdkAccountInformation>
  getPositions(): Promise<SdkPosition[]>
  getSymbols(): Promise<string[]>
  getSymbolSpecification(symbol: string): Promise<SdkSymbolSpecification>
  getSymbolPrice(symbol: string, keepSubscription: boolean): Promise<SdkSymbolPrice>
  createMarketBuyOrder(
    symbol: string,
    volume: number,
    stopLoss?: number,
    takeProfit?: number,
    options?: { clientId?: string; comment?: string },
  ): Promise<SdkTradeResponse>
  createMarketSellOrder(
    symbol: string,
    volume: number,
    stopLoss?: number,
    takeProfit?: number,
    options?: { clientId?: string; comment?: string },
  ): Promise<SdkTradeResponse>
  modifyPosition(
    positionId: string,
    stopLoss?: number,
    takeProfit?: number,
  ): Promise<SdkTradeResponse>
  closePosition(positionId: string, options: Record<string, never>): Promise<SdkTradeResponse>
  getDealsByPosition(positionId: string): Promise<{ deals: SdkDeal[] }>
}

interface SdkAccount {
  id: string
  login: string
  state: string
  connectionStatus: string
  deploy(): Promise<void>
  remove(): Promise<void>
  waitConnected(timeoutInSeconds?: number): Promise<void>
  getRPCConnection(): SdkRpcConnection
}

interface SdkMetaApi {
  metatraderAccountApi: {
    createAccount(dto: {
      login: string
      password: string
      server: string
      name: string
      platform: 'mt5'
      type: 'cloud-g2' | 'cloud-g1'
      magic: number
      reliability: 'regular' | 'high'
      region?: string
      tags?: string[]
      metadata?: Record<string, string>
    }): Promise<SdkAccount>
    getAccount(accountId: string): Promise<SdkAccount>
  }
}

const DEFINITIVE_ERROR_NAMES = new Set([
  'TradeError',
  'ValidationError',
  'NotFoundError',
  'NoAccessError',
  'ConflictError',
])

const TRANSIENT_ERROR_NAMES = new Set([
  'TimeoutError',
  'TooManyRequestsError',
  'InternalServerError',
  'NotConnectedError',
  'NotSynchronizedError',
])

function messageOf(error: unknown): string {
  if (error instanceof Error) return error.message
  if (typeof error === 'string') return error
  return 'Unknown broker error'
}

/**
 * Translate an SDK error into one of our domain errors.
 * Never includes the MT5 password in the message (SDK errors do not contain it,
 * and we additionally strip anything that looks like a password assignment).
 */
function toDomainError(error: unknown): Error {
  const message = messageOf(error).replace(/password\s*[:=]\s*\S+/gi, 'password=[REDACTED]')
  const name = error instanceof Error ? error.name : ''

  if (DEFINITIVE_ERROR_NAMES.has(name)) {
    if (/investor|read.?only|trade.?disabled|not allowed to trade/i.test(message)) {
      return new InvestorPasswordError()
    }
    return new BrokerRejectionError(message, name)
  }
  if (/invalid.*(login|password|account)|authentication failed|auth failed/i.test(message)) {
    return new InvalidCredentialsError(
      'The broker rejected these credentials. Check the login, trading password and server name.',
    )
  }
  if (TRANSIENT_ERROR_NAMES.has(name) || /timeout|timed out|socket hang up|ECONNRESET|EAI_AGAIN|ETIMEDOUT|502|503|504/i.test(message)) {
    return new TransientBrokerError(message)
  }
  return new BrokerRejectionError(message, name || 'UNKNOWN')
}

async function withRetry<T>(operation: () => Promise<T>, label: string, attempts = 3): Promise<T> {
  let lastError: Error = new TransientBrokerError(`${label} failed`)
  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    try {
      return await operation()
    } catch (error) {
      const domainError = toDomainError(error)
      if (!(domainError instanceof TransientBrokerError) || attempt === attempts) {
        throw domainError
      }
      lastError = domainError
      const backoffMs = 250 * 2 ** (attempt - 1)
      logger.warn({ label, attempt, backoffMs, error: domainError.message }, 'mt5 transient error, retrying')
      await new Promise((resolve) => setTimeout(resolve, backoffMs))
    }
  }
  throw lastError
}

function normaliseSide(type: string): 'BUY' | 'SELL' {
  const upper = type.toUpperCase()
  return upper.includes('SELL') ? 'SELL' : 'BUY'
}

export class MetaApiAdapter implements Mt5Adapter {
  private readonly api: SdkMetaApi
  private readonly magic: number
  private readonly deployTimeoutSeconds: number
  private readonly syncTimeoutSeconds: number
  private readonly connections = new Map<string, SdkRpcConnection>()

  constructor(token: string, options: { magic: number; region?: string; provisionTimeoutMs?: number }) {
    this.api = new MetaApi(token) as unknown as SdkMetaApi
    this.magic = options.magic
    this.deployTimeoutSeconds = Math.max(30, Math.floor((options.provisionTimeoutMs ?? 180_000) / 1000))
    this.syncTimeoutSeconds = 60
  }

  private async getAccount(accountId: string): Promise<SdkAccount> {
    return withRetry(() => this.api.metatraderAccountApi.getAccount(accountId), 'getAccount')
  }

  private async getConnection(accountId: string): Promise<SdkRpcConnection> {
    const cached = this.connections.get(accountId)
    if (cached) return cached

    const account = await this.getAccount(accountId)
    const connection = account.getRPCConnection()

    try {
      await withRetry(() => connection.connect(), 'connect')
      await withRetry(() => connection.waitSynchronized(this.syncTimeoutSeconds), 'waitSynchronized')
    } catch (error) {
      this.connections.delete(accountId)
      const domainError = toDomainError(error)
      if (domainError instanceof InvalidCredentialsError) throw domainError
      throw new AccountNotConnectedError(
        `Account ${accountId} is not reachable: ${domainError.message}`,
      )
    }

    this.connections.set(accountId, connection)
    return connection
  }

  private dropConnection(accountId: string): void {
    const connection = this.connections.get(accountId)
    this.connections.delete(accountId)
    if (connection) {
      void connection.close().catch(() => undefined)
    }
  }

  async provisionAccount(input: ProvisionInput): Promise<{ accountId: string }> {
    const env = getEnv()

    let account: SdkAccount
    try {
      account = await this.api.metatraderAccountApi.createAccount({
        login: input.login,
        password: input.password,
        server: input.server,
        name: input.accountName,
        platform: 'mt5',
        type: 'cloud-g2',
        magic: this.magic,
        reliability: 'high',
        region: env.METAAPI_REGION,
        tags: ['goldpulse-cloud'],
        metadata: { managedBy: 'goldpulse-cloud' },
      })
    } catch (error) {
      throw toDomainError(error)
    }

    try {
      await account.deploy()
      await account.waitConnected(this.deployTimeoutSeconds)

      // An investor password connects but cannot trade. Detect it here rather
      // than at the first signal, and clean up the wasted provisioning slot.
      const connection = account.getRPCConnection()
      await connection.connect()
      await connection.waitSynchronized(this.syncTimeoutSeconds)
      const info = await connection.getAccountInformation()
      if (!info.tradeAllowed) {
        await account.remove().catch(() => undefined)
        throw new InvestorPasswordError()
      }
      this.connections.set(account.id, connection)
      return { accountId: account.id }
    } catch (error) {
      if (error instanceof InvestorPasswordError) throw error
      await account.remove().catch(() => undefined)
      throw toDomainError(error)
    }
  }

  async verifyConnection(accountId: string): Promise<VerifyConnectionResult> {
    try {
      const account = await this.getAccount(accountId)
      if (account.state !== 'DEPLOYED' || account.connectionStatus !== 'CONNECTED') {
        await account.deploy()
        await account.waitConnected(this.deployTimeoutSeconds)
      }
      const connection = await this.getConnection(accountId)
      const info = await connection.getAccountInformation()
      if (!info.tradeAllowed) {
        return {
          ok: false,
          accountNumber: account.login,
          error: 'Trading is disabled for this login (investor password).',
        }
      }
      return {
        ok: true,
        accountNumber: account.login,
        balance: info.balance,
        equity: info.equity,
        currency: info.currency,
      }
    } catch (error) {
      return { ok: false, error: toDomainError(error).message }
    }
  }

  async getAccountInfo(accountId: string): Promise<AccountInfo> {
    const connection = await this.getConnection(accountId)
    const info = await withRetry(() => connection.getAccountInformation(), 'getAccountInformation')
    return {
      balance: info.balance,
      equity: info.equity,
      floatingPnl: Number((info.equity - info.balance).toFixed(2)),
      currency: info.currency,
      tradeAllowed: info.tradeAllowed,
    }
  }

  async getSymbolSpec(accountId: string, symbol: string): Promise<SymbolSpec> {
    const connection = await this.getConnection(accountId)
    const [spec, price] = await Promise.all([
      withRetry(() => connection.getSymbolSpecification(symbol), 'getSymbolSpecification'),
      withRetry(() => connection.getSymbolPrice(symbol, true), 'getSymbolPrice'),
    ])

    const tickValue = price.lossTickValue > 0 ? price.lossTickValue : price.profitTickValue
    if (!(tickValue > 0)) {
      throw new BrokerRejectionError(
        `Broker returned no tick value for ${symbol}; cannot size positions safely.`,
        'NO_TICK_VALUE',
      )
    }

    return {
      symbol: spec.symbol,
      tickSize: spec.tickSize,
      tickValue,
      contractSize: spec.contractSize,
      minLot: spec.minVolume > 0 ? spec.minVolume : 0.01,
      maxLot: spec.maxVolume > 0 ? spec.maxVolume : 100,
      lotStep: spec.volumeStep > 0 ? spec.volumeStep : 0.01,
      digits: spec.digits,
      stopsLevel: spec.stopsLevel ?? 0,
    }
  }

  async getSymbols(accountId: string): Promise<string[]> {
    const connection = await this.getConnection(accountId)
    return withRetry(() => connection.getSymbols(), 'getSymbols')
  }

  async getPrice(accountId: string, symbol: string): Promise<PriceQuote> {
    const connection = await this.getConnection(accountId)
    const [price, spec] = await Promise.all([
      withRetry(() => connection.getSymbolPrice(symbol, true), 'getSymbolPrice'),
      withRetry(() => connection.getSymbolSpecification(symbol), 'getSymbolSpecification'),
    ])
    const spread = Math.abs(price.ask - price.bid)
    return {
      bid: price.bid,
      ask: price.ask,
      spreadPoints: spec.tickSize > 0 ? Math.round(spread / spec.tickSize) : 0,
    }
  }

  async openMarket(accountId: string, request: OpenMarketRequest): Promise<OpenMarketResult> {
    const connection = await this.getConnection(accountId)

    const response = await withRetry(async () => {
      if (request.side === 'BUY') {
        return connection.createMarketBuyOrder(
          request.symbol,
          request.lots,
          request.stopLoss,
          request.takeProfit,
          { clientId: request.clientId, comment: request.comment ?? 'GoldPulse Cloud' },
        )
      }
      return connection.createMarketSellOrder(
        request.symbol,
        request.lots,
        request.stopLoss,
        request.takeProfit,
        { clientId: request.clientId, comment: request.comment ?? 'GoldPulse Cloud' },
      )
    }, 'openMarket')

    const ticket = response.positionId || response.orderId
    if (!ticket) {
      throw new BrokerRejectionError(
        `Broker accepted the order but returned no ticket: ${response.message ?? response.stringCode ?? 'unknown'}`,
        response.stringCode ?? 'NO_TICKET',
      )
    }

    // Resolve the actual fill rather than trusting the pre-trade quote.
    let price: number
    try {
      const positions = await connection.getPositions()
      const match = positions.find(
        (position) => String(position.id) === ticket || position.clientId === request.clientId,
      )
      if (match) {
        price = match.openPrice
      } else {
        const quote = await connection.getSymbolPrice(request.symbol, true)
        price = request.side === 'BUY' ? quote.ask : quote.bid
      }
    } catch {
      const quote = await connection.getSymbolPrice(request.symbol, true)
      price = request.side === 'BUY' ? quote.ask : quote.bid
    }

    return { ticket, price }
  }

  async modifyPosition(
    accountId: string,
    ticket: string,
    request: ModifyPositionRequest,
  ): Promise<void> {
    const connection = await this.getConnection(accountId)
    try {
      await withRetry(
        () => connection.modifyPosition(ticket, request.stopLoss, request.takeProfit),
        'modifyPosition',
      )
    } catch (error) {
      // A closed position (raced by the master) is not a transient failure.
      const message = messageOf(error)
      if (/not found|POSITION_NOT_FOUND|no such position/i.test(message)) {
        throw new BrokerRejectionError('Position no longer exists on the slave account', 'POSITION_NOT_FOUND')
      }
      throw toDomainError(error)
    }
  }

  async closePosition(accountId: string, ticket: string): Promise<ClosePositionResult> {
    const connection = await this.getConnection(accountId)

    let snapshot: { price: number; profit: number } | null = null
    try {
      const positions = await connection.getPositions()
      const match = positions.find((position) => String(position.id) === ticket)
      if (match) snapshot = { price: match.currentPrice, profit: match.profit }
    } catch {
      snapshot = null
    }

    await withRetry(() => connection.closePosition(ticket, {}), 'closePosition')

    // Prefer realised deal economics; fall back to the pre-close snapshot.
    try {
      const history = await connection.getDealsByPosition(ticket)
      const deals = history.deals ?? []
      if (deals.length > 0) {
        const net = deals.reduce(
          (total, deal) => total + deal.profit + deal.commission + deal.swap,
          0,
        )
        const last = deals[deals.length - 1]
        return {
          exitPrice: last ? last.price : (snapshot?.price ?? 0),
          profit: Number(net.toFixed(2)),
        }
      }
    } catch {
      // History can lag a few seconds behind the close; the snapshot is close enough.
    }

    return { exitPrice: snapshot?.price ?? 0, profit: snapshot?.profit ?? 0 }
  }

  async getOpenPositions(accountId: string): Promise<Position[]> {
    const connection = await this.getConnection(accountId)
    const positions = await withRetry(() => connection.getPositions(), 'getPositions')
    return positions.map((position) => ({
      ticket: String(position.id),
      symbol: position.symbol,
      side: normaliseSide(position.type),
      lots: position.volume,
      openPrice: position.openPrice,
      currentPrice: position.currentPrice,
      stopLoss: position.stopLoss ?? null,
      takeProfit: position.takeProfit ?? null,
      profit: position.profit,
      clientId: position.clientId ?? null,
      magic: position.magic,
    }))
  }

  async getClosedPositionResult(
    accountId: string,
    ticket: string,
  ): Promise<ClosePositionResult | null> {
    const connection = await this.getConnection(accountId)
    try {
      const history = await connection.getDealsByPosition(ticket)
      const deals = history.deals ?? []
      if (deals.length === 0) return null
      const net = deals.reduce(
        (total, deal) => total + deal.profit + deal.commission + deal.swap,
        0,
      )
      const last = deals[deals.length - 1]
      return { exitPrice: last ? last.price : 0, profit: Number(net.toFixed(2)) }
    } catch {
      return null
    }
  }

  async deprovisionAccount(accountId: string): Promise<void> {
    this.dropConnection(accountId)
    const account = await this.getAccount(accountId)
    await account.remove()
  }
}

let adapterInstance: MetaApiAdapter | null = null
let injectedAdapter: Mt5Adapter | null = null

/** Lazily created singleton so builds without a token still succeed. */
export function getMt5Adapter(): Mt5Adapter {
  if (injectedAdapter) return injectedAdapter
  if (adapterInstance) return adapterInstance
  const env = getEnv()
  if (!env.METAAPI_TOKEN) {
    throw new Error('METAAPI_TOKEN is not configured. MT5 execution is unavailable.')
  }
  adapterInstance = new MetaApiAdapter(env.METAAPI_TOKEN, {
    magic: env.METAAPI_MAGIC,
    region: env.METAAPI_REGION,
    provisionTimeoutMs: env.MT5_PROVISION_TIMEOUT_MS,
  })
  return adapterInstance
}

/** Test seam. */
export function __setMt5AdapterForTests(adapter: Mt5Adapter | null): void {
  injectedAdapter = adapter
}
