'use client'

import { useMemo, useState, useTransition } from 'react'
import { useRouter } from 'next/navigation'
import { toast } from 'sonner'
import {
  ArrowLeft,
  ArrowRight,
  BadgeCheck,
  Check,
  Lock,
  Server,
  ShieldCheck,
  KeyRound,
  SlidersHorizontal,
} from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Badge } from '@/components/ui/badge'
import { Slider } from '@/components/ui/slider'
import { Select } from '@/components/ui/select'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { saveAccount } from '@/app/actions/account'
import { cn, formatMoney, formatPercent } from '@/lib/utils'

const BROKER_SERVERS = [
  'XMGlobal-MT5',
  'XMGlobal-MT5 2',
  'XMGlobal-MT5 3',
  'XMGlobal-MT5 4',
  'Exness-MT5Real',
  'Exness-MT5Real2',
  'Exness-MT5Real3',
  'Exness-MT5Trial8',
  'MetaQuotes-Demo',
  'ICMarketsSC-MT5',
  'Pepperstone-MT5-Live01',
  'FPMarkets-Live',
  'Tickmill-Live',
  'Deriv-Server',
]

const STEPS = [
  { id: 1, label: 'Broker', icon: Server },
  { id: 2, label: 'Credentials', icon: KeyRound },
  { id: 3, label: 'Risk', icon: SlidersHorizontal },
  { id: 4, label: 'Verify', icon: ShieldCheck },
] as const

interface VerifiedState {
  metaapiAccountId: string
  accountNumber?: string
  balance?: number
  equity?: number
  currency?: string
}

export function ConnectWizard({ liveTrading }: { liveTrading: boolean }) {
  const router = useRouter()
  const [step, setStep] = useState(1)
  const [pending, startTransition] = useTransition()
  const [testing, setTesting] = useState(false)

  const [server, setServer] = useState('')
  const [login, setLogin] = useState('')
  const [password, setPassword] = useState('')
  const [currency, setCurrency] = useState<'USD' | 'ZAR'>('USD')

  const [riskPct, setRiskPct] = useState(0.75)
  const [maxTradesPerDay, setMaxTradesPerDay] = useState(2)
  const [profitTarget, setProfitTarget] = useState(30)
  const [maxLoss, setMaxLoss] = useState(25)
  const [symbolOverride, setSymbolOverride] = useState('')

  const [verified, setVerified] = useState<VerifiedState | null>(null)
  const [error, setError] = useState<string | null>(null)

  const credentialsValid = useMemo(
    () => /^\d{3,12}$/.test(login) && password.length >= 1 && server.trim().length >= 2,
    [login, password, server],
  )

  const serverOptions = useMemo(() => {
    const query = server.trim().toLowerCase()
    if (!query) return BROKER_SERVERS.slice(0, 8)
    const matches = BROKER_SERVERS.filter((item) => item.toLowerCase().includes(query))
    return matches.length > 0 ? matches.slice(0, 8) : []
  }, [server])

  const applyCurrencyDefaults = (next: 'USD' | 'ZAR') => {
    setCurrency(next)
    setProfitTarget(next === 'ZAR' ? 500 : 30)
    setMaxLoss(next === 'ZAR' ? 500 : 25)
  }

  const handleTest = async () => {
    setError(null)
    setTesting(true)
    setVerified(null)
    try {
      const response = await fetch('/api/mt5/test-connection', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ mode: 'new', login, password, server, currency }),
      })
      const payload: unknown = await response.json()
      const data = payload as {
        ok?: boolean
        error?: string
        metaapiAccountId?: string
        accountNumber?: string
        balance?: number
        equity?: number
        currency?: string
      }

      if (!response.ok || !data.ok || !data.metaapiAccountId) {
        setError(data.error ?? 'The account could not be verified.')
        return
      }

      setVerified({
        metaapiAccountId: data.metaapiAccountId,
        accountNumber: data.accountNumber,
        balance: data.balance,
        equity: data.equity,
        currency: data.currency,
      })
      toast.success('Account verified')
    } catch {
      setError('Network error while verifying the account. Please try again.')
    } finally {
      setTesting(false)
    }
  }

  const handleSave = () => {
    if (!verified) return
    startTransition(async () => {
      const result = await saveAccount({
        login,
        password,
        server,
        metaapiAccountId: verified.metaapiAccountId,
        accountNumber: verified.accountNumber,
        currency,
        riskPct,
        maxTradesPerDay,
        dailyProfitTarget: profitTarget,
        dailyMaxLoss: maxLoss,
        symbolOverride: symbolOverride.trim() || undefined,
      })

      if (!result.ok) {
        setError(result.error ?? 'Could not save the account.')
        toast.error(result.error ?? 'Could not save the account.')
        return
      }

      toast.success('Account connected. Your risk settings are live.')
      setPassword('')
      router.push('/dashboard')
      router.refresh()
    })
  }

  return (
    <div className="space-y-5">
      <ol className="flex items-center gap-1 overflow-x-auto pb-1" aria-label="Connection steps">
        {STEPS.map((item, index) => {
          const active = step === item.id
          const complete = step > item.id
          return (
            <li key={item.id} className="flex flex-1 items-center gap-1">
              <div
                className={cn(
                  'flex min-w-0 flex-1 items-center gap-2 rounded-lg border px-2.5 py-2',
                  active
                    ? 'border-gold/40 bg-gold-muted'
                    : complete
                      ? 'border-border bg-surface'
                      : 'border-border/60 bg-surface/40',
                )}
                aria-current={active ? 'step' : undefined}
              >
                <span
                  className={cn(
                    'flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-[10px] font-semibold',
                    active
                      ? 'bg-gold-gradient text-[#12100A]'
                      : complete
                        ? 'bg-success/15 text-success'
                        : 'bg-surface-2 text-muted',
                  )}
                >
                  {complete ? <Check className="h-3 w-3" /> : item.id}
                </span>
                <span
                  className={cn(
                    'hidden truncate text-[11px] font-medium sm:block',
                    active ? 'text-gold' : 'text-muted',
                  )}
                >
                  {item.label}
                </span>
              </div>
              {index < STEPS.length - 1 && <span className="h-px w-2 bg-border" aria-hidden="true" />}
            </li>
          )
        })}
      </ol>

      <div className="rounded-xl border border-border bg-surface p-5 sm:p-6">
        {step === 1 && (
          <div className="space-y-4">
            <div>
              <h2 className="text-sm font-semibold">Where is your account hosted?</h2>
              <p className="mt-1 text-xs text-muted">
                Type or select the exact server name shown in MetaTrader 5 under File → Open an
                account.
              </p>
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="server">Broker server</Label>
              <Input
                id="server"
                list="broker-servers"
                value={server}
                onChange={(event) => setServer(event.target.value)}
                placeholder="e.g. XMGlobal-MT5"
                autoComplete="off"
                aria-describedby="server-hint"
              />
              <datalist id="broker-servers">
                {serverOptions.map((option) => (
                  <option key={option} value={option} />
                ))}
              </datalist>
              <p id="server-hint" className="text-[11px] text-muted">
                Any MT5 broker works. Common servers: {BROKER_SERVERS.slice(0, 3).join(', ')}.
              </p>
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="account-currency">Account currency</Label>
              <Select
                id="account-currency"
                value={currency}
                onChange={(event) => applyCurrencyDefaults(event.target.value as 'USD' | 'ZAR')}
              >
                <option value="USD">USD — US dollar</option>
                <option value="ZAR">ZAR — South African rand</option>
              </Select>
              <p className="text-[11px] text-muted">
                Position sizing uses your broker&apos;s tick value, so the currency is informational
                — but it sets the default profit target and max loss.
              </p>
            </div>
          </div>
        )}

        {step === 2 && (
          <div className="space-y-4">
            <div>
              <h2 className="text-sm font-semibold">MT5 credentials</h2>
              <p className="mt-1 text-xs text-muted">
                Use the login number and the <strong className="text-foreground">trading</strong>{' '}
                password (the one you use to place trades, not the investor password).
              </p>
            </div>

            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor="login">Login number</Label>
                <Input
                  id="login"
                  inputMode="numeric"
                  pattern="[0-9]*"
                  value={login}
                  onChange={(event) => setLogin(event.target.value.replace(/\D/g, '').slice(0, 12))}
                  placeholder="12345678"
                  autoComplete="off"
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="password">Trading password</Label>
                <Input
                  id="password"
                  type="password"
                  value={password}
                  onChange={(event) => setPassword(event.target.value)}
                  placeholder="••••••••"
                  autoComplete="new-password"
                />
                <p className="text-[11px] text-muted">Write-only — never shown again.</p>
              </div>
            </div>

            <Alert variant="gold">
              <Lock aria-hidden="true" />
              <AlertDescription>
                Your password is encrypted with AES-256-GCM before it is stored. It is never
                returned by an API, written to a log, or sent to your browser again. An investor
                (read-only) password will be rejected because it cannot place trades.
              </AlertDescription>
            </Alert>
          </div>
        )}

        {step === 3 && (
          <div className="space-y-5">
            <div>
              <h2 className="text-sm font-semibold">Your guardrails</h2>
              <p className="mt-1 text-xs text-muted">
                These limits are enforced server-side on every signal. You can change them later.
              </p>
            </div>

            <div>
              <div className="flex items-center justify-between">
                <Label htmlFor="risk">Risk per trade</Label>
                <span className="text-sm font-semibold tabular-nums text-gold">
                  {formatPercent(riskPct, 2)}
                </span>
              </div>
              <Slider
                id="risk"
                className="mt-3"
                min={0.25}
                max={1}
                step={0.05}
                value={[riskPct]}
                onValueChange={(values) => setRiskPct(values[0] ?? 0.75)}
                aria-label="Risk per trade percentage"
              />
              <div className="mt-1 flex justify-between text-[10px] text-muted">
                <span>0.25%</span>
                <span>0.75% default</span>
                <span>1.00%</span>
              </div>
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="max-trades">Max trades per day</Label>
              <Select
                id="max-trades"
                value={String(maxTradesPerDay)}
                onChange={(event) => setMaxTradesPerDay(Number(event.target.value))}
              >
                {[1, 2, 3].map((value) => (
                  <option key={value} value={value}>
                    {value} trade{value === 1 ? '' : 's'} per day
                  </option>
                ))}
              </Select>
            </div>

            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor="profit-target">Daily profit target</Label>
                <Input
                  id="profit-target"
                  type="number"
                  min={0}
                  step={1}
                  value={profitTarget}
                  onChange={(event) => setProfitTarget(Math.max(0, Number(event.target.value)))}
                />
                <p className="text-[11px] text-muted">
                  {formatMoney(profitTarget, currency)} — new entries stop once hit.
                </p>
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="max-loss">Daily max loss</Label>
                <Input
                  id="max-loss"
                  type="number"
                  min={0}
                  step={1}
                  value={maxLoss}
                  onChange={(event) => setMaxLoss(Math.max(0, Number(event.target.value)))}
                />
                <p className="text-[11px] text-muted">
                  {formatMoney(maxLoss, currency)} — circuit breaker for the day.
                </p>
              </div>
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="symbol-override">Gold symbol override (optional)</Label>
              <Input
                id="symbol-override"
                value={symbolOverride}
                onChange={(event) => setSymbolOverride(event.target.value.toUpperCase())}
                placeholder="Leave empty to auto-detect (XAUUSD, GOLD, XAUUSDm…)"
              />
            </div>
          </div>
        )}

        {step === 4 && (
          <div className="space-y-4">
            <div>
              <h2 className="text-sm font-semibold">Verify and save</h2>
              <p className="mt-1 text-xs text-muted">
                We connect to the broker through TickerAll and confirm the account can trade before
                anything is stored.
              </p>
            </div>

            <dl className="grid gap-2 rounded-lg border border-border bg-background p-3 text-xs sm:grid-cols-2">
              <div className="flex justify-between gap-2 sm:block">
                <dt className="text-muted">Server</dt>
                <dd className="font-medium">{server || '—'}</dd>
              </div>
              <div className="flex justify-between gap-2 sm:block">
                <dt className="text-muted">Login</dt>
                <dd className="font-mono font-medium">{login || '—'}</dd>
              </div>
              <div className="flex justify-between gap-2 sm:block">
                <dt className="text-muted">Currency</dt>
                <dd className="font-medium">{currency}</dd>
              </div>
              <div className="flex justify-between gap-2 sm:block">
                <dt className="text-muted">Risk / day</dt>
                <dd className="font-medium tabular-nums">
                  {formatPercent(riskPct, 2)} · {maxTradesPerDay} trades
                </dd>
              </div>
            </dl>

            {error && (
              <Alert variant="danger">
                <AlertDescription>{error}</AlertDescription>
              </Alert>
            )}

            {verified ? (
              <div className="flex flex-col gap-2 rounded-lg border border-success/30 bg-success/10 p-3 text-sm text-success sm:flex-row sm:items-center sm:justify-between">
                <span className="flex items-center gap-2 font-medium">
                  <BadgeCheck className="h-4 w-4" aria-hidden="true" />
                  Verified: Account #{verified.accountNumber ?? login} connected
                </span>
                <span className="text-xs">
                  {verified.balance !== undefined
                    ? `Balance ${formatMoney(verified.balance, verified.currency ?? currency)}`
                    : 'Balance unavailable'}
                </span>
              </div>
            ) : (
              <p className="text-xs text-muted">
                Nothing is saved until the connection is verified.
              </p>
            )}

            <div className="flex flex-col gap-2 sm:flex-row">
              <Button
                type="button"
                variant="secondary"
                onClick={handleTest}
                loading={testing}
                className="sm:w-auto"
              >
                {verified ? 'Re-test connection' : 'Test connection'}
              </Button>
              <Button
                type="button"
                onClick={handleSave}
                loading={pending}
                disabled={!verified}
                className="sm:w-auto"
              >
                Save &amp; finish
              </Button>
            </div>

            {!liveTrading && (
              <p className="text-[11px] text-muted">
                Your plan is not active yet — you can connect and verify the account now, and the
                bot unlocks as soon as billing is settled.
              </p>
            )}
          </div>
        )}

        <div className="mt-6 flex items-center justify-between border-t border-border pt-4">
          <Button
            type="button"
            variant="ghost"
            onClick={() => setStep((value) => Math.max(1, value - 1))}
            disabled={step === 1}
          >
            <ArrowLeft aria-hidden="true" /> Back
          </Button>

          {step < 4 ? (
            <Button
              type="button"
              onClick={() => setStep((value) => Math.min(4, value + 1))}
              disabled={(step === 1 && server.trim().length < 2) || (step === 2 && !credentialsValid)}
            >
              Continue <ArrowRight aria-hidden="true" />
            </Button>
          ) : (
            <Badge variant="muted">Step 4 of 4</Badge>
          )}
        </div>
      </div>
    </div>
  )
}
