import { z } from 'zod'

/**
 * Server-only environment access.
 *
 * Everything here is lazily parsed so that a missing variable produces a clear,
 * actionable error at the moment of use instead of a build-time crash. Values
 * are cached after the first successful parse.
 *
 * NEVER import this module from a client component.
 */

// Optional env vars: an empty string is treated as "not set" so that a
// partially-filled .env.local (e.g. Stripe/Paystack left blank) doesn't
// fail validation.
const optionalString = z
  .string()
  .transform((v) => (v.trim() === '' ? undefined : v))
  .optional()

const serverEnvSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),

  // Supabase
  NEXT_PUBLIC_SUPABASE_URL: z.string().url('NEXT_PUBLIC_SUPABASE_URL must be a URL'),
  // New Supabase projects issue a "publishable" key (sb_publishable_...) in
  // addition to (or instead of) the legacy anon key. Either satisfies the
  // public/anon role used by the browser and SSR clients.
  NEXT_PUBLIC_SUPABASE_ANON_KEY: optionalString,
  NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: optionalString,
  SUPABASE_SERVICE_ROLE_KEY: optionalString,
  SUPABASE_SECRET_KEY: optionalString,

  // Crypto
  ENCRYPTION_KEY: z.string().min(1, 'ENCRYPTION_KEY is required'),

  // Master signal ingest
  MASTER_WEBHOOK_SECRET: z.string().min(16, 'MASTER_WEBHOOK_SECRET must be at least 16 chars'),
  MAX_SIGNAL_AGE_MS: z.coerce.number().int().positive().default(5000),

  // Cron
  CRON_SECRET: z.string().min(16, 'CRON_SECRET must be at least 16 chars'),

  // Fan-out
  FANOUT_CONCURRENCY: z.coerce.number().int().min(1).max(100).default(20),

  // MT5 provider selection: 'metaapi' | 'tickerall' (auto: tickerall if TICKERALL_API_KEY set)
  MT5_PROVIDER: optionalString,

  // TickerAll
  TICKERALL_API_KEY: optionalString,
  TICKERALL_BASE_URL: optionalString,

  // MetaApi
  METAAPI_TOKEN: optionalString,
  METAAPI_REGION: optionalString,
  METAAPI_MAGIC: z.coerce.number().int().positive().default(920250),
  MT5_PROVISION_TIMEOUT_MS: z.coerce.number().int().positive().default(180_000),
  MT5_MAX_SPREAD_POINTS: z.coerce.number().nonnegative().default(60),
  MT5_MAX_SLIPPAGE_POINTS: z.coerce.number().nonnegative().default(30),

  // Billing
  STRIPE_SECRET_KEY: optionalString,
  STRIPE_WEBHOOK_SECRET: optionalString,
  STRIPE_PRICE_STARTER_MONTHLY: optionalString,
  STRIPE_PRICE_STARTER_ANNUAL: optionalString,
  STRIPE_PRICE_PRO_MONTHLY: optionalString,
  STRIPE_PRICE_PRO_ANNUAL: optionalString,

  PAYSTACK_SECRET_KEY: optionalString,
  PAYSTACK_PLAN_STARTER_ZAR_MONTHLY: optionalString,
  PAYSTACK_PLAN_STARTER_ZAR_ANNUAL: optionalString,
  PAYSTACK_PLAN_PRO_ZAR_MONTHLY: optionalString,
  PAYSTACK_PLAN_PRO_ZAR_ANNUAL: optionalString,
  PAYSTACK_PLAN_STARTER_USD_MONTHLY: optionalString,
  PAYSTACK_PLAN_STARTER_USD_ANNUAL: optionalString,
  PAYSTACK_PLAN_PRO_USD_MONTHLY: optionalString,
  PAYSTACK_PLAN_PRO_USD_ANNUAL: optionalString,

  // Operations
  NEXT_PUBLIC_APP_NAME: z.string().min(1).default('GoldPulse Cloud'),
  NEXT_PUBLIC_SITE_URL: z.string().url().default('http://localhost:3000'),
  DAILY_RESET_TZ: z.string().min(1).default('UTC'),
  LOG_LEVEL: z.string().min(1).default('info'),
})
  .refine(
    (data) =>
      Boolean(
        data.NEXT_PUBLIC_SUPABASE_ANON_KEY ||
          data.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY,
      ),
    {
      message:
        'NEXT_PUBLIC_SUPABASE_ANON_KEY (or NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY) is required',
      path: ['NEXT_PUBLIC_SUPABASE_ANON_KEY'],
    },
  )

export type ServerEnv = z.infer<typeof serverEnvSchema>

let cached: ServerEnv | null = null

export function getEnv(): ServerEnv {
  if (cached) return cached
  const parsed = serverEnvSchema.safeParse(process.env)
  if (!parsed.success) {
    const details = parsed.error.issues
      .map((issue) => `  - ${issue.path.join('.')}: ${issue.message}`)
      .join('\n')
    throw new Error(`Invalid server environment configuration:\n${details}`)
  }
  cached = parsed.data
  return cached
}

/** Feature flags derived from optional credentials. */
export function integrationStatus() {
  const env = process.env
  return {
    metaapi: Boolean(env.METAAPI_TOKEN),
    tickerall: Boolean(env.TICKERALL_API_KEY),
    stripe: Boolean(env.STRIPE_SECRET_KEY && env.STRIPE_WEBHOOK_SECRET),
    paystack: Boolean(env.PAYSTACK_SECRET_KEY),
    googleAuth: true,
  }
}

/**
 * Public configuration. Only NEXT_PUBLIC_* values may be referenced in client
 * bundles, so they are read here via literal `process.env.NEXT_PUBLIC_*`
 * expressions that Next.js can inline at build time.
 */
export function getPublicConfig() {
  return {
    supabaseUrl: process.env.NEXT_PUBLIC_SUPABASE_URL ?? '',
    supabaseAnonKey:
      process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ??
      process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY ??
      '',
    appName: process.env.NEXT_PUBLIC_APP_NAME ?? 'GoldPulse Cloud',
    siteUrl: process.env.NEXT_PUBLIC_SITE_URL ?? 'http://localhost:3000',
  }
}
