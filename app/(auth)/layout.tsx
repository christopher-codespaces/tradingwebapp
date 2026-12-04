import Link from 'next/link'

const appName = process.env.NEXT_PUBLIC_APP_NAME || 'GoldPulse Cloud'

export default function AuthLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className="relative flex min-h-screen flex-col items-center justify-center bg-background px-4 py-10">
      <div className="pointer-events-none absolute inset-0 bg-surface-glow" aria-hidden="true" />
      <div className="relative w-full max-w-md">
        <Link href="/" className="mb-8 flex items-center justify-center gap-2">
          <span className="flex h-9 w-9 items-center justify-center rounded-md bg-gold-gradient text-sm font-bold text-[#12100A]">
            GP
          </span>
          <span className="text-base font-semibold tracking-tight">{appName}</span>
        </Link>
        <div className="rounded-xl border border-border bg-surface p-6 shadow-xl sm:p-8">{children}</div>
        <p className="mt-6 text-center text-[11px] leading-relaxed text-muted">
          Leveraged gold trading carries a high risk of loss. Past performance does not guarantee
          future results. Not financial advice.
        </p>
      </div>
    </div>
  )
}
