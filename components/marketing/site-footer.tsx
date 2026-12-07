import Link from 'next/link'

export function SiteFooter({ appName }: { appName: string }) {
  return (
    <footer className="border-t border-border bg-background">
      <div className="mx-auto max-w-7xl px-4 py-12 sm:px-6 lg:px-8">
        <div className="grid gap-10 md:grid-cols-4">
          <div className="md:col-span-2">
            <div className="flex items-center gap-2">
              <span className="flex h-8 w-8 items-center justify-center rounded-md bg-gold-gradient text-sm font-bold text-[#12100A]">
                GP
              </span>
              <span className="text-sm font-semibold">{appName}</span>
            </div>
            <p className="mt-3 max-w-sm text-xs leading-relaxed text-muted">
              Cloud execution for the GoldM1Scalper strategy on MetaTrader 5. Built for traders who
              want the strategy running without renting a VPS.
            </p>
          </div>

          <div>
            <p className="text-xs font-semibold uppercase tracking-wider text-foreground">Product</p>
            <ul className="mt-3 space-y-2 text-xs text-muted">
              <li>
                <a href="#features" className="hover:text-foreground">
                  Features
                </a>
              </li>
              <li>
                <a href="#performance" className="hover:text-foreground">
                  Performance
                </a>
              </li>
              <li>
                <a href="#pricing" className="hover:text-foreground">
                  Pricing
                </a>
              </li>
            </ul>
          </div>

          <div>
            <p className="text-xs font-semibold uppercase tracking-wider text-foreground">Account</p>
            <ul className="mt-3 space-y-2 text-xs text-muted">
              <li>
                <Link href="/login" className="hover:text-foreground">
                  Log in
                </Link>
              </li>
              <li>
                <Link href="/signup" className="hover:text-foreground">
                  Create account
                </Link>
              </li>
              <li>
                <Link href="/dashboard/billing" className="hover:text-foreground">
                  Billing
                </Link>
              </li>
              <li>
                <Link href="/terms" className="hover:text-foreground">
                  Terms of service
                </Link>
              </li>
              <li>
                <Link href="/privacy" className="hover:text-foreground">
                  Privacy policy
                </Link>
              </li>
              <li>
                <Link href="/risk-disclaimer" className="hover:text-foreground">
                  Risk disclaimer
                </Link>
              </li>
            </ul>
          </div>
        </div>

        <div className="mt-10 rounded-lg border border-danger/25 bg-danger/5 p-4">
          <p className="text-xs font-semibold text-foreground">Risk disclaimer</p>
          <p className="mt-1.5 text-[11px] leading-relaxed text-muted">
            Trading foreign exchange and contracts for difference on margin carries a high level of
            risk and may not be suitable for all investors. Leverage can work against you as easily
            as for you. Before deciding to trade, you should carefully consider your investment
            objectives, experience and risk appetite. Past performance is not indicative of future
            results. {appName} provides execution software only and does not provide financial
            advice, portfolio management or guaranteed returns. You are solely responsible for your
            trading decisions and for verifying that automated trading is permitted by your broker
            and jurisdiction.
          </p>
        </div>

        <div className="mt-6 flex flex-col gap-2 border-t border-border pt-6 text-[11px] text-muted sm:flex-row sm:items-center sm:justify-between">
          <p>
            © {new Date().getFullYear()} {appName}. All rights reserved.
          </p>
          <p>MetaTrader 5 is a trademark of MetaQuotes Ltd. Not affiliated.</p>
        </div>
      </div>
    </footer>
  )
}
