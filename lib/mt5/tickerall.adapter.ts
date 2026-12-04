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

const DEFAULT_BASE_URL = 'https://api.tickerall.com'

interface TickerAllSessionResponse {
  accountId: string
  isDemo?: boolean
  status?: string
  expiresAt?: string
}

interface TickerAllAccountMoney {
  name?: string
  accountType?: string
  group?: string
  leverage?: number
  balance?: number
  currency?: string
  equity?: number
  margin?: number
  freeMargin?: number
  marginLevel?: number
  credit?: number | null
  isCent?: boolean | null
  cent?: { baseCurrency?: string; unitsPerBase?: number } | null
  serverTimeOffsetSeconds?: number | null
}

interface TickerAllPosition {
  ticket: number | string
  symbol: string
  side: string
  volume: number
  entryPrice: number
  stopLoss?: number
  takeProfit?: number
  currentPrice?: number
  profit?: number
  swap?: number
  commission?: number
  comment?: string
  magic?: number
  openTime?: string | null
  brokerOpenTime?: string | null
}

interface TickerAllAccountDetail {
  id: string
  broker?: string
  server?: string
  accountNumber?: string
  isDemo?: boolean
  credentialRejectedAt?: string | null
  status?: string
  readOnly?: boolean | null
  account?: TickerAllAccountMoney
  positions?: TickerAllPosition[]
}

interface TickerAllSpec {
  name: string
  volumeMin: number
  volumeMax: number
  volumeStep: number
  specSource?: string
  digits: number
  point: number
  tickSize: number
  contractSize: number
  tickValue: number
  tickValueAccount?: number | null
  tickValueCurrency?: { code?: string; source?: string } | null
  stopLevel?: number
  freezeLevel?: number
  baseCurrency?: string
  profitCurrency?: string
  marginCurrency?: string
}

interface TickerAllQuote {
  symbol: string
  bid: number | null
  ask: number | null
}

interface TickerAllHistoryTrade {
  ticket: string | number
  symbol: string
  side: string
  volume: number
  openPrice: number
  closePrice: number
  openTime?: string | null
  closeTime?: string | null
  profit: number
  swap?: number
  commission?: number
  stopLoss?: number
  takeProfit?: number
  closeTicket?: string | number | null
  complete?: boolean
}

interface TickerAllListAccount {
  id: string
  server?: string
  accountNumber?: string
  readOnly?: boolean | null
  hot?: boolean
  status?: string
}

interface CachedCredentials {
  server: string
  login: string
  password: string
}

export class TickerAllAdapter implements Mt5Adapter {
  private readonly token: string
  private readonly baseUrl: string
  private readonly magic: number
  private readonly passwordCache = new Map<string, CachedCredentials>()

  constructor(token: string, options: { magic: number; baseUrl?: string }) {
    this.token = token
    this.baseUrl = (options.baseUrl || getEnv().TICKERALL_BASE_URL || DEFAULT_BASE_URL).replace(/\/+$/, '')
    this.magic = options.magic
  }

  private authHeaders(extra?: Record<string, string>): Record<string, string> {
    return {
      Authorization: `Bearer ${this.token}`,
      ...extra,
    }
  }

  private async parseError(response: Response): Promise<{ code: string; message: string }> {
    let code = ''
    let message = response.statusText || `HTTP ${response.status}`
    try {
      const text = await response.text()
      if (text) {
        const json = JSON.parse(text) as Record<string, unknown>
        if (typeof json.code === 'string') code = json.code
        if (typeof json.errorCode === 'string') code = code || json.errorCode
        if (typeof json.message === 'string') message = json.message
        else if (typeof json.error === 'string') message = json.error
        else if (typeof json.detail === 'string') message = json.detail
      }
    } catch {
      // keep statusText fallback
    }
    return { code, message }
  }

  private toDomainError(status: number, code: string, message: string): Error {
    const lower = message.toLowerCase()
    if (status === 401) {
      return new InvalidCredentialsError(
        'The broker rejected these credentials. Check the login, trading password and server name.',
      )
    }
    if (status === 409) {
      if (code === 'BROKER_READ_ONLY' || /read.?only|investor/i.test(message)) {
        return new InvestorPasswordError()
      }
      if (code === 'BROKER_ACCOUNT_NOT_HOT' || /not.?hot|not connected|offline/i.test(lower)) {
        return new AccountNotConnectedError(`Account is not reachable: ${message}`)
      }
      return new AccountNotConnectedError(`Account is not reachable: ${message}`)
    }
    if (status === 404) {
      if (/ticket/i.test(message) || /position/i.test(message)) {
        return new BrokerRejectionError('Position no longer exists on the slave account', 'POSITION_NOT_FOUND')
      }
      return new BrokerRejectionError(message, code || 'NOT_FOUND')
    }
    if (status === 422) {
      if (/investor|read.?only|trade.?disabled|not allowed to trade/i.test(message)) {
        return new InvestorPasswordError()
      }
      return new BrokerRejectionError(message, code || 'BROKER_REJECTION')
    }
    if (status === 429) return new TransientBrokerError(message)
    if (status >= 500) return new TransientBrokerError(message)
    return new BrokerRejectionError(message, code || `HTTP_${status}`)
  }

  private async request<T>(
    method: string,
    path: string,
    body?: unknown,
    extraHeaders?: Record<string, string>,
    accountIdForHotRetry?: string,
  ): Promise<T> {
    const url = `${this.baseUrl}${path}`
    const headers: Record<string, string> = this.authHeaders(extraHeaders)
    if (body !== undefined) headers['Content-Type'] = 'application/json'

    const doFetch = async (): Promise<Response> => {
      return fetch(url, {
        method,
        headers,
        body: body !== undefined ? JSON.stringify(body) : undefined,
      })
    }

    let response = await doFetch()
    if (!response.ok) {
      const { code, message } = await this.parseError(response)
      // Attempt a warm-up retry if the account cooled down and we have creds.
      if (
        response.status === 409 &&
        (code === 'BROKER_ACCOUNT_NOT_HOT' || /not.?hot/i.test(code + message)) &&
        accountIdForHotRetry &&
        this.passwordCache.has(accountIdForHotRetry)
      ) {
        const creds = this.passwordCache.get(accountIdForHotRetry)!
        try {
          await this.request<TickerAllSessionResponse>('POST', '/v1/sessions', {
            broker: 'mt5',
            server: creds.server,
            account: /^\d+$/.test(creds.login) ? Number(creds.login) : creds.login,
            password: creds.password,
          })
          response = await doFetch()
          if (response.ok) {
            const text = await response.text()
            if (!text) return undefined as T
            return JSON.parse(text) as T
          }
          const retryErr = await this.parseError(response)
          throw this.toDomainError(response.status, retryErr.code, retryErr.message)
        } catch (error) {
          if (error instanceof Error && error.name !== 'TypeError') {
            throw error
          }
          throw new AccountNotConnectedError(`Account ${accountIdForHotRetry} is not reachable`)
        }
      }
      throw this.toDomainError(response.status, code, message)
    }

    if (response.status === 204) return undefined as T
    const text = await response.text()
    if (!text) return undefined as T
    return JSON.parse(text) as T
  }

  private async getAccountDetail(accountId: string): Promise<TickerAllAccountDetail> {
    return this.request<TickerAllAccountDetail>('GET', `/v1/accounts/${encodeURIComponent(accountId)}`, undefined, undefined, accountId)
  }

  private async isReadOnly(accountId: string): Promise<boolean | null> {
    try {
      const list = await this.request<TickerAllListAccount[]>('GET', '/v1/accounts')
      const row = Array.isArray(list) ? list.find((a) => a.id === accountId) : undefined
      if (row && typeof row.readOnly === 'boolean') return row.readOnly
    } catch {
      // fall through
    }
    try {
      const detail = await this.getAccountDetail(accountId)
      if (typeof detail.readOnly === 'boolean') return detail.readOnly
    } catch {
      // ignore
    }
    return null
  }

  async provisionAccount(input: ProvisionInput): Promise<{ accountId: string }> {
    const last4 = input.login.slice(-4)

    // Reuse an existing registration for this login on the same server/key
    // instead of creating a duplicate. TickerAll holds a broker login once, so
    // creating twice just returns BROKER_ACCOUNT_HELD_BY_ANOTHER_KEY.
    try {
      const list = await this.request<TickerAllListAccount[]>('GET', '/v1/accounts')
      const existing = Array.isArray(list)
        ? list.find((a) => a.server === input.server && (a.accountNumber ?? '').endsWith(last4))
        : undefined
      if (existing?.id) {
        // Best-effort warm-up; ignore held-by-another-key errors and keep the id.
        try {
          const session = await this.request<TickerAllSessionResponse>('POST', '/v1/sessions', {
            broker: 'mt5',
            server: input.server,
            account: /^\d+$/.test(input.login) ? Number(input.login) : input.login,
            password: input.password,
          })
          if (session.accountId) {
            const reusedId = session.accountId
            this.passwordCache.set(reusedId, {
              server: input.server,
              login: input.login,
              password: input.password,
            })
            return { accountId: reusedId }
          }
        } catch {
          // fall through to reuse the listed id
        }
        this.passwordCache.set(existing.id, {
          server: input.server,
          login: input.login,
          password: input.password,
        })
        return { accountId: existing.id }
      }
    } catch {
      // ignore list failures and fall through to create
    }

    // No existing registration visible: create a new session.
    let session: TickerAllSessionResponse
    try {
      session = await this.request<TickerAllSessionResponse>('POST', '/v1/sessions', {
        broker: 'mt5',
        server: input.server,
        account: /^\d+$/.test(input.login) ? Number(input.login) : input.login,
        password: input.password,
      })
    } catch (error) {
      // If it is already linked under another (possibly isolated) key, surface
      // a clear error instead of looping.
      throw error
    }

    const accountId = session.accountId
    if (!accountId) {
      throw new BrokerRejectionError('Broker accepted the connection but returned no accountId', 'NO_ACCOUNT_ID')
    }

    this.passwordCache.set(accountId, {
      server: input.server,
      login: input.login,
      password: input.password,
    })

    // Detect investor (read-only) passwords up front, like MetaApi does.
    const readOnly = await this.isReadOnly(accountId)
    if (readOnly === true) {
      await this.deprovisionAccount(accountId).catch(() => undefined)
      this.passwordCache.delete(accountId)
      throw new InvestorPasswordError()
    }

    // Verify the account is actually online and tradeable.
    const detail = await this.getAccountDetail(accountId)
    if (detail.status && detail.status !== 'online' && detail.status !== 'connected' && detail.status !== 'CONNECTED') {
      // Not necessarily fatal; continue but the caller's verifyConnection will report.
      logger.warn({ accountId, status: detail.status }, 'tickerall account not online after provision')
    }
    if (detail.account && detail.account.currency) {
      // currency captured; nothing to do
    }

    return { accountId }
  }

  async verifyConnection(accountId: string): Promise<VerifyConnectionResult> {
    try {
      const detail = await this.getAccountDetail(accountId)
      if (!detail.account) {
        return { ok: false, error: 'Account is not reachable: no account data returned.' }
      }
      const readOnly = detail.readOnly ?? (await this.isReadOnly(accountId))
      if (readOnly === true) {
        return {
          ok: false,
          accountNumber: detail.accountNumber,
          error: 'Trading is disabled for this login (investor password).',
        }
      }
      if (detail.status && detail.status !== 'online') {
        return { ok: false, accountNumber: detail.accountNumber, error: `Account is not online (${detail.status}).` }
      }
      return {
        ok: true,
        accountNumber: detail.accountNumber,
        balance: detail.account.balance,
        equity: detail.account.equity,
        currency: detail.account.currency,
      }
    } catch (error) {
      const domain = error instanceof Error ? error : new Error(String(error))
      return { ok: false, error: domain.message }
    }
  }

  async getAccountInfo(accountId: string): Promise<AccountInfo> {
    const detail = await this.getAccountDetail(accountId)
    if (!detail.account) {
      throw new AccountNotConnectedError(`Account ${accountId} is not reachable`)
    }
    const readOnly = detail.readOnly ?? (await this.isReadOnly(accountId))
    return {
      balance: detail.account.balance ?? 0,
      equity: detail.account.equity ?? 0,
      floatingPnl: Number(((detail.account.equity ?? 0) - (detail.account.balance ?? 0)).toFixed(2)),
      currency: detail.account.currency ?? 'USD',
      tradeAllowed: readOnly !== true,
    }
  }

  async getSymbolSpec(accountId: string, symbol: string): Promise<SymbolSpec> {
    const res = await this.request<{ spec: TickerAllSpec }>(
      'GET',
      `/v1/accounts/${encodeURIComponent(accountId)}/symbols/${encodeURIComponent(symbol)}/spec`,
      undefined,
      undefined,
      accountId,
    )
    const spec = res.spec
    if (!spec) throw new BrokerRejectionError(`No spec returned for ${symbol}`, 'NO_SPEC')

    const tickValue = spec.tickValueAccount && spec.tickValueAccount > 0 ? spec.tickValueAccount : spec.tickValue
    if (!(tickValue > 0)) {
      throw new BrokerRejectionError(
        `Broker returned no tick value for ${symbol}; cannot size positions safely.`,
        'NO_TICK_VALUE',
      )
    }

    return {
      symbol: spec.name || symbol,
      tickSize: spec.tickSize > 0 ? spec.tickSize : spec.point,
      tickValue,
      contractSize: spec.contractSize > 0 ? spec.contractSize : 1,
      minLot: spec.volumeMin > 0 ? spec.volumeMin : 0.01,
      maxLot: spec.volumeMax > 0 ? spec.volumeMax : 100,
      lotStep: spec.volumeStep > 0 ? spec.volumeStep : 0.01,
      digits: spec.digits ?? 0,
      stopsLevel: spec.stopLevel ?? 0,
    }
  }

  async getSymbols(accountId: string): Promise<string[]> {
    const res = await this.request<{ symbols: string[]; watched?: string[] }>(
      'GET',
      `/v1/accounts/${encodeURIComponent(accountId)}/symbols`,
      undefined,
      undefined,
      accountId,
    )
    return Array.isArray(res.symbols) ? res.symbols : []
  }

  async getPrice(accountId: string, symbol: string): Promise<PriceQuote> {
    const [quoteRes, spec] = await Promise.all([
      this.request<TickerAllQuote>(
        'GET',
        `/v1/accounts/${encodeURIComponent(accountId)}/symbols/${encodeURIComponent(symbol)}/quote`,
        undefined,
        undefined,
        accountId,
      ),
      this.getSymbolSpec(accountId, symbol),
    ])
    const bid = quoteRes.bid ?? 0
    const ask = quoteRes.ask ?? 0
    const spread = Math.abs(ask - bid)
    return {
      bid,
      ask,
      spreadPoints: spec.tickSize > 0 ? Math.round(spread / spec.tickSize) : 0,
    }
  }

  async openMarket(accountId: string, request: OpenMarketRequest): Promise<OpenMarketResult> {
    const idempotencyKey = request.clientId || crypto.randomUUID()
    const res = await this.request<{
      ticket: number | string
      symbol: string
      side: string
      type: string
      volume: number
      price: number | null
      status: string
      timestamp?: string
    }>(
      'POST',
      `/v1/accounts/${encodeURIComponent(accountId)}/orders`,
      {
        type: 'market',
        symbol: request.symbol,
        side: request.side,
        volume: request.lots,
        stopLoss: request.stopLoss ?? 0,
        takeProfit: request.takeProfit ?? 0,
        comment: request.comment ?? 'GoldPulse Cloud',
      },
      { 'Idempotency-Key': idempotencyKey },
      accountId,
    )

    const ticket = res.ticket
    if (ticket === undefined || ticket === null) {
      throw new BrokerRejectionError(
        `Broker accepted the order but returned no ticket: ${res.status ?? 'unknown'}`,
        'NO_TICKET',
      )
    }

    // Resolve the actual fill from positions (MetaApi parity).
    let price = res.price ?? 0
    if (!price) {
      try {
        const positions = await this.getOpenPositions(accountId)
        const match = positions.find((p) => String(p.ticket) === String(ticket) || p.clientId === request.clientId)
        if (match) price = match.openPrice
      } catch {
        // fall through
      }
    }
    if (!price) {
      try {
        const quote = await this.getPrice(accountId, request.symbol)
        price = request.side === 'BUY' ? quote.ask : quote.bid
      } catch {
        price = 0
      }
    }

    return { ticket: String(ticket), price }
  }

  async modifyPosition(
    accountId: string,
    ticket: string,
    request: ModifyPositionRequest,
  ): Promise<void> {
    const body: Record<string, number> = {}
    if (request.stopLoss !== undefined) body.stopLoss = request.stopLoss
    if (request.takeProfit !== undefined) body.takeProfit = request.takeProfit

    const idempotencyKey = `modify-${ticket}-${request.stopLoss ?? 'x'}-${request.takeProfit ?? 'x'}`
    try {
      await this.request(
        'PATCH',
        `/v1/accounts/${encodeURIComponent(accountId)}/positions/${encodeURIComponent(ticket)}`,
        body,
        { 'Idempotency-Key': idempotencyKey },
        accountId,
      )
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      if (/not found|ticket_not_found|no such position/i.test(message)) {
        throw new BrokerRejectionError('Position no longer exists on the slave account', 'POSITION_NOT_FOUND')
      }
      throw error
    }
  }

  async closePosition(accountId: string, ticket: string): Promise<ClosePositionResult> {
    // Snapshot before close for fallback economics.
    let snapshot: { price: number; profit: number } | null = null
    try {
      const positions = await this.getOpenPositions(accountId)
      const match = positions.find((p) => String(p.ticket) === String(ticket))
      if (match) snapshot = { price: match.currentPrice, profit: match.profit }
    } catch {
      snapshot = null
    }

    const idempotencyKey = `close-${ticket}`
    const res = await this.request<{
      ticket: number | string
      closed: boolean
      closePrice?: number | null
      profit?: number | null
      swap?: number
      commission?: number
    }>(
      'DELETE',
      `/v1/accounts/${encodeURIComponent(accountId)}/positions/${encodeURIComponent(ticket)}`,
      undefined,
      { 'Idempotency-Key': idempotencyKey },
      accountId,
    )

    const exitPrice = res.closePrice ?? snapshot?.price ?? 0
    const profit = res.profit ?? snapshot?.profit ?? 0
    return { exitPrice, profit: Number(profit.toFixed ? profit.toFixed(2) : profit) }
  }

  async getOpenPositions(accountId: string): Promise<Position[]> {
    const detail = await this.getAccountDetail(accountId)
    const positions = detail.positions ?? []
    return positions.map((position) => ({
      ticket: String(position.ticket),
      symbol: position.symbol,
      side: position.side.toUpperCase().includes('SELL') ? 'SELL' : 'BUY',
      lots: position.volume,
      openPrice: position.entryPrice,
      currentPrice: position.currentPrice ?? position.entryPrice,
      stopLoss: position.stopLoss && position.stopLoss !== 0 ? position.stopLoss : null,
      takeProfit: position.takeProfit && position.takeProfit !== 0 ? position.takeProfit : null,
      profit: position.profit ?? 0,
      clientId: null,
      magic: position.magic ?? this.magic,
    }))
  }

  async getClosedPositionResult(accountId: string, ticket: string): Promise<ClosePositionResult | null> {
    try {
      const res = await this.request<{ trades: TickerAllHistoryTrade[] }>(
        'GET',
        `/v1/accounts/${encodeURIComponent(accountId)}/history?limit=500`,
        undefined,
        undefined,
        accountId,
      )
      const trades = Array.isArray(res.trades) ? res.trades : []
      const match = trades.find((t) => String(t.ticket) === String(ticket))
      if (!match) return null
      return { exitPrice: match.closePrice, profit: Number(match.profit.toFixed(2)) }
    } catch {
      return null
    }
  }

  async deprovisionAccount(accountId: string): Promise<void> {
    this.passwordCache.delete(accountId)
    try {
      await this.request('DELETE', `/v1/accounts/${encodeURIComponent(accountId)}`)
    } catch (error) {
      // Also attempt session disconnect; ignore failures for idempotency.
      try {
        await this.request('DELETE', `/v1/sessions/${encodeURIComponent(accountId)}`)
      } catch {
        // ignore
      }
      // Re-throw only if both failed? Keep parity with MetaApi: throw domain error.
      if (error instanceof Error) throw error
    }
  }
}

let adapterInstance: Mt5Adapter | null = null
let injectedAdapter: Mt5Adapter | null = null

export function getMt5Adapter(): Mt5Adapter {
  if (injectedAdapter) return injectedAdapter
  if (adapterInstance) return adapterInstance

  const env = getEnv()
  const provider = (env.MT5_PROVIDER || '').toLowerCase()

  // Explicit provider selection.
  if (provider === 'metaapi') {
    // Lazy require to avoid loading metaapi SDK when not used.
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { MetaApiAdapter } = require('./metaapi.adapter') as { MetaApiAdapter: new (token: string, opts: { magic: number; region?: string; provisionTimeoutMs?: number }) => Mt5Adapter }
    if (!env.METAAPI_TOKEN) throw new Error('METAAPI_TOKEN is not configured. MT5 execution is unavailable.')
    adapterInstance = new MetaApiAdapter(env.METAAPI_TOKEN, {
      magic: env.METAAPI_MAGIC,
      region: env.METAAPI_REGION,
      provisionTimeoutMs: env.MT5_PROVISION_TIMEOUT_MS,
    }) as unknown as Mt5Adapter
    return adapterInstance
  }

  if (env.TICKERALL_API_KEY) {
    adapterInstance = new TickerAllAdapter(env.TICKERALL_API_KEY, {
      magic: env.METAAPI_MAGIC,
      baseUrl: env.TICKERALL_BASE_URL,
    })
    return adapterInstance
  }

  if (env.METAAPI_TOKEN) {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { MetaApiAdapter } = require('./metaapi.adapter') as { MetaApiAdapter: new (token: string, opts: { magic: number; region?: string; provisionTimeoutMs?: number }) => Mt5Adapter }
    adapterInstance = new MetaApiAdapter(env.METAAPI_TOKEN, {
      magic: env.METAAPI_MAGIC,
      region: env.METAAPI_REGION,
      provisionTimeoutMs: env.MT5_PROVISION_TIMEOUT_MS,
    }) as unknown as Mt5Adapter
    return adapterInstance
  }

  throw new Error('No MT5 provider configured. Set TICKERALL_API_KEY (or METAAPI_TOKEN).')
}

export function __setMt5AdapterForTests(adapter: Mt5Adapter | null): void {
  injectedAdapter = adapter
}
