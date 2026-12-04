'use client'

import { Area, AreaChart, ResponsiveContainer, Tooltip, YAxis } from 'recharts'
import { formatMoney } from '@/lib/utils'

export interface EquityPoint {
  index: number
  equity: number
}

export function EquityCurve({ data, currency = 'USD' }: { data: EquityPoint[]; currency?: string }) {
  if (data.length < 2) {
    return (
      <div className="flex h-32 items-center justify-center rounded-lg border border-dashed border-border text-xs text-muted">
        Not enough closed trades yet to plot a curve.
      </div>
    )
  }

  return (
    <div className="h-32 w-full" role="img" aria-label="Cumulative master P&L curve">
      <ResponsiveContainer width="100%" height="100%">
        <AreaChart data={data} margin={{ top: 4, right: 0, bottom: 0, left: 0 }}>
          <defs>
            <linearGradient id="equityFill" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#D4AF37" stopOpacity={0.35} />
              <stop offset="100%" stopColor="#D4AF37" stopOpacity={0} />
            </linearGradient>
          </defs>
          <YAxis hide domain={['dataMin', 'dataMax']} />
          <Tooltip
            contentStyle={{
              background: '#FFFFFF',
              border: '1px solid #E6E2D8',
              borderRadius: 8,
              fontSize: 12,
              color: '#0F172A',
            }}
            labelFormatter={() => ''}
            formatter={(value: number | string) => [
              formatMoney(Number(value), currency, { signed: true }),
              'Cumulative',
            ]}
          />
          <Area
            type="monotone"
            dataKey="equity"
            stroke="#D4AF37"
            strokeWidth={2}
            fill="url(#equityFill)"
            dot={false}
            isAnimationActive={false}
          />
        </AreaChart>
      </ResponsiveContainer>
    </div>
  )
}
