'use server'

import { revalidatePath } from 'next/cache'
import { z } from 'zod'
import { requireUser } from '@/lib/auth'
import { createSupabaseAdminClient } from '@/lib/supabase/server'
import { canExecuteLiveTrades, getEntitlements, isAdminRole } from '@/lib/billing/entitlements'
import type { ActionResult } from './account'

const schema = z.object({
  accountId: z.string().uuid(),
  enabled: z.boolean(),
})

export async function setBotEnabled(input: z.infer<typeof schema>): Promise<ActionResult> {
  const parsed = schema.safeParse(input)
  if (!parsed.success) return { ok: false, error: 'Invalid request.' }

  const viewer = await requireUser()
  const admin = createSupabaseAdminClient()

  const { data: account } = await admin
    .from('mt5_accounts')
    .select('id, user_id, connection_status, metaapi_account_id')
    .eq('id', parsed.data.accountId)
    .maybeSingle()

  if (!account || account.user_id !== viewer.userId) {
    return { ok: false, error: 'Account not found.' }
  }

  if (parsed.data.enabled) {
    const adminViewer = isAdminRole(viewer.profile.role)
    if (!canExecuteLiveTrades(viewer.subscription, adminViewer)) {
      const reason = getEntitlements(viewer.subscription, adminViewer).reason ?? 'An active plan is required.'
      return { ok: false, error: reason }
    }
    if (account.connection_status !== 'connected') {
      return { ok: false, error: 'This account is not connected. Re-verify it first.' }
    }

    const { data: flag } = await admin
      .from('system_flags')
      .select('value')
      .eq('key', 'global_kill_switch')
      .maybeSingle()

    const killValue = flag?.value
    const killSwitchOn =
      killSwitchValue(killValue) === true

    if (killSwitchOn) {
      return {
        ok: false,
        error: 'Trading is paused globally by the operator. Please try again later.',
      }
    }
  }

  const { error } = await admin
    .from('mt5_accounts')
    .update({ is_bot_enabled: parsed.data.enabled })
    .eq('id', account.id)

  if (error) return { ok: false, error: error.message }

  await admin.from('audit_log').insert({
    actor: `user:${viewer.userId}`,
    action: parsed.data.enabled ? 'bot.started' : 'bot.paused',
    entity: `mt5_account:${account.id}`,
    metadata: { metaapiAccountId: account.metaapi_account_id },
  })

  revalidatePath('/dashboard')
  return { ok: true }
}

function killSwitchValue(value: unknown): boolean {
  if (typeof value === 'boolean') return value
  if (value && typeof value === 'object' && !Array.isArray(value)) {
    const candidate = value as { enabled?: unknown }
    return candidate.enabled === true
  }
  return false
}
