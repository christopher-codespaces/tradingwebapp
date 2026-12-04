import { notFound, redirect } from 'next/navigation'
import { createSupabaseServerClient, createSupabaseAdminClient, type TypedSupabaseClient } from '@/lib/supabase/server'
import type { ProfileRow, SubscriptionRow } from '@/types/database'

export interface Viewer {
  supabase: TypedSupabaseClient
  userId: string
  email: string
  profile: ProfileRow
  subscription: SubscriptionRow | null
}

/** Redirects to /login when there is no session. Server Components + Actions. */
export async function requireUser(): Promise<Viewer> {
  const supabase = await createSupabaseServerClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()

  if (!user) redirect('/login')

  // Read profile + subscription through the service role so RLS or a stale
  // session can never hide an already-paid plan (which would keep the bot
  // locked even though the billing row says active).
  let profile: ProfileRow | null = null
  let subscription: SubscriptionRow | null = null
  try {
    const admin = createSupabaseAdminClient()
    const [profileResult, subResult] = await Promise.all([
      admin.from('profiles').select('*').eq('id', user.id).maybeSingle(),
      admin.from('subscriptions').select('*').eq('user_id', user.id).maybeSingle(),
    ])
    profile = (profileResult.data as ProfileRow | null) ?? null
    subscription = (subResult.data as SubscriptionRow | null) ?? null
  } catch {
    const [profileResult, subResult] = await Promise.all([
      supabase.from('profiles').select('*').eq('id', user.id).maybeSingle(),
      supabase.from('subscriptions').select('*').eq('user_id', user.id).maybeSingle(),
    ])
    profile = (profileResult.data as ProfileRow | null) ?? null
    subscription = (subResult.data as SubscriptionRow | null) ?? null
  }

  // The handle_new_user trigger creates both rows; if either is missing the
  // account is malformed and we fall back to a minimal, safe profile.
  const resolvedProfile: ProfileRow =
    profile ??
    ({
      id: user.id,
      email: user.email ?? '',
      full_name: null,
      role: 'user',
      country: null,
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    } satisfies ProfileRow)

  return {
    supabase,
    userId: user.id,
    email: user.email ?? resolvedProfile.email,
    profile: resolvedProfile,
    subscription: subscription ?? null,
  }
}

/** Admin-only pages: non-admins get a 404 (never a 403, which leaks the route). */
export async function requireAdmin(): Promise<Viewer> {
  const viewer = await requireUser()
  if (viewer.profile.role !== 'admin') notFound()
  return viewer
}

export async function getOptionalViewer(): Promise<Viewer | null> {
  try {
    const supabase = await createSupabaseServerClient()
    const {
      data: { user },
    } = await supabase.auth.getUser()
    if (!user) return null
    return await requireUser()
  } catch {
    return null
  }
}
