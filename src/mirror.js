// 8.1.3 — phone safety net: everything in the library is mirrored to the app's own files folder
// (Android: /data/data/com.eray.marginalia/files/marginalia/). If the WebView storage ever comes back
// without books (closed app, update, Android clean-up), they are restored from here on the next start.
//   library/<id>.bin  the book / article file        state.json  books, highlights, notes, cards, settings
import { db, hooks } from './db.js'
import { isNative } from './platform.js'

const ROOT = 'marginalia'
let FS = null
async function fs() {
  if (FS) return FS
  if (window.__mirrorFS) return (FS = window.__mirrorFS) // tests
  if (!isNative) return null
  const { Filesystem, Directory, Encoding } = await import('@capacitor/filesystem')
  const { Capacitor } = await import('@capacitor/core')
  const D = { directory: Directory.Data }
  FS = {
    async exists(path) { try { await Filesystem.stat({ ...D, path }); return true } catch { return false } },
    async writeText(path, text) { await Filesystem.writeFile({ ...D, path, data: text, encoding: Encoding.UTF8, recursive: true }) },
    async readText(path) { try { return (await Filesystem.readFile({ ...D, path, encoding: Encoding.UTF8 })).data } catch { return null } },
    async writeB64(path, b64, append) { await (append ? Filesystem.appendFile({ ...D, path, data: b64 }) : Filesystem.writeFile({ ...D, path, data: b64, recursive: true })) },
    async rename(from, to) { await Filesystem.rename({ ...D, from, to, toDirectory: Directory.Data }) },
    async remove(path) { try { await Filesystem.deleteFile({ ...D, path }) } catch {} },
    async readBlob(path) { const { uri } = await Filesystem.getUri({ ...D, path }); const r = await fetch(Capacitor.convertFileSrc(uri)); if (!r.ok) throw new Error('read ' + r.status); return r.blob() },
  }
  return FS
}

const fileOf = id => `${ROOT}/library/${id}.bin`
const CHUNK = 3 * 1024 * 1024 // multiple of 3 → base64 chunks join cleanly
const toB64 = u8 => { let s = ''; for (let i = 0; i < u8.length; i += 0x8000) s += String.fromCharCode.apply(null, u8.subarray(i, i + 0x8000)); return btoa(s) }

let restoring = false
const queue = new Map()
let qRun = null
async function saveFile(id, blob) {
  const F = await fs(); if (!F || !blob) return
  const tmp = fileOf(id) + '.part'
  for (let off = 0, first = true; off < blob.size || first; off += CHUNK, first = false) {
    const u8 = new Uint8Array(await blob.slice(off, off + CHUNK).arrayBuffer())
    await F.writeB64(tmp, toB64(u8), !first)
    if (!blob.size) break
  }
  await F.remove(fileOf(id))
  await F.rename(tmp, fileOf(id))
}
function queueFile(id, blob) {
  if (restoring) return
  queue.set(id, blob)
  if (!qRun) qRun = (async () => {
    while (queue.size) {
      const [qid, b] = queue.entries().next().value; queue.delete(qid)
      try { await saveFile(qid, b) } catch (e) { console.warn('mirror file', qid, e) }
    }
    qRun = null
  })()
}

let stateT = 0, dirty = false
async function saveState() {
  const F = await fs(); if (!F) return
  dirty = false
  const { buildBackup } = await import('./backup.js')
  const data = await buildBackup({ files: false, cache: false })
  data.mirror = { at: Date.now(), files: (await db.books()).filter(b => !b.stub).map(b => b.id) }
  await F.writeText(`${ROOT}/state.json.part`, JSON.stringify(data))
  await F.remove(`${ROOT}/state.json`)
  await F.rename(`${ROOT}/state.json.part`, `${ROOT}/state.json`)
}
function scheduleState(delay = 2500) {
  if (restoring) return
  dirty = true
  clearTimeout(stateT)
  stateT = setTimeout(() => saveState().catch(e => console.warn('mirror state', e)), delay)
}
export async function flush() { clearTimeout(stateT); if (dirty) await saveState().catch(e => console.warn('mirror state', e)); if (qRun) await qRun }

/** Start mirroring (call once at start-up, after restoreIfMissing). */
export async function startMirror() {
  if (!(await fs())) return
  hooks.onFile = (id, blob) => { queueFile(id, blob); scheduleState() }
  hooks.onChange = () => scheduleState()
  hooks.onDelete = async id => { const F = await fs(); await F.remove(fileOf(id)); scheduleState(500) }
  addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') flush() })
  addEventListener('pagehide', () => flush())
  // first run (or files added before 8.1.3): mirror every book that is not in the folder yet
  const F = await fs()
  for (const b of await db.books()) {
    if (b.stub || await F.exists(fileOf(b.id))) continue
    const f = await db.file(b.id).catch(() => null)
    if (f) queueFile(b.id, f)
  }
  scheduleState(1500)
}

/** On start-up: bring back anything the WebView storage lost. Returns the number of books restored. */
export async function restoreIfMissing() {
  const F = await fs(); if (!F) return 0
  const text = await F.readText(`${ROOT}/state.json`)
  if (!text) return 0
  let state; try { state = JSON.parse(text) } catch { return 0 }
  const have = new Map((await db.books()).map(b => [b.id, b]))
  const lost = (state.books || []).filter(b => !have.has(b.id) || (have.get(b.id).stub && !b.stub))
  const quotesLost = (await db.raw('quotes')).length < (state.quotes || []).length
  const notesLost = (await db.raw('notes')).length < (state.notes || []).length
  if (!lost.length && !quotesLost && !notesLost) return 0
  restoring = true
  let n = 0
  try {
    for (const b of lost) {
      if (!(await F.exists(fileOf(b.id)))) continue
      try {
        const blob = await F.readBlob(fileOf(b.id))
        await db.putFile(b.id, new File([blob], b.fileName || `${b.title || 'book'}.${b.format === 'article' ? 'html' : 'bin'}`, { type: blob.type || '' }))
        n++
      } catch (e) { console.warn('mirror restore', b.id, e) }
    }
    const { restoreBackup } = await import('./backup.js')
    await restoreBackup(state, { mode: 'merge' })
  } finally { restoring = false }
  return n || lost.length
}
