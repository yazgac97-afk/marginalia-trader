// 8.13.0: telling books apart. A file name and size only suggest a match; the content digest decides.
// Two different PDFs with the same name and size are never merged, and an unsure match is held back
// (kept on its own, nothing merged) until you link the file yourself.

/** SHA-256 of the file's bytes, hex. */
export async function fileDigest(blob) {
  if (!blob || !globalThis.crypto?.subtle) return null
  const buf = await blob.arrayBuffer()
  const h = await crypto.subtle.digest('SHA-256', buf)
  return [...new Uint8Array(h)].map(b => b.toString(16).padStart(2, '0')).join('')
}

export const nameKey = b => b.fileName && b.size ? `${b.fileName}|${b.size}` : null
export const titleKey = b => b.title ? `t:${String(b.title).toLocaleLowerCase('tr')}|${b.format}` : null

/**
 * Find the local book a remote book record refers to.
 * → { book, by: 'id' | 'digest' }            sure match
 * → { ambiguous: book, by: 'name' | 'title' } a candidate we can't confirm (no digest on one side)
 * → null                                      nothing (or the candidate has a different digest — a different book)
 */
export function matchBook(rb, locals) {
  const byId = locals.find(b => b.id === rb.id)
  if (byId) return { book: byId, by: 'id' }
  if (rb.digest) {
    const d = locals.find(b => b.digest && b.digest === rb.digest)
    if (d) return { book: d, by: 'digest' }
  }
  const nk = nameKey(rb), tk = titleKey(rb)
  const cands = locals.filter(b => (nk && nameKey(b) === nk) || (!nk && tk && titleKey(b) === tk))
    .filter(b => !(b.digest && rb.digest && b.digest !== rb.digest)) // same name and size, different content → a different book
  if (!cands.length) return null
  return { ambiguous: cands[0], by: nk ? 'name' : 'title', count: cands.length }
}

/** On import: is this file the same as a book we already have? */
export function sameFile(existing, { name, size, digest }) {
  if (existing.fileName !== name || existing.size !== size) return false
  if (existing.digest && digest) return existing.digest === digest
  return null // can't tell
}
