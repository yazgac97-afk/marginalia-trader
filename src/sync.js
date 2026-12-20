// PC ↔ phone sync without an account: one JSON file (Marginalia-sync.json) with highlights, notes,
// bookmarks, vocabulary, flashcards, reading positions and stats. Records merge by id (newest wins,
// deletions are remembered). Books are matched by id, then by content digest; a file name + size alone only
// suggests a match and is held back until you link the file (8.13.0). Book files themselves are not copied.
// A note or highlight changed on both devices since the last sync keeps both versions (8.13.0).
//   Desktop: pick your Google Drive / OneDrive folder once → syncs automatically.
//   Phone:   Import the file from Drive, keep reading, Export it back (share → Drive).
import { db, tombs } from './db.js'
import { statsData, mergeStats } from './ui/stats.js'
import { isElectron } from './platform.js'
import { fileDigest, matchBook, nameKey, titleKey } from './bookid.js'

const STORES = ['quotes', 'notes', 'bookmarks', 'words', 'cards']
const bookKey = b => nameKey(b) || titleKey(b) || ''
const CONFLICT_STORES = ['notes', 'quotes'] // text you wrote: never silently lose one side
const content = x => { const { updatedAt, createdAt, ...rest } = x || {}; return JSON.stringify(rest) }
const stamp = x => x?.updatedAt || x?.createdAt || 0
const DEVICE = (() => { let d = localStorage.getItem('marginalia.device'); if (!d) { d = (isElectron ? 'pc-' : 'phone-') + Math.random().toString(36).slice(2, 7); localStorage.setItem('marginalia.device', d) } return d })()

/** Fill in the content digest of books that don't have one yet (once per book). */
export async function ensureDigests() {
  for (const b of await db.books()) {
    if (b.digest || b.stub) continue
    try { const f = await db.file(b.id); const d = await fileDigest(f); if (d) { b.digest = d; await db.rawPut('books', b) } } catch (e) { console.warn('digest', b.title, e) }
  }
}

export async function buildSnapshot() {
  await ensureDigests()
  const books = (await db.books()).map(({ cover, ...b }) => ({ ...b, key: bookKey(b) }))
  const out = { app: 'marginalia', v: 1, device: DEVICE, at: Date.now(), books, stats: statsData(), tombs: tombs() }
  for (const s of STORES) out[s] = await db.raw(s)
  return out
}

/** Merge a snapshot into this device. Returns a summary.
 *  since: time of the last successful sync here — edits on both sides after it are conflicts. */
export async function mergeSnapshot(remote, { since = lastSync() } = {}) {
  if (!remote || remote.app !== 'marginalia') throw new Error('This is not a Marginalia sync file')
  const sum = { added: 0, updated: 0, deleted: 0, books: 0, held: 0, conflicts: 0 }
  const local = await db.books()
  const idMap = new Map()
  for (const rb of remote.books || []) {
    const m = matchBook(rb, local)
    const lb = m?.book
    if (lb) {
      idMap.set(rb.id, lb.id)
      if ((rb.lastOpenedAt || 0) > (lb.lastOpenedAt || 0) && rb.format === lb.format) {
        Object.assign(lb, { progress: rb.progress, location: rb.location, lastOpenedAt: rb.lastOpenedAt, status: rb.status ?? lb.status })
        await db.rawPut('books', lb); sum.updated++
      }
      if ((rb.readSeconds || 0) > (lb.readSeconds || 0)) { lb.readSeconds = rb.readSeconds; await db.rawPut('books', lb) }
      if (!lb.digest && rb.digest && m.by === 'id') { lb.digest = rb.digest; await db.rawPut('books', lb) }
      // shelves & citation details (8.0): newest edit wins
      if ((rb.updatedAt || 0) > (lb.updatedAt || 0)) { if (rb.shelves) lb.shelves = rb.shelves; if (rb.cite) lb.cite = rb.cite; lb.updatedAt = rb.updatedAt; await db.rawPut('books', lb); sum.updated++ }
    } else {
      // no sure match: keep the remote book as its own entry (its notes stay with it, nothing is merged into
      // another book). If a same-name book exists, say so — the library offers “Link the file”.
      const { key, ...stub } = rb
      const had = local.find(b => b.id === rb.id)
      if (!had) {
        const rec = { ...stub, stub: true, cover: null, ...(m?.ambiguous ? { syncCandidate: m.ambiguous.id, syncHeld: m.by } : {}) }
        await db.rawPut('books', rec); local.push(rec)
        sum.books++; if (m?.ambiguous) sum.held++
      }
      idMap.set(rb.id, rb.id)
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
      else if (CONFLICT_STORES.includes(s) && since && stamp(r) > since && stamp(l) > since && stamp(r) !== stamp(l) && content(r) !== content(l)) {
        // changed on both devices since the last sync: keep yours, add theirs next to it (same id every time → no duplicates)
        const cid = `${r.id}~${remote.device || 'other'}~${stamp(r)}`
        if (!mine.has(cid) && !(myTombs[s]?.[cid])) { await db.rawPut(s, { ...item, id: cid, conflictOf: r.id, conflictFrom: remote.device || 'other device', conflictAt: Date.now() }); sum.conflicts++ }
      }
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
export const markSynced = () => localStorage.setItem('marginalia.lastSync', String(Date.now()))
/** “3 new · 1 updated · 1 kept both versions · 1 book held until you link its file” */
export const syncSummary = r => [r.added && `${r.added} new`, r.updated && `${r.updated} updated`, r.deleted && `${r.deleted} removed`, r.books && `${r.books} book${r.books > 1 ? 's' : ''} without its file — link the file in the library`, r.held && `${r.held} same-name book${r.held > 1 ? 's' : ''} kept separate (could not confirm it is the same file)`, r.conflicts && `${r.conflicts} note${r.conflicts > 1 ? 's' : ''} changed on both devices — both versions kept`].filter(Boolean).join(' · ') || 'Already up to date'
let running = false
export async function syncNow({ quiet = true } = {}) {
  const api = window.marginaliaDesktop?.sync
  const folder = syncFolder()
  if (!api || !folder || running) return null
  running = true
  try {
    const files = await api.readAll(folder)
    if (files == null) throw new Error('The sync folder cannot be read — choose it again in Settings → Data')
    const sum = { added: 0, updated: 0, deleted: 0, books: 0, held: 0, conflicts: 0 }
    const since = lastSync()
    for (const txt of files) {
      try { const r = await mergeSnapshot(JSON.parse(txt), { since }); for (const k in sum) sum[k] += r[k] } catch (e) { console.warn('sync file', e) }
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
