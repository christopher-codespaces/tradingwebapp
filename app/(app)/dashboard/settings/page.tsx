import type { Metadata } from 'next'
import { requireUser } from '@/lib/auth'
import { createSupabaseAdminClient } from '@/lib/supabase/server'
import { readNotificationPrefs } from '@/lib/preferences/store'
import { isAdminRole } from '@/lib/billing/entitlements'
import { SettingsClient, type SettingsAccount } from '@/components/dashboard/settings-client'

export const metadata: Metadata = { title: 'Settings' }
export const dynamic = 'force-dynamic'

export default async function SettingsPage() {
  const viewer = await requireUser()

  const { data: accounts } = await viewer.supabase
    .from('mt5_accounts_safe')
    .select('id, login, broker_server, account_currency, connection_status, is_bot_enabled, last_verified_at')
    .order('created_at', { ascending: true })

  let preferences = {
    tradeAlerts: true,
    dailySummary: true,
    riskAlerts: true,
    productUpdates: false,
  }
  try {
    const admin = createSupabaseAdminClient()
    preferences = await readNotificationPrefs(admin, viewer.userId)
  } catch {
    // Falls back to defaults when the service role is unavailable.
  }

  const accountList: SettingsAccount[] = (accounts ?? []).map((account) => ({
    id: account.id,
    login: account.login,
    brokerServer: account.broker_server,
    currency: account.account_currency,
    connectionStatus: account.connection_status,
    isBotEnabled: account.is_bot_enabled,
    lastVerifiedAt: account.last_verified_at,
  }))

  return (
    <SettingsClient
      profile={{
        email: viewer.email,
        fullName: viewer.profile.full_name,
        role: viewer.profile.role,
        createdAt: viewer.profile.created_at,
        isAdmin: isAdminRole(viewer.profile.role),
      }}
      subscription={
        viewer.subscription
          ? {
              plan: viewer.subscription.plan,
              status: viewer.subscription.status,
              provider: viewer.subscription.provider,
              currentPeriodEnd: viewer.subscription.current_period_end,
            }
          : null
      }
      accounts={accountList}
      preferences={preferences}
    />
  )
}
