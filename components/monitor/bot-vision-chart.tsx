'use client'

import { useEffect, useMemo, useRef, useState } from 'react'
import {
  CandlestickSeries,
  ColorType,
  LineSeries,
  LineStyle,
  createChart,
  createSeriesMarkers,
  type IChartApi,
  type ISeriesApi,
  type ISeriesMarkersPluginApi,
  type SeriesMarker,
  type Time,
} from 'lightweight-charts'
import { Brain, RefreshCw } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import { cn } from '@/lib/utils'
import type { MasterMonitorPayload, MasterLevels } from '@/lib/monitor/types'

/**
 * BotVisionChart — the master bot's own view of XAUUSD M1.
 *
 * It draws what the EA is thinking, from the levels it reports every minute:
 *  - M1 candles plus the 50-EMA the strategy arms against
 *  - dashed trigger lines for armed BUY STOP / SELL STOP orders
 *  - the open trade's entry and its live trailing stop
 *  - ENTRY / CLOSE / SL-update markers from the master signal log
 */

const INTERVAL = '1m'
const LIMIT = 300
const EMA_PERIOD = 50
const POLL_MS = 15_000

interface Candle {
  time: number
  open: number
  high: number
  low: number
  close: number
}

interface CandlesResponse {
  candles?: Candle[]
  error?: string
}

function emaSeries(candles: Candle[], period: number): { time: Time; value: number }[] {
  if (candles.length < period) return []
  const k = 2 / (period + 1)
  const out: { time: Time; value: number }[] = []
  let prev = 0

  for (let i = 0; i < candles.length; i += 1) {
    const close = candles[i]!.close
    if (i < period - 1) {
      prev += close
      continue
    }
    if (i === period - 1) {
      prev = (prev + close) / period
      out.push({ time: candles[i]!.time as Time, value: prev })
      continue
    }
    prev = close * k + prev * (1 - k)
    out.push({ time: candles[i]!.time as Time, value: prev })
  }
  return out
}

function fmt(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return '—'
  return value.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
}

function Pill({
  label,
  value,
  tone = 'default',
}: {
  label: string
  value: string
  tone?: 'default' | 'buy' | 'sell' | 'neutral'
}) {
  return (
    <div className="flex min-w-[7.5rem] flex-col rounded-lg border border-border bg-surface px-2.5 py-1.5">
      <span className="text-[9px] uppercase tracking-wider text-muted">{label}</span>
      <span
        className={cn(
          'font-mono text-xs font-semibold tabular-nums',
          tone === 'buy'
            ? 'text-success'
            : tone === 'sell'
              ? 'text-danger'
              : tone === 'neutral'
                ? 'text-muted'
                : 'text-foreground',
        )}
      >
        {value}
      </span>
    </div>
  )
}

function BrainReadout({ levels, state }: { levels: MasterLevels; state: string | null }) {
  const biasTone = levels.emaBias === 'BULLISH' ? 'buy' : levels.emaBias === 'BEARISH' ? 'sell' : 'neutral'
  const sideTone = levels.activeSide === 'BUY' ? 'buy' : levels.activeSide === 'SELL' ? 'sell' : 'neutral'

  return (
    <div className="rounded-xl border border-gold/25 bg-gold-muted/60 p-3">
      <div className="mb-2 flex items-center gap-2">
        <Brain className="h-3.5 w-3.5 text-gold-ink" aria-hidden="true" />
        <p className="text-[10px] font-semibold uppercase tracking-[0.14em] text-gold-ink">
          Bot brain readout
        </p>
        {state && <span className="text-[10px] text-muted">· {state.replace(/_/g, ' ').toLowerCase()}</span>}
      </div>
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-5">
        <Pill
          label="50-EMA bias"
          value={
            levels.emaBias ?? (levels.ema50 === null ? '—' : `EMA ${fmt(levels.ema50)}`)
          }
          tone={biasTone}
        />
        <Pill label="Armed buy stop" value={fmt(levels.armedBuyStop)} tone="buy" />
        <Pill label="Armed sell stop" value={fmt(levels.armedSellStop)} tone="sell" />
        <Pill
          label="Active entry"
          value={
            levels.activeEntry === null
              ? '—'
              : `${levels.activeSide ?? ''} ${fmt(levels.activeEntry)}`.trim()
          }
          tone={sideTone}
        />
        <Pill label="Live trailing SL" value={fmt(levels.activeSl)} tone="default" />
      </div>
    </div>
  )
}

export function BotVisionChart({
  payload,
  height = 420,
  title = 'XAUUSD · M1 bot vision',
}: {
  payload: MasterMonitorPayload | null
  height?: number
  title?: string
}) {
  const containerRef = useRef<HTMLDivElement>(null)
  const chartRef = useRef<IChartApi | null>(null)
  const candleRef = useRef<ISeriesApi<'Candlestick'> | null>(null)
  const emaRef = useRef<ISeriesApi<'Line'> | null>(null)
  const markersRef = useRef<ISeriesMarkersPluginApi<Time> | null>(null)
  const priceLinesRef = useRef<ReturnType<ISeriesApi<'Candlestick'>['createPriceLine']>[]>([])

  const [candles, setCandles] = useState<Candle[]>([])
  const [status, setStatus] = useState<'loading' | 'ready' | 'empty' | 'error'>('loading')
  const [retryKey, setRetryKey] = useState(0)

  const levels = payload?.status ?? null
  const state = payload?.status?.state ?? null
  const signals = useMemo(() => payload?.signals ?? [], [payload])

  /**
   * The candle feed is a proxy (PAXG) and can sit a few dollars away from the
   * master's real XAUUSD quote. Shifting the candles by the difference keeps
   * the EA's armed stops, entry and trailing stop on the same axis as the
   * chart instead of drifting off-scale.
   */
  const offset = useMemo(() => {
    const bid = payload?.status?.bid ?? null
    const last = candles[candles.length - 1]?.close
    if (bid === null || !last || !Number.isFinite(bid) || !Number.isFinite(last)) return 0
    const delta = bid - last
    return Math.abs(delta) > 0.05 ? delta : 0
  }, [payload, candles])

  // ----- market data -------------------------------------------------------
  useEffect(() => {
    let cancelled = false

    const load = async () => {
      try {
        const res = await fetch(`/api/chart/candles?interval=${INTERVAL}&limit=${LIMIT}`, {
          cache: 'no-store',
        })
        if (!res.ok) throw new Error(`HTTP ${res.status}`)
        const data = (await res.json()) as CandlesResponse
        if (cancelled) return
        const next = data.candles ?? []
        setCandles(next)
        setStatus(next.length === 0 ? 'empty' : 'ready')
      } catch {
        if (!cancelled) setStatus('error')
      }
    }

    void load()
    const timer = setInterval(load, POLL_MS)
    return () => {
      cancelled = true
      clearInterval(timer)
    }
  }, [retryKey])

  // ----- chart lifecycle ---------------------------------------------------
  useEffect(() => {
    const container = containerRef.current
    if (!container || candles.length === 0) return

    const chart = createChart(container, {
      width: container.clientWidth || 640,
      height,
      layout: {
        background: { type: ColorType.Solid, color: 'transparent' },
        textColor: '#5B6475',
        fontSize: 11,
      },
      grid: {
        vertLines: { color: 'rgba(230,226,216,0.55)' },
        horzLines: { color: 'rgba(230,226,216,0.55)' },
      },
      rightPriceScale: { borderColor: '#E6E2D8' },
      timeScale: { borderColor: '#E6E2D8', timeVisible: true, secondsVisible: false },
      crosshair: { mode: 1 },
    })

    const candleSeries = chart.addSeries(CandlestickSeries, {
      upColor: '#16A34A',
      downColor: '#DC2626',
      borderVisible: false,
      wickUpColor: '#16A34A',
      wickDownColor: '#DC2626',
    })
    candleSeries.setData(
      candles.map((candle) => ({
        time: candle.time as Time,
        open: candle.open + offset,
        high: candle.high + offset,
        low: candle.low + offset,
        close: candle.close + offset,
      })),
    )

    const emaSeriesApi = chart.addSeries(LineSeries, {
      color: '#D4AF37',
      lineWidth: 2,
      priceLineVisible: false,
      lastValueVisible: true,
      title: '50 EMA',
    })
    const emaPoints = emaSeries(
      candles.map((candle) => ({ ...candle, close: candle.close + offset })),
      EMA_PERIOD,
    )
    if (emaPoints.length > 0) emaSeriesApi.setData(emaPoints)

    chartRef.current = chart
    candleRef.current = candleSeries
    emaRef.current = emaSeriesApi

    const observer = new ResizeObserver(() => {
      if (container) chart.applyOptions({ width: container.clientWidth })
    })
    observer.observe(container)

    return () => {
      observer.disconnect()
      chart.remove()
      chartRef.current = null
      candleRef.current = null
      emaRef.current = null
      markersRef.current = null
      priceLinesRef.current = []
    }
  }, [candles, height, offset])

  // ----- bot levels (repaint on every poll) --------------------------------
  useEffect(() => {
    const series = candleRef.current
    if (!series) return

    for (const line of priceLinesRef.current) {
      try {
        series.removePriceLine(line)
      } catch {
        // Series already disposed with the chart.
      }
    }
    priceLinesRef.current = []

    const add = (
      price: number | null,
      color: string,
      lineStyle: LineStyle,
      title: string,
    ): void => {
      if (price === null || !Number.isFinite(price) || price <= 0) return
      priceLinesRef.current.push(
        series.createPriceLine({
          price,
          color,
          lineWidth: 1,
          lineStyle,
          axisLabelVisible: true,
          title,
        }),
      )
    }

    add(levels?.armedBuyStop ?? null, '#16A34A', LineStyle.Dashed, 'ARMED BUY STOP')
    add(levels?.armedSellStop ?? null, '#DC2626', LineStyle.Dashed, 'ARMED SELL STOP')
    add(levels?.activeEntry ?? null, '#2563EB', LineStyle.Solid, 'ENTRY')
    add(levels?.activeSl ?? null, '#B8860B', LineStyle.Dashed, 'TRAILING SL')

    // Price lines are not part of the automatic price scale: include the bot's
    // live levels in the autoscale range so an armed stop is never off-screen.
    const levelValues = [
      levels?.armedBuyStop,
      levels?.armedSellStop,
      levels?.activeEntry,
      levels?.activeSl,
    ].filter((value): value is number => typeof value === 'number' && Number.isFinite(value) && value > 0)

    series.applyOptions({
      autoscaleInfoProvider: (original: () => { priceRange: { minValue: number; maxValue: number } | null; margins?: { above: number; below: number } } | null) => {
        const base = original()
        if (!base || !base.priceRange || levelValues.length === 0) return base
        return {
          ...base,
          priceRange: {
            minValue: Math.min(base.priceRange.minValue, ...levelValues),
            maxValue: Math.max(base.priceRange.maxValue, ...levelValues),
          },
        }
      },
    })
    chartRef.current?.priceScale('right').applyOptions({ autoScale: true })
  }, [levels, candles])

  // ----- entry / exit markers ---------------------------------------------
  useEffect(() => {
    const series = candleRef.current
    const chart = chartRef.current
    if (!series || !chart || candles.length === 0) return

    const first = candles[0]!.time
    const last = candles[candles.length - 1]!.time

    const markers: SeriesMarker<Time>[] = []
    for (const signal of signals) {
      const time = Math.floor(new Date(signal.at).getTime() / 1000)
      if (!Number.isFinite(time) || time < first || time > last) continue

      if (signal.event === 'ENTRY') {
        markers.push({
          time: time as Time,
          position: signal.side === 'BUY' ? 'belowBar' : 'aboveBar',
          color: signal.side === 'BUY' ? '#16A34A' : '#DC2626',
          shape: signal.side === 'BUY' ? 'arrowUp' : 'arrowDown',
          text: `${signal.side} ${fmt(signal.price)}`,
        })
      } else if (signal.event === 'CLOSE') {
        markers.push({
          time: time as Time,
          position: 'aboveBar',
          color: '#5B6475',
          shape: 'circle',
          text: `CLOSE ${fmt(signal.price)}`,
        })
      }
    }

    markers.sort((a, b) => (a.time as number) - (b.time as number))

    if (markersRef.current) {
      markersRef.current.setMarkers(markers)
    } else {
      markersRef.current = createSeriesMarkers(series, markers)
    }
  }, [signals, candles])

  const hasCandles = candles.length > 0

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="text-sm font-semibold">{title}</h2>
          <p className="text-[11px] text-muted">
            Candles + 50-EMA, armed stop triggers, the live entry and its moving trailing stop.
            {offset !== 0 && ' Price axis aligned to the master feed.'}
          </p>
        </div>
        <span className="flex items-center gap-1.5 text-[10px] uppercase tracking-wider text-muted">
          <span
            className={cn(
              'h-1.5 w-1.5 rounded-full',
              status === 'ready' ? 'bg-success' : status === 'error' ? 'bg-warning' : 'bg-muted',
            )}
            aria-hidden="true"
          />
          {status === 'ready' ? 'live' : status === 'error' ? 'offline' : 'loading'}
        </span>
      </div>

      {levels ? (
        <BrainReadout levels={levels} state={state} />
      ) : (
        <div className="rounded-xl border border-dashed border-border bg-surface/60 p-3 text-[11px] text-muted">
          Bot levels appear as soon as the master sends its first heartbeat.
        </div>
      )}

      <div className="relative w-full overflow-hidden rounded-xl border border-border bg-surface" style={{ height }}>
        {(status === 'loading' || !hasCandles) && status !== 'error' && (
          <div className="absolute inset-0 z-10 p-3" aria-hidden="true">
            <Skeleton className="h-full w-full" />
          </div>
        )}
        {status === 'error' && (
          <div className="absolute inset-0 z-20 flex flex-col items-center justify-center gap-2 px-6 text-center">
            <p className="text-sm font-semibold">Market data could not load</p>
            <p className="max-w-sm text-xs text-muted">
              The candle feed is unavailable right now. Bot levels below still update from the EA.
            </p>
            <Button size="sm" variant="outline" onClick={() => setRetryKey((key) => key + 1)}>
              <RefreshCw aria-hidden="true" /> Retry
            </Button>
          </div>
        )}
        {status === 'empty' && (
          <div className="absolute inset-0 z-20 flex items-center justify-center px-6 text-center text-xs text-muted">
            No market data for this range yet.
          </div>
        )}
        <div ref={containerRef} className="h-full w-full" />
      </div>
    </div>
  )
}
