'use server'

import { revalidatePath } from 'next/cache'
import { z } from 'zod'
import { requireUser } from '@/lib/auth'
import { createSupabaseAdminClient } from '@/lib/supabase/server'
import {
  notificationPrefsSchema,
  sessionPrefsSchema,
  writeNotificationPrefs,
  writeSessionPrefs,
} from '@/lib/preferences/store'
import type { ActionResult } from './account'

const guardrailsSchema = z.object({
  accountId: z.string().uuid(),
  riskPct: z.coerce.number().min(0.25, 'Minimum risk is 0.25%').max(1.0, 'Maximum risk is 1.0%'),
  maxTradesPerDay: z.coerce.number().int().min(1).max(3),
  dailyProfitTarget: z.coerce.number().min(0).max(1_000_000),
  dailyMaxLoss: z.coerce.number().min(0).max(1_000_000),
  session: sessionPrefsSchema,
})

export type GuardrailsInput = z.infer<typeof guardrailsSchema>

/** Persists the risk panel: risk_settings row + session filter preferences. */
export async function saveGuardrails(input: GuardrailsInput): Promise<ActionResult> {
  const parsed = guardrailsSchema.safeParse(input)
  if (!parsed.success) {
    return { ok: false, error: parsed.error.issues[0]?.message ?? 'Invalid guardrail settings.' }
  }

  if (parsed.data.session.endHour <= parsed.data.session.startHour) {
    return { ok: false, error: 'The session end hour must be after the start hour.' }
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

  const sessionResult = await writeSessionPrefs(admin, parsed.data.accountId, parsed.data.session)
  if (!sessionResult.ok) return { ok: false, error: sessionResult.error }

  await admin.from('audit_log').insert({
    actor: `user:${viewer.userId}`,
    action: 'risk_settings.updated',
    entity: `mt5_account:${parsed.data.accountId}`,
    metadata: {
      riskPct: parsed.data.riskPct,
      maxTradesPerDay: parsed.data.maxTradesPerDay,
      dailyProfitTarget: parsed.data.dailyProfitTarget,
      dailyMaxLoss: parsed.data.dailyMaxLoss,
      session: parsed.data.session,
    },
  })

  revalidatePath('/dashboard/risk')
  revalidatePath('/dashboard')
  return { ok: true }
}

const notificationSchema = z.object({ prefs: notificationPrefsSchema })

export async function saveNotificationPrefs(
  input: z.infer<typeof notificationSchema>,
): Promise<ActionResult> {
  const parsed = notificationSchema.safeParse(input)
  if (!parsed.success) return { ok: false, error: 'Invalid notification preferences.' }

  const viewer = await requireUser()
  const admin = createSupabaseAdminClient()

  const result = await writeNotificationPrefs(admin, viewer.userId, parsed.data.prefs)
  if (!result.ok) return { ok: false, error: result.error }

  revalidatePath('/dashboard/settings')
  return { ok: true }
}
