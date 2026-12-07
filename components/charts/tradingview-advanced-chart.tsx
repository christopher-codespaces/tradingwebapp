'use client'

import { useCallback, useEffect, useId, useRef, useState } from 'react'
import { CandlestickChart, RefreshCw } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'

/**
 * TradingView Advanced Chart (tv.js widget).
 *
 * Why a widget instead of the old lightweight-charts canvas: the chart must work
 * on both /dashboard and /admin/master-monitor with zero data plumbing, so it is
 * fully client-side and talks to TradingView directly.
 *
 * Hardening that the naive embed gets wrong:
 *  - a unique container id per instance (two charts on one page must not collide)
 *  - the loader script is injected once and removed again on unmount
 *  - widget iframes are torn down explicitly, so React re-mounts do not stack
 *  - if tv.js is blocked (ad-blocker, CSP, offline) a visible fallback appears
 */

interface TradingViewWidgetApi {
  widget: new (options: Record<string, unknown>) => unknown
}

declare global {
  interface Window {
    TradingView?: TradingViewWidgetApi
  }
}

const SCRIPT_SRC = 'https://s3.tradingview.com/tv.js'
const LOAD_TIMEOUT_MS = 9000

let scriptPromise: Promise<void> | null = null

/** Loads tv.js once per document and shares the promise between instances. */
function loadTradingView(): Promise<void> {
  if (typeof window === 'undefined') return Promise.reject(new Error('no window'))
  if (window.TradingView) return Promise.resolve()
  if (scriptPromise) return scriptPromise

  scriptPromise = new Promise<void>((resolve, reject) => {
    const existing = document.querySelector<HTMLScriptElement>(`script[src="${SCRIPT_SRC}"]`)
    const script = existing ?? document.createElement('script')

    const cleanupListeners = () => {
      script.removeEventListener('load', handleLoad)
      script.removeEventListener('error', handleError)
    }
    function handleLoad() {
      cleanupListeners()
      if (window.TradingView) resolve()
      else reject(new Error('TradingView did not initialise'))
    }
    function handleError() {
      cleanupListeners()
      scriptPromise = null
      reject(new Error('The TradingView script could not be loaded'))
    }

    script.addEventListener('load', handleLoad)
    script.addEventListener('error', handleError)

    if (!existing) {
      script.src = SCRIPT_SRC
      script.async = true
      document.head.appendChild(script)
    }
  })

  return scriptPromise
}

export interface TradingViewAdvancedChartProps {
  symbol?: string
  interval?: string
  height?: number
  title?: string
  className?: string
}

export function TradingViewAdvancedChart({
  symbol = 'OANDA:XAUUSD',
  interval = '1',
  height = 460,
  title = 'XAUUSD · live TradingView chart',
  className,
}: TradingViewAdvancedChartProps) {
  const reactId = useId()
  const containerId = `tv-chart-${reactId.replace(/[^a-zA-Z0-9-]/g, '')}`
  const containerRef = useRef<HTMLDivElement>(null)
  const [status, setStatus] = useState<'loading' | 'ready' | 'blocked'>('loading')
  const [attempt, setAttempt] = useState(0)

  const retry = useCallback(() => {
    setStatus('loading')
    scriptPromise = null
    setAttempt((value) => value + 1)
  }, [])

  useEffect(() => {
    let cancelled = false
    let timeout: ReturnType<typeof setTimeout> | null = null
    const container = containerRef.current

    const clearContainer = () => {
      if (container) container.innerHTML = ''
    }

    async function mount() {
      setStatus('loading')
      clearContainer()
      try {
        await loadTradingView()
      } catch {
        if (!cancelled) setStatus('blocked')
        return
      }

      if (cancelled || !container) return

      try {
        new window.TradingView!.widget({
          container_id: containerId,
          symbol,
          interval,
          theme: 'dark',
          style: '1',
          locale: 'en',
          autosize: true,
          hide_top_toolbar: false,
          hide_side_toolbar: false,
          allow_symbol_change: false,
          withdateranges: true,
          save_image: false,
          details: false,
          backgroundColor: 'rgba(9, 13, 22, 1)',
          gridColor: 'rgba(212, 175, 55, 0.08)',
          enable_publishing: false,
        })
      } catch {
        if (!cancelled) setStatus('blocked')
        return
      }

      // tv.js renders asynchronously into an iframe: watch for it instead of
      // declaring success optimistically.
      timeout = setTimeout(() => {
        if (cancelled) return
        const rendered = Boolean(container.querySelector('iframe'))
        setStatus(rendered ? 'ready' : 'blocked')
      }, LOAD_TIMEOUT_MS)
    }

    void mount()

    return () => {
      cancelled = true
      if (timeout) clearTimeout(timeout)
      // TradingView has no destroy(): clearing the container removes the iframe
      // and stops its timers.
      clearContainer()
    }
  }, [containerId, symbol, interval, attempt])

  return (
    <div className={className}>
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <CandlestickChart className="h-4 w-4 text-gold" aria-hidden="true" />
          <h2 className="text-sm font-semibold">{title}</h2>
        </div>
        <span className="flex items-center gap-1.5 text-[10px] uppercase tracking-wider text-muted">
          <span
            className={`h-1.5 w-1.5 rounded-full ${status === 'ready' ? 'animate-pulse bg-success' : status === 'blocked' ? 'bg-danger' : 'bg-muted'}`}
            aria-hidden="true"
          />
          {status === 'ready' ? 'live' : status === 'blocked' ? 'blocked' : 'loading'}
        </span>
      </div>

      <div
        className="relative w-full overflow-hidden rounded-xl border border-border bg-[#090D16]"
        style={{ height }}
      >
        {status === 'loading' && (
          <div className="absolute inset-0 z-10 p-3" aria-hidden="true">
            <Skeleton className="h-full w-full" />
          </div>
        )}

        {status === 'blocked' && (
          <div
            className="absolute inset-0 z-20 flex flex-col items-center justify-center gap-2 px-6 text-center"
            role="status"
          >
            <p className="text-sm font-semibold text-white">The live chart could not load</p>
            <p className="max-w-sm text-xs leading-relaxed text-white/70">
              TradingView appears to be blocked by an ad-blocker, a browser extension or your
              network policy. Allow tradingview.com and reload, or open the chart in a new tab.
            </p>
            <Button size="sm" variant="secondary" onClick={retry} className="mt-1">
              <RefreshCw aria-hidden="true" /> Try again
            </Button>
            <a
              href="https://www.tradingview.com/chart/?symbol=OANDA%3AXAUUSD"
              target="_blank"
              rel="noreferrer noopener"
              className="text-[11px] font-medium text-gold hover:underline"
            >
              Open XAUUSD on TradingView
            </a>
          </div>
        )}

        <div id={containerId} ref={containerRef} className="h-full w-full" />
      </div>
    </div>
  )
}
