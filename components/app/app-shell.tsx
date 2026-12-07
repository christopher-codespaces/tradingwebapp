'use client'

import { useState } from 'react'
import Link from 'next/link'
import { usePathname } from 'next/navigation'
import {
  LayoutDashboard,
  BookOpen,
  CandlestickChart,
  History,
  Link2,
  Radio,
  ShieldAlert,
  CreditCard,
  Settings,
  Menu,
  X,
} from 'lucide-react'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'

interface NavItem {
  href: string
  label: string
  icon: typeof LayoutDashboard
  adminOnly?: boolean
}

const navItems: NavItem[] = [
  { href: '/dashboard', label: 'Overview', icon: LayoutDashboard },
  { href: '/admin/master-monitor', label: 'Master Bot', icon: Radio, adminOnly: true },
  { href: '/dashboard/journal', label: 'Journal', icon: BookOpen },
  { href: '/dashboard/chart', label: 'Chart', icon: CandlestickChart },
  { href: '/dashboard/trades', label: 'Trade History', icon: History },
  { href: '/dashboard/connect', label: 'Connect MT5', icon: Link2 },
  { href: '/dashboard/risk', label: 'Risk Guardrails', icon: ShieldAlert },
  { href: '/dashboard/billing', label: 'Billing', icon: CreditCard },
  { href: '/dashboard/settings', label: 'Settings', icon: Settings },
]

export function AppShell({
  appName,
  email: _email,
  fullName: _fullName,
  isAdmin,
  planLabel,
  planStatus,
  children,
}: {
  appName: string
  email: string
  fullName: string | null
  isAdmin: boolean
  planLabel?: string
  planStatus?: string
  children: React.ReactNode
}) {
  const pathname = usePathname()
  const [open, setOpen] = useState(false)

  const visibleItems = navItems.filter((item) => !item.adminOnly || isAdmin)

  const isActive = (href: string) =>
    href === '/dashboard' ? pathname === '/dashboard' : pathname.startsWith(href)

  const nav = (
    <nav className="flex flex-col gap-1" aria-label="Dashboard">
      {visibleItems.map((item) => (
        <Link
          key={item.href}
          href={item.href}
          onClick={() => setOpen(false)}
          aria-current={isActive(item.href) ? 'page' : undefined}
          className={cn(
            'flex h-10 items-center gap-2.5 rounded-[10px] px-3 text-sm transition-colors',
            isActive(item.href)
              ? 'bg-[#F1EDE2] font-medium text-ink'
              : 'text-text-muted hover:bg-surface-sunken hover:text-ink',
          )}
        >
          <item.icon className="h-4 w-4" aria-hidden="true" />
          {item.label}
        </Link>
      ))}
    </nav>
  )

  // Admins are internal operators: they never see an upgrade prompt.
  const planCard = isAdmin ? (
    <div className="rounded-2xl bg-ink p-4 text-white">
      <div className="flex items-center justify-between">
        <span className="font-mono text-[10px] uppercase tracking-[0.08em] text-gold">
          ADMIN ACCESS
        </span>
        <span className="h-2 w-2 rounded-full bg-success" aria-hidden="true" />
      </div>
      <p className="mt-2 text-xs text-white/80">
        Full internal access — bots, accounts, risk controls and the master monitor. No
        subscription required.
      </p>
    </div>
  ) : (
    <div className="rounded-2xl bg-ink p-4 text-white">
      <div className="flex items-center justify-between">
        <span className="font-mono text-[10px] uppercase tracking-[0.08em] text-gold">
          {planLabel ?? 'STARTER PLAN'}
        </span>
        <span className="h-2 w-2 rounded-full bg-success" aria-hidden="true" />
      </div>
      <p className="mt-2 text-xs text-white/80">
        {planStatus ?? 'Upgrade to Pro for unlimited MT5 accounts and priority routing.'}
      </p>
      <Button asChild className="mt-3 w-full bg-gold text-ink hover:bg-gold-hover">
        <Link href="/dashboard/billing">Upgrade to Pro</Link>
      </Button>
    </div>
  )

  return (
    <div className="min-h-screen bg-bg">
      {/* Mobile top bar */}
      <header className="sticky top-0 z-30 flex h-14 items-center justify-between border-b border-border bg-surface px-4 lg:hidden">
        <button
          type="button"
          className="rounded-md p-2 text-text-muted"
          onClick={() => setOpen((v) => !v)}
          aria-expanded={open}
          aria-label={open ? 'Close navigation' : 'Open navigation'}
        >
          {open ? <X className="h-5 w-5" /> : <Menu className="h-5 w-5" />}
        </button>
        <Link href="/dashboard" className="flex items-center gap-2">
          <span className="flex h-7 w-7 items-center justify-center rounded-full border border-gold bg-gold/10 text-xs font-semibold text-gold-ink">
            GP
          </span>
          <span className="text-sm font-semibold">{appName}</span>
        </Link>
        <span className="h-8 w-8" />
      </header>

      {open && (
        <div className="fixed inset-0 z-40 bg-ink/40 lg:hidden" onClick={() => setOpen(false)}>
          <div className="h-full w-64 bg-surface p-4" onClick={(e) => e.stopPropagation()}>
            <div className="mb-4 flex items-center gap-2">
              <span className="flex h-7 w-7 items-center justify-center rounded-full border border-gold bg-gold/10 text-xs font-semibold text-gold-ink">
                GP
              </span>
              <span className="text-sm font-semibold">{appName}</span>
            </div>
            {nav}
            <div className="mt-6">{planCard}</div>
          </div>
        </div>
      )}

      <div className="flex min-h-screen">
        <aside className="hidden w-64 shrink-0 border-r border-border bg-surface lg:block">
          <div className="flex h-full flex-col p-4">
            <Link href="/dashboard" className="mb-6 flex items-center gap-2">
              <span className="flex h-8 w-8 items-center justify-center rounded-full border-2 border-gold bg-transparent">
                <span className="h-2 w-2 rounded-full bg-gold" />
              </span>
              <span className="text-sm font-semibold">GoldPulse Cloud</span>
            </Link>
            <div className="flex-1">{nav}</div>
            <div className="mt-4">{planCard}</div>
          </div>
        </aside>
        <main id="main" className="min-w-0 flex-1 bg-bg p-4 sm:p-6 lg:p-8">
          {children}
        </main>
      </div>
    </div>
  )
}
