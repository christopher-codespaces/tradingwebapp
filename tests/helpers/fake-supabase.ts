import { randomUUID } from 'node:crypto'

/**
 * Minimal in-memory PostgREST look-alike for the query chains the fan-out uses.
 *
 * This is test infrastructure, not a production shim: it implements exactly the
 * surface exercised by `enqueueSignal` / `processSignal`, including the unique
 * constraints that make delivery idempotent (master_signals.signal_id and
 * signal_deliveries(signal_id, account_id)).
 */

export type Row = Record<string, unknown>

type Result = { data: Row | Row[] | null; error: { message: string; code?: string } | null; count?: number }

const UNIQUE_CONSTRAINTS: Record<string, string[][]> = {
  master_signals: [['signal_id']],
  signal_deliveries: [['signal_id', 'account_id']],
  daily_stats: [['account_id', 'trade_date']],
  subscriptions: [['user_id']],
  trades: [],
  mt5_accounts: [['user_id', 'login', 'broker_server']],
}

export interface FakeTables {
  profiles: Row[]
  subscriptions: Row[]
  mt5_accounts: Row[]
  risk_settings: Row[]
  master_signals: Row[]
  signal_deliveries: Row[]
  trades: Row[]
  daily_stats: Row[]
  master_stats: Row[]
  master_trades: Row[]
  system_flags: Row[]
  webhook_logs: Row[]
  audit_log: Row[]
  processed_billing_events: Row[]
  mt5_accounts_safe: Row[]
}

export class FakeDb {
  tables: FakeTables = {
    profiles: [],
    subscriptions: [],
    mt5_accounts: [],
    risk_settings: [],
    master_signals: [],
    signal_deliveries: [],
    trades: [],
    daily_stats: [],
    master_stats: [],
    master_trades: [],
    system_flags: [],
    webhook_logs: [],
    audit_log: [],
    processed_billing_events: [],
    mt5_accounts_safe: [],
  }

  from(table: string): Query {
    const tables = this.tables as unknown as Record<string, Row[]>
    if (!tables[table]) tables[table] = []
    return new Query(this, table)
  }

  rows(table: string): Row[] {
    const tables = this.tables as unknown as Record<string, Row[]>
    return tables[table] ?? []
  }
}

class Query implements PromiseLike<Result> {
  private filters: Array<(row: Row) => boolean> = []
  private orderBy: Array<{ column: string; ascending: boolean }> = []
  private limitCount: number | null = null
  private mode: 'select' | 'insert' | 'update' | 'upsert' = 'select'
  private payload: Row | Row[] | null = null
  private conflictColumns: string[] = []
  private ignoreDuplicates = false
  private singleMode: 'none' | 'maybe' | 'strict' = 'none'
  private wantsWriteResult = false

  constructor(
    private readonly db: FakeDb,
    private readonly table: string,
  ) {}

  select(_columns?: string): this {
    this.wantsWriteResult = true
    return this
  }

  insert(payload: Row | Row[]): this {
    this.mode = 'insert'
    this.payload = payload
    return this
  }

  update(payload: Row): this {
    this.mode = 'update'
    this.payload = payload
    return this
  }

  upsert(payload: Row | Row[], options?: { onConflict?: string; ignoreDuplicates?: boolean }): this {
    this.mode = 'upsert'
    this.payload = payload
    this.conflictColumns = (options?.onConflict ?? '').split(',').filter(Boolean)
    this.ignoreDuplicates = options?.ignoreDuplicates ?? false
    return this
  }

  eq(column: string, value: unknown): this {
    this.filters.push((row) => row[column] === value)
    return this
  }

  in(column: string, values: unknown[]): this {
    this.filters.push((row) => values.includes(row[column]))
    return this
  }

  gte(column: string, value: unknown): this {
    this.filters.push((row) => String(row[column] ?? '') >= String(value))
    return this
  }

  lt(column: string, value: unknown): this {
    this.filters.push((row) => String(row[column] ?? '') < String(value))
    return this
  }

  order(column: string, options?: { ascending?: boolean }): this {
    this.orderBy.push({ column, ascending: options?.ascending ?? true })
    return this
  }

  limit(count: number): this {
    this.limitCount = count
    return this
  }

  maybeSingle(): this {
    this.singleMode = 'maybe'
    return this
  }

  single(): this {
    this.singleMode = 'strict'
    return this
  }

  then<TResult1 = Result, TResult2 = never>(
    onfulfilled?: ((value: Result) => TResult1 | PromiseLike<TResult1>) | null,
    onrejected?: ((reason: unknown) => TResult2 | PromiseLike<TResult2>) | null,
  ): Promise<TResult1 | TResult2> {
    try {
      return Promise.resolve(this.execute()).then(onfulfilled, onrejected)
    } catch (error) {
      return Promise.reject(error).then(onfulfilled, onrejected)
    }
  }

  private matches(row: Row): boolean {
    return this.filters.every((filter) => filter(row))
  }

  private uniqueViolation(candidate: Row, ignoreId?: string): boolean {
    const constraints = UNIQUE_CONSTRAINTS[this.table] ?? []
    const rows = this.db.rows(this.table)
    return constraints.some((columns) =>
      rows.some(
        (row) =>
          row.id !== ignoreId &&
          row !== candidate &&
          columns.every((column) => row[column] === candidate[column] && row[column] !== undefined),
      ),
    )
  }

  private withDefaults(row: Row): Row {
    const now = new Date().toISOString()
    return {
      id: typeof row.id === 'string' ? row.id : randomUUID(),
      created_at: row.created_at ?? now,
      updated_at: row.updated_at ?? now,
      ...row,
    }
  }

  private execute(): Result {
    const rows = this.db.rows(this.table)

    if (this.mode === 'insert') {
      const payload = Array.isArray(this.payload) ? this.payload : [this.payload ?? {}]
      const inserted: Row[] = []

      for (const item of payload) {
        const candidate = this.withDefaults({ ...item })
        if (this.uniqueViolation(candidate)) {
          return {
            data: null,
            error: { message: 'duplicate key value violates unique constraint', code: '23505' },
          }
        }
        rows.push(candidate)
        inserted.push(candidate)
      }

      return { data: this.singleMode === 'none' ? null : pickShape(inserted, this.singleMode), error: null }
    }

    if (this.mode === 'upsert') {
      const payload = Array.isArray(this.payload) ? this.payload : [this.payload ?? {}]
      const written: Row[] = []

      for (const item of payload) {
        const conflictKeys =
          this.conflictColumns.length > 0
            ? this.conflictColumns
            : (UNIQUE_CONSTRAINTS[this.table]?.[0] ?? ['id'])

        const existing = rows.find((row) =>
          conflictKeys.every((column) => row[column] === item[column]),
        )

        if (existing) {
          if (this.ignoreDuplicates) continue
          Object.assign(existing, item, { updated_at: new Date().toISOString() })
          written.push(existing)
          continue
        }

        const candidate = this.withDefaults({ ...item })
        if (this.uniqueViolation(candidate)) {
          return {
            data: null,
            error: { message: 'duplicate key value violates unique constraint', code: '23505' },
          }
        }
        rows.push(candidate)
        written.push(candidate)
      }

      return { data: this.singleMode === 'none' ? null : pickShape(written, this.singleMode), error: null }
    }

    if (this.mode === 'update') {
      const targets = rows.filter((row) => this.matches(row))
      for (const target of targets) {
        Object.assign(target, this.payload ?? {}, { updated_at: new Date().toISOString() })
      }
      return {
        data: this.wantsWriteResult ? pickShape(targets, this.singleMode) : null,
        error: null,
      }
    }

    let matched = rows.filter((row) => this.matches(row))

    for (const order of [...this.orderBy].reverse()) {
      matched = [...matched].sort((a, b) => {
        const left = String(a[order.column] ?? '')
        const right = String(b[order.column] ?? '')
        return order.ascending ? left.localeCompare(right) : right.localeCompare(left)
      })
    }

    if (this.limitCount !== null) matched = matched.slice(0, this.limitCount)

    if (this.singleMode === 'none') return { data: matched, error: null }

    if (matched.length === 0) {
      if (this.singleMode === 'maybe') return { data: null, error: null }
      return { data: null, error: { message: 'No rows found' } }
    }

    return { data: matched[0] ?? null, error: null }
  }
}

function pickShape(rows: Row[], mode: 'none' | 'maybe' | 'strict'): Row | Row[] | null {
  if (mode === 'none') return rows
  return rows[0] ?? null
}
