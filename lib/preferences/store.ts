import { z } from 'zod'
import type { TypedSupabaseClient } from '@/lib/supabase/server'
import type { Json } from '@/types/database'

/**
 * Small, typed preference store built on the existing `system_flags` key/value
 * table. It keeps user-level settings out of the RLS-protected domain tables and
 * needs no schema migration, so a deploy works against the current database.
 *
 * Only server code with the service-role client may call these helpers, and each
 * caller has already authorised ownership of the row it reads or writes.
 */

export const notificationPrefsSchema = z.object({
  tradeAlerts: z.boolean(),
  dailySummary: z.boolean(),
  riskAlerts: z.boolean(),
  productUpdates: z.boolean(),
})

export type NotificationPrefs = z.infer<typeof notificationPrefsSchema>

export const DEFAULT_NOTIFICATION_PREFS: NotificationPrefs = {
  tradeAlerts: true,
  dailySummary: true,
  riskAlerts: true,
  productUpdates: false,
}

export const sessionPrefsSchema = z.object({
  enabled: z.boolean(),
  /** Broker/session hour in 24h clock, inclusive start. */
  startHour: z.number().int().min(0).max(23),
  /** Exclusive end hour. */
  endHour: z.number().int().min(0).max(24),
})

export type SessionPrefs = z.infer<typeof sessionPrefsSchema>

export const DEFAULT_SESSION_PREFS: SessionPrefs = {
  enabled: true,
  startHour: 8,
  endHour: 21,
}

export function userPrefsKey(userId: string): string {
  return `user_prefs:${userId}`
}

export function sessionPrefsKey(accountId: string): string {
  return `account_session_prefs:${accountId}`
}

async function readJson(
  admin: TypedSupabaseClient,
  key: string,
): Promise<unknown | null> {
  const { data, error } = await admin
    .from('system_flags')
    .select('value')
    .eq('key', key)
    .maybeSingle()

  if (error || !data) return null
  return data.value
}

async function writeJson(
  admin: TypedSupabaseClient,
  key: string,
  value: Record<string, unknown>,
): Promise<{ ok: true } | { ok: false; error: string }> {
  const { error } = await admin
    .from('system_flags')
    .upsert({ key, value: value as Json }, { onConflict: 'key' })

  if (error) return { ok: false, error: error.message }
  return { ok: true }
}

export async function readNotificationPrefs(
  admin: TypedSupabaseClient,
  userId: string,
): Promise<NotificationPrefs> {
  const parsed = notificationPrefsSchema.safeParse(await readJson(admin, userPrefsKey(userId)))
  return parsed.success ? parsed.data : DEFAULT_NOTIFICATION_PREFS
}

export async function writeNotificationPrefs(
  admin: TypedSupabaseClient,
  userId: string,
  prefs: NotificationPrefs,
): Promise<{ ok: true } | { ok: false; error: string }> {
  return writeJson(admin, userPrefsKey(userId), prefs)
}

export async function readSessionPrefs(
  admin: TypedSupabaseClient,
  accountId: string,
): Promise<SessionPrefs> {
  const parsed = sessionPrefsSchema.safeParse(await readJson(admin, sessionPrefsKey(accountId)))
  return parsed.success ? parsed.data : DEFAULT_SESSION_PREFS
}

export async function writeSessionPrefs(
  admin: TypedSupabaseClient,
  accountId: string,
  prefs: SessionPrefs,
): Promise<{ ok: true } | { ok: false; error: string }> {
  return writeJson(admin, sessionPrefsKey(accountId), prefs)
}
