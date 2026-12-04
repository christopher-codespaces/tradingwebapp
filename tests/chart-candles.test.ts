import { beforeEach, describe, expect, it, vi } from 'vitest'
import { NextRequest } from 'next/server'

vi.mock('@/lib/supabase/server', () => ({
  createSupabaseServerClient: vi.fn(),
}))

import { GET } from '@/app/api/chart/candles/route'
import { createSupabaseServerClient } from '@/lib/supabase/server'

function makeClient(user: { id: string } | null, subscription: { status: string; plan: string } | null) {
  return {
    auth: {
      getUser: vi.fn().mockResolvedValue({ data: { user } }),
    },
    from: vi.fn().mockReturnValue({
      select: vi.fn().mockReturnValue({
        eq: vi.fn().mockReturnValue({
          maybeSingle: vi.fn().mockResolvedValue({ data: subscription }),
        }),
      }),
    }),
  }
}

beforeEach(() => {
  vi.clearAllMocks()
  vi.unstubAllGlobals()
})

describe('/api/chart/candles', () => {
  it('returns 401 when unauthenticated', async () => {
    ;(createSupabaseServerClient as unknown as ReturnType<typeof vi.fn>).mockResolvedValue(
      makeClient(null, null),
    )
    const req = new NextRequest('http://localhost/api/chart/candles')
    const res = await GET(req)
    expect(res.status).toBe(401)
  })

  it('returns 403 when unsubscribed', async () => {
    ;(createSupabaseServerClient as unknown as ReturnType<typeof vi.fn>).mockResolvedValue(
      makeClient({ id: 'user-1' }, { status: 'past_due', plan: 'pro' }),
    )
    const req = new NextRequest('http://localhost/api/chart/candles')
    const res = await GET(req)
    expect(res.status).toBe(403)
  })

  it('returns 400 on bad params', async () => {
    ;(createSupabaseServerClient as unknown as ReturnType<typeof vi.fn>).mockResolvedValue(
      makeClient({ id: 'user-1' }, { status: 'active', plan: 'pro' }),
    )
    const req = new NextRequest('http://localhost/api/chart/candles?interval=2h')
    const res = await GET(req)
    expect(res.status).toBe(400)
  })

  it('returns candles on happy path', async () => {
    ;(createSupabaseServerClient as unknown as ReturnType<typeof vi.fn>).mockResolvedValue(
      makeClient({ id: 'user-1' }, { status: 'active', plan: 'pro' }),
    )
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        ok: true,
        json: async () => [[1700000000000, '1', '2', '0.5', '1.5']],
      }),
    )
    const req = new NextRequest('http://localhost/api/chart/candles?interval=1m&limit=10')
    const res = await GET(req)
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(Array.isArray(body.candles)).toBe(true)
    expect(body.candles.length).toBe(1)
  })
})
