// 8.0 data safety: full backups (everything you made, optionally the book files too), automatic backup
// when the app version changes and once a day, and restore by MERGE (never deletes, newer wins) or REPLACE.
// The database schema is unchanged (IndexedDB v3), so 7.0 can still open the same data (rollback-safe).
import { db, uid } from './db.js'
import { isElectron, saveTextFile } from './platform.js'

export const APP_VERSION = '8.14.0'
const STORES = ['quotes', 'notes', 'bookmarks', 'words', 'cards']
const SKIP_CACHE = /:(segs1|chunks2)$/          // re-buildable from the book file
const stamp = x => x?.updatedAt || x?.createdAt || 0

const blobToB64 = b => new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(r.result); r.onerror = rej; r.readAsDataURL(b) })
const b64ToBlob = async d => (await fetch(d)).blob()

/** Build a backup object. files: include the book files themselves (large). */
export async function buildBackup({ files = false, cache = true, onProgress } = {}) {
  const books = await db.books()
  const out = { app: 'marginalia', kind: 'backup', v: 1, appVersion: APP_VERSION, at: Date.now(), withFiles: !!files, books: [], local: {}, aicache: [] }
  for (const b of books) out.books.push({ ...b, cover: b.cover instanceof Blob ? await blobToB64(b.cover) : null })
  for (const s of STORES) out[s] = await db.raw(s)
  const keys = cache ? await db.cacheKeys() : []
  for (const k of keys) {
    if (SKIP_CACHE.test(String(k)) || String(k).startsWith('backup:')) continue
    const v = await db.cacheGet(k)
    if (v instanceof Blob) continue
    out.aicache.push([k, v])
  }
  for (let i = 0; i < localStorage.length; i++) {
    const k = localStorage.key(i)
    if (!k?.startsWith('marginalia.')) continue
    let v = localStorage.getItem(k)
    if (k === 'marginalia.settings.v1') { try { const o = JSON.parse(v); delete o.apiKey; v = JSON.stringify(o) } catch {} }
    out.local[k] = v
  }
  if (files) {
    out.files = {}
    let n = 0
    for (const b of books) {
      const f = await db.file(b.id).catch(() => null)
      if (f) out.files[b.id] = { name: f.name || b.fileName || '', type: f.type || '', data: await blobToB64(f) }
      onProgress?.(++n / books.length)
    }
  }
  out.counts = { books: books.length, ...Object.fromEntries(STORES.map(s => [s, out[s].length])) }
  return out
}

const fname = (kind = 'auto') => { const d = new Date(), p = n => String(n).padStart(2, '0'); return `Marginalia-backup-${kind}-${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}.json` }

/** Store a backup where it is safe: desktop → userData/Backups (14 kept); phone/web → inside the app (2 kept). */
export async function writeBackup(kind = 'auto', opts = {}) {
  const data = await buildBackup(opts)
  const text = JSON.stringify(data)
  if (isElectron && window.marginaliaDesktop?.backup) {
    const r = await window.marginaliaDesktop.backup.write(fname(kind), text)
    if (r?.error) throw new Error(r.error)
  } else {
    const list = ((await db.cacheGet('backup:list').catch(() => null)) || []).filter(Boolean)
    const key = `backup:${Date.now()}`
    await db.cacheSet(key, text)
    list.unshift({ key, at: data.at, kind, counts: data.counts, size: text.length })
    for (const old of list.splice(kind === 'manual' ? 4 : 3)) await db.cacheDelete(old.key).catch(() => {})
    await db.cacheSet('backup:list', list)
  }
  localStorage.setItem('marginalia.lastBackup', String(data.at))
  return data
}

/** Download / share a backup file (choose where to keep it: Drive, USB, e-mail…). */
export async function exportBackup({ files = false, onProgress } = {}) {
  const data = await buildBackup({ files, onProgress })
  return saveTextFile(fname(files ? 'full' : 'manual'), JSON.stringify(data), 'application/json')
}

export async function listBackups() {
  if (isElectron && window.marginaliaDesktop?.backup) return (await window.marginaliaDesktop.backup.list()).map(x => ({ id: x.name, at: x.at, size: x.size, kind: /-auto-/.test(x.name) ? 'auto' : 'manual' }))
  return ((await db.cacheGet('backup:list').catch(() => null)) || []).map(x => ({ id: x.key, at: x.at, size: x.size, kind: x.kind, counts: x.counts }))
}
export async function readBackup(id) {
  const text = isElectron && window.marginaliaDesktop?.backup ? await window.marginaliaDesktop.backup.read(id) : await db.cacheGet(id)
  if (!text) throw new Error('Backup not found')
  return JSON.parse(text)
}

/**
 * Restore. mode 'merge' (default, safe): adds what is missing and takes a record only when it is newer — nothing is deleted.
 * mode 'replace': a safety backup of the current state is made first, then the backup's records overwrite matching ids.
 */
export async function restoreBackup(data, { mode = 'merge' } = {}) {
  if (!data || data.app !== 'marginalia' || data.kind !== 'backup') throw new Error('This is not a Marginalia backup file')
  if (mode === 'replace') await writeBackup('before-restore')
  const sum = { books: 0, files: 0, records: 0, cache: 0, settings: 0 }
  const local = new Map((await db.books()).map(b => [b.id, b]))
  for (const rb of data.books || []) {
    const lb = local.get(rb.id)
    const file = data.files?.[rb.id]
    if (!lb || mode === 'replace' || (rb.lastOpenedAt || 0) > (lb.lastOpenedAt || 0)) {
      const cover = rb.cover ? await b64ToBlob(rb.cover).catch(() => null) : lb?.cover || null
      const hasFile = !!file || !!(lb && !lb.stub) || !!(await db.file(rb.id).catch(() => null))
      await db.rawPut('books', { ...(lb || {}), ...rb, cover, stub: !hasFile })
      sum.books++
    }
    if (file && !(await db.file(rb.id).catch(() => null))) {
      const blob = await b64ToBlob(file.data)
      await db.putFile(rb.id, new File([blob], file.name || rb.fileName || 'book', { type: file.type }))
      const b = await db.book(rb.id); if (b?.stub) await db.rawPut('books', { ...b, stub: false })
      sum.files++
    }
  }
  for (const s of STORES) {
    const mine = new Map((await db.raw(s)).map(x => [x.id, x]))
    for (const r of data[s] || []) {
      const l = mine.get(r.id)
      if (!l || mode === 'replace' || stamp(r) > stamp(l)) { await db.rawPut(s, r); sum.records++ }
    }
  }
  for (const [k, v] of data.aicache || []) {
    if (mode === 'replace' || (await db.cacheGet(k).catch(() => undefined)) === undefined) { await db.cacheSet(k, v); sum.cache++ }
  }
  for (const [k, v] of Object.entries(data.local || {})) {
    const cur = localStorage.getItem(k)
    if (k === 'marginalia.settings.v1' && cur) {
      // keep this device's settings; only fill in what is missing
      try { const a = JSON.parse(cur), b = JSON.parse(v); for (const [kk, vv] of Object.entries(b)) if (!(kk in a)) a[kk] = vv; localStorage.setItem(k, JSON.stringify(a)) } catch {}
      continue
    }
    if (cur == null || mode === 'replace') { localStorage.setItem(k, v); sum.settings++ }
  }
  return sum
}

/** On start: back up when the app version changed, and at most once a day. */
export async function autoBackup() {
  const lastV = localStorage.getItem('marginalia.lastVersion')
  const last = +(localStorage.getItem('marginalia.lastBackup') || 0)
  const versionChanged = lastV !== APP_VERSION
  if (!versionChanged && Date.now() - last < 20 * 3600e3) return null
  if (!(await db.books()).length && !(await db.raw('notes')).length) { localStorage.setItem('marginalia.lastVersion', APP_VERSION); return null }
  try {
    const d = await writeBackup(versionChanged ? `auto-before-${APP_VERSION}` : 'auto')
    localStorage.setItem('marginalia.lastVersion', APP_VERSION)
    return d
  } catch (e) { console.warn('auto backup failed', e); return null }
}

export const fmtSize = n => n > 1048576 ? (n / 1048576).toFixed(1) + ' MB' : Math.max(1, Math.round(n / 1024)) + ' KB'
export { uid }
