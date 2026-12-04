'use server'

import { revalidatePath } from 'next/cache'
import { z } from 'zod'
import { requireAdmin } from '@/lib/auth'
import { createSupabaseAdminClient } from '@/lib/supabase/server'
import { getMt5Adapter } from '@/lib/mt5/tickerall.adapter'
import { logger } from '@/lib/logging'

export interface AdminActionResult {
  ok: boolean
  error?: string
  message?: string
}

const killSwitchSchema = z.object({
  enabled: z.boolean(),
  reason: z.string().max(200).optional(),
})

export async function setKillSwitch(
  input: z.infer<typeof killSwitchSchema>,
): Promise<AdminActionResult> {
  const parsed = killSwitchSchema.safeParse(input)
  if (!parsed.success) return { ok: false, error: 'Invalid request.' }

  const viewer = await requireAdmin()
  const admin = createSupabaseAdminClient()

  const { error } = await admin.from('system_flags').upsert(
    {
      key: 'global_kill_switch',
      value: {
        enabled: parsed.data.enabled,
        reason: parsed.data.reason ?? null,
        updatedBy: viewer.userId,
        updatedAt: new Date().toISOString(),
      },
      updated_at: new Date().toISOString(),
    },
    { onConflict: 'key' },
  )

  if (error) return { ok: false, error: error.message }

  await admin.from('audit_log').insert({
    actor: `admin:${viewer.userId}`,
    action: parsed.data.enabled ? 'system.kill_switch_on' : 'system.kill_switch_off',
    entity: 'system_flags:global_kill_switch',
    metadata: { reason: parsed.data.reason ?? null },
  })

  logger.warn(
    { admin: viewer.userId, enabled: parsed.data.enabled, reason: parsed.data.reason },
    'global kill switch changed',
  )

  revalidatePath('/admin')
  revalidatePath('/dashboard')
  return {
    ok: true,
    message: parsed.data.enabled
      ? 'Emergency stop engaged. New entries are halted.'
      : 'Trading resumed. New entries are allowed again.',
  }
}

export async function adminResyncAccount(accountId: string): Promise<AdminActionResult> {
  const parsed = z.string().uuid().safeParse(accountId)
  if (!parsed.success) return { ok: false, error: 'Invalid account.' }

  const viewer = await requireAdmin()
  const admin = createSupabaseAdminClient()

  const { data: account } = await admin
    .from('mt5_accounts')
    .select('id, metaapi_account_id')
    .eq('id', parsed.data)
    .maybeSingle()

  if (!account) return { ok: false, error: 'Account not found.' }

  try {
    const adapter = getMt5Adapter()
    const verified = await adapter.verifyConnection(account.metaapi_account_id)
    const info = verified.ok ? await adapter.getAccountInfo(account.metaapi_account_id) : null

    const { error } = await admin
      .from('mt5_accounts')
      .update({
        connection_status: verified.ok ? 'connected' : 'error',
        last_verified_at: new Date().toISOString(),
        balance: info?.balance ?? null,
        equity: info?.equity ?? null,
        floating_pnl: info?.floatingPnl ?? null,
      })
      .eq('id', account.id)

    if (error) return { ok: false, error: error.message }

    await admin.from('audit_log').insert({
      actor: `admin:${viewer.userId}`,
      action: 'mt5_account.resynced',
      entity: `mt5_account:${account.id}`,
      metadata: { ok: verified.ok, error: verified.error ?? null },
    })

    revalidatePath('/admin')
    return {
      ok: verified.ok,
      message: verified.ok ? 'Account re-synced.' : (verified.error ?? 'Re-sync failed.'),
    }
  } catch (error) {
    return {
      ok: false,
      error: error instanceof Error ? error.message : 'Re-sync failed.',
    }
  }
}

export async function adminSetBotEnabled(accountId: string, enabled: boolean): Promise<AdminActionResult> {
  const parsed = z.string().uuid().safeParse(accountId)
  if (!parsed.success) return { ok: false, error: 'Invalid account.' }

  const viewer = await requireAdmin()
  const admin = createSupabaseAdminClient()

  const { error } = await admin
    .from('mt5_accounts')
    .update({ is_bot_enabled: enabled })
    .eq('id', parsed.data)

  if (error) return { ok: false, error: error.message }

  await admin.from('audit_log').insert({
    actor: `admin:${viewer.userId}`,
    action: enabled ? 'bot.admin_started' : 'bot.admin_stopped',
    entity: `mt5_account:${parsed.data}`,
    metadata: {},
  })

  revalidatePath('/admin')
  return { ok: true, message: enabled ? 'Bot enabled.' : 'Bot paused.' }
}
