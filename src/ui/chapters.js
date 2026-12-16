// 8.7: chapters & sub-chapters for the Notebook — every book's table of contents, remembered,
// so you can write a note for any chapter and see notes grouped the way the book is.
import { db } from '../db.js'

const SIMPLE = new Set(['txt', 'md', 'html', 'docx', 'article'])
const MAX = 800

/** Flat list in book order: [{ l: label, d: depth, t: target (page object or href), p: page index | null }] */
export function flattenToc(toc) {
  const out = []
  const walk = (items, d) => { for (const it of items || []) { if (out.length >= MAX) return; out.push({ l: (it.label || '').trim() || '—', d, t: it.target ?? null, p: typeof it.target?.page === 'number' ? it.target.page : null }); walk(it.subitems, d + 1) } }
  walk(toc, 0)
  return out
}

/** Remember a book's contents (called by the reader whenever it knows them). */
export async function cacheToc(book, toc) {
  const flat = flattenToc(toc)
  if (!flat.length) return
  const sig = flat.map(x => x.l).join('|').length + ':' + flat.length
  if (book.tocSig === sig) return
  book.tocFlat = flat; book.tocSig = sig
  await db.patchBook(book.id, { tocFlat: flat, tocSig: sig })
}

/** A book's contents, reading the file once if the book was never opened since this version. */
export async function bookToc(book) {
  if (book.tocFlat?.length) return book.tocFlat
  try {
    const file = await db.file(book.id)
    if (!file) return []
    let toc = []
    if (book.format === 'pdf') {
      const pdfjs = await import('pdfjs-dist')
      const workerUrl = (await import('pdfjs-dist/build/pdf.worker.min.mjs?url')).default
      pdfjs.GlobalWorkerOptions.workerSrc ||= workerUrl
      const task = pdfjs.getDocument({ data: new Uint8Array(await file.arrayBuffer()), isEvalSupported: false })
      const pdf = await task.promise
      const outline = await pdf.getOutline().catch(() => null)
      const page = async dest => { try { const d = typeof dest === 'string' ? await pdf.getDestination(dest) : dest; return d ? (typeof d[0] === 'number' ? d[0] : await pdf.getPageIndex(d[0])) : 0 } catch { return 0 } }
      const conv = async items => Promise.all((items || []).map(async it => ({ label: it.title, target: { page: await page(it.dest) }, subitems: it.items?.length ? await conv(it.items) : null })))
      toc = await conv(outline || [])
      task.destroy?.()
    } else if (SIMPLE.has(book.format)) {
      const { bookFromSimpleFile } = await import('../reader/htmlbook.js')
      const b = await bookFromSimpleFile(file, book.format, { title: book.title, author: book.author })
      toc = (b.toc || []).map(function c(it) { return { label: it.label, target: it.href, subitems: it.subitems?.map(c) } })
    } else {
      const { makeBook } = await import('../lib/foliate/view.js')
      const b = await makeBook(file)
      toc = (b.toc || []).map(function c(it) { return { label: it.label, target: it.href, subitems: it.subitems?.length ? it.subitems.map(c) : null } })
    }
    await cacheToc(book, toc)
    return book.tocFlat || []
  } catch (e) { console.warn('toc', e); return [] }
}

const norm = s => String(s || '').toLowerCase().replace(/\s+/g, ' ').trim()

/** Index of the chapter a note belongs to (−1: none). Uses the note's chosen chapter, its page, or its location label. */
export function chapterOf(note, flat) {
  if (!flat?.length) return -1
  if (note.chapterIdx != null && flat[note.chapterIdx] && (!note.chapter || flat[note.chapterIdx].l === note.chapter)) return note.chapterIdx
  if (note.chapter) { const i = flat.findIndex(x => x.l === note.chapter); if (i >= 0) return i }
  const page = note.anchor?.page ?? note.anchor?.rects?.[0]?.p
  if (typeof page === 'number' && flat.some(x => x.p != null)) {
    let best = -1
    flat.forEach((x, i) => { if (x.p != null && x.p <= page && (best < 0 || x.p >= flat[best].p)) best = i })
    return best
  }
  // e-books: the section name the reader showed when the note was written
  const lab = norm(note.label)
  if (lab) {
    let best = -1, len = 0
    flat.forEach((x, i) => { const l = norm(x.l); if (l.length > len && l.length > 2 && lab.includes(l)) { best = i; len = l.length } })
    return best
  }
  return -1
}

/** The chapter path: “Part I › Chapter 3 › 3.2 Funding”. */
export function chapterPath(flat, i) {
  if (i < 0 || !flat[i]) return []
  const path = [flat[i].l]
  let d = flat[i].d
  for (let k = i - 1; k >= 0 && d > 0; k--) if (flat[k].d < d) { path.unshift(flat[k].l); d = flat[k].d }
  return path
}

/** Indexes of a chapter and all its sub-chapters. */
export function chapterRange(flat, i) {
  const out = [i]
  for (let k = i + 1; k < flat.length && flat[k].d > flat[i].d; k++) out.push(k)
  return out
}
