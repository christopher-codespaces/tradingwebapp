import type { Metadata, Viewport } from 'next'
import { Toaster } from 'sonner'
import './globals.css'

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
  themeColor: '#090D16',
  width: 'device-width',
  initialScale: 1,
  colorScheme: 'dark',
}

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className="dark">
      <body className="min-h-screen bg-background font-sans text-foreground">
        <a
          href="#main"
          className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-[100] focus:rounded-md focus:bg-gold focus:px-4 focus:py-2 focus:text-sm focus:font-semibold focus:text-background"
        >
          Skip to content
        </a>
        {children}
        <Toaster
          theme="dark"
          position="top-center"
          closeButton
          toastOptions={{
            style: {
              background: '#0F1524',
              border: '1px solid #1B2438',
              color: '#E8ECF4',
            },
          }}
        />
      </body>
    </html>
  )
}
