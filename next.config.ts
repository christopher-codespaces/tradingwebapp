import type { NextConfig } from 'next'

const isDev = process.env.NODE_ENV !== 'production'

/**
 * Content Security Policy.
 *
 * `unsafe-inline` is required for styles (Tailwind/shadcn inline styles) and for
 * the Next.js bootstrap script. `unsafe-eval` is only granted in development
 * (React Refresh / dev overlay). Everything else is locked to first party plus
 * the explicit Supabase, MetaApi, Stripe and Paystack origins.
 */
function contentSecurityPolicy(): string {
  const scriptSrc = isDev
    ? "'self' 'unsafe-inline' 'unsafe-eval'"
    : "'self' 'unsafe-inline'"

  return [
    "default-src 'self'",
    `script-src ${scriptSrc}`,
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob: https:",
    "font-src 'self' data:",
    "connect-src 'self' https://*.supabase.co wss://*.supabase.co https://*.metaapi.cloud https://mt-client-api-v1.*.agiliumtrade.ai https://api.stripe.com https://api.paystack.co",
    "frame-src 'self' https://js.stripe.com https://checkout.paystack.com",
    "frame-ancestors 'none'",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "upgrade-insecure-requests",
  ].join('; ')
}

const securityHeaders = [
  { key: 'Content-Security-Policy', value: contentSecurityPolicy() },
  {
    key: 'Strict-Transport-Security',
    value: 'max-age=63072000; includeSubDomains; preload',
  },
  { key: 'X-Frame-Options', value: 'DENY' },
  { key: 'X-Content-Type-Options', value: 'nosniff' },
  { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
  {
    key: 'Permissions-Policy',
    value: 'camera=(), microphone=(), geolocation=(), interest-cohort=()',
  },
  { key: 'X-DNS-Prefetch-Control', value: 'on' },
]

const nextConfig: NextConfig = {
  reactStrictMode: true,
  poweredByHeader: false,
  serverExternalPackages: ['pino', 'metaapi.cloud-sdk'],
  eslint: {
    ignoreDuringBuilds: false,
  },
  async headers() {
    return [
      {
        // Apply security headers to every route, including API routes.
        source: '/:path*',
        headers: securityHeaders,
      },
      {
        // Never cache private account data.
        source: '/dashboard/:path*',
        headers: [{ key: 'Cache-Control', value: 'private, no-store, max-age=0' }],
      },
    ]
  },
}

export default nextConfig
