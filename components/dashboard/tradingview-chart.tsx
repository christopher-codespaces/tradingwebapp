'use client'

import { useEffect, useRef, useState } from 'react'
import {
  createChart,
  ColorType,
  CandlestickSeries,
  createSeriesMarkers,
} from 'lightweight-charts'
import type { Time } from 'lightweight-charts'
import type { TradeView } from './types'
import { formatMoney } from '@/lib/utils'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'

type Interval = '1m' | '5m' | '15m'

interface Candle {
  time: number
  open: number
  high: number
  low: number
  close: number
}

interface ChartResponse {
  symbol: string
  interval: string
  candles: Candle[]
  error?: string
  requestId?: string
}

const INTERVALS: Interval[] = ['1m', '5m', '15m']
const RANGES: { label: string; limit: number }[] = [
  { label: '1H', limit: 60 },
  { label: '4H', limit: 240 },
  { label: '1D', limit: 1440 },
]

export function TradingViewChart({
  trades,
  currency,
  height = 420,
}: {
  trades: TradeView[]
  currency: string
  height?: number
}) {
  const containerRef = useRef<HTMLDivElement>(null)
  const [interval, setInterval] = useState<Interval>('1m')
  const [rangeIndex, setRangeIndex] = useState(0)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<{ message: string; requestId?: string } | null>(null)
  const [empty, setEmpty] = useState(false)
  const [retryKey, setRetryKey] = useState(0)

  const limit = RANGES[rangeIndex]!.limit

  useEffect(() => {
    const container = containerRef.current
    if (!container) return
    let chart: ReturnType<typeof createChart> | null = null
    let cancelled = false
    let resizeObserver: ResizeObserver | null = null

    const cleanup = () => {
      if (resizeObserver) resizeObserver.disconnect()
      if (chart) {
        chart.remove()
        chart = null
      }
    }

    async function init() {
      setLoading(true)
      setError(null)
      setEmpty(false)

      let candles: Candle[] = []
      let requestId: string | undefined
      try {
        const res = await fetch(
          `/api/chart/candles?interval=${interval}&limit=${limit}`,
          { cache: 'no-store' },
        )
        const data = (await res.json()) as ChartResponse
        if (!res.ok) {
          requestId = data.requestId
          throw new Error(data.error ?? 'Could not load market data')
        }
        candles = data.candles ?? []
      } catch (e: unknown) {
        if (cancelled) return
        setError({
          message: 'Could not load market data. Please try again.',
          requestId: requestId ?? (e instanceof Error ? undefined : undefined),
        })
        setLoading(false)
        return
      }

      if (cancelled) return

      if (candles.length === 0) {
        setEmpty(true)
        setLoading(false)
        return
      }

      chart = createChart(container!, {
        width: (container?.clientWidth ?? 600) || 600,
        height,
        layout: {
          background: { type: ColorType.Solid, color: 'transparent' },
          textColor: '#5B6475',
          fontSize: 11,
        },
        grid: {
          vertLines: { color: 'rgba(230,226,216,0.6)' },
          horzLines: { color: 'rgba(230,226,216,0.6)' },
        },
        crosshair: { mode: 1 },
        rightPriceScale: { borderColor: '#E6E2D8' },
        timeScale: { borderColor: '#E6E2D8', timeVisible: true, secondsVisible: false },
      })

      const candleSeries = chart.addSeries(CandlestickSeries, {
        upColor: '#16A34A',
        downColor: '#DC2626',
        borderVisible: false,
        wickUpColor: '#16A34A',
        wickDownColor: '#DC2626',
      })
      candleSeries.setData(
        candles.map((c) => ({
          time: c.time as Time,
          open: c.open,
          high: c.high,
          low: c.low,
          close: c.close,
        })),
      )

      const markers: Array<{
        time: Time
        position: 'aboveBar' | 'belowBar'
        color: string
        shape: 'arrowUp' | 'arrowDown' | 'circle'
        text: string
      }> = []

      for (const t of trades) {
        if (t.entryPrice === null) continue
        const entryTime = Math.floor(new Date(t.openedAt).getTime() / 1000) as Time
        markers.push({
          time: entryTime,
          position: t.side === 'BUY' ? 'belowBar' : 'aboveBar',
          color: t.side === 'BUY' ? '#16A34A' : '#DC2626',
          shape: t.side === 'BUY' ? 'arrowUp' : 'arrowDown',
          text: `${t.side} ENTRY`,
        })
        if (t.exitPrice !== null && t.closedAt) {
          const exitTime = Math.floor(new Date(t.closedAt).getTime() / 1000) as Time
          markers.push({
            time: exitTime,
            position: t.side === 'BUY' ? 'aboveBar' : 'belowBar',
            color: (t.netProfit ?? 0) >= 0 ? '#16A34A' : '#DC2626',
            shape: 'circle',
            text: `EXIT`,
          })
        }
        if (t.currentSl !== null && t.status === 'open') {
          candleSeries.createPriceLine({
            price: t.currentSl,
            color: '#D4AF37',
            lineWidth: 1,
            lineStyle: 2,
            axisLabelVisible: true,
            title: `SL`,
          })
        }
      }

      markers.sort((a, b) => (a.time as number) - (b.time as number))
      createSeriesMarkers(candleSeries, markers)

      chart.timeScale().fitContent()

      if (container) {
        resizeObserver = new ResizeObserver(() => {
          if (container && chart) {
            chart.applyOptions({ width: container.clientWidth })
          }
        })
        resizeObserver.observe(container)
      }

      setLoading(false)
    }

    init()
    return () => {
      cancelled = true
      cleanup()
    }
  }, [interval, limit, trades, height, retryKey])

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <div className="inline-flex rounded-full bg-surface-sunken p-1">
          {INTERVALS.map((iv) => (
            <button
              key={iv}
              type="button"
              onClick={() => setInterval(iv)}
              className={`rounded-full px-3 py-1 text-xs font-medium transition ${
                interval === iv ? 'bg-white shadow-sm' : 'text-muted'
              }`}
            >
              {iv.toUpperCase()}
            </button>
          ))}
        </div>
        <div className="inline-flex rounded-full bg-surface-sunken p-1">
          {RANGES.map((r, i) => (
            <button
              key={r.label}
              type="button"
              onClick={() => setRangeIndex(i)}
              className={`rounded-full px-3 py-1 text-xs font-medium transition ${
                rangeIndex === i ? 'bg-white shadow-sm' : 'text-muted'
              }`}
            >
              {r.label}
            </button>
          ))}
        </div>
      </div>

      <div className="relative w-full overflow-hidden rounded-lg border border-border bg-surface" style={{ height }}>
        {loading && (
          <div className="absolute inset-0 z-10 flex items-center justify-center">
            <Skeleton className="h-full w-full" />
          </div>
        )}
        {error && !loading && (
          <div className="absolute inset-0 z-10 flex flex-col items-center justify-center gap-2 px-4 text-center">
            <p className="text-sm text-danger">{error.message}</p>
            {error.requestId && (
              <p className="font-mono text-[10px] text-muted">Request ID: {error.requestId}</p>
            )}
            <Button size="sm" variant="outline" onClick={() => setRetryKey((k) => k + 1)}>
              Retry
            </Button>
          </div>
        )}
        {empty && !loading && !error && (
          <div className="absolute inset-0 z-10 flex flex-col items-center justify-center gap-2 px-4 text-center">
            <p className="text-sm text-muted">No market data available for this range.</p>
          </div>
        )}
        <div ref={containerRef} className="h-full w-full" />
      </div>

      {trades.length === 0 && !loading && !error && (
        <div className="rounded-xl border border-dashed border-border bg-surface/50 px-6 py-6 text-center text-xs text-muted">
          No trades yet. Your trades will appear here the moment the bot opens one.
        </div>
      )}
    </div>
  )
}
