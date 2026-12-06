// Encryption with the browser's built-in Web Crypto API (no third-party crypto code).
//
// 1. Backups: AES-256-GCM with a key derived from the student's passphrase via
//    PBKDF2-SHA-256 (600,000 iterations, random 16-byte salt, random 12-byte IV).
//    GCM also authenticates the file, so a tampered or corrupted backup is rejected
//    instead of being imported half-broken.
// 2. Saved Gemini key: encrypted at rest with a non-extractable AES-GCM device key
//    kept in IndexedDB. The raw key never sits in plain text in browser storage.
import { kvGet, kvSet } from './db.js'

const ITERATIONS = 600_000
const enc = new TextEncoder()
const dec = new TextDecoder()

const b64 = buf => btoa(String.fromCharCode(...new Uint8Array(buf)))
const unb64 = s => Uint8Array.from(atob(s), c => c.charCodeAt(0))

function bigB64(bytes) {
  // btoa on huge arrays overflows the call stack; chunk it
  let s = ''
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
  return btoa(s)
}

async function passphraseKey(passphrase, salt, iterations) {
  const base = await crypto.subtle.importKey('raw', enc.encode(passphrase), 'PBKDF2', false, ['deriveKey'])
  return crypto.subtle.deriveKey(
    { name: 'PBKDF2', hash: 'SHA-256', salt, iterations },
    base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt'],
  )
}

export async function encryptBackup(data, passphrase) {
  const salt = crypto.getRandomValues(new Uint8Array(16))
  const iv = crypto.getRandomValues(new Uint8Array(12))
  const key = await passphraseKey(passphrase, salt, ITERATIONS)
  const header = { format: 'studytrace-backup', version: 1, createdAt: new Date().toISOString() }
  const ct = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv, additionalData: enc.encode(JSON.stringify(header)) },
    key, enc.encode(JSON.stringify(data)),
  )
  return {
    ...header,
    kdf: { name: 'PBKDF2', hash: 'SHA-256', iterations: ITERATIONS, salt: b64(salt) },
    cipher: { name: 'AES-GCM', iv: b64(iv) },
    data: bigB64(new Uint8Array(ct)),
  }
}

export function isEncryptedBackup(obj) {
  return obj?.format === 'studytrace-backup' && obj?.cipher?.name === 'AES-GCM'
}

export async function decryptBackup(file, passphrase) {
  const header = { format: file.format, version: file.version, createdAt: file.createdAt }
  const key = await passphraseKey(passphrase, unb64(file.kdf.salt), file.kdf.iterations)
  try {
    const pt = await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: unb64(file.cipher.iv), additionalData: enc.encode(JSON.stringify(header)) },
      key, unb64(file.data),
    )
    return JSON.parse(dec.decode(pt))
  } catch {
    throw new Error('Wrong passphrase, or the backup file is damaged.')
  }
}

// ---------------------------------------------------------------- secrets at rest

async function deviceKey() {
  let key = await kvGet('deviceKey')
  if (!key) {
    key = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt'])
    await kvSet('deviceKey', key) // structured-clone keeps it non-extractable
  }
  return key
}

export async function sealSecret(plain) {
  if (!plain) return ''
  const iv = crypto.getRandomValues(new Uint8Array(12))
  const ct = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, await deviceKey(), enc.encode(plain))
  return `v1.${b64(iv)}.${b64(ct)}`
}

export async function openSecret(sealed) {
  if (!sealed) return ''
  if (!sealed.startsWith('v1.')) return sealed // legacy plain value; re-sealed on next save
  try {
    const [, iv, ct] = sealed.split('.')
    const pt = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: unb64(iv) }, await deviceKey(), unb64(ct))
    return dec.decode(pt)
  } catch {
    return '' // device key was cleared; the student just re-enters their key
  }
}
