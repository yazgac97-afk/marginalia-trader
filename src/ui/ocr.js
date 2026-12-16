// On-device OCR for scanned PDFs (Tesseract, English + Turkish, bundled — works offline, no API cost).
// Text is cached per book in the AI cache (`<id>:ocr1`) and used by search, the library index and AI tools.
import { db } from '../db.js'

const base = () => new URL('./ocr/', location.href).href
let workerP = null
export const ocrKey = id => `${id}:ocr1`

async function worker() {
  workerP ??= (async () => {
    const { createWorker } = await import('tesseract.js')
    return createWorker(['eng', 'tur'], 1, {
      workerPath: base() + 'worker.min.js', corePath: base(), langPath: base() + 'lang', gzip: true,
      workerBlobURL: false, cacheMethod: 'none',
    })
  })().catch(e => { workerP = null; throw e })
  return workerP
}

/** OCR an image (canvas, blob, data URL). Returns { text, confidence }. */
export async function ocrImage(img) {
  const w = await worker()
  const { data } = await w.recognize(img)
  return { text: (data.text || '').replace(/[ \t]+\n/g, '\n').trim(), confidence: data.confidence ?? 0 }
}

export async function ocrCache(bookId) { return (await db.cacheGet(ocrKey(bookId)).catch(() => null)) || { pages: {} } }
export async function saveOcr(bookId, cache) { cache.at = Date.now(); await db.cacheSet(ocrKey(bookId), cache) }

/** Is a page's own text layer empty (a scanned page)? */
export const isScannedText = t => String(t || '').replace(/\s+/g, '').length < 25

async function renderPage(pdf, p, width = 1700) {
  const page = await pdf.getPage(p)
  const vp1 = page.getViewport({ scale: 1 })
  const vp = page.getViewport({ scale: Math.min(3, width / vp1.width) })
  const c = document.createElement('canvas'); c.width = Math.round(vp.width); c.height = Math.round(vp.height)
  const ctx = c.getContext('2d'); ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, c.width, c.height)
  await page.render({ canvasContext: ctx, canvas: c, viewport: vp }).promise
  return c
}

/**
 * OCR every page of a PDF that has no text layer. pdf: a pdfjs document. pages: optional list of 1-based numbers.
 * onProgress(done, total, page). Returns the cache { pages: { [n]: text } }.
 */
export async function ocrPdf(bookId, pdf, { pages = null, onProgress, signal, force = false } = {}) {
  const cache = await ocrCache(bookId)
  const want = []
  const list = pages || Array.from({ length: pdf.numPages }, (_, i) => i + 1)
  for (const p of list) {
    if (!force && cache.pages[p] != null) continue
    if (!pages) { const tc = await (await pdf.getPage(p)).getTextContent(); if (!isScannedText(tc.items.map(i => i.str).join(''))) continue }
    want.push(p)
  }
  let done = 0
  for (const p of want) {
    if (signal?.aborted) break
    onProgress?.(done, want.length, p)
    try { const c = await renderPage(pdf, p); cache.pages[p] = (await ocrImage(c)).text; c.width = 0 } catch (e) { console.warn('ocr page', p, e) }
    done++
    if (done % 5 === 0) await saveOcr(bookId, cache)
  }
  await saveOcr(bookId, cache)
  onProgress?.(done, want.length, null)
  return cache
}

/** How many of the first pages are scanned (quick check when a PDF opens). */
export async function looksScanned(pdf, sample = 6) {
  let empty = 0, n = Math.min(sample, pdf.numPages)
  for (let p = 1; p <= n; p++) { const tc = await (await pdf.getPage(p)).getTextContent(); if (isScannedText(tc.items.map(i => i.str).join(''))) empty++ }
  return n > 0 && empty / n >= 0.5
}

async function openPdf(book) {
  const file = await db.file(book.id)
  if (!file) throw new Error('The book file is not on this device')
  const pdfjs = await import('pdfjs-dist')
  const { default: workerUrl } = await import('pdfjs-dist/build/pdf.worker.min.mjs?url')
  pdfjs.GlobalWorkerOptions.workerSrc = workerUrl
  const task = pdfjs.getDocument({ data: new Uint8Array(await file.arrayBuffer()), isEvalSupported: false })
  return { pdf: await task.promise, task }
}

/** Text-derived caches of a book are stale after OCR. */
export async function invalidateText(bookId) {
  for (const k of ['segs1', 'chunks2', 'digest2']) await db.cacheDelete(`${bookId}:${k}`).catch(() => {})
  try { (await import('../ai/docindex.js')).forget(bookId) } catch {}
}

/** OCR a whole library book (scanned pages only). */
export async function ocrBook(book, onStatus, signal) {
  const { pdf, task } = await openPdf(book)
  try {
    const cache = await ocrPdf(book.id, pdf, { signal, onProgress: (d, n, p) => onStatus?.(p ? `OCR “${book.title}”: page ${p} (${d + 1}/${n})…` : '') })
    await invalidateText(book.id)
    return Object.keys(cache.pages).length
  } finally { task.destroy() }
}

/** PDFs in the library whose pages are mostly images (and not OCR'd yet). */
export async function scannedBooks() {
  const books = (await db.books()).filter(b => b.format === 'pdf' && !b.stub)
  const out = []
  for (const b of books) {
    const segs = (await db.cacheGet(`${b.id}:segs1`).catch(() => null))?.segs
    if (!segs?.length) continue
    const pages = new Set(segs.map(s => s.anchor?.page)).size || 1
    const chars = segs.reduce((a, s) => a + s.text.replace(/\s+/g, '').length, 0)
    if (chars / pages < 120) out.push(b)
  }
  return out
}
