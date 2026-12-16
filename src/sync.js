// PC ↔ phone sync without an account: one JSON file (Marginalia-sync.json) with highlights, notes,
// bookmarks, vocabulary, flashcards, reading positions and stats. Records merge by id (newest wins,
// deletions are remembered). Books are matched by file name + size; book files themselves are not copied.
//   Desktop: pick your Google Drive / OneDrive folder once → syncs automatically.
//   Phone:   Import the file from Drive, keep reading, Export it back (share → Drive).
import { db, tombs } from './db.js'
import { statsData, mergeStats } from './ui/stats.js'
import { isElectron } from './platform.js'

const STORES = ['quotes', 'notes', 'bookmarks', 'words', 'cards']
const bookKey = b => b.fileName && b.size ? `${b.fileName}|${b.size}` : `t:${(b.title || '').toLowerCase()}|${b.format}`
const stamp = x => x?.updatedAt || x?.createdAt || 0
const DEVICE = (() => { let d = localStorage.getItem('marginalia.device'); if (!d) { d = (isElectron ? 'pc-' : 'phone-') + Math.random().toString(36).slice(2, 7); localStorage.setItem('marginalia.device', d) } return d })()

export async function buildSnapshot() {
  const books = (await db.books()).map(({ cover, ...b }) => ({ ...b, key: bookKey(b) }))
  const out = { app: 'marginalia', v: 1, device: DEVICE, at: Date.now(), books, stats: statsData(), tombs: tombs() }
  for (const s of STORES) out[s] = await db.raw(s)
  return out
}

/** Merge a snapshot into this device. Returns a summary. */
export async function mergeSnapshot(remote) {
  if (!remote || remote.app !== 'marginalia') throw new Error('This is not a Marginalia sync file')
  const sum = { added: 0, updated: 0, deleted: 0, books: 0 }
  const local = await db.books()
  const byKey = new Map(local.map(b => [bookKey(b), b]))
  const byId = new Map(local.map(b => [b.id, b]))
  const idMap = new Map()
  for (const rb of remote.books || []) {
    const lb = byId.get(rb.id) || byKey.get(rb.key)
    if (lb) {
      idMap.set(rb.id, lb.id)
      if ((rb.lastOpenedAt || 0) > (lb.lastOpenedAt || 0) && rb.format === lb.format) {
        Object.assign(lb, { progress: rb.progress, location: rb.location, lastOpenedAt: rb.lastOpenedAt, status: rb.status ?? lb.status })
        await db.rawPut('books', lb); sum.updated++
      }
      if ((rb.readSeconds || 0) > (lb.readSeconds || 0)) { lb.readSeconds = rb.readSeconds; await db.rawPut('books', lb) }
      // shelves & citation details (8.0): newest edit wins
      if ((rb.updatedAt || 0) > (lb.updatedAt || 0)) { if (rb.shelves) lb.shelves = rb.shelves; if (rb.cite) lb.cite = rb.cite; lb.updatedAt = rb.updatedAt; await db.rawPut('books', lb); sum.updated++ }
    } else {
      const { key, ...stub } = rb
      await db.rawPut('books', { ...stub, stub: true, cover: null })
      idMap.set(rb.id, rb.id); sum.books++
    }
  }
  const myTombs = tombs()
  for (const s of STORES) {
    const mine = new Map((await db.raw(s)).map(x => [x.id, x]))
    for (const r of remote[s] || []) {
      if (myTombs[s]?.[r.id] >= stamp(r)) continue
      const item = { ...r }
      if (item.bookId && idMap.has(item.bookId)) item.bookId = idMap.get(item.bookId)
      const l = mine.get(r.id)
      if (!l) { await db.rawPut(s, item); sum.added++ }
      else if (stamp(r) > stamp(l)) { await db.rawPut(s, item); sum.updated++ }
    }
    for (const [id, t] of Object.entries(remote.tombs?.[s] || {})) {
      const l = mine.get(id)
      if (l && t >= stamp(l)) { await db.rawDelete(s, id); sum.deleted++ }
    }
  }
  // remember remote deletions too, so they travel on
  try {
    const t = tombs()
    for (const s of STORES) for (const [id, v] of Object.entries(remote.tombs?.[s] || {})) (t[s] ||= {})[id] = Math.max(t[s][id] || 0, v)
    localStorage.setItem('marginalia.tombs', JSON.stringify(t))
  } catch {}
  if (remote.stats) mergeStats(remote.stats)
  return sum
}

// ---------------------------------------------------------------- desktop: automatic folder sync
export const syncFolder = () => localStorage.getItem('marginalia.syncFolder') || ''
export const lastSync = () => +(localStorage.getItem('marginalia.lastSync') || 0)
let running = false
export async function syncNow({ quiet = true } = {}) {
  const api = window.marginaliaDesktop?.sync
  const folder = syncFolder()
  if (!api || !folder || running) return null
  running = true
  try {
    const files = await api.readAll(folder)
    if (files == null) throw new Error('The sync folder cannot be read — choose it again in Settings → Data')
    const sum = { added: 0, updated: 0, deleted: 0, books: 0 }
    for (const txt of files) {
      try { const r = await mergeSnapshot(JSON.parse(txt)); for (const k in sum) sum[k] += r[k] } catch (e) { console.warn('sync file', e) }
    }
    const res = await api.write(folder, JSON.stringify(await buildSnapshot()))
    if (res !== true) throw new Error(`Could not write the sync file: ${res}`)
    localStorage.setItem('marginalia.lastSync', String(Date.now()))
    window.dispatchEvent(new CustomEvent('marginalia:synced', { detail: sum }))
    return sum
  } finally { running = false }
}
export function startAutoSync() {
  if (!window.marginaliaDesktop?.sync) return
  const go = () => syncNow().catch(e => console.warn('sync', e))
  setTimeout(go, 4000)
  setInterval(go, 3 * 60_000)
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') go() })
  addEventListener('beforeunload', () => { go() })
}
