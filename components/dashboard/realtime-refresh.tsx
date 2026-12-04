'use client'

import { useEffect, useRef } from 'react'
import { useRouter } from 'next/navigation'
import { createSupabaseBrowserClient } from '@/lib/supabase/client'

/**
 * Subscribes to Postgres changes on the tables that drive the dashboard and
 * refreshes the Server Components (debounced to at most once per second).
 *
 * Refreshing the RSC tree — rather than duplicating query logic in the browser —
 * keeps a single source of truth for balances, P&L and bot state.
 */
export function RealtimeRefresh({ accountIds }: { accountIds: string[] }) {
  const router = useRouter()
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)

  useEffect(() => {
    const supabase = createSupabaseBrowserClient()
    if (!supabase || accountIds.length === 0) return

    const scheduleRefresh = () => {
      if (timer.current) return
      timer.current = setTimeout(() => {
        timer.current = null
        router.refresh()
      }, 1000)
    }

    const channel = supabase.channel('dashboard-live')

    for (const accountId of accountIds) {
      channel.on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'trades', filter: `account_id=eq.${accountId}` },
        scheduleRefresh,
      )
      channel.on(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table: 'daily_stats',
          filter: `account_id=eq.${accountId}`,
        },
        scheduleRefresh,
      )
      channel.on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'mt5_accounts', filter: `id=eq.${accountId}` },
        scheduleRefresh,
      )
    }

    channel.subscribe()

    return () => {
      if (timer.current) clearTimeout(timer.current)
      void supabase.removeChannel(channel)
    }
  }, [accountIds, router])

  return null
}
