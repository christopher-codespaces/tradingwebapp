import { describe, expect, it } from 'vitest'
import { randomBytes } from 'node:crypto'
import { decrypt, encrypt, DecryptionError, getEncryptionKey, KEY_LENGTH } from '@/lib/crypto/aes'

const key = Buffer.alloc(KEY_LENGTH, 3)

describe('AES-256-GCM envelope', () => {
  it('round-trips a trading password', () => {
    const plaintext = 'Sup3r$ecret-MT5-pass'
    const payload = encrypt(plaintext, key)
    expect(payload.ciphertext).not.toContain(plaintext)
    expect(decrypt(payload, key)).toBe(plaintext)
  })

  it('produces a different ciphertext and IV for every encryption', () => {
    const first = encrypt('same-password', key)
    const second = encrypt('same-password', key)
    expect(first.iv).not.toBe(second.iv)
    expect(first.ciphertext).not.toBe(second.ciphertext)
    expect(decrypt(first, key)).toBe(decrypt(second, key))
  })

  it('detects tampering with the ciphertext', () => {
    const payload = encrypt('tamper-me', key)
    const raw = Buffer.from(payload.ciphertext, 'base64')
    raw[0] = (raw[0] ?? 0) ^ 0xff
    expect(() => decrypt({ ...payload, ciphertext: raw.toString('base64') }, key)).toThrow(
      DecryptionError,
    )
  })

  it('detects tampering with the auth tag', () => {
    const payload = encrypt('tamper-me', key)
    const tag = Buffer.from(payload.tag, 'base64')
    tag[0] = (tag[0] ?? 0) ^ 0xff
    expect(() => decrypt({ ...payload, tag: tag.toString('base64') }, key)).toThrow(DecryptionError)
  })

  it('fails with the wrong key', () => {
    const payload = encrypt('wrong-key-test', key)
    const otherKey = Buffer.alloc(KEY_LENGTH, 9)
    expect(() => decrypt(payload, otherKey)).toThrow(DecryptionError)
  })

  it('rejects an invalid IV length', () => {
    const payload = encrypt('iv-test', key)
    expect(() => decrypt({ ...payload, iv: randomBytes(8).toString('base64') }, key)).toThrow(
      DecryptionError,
    )
  })

  it('validates the configured key length', () => {
    expect(getEncryptionKey()).toHaveLength(KEY_LENGTH)
  })
})
