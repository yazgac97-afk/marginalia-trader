// IndexedDB persistence: library, files, quotes, notes, AI cache
import { openDB } from 'idb'

const dbp = openDB('marginalia', 3, {
  upgrade(db, oldVersion) {
    if (oldVersion < 1) {
      db.createObjectStore('books', { keyPath: 'id' })
      db.createObjectStore('files')
      const q = db.createObjectStore('quotes', { keyPath: 'id' })
      q.createIndex('bookId', 'bookId')
      const n = db.createObjectStore('notes', { keyPath: 'id' })
      n.createIndex('bookId', 'bookId')
      db.createObjectStore('aicache')
    }
    if (oldVersion < 2) {
      const b = db.createObjectStore('bookmarks', { keyPath: 'id' })
      b.createIndex('bookId', 'bookId')
      const w = db.createObjectStore('words', { keyPath: 'id' })
      w.createIndex('word', 'word')
    }
    if (oldVersion < 3) {
      const c = db.createObjectStore('cards', { keyPath: 'id' })
      c.createIndex('bookId', 'bookId')
      c.createIndex('due', 'due')
    }
  },
})

/** Deleted ids, remembered so a sync does not bring them back. */
export function tomb(store, id) { try { const k = 'marginalia.tombs', t = JSON.parse(localStorage.getItem(k) || '{}'); (t[store] ||= {})[id] = Date.now(); localStorage.setItem(k, JSON.stringify(t)) } catch {} }
export const tombs = () => { try { return JSON.parse(localStorage.getItem('marginalia.tombs') || '{}') } catch { return {} } }

export const uid = () => (crypto.randomUUID?.() ?? (Date.now().toString(36) + Math.random().toString(36).slice(2)))

export const db = {
  async books() {
    const all = await (await dbp).getAll('books')
    return all.sort((a, b) => (b.lastOpenedAt || b.addedAt) - (a.lastOpenedAt || a.addedAt))
  },
  async book(id) { return (await dbp).get('books', id) },
  async putBook(b) { const tx = (await dbp).transaction('books', 'readwrite', { durability: 'strict' }); tx.store.put(b); await tx.done },
  async patchBook(id, patch) {
    // 8.14: read and write in ONE transaction. Two saves at the same moment (reading position + “last opened” + contents)
    // used to read the same old record, and the later one wiped what the first had just written.
    const tx = (await dbp).transaction('books', 'readwrite')
    const b = await tx.store.get(id)
    if (b) { Object.assign(b, patch); tx.store.put(b) }
    await tx.done
    return b
  },
  async file(id) { return (await dbp).get('files', id) },
  async putFile(id, blob) { const tx = (await dbp).transaction('files', 'readwrite', { durability: 'strict' }); tx.store.put(blob, id); await tx.done },
  async deleteBook(id) {
    const d = await dbp
    const tx = d.transaction(['books', 'files', 'quotes', 'notes', 'aicache', 'bookmarks'], 'readwrite')
    tx.objectStore('books').delete(id)
    tx.objectStore('files').delete(id)
    for (const store of ['quotes', 'notes', 'bookmarks']) {
      const s = tx.objectStore(store)
      for (const key of await s.index('bookId').getAllKeys(id)) s.delete(key)
    }
    const ai = tx.objectStore('aicache')
    for (const key of await ai.getAllKeys()) if (String(key).startsWith(id + ':')) ai.delete(key)
    await tx.done
  },
  async quotes(bookId) {
    const d = await dbp
    const list = bookId ? await d.getAllFromIndex('quotes', 'bookId', bookId) : await d.getAll('quotes')
    return list.sort((a, b) => b.createdAt - a.createdAt)
  },
  async putQuote(q) { q.updatedAt = Date.now(); return (await dbp).put('quotes', q) },
  async deleteQuote(id) { tomb('quotes', id); return (await dbp).delete('quotes', id) },
  async notes(bookId) {
    const d = await dbp
    const list = bookId ? await d.getAllFromIndex('notes', 'bookId', bookId) : await d.getAll('notes')
    return list.sort((a, b) => b.updatedAt - a.updatedAt)
  },
  async putNote(n) { return (await dbp).put('notes', n) },
  async deleteNote(id) { tomb('notes', id); return (await dbp).delete('notes', id) },
  async bookmarks(bookId) {
    const list = await (await dbp).getAllFromIndex('bookmarks', 'bookId', bookId)
    return list.sort((a, b) => (a.fraction ?? 0) - (b.fraction ?? 0))
  },
  async allBookmarks() { return (await dbp).getAll('bookmarks') },
  async putBookmark(b) { b.updatedAt = Date.now(); return (await dbp).put('bookmarks', b) },
  async deleteBookmark(id) { tomb('bookmarks', id); return (await dbp).delete('bookmarks', id) },
  async words() { return (await (await dbp).getAll('words')).sort((a, b) => b.createdAt - a.createdAt) },
  async wordsFor(word) { return (await dbp).getAllFromIndex('words', 'word', word) },
  async putWord(w) { w.updatedAt = Date.now(); return (await dbp).put('words', w) },
  async deleteWord(id) { tomb('words', id); return (await dbp).delete('words', id) },
  async allNotes() { return (await dbp).getAll('notes') },
  async cards(bookId) {
    const d = await dbp
    const list = bookId ? await d.getAllFromIndex('cards', 'bookId', bookId) : await d.getAll('cards')
    return list.sort((a, b) => (a.due || 0) - (b.due || 0))
  },
  async putCard(c) { c.updatedAt = Date.now(); return (await dbp).put('cards', c) },
  async deleteCard(id) { tomb('cards', id); return (await dbp).delete('cards', id) },
  async putBooks(list) { const d = await dbp; const tx = d.transaction('books', 'readwrite'); for (const b of list) tx.store.put(b); await tx.done },
  async raw(store) { return (await dbp).getAll(store) },
  async rawPut(store, item) { return (await dbp).put(store, item) },
  async rawDelete(store, id) { return (await dbp).delete(store, id) },
  async cacheGet(key) { return (await dbp).get('aicache', key) },
  async cacheSet(key, value) { return (await dbp).put('aicache', value, key) },
  async cacheDelete(key) { return (await dbp).delete('aicache', key) },
  async cacheKeys() { return (await dbp).getAllKeys('aicache') },
}

// 8.1.3: phone safety net (mirror.js) — told about every change so it can keep a copy outside the WebView
export const hooks = { onFile: null, onChange: null, onDelete: null }
for (const k of Object.keys(db)) {
  if (!/^(put|patch|delete|raw(Put|Delete))/.test(k)) continue
  const fn = db[k]
  db[k] = async function (...a) {
    const r = await fn.apply(this, a)
    try {
      if (k === 'putFile') hooks.onFile?.(a[0], a[1])
      else if (k === 'deleteBook') hooks.onDelete?.(a[0])
      else hooks.onChange?.(k)
    } catch {}
    return r
  }
}

