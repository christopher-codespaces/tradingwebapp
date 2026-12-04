'use client'

import { useState } from 'react'
import Link from 'next/link'
import { usePathname, useRouter } from 'next/navigation'
import {
  LayoutDashboard,
  Link2,
  CreditCard,
  ShieldAlert,
  LogOut,
  Menu,
  X,
} from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { cn, initials } from '@/lib/utils'
import { createSupabaseBrowserClient } from '@/lib/supabase/client'

interface NavItem {
  href: string
  label: string
  icon: typeof LayoutDashboard
  adminOnly?: boolean
}

const navItems: NavItem[] = [
  { href: '/dashboard', label: 'Dashboard', icon: LayoutDashboard },
  { href: '/dashboard/connect', label: 'Connect account', icon: Link2 },
  { href: '/dashboard/billing', label: 'Billing', icon: CreditCard },
  { href: '/admin', label: 'Admin', icon: ShieldAlert, adminOnly: true },
]

export function AppShell({
  appName,
  email,
  fullName,
  isAdmin,
  children,
}: {
  appName: string
  email: string
  fullName: string | null
  isAdmin: boolean
  children: React.ReactNode
}) {
  const pathname = usePathname()
  const router = useRouter()
  const [open, setOpen] = useState(false)
  const [signingOut, setSigningOut] = useState(false)

  const visibleItems = navItems.filter((item) => !item.adminOnly || isAdmin)

  const handleSignOut = async () => {
    setSigningOut(true)
    const supabase = createSupabaseBrowserClient()
    if (!supabase) {
      setSigningOut(false)
      toast.error('Authentication is not configured.')
      return
    }
    const { error } = await supabase.auth.signOut()
    setSigningOut(false)
    if (error) {
      toast.error(error.message)
      return
    }
    router.push('/login')
    router.refresh()
  }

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
            'flex items-center gap-2.5 rounded-md px-3 py-2 text-sm transition-colors',
            isActive(item.href)
              ? 'bg-gold-muted font-medium text-gold'
              : 'text-muted hover:bg-surface-2 hover:text-foreground',
          )}
        >
          <item.icon className="h-4 w-4" aria-hidden="true" />
          {item.label}
        </Link>
      ))}
    </nav>
  )

  return (
    <div className="min-h-screen bg-background">
      <header className="sticky top-0 z-30 border-b border-border bg-background/90 backdrop-blur-md">
        <div className="mx-auto flex h-14 max-w-7xl items-center justify-between px-4 sm:px-6 lg:px-8">
          <div className="flex items-center gap-3">
            <button
              type="button"
              className="rounded-md p-2 text-muted lg:hidden focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-gold"
              onClick={() => setOpen((value) => !value)}
              aria-expanded={open}
              aria-label={open ? 'Close navigation' : 'Open navigation'}
            >
              {open ? <X className="h-5 w-5" /> : <Menu className="h-5 w-5" />}
            </button>
            <Link href="/dashboard" className="flex items-center gap-2">
              <span className="flex h-7 w-7 items-center justify-center rounded-md bg-gold-gradient text-xs font-bold text-[#12100A]">
                GP
              </span>
              <span className="text-sm font-semibold tracking-tight">{appName}</span>
            </Link>
          </div>

          <div className="flex items-center gap-3">
            <div className="hidden text-right sm:block">
              <p className="text-xs font-medium leading-tight">{fullName ?? email}</p>
              <p className="text-[10px] leading-tight text-muted">{email}</p>
            </div>
            <span
              className="flex h-8 w-8 items-center justify-center rounded-full border border-gold/30 bg-gold-muted text-[11px] font-semibold text-gold"
              aria-hidden="true"
            >
              {initials(fullName, email)}
            </span>
            <Button
              variant="ghost"
              size="icon"
              onClick={handleSignOut}
              loading={signingOut}
              aria-label="Sign out"
            >
              {!signingOut && <LogOut className="h-4 w-4" />}
            </Button>
          </div>
        </div>

        {open && (
          <div className="border-t border-border bg-background px-3 py-3 lg:hidden">{nav}</div>
        )}
      </header>

      <div className="mx-auto flex max-w-7xl gap-6 px-4 py-6 sm:px-6 lg:px-8">
        <aside className="hidden w-56 shrink-0 lg:block">
          <div className="sticky top-20">{nav}</div>
        </aside>
        <main id="main" className="min-w-0 flex-1 pb-16">
          {children}
        </main>
      </div>
    </div>
  )
}
