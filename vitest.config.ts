import { defineConfig } from 'vitest/config'
import path from 'node:path'

export default defineConfig({
  test: {
    environment: 'node',
    include: ['tests/**/*.test.ts'],
    globals: false,
    testTimeout: 20000,
    env: {
      ENCRYPTION_KEY: Buffer.alloc(32, 7).toString('base64'),
      MASTER_WEBHOOK_SECRET: 'test-master-secret-value',
      CRON_SECRET: 'test-cron-secret-value-1234',
      FANOUT_CONCURRENCY: '4',
      NEXT_PUBLIC_SUPABASE_URL: 'http://localhost:54321',
      NEXT_PUBLIC_SUPABASE_ANON_KEY: 'test-anon-key',
      SUPABASE_SERVICE_ROLE_KEY: 'test-service-role-key',
    },
  },
  resolve: {
    alias: {
      '@': path.resolve(__dirname, '.'),
    },
  },
})
