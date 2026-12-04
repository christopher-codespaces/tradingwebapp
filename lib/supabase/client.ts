'use client'

import { createBrowserClient } from '@supabase/ssr'
import type { SupabaseClient } from '@supabase/supabase-js'
import type { Database } from '@/types/database'

let browserClient: SupabaseClient<Database, 'public'> | null = null

/**
 * Browser Supabase client (anon key only, RLS enforced).
 * Returns null when public env vars are absent so the UI can render a friendly
 * configuration error instead of crashing the whole page.
 */
export function createSupabaseBrowserClient(): SupabaseClient<Database, 'public'> | null {
  if (browserClient) return browserClient

  const url = process.env.NEXT_PUBLIC_SUPABASE_URL
  const anonKey =
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ??
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY
  if (!url || !anonKey) return null

  browserClient = createBrowserClient<Database>(url, anonKey)
  return browserClient
}
