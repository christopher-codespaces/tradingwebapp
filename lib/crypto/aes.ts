import {
  createCipheriv,
  createDecipheriv,
  createHash,
  randomBytes,
  timingSafeEqual,
} from 'node:crypto'

/**
 * AES-256-GCM envelope for MT5 trading passwords.
 *
 * - Key: 32 raw bytes, supplied base64-encoded in ENCRYPTION_KEY.
 * - IV: random 12 bytes per encryption (never reused).
 * - Tag: 16 bytes authentication tag; tampering with the ciphertext, IV or tag
 *   makes decryption fail instead of returning garbage.
 *
 * Ciphertext, IV and tag are returned as base64 strings so they can live in
 * discrete Postgres text columns (mt5_accounts.encrypted_password / enc_iv /
 * enc_tag). Nothing in this module ever logs the plaintext or the key.
 */

export const ALGORITHM = 'aes-256-gcm'
export const KEY_LENGTH = 32
export const IV_LENGTH = 12
export const TAG_LENGTH = 16

export interface EncryptedPayload {
  ciphertext: string
  iv: string
  tag: string
}

export class EncryptionKeyError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'EncryptionKeyError'
  }
}

export class DecryptionError extends Error {
  constructor(message = 'Unable to decrypt payload: wrong key or tampered ciphertext') {
    super(message)
    this.name = 'DecryptionError'
  }
}

let cachedKey: Buffer | null = null

/**
 * Decode and validate the configured key. Throws a descriptive error when the
 * key is absent or the wrong length, which is invoked once at boot by
 * `assertEncryptionKeyConfigured()`.
 */
export function getEncryptionKey(): Buffer {
  if (cachedKey) return cachedKey

  const raw = process.env.ENCRYPTION_KEY
  if (!raw) {
    throw new EncryptionKeyError(
      'ENCRYPTION_KEY is not set. Generate one with: openssl rand -base64 32',
    )
  }

  const key = Buffer.from(raw, 'base64')
  if (key.length !== KEY_LENGTH) {
    throw new EncryptionKeyError(
      `ENCRYPTION_KEY must decode to ${KEY_LENGTH} bytes (got ${key.length}). Generate one with: openssl rand -base64 32`,
    )
  }

  cachedKey = key
  return key
}

/** Startup key-length check. Call from instrumentation / server bootstrap. */
export function assertEncryptionKeyConfigured(): void {
  getEncryptionKey()
}

export function encrypt(plaintext: string, key: Buffer = getEncryptionKey()): EncryptedPayload {
  if (key.length !== KEY_LENGTH) {
    throw new EncryptionKeyError(`Encryption key must be ${KEY_LENGTH} bytes`)
  }
  if (typeof plaintext !== 'string' || plaintext.length === 0) {
    throw new Error('Cannot encrypt an empty value')
  }

  const iv = randomBytes(IV_LENGTH)
  const cipher = createCipheriv(ALGORITHM, key, iv)
  const ciphertext = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()])
  const tag = cipher.getAuthTag()

  return {
    ciphertext: ciphertext.toString('base64'),
    iv: iv.toString('base64'),
    tag: tag.toString('base64'),
  }
}

export function decrypt(
  payload: EncryptedPayload,
  key: Buffer = getEncryptionKey(),
): string {
  if (key.length !== KEY_LENGTH) {
    throw new EncryptionKeyError(`Encryption key must be ${KEY_LENGTH} bytes`)
  }

  const ciphertext = Buffer.from(payload.ciphertext, 'base64')
  const iv = Buffer.from(payload.iv, 'base64')
  const tag = Buffer.from(payload.tag, 'base64')

  if (iv.length !== IV_LENGTH) throw new DecryptionError('Invalid IV length')
  if (tag.length !== TAG_LENGTH) throw new DecryptionError('Invalid auth tag length')

  try {
    const decipher = createDecipheriv(ALGORITHM, key, iv)
    decipher.setAuthTag(tag)
    const plaintext = Buffer.concat([decipher.update(ciphertext), decipher.final()])
    return plaintext.toString('utf8')
  } catch {
    // Never surface the underlying OpenSSL message: it can leak key material
    // characteristics and is useless to a caller.
    throw new DecryptionError()
  }
}

/**
 * Constant-time comparison for secrets of arbitrary length.
 *
 * Both inputs are hashed first so that differing lengths cannot short-circuit
 * the comparison and leak the expected length through timing.
 */
export function safeEqual(a: string, b: string): boolean {
  const digestA = createHash('sha256').update(a, 'utf8').digest()
  const digestB = createHash('sha256').update(b, 'utf8').digest()
  return timingSafeEqual(digestA, digestB)
}

/** Test seam: clears the memoised key (never used in production code paths). */
export function __resetKeyCacheForTests(): void {
  cachedKey = null
}
