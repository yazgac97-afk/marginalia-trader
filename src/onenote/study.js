// Marginalia OneNote 8.9.2 — the book becomes a OneNote section with a page per chapter; everything you send lands on
// the chapter you are reading; a one-click study pack per chapter; revision to-dos that stay in step with Daily review;
// notes kept in step both ways; "Open in Marginalia" links back to the exact place in the book.
import { h, icon, toast, modal } from '../ui/dom.js'
import { settings } from '../settings.js'
import { db, uid } from '../db.js'
import * as G from './graph.js'
import { ensureLogin, mdToOneNote, openLink } from './send.js'
import { bookToc, chapterOf, chapterPath } from '../ui/chapters.js'

const esc = s => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
const reader = () => window.marginalia?.reader || null
const hashStr = s => { let x = 2166136261; for (const c of String(s)) { x ^= c.codePointAt(0); x = Math.imul(x, 16777619) } return (x >>> 0).toString(36) }

// ---------------------------------------------------------------- 5 · links back into the book
export const LINK_SCHEME = 'marginalia-onenote'
const b64u = s => btoa(unescape(encodeURIComponent(s))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
const unb64u = s => decodeURIComponent(escape(atob(s.replace(/-/g, '+').replace(/_/g, '/'))))
/** Keep only what is needed to come back to a place (anchors can carry big rectangles). */
const slimAnchor = a => { if (!a) return null; const o = {}; for (const k of ['page', 'cfi', 'href', 'fraction', 'index']) if (a[k] != null) o[k] = a[k]; if (o.page == null && a.rects?.[0]?.p != null) o.page = a.rects[0].p; return Object.keys(o).length ? o : null }
export function deepLink(bookId, anchor) {
  const a = slimAnchor(anchor)
  return `${LINK_SCHEME}://open?book=${encodeURIComponent(bookId)}${a ? '&at=' + b64u(JSON.stringify(a)) : ''}`
}
export function parseDeepLink(url) {
  try {
    const u = new URL(String(url).replace(/^[\w-]+:\/\//, 'https://x/'))
    const book = u.searchParams.get('book')
    if (!book) return null
    const at = u.searchParams.get('at')
    return { book, anchor: at ? JSON.parse(unb64u(at)) : null }
  } catch { return null }
}
/** Called when Windows / Android opens a marginalia-onenote:// link. */
export async function openDeepLink(shell, url) {
  const l = parseDeepLink(url)
  if (!l) return
  if (!(await db.book(l.book))) return toast('That book is not in Marginalia on this device')
  await shell.openBook(l.book, l.anchor || undefined)
}
const backLink = (bookId, anchor, label = 'Open in Marginalia') => bookId ? `<a href="${esc(deepLink(bookId, anchor))}">${esc(label)}</a>` : ''

// ---------------------------------------------------------------- 1 · the chapter notebook
export const mapped = book => !!book?.onenoteBook?.sectionId

/** Where the reader is: the chapter index in the book's contents (−1 when there are none). */
export async function currentChapter(r = reader()) {
  if (!r?.book) return { idx: -1, flat: [] }
  const flat = await bookToc(r.book)
  const idx = chapterOf({ anchor: r.viewer?.currentAnchor?.(), chapter: r.lastInfo?.section || '', label: r.locationLabel?.() || '' }, flat)
  return { idx, flat }
}

const chapterPageBody = (book, flat, idx) => {
  const path = idx >= 0 ? chapterPath(flat, idx) : []
  const anchor = idx >= 0 && flat[idx]?.p != null ? { page: flat[idx].p } : null
  return `<p style="color:#7a7a7a;font-size:9pt">${esc([book.title, ...path].join(' › '))} · ${backLink(book.id, anchor)}</p>`
}
const pageTitle = (flat, idx, book) => idx < 0 || !flat[idx] ? `${book.title} — notes` : (flat[idx].d > 0 ? '– '.repeat(Math.min(3, flat[idx].d)) : '') + flat[idx].l

/** Set the book up: pick a notebook, make the book's section, one page per chapter (and sub-chapter). */
export async function setupChapterNotebook(book) {
  if (!(await ensureLogin())) return null
  const flat = await bookToc(book)
  const nbSel = h('select', { class: 'input' }, h('option', {}, 'Loading notebooks…'))
  const depthSel = h('select', { class: 'input' },
    h('option', { value: '1', selected: true }, 'Chapters and sub-chapters'),
    h('option', { value: '0' }, 'Chapters only'),
    h('option', { value: '2' }, 'Three levels deep'),
    h('option', { value: '-1' }, 'Create each page when I first send something'))
  const nameIn = h('input', { class: 'input', value: G.sectionName(book.title) })
  const err = h('div', { class: 'err small' })
  const prog = h('div', { class: 'small muted' })
  const bar = h('div', { class: 'on-prog', hidden: true }, h('i'))
  let nbs = [], cancel = false, running = false
  const count = d => flat.filter(x => x.d <= d).length
  const info = h('div', { class: 'muted small' })
  const paintInfo = () => { const d = +depthSel.value; info.textContent = !flat.length ? 'This book has no contents list — one page for the whole book.' : d < 0 ? `${flat.length} chapters in the contents — pages are made as you go.` : `${count(d)} pages will be made now (sub-chapters below that level go to their chapter’s page).` }
  depthSel.onchange = paintInfo; paintInfo()
  return new Promise(resolve => {
    let done = false
    const m = modal({
      title: 'Chapter notebook in OneNote',
      body: h('div', { class: 'on-target' },
        h('p', {}, h('b', { class: 'no-i18n' }, book.title)),
        h('label', { class: 'field-label' }, 'Notebook'), nbSel,
        h('label', { class: 'field-label' }, 'Section name'), nameIn,
        h('label', { class: 'field-label' }, 'Pages'), depthSel, info,
        h('p', { class: 'muted small' }, 'From now on, answers, highlights, grabs and notes you send go to the page of the chapter you are reading.'),
        bar, prog, err),
      actions: [{ label: 'Cancel', onclick: () => { cancel = true } }, { label: 'Create', primary: true, onclick: async () => {
        if (running) return false
        const nb = nbs.find(n => n.id === nbSel.value)
        if (!nb) { err.textContent = 'Choose a notebook.'; return false }
        running = true; err.textContent = ''
        try {
          const name = G.sectionName(nameIn.value)
          const existing = (await G.sections(nb.id)).find(s => s.name.toLowerCase() === name.toLowerCase())
          const sec = existing || await G.createSection(nb.id, name)
          const depth = +depthSel.value
          const map = { notebookId: nb.id, notebookName: nb.name, sectionId: sec.id, sectionName: sec.name, depth: depth < 0 ? 9 : depth, pages: book.onenoteBook?.sectionId === sec.id ? (book.onenoteBook.pages || {}) : {}, at: Date.now() }
          book.onenoteBook = map
          await db.patchBook(book.id, { onenoteBook: map })
          const todo = !flat.length ? [-1] : depth < 0 ? [] : flat.map((x, i) => x.d <= depth ? i : null).filter(i => i != null)
          bar.hidden = false
          for (const [k, i] of todo.entries()) {
            if (cancel) break
            prog.textContent = `Making pages… ${k + 1} / ${todo.length}`
            bar.firstChild.style.width = `${Math.round(100 * (k + 1) / todo.length)}%`
            if (map.pages[i]) continue
            await chapterPage(book, i)
          }
          done = true; resolve(map)
          toast(`OneNote: ${sec.name} is ready — sends now go to the chapter you are reading`, 7000)
          return true
        } catch (e) { err.textContent = e.message; running = false; return false }
      } }],
      onClose: () => { cancel = true; if (!done) resolve(book.onenoteBook || null) },
    })
    ;(async () => {
      try {
        nbs = await G.notebooks()
        const want = book.onenoteBook?.notebookId || settings.onenoteTarget?.notebookId
        nbSel.replaceChildren(...nbs.map(n => h('option', { value: n.id, selected: n.id === want }, n.name)))
        if (!nbs.length) err.textContent = 'No notebooks found in this OneNote account — create one in OneNote first.'
      } catch (e) { err.textContent = e.message }
    })()
    void m
  })
}

/** The OneNote page of a chapter, made on first use. Deeper sub-chapters use their chapter's page. */
export async function chapterPage(book, idx, { create = true } = {}) {
  const map = book.onenoteBook
  if (!map) return null
  const flat = await bookToc(book)
  let i = idx
  // walk up to the level that has its own pages
  while (i >= 0 && flat[i] && flat[i].d > map.depth) { let k = i - 1; while (k >= 0 && flat[k].d >= flat[i].d) k--; i = k }
  if (!flat.length) i = -1
  const key = String(i)
  if (map.pages?.[key]) return { ...map.pages[key], idx: i }
  if (!create) return null
  const title = pageTitle(flat, i, book)
  const page = await G.createPage(map.sectionId, title, chapterPageBody(book, flat, i))
  map.pages = { ...(map.pages || {}), [key]: { id: page.id, webUrl: page.webUrl, clientUrl: page.clientUrl, title } }
  book.onenoteBook = map
  await db.patchBook(book.id, { onenoteBook: map })
  return { ...map.pages[key], idx: i }
}

/** Append a block to a chapter page — remakes the page if it was deleted in OneNote. */
async function appendToChapter(book, idx, html) {
  let p = await chapterPage(book, idx)
  try { await G.appendToPage(p.id, html) } catch (e) {
    if (e.status !== 404 && !/not found|20102/i.test(e.message)) throw e
    const map = book.onenoteBook; delete map.pages[String(p.idx)]
    await db.patchBook(book.id, { onenoteBook: map })
    p = await chapterPage(book, idx)
    await G.appendToPage(p.id, html)
  }
  return p
}

/** Send to the page of the chapter (the reader's current one unless chapterIdx / anchor say otherwise). */
export async function sendToChapter({ book, chapterIdx = null, anchor = null, title, md, html, image, source } = {}) {
  book ||= reader()?.book
  if (!book) throw new Error('Open a book first.')
  if (!mapped(book)) throw new Error('Set up the chapter notebook for this book first.')
  let idx = chapterIdx
  if (idx == null) {
    const flat = await bookToc(book)
    idx = anchor ? chapterOf({ anchor }, flat) : (await currentChapter()).idx
  }
  const at = anchor || reader()?.viewer?.currentAnchor?.() || null
  const meta = `<p style="color:#7a7a7a;font-size:9pt">${esc([new Date().toLocaleString(), source?.where].filter(Boolean).join(' · '))}${book.id ? ' · ' + backLink(book.id, at) : ''}</p>`
  const block = `<p>&nbsp;</p>${title ? `<h2>${esc(title)}</h2>` : ''}${meta}${image ? `<p><img src="${image}" alt="" /></p>` : ''}${html ?? await mdToOneNote(md || '')}`
  const p = await appendToChapter(book, idx, block)
  return p
}

/** The chapter page the reader is on, for the Insert dialog ("This chapter’s page — …"). */
export async function currentChapterTarget() {
  const r = reader()
  if (!r?.book || !mapped(r.book)) return null
  const { idx, flat } = await currentChapter(r)
  const label = idx >= 0 ? chapterPath(flat, idx).join(' › ') : r.book.title
  return { book: r.book, idx, label }
}

// ---------------------------------------------------------------- 2 · chapter study pack
const svgToPng = svg => new Promise(res => {
  try {
    const src = 'data:image/svg+xml;base64,' + btoa(unescape(encodeURIComponent(svg.includes('xmlns=') ? svg : svg.replace('<svg', '<svg xmlns="http://www.w3.org/2000/svg"'))))
    const img = new Image()
    img.onload = () => {
      const w = img.naturalWidth || 800, hh = img.naturalHeight || 500, k = 2
      const c = document.createElement('canvas'); c.width = w * k; c.height = hh * k
      const x = c.getContext('2d'); x.fillStyle = '#fff'; x.fillRect(0, 0, c.width, c.height); x.drawImage(img, 0, 0, c.width, c.height)
      res({ src: c.toDataURL('image/png'), w, h: hh })
    }
    img.onerror = () => res(null)
    img.src = src
  } catch { res(null) }
})
/** ```svg blocks (AI diagrams) → pictures OneNote can show. */
export async function svgBlocksToImages(md) {
  const blocks = [...String(md).matchAll(/```svg\s*\n([\s\S]*?)```/g)]
  let out = String(md)
  for (const b of blocks) {
    const im = await svgToPng(b[1].trim())
    out = out.replace(b[0], im ? `\n\n![diagram](${im.src})\n\n` : '')
  }
  return out
}

const PACK = [
  { key: 'teach', label: 'Teach me the whole thing', tokens: 12000 },
  { key: 'keyformulas', label: 'Key formulas', tokens: 9000 },
  { key: 'essence', label: 'All in one paragraph', tokens: 3000 },
  { key: 'cashflow', label: 'Cash-flow diagrams', tokens: 9000 },
]

/** Run the four study tools on the current chapter at the same time, then write one OneNote page. */
export async function studyPack(r = reader()) {
  if (!r?.book) return toast('Open a book first')
  if (!(await ensureLogin())) return
  const { actionPrompt, systemPrompt, diagramPrompt } = await import('../ai/prompts.js')
  const { chat } = await import('../ai/client.js')
  const book = r.book
  const { idx, flat } = await currentChapter(r)
  const where = [book.title, ...(idx >= 0 ? chapterPath(flat, idx) : [])].join(' › ')
  const sec = await r.viewer.getSectionInfo()
  const text = String(sec.text || '').slice(0, 150000)
  if (!text.trim()) return toast('No text found in this chapter')
  const image = await r.viewer.capturePage?.().catch?.(() => null)
  const rows = PACK.map(p => ({ ...p, md: '', state: 'waiting', el: h('div', { class: 'sp-row' }, h('span', { class: 'sp-dot' }), h('b', {}, p.label), h('span', { class: 'muted small sp-st' }, 'Waiting…')) }))
  const setRow = (row, state, note) => { row.state = state; row.el.className = 'sp-row sp-' + state; row.el.querySelector('.sp-st').textContent = note }
  const ctrl = new AbortController()
  const dest = mapped(book) ? `this chapter’s page in ${book.onenoteBook.sectionName}` : (settings.onenoteTarget ? `a new page in ${settings.onenoteTarget.sectionName}` : 'a new page (you choose where)')
  const status = h('div', { class: 'small muted' }, `Writes ${dest}.`)
  const m = modal({ title: `Study pack · ${idx >= 0 ? flat[idx].l : book.title}`, body: h('div', { class: 'sp-pack' }, h('p', { class: 'muted small no-i18n' }, where), ...rows.map(x => x.el), status), actions: [{ label: 'Close', onclick: () => ctrl.abort() }] })
  await Promise.all(rows.map(async row => {
    setRow(row, 'run', 'Writing…')
    try {
      const prompt = row.key === 'cashflow' ? `<text>\n${text}\n</text>\n\n${diagramPrompt('cashflow', 'this chapter')}\nIf the chapter has no cash flows at all, write one line saying so and draw nothing.` : actionPrompt(row.key, 'section', text, where)
      const content = [{ type: 'text', text: prompt }]
      if (image && row.key !== 'essence') content.unshift({ type: 'image', dataURL: image })
      row.md = await chat([{ role: 'user', content }], { system: systemPrompt(book), model: settings.model, maxTokens: row.tokens, signal: ctrl.signal, onDelta: t => setRow(row, 'run', `Writing… ${Math.round(t.length / 100) / 10}k characters`) })
      setRow(row, 'ok', 'Done')
    } catch (e) { setRow(row, 'bad', e.name === 'AbortError' ? 'Stopped' : e.message.slice(0, 120)) }
  }))
  const ok = rows.filter(x => x.state === 'ok' && x.md.trim())
  if (!ok.length) { status.textContent = 'Nothing was written.'; return }
  status.textContent = 'Writing the OneNote page…'
  try {
    let html = `<p style="color:#7a7a7a;font-size:9pt">${esc(where)} · ${esc(new Date().toLocaleString())} · ${backLink(book.id, r.viewer.currentAnchor?.())}</p>`
    for (const row of ok) {
      const md = (await svgBlocksToImages(row.md)).replace(/```drill[\s\S]*?(```|$)/g, '')
      html += `<h1>${esc(row.label)}</h1>` + await mdToOneNote(md) + '<p>&nbsp;</p>'
    }
    const title = `Study pack — ${idx >= 0 ? flat[idx].l : book.title}`
    let url
    if (mapped(book)) { const p = await appendToChapter(book, idx, `<p>&nbsp;</p><h1>${esc(title)}</h1>${html}`); url = p.webUrl }
    else {
      const { sendToOneNote } = await import('./send.js')
      const p = await sendToOneNote({ title, html }); url = p?.webUrl
    }
    db.cacheSet(`${book.id}:pack:${idx}`, { at: Date.now(), parts: ok.map(x => ({ key: x.key, md: x.md })) }).catch(() => {})
    status.replaceChildren(h('span', {}, 'Done — the study pack is in OneNote. '), url ? h('button', { class: 'btn small primary', onclick: () => openLink(url) }, icon('link', 14), ' Open in OneNote') : null)
    toast('Study pack sent to OneNote', 7000, url ? { label: 'Open', run: () => openLink(url) } : null)
  } catch (e) { status.textContent = 'OneNote: ' + e.message }
  void m
}

// ---------------------------------------------------------------- 3 · revision to-dos ⇄ Daily review
const stripMd = s => String(s || '').replace(/!\[[^\]]*\]\([^)]*\)/g, '').replace(/[#>*_`]/g, '').replace(/\s+/g, ' ').trim()

/** Put cards on their chapter page as OneNote to-do items (skips cards already there). */
export async function addRevision(cards, { quiet = false } = {}) {
  if (!G.signedIn()) return 0
  let n = 0
  for (const c of cards) {
    if (c.rev && !c.rev.done) continue
    const book = c.bookId ? await db.book(c.bookId) : reader()?.book
    if (!mapped(book)) continue
    const flat = await bookToc(book)
    const idx = chapterOf({ anchor: c.anchor, chapter: c.chapter || '', label: c.label || '' }, flat)
    const dataId = 'rev-' + (c.id || uid()).replace(/[^\w-]/g, '').slice(0, 32) + '-' + Date.now().toString(36)
    const front = stripMd(c.front).slice(0, 300)
    const block = `<p data-tag="to-do" data-id="${dataId}"><b>Revise:</b> ${esc(front)}</p><div data-id="${dataId}-a">${await mdToOneNote(c.back || '')}</div>`
    try {
      const p = await appendToChapter(book, idx, block)
      c.rev = { pageId: p.id, dataId, bookId: book.id, done: false, at: Date.now() }
      await db.putCard(c); n++
    } catch (e) { console.warn('revision', e); if (!quiet) toast('OneNote: ' + e.message) }
  }
  if (n && !quiet) toast(`${n} item${n === 1 ? '' : 's'} added to your OneNote revision list`)
  return n
}

/** Mark a revision item done in OneNote. */
async function tickInOneNote(c) {
  if (!c.rev?.pageId) return
  try {
    const front = stripMd(c.front).slice(0, 300)
    await G.patchPage(c.rev.pageId, [{ target: '#' + c.rev.dataId, action: 'replace', content: `<p data-tag="to-do:completed" data-id="${c.rev.dataId}"><b>Revise:</b> ${esc(front)}</p>` }])
  } catch (e) { console.warn('tick', e) }
}

/** Daily review → OneNote: "Again" adds the card to the revision list, a good answer ticks it off. */
export async function cardGraded(c, grade) {
  if (!G.signedIn()) return
  if (grade === 0 && !(c.rev && !c.rev.done)) addRevision([c], { quiet: true }).catch(() => {})
  else if (grade >= 2 && c.rev && !c.rev.done) { c.rev.done = true; await db.putCard(c); tickInOneNote(c) }
}

/** OneNote → Daily review: items ticked (or deleted) in OneNote count as revised. */
export async function syncRevision() {
  if (!G.signedIn()) return 0
  const open = (await db.cards()).filter(c => c.rev && !c.rev.done)
  const byPage = new Map()
  for (const c of open) (byPage.get(c.rev.pageId) || byPage.set(c.rev.pageId, []).get(c.rev.pageId)).push(c)
  const { schedule } = await import('../ui/cards.js')
  let n = 0
  for (const [pageId, cards] of byPage) {
    let doc
    try { doc = new DOMParser().parseFromString(await G.pageContent(pageId), 'text/html') } catch (e) { if (e.status === 404) doc = null; else continue }
    for (const c of cards) {
      const el = doc?.querySelector(`[data-id="${c.rev.dataId}"]`)
      const ticked = !doc || !el || /completed/.test(el.getAttribute('data-tag') || '')
      if (!ticked) continue
      c.rev.done = true; schedule(c, 2); await db.putCard(c); n++
    }
  }
  return n
}

// ---------------------------------------------------------------- 4 · notes kept in step both ways
/** OneNote page HTML → Markdown (headings, emphasis, lists, to-dos, tables, pictures; equation pictures back to LaTeX). */
export function htmlToMd(root) {
  const out = []
  const inline = n => {
    if (n.nodeType === 3) return n.nodeValue.replace(/\s+/g, ' ')
    if (n.nodeType !== 1) return ''
    const t = n.tagName.toLowerCase(), kids = () => [...n.childNodes].map(inline).join('')
    const st = n.getAttribute('style') || ''
    if (t === 'br') return '  \n'
    if (t === 'img') { const alt = n.getAttribute('alt') || ''; if (alt && /[\\^_{}=]/.test(alt) && !/^diagram$/i.test(alt)) return `$${alt}$`; const src = n.getAttribute('src') || ''; return src ? `![${alt}](${src})` : '' }
    if (t === 'a') return `[${kids()}](${n.getAttribute('href') || ''})`
    if (t === 'b' || t === 'strong' || /font-weight:\s*bold/.test(st)) { const k = kids().trim(); return k ? `**${k}**` : '' }
    if (t === 'i' || t === 'em' || /font-style:\s*italic/.test(st)) { const k = kids().trim(); return k ? `*${k}*` : '' }
    if (t === 'del' || t === 'strike' || /line-through/.test(st)) return `~~${kids()}~~`
    if (t === 'sup') return `^${kids()}`
    if (t === 'sub') return `_${kids()}`
    if (/font-family:\s*Consolas/i.test(st)) return '`' + kids() + '`'
    return kids()
  }
  const block = (n, depth = 0) => {
    if (n.nodeType === 3) { const s = n.nodeValue.trim(); if (s) out.push(s); return }
    if (n.nodeType !== 1) return
    const t = n.tagName.toLowerCase()
    if (/^h[1-6]$/.test(t)) return out.push('#'.repeat(+t[1]) + ' ' + inline(n).trim())
    if (t === 'p') {
      const tag = n.getAttribute('data-tag') || ''
      const line = inline(n).trim()
      if (!line) return
      const img = n.querySelector('img'), onlyImg = img && n.textContent.trim() === '' && n.children.length === 1
      if (onlyImg && img.getAttribute('alt') && /[\\^_{}=]/.test(img.getAttribute('alt'))) return out.push(`$$${img.getAttribute('alt')}$$`)
      return out.push(/to-do/.test(tag) ? `- [${/completed/.test(tag) ? 'x' : ' '}] ${line}` : line)
    }
    if (t === 'ul' || t === 'ol') {
      let k = 0
      for (const li of n.children) {
        if (li.tagName.toLowerCase() !== 'li') continue
        const nested = [...li.children].filter(x => /^(ul|ol)$/i.test(x.tagName))
        nested.forEach(x => x.remove())
        const tag = li.getAttribute('data-tag') || ''
        const pre = '  '.repeat(depth) + (/to-do/.test(tag) ? `- [${/completed/.test(tag) ? 'x' : ' '}] ` : t === 'ol' ? `${++k}. ` : '- ')
        out.push(pre + inline(li).trim())
        nested.forEach(x => block(x, depth + 1))
      }
      return
    }
    if (t === 'table') {
      const rows = [...n.querySelectorAll('tr')].map(tr => [...tr.children].map(td => inline(td).trim().replace(/\|/g, '\\|') || ' '))
      if (!rows.length) return
      const w = Math.max(...rows.map(r => r.length))
      const fix = r => [...r, ...Array(w - r.length).fill(' ')]
      out.push(['| ' + fix(rows[0]).join(' | ') + ' |', '|' + ' --- |'.repeat(w), ...rows.slice(1).map(r => '| ' + fix(r).join(' | ') + ' |')].join('\n'))
      return
    }
    if (t === 'img') return out.push(inline(n))
    if (t === 'pre') return out.push('```\n' + n.textContent + '\n```')
    for (const c of n.childNodes) block(c, depth)
  }
  for (const c of root.childNodes) block(c)
  return out.join('\n\n').replace(/\n{3,}/g, '\n\n').trim()
}

const noteHTML = async n => `<div data-id="mg-note">${await mdToOneNote(n.body || '')}</div>`
const noteMeta = (n, book) => `<p style="color:#7a7a7a;font-size:9pt">Marginalia note${book ? ' · ' + esc(book.title) : ''}${n.label ? ' · ' + esc(n.label) : ''}${n.bookId ? ' · ' + backLink(n.bookId, n.anchor) : ''}</p>`

/** Keep a note in OneNote: its own page (in the book's section, or your chosen section). */
export async function linkNote(n) {
  if (!(await ensureLogin())) return null
  const { noteTitle } = await import('../ui/noterender.js')
  const book = n.bookId ? await db.book(n.bookId) : null
  let sectionId = book?.onenoteBook?.sectionId || settings.onenoteTarget?.sectionId
  if (!sectionId) { const { pickTarget } = await import('./send.js'); sectionId = (await pickTarget())?.sectionId }
  if (!sectionId) return null
  const page = await G.createPage(sectionId, noteTitle(n) || 'Note', noteMeta(n, book) + await noteHTML(n))
  const meta = await G.pageMeta(page.id).catch(() => null)
  n.onenote = { pageId: page.id, webUrl: page.webUrl, modified: meta?.modified || '', hash: hashStr(n.body || '') }
  await db.putNote(n)
  toast('Note is now kept in step with OneNote', 6000, page.webUrl ? { label: 'Open', run: () => openLink(page.webUrl) } : null)
  return n
}

/** Both directions: an edit on either side reaches the other; an edit on both sides keeps both versions. */
export async function syncNotes({ onStatus } = {}) {
  if (!G.signedIn()) return { pushed: 0, pulled: 0, both: 0 }
  let notes = await db.allNotes()
  if (settings.onenoteNotesSync === 'all') {
    for (const n of notes.filter(n => !n.onenote && !n.deleted && (n.body || '').trim())) {
      const book = n.bookId ? await db.book(n.bookId) : null
      if (mapped(book)) await linkNote(n).catch(() => {})
    }
    notes = await db.allNotes()
  }
  const res = { pushed: 0, pulled: 0, both: 0 }
  for (const n of notes.filter(x => x.onenote?.pageId && !x.deleted)) {
    onStatus?.(`Notes… ${res.pushed + res.pulled + res.both}`)
    let meta
    try { meta = await G.pageMeta(n.onenote.pageId) } catch (e) { if (e.status === 404) { delete n.onenote; await db.putNote(n) } continue }
    const oneChanged = meta.modified && meta.modified !== n.onenote.modified
    const mgChanged = hashStr(n.body || '') !== n.onenote.hash
    if (!oneChanged && !mgChanged) continue
    const pull = async () => {
      const pg = await G.pageHTML(n.onenote.pageId)
      const div = pg.doc.querySelector('[data-id="mg-note"]') || pg.doc.body
      return htmlToMd(div)
    }
    try {
      if (oneChanged && !mgChanged) {
        n.body = await pull(); n.updatedAt = Date.now(); res.pulled++
      } else if (mgChanged && !oneChanged) {
        await G.patchPage(n.onenote.pageId, [{ target: '#mg-note', action: 'replace', content: await noteHTML(n) }]); res.pushed++
      } else {
        // edited in both places: keep Marginalia's version as the note, save OneNote's as a second note next to it
        const theirs = await pull()
        await db.putNote({ ...n, id: uid(), onenote: undefined, title: (n.title || 'Note') + ' (OneNote version)', body: theirs, createdAt: Date.now(), updatedAt: Date.now() })
        await G.patchPage(n.onenote.pageId, [{ target: '#mg-note', action: 'replace', content: await noteHTML(n) }]); res.both++
      }
      const after = await G.pageMeta(n.onenote.pageId).catch(() => meta)
      n.onenote = { ...n.onenote, modified: after.modified || meta.modified, hash: hashStr(n.body || '') }
      await db.putNote(n)
    } catch (e) { console.warn('note sync', e) }
  }
  return res
}

/** Everything that goes both ways, in one go (startup, every 10 minutes, the Sync button). */
let syncing = null
export function syncAll({ quiet = true, onStatus } = {}) {
  if (syncing) return syncing
  syncing = (async () => {
    try {
      if (!G.signedIn()) return null
      const rev = await syncRevision().catch(e => { console.warn(e); return 0 })
      const notes = await syncNotes({ onStatus }).catch(e => { console.warn(e); return { pushed: 0, pulled: 0, both: 0 } })
      const msg = [rev ? `${rev} revision item${rev === 1 ? '' : 's'} ticked in OneNote` : '', notes.pulled ? `${notes.pulled} note${notes.pulled === 1 ? '' : 's'} updated from OneNote` : '', notes.pushed ? `${notes.pushed} sent to OneNote` : '', notes.both ? `${notes.both} edited on both sides — both versions kept` : ''].filter(Boolean).join(' · ')
      if (msg || !quiet) toast(msg || 'OneNote and Marginalia are in step', 6000)
      return { rev, notes }
    } finally { syncing = null }
  })()
  return syncing
}

// ---------------------------------------------------------------- 7 · a grab straight to the chapter page
/** Called by the Topic panel when an "Image → Text → OneNote" answer is finished. */
export async function grabToOneNote({ md, image, anchor, title } = {}) {
  const r = reader()
  try {
    const clean = String(md || '').replace(/```drill[\s\S]*?(```|$)/g, '')
    if (r?.book && mapped(r.book)) {
      const p = await sendToChapter({ book: r.book, anchor, title: title || 'Grab', md: clean })
      toast(`Added to OneNote · ${p.title}`, 6000, p.webUrl ? { label: 'Open', run: () => openLink(p.webUrl) } : null)
    } else {
      const { sendToOneNote } = await import('./send.js')
      await sendToOneNote({ title: title || 'Grab', md: clean, source: { book: r?.book?.title, where: r?.locationLabel?.() } })
    }
  } catch (e) { toast('OneNote: ' + e.message, 6000) }
  void image
}
