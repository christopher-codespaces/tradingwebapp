import type { Metadata, Viewport } from 'next'
import { Instrument_Serif, Inter, JetBrains_Mono } from 'next/font/google'
import { Toaster } from 'sonner'
import './globals.css'

const serif = Instrument_Serif({ subsets: ['latin'], weight: ['400'], style: ['normal', 'italic'], variable: '--font-serif', display: 'swap' })
const sans = Inter({ subsets: ['latin'], variable: '--font-sans', display: 'swap' })
const mono = JetBrains_Mono({ subsets: ['latin'], variable: '--font-mono', display: 'swap' })

const appName = process.env.NEXT_PUBLIC_APP_NAME || 'GoldPulse Cloud'
const siteUrl = process.env.NEXT_PUBLIC_SITE_URL || 'http://localhost:3000'

export const metadata: Metadata = {
  metadataBase: new URL(siteUrl),
  title: {
    default: `${appName} — Gold scalping on autopilot`,
    template: `%s · ${appName}`,
  },
  description:
    'Connect your MetaTrader 5 account and mirror a professional XAUUSD M1 scalping strategy 24/7 in the cloud. No VPS, no laptop left running.',
  applicationName: appName,
  robots: { index: true, follow: true },
  openGraph: {
    title: `${appName} — Gold scalping on autopilot`,
    description:
      'Cloud-executed XAUUSD scalping for MetaTrader 5. Per-trade risk control, daily loss protection, encrypted credentials.',
    url: siteUrl,
    siteName: appName,
    type: 'website',
  },
  icons: {
    icon: [{ url: '/favicon.svg', type: 'image/svg+xml' }],
  },
}

export const viewport: Viewport = {
  themeColor: '#F4F2EC',
  width: 'device-width',
  initialScale: 1,
  colorScheme: 'light',
}

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={`${serif.variable} ${sans.variable} ${mono.variable}`}>
      <body className="min-h-screen bg-background font-sans text-foreground">
        <a
          href="#main"
          className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-[100] focus:rounded-md focus:bg-gold focus:px-4 focus:py-2 focus:text-sm focus:font-semibold focus:text-ink"
        >
          Skip to content
        </a>
        {children}
        <Toaster
          theme="light"
          position="top-center"
          closeButton
          toastOptions={{
            style: {
              background: '#FFFFFF',
              border: '1px solid #E6E2D8',
              color: '#0F172A',
            },
          }}
        />
      </body>
    </html>
  )
}
