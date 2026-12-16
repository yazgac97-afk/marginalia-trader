// Library search: index the text of every book once (stored on this device), search across all books,
// highlights, notes and flashcards, and ask the AI a question answered from your whole library with sources.
import { h, icon, iconBtn, toast, renderMarkdown, escapeHTML } from './dom.js'
import { db } from '../db.js'
import { chat } from '../ai/client.js'
import { settings, hasKey, onSettings } from '../settings.js'
import { systemPrompt } from '../ai/prompts.js'
import { oneNoteButton, copyText } from './clip.js'

const SEG = 2600
const SIMPLE = new Set(['txt', 'md', 'html', 'docx', 'article'])
const FLOW = new Set(['epub', 'mobi', 'azw', 'azw3', 'kf8', 'prc', 'fb2', 'fbz', 'cbz'])
export const fold = s => String(s || '').toLocaleLowerCase('tr').normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/ı/g, 'i')
const segKey = id => `${id}:segs1`

/** Text of one book in segments [{label, text, anchor}] (cached). */
export async function bookSegments(book, onProgress) {
  const hit = await db.cacheGet(segKey(book.id)).catch(() => null)
  if (hit?.segs) return hit.segs
  const file = await db.file(book.id)
  if (!file) return []
  const segs = []
  const push = (label, text, anchor) => {
    text = text.replace(/[ \t]+/g, ' ').replace(/\n{3,}/g, '\n\n').trim()
    for (let i = 0; i < text.length; i += SEG) segs.push({ label, text: text.slice(i, i + SEG + 200), anchor })
  }
  if (book.format === 'pdf') {
    const pdfjs = await import('pdfjs-dist')
    const { default: workerUrl } = await import('pdfjs-dist/build/pdf.worker.min.mjs?url')
    pdfjs.GlobalWorkerOptions.workerSrc = workerUrl
    const task = pdfjs.getDocument({ data: new Uint8Array(await file.arrayBuffer()), isEvalSupported: false })
    const pdf = await task.promise
    const { ocrCache, isScannedText } = await import('./ocr.js')
    const ocr = (await ocrCache(book.id)).pages || {}
    for (let p = 1; p <= pdf.numPages; p++) {
      const tc = await (await pdf.getPage(p)).getTextContent()
      let t = tc.items.map(it => it.str + (it.hasEOL ? '\n' : ' ')).join('')
      if (isScannedText(t) && ocr[p]) t = ocr[p]
      push(`p. ${p}`, t, { page: p - 1 })
      if (p % 20 === 0) onProgress?.(p / pdf.numPages)
    }
    task.destroy()
  } else {
    let bk
    if (FLOW.has(book.format)) { const { makeBook } = await import('../lib/foliate/view.js'); bk = await makeBook(file) }
    else if (SIMPLE.has(book.format)) { const { bookFromSimpleFile } = await import('../reader/htmlbook.js'); bk = await bookFromSimpleFile(file, book.format, { title: book.title }) }
    else return []
    const secs = bk.sections || []
    for (let i = 0; i < secs.length; i++) {
      if (!secs[i].createDocument || secs[i].linear === 'no') continue
      try {
        const doc = await secs[i].createDocument()
        doc.querySelectorAll('script, style').forEach(e => e.remove())
        const text = doc.body?.innerText ?? doc.body?.textContent ?? ''
        if (text.trim()) push(`§${i + 1}`, text, { section: i })
      } catch {}
      if (i % 10 === 0) onProgress?.(i / secs.length)
    }
  }
  db.cacheSet(segKey(book.id), { segs, at: Date.now() }).catch(() => {})
  return segs
}

/** Index every book that is not indexed yet. */
export async function indexLibrary(onStatus) {
  const books = (await db.books()).filter(b => !b.stub)
  let done = 0
  for (const b of books) {
    const hit = await db.cacheGet(segKey(b.id)).catch(() => null)
    if (!hit?.segs) {
      onStatus?.(`Indexing “${b.title}” (${done + 1}/${books.length})…`)
      try { await bookSegments(b, f => onStatus?.(`Indexing “${b.title}” ${Math.round(f * 100)}% (${done + 1}/${books.length})…`)) } catch (e) { console.warn('index', b.title, e) }
    }
    done++
  }
  onStatus?.('')
  return books.length
}

/** Search: returns [{book, seg, score, snippet}] (best first). */
export async function searchLibrary(query, { limit = 60 } = {}) {
  const terms = fold(query).split(/[^\p{L}\p{N}]+/u).filter(t => t.length > 1)
  if (!terms.length) return []
  const phrase = fold(query).trim()
  const books = (await db.books()).filter(b => !b.stub)
  const out = []
  for (const b of books) {
    const segs = (await db.cacheGet(segKey(b.id)).catch(() => null))?.segs
    if (!segs) continue
    for (const s of segs) {
      const t = fold(s.text)
      let score = 0, all = true
      for (const term of terms) {
        let c = 0, i = t.indexOf(term)
        while (i >= 0 && c < 20) { c++; i = t.indexOf(term, i + term.length) }
        if (!c) all = false
        score += c ? 1 + Math.log(c) : 0
      }
      if (!score) continue
      if (all) score *= 2
      if (terms.length > 1 && t.includes(phrase)) score *= 2
      out.push({ book: b, seg: s, score, first: t.indexOf(terms[0]) })
    }
  }
  out.sort((a, b) => b.score - a.score)
  return out.slice(0, limit).map(r => ({ ...r, snippet: snippet(r.seg.text, r.first) }))
}
const snippet = (text, at) => { const s = Math.max(0, at - 140); return (s ? '…' : '') + text.slice(s, s + 360).replace(/\s+/g, ' ') + '…' }
const mark = (text, query) => {
  let html = escapeHTML(text)
  for (const term of query.split(/\s+/).filter(t => t.length > 1)) html = html.replace(new RegExp(`(${term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')})`, 'gi'), '<mark>$1</mark>')
  return html
}

// ---------------------------------------------------------------- screen
export async function searchScreen(shell, initial) {
  // 8.3: remembers the last search, so Back from a result returns to the same results
  const input = h('input', { class: 'input big-search', type: 'search', 'aria-label': 'Search inside all books', placeholder: 'Search passages, highlights and notes inside all books…', value: initial ?? sessionStorage.getItem('marginalia.searchQ') ?? '' })
  const status = h('div', { class: 'muted small ls-status' })
  const results = h('div', { class: 'ls-results' })
  const answer = h('div', { class: 'ls-answer' })
  let last = []
  const run = async () => {
    const q = input.value.trim()
    if (!q) return
    sessionStorage.setItem('marginalia.searchQ', q)
    answer.replaceChildren()
    status.textContent = 'Searching…'
    const [hits, quotes, notes, cards] = await Promise.all([searchLibrary(q), db.quotes(), db.allNotes(), db.cards()])
    const fq = fold(q)
    const qm = quotes.filter(x => fold(x.text + ' ' + (x.note || '')).includes(fq)).slice(0, 12)
    const nm = notes.filter(x => fold((x.title || '') + ' ' + (x.body || '')).includes(fq)).slice(0, 12)
    const cm = cards.filter(x => fold(x.front + ' ' + x.back).includes(fq)).slice(0, 12)
    last = hits
    status.textContent = `${hits.length} passages in books · ${qm.length} highlights · ${nm.length} notes · ${cm.length} flashcards`
    const byBook = new Map()
    for (const r of hits) { if (!byBook.has(r.book.id)) byBook.set(r.book.id, []); byBook.get(r.book.id).push(r) }
    results.replaceChildren(
      h('div', { class: 'row ls-ask-row' }, h('button', { class: 'btn primary', disabled: !hits.length && !qm.length && !nm.length, onclick: () => ask(q) }, icon('sparkles', 15), ' Ask AI — answer from my library'),
        h('span', { class: 'muted small' }, 'Uses the best passages above, with sources')),
      ...[...byBook.values()].map(list => h('section', { class: 'ls-book' },
        h('h3', {}, icon('book', 15), ' ', list[0].book.title, h('span', { class: 'muted small' }, ` · ${list.length}`)),
        ...list.slice(0, 6).map(r => h('button', { class: 'ls-hit', onclick: () => shell.openBook(r.book.id, r.seg.anchor) },
          h('span', { class: 'ls-label' }, r.seg.label), h('span', { class: 'ls-snip', html: mark(r.snippet, q) }))))),
      qm.length ? h('section', { class: 'ls-book' }, h('h3', {}, icon('quote', 15), ' Highlights'), ...qm.map(x => h('button', { class: 'ls-hit', onclick: () => shell.openBook(x.bookId, x.anchor) }, h('span', { class: 'ls-label' }, x.bookTitle || ''), h('span', { class: 'ls-snip', html: mark(x.text, q) })))) : null,
      nm.length ? h('section', { class: 'ls-book' }, h('h3', {}, icon('note', 15), ' Notes'), ...nm.map(x => h('button', { class: 'ls-hit', onclick: () => shell.showNotebook(x.id) }, h('span', { class: 'ls-label' }, x.title || x.bookTitle || 'Note'), h('span', { class: 'ls-snip', html: mark((x.body || '').slice(0, 300), q) })))) : null,
      cm.length ? h('section', { class: 'ls-book' }, h('h3', {}, icon('cards', 15), ' Flashcards'), ...cm.map(x => h('div', { class: 'ls-hit' }, h('span', { class: 'ls-label' }, x.bookTitle || ''), h('span', { class: 'ls-snip' }, `${x.front} — ${x.back}`)))) : null,
      !hits.length && !qm.length && !nm.length && !cm.length ? h('p', { class: 'muted' }, 'Nothing found. Try other words (search works in Turkish and English).') : null)
  }
  const ask = async q => {
    if (!hasKey()) return toast('Add your API key first (the key button in the top bar)')
    const top = last.slice(0, 14)
    const quotes = (await db.quotes()).filter(x => fold(x.text + ' ' + (x.note || '')).includes(fold(q))).slice(0, 8)
    const ctx = top.map((r, i) => `[S${i + 1}] ${r.book.title} · ${r.seg.label}\n${r.seg.text.slice(0, 1800)}`).join('\n\n') +
      (quotes.length ? '\n\nMy highlights:\n' + quotes.map(x => `- “${x.text}” (${x.bookTitle})${x.note ? ` — my note: ${x.note}` : ''}`).join('\n') : '')
    const body = h('div', { class: 'md' }, h('span', { class: 'snip-status' }, h('span', { class: 'dots' }), 'Reading your library…'))
    const foot = h('div', { class: 'snip-card-foot', hidden: true })
    answer.replaceChildren(h('article', { class: 'snip-card ls-ans' }, h('div', { class: 'snip-card-head' }, icon('sparkles', 15), h('b', {}, q)), body, foot,
      h('div', { class: 'ls-sources' }, top.map((r, i) => h('button', { class: 'toc-chip', title: r.snippet, onclick: () => shell.openBook(r.book.id, r.seg.anchor) }, `S${i + 1} · ${r.book.title.slice(0, 28)} · ${r.seg.label}`)))))
    answer.scrollIntoView({ behavior: 'smooth' })
    let raf = 0, latest = ''
    try {
      const out = await chat([{ role: 'user', content: `Passages from my library:\n<library>\n${ctx}\n</library>\n\nQuestion: ${q}\n\nAnswer from these passages. Cite sources inline as [S1], [S2] (and say which book). If the passages do not answer it, say so and add what you know, labelled "Outside my library". Formulas in LaTeX.` }],
        { system: systemPrompt({}), model: settings.model, maxTokens: 5000, onDelta: t => { latest = t; if (!raf) raf = requestAnimationFrame(() => { raf = 0; body.innerHTML = renderMarkdown(latest) }) } })
      cancelAnimationFrame(raf); body.innerHTML = renderMarkdown(out)
      foot.hidden = false
      foot.replaceChildren(oneNoteButton(() => out), h('button', { class: 'mini-btn', onclick: () => copyText(out, 'Copied') }, 'Copy text'))
    } catch (e) { body.innerHTML = renderMarkdown(`**Error:** ${e.message}`) }
  }
  if (input.value.trim()) setTimeout(run, 0)
  input.addEventListener('keydown', e => { if (e.key === 'Enter') run() })
  const idxBtn = h('button', { class: 'btn small', onclick: async () => { idxBtn.disabled = true; await indexLibrary(s => { status.textContent = s }); idxBtn.disabled = false; status.textContent = 'Library indexed ✓' } }, icon('refresh', 14), ' Index books')
  const ocrBox = h('div', { class: 'ls-ocr' })
  const checkScanned = async () => {
    const { scannedBooks, ocrBook } = await import('./ocr.js')
    const list = await scannedBooks()
    if (!list.length) return ocrBox.replaceChildren()
    let ctrl = null
    const go = h('button', { class: 'btn small primary', onclick: async () => {
      if (ctrl) { ctrl.abort(); return }
      ctrl = new AbortController(); go.textContent = 'Stop OCR'
      try { for (const b of list) { if (ctrl.signal.aborted) break; await ocrBook(b, s => { status.textContent = s }, ctrl.signal) } await indexLibrary(s => { status.textContent = s }); status.textContent = 'Scanned books are searchable now ✓' }
      catch (e) { toast(e.message) } finally { ctrl = null; checkScanned() }
    } }, icon('ocr', 14), ' Make them searchable (OCR)')
    ocrBox.replaceChildren(icon('scan', 15), h('span', {}, `${list.length} scanned PDF${list.length > 1 ? 's' : ''} (pages are images): ${list.slice(0, 3).map(b => '“' + b.title.slice(0, 30) + '”').join(', ')}${list.length > 3 ? '…' : ''} — on-device OCR, English + Turkish, free.`), go)
  }
  const el = h('div', { class: 'screen words ls-screen' },
    h('header', { class: 'topbar' }, iconBtn('back', 'Back', () => shell.showLibrary()), h('h2', {}, 'Search everything'), h('div', { class: 'spacer' }), idxBtn),
    h('div', { class: 'quotes-lib-body' },
      h('div', { class: 'row ls-bar' }, input, h('button', { class: 'btn primary', onclick: run }, icon('search', 15), ' Search')),
      status, ocrBox, answer, results))
  setTimeout(() => input.focus(), 50)
  indexLibrary(s => { if (!input.value) status.textContent = s || 'All books indexed — type to search' }).then(checkScanned)
  return el
}
