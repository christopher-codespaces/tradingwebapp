import { NextResponse, type NextRequest } from 'next/server'
import { z } from 'zod'
import { createSupabaseServerClient } from '@/lib/supabase/server'
import { getMt5Adapter } from '@/lib/mt5/tickerall.adapter'
import {
  BrokerRejectionError,
  InvalidCredentialsError,
  InvestorPasswordError,
  TransientBrokerError,
} from '@/lib/mt5/adapter'
import { rateLimit } from '@/lib/rate-limit'
import { logger } from '@/lib/logging'

/**
 * Provision (or re-verify) an MT5 account with MetaApi.
 *
 * The password is used once, in this handler, to create the MetaApi account.
 * It is never echoed back, never logged, and never persisted here — the client
 * posts the verified `metaapiAccountId` to a server action which encrypts the
 * password with AES-256-GCM before saving it.
 */
export const runtime = 'nodejs'
export const maxDuration = 60
export const dynamic = 'force-dynamic'

const requestSchema = z.discriminatedUnion('mode', [
  z.object({
    mode: z.literal('new'),
    login: z.string().regex(/^\d{3,12}$/, 'Login must be 3-12 digits'),
    password: z.string().min(1).max(128),
    server: z.string().min(2).max(120),
    currency: z.enum(['USD', 'ZAR']).default('USD'),
    accountName: z.string().min(1).max(80).default('GoldPulse account'),
  }),
  z.object({
    mode: z.literal('existing'),
    metaapiAccountId: z.string().uuid(),
  }),
])

export async function POST(request: NextRequest): Promise<NextResponse> {
  const supabase = await createSupabaseServerClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()

  if (!user) {
    return NextResponse.json({ error: 'Not authenticated' }, { status: 401 })
  }

  const limit = rateLimit(`mt5-test:${user.id}`, { limit: 5, windowMs: 60_000 })
  if (!limit.ok) {
    return NextResponse.json(
      { error: 'Too many connection attempts. Please wait a minute.' },
      { status: 429 },
    )
  }

  let body: unknown
  try {
    body = await request.json()
  } catch {
    return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 })
  }

  const parsed = requestSchema.safeParse(body)
  if (!parsed.success) {
    return NextResponse.json(
      { error: 'Invalid request', detail: parsed.error.issues[0]?.message ?? 'Invalid input' },
      { status: 400 },
    )
  }

  let adapter: ReturnType<typeof getMt5Adapter>
  try {
    adapter = getMt5Adapter()
  } catch (error) {
    return NextResponse.json(
      {
        ok: false,
        error:
          error instanceof Error
            ? error.message
            : 'MT5 provider is not configured on this server.',
      },
      { status: 503 },
    )
  }

  try {
    if (parsed.data.mode === 'new') {
      const provisioned = await adapter.provisionAccount({
        login: parsed.data.login,
        password: parsed.data.password,
        server: parsed.data.server,
        accountName: parsed.data.accountName,
        currency: parsed.data.currency,
      })

      const verified = await adapter.verifyConnection(provisioned.accountId)
      if (!verified.ok) {
        await adapter.deprovisionAccount(provisioned.accountId).catch(() => undefined)
        return NextResponse.json(
          { ok: false, error: verified.error ?? 'The account could not be verified.' },
          { status: 422 },
        )
      }

      return NextResponse.json({
        ok: true,
        metaapiAccountId: provisioned.accountId,
        accountNumber: verified.accountNumber,
        balance: verified.balance,
        equity: verified.equity,
        currency: verified.currency,
        server: parsed.data.server,
        login: parsed.data.login,
      })
    }

    const verified = await adapter.verifyConnection(parsed.data.metaapiAccountId)
    return NextResponse.json(
      {
        ok: verified.ok,
        metaapiAccountId: parsed.data.metaapiAccountId,
        accountNumber: verified.accountNumber,
        balance: verified.balance,
        equity: verified.equity,
        currency: verified.currency,
        error: verified.error,
      },
      { status: verified.ok ? 200 : 422 },
    )
  } catch (error) {
    if (error instanceof InvalidCredentialsError) {
      return NextResponse.json({ ok: false, error: error.message }, { status: 422 })
    }
    if (error instanceof InvestorPasswordError) {
      return NextResponse.json({ ok: false, error: error.message }, { status: 422 })
    }
    if (error instanceof BrokerRejectionError) {
      return NextResponse.json(
        { ok: false, error: `Broker rejected the connection: ${error.message}` },
        { status: 422 },
      )
    }
    if (error instanceof TransientBrokerError) {
      return NextResponse.json(
        { ok: false, error: 'The MT5 provider is busy. Please try again in a few seconds.' },
        { status: 503 },
      )
    }

    logger.error(
      { userId: user.id, error: error instanceof Error ? error.message : 'unknown' },
      'mt5 test-connection failed',
    )
    return NextResponse.json(
      { ok: false, error: 'Could not verify the account. Check your server and credentials.' },
      { status: 500 },
    )
  }
}
