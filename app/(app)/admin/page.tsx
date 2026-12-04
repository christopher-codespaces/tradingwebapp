import type { Metadata } from 'next'
import { requireAdmin } from '@/lib/auth'
import { createSupabaseAdminClient } from '@/lib/supabase/server'
import { AdminClient, type AdminLogRow, type AdminSignalRow, type AdminUserRow } from '@/components/admin/admin-client'

export const metadata: Metadata = { title: 'Admin' }
export const dynamic = 'force-dynamic'

export default async function AdminPage() {
  await requireAdmin()
  const admin = createSupabaseAdminClient()

  const [profilesResult, subsResult, accountsResult, flagsResult, logsResult, signalsResult] =
    await Promise.all([
      admin.from('profiles').select('*').order('created_at', { ascending: false }).limit(300),
      admin.from('subscriptions').select('*'),
      admin.from('mt5_accounts').select('id, user_id, login, broker_server, account_currency, connection_status, is_bot_enabled, equity, metaapi_account_id'),
      admin
        .from('system_flags')
        .select('*')
        .eq('key', 'global_kill_switch')
        .maybeSingle(),
      admin.from('webhook_logs').select('*').order('created_at', { ascending: false }).limit(60),
      admin
        .from('master_signals')
        .select('*')
        .order('received_at', { ascending: false })
        .limit(15),
    ])

  const profiles = profilesResult.data ?? []
  const subscriptions = subsResult.data ?? []
  const accounts = accountsResult.data ?? []

  const subscriptionByUser = new Map(subscriptions.map((sub) => [sub.user_id, sub]))
  const accountsByUser = new Map<string, typeof accounts>()
  for (const account of accounts) {
    const list = accountsByUser.get(account.user_id) ?? []
    list.push(account)
    accountsByUser.set(account.user_id, list)
  }

  const users: AdminUserRow[] = profiles.map((profile) => {
    const subscription = subscriptionByUser.get(profile.id)
    return {
      id: profile.id,
      email: profile.email,
      fullName: profile.full_name,
      role: profile.role,
      plan: subscription?.plan ?? 'starter',
      status: subscription?.status ?? 'none',
      createdAt: profile.created_at,
      accounts: (accountsByUser.get(profile.id) ?? []).map((account) => ({
        id: account.id,
        login: account.login,
        brokerServer: account.broker_server,
        currency: account.account_currency,
        connectionStatus: account.connection_status,
        isBotEnabled: account.is_bot_enabled,
        equity: account.equity === null ? null : Number(account.equity),
        metaapiAccountId: account.metaapi_account_id,
      })),
    }
  })

  const signals = signalsResult.data ?? []
  const signalIds = signals.map((signal) => signal.id)

  const deliveriesResult =
    signalIds.length > 0
      ? await admin.from('signal_deliveries').select('*').in('signal_id', signalIds)
      : { data: [] as Array<{ id: string; signal_id: string; account_id: string; status: string; skip_reason: string | null; error: string | null; latency_ms: number | null }> }

  const accountById = new Map(accounts.map((account) => [account.id, account]))

  const signalsView: AdminSignalRow[] = signals.map((signal) => ({
    id: signal.id,
    signalId: signal.signal_id,
    event: signal.event_type,
    symbol: signal.symbol,
    side: signal.side,
    masterTicket: Number(signal.master_ticket),
    receivedAt: signal.received_at,
    deliveries: (deliveriesResult.data ?? [])
      .filter((delivery) => delivery.signal_id === signal.id)
      .map((delivery) => ({
        id: delivery.id,
        accountLogin: accountById.get(delivery.account_id)?.login ?? delivery.account_id.slice(0, 8),
        status: delivery.status,
        skipReason: delivery.skip_reason,
        error: delivery.error,
        latencyMs: delivery.latency_ms,
      })),
  }))

  const logs: AdminLogRow[] = (logsResult.data ?? []).map((log) => ({
    id: log.id,
    direction: log.direction,
    route: log.route,
    statusCode: log.status_code,
    payloadHash: log.payload_hash,
    error: log.error,
    createdAt: log.created_at,
  }))

  const killValue = flagsResult.data?.value
  const killSwitch =
    typeof killValue === 'boolean'
      ? killValue
      : Boolean(
          killValue && typeof killValue === 'object' && !Array.isArray(killValue)
            ? (killValue as { enabled?: unknown }).enabled
            : false,
        )

  const connected = accounts.filter((account) => account.connection_status === 'connected')
  const aum = connected.reduce((total, account) => total + (account.equity ?? 0), 0)

  return (
    <AdminClient
      view={{
        stats: {
          users: profiles.length,
          activeSubscriptions: subscriptions.filter(
            (sub) => sub.status === 'active' || sub.status === 'trialing',
          ).length,
          pastDue: subscriptions.filter((sub) => sub.status === 'past_due').length,
          connectedAccounts: connected.length,
          botsRunning: accounts.filter((account) => account.is_bot_enabled).length,
          aum,
        },
        users,
        signals: signalsView,
        logs,
        killSwitch,
      }}
    />
  )
}
