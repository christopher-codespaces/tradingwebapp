import pino from 'pino'

/**
 * Structured JSON logs with a redaction list. Anything that could carry a
 * credential — MT5 password, API keys, the master webhook secret, ciphertext —
 * is censored before it can reach stdout.
 */
export const logger = pino({
  level: process.env.LOG_LEVEL ?? 'info',
  base: undefined,
  timestamp: pino.stdTimeFunctions.isoTime,
  redact: {
    paths: [
      'password',
      'tradingPassword',
      'mt5Password',
      'authorization',
      'Authorization',
      'x-master-secret',
      'x-master-signature',
      'secret',
      'token',
      'serviceRoleKey',
      'encryptionKey',
      'encrypted_password',
      'encryptedPassword',
      'enc_iv',
      'enc_tag',
      'ciphertext',
      'iv',
      'tag',
      '*.password',
      '*.authorization',
      '*.secret',
      '*.token',
      '*.encrypted_password',
      '*.ciphertext',
      'req.headers.authorization',
      'req.headers["x-master-secret"]',
      'headers.authorization',
      'headers["x-master-secret"]',
      'body.password',
      'payload.password',
    ],
    censor: '[REDACTED]',
  },
})

export function logWebhook(
  route: string,
  fields: Record<string, string | number | boolean | null | undefined>,
) {
  logger.info({ route, ...fields }, 'webhook')
}

/** Never log raw payloads: only a stable hash for correlation. */
export function hashForLog(value: string): string {
  // Deterministic, non-reversible correlation id for webhook payloads.
  let hash = 0x811c9dc5
  for (let i = 0; i < value.length; i += 1) {
    hash ^= value.charCodeAt(i)
    hash = Math.imul(hash, 0x01000193)
  }
  return (hash >>> 0).toString(16).padStart(8, '0')
}
