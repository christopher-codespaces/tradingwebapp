import { createServerClient } from '@supabase/ssr'
import { cookies } from 'next/headers'
import type { CookieOptions } from '@supabase/ssr'
import type { SupabaseClient } from '@supabase/supabase-js'
import type { Database } from '@/types/database'
import { getPublicConfig } from '@/lib/env'

export type TypedSupabaseClient = SupabaseClient<Database, 'public'>

interface CookieToSet {
  name: string
  value: string
  options: CookieOptions
}

/**
 * Cookie-bound Supabase client for Server Components, Server Actions and Route
 * Handlers. Runs under RLS with the anon key — it can never read ciphertext
 * columns because the `authenticated` role has no column privilege on them.
 */
export async function createSupabaseServerClient(): Promise<TypedSupabaseClient> {
  const cookieStore = await cookies()
  const { supabaseUrl, supabaseAnonKey } = getPublicConfig()

  if (!supabaseUrl || !supabaseAnonKey) {
    throw new Error(
      'Supabase is not configured. Set NEXT_PUBLIC_SUPABASE_URL and NEXT_PUBLIC_SUPABASE_ANON_KEY.',
    )
  }

  return createServerClient<Database>(supabaseUrl, supabaseAnonKey, {
    cookies: {
      getAll() {
        return cookieStore.getAll()
      },
      setAll(cookiesToSet: CookieToSet[]) {
        try {
          cookiesToSet.forEach(({ name, value, options }) => {
            cookieStore.set(name, value, options)
          })
        } catch {
          // Called from a Server Component render: the middleware refreshes the
          // session cookie instead, so this is safe to ignore.
        }
      },
    },
  })
}

/**
 * Service-role client. Bypasses RLS — therefore it is imported only by server
 * code that has already authorised the caller (route handlers, cron, fan-out).
 */
export function createSupabaseAdminClient(): TypedSupabaseClient {
  const { supabaseUrl } = getPublicConfig()
  const serviceKey =
    process.env.SUPABASE_SERVICE_ROLE_KEY ?? process.env.SUPABASE_SECRET_KEY

  if (!supabaseUrl || !serviceKey) {
    throw new Error(
      'Supabase admin client is not configured. Set NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY.',
    )
  }

  return createServerClient<Database>(supabaseUrl, serviceKey, {
    cookies: {
      getAll() {
        return []
      },
      setAll() {
        // Service-role client is stateless: no cookie persistence.
      },
    },
    auth: {
      persistSession: false,
      autoRefreshToken: false,
      detectSessionInUrl: false,
    },
  })
}
