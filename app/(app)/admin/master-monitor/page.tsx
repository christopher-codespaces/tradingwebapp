import type { Metadata } from 'next'
import { requireAdmin } from '@/lib/auth'
import { createSupabaseAdminClient } from '@/lib/supabase/server'
import { loadMasterMonitor } from '@/lib/monitor/load'
import { BotMonitorWorkspace } from '@/components/bots/bot-monitor-workspace'
import { botTabs } from '@/lib/bots/catalog'

export const metadata: Metadata = { title: 'Bot control room' }
export const dynamic = 'force-dynamic'

export default async function MasterMonitorPage() {
  await requireAdmin()
  const admin = createSupabaseAdminClient()

  // Both bots load server-side so switching tabs is instant; the selected bot
  // then keeps polling /api/monitor/status?bot=<id> every 10 seconds.
  const [master, apex] = await Promise.all([
    loadMasterMonitor(admin, 'goldm1_master'),
    loadMasterMonitor(admin, 'apex_ema50_v29'),
  ])

  return (
    <BotMonitorWorkspace
      tabs={botTabs()}
      initial={{ goldm1_master: master, apex_ema50_v29: apex }}
    />
  )
}
