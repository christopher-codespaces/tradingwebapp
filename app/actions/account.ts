'use server'

import { revalidatePath } from 'next/cache'
import { z } from 'zod'
import { requireUser } from '@/lib/auth'
import { createSupabaseAdminClient } from '@/lib/supabase/server'
import { encrypt } from '@/lib/crypto/aes'
import { getEntitlements, isAdminRole } from '@/lib/billing/entitlements'
import { getMt5Adapter } from '@/lib/mt5/tickerall.adapter'
import { invalidateSymbolCache } from '@/lib/mt5/symbol-map'
import { logger } from '@/lib/logging'

export interface ActionResult {
  ok: boolean
  error?: string
  fieldErrors?: Record<string, string>
}

const saveAccountSchema = z.object({
  login: z.string().regex(/^\d{3,12}$/, 'Login must be 3-12 digits'),
  password: z.string().min(1, 'Trading password is required').max(128),
  server: z.string().min(2, 'Broker server is required').max(120),
  metaapiAccountId: z.string().min(1).max(128),
  accountNumber: z.string().max(32).optional(),
  currency: z.enum(['USD', 'ZAR']),
  riskPct: z.coerce.number().min(0.25, 'Minimum risk is 0.25%').max(1.0, 'Maximum risk is 1.0%'),
  maxTradesPerDay: z.coerce.number().int().min(1).max(3),
  dailyProfitTarget: z.coerce.number().min(0).max(1_000_000),
  dailyMaxLoss: z.coerce.number().min(0).max(1_000_000),
  symbolOverride: z.string().max(32).optional(),
})

export type SaveAccountInput = z.infer<typeof saveAccountSchema>

/** Called by the connect wizard only after /api/mt5/test-connection verified. */
export async function saveAccount(input: SaveAccountInput): Promise<ActionResult> {
  const parsed = saveAccountSchema.safeParse(input)
  if (!parsed.success) {
    const fieldErrors: Record<string, string> = {}
    for (const issue of parsed.error.issues) {
      const key = issue.path.join('.') || 'form'
      if (!fieldErrors[key]) fieldErrors[key] = issue.message
    }
    return { ok: false, error: 'Please fix the highlighted fields.', fieldErrors }
  }

  const viewer = await requireUser()
  const entitlements = getEntitlements(
    viewer.subscription ? { status: viewer.subscription.status, plan: viewer.subscription.plan } : null,
    isAdminRole(viewer.profile.role),
  )

  const admin = createSupabaseAdminClient()

  const { count } = await admin
    .from('mt5_accounts')
    .select('id', { count: 'exact', head: true })
    .eq('user_id', viewer.userId)

  // Demo/trial users can connect one account; a live plan allows its quota.
  const allowed = entitlements.liveTrading ? entitlements.maxLiveAccounts : 1
  if ((count ?? 0) >= allowed) {
    return {
      ok: false,
      error:
        allowed === 1
          ? 'Starter allows 1 live account. Upgrade to Pro to connect more.'
          : 'You have reached the account limit for your plan.',
    }
  }

  const { data: existing } = await admin
    .from('mt5_accounts')
    .select('id')
    .eq('user_id', viewer.userId)
    .eq('login', parsed.data.login)
    .eq('broker_server', parsed.data.server)
    .maybeSingle()

  if (existing) {
    return { ok: false, error: 'That account is already connected.' }
  }

  let encrypted: { ciphertext: string; iv: string; tag: string }
  try {
    encrypted = encrypt(parsed.data.password)
  } catch (error) {
    logger.error({ error: error instanceof Error ? error.message : 'unknown' }, 'encryption failed')
    return { ok: false, error: 'Server encryption is not configured. Contact support.' }
  }

  // Pull a live balance/equity snapshot so the dashboard is not stuck on "—"
  // until the reconcile cron happens to run.
  let balance: number | null = null
  let equity: number | null = null
  let floatingPnl: number | null = null
  try {
    const info = await getMt5Adapter().getAccountInfo(parsed.data.metaapiAccountId)
    balance = info.balance
    equity = info.equity
    floatingPnl = info.floatingPnl
  } catch (error) {
    logger.warn(
      { error: error instanceof Error ? error.message : 'unknown' },
      'could not fetch initial account info; balance will sync later',
    )
  }

  const { data: account, error: accountError } = await admin
    .from('mt5_accounts')
    .insert({
      user_id: viewer.userId,
      broker_server: parsed.data.server,
      login: parsed.data.login,
      account_currency: parsed.data.currency,
      metaapi_account_id: parsed.data.metaapiAccountId,
      encrypted_password: encrypted.ciphertext,
      enc_iv: encrypted.iv,
      enc_tag: encrypted.tag,
      connection_status: 'connected',
      last_verified_at: new Date().toISOString(),
      is_bot_enabled: false,
      symbol_override: parsed.data.symbolOverride?.trim() || null,
      balance,
      equity,
      floating_pnl: floatingPnl,
    })
    .select('id')
    .single()

  if (accountError || !account) {
    return { ok: false, error: accountError?.message ?? 'Could not save the account.' }
  }

  const { error: riskError } = await admin.from('risk_settings').insert({
    account_id: account.id,
    risk_per_trade_pct: parsed.data.riskPct,
    max_trades_per_day: parsed.data.maxTradesPerDay,
    daily_profit_target: parsed.data.dailyProfitTarget,
    daily_max_loss: parsed.data.dailyMaxLoss,
    currency: parsed.data.currency,
  })

  if (riskError) {
    // Roll back the account so the user is never left without risk settings.
    await admin.from('mt5_accounts').delete().eq('id', account.id)
    return { ok: false, error: `Could not save risk settings: ${riskError.message}` }
  }

  await admin.from('audit_log').insert({
    actor: `user:${viewer.userId}`,
    action: 'mt5_account.connected',
    entity: `mt5_account:${account.id}`,
    metadata: { server: parsed.data.server, login: parsed.data.login, currency: parsed.data.currency },
  })

  invalidateSymbolCache(account.id)
  revalidatePath('/dashboard')
  revalidatePath('/dashboard/connect')
  return { ok: true }
}

const riskSchema = z.object({
  accountId: z.string().uuid(),
  riskPct: z.coerce.number().min(0.25).max(1.0),
  maxTradesPerDay: z.coerce.number().int().min(1).max(3),
  dailyProfitTarget: z.coerce.number().min(0).max(1_000_000),
  dailyMaxLoss: z.coerce.number().min(0).max(1_000_000),
})

export async function updateRiskSettings(input: z.infer<typeof riskSchema>): Promise<ActionResult> {
  const parsed = riskSchema.safeParse(input)
  if (!parsed.success) {
    return { ok: false, error: parsed.error.issues[0]?.message ?? 'Invalid risk settings' }
  }

  const viewer = await requireUser()
  const admin = createSupabaseAdminClient()

  const { data: account } = await admin
    .from('mt5_accounts')
    .select('id, user_id')
    .eq('id', parsed.data.accountId)
    .maybeSingle()

  if (!account || account.user_id !== viewer.userId) {
    return { ok: false, error: 'Account not found.' }
  }

  const { error } = await admin
    .from('risk_settings')
    .update({
      risk_per_trade_pct: parsed.data.riskPct,
      max_trades_per_day: parsed.data.maxTradesPerDay,
      daily_profit_target: parsed.data.dailyProfitTarget,
      daily_max_loss: parsed.data.dailyMaxLoss,
    })
    .eq('account_id', parsed.data.accountId)

  if (error) return { ok: false, error: error.message }

  await admin.from('audit_log').insert({
    actor: `user:${viewer.userId}`,
    action: 'risk_settings.updated',
    entity: `mt5_account:${parsed.data.accountId}`,
    metadata: {
      riskPct: parsed.data.riskPct,
      maxTradesPerDay: parsed.data.maxTradesPerDay,
      dailyProfitTarget: parsed.data.dailyProfitTarget,
      dailyMaxLoss: parsed.data.dailyMaxLoss,
    },
  })

  revalidatePath('/dashboard')
  return { ok: true }
}

export async function deleteAccount(accountId: string): Promise<ActionResult> {
  const parsed = z.string().uuid().safeParse(accountId)
  if (!parsed.success) return { ok: false, error: 'Invalid account.' }

  const viewer = await requireUser()
  const admin = createSupabaseAdminClient()

  const { data: account } = await admin
    .from('mt5_accounts')
    .select('id, user_id, metaapi_account_id, is_bot_enabled')
    .eq('id', parsed.data)
    .maybeSingle()

  if (!account || account.user_id !== viewer.userId) {
    return { ok: false, error: 'Account not found.' }
  }

  if (account.is_bot_enabled) {
    return { ok: false, error: 'Pause the bot before removing this account.' }
  }

  const { count } = await admin
    .from('trades')
    .select('id', { count: 'exact', head: true })
    .eq('account_id', account.id)
    .eq('status', 'open')

  if ((count ?? 0) > 0) {
    return { ok: false, error: 'Close all open positions before removing this account.' }
  }

  try {
    await getMt5Adapter().deprovisionAccount(account.metaapi_account_id)
  } catch (error) {
    logger.warn(
      { accountId: account.id, error: error instanceof Error ? error.message : 'unknown' },
      'MetaApi deprovision failed; continuing with local removal',
    )
  }

  const { error } = await admin.from('mt5_accounts').delete().eq('id', account.id)
  if (error) return { ok: false, error: error.message }

  await admin.from('audit_log').insert({
    actor: `user:${viewer.userId}`,
    action: 'mt5_account.removed',
    entity: `mt5_account:${account.id}`,
    metadata: {},
  })

  revalidatePath('/dashboard')
  revalidatePath('/dashboard/connect')
  return { ok: true }
}

export async function refreshAccountBalance(accountId: string): Promise<ActionResult> {
  const parsed = z.string().uuid().safeParse(accountId)
  if (!parsed.success) return { ok: false, error: 'Invalid account.' }

  const viewer = await requireUser()
  const admin = createSupabaseAdminClient()

  const { data: account } = await admin
    .from('mt5_accounts')
    .select('id, user_id, metaapi_account_id')
    .eq('id', parsed.data)
    .maybeSingle()

  if (!account || account.user_id !== viewer.userId) {
    return { ok: false, error: 'Account not found.' }
  }

  try {
    const info = await getMt5Adapter().getAccountInfo(account.metaapi_account_id)
    const { error } = await admin
      .from('mt5_accounts')
      .update({
        balance: info.balance,
        equity: info.equity,
        floating_pnl: info.floatingPnl,
        connection_status: 'connected',
        last_verified_at: new Date().toISOString(),
      })
      .eq('id', account.id)
    if (error) return { ok: false, error: error.message }
    revalidatePath('/dashboard')
    return { ok: true }
  } catch (error) {
    return {
      ok: false,
      error: error instanceof Error ? error.message : 'Could not refresh balance.',
    }
  }
}
