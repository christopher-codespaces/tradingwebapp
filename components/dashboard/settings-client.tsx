'use client'

import { useState, useTransition } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { toast } from 'sonner'
import {
  Bell,
  CheckCircle2,
  KeyRound,
  Link2,
  LogOut,
  Mail,
  ShieldCheck,
  UserRound,
} from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Switch } from '@/components/ui/switch'
import { saveNotificationPrefs } from '@/app/actions/preferences'
import { createSupabaseBrowserClient } from '@/lib/supabase/client'
import type { NotificationPrefs } from '@/lib/preferences/store'
import { formatDate, formatDateTime, relativeTime } from '@/lib/utils'

export interface SettingsAccount {
  id: string
  login: string
  brokerServer: string
  currency: string
  connectionStatus: string
  isBotEnabled: boolean
  lastVerifiedAt: string | null
}

export interface SettingsProfile {
  email: string
  fullName: string | null
  role: string
  createdAt: string
  isAdmin: boolean
}

export interface SettingsSubscription {
  plan: string
  status: string
  provider: string
  currentPeriodEnd: string | null
}

const NOTIFICATIONS: { key: keyof NotificationPrefs; label: string; hint: string }[] = [
  {
    key: 'tradeAlerts',
    label: 'Trade alerts',
    hint: 'An email when the bot opens or closes a mirrored position.',
  },
  {
    key: 'dailySummary',
    label: 'Daily summary',
    hint: 'End-of-day recap with realized P&L and guardrail usage.',
  },
  {
    key: 'riskAlerts',
    label: 'Risk alerts',
    hint: 'A warning when a daily loss or profit lockout trips.',
  },
  {
    key: 'productUpdates',
    label: 'Product updates',
    hint: 'Occasional notes about new features and maintenance windows.',
  },
]

export function SettingsClient({
  profile,
  subscription,
  accounts,
  preferences,
}: {
  profile: SettingsProfile
  subscription: SettingsSubscription | null
  accounts: SettingsAccount[]
  preferences: NotificationPrefs
}) {
  const router = useRouter()
  const [prefs, setPrefs] = useState<NotificationPrefs>(preferences)
  const [savingPrefs, startSavingPrefs] = useTransition()
  const [password, setPassword] = useState('')
  const [confirmPassword, setConfirmPassword] = useState('')
  const [passwordError, setPasswordError] = useState<string | null>(null)
  const [changingPassword, setChangingPassword] = useState(false)

  const updatePref = (key: keyof NotificationPrefs, value: boolean) => {
    const next = { ...prefs, [key]: value }
    setPrefs(next)
    startSavingPrefs(async () => {
      const result = await saveNotificationPrefs({ prefs: next })
      if (!result.ok) {
        toast.error(result.error ?? 'Could not save notifications')
        setPrefs(prefs)
        return
      }
      toast.success('Notification preferences saved')
      router.refresh()
    })
  }

  const changePassword = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    setPasswordError(null)

    if (password.length < 8) {
      setPasswordError('Use at least 8 characters.')
      return
    }
    if (password !== confirmPassword) {
      setPasswordError('Passwords do not match.')
      return
    }

    const supabase = createSupabaseBrowserClient()
    if (!supabase) {
      setPasswordError('Authentication is not configured.')
      return
    }

    setChangingPassword(true)
    const { error } = await supabase.auth.updateUser({ password })
    setChangingPassword(false)

    if (error) {
      setPasswordError(error.message)
      return
    }
    setPassword('')
    setConfirmPassword('')
    toast.success('Password updated')
  }

  const signOut = async () => {
    const supabase = createSupabaseBrowserClient()
    if (supabase) await supabase.auth.signOut()
    router.push('/login')
    router.refresh()
  }

  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-xl font-semibold tracking-tight">Settings</h1>
        <p className="mt-1 text-xs text-muted">
          Your profile, connected accounts, notifications and security.
        </p>
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <div className="rounded-xl border border-border bg-surface p-5">
          <div className="flex items-center gap-2">
            <UserRound className="h-4 w-4 text-gold" aria-hidden="true" />
            <h2 className="text-sm font-semibold">Profile</h2>
          </div>

          <div className="mt-4 flex items-center gap-3">
            <span className="flex h-11 w-11 items-center justify-center rounded-full border border-gold/40 bg-gold-muted text-sm font-semibold text-gold-ink">
              {(profile.fullName ?? profile.email).slice(0, 2).toUpperCase()}
            </span>
            <div className="min-w-0">
              <p className="truncate text-sm font-semibold">{profile.fullName ?? 'No name set'}</p>
              <p className="flex items-center gap-1.5 truncate text-xs text-muted">
                <Mail className="h-3 w-3" aria-hidden="true" /> {profile.email}
              </p>
            </div>
          </div>

          <dl className="mt-4 grid grid-cols-2 gap-3 border-t border-border pt-4 text-xs">
            <div>
              <dt className="text-muted">Role</dt>
              <dd className="mt-1">
                <Badge variant={profile.isAdmin ? 'gold' : 'muted'}>
                  {profile.isAdmin ? 'ADMIN' : 'SUBSCRIBER'}
                </Badge>
              </dd>
            </div>
            <div>
              <dt className="text-muted">Access</dt>
              <dd className="mt-1">
                {profile.isAdmin ? (
                  <span className="flex items-center gap-1 font-medium text-gold-ink">
                    <ShieldCheck className="h-3 w-3" aria-hidden="true" /> Full internal
                  </span>
                ) : (
                  <span className="font-medium">
                    {subscription?.plan ?? 'starter'} · {subscription?.status ?? 'none'}
                  </span>
                )}
              </dd>
            </div>
            <div>
              <dt className="text-muted">Member since</dt>
              <dd className="mt-1 font-medium">{formatDate(profile.createdAt)}</dd>
            </div>
            <div>
              <dt className="text-muted">Plan</dt>
              <dd className="mt-1 font-medium">
                {profile.isAdmin
                  ? 'Comped internal'
                  : subscription
                    ? `${subscription.plan} (${subscription.provider})`
                    : 'No subscription'}
              </dd>
            </div>
          </dl>

          {!profile.isAdmin && (
            <Button asChild variant="outline" size="sm" className="mt-4">
              <Link href="/dashboard/billing">Manage billing</Link>
            </Button>
          )}
        </div>

        <div className="rounded-xl border border-border bg-surface p-5">
          <div className="flex items-center gap-2">
            <Bell className="h-4 w-4 text-gold" aria-hidden="true" />
            <h2 className="text-sm font-semibold">Notifications</h2>
            {savingPrefs && <span className="text-[10px] text-muted">saving…</span>}
          </div>

          <ul className="mt-3 divide-y divide-border">
            {NOTIFICATIONS.map((item) => (
              <li key={item.key} className="flex items-start justify-between gap-4 py-3">
                <div>
                  <p className="text-xs font-medium">{item.label}</p>
                  <p className="mt-0.5 text-[11px] leading-relaxed text-muted">{item.hint}</p>
                </div>
                <Switch
                  checked={prefs[item.key]}
                  onCheckedChange={(value) => updatePref(item.key, value)}
                  aria-label={item.label}
                />
              </li>
            ))}
          </ul>
        </div>
      </div>

      <div className="rounded-xl border border-border bg-surface p-5">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Link2 className="h-4 w-4 text-gold" aria-hidden="true" />
            <h2 className="text-sm font-semibold">Connected MT5 accounts</h2>
          </div>
          <Button asChild variant="outline" size="sm">
            <Link href="/dashboard/connect">Manage</Link>
          </Button>
        </div>

        {accounts.length === 0 ? (
          <p className="mt-3 rounded-lg border border-dashed border-border px-4 py-6 text-center text-xs text-muted">
            No MT5 account connected yet.
          </p>
        ) : (
          <ul className="mt-3 divide-y divide-border">
            {accounts.map((account) => (
              <li key={account.id} className="flex flex-wrap items-center justify-between gap-2 py-2.5">
                <div>
                  <p className="text-xs font-medium">
                    {account.brokerServer} · #{account.login}
                  </p>
                  <p className="text-[10px] text-muted">
                    {account.currency} · verified {relativeTime(account.lastVerifiedAt)}
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  {account.isBotEnabled && <Badge variant="success">Bot running</Badge>}
                  <Badge
                    variant={
                      account.connectionStatus === 'connected'
                        ? 'success'
                        : account.connectionStatus === 'error'
                          ? 'danger'
                          : 'muted'
                    }
                  >
                    {account.connectionStatus}
                  </Badge>
                </div>
              </li>
            ))}
          </ul>
        )}
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <form onSubmit={changePassword} className="rounded-xl border border-border bg-surface p-5">
          <div className="flex items-center gap-2">
            <KeyRound className="h-4 w-4 text-gold" aria-hidden="true" />
            <h2 className="text-sm font-semibold">Password &amp; security</h2>
          </div>
          <p className="mt-1 text-[11px] text-muted">
            Changing your password signs out other sessions on their next request.
          </p>

          <div className="mt-4 space-y-3">
            <div className="space-y-1.5">
              <Label htmlFor="new-password">New password</Label>
              <Input
                id="new-password"
                type="password"
                autoComplete="new-password"
                value={password}
                onChange={(event) => setPassword(event.target.value)}
                placeholder="At least 8 characters"
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="confirm-password">Confirm new password</Label>
              <Input
                id="confirm-password"
                type="password"
                autoComplete="new-password"
                value={confirmPassword}
                onChange={(event) => setConfirmPassword(event.target.value)}
                placeholder="Repeat password"
              />
            </div>
            {passwordError && <p className="text-xs text-danger">{passwordError}</p>}
            <Button type="submit" size="sm" loading={changingPassword}>
              Update password
            </Button>
          </div>
        </form>

        <div className="rounded-xl border border-border bg-surface p-5">
          <h2 className="text-sm font-semibold">Session</h2>
          <p className="mt-1 text-[11px] leading-relaxed text-muted">
            Signed in as {profile.email}
            {subscription?.currentPeriodEnd
              ? ` · current period ends ${formatDateTime(subscription.currentPeriodEnd)}`
              : ''}
            .
          </p>
          <ul className="mt-3 space-y-1.5 text-[11px] text-muted">
            <li className="flex items-center gap-1.5">
              <CheckCircle2 className="h-3 w-3 text-success" aria-hidden="true" />
              Session cookies are HTTP-only and refreshed by middleware.
            </li>
            <li className="flex items-center gap-1.5">
              <CheckCircle2 className="h-3 w-3 text-success" aria-hidden="true" />
              MT5 passwords are encrypted with AES-256-GCM at rest.
            </li>
          </ul>
          <Button variant="outline" size="sm" className="mt-4" onClick={signOut}>
            <LogOut aria-hidden="true" /> Sign out
          </Button>
        </div>
      </div>
    </div>
  )
}
