// Durable local storage for StudyTrace.
//
// Progress never leaves the browser, so the browser has to keep it safe:
//  * IndexedDB is the primary store (larger and sturdier than localStorage),
//    with a localStorage mirror as a fallback if IndexedDB is unavailable.
//  * Every save is versioned. Automatic snapshots (at most one per 10 minutes,
//    the last 20 kept) let a student roll back after a mistake.
//  * navigator.storage.persist() asks the browser not to evict the data under
//    storage pressure.
//  * A BroadcastChannel keeps several open tabs in sync, so one stale tab can
//    never overwrite newer progress.

const DB_NAME = 'studytrace'
const DB_VERSION = 1
const LS_KEY = 'studytrace.v2'
const LEGACY_LS_KEY = 'studytrace.v1'
const SNAPSHOT_EVERY_MS = 10 * 60 * 1000
const SNAPSHOTS_KEPT = 20

let dbPromise = null

function openDb() {
  if (!('indexedDB' in window)) return Promise.resolve(null)
  if (!dbPromise) {
    dbPromise = new Promise(resolve => {
      const req = indexedDB.open(DB_NAME, DB_VERSION)
      req.onupgradeneeded = () => {
        const db = req.result
        if (!db.objectStoreNames.contains('kv')) db.createObjectStore('kv')
        if (!db.objectStoreNames.contains('snapshots')) db.createObjectStore('snapshots', { keyPath: 'at' })
      }
      req.onsuccess = () => resolve(req.result)
      req.onerror = () => resolve(null) // private mode etc.: fall back to localStorage
    })
  }
  return dbPromise
}

function tx(db, store, mode, fn) {
  return new Promise((resolve, reject) => {
    const t = db.transaction(store, mode)
    const result = fn(t.objectStore(store))
    t.oncomplete = () => resolve(result instanceof IDBRequest ? result.result : result)
    t.onerror = () => reject(t.error)
    t.onabort = () => reject(t.error)
  })
}

export async function kvGet(key) {
  const db = await openDb()
  if (!db) return null
  return tx(db, 'kv', 'readonly', s => s.get(key))
}

export async function kvSet(key, value) {
  const db = await openDb()
  if (!db) return
  await tx(db, 'kv', 'readwrite', s => s.put(value, key))
}

function readLocalStorage() {
  for (const k of [LS_KEY, LEGACY_LS_KEY]) {
    try {
      const raw = localStorage.getItem(k)
      if (raw) return JSON.parse(raw)
    } catch { /* corrupted or blocked */ }
  }
  return null
}

// ---------------------------------------------------------------- state

export async function loadState() {
  let fromDb = null
  try { fromDb = await kvGet('state') } catch { /* ignore */ }
  const fromLs = readLocalStorage()
  // take whichever copy is newer, so a failed write to one store never loses data
  const candidates = [fromDb, fromLs].filter(Boolean)
  candidates.sort((a, b) => (b.savedAt || 0) - (a.savedAt || 0))
  return candidates[0] || null
}

let lastSnapshotAt = 0
const channel = 'BroadcastChannel' in window ? new BroadcastChannel('studytrace') : null
const tabId = Math.random().toString(36).slice(2)

export async function saveState(state) {
  const record = { ...state, savedAt: Date.now(), schema: 2 }
  try { localStorage.setItem(LS_KEY, JSON.stringify(record)) } catch { /* quota / private mode */ }
  try {
    await kvSet('state', record)
    if (record.savedAt - lastSnapshotAt > SNAPSHOT_EVERY_MS && record.courses?.length) {
      await snapshot(record, 'auto')
      lastSnapshotAt = record.savedAt
    }
  } catch { /* localStorage copy still exists */ }
  channel?.postMessage({ type: 'saved', from: tabId, savedAt: record.savedAt })
  return record
}

export function onOtherTabSave(fn) {
  if (!channel) return () => {}
  const handler = e => { if (e.data?.type === 'saved' && e.data.from !== tabId) fn(e.data.savedAt) }
  channel.addEventListener('message', handler)
  return () => channel.removeEventListener('message', handler)
}

// ---------------------------------------------------------------- snapshots

export async function snapshot(state, reason = 'manual') {
  const db = await openDb()
  if (!db) return
  const at = Date.now()
  const { settings, ...rest } = state // never copy the API key into snapshots
  await tx(db, 'snapshots', 'readwrite', s => s.put({ at, reason, state: { ...rest, settings: { perDay: settings?.perDay } } }))
  const all = await listSnapshots()
  const extra = all.slice(SNAPSHOTS_KEPT)
  if (extra.length) await tx(db, 'snapshots', 'readwrite', s => extra.forEach(x => s.delete(x.at)))
}

export async function listSnapshots() {
  const db = await openDb()
  if (!db) return []
  const all = await tx(db, 'snapshots', 'readonly', s => s.getAll())
  return (all || []).sort((a, b) => b.at - a.at)
}

// ---------------------------------------------------------------- persistence

export async function storageStatus() {
  const out = { persisted: false, supported: !!navigator.storage?.persist, usage: 0, quota: 0 }
  try {
    out.persisted = (await navigator.storage?.persisted?.()) || false
    const est = await navigator.storage?.estimate?.()
    out.usage = est?.usage || 0
    out.quota = est?.quota || 0
  } catch { /* unsupported */ }
  return out
}

export async function requestPersistence() {
  try { return (await navigator.storage?.persist?.()) || false } catch { return false }
}
