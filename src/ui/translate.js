// 8.5: Turkish first — translate this page / a selection (AI panel), the whole article or book
// (a new copy in your library), or make the Turkish PDF (same layout, only the English text changes).
import { h, icon, toast, modal } from './dom.js'
import { settings, hasKey } from '../settings.js'
import { SUFFIX } from '../ai/doctr.js'

/** The language the document tools translate into: Turkish unless you picked another target. */
export const docTarget = () => settings.docTarget || 'Turkish'
const tgtName = () => ({ Turkish: 'Turkish', English: 'English', French: 'French', Italian: 'Italian', Spanish: 'Spanish' })[docTarget()] || docTarget()

/** The Translate menu in the reader toolbar. */
export function translateMenu(reader, anchor) {
  document.querySelector('.popover')?.remove()
  const fmt = reader.book.format
  const pdf = fmt === 'pdf'
  const T = tgtName()
  const item = (ic, label, hint, fn, cls = '') => h('button', { class: 'menu-item rich ' + cls, onclick: () => { pop.remove(); fn() } },
    icon(ic, 17), h('span', { class: 'mi-text' }, h('span', { class: 'mi-label' }, label), h('span', { class: 'mi-hint' }, hint)))
  const pop = h('div', { class: 'popover menu-pop tr-menu' },
    h('div', { class: 'menu-head' }, `Translate → ${T}`),
    item('note', `This page → ${T}`, 'Opens in the AI panel — every sentence, technical terms with the original in ( )', () => reader.translatePage(), 'primary'),
    item('message', 'A selection', 'Select text (or long-press and drag a box on the phone) → Translate', () => toast(innerWidth < 700 ? 'Long-press the page, then drag a box over what you want translated' : 'Select text, then press Translate — or hold the mouse and drag a box', 4000)),
    item('translate', 'Live side by side', `The page and its ${T} translation next to each other`, () => reader.openPanel('translate')),
    h('div', { class: 'menu-sep' }),
    pdf ? item('layout', `Create the ${T} PDF`, 'Same layout and pictures — only the English text is replaced. Added to your library.', () => translateDocument(reader))
      : item('book', fmt === 'article' ? `Translate the whole article → ${T}` : `Translate the whole book → ${T}`, `A new ${T} copy is added to your library (pictures and formatting kept)`, () => translateDocument(reader)),
    h('div', { class: 'menu-shape' }, h('span', {}, 'Into'),
      h('div', { class: 'seg' }, ['Turkish', 'English', 'French', 'Italian', 'Spanish'].map(l => h('button', { class: 'seg-btn' + (docTarget() === l ? ' on' : ''), onclick: e => {
        settings.docTarget = l; pop.remove(); translateMenu(reader, anchor) } }, { Turkish: 'TR', English: 'EN', French: 'FR', Italian: 'IT', Spanish: 'ES' }[l])))))
  document.body.append(pop)
  const r = anchor.getBoundingClientRect()
  pop.style.top = r.bottom + 6 + 'px'
  pop.style.left = Math.max(8, Math.min(innerWidth - pop.offsetWidth - 8, r.left)) + 'px'
  setTimeout(() => document.addEventListener('pointerdown', function close(e) { if (!pop.contains(e.target)) { pop.remove(); document.removeEventListener('pointerdown', close) } }), 0)
}

const fmtTime = s => s < 90 ? `${Math.max(1, Math.round(s))} s` : `${Math.round(s / 60)} min`

/** Whole article / book / PDF → a new translated copy in the library. */
export async function translateDocument(reader) {
  if (!hasKey()) return window.dispatchEvent(new Event('marginalia:need-key'))
  const book = reader.book
  const pdf = book.format === 'pdf'
  const target = docTarget()
  const T = tgtName()
  const total = pdf ? reader.viewer.pageCount : 0
  const cur = pdf ? reader.viewer.currentPage + 1 : 0
  // ---- step 1: what to translate (PDF: pages)
  let range = pdf ? `1-${total}` : ''
  const rangeIn = pdf ? h('input', { class: 'input', value: range, style: { maxWidth: '140px' } }) : null
  const estEl = h('div', { class: 'muted small tr-est' })
  const estimate = async () => {
    if (!pdf) { estEl.textContent = 'The whole text is translated in parts; long books take a while. You can cancel at any time — finished parts are remembered.'; return }
    const [a, b] = parseRange(rangeIn.value, total)
    if (!a) { estEl.textContent = 'Type pages like 1-20'; return }
    let chars = 0
    const sample = Math.min(b - a + 1, 4)
    for (let i = 0; i < sample; i++) chars += (await reader.viewer.pageText(a - 1 + i).catch(() => '')).length
    const perPage = chars / Math.max(1, sample), all = perPage * (b - a + 1)
    const tokens = Math.round(all / 3.6 * 2.3) // in + out
    estEl.textContent = `${b - a + 1} page${b - a + 1 === 1 ? '' : 's'} · about ${Math.round(all / 1000)}k characters · ≈ ${tokens > 1e6 ? (tokens / 1e6).toFixed(1) + 'M' : Math.round(tokens / 1000) + 'k'} AI tokens · ${fmtTime((b - a + 1) * 9)}`
  }
  rangeIn?.addEventListener('input', () => estimate())
  const ok = await new Promise(resolve => {
    let done = false
    modal({
      title: pdf ? `Create the ${T} PDF` : `Translate → ${T}`,
      body: h('div', { class: 'tr-doc' },
        h('p', {}, pdf
          ? `A copy of “${book.title}” with every English paragraph in ${T} — same pages, same layout, fonts close to the original. Pictures, graphs, equations, numbers and labels inside figures stay untouched.`
          : `A ${T} copy of “${book.title}” — pictures, links, headings and formatting stay as they are.`),
        target === 'Turkish' ? h('p', { class: 'muted small' }, 'Technical terms keep the original in parentheses: türev (derivative), oynaklık (volatility).') : null,
        pdf ? h('div', { class: 'row' }, h('label', { class: 'small' }, 'Pages '), rangeIn,
          h('button', { class: 'link small', onclick: () => { rangeIn.value = `${cur}-${cur}`; estimate() } }, `only this page (${cur})`),
          h('button', { class: 'link small', onclick: () => { rangeIn.value = `1-${total}`; estimate() } }, 'all')) : null,
        estEl),
      actions: [{ label: 'Cancel' }, { label: pdf ? 'Create PDF' : 'Translate', primary: true, onclick: () => { done = true; range = rangeIn?.value || ''; resolve(true) } }],
      onClose: () => { if (!done) resolve(false) },
    })
    estimate()
  })
  if (!ok) return
  // ---- step 2: progress
  const ctrl = new AbortController()
  const bar = h('div', { class: 'tr-bar' }, h('i'))
  const status = h('div', { class: 'small muted' }, 'Starting…')
  const t0 = Date.now()
  const prog = f => {
    bar.firstChild.style.width = Math.round(f * 100) + '%'
    const el = (Date.now() - t0) / 1000
    if (f > 0.04) status.dataset.eta = ` · ${fmtTime(el / f - el)} left`
  }
  const m = modal({ title: pdf ? `Creating the ${T} PDF…` : `Translating → ${T}…`, body: h('div', { class: 'tr-progress' }, bar, status, h('p', { class: 'muted small' }, 'You can keep reading. Closing this window cancels.')), onClose: () => ctrl.abort() })
  const setStatus = s => { status.textContent = s + (status.dataset.eta || '') }
  try {
    let nb
    if (pdf) nb = await makeTranslatedPdf(reader, { target, range, signal: ctrl.signal, onStatus: setStatus, onProgress: prog })
    else if (book.format === 'article' || book.format === 'html') {
      const { translateArticleBook } = await import('../ai/doctr.js')
      setStatus('Translating the text…')
      nb = await translateArticleBook(book, { target, signal: ctrl.signal, onProgress: (d, t) => prog(d / t) })
    } else nb = await translateFlowBook(reader, { target, signal: ctrl.signal, onStatus: setStatus, onProgress: prog })
    m.close()
    reader.shell?.refreshLibrary?.()
    toast(`Added to your library: ${nb.title}`, 9000, { label: 'Open', run: () => reader.shell.openBook(nb.id) })
    return nb
  } catch (e) {
    if (e.name === 'AbortError') { toast('Translation cancelled — finished parts are remembered if you start again'); return }
    console.error(e)
    m.close()
    modal({ title: 'Translation stopped', body: h('p', {}, e.message || String(e)) })
  }
}

export function parseRange(v, total) {
  const m = /^\s*(\d+)\s*(?:[-–]\s*(\d+))?\s*$/.exec(v || '')
  if (!m) return [0, 0]
  const a = Math.max(1, Math.min(total, +m[1])), b = Math.max(a, Math.min(total, +(m[2] || m[1])))
  return [a, b]
}

async function makeTranslatedPdf(reader, { target, range, signal, onStatus, onProgress }) {
  const { db, uid } = await import('../db.js')
  const { translatePdf } = await import('../ai/pdftr.js')
  const book = reader.book
  const file = await db.file(book.id)
  if (!file) throw new Error('The PDF file is missing on this device.')
  const [from, to] = parseRange(range, reader.viewer.pageCount)
  if (!from) throw new Error('Type the pages like 1-20.')
  const bytes = new Uint8Array(await file.arrayBuffer())
  const res = await translatePdf(bytes, { target, from, to, signal, onStatus, onProgress })
  if (!res.translated) throw new Error('No English paragraphs were found on these pages (scanned pages need “Make searchable” first).')
  const suffix = SUFFIX[target] || target
  const title = `${book.title} (${suffix})`
  const name = (book.fileName || book.title).replace(/\.pdf$/i, '') + ` (${suffix}).pdf`
  const out = new File([res.bytes], name, { type: 'application/pdf' })
  const id = uid()
  const nb = {
    ...book, id, title, fileName: name, size: out.size, addedAt: Date.now(), lastOpenedAt: 0, progress: 0, location: null,
    status: undefined, stub: undefined, posLabel: undefined, posAt: undefined, translatedFrom: book.id, language: target,
    hiddenText: res.hidden, translatedPages: [from, to],
  }
  await db.putFile(id, out)
  await db.putBook(nb)
  // also offer the file itself
  setTimeout(() => toast(`${res.translated} paragraphs translated`, 9000, { label: 'Save PDF file', run: async () => {
    const { saveBinaryFile } = await import('../platform.js')
    const where = await saveBinaryFile(name, res.bytes)
    if (where && where !== 'saved' && where !== 'downloads') toast(`Saved to ${where}`)
  } }), 9500)
  return nb
}

/** E-books (EPUB, MOBI, DOCX, TXT, Markdown): every chapter → one translated HTML book with its pictures. */
async function translateFlowBook(reader, { target, signal, onStatus, onProgress }) {
  const { translateDOM, saveTranslatedHTML } = await import('../ai/doctr.js')
  const fb = reader.viewer.book
  const doc = document.implementation.createHTMLDocument(reader.book.title)
  const secs = fb.sections.map((s, i) => ({ s, i })).filter(x => x.s.createDocument && x.s.linear !== 'no')
  let k = 0
  for (const { s } of secs) {
    if (signal?.aborted) throw Object.assign(new Error('cancelled'), { name: 'AbortError' })
    onStatus?.(`Collecting chapters… ${++k}/${secs.length}`)
    const sd = await s.createDocument()
    const body = sd.body || sd.documentElement
    if (!body) continue
    // pictures travel inside the file (data: URLs) so the copy works on its own
    for (const img of body.querySelectorAll('img[src], image')) {
      const src = img.getAttribute('src') || img.getAttribute('href') || img.getAttribute('xlink:href')
      if (!src || src.startsWith('data:')) continue
      try {
        const href = s.resolveHref ? s.resolveHref(src) : src
        const blob = await fb.loadBlob?.(href)
        if (blob) {
          const url = await new Promise(r => { const fr = new FileReader(); fr.onload = () => r(fr.result); fr.readAsDataURL(blob) })
          if (img.tagName.toLowerCase() === 'image') { const n = doc.createElement('img'); n.src = url; img.closest('svg')?.replaceWith(n) || img.replaceWith(n) } else img.setAttribute('src', url)
        }
      } catch {}
    }
    const sec = doc.createElement('section')
    for (const n of [...body.childNodes]) sec.append(doc.importNode(n, true))
    doc.body.append(sec)
  }
  for (const el of doc.querySelectorAll('script, style, link')) el.remove()
  onStatus?.('Translating the text…')
  const n = await translateDOM(doc.body, { target, signal, onProgress: (d, t) => onProgress?.(d / t) })
  if (!n) throw new Error('No text to translate in this book.')
  const title = `${reader.book.title} (${SUFFIX[target] || target})`
  doc.documentElement.lang = ({ Turkish: 'tr', English: 'en', French: 'fr', Italian: 'it', Spanish: 'es' })[target] || ''
  doc.title = title
  return saveTranslatedHTML({ ...reader.book, cover: reader.book.cover }, doc, title, target, 'html')
}
