import Link from 'next/link'
import type { ReactNode } from 'react'

/** Shared shell for the static legal pages (terms, privacy, risk disclaimer). */
export function LegalPage({
  title,
  updated,
  intro,
  children,
}: {
  title: string
  updated: string
  intro: string
  children: ReactNode
}) {
  return (
    <div className="flex min-h-screen flex-col bg-background">
      <header className="border-b border-border">
        <div className="mx-auto flex h-16 max-w-3xl items-center justify-between px-4 sm:px-6">
          <Link href="/" className="flex items-center gap-2">
            <span className="flex h-8 w-8 items-center justify-center rounded-md bg-gold-gradient text-sm font-bold text-[#12100A]">
              GP
            </span>
            <span className="text-sm font-semibold">GoldPulse Cloud</span>
          </Link>
          <Link href="/" className="text-xs text-muted hover:text-foreground">
            Back to home
          </Link>
        </div>
      </header>

      <main id="main" className="mx-auto w-full max-w-3xl flex-1 px-4 py-12 sm:px-6">
        <p className="font-mono text-[10px] uppercase tracking-[0.2em] text-gold">Legal</p>
        <h1 className="mt-2 font-serif text-3xl tracking-[-0.02em]">{title}</h1>
        <p className="mt-1 text-[11px] text-muted">Last updated: {updated}</p>
        <p className="mt-5 text-sm leading-relaxed text-text-muted">{intro}</p>
        <div className="mt-8 space-y-7 text-sm leading-relaxed text-text-muted [&_h2]:text-sm [&_h2]:font-semibold [&_h2]:text-foreground [&_li]:mt-1 [&_ul]:list-disc [&_ul]:space-y-1 [&_ul]:pl-5">
          {children}
        </div>
        <p className="mt-10 border-t border-border pt-6 text-[11px] text-muted">
          Questions about this document? Write to support@goldpulse.cloud.
        </p>
      </main>

      <footer className="border-t border-border">
        <div className="mx-auto flex max-w-3xl flex-col gap-2 px-4 py-6 text-[11px] text-muted sm:flex-row sm:items-center sm:justify-between sm:px-6">
          <p>© {new Date().getFullYear()} GoldPulse Cloud. All rights reserved.</p>
          <p className="flex gap-4">
            <Link href="/terms" className="hover:text-foreground">
              Terms
            </Link>
            <Link href="/privacy" className="hover:text-foreground">
              Privacy
            </Link>
            <Link href="/risk-disclaimer" className="hover:text-foreground">
              Risk disclaimer
            </Link>
          </p>
        </div>
      </footer>
    </div>
  )
}
