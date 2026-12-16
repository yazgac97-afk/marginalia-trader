// Marginalia OneNote — the OneNote screen: your notebooks, sections and pages; open a page with all Marginalia AI tools;
// “Ask my notes” answers from your OneNote pages + Marginalia notes and highlights, with sources.
import { h, icon, toast, renderMarkdown, modal } from '../ui/dom.js'
import { settings } from '../settings.js'
import { db, uid } from '../db.js'
import * as G from './graph.js'
import { loginDialog, pickTarget, openLink, sendAllHighlights } from './send.js'

const fmtDate = d => { try { return new Date(d).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' }) } catch { return '' } }

export class OneNoteScreen {
  constructor(shell) {
    this.shell = shell
    this.el = h('div', { class: 'onenote-screen' })
    this.nbs = null; this.sel = { nb: null, sec: null, page: null }
    this.onAuth = () => this.render()
    window.addEventListener('onenote:auth', this.onAuth)
  }
  destroy() { window.removeEventListener('onenote:auth', this.onAuth) }

  async render() {
    if (!G.signedIn()) return this.#connectView()
    const acc = G.account()
    const t = settings.onenoteTarget
    this.treeEl = h('div', { class: 'on-tree' }, h('div', { class: 'muted small pad' }, 'Loading notebooks…'))
    this.pagesEl = h('div', { class: 'on-pages' })
    this.pageEl = h('div', { class: 'on-page' }, h('div', { class: 'empty' }, h('p', { class: 'muted' }, 'Pick a page — it opens here; “Open in Marginalia” gives it every AI tool.')))
    this.askEl = this.#askBox()
    this.el.replaceChildren(
      h('header', { class: 'topbar on-top' },
        h('div', { class: 'on-title' }, h('span', { class: 'on-logo' }, icon('note', 18)), h('b', {}, 'OneNote')),
        h('div', { class: 'spacer' }),
        h('span', { class: 'muted small hide-xs' }, acc?.email || acc?.name || ''),
        h('button', { class: 'btn small', title: 'Check that sign-in, your account and your notebooks all answer', onclick: () => testDialog() }, icon('check', 14), ' Test connection'),
        h('button', { class: 'btn small', title: 'Bring OneNote and Marginalia in step now: revision ticks and notes edited on either side', onclick: async e => { const b = e.currentTarget; b.disabled = true; try { const S = await import('./study.js'); await S.syncAll({ quiet: false }) } finally { b.disabled = false } } }, icon('refresh', 14), ' Sync now'),
        h('button', { class: 'btn small', title: 'Sign out of OneNote on this device', onclick: () => { G.signOut(); toast('Signed out of OneNote') } }, 'Sign out')),
      h('div', { class: 'on-bar' },
        h('span', { class: 'small' }, h('span', {}, 'Pages go to:'), ' ', t ? h('b', { class: 'no-i18n' }, `${t.notebookName} › ${t.sectionName}`) : h('b', {}, 'not chosen yet')),
        h('button', { class: 'link small', onclick: async () => { await pickTarget({ title: 'Where should Marginalia send pages?' }); this.render() } }, t ? 'Change' : 'Choose'),
        h('label', { class: 'check small', title: 'Every new highlight is added to that book’s page in OneNote (one page per book)' },
          h('input', { type: 'checkbox', checked: !!settings.onenoteAuto, onchange: async e => {
            settings.onenoteAuto = e.target.checked
            if (e.target.checked && !settings.onenoteTarget) { if (!(await pickTarget())) { settings.onenoteAuto = false; e.target.checked = false } }
            this.render()
          } }), h('span', {}, 'Highlights go to OneNote automatically'))),
      this.askEl,
      this.#booksBox(),
      h('div', { class: 'on-body' + (this.sel.page ? ' show-page' : this.sel.sec ? ' show-pages' : '') }, this.treeEl, this.pagesEl, this.pageEl))
    try {
      this.nbs ||= await G.notebooks()
      this.#renderTree()
      if (this.sel.sec) this.#openSection(this.sel.sec, true)
    } catch (e) { this.treeEl.replaceChildren(h('div', { class: 'err pad small' }, e.message), h('button', { class: 'btn small', onclick: () => { this.nbs = null; this.render() } }, 'Try again')) }
  }

  #connectView() {
    this.el.replaceChildren(h('div', { class: 'on-connect' },
      h('div', { class: 'on-logo big' }, icon('note', 30)),
      h('h2', {}, 'Connect your OneNote'),
      h('p', { class: 'muted' }, 'Send highlights, notes and AI answers to OneNote with one tap, read your OneNote pages here with every Marginalia AI tool, and ask questions across all your notes.'),
      h('button', { class: 'btn primary big', onclick: () => loginDialog() }, icon('key', 16), ' Sign in with Microsoft'),
      h('p', { class: 'muted small' }, 'Uses your own app registration (client ID) — set up once.')))
  }

  #renderTree() {
    const body = this.el.querySelector('.on-body')
    this.treeEl.replaceChildren(
      h('div', { class: 'on-col-head' }, h('b', {}, 'Notebooks'), h('div', { class: 'spacer' }), h('button', { class: 'icon-btn', title: 'Reload', onclick: () => { this.nbs = null; this.render() } }, icon('refresh', 15))),
      ...this.nbs.map(nb => h('div', { class: 'on-nb' + (this.sel.nb === nb.id ? ' open' : '') },
        h('button', { class: 'on-nb-name no-i18n', onclick: e => { this.sel.nb = this.sel.nb === nb.id ? null : nb.id; this.#renderTree() } }, icon('book', 15), h('span', {}, nb.name)),
        this.sel.nb === nb.id ? h('div', { class: 'on-secs' }, nb.sections.length ? nb.sections.map(s => h('button', { class: 'on-sec no-i18n' + (this.sel.sec === s.id ? ' on' : ''), onclick: () => { this.sel.page = null; this.#openSection(s.id) } }, s.name)) : h('div', { class: 'muted small pad' }, 'No sections')) : null)))
    if (!this.sel.nb && this.nbs[0]) { this.sel.nb = this.nbs[0].id; this.#renderTree() }
    body?.classList.toggle('show-pages', !!this.sel.sec && !this.sel.page)
  }

  async #openSection(id, keepPage) {
    this.sel.sec = id
    this.el.querySelector('.on-body')?.classList.add('show-pages')
    this.el.querySelectorAll('.on-sec').forEach(b => b.classList.toggle('on', b.textContent === this.#secName(id)))
    this.pagesEl.replaceChildren(h('div', { class: 'muted small pad' }, 'Loading pages…'))
    try {
      const list = await G.pages(id)
      this.pagesEl.replaceChildren(
        h('div', { class: 'on-col-head' }, h('button', { class: 'icon-btn on-back', title: 'Back', onclick: () => { this.sel.sec = null; this.el.querySelector('.on-body').classList.remove('show-pages') } }, icon('chevL', 16)), h('b', { class: 'no-i18n' }, this.#secName(id)), h('span', { class: 'muted small' }, ` · ${list.length}`)),
        ...(list.length ? list.map(p => h('button', { class: 'on-pg' + (this.sel.page === p.id ? ' on' : ''), onclick: e => { this.pagesEl.querySelectorAll('.on-pg').forEach(b => b.classList.toggle('on', b === e.currentTarget)); this.#openPage(p) } },
          h('span', { class: 'on-pg-t no-i18n' }, p.title), h('span', { class: 'muted small' }, fmtDate(p.modified)))) : [h('div', { class: 'muted small pad' }, 'No pages in this section.')]))
      if (!keepPage) this.sel.page = null
    } catch (e) { this.pagesEl.replaceChildren(h('div', { class: 'err small pad' }, e.message)) }
  }
  #secName(id) { for (const nb of this.nbs || []) for (const s of nb.sections) if (s.id === id) return s.name; return '' }

  async #openPage(p) {
    this.sel.page = p.id
    this.el.querySelector('.on-body')?.classList.add('show-page')
    this.pageEl.replaceChildren(h('div', { class: 'muted small pad' }, 'Opening the page…'))
    try {
      const pg = await G.pageHTML(p.id)
      const content = h('div', { class: 'md on-page-body no-i18n' })
      content.innerHTML = (await import('dompurify')).default.sanitize(pg.html)
      const act = (ic, label, fn, primary) => h('button', { class: 'btn small' + (primary ? ' primary' : ''), onclick: fn }, icon(ic, 14), ' ' + label)
      this.pageEl.replaceChildren(
        h('div', { class: 'on-col-head' }, h('button', { class: 'icon-btn on-back', title: 'Back', onclick: () => { this.sel.page = null; this.el.querySelector('.on-body').classList.remove('show-page') } }, icon('chevL', 16)), h('b', { class: 'on-page-title no-i18n' }, p.title)),
        h('div', { class: 'on-acts' },
          act('sparkles', 'Open in Marginalia (AI tools)', () => openPageInMarginalia(this.shell, p, pg), true),
          act('translate', 'Translate → TR', () => openPageInMarginalia(this.shell, p, pg, r => r.translatePage())),
          act('book', 'Summarize', () => openPageInMarginalia(this.shell, p, pg, r => r.ai.run('summarize', { scope: 'document' }))),
          act('help', 'Quiz me', () => openPageInMarginalia(this.shell, p, pg, r => r.ai.run('quiz', { scope: 'document' }))),
          p.webUrl ? act('link', 'Open in OneNote', () => openLink(p.webUrl)) : null),
        content)
    } catch (e) { this.pageEl.replaceChildren(h('div', { class: 'err small pad' }, e.message)) }
  }

  // ---------------------------------------------------------------- 8.9.2 chapter notebooks
  #booksBox() {
    const list = h('div', { class: 'on-books-list' }, h('div', { class: 'muted small' }, 'Loading your books…'))
    const box = h('details', { class: 'on-books', open: localStorage.getItem('marginalia.onBooksOpen') !== '0', ontoggle: e => localStorage.setItem('marginalia.onBooksOpen', e.target.open ? '1' : '0') },
      h('summary', {}, h('b', {}, 'Chapter notebooks'), h('span', { class: 'muted small' }, ' — a OneNote section per book, a page per chapter')), list)
    ;(async () => {
      const S = await import('./study.js')
      const books = (await db.books()).filter(b => !b.onenote).sort((a, b) => (b.lastOpenedAt || 0) - (a.lastOpenedAt || 0)).slice(0, 12)
      if (!books.length) return list.replaceChildren(h('div', { class: 'muted small' }, 'Add a book to the library first.'))
      list.replaceChildren(...books.map(b => {
        const m = b.onenoteBook
        const first = m && Object.values(m.pages || {})[0]
        return h('div', { class: 'on-book-row' },
          h('span', { class: 'on-book-t no-i18n' }, b.title),
          m ? h('span', { class: 'muted small no-i18n' }, `${m.notebookName} › ${m.sectionName} · ${Object.keys(m.pages || {}).length} pages`) : h('span', { class: 'muted small' }, 'not set up'),
          h('div', { class: 'spacer' }),
          m && first?.webUrl ? h('button', { class: 'btn small', onclick: () => openLink(first.webUrl) }, icon('link', 14), ' Open') : null,
          m ? h('button', { class: 'btn small', title: 'Open the book and make a study pack for the chapter you are on', onclick: async () => { await this.shell.openBook(b.id); setTimeout(() => S.studyPack(this.shell.reader), 900) } }, icon('layers', 14), ' Study pack') : null,
          h('button', { class: 'btn small' + (m ? '' : ' primary'), onclick: async () => { await S.setupChapterNotebook(b); this.render() } }, m ? 'Change / add pages' : 'Set up'))
      }))
    })().catch(e => list.replaceChildren(h('div', { class: 'err small' }, e.message)))
    return box
  }

  // ---------------------------------------------------------------- Ask my notes
  #askBox() {
    const input = h('input', { class: 'input', placeholder: 'Ask my notes — e.g. “What did I write about carry trades?”', onkeydown: e => { if (e.key === 'Enter') run() } })
    const bookSel = h('select', { class: 'input on-ask-book', title: 'Also answer from a book (its best passages, with page numbers)' }, h('option', { value: '' }, 'Notes only'))
    db.books().then(bs => bs.filter(b => !b.onenote).sort((a, b) => (b.lastOpenedAt || 0) - (a.lastOpenedAt || 0)).slice(0, 20).forEach(b => bookSel.append(h('option', { value: b.id }, '+ ' + b.title)))).catch(() => {})
    const out = h('div', { class: 'on-answer', hidden: true })
    const idxInfo = h('span', { class: 'muted small' })
    const paintIdx = async () => { const ix = await db.cacheGet('on:idx').catch(() => null); idxInfo.textContent = ix?.ids?.length ? `${ix.ids.length} OneNote pages indexed · ${fmtDate(ix.at)}` : 'OneNote pages not indexed yet' }
    paintIdx()
    const run = async () => {
      const q = input.value.trim()
      if (!q) return
      out.hidden = false
      out.replaceChildren(h('div', { class: 'muted small' }, 'Searching your notes…'))
      try { await askMyNotes(this.shell, q, out, { openPage: p => this.#openPage(p), bookId: bookSel.value || null }) } catch (e) { out.replaceChildren(h('div', { class: 'err small' }, e.message)) }
    }
    return h('div', { class: 'on-ask' },
      h('div', { class: 'row' }, icon('sparkles', 16), input, bookSel, h('button', { class: 'btn primary', onclick: run }, 'Ask')),
      h('div', { class: 'row small' }, idxInfo, h('button', { class: 'link small', title: 'Read your OneNote pages so questions can use them (only changed pages are read again)', onclick: async e => {
        const b = e.currentTarget; b.disabled = true
        try { await updateIndex(s => { idxInfo.textContent = s }); await paintIdx() } catch (err) { idxInfo.textContent = err.message } finally { b.disabled = false }
      } }, 'Update index')),
      out)
  }
}

/** Open a OneNote page as a Marginalia item (kept in the library, refreshed when the page changed). then(reader) runs after it opened. */
export async function openPageInMarginalia(shell, p, pg, then) {
  try {
    pg ||= await G.pageHTML(p.id)
    const all = await db.books()
    let book = all.find(b => b.onenote?.pageId === p.id)
    const html = `<!DOCTYPE html><html><head><meta charset="utf-8"><title>${p.title.replace(/</g, '&lt;')}</title></head><body><h1>${p.title.replace(/</g, '&lt;')}</h1>${pg.html}</body></html>`
    const file = new File([html], (p.title || 'OneNote page').replace(/[\\/:*?"<>|]+/g, '_').slice(0, 80) + '.html', { type: 'text/html' })
    if (!book) {
      book = { id: uid(), format: 'html', fileName: file.name, size: file.size, title: p.title, author: 'OneNote', addedAt: Date.now(), lastOpenedAt: 0, progress: 0, location: null, cover: null, onenote: { pageId: p.id, modified: p.modified, webUrl: p.webUrl } }
      await db.putFile(book.id, file); await db.putBook(book)
    } else if (book.onenote.modified !== p.modified) {
      await db.putFile(book.id, file); await db.patchBook(book.id, { title: p.title, size: file.size, onenote: { ...book.onenote, modified: p.modified } })
    }
    await shell.openBook(book.id)
    if (then && shell.reader) setTimeout(() => then(shell.reader), 600)
  } catch (e) { toast('OneNote: ' + e.message, 6000) }
}

// ---------------------------------------------------------------- index + ask
const norm = s => String(s).toLocaleLowerCase('tr').replace(/ı/g, 'i').normalize('NFD').replace(/[̀-ͯ]/g, '')
const terms = s => norm(s).match(/[\p{L}\p{N}]{3,}/gu) || []
const STOP = new Set('the and for with that this what from have has was were are you your about ile icin bir bu ne ve da de mi mu nasil neden hakkinda yazdim yazmistim ben benim'.split(' '))

export async function updateIndex(onStatus) {
  const nbs = await G.notebooks()
  const ix = (await db.cacheGet('on:idx').catch(() => null)) || { ids: [] }
  const seen = []
  let read = 0, total = 0
  const { pool } = await import('../ai/client.js')
  for (const nb of nbs) for (const s of nb.sections) {
    onStatus?.(`Listing ${nb.name} › ${s.name}…`)
    const list = await G.pages(s.id)
    total += list.length
    await pool(list, 3, async p => {
      seen.push(p.id)
      const old = await db.cacheGet('on:pg:' + p.id).catch(() => null)
      if (old?.modified === p.modified) return
      const html = await G.graph(`/me/onenote/pages/${p.id}/content`, { text: true })
      const text = (new DOMParser().parseFromString(html, 'text/html').body?.textContent || '').replace(/\s+/g, ' ').trim()
      await db.cacheSet('on:pg:' + p.id, { id: p.id, title: p.title, notebook: nb.name, section: s.name, modified: p.modified, webUrl: p.webUrl, text: text.slice(0, 60000) })
      onStatus?.(`Reading pages… ${++read} new or changed`)
    })
    if (seen.length > 1500) break
  }
  for (const id of ix.ids) if (!seen.includes(id)) db.cacheDelete('on:pg:' + id).catch(() => {})
  await db.cacheSet('on:idx', { ids: seen, at: Date.now() })
  onStatus?.(`${seen.length} pages indexed (${read} read now)`)
  return { total: seen.length, read }
}

/** The best passage of a document for the question. */
function snippet(text, qt, size = 1400) {
  const n = norm(text)
  let best = 0, bestScore = -1
  for (let i = 0; i < n.length; i += 300) {
    const w = n.slice(i, i + size)
    const sc = qt.reduce((a, t) => a + (w.includes(t) ? 1 : 0), 0)
    if (sc > bestScore) { bestScore = sc; best = i }
  }
  return text.slice(best, best + size)
}

export async function askMyNotes(shell, question, out, { openPage, bookId = null, viewer = null } = {}) {
  const { noteToMarkdown } = await import('../ui/noterender.js')
  const qt = [...new Set(terms(question).filter(t => !STOP.has(t)))]
  const docs = []
  const ix = await db.cacheGet('on:idx').catch(() => null)
  for (const id of ix?.ids || []) { const d = await db.cacheGet('on:pg:' + id).catch(() => null); if (d) docs.push({ kind: 'onenote', title: d.title, where: `${d.notebook} › ${d.section}`, text: d.text, ref: d }) }
  for (const n of await db.allNotes()) docs.push({ kind: 'note', title: n.title || (n.excerpt || '').slice(0, 60) || 'Note', where: n.label || 'Marginalia note', text: [n.title, n.excerpt, noteToMarkdown(n)].filter(Boolean).join('\n'), ref: n })
  for (const q of await db.raw('quotes')) docs.push({ kind: 'quote', title: q.bookTitle || 'Highlight', where: q.label || '', text: [q.text, q.note].filter(Boolean).join('\n'), ref: q })
  // 8.9.2: the book too — its best passages compete with your notes, and the answer cites book pages
  const bookDocs = []
  if (bookId) {
    const { getChunks, retrieve } = await import('../ai/docindex.js')
    const book = await db.book(bookId)
    let chunks = null
    try { chunks = viewer ? (await getChunks(bookId, viewer)).chunks : (await db.cacheGet(`${bookId}:chunks2`).catch(() => null))?.chunks } catch {}
    if (chunks?.length) for (const c of retrieve(chunks, question, 4)) bookDocs.push({ kind: 'book', title: book?.title || 'Book', where: c.label.replace(/ …$/, ''), text: c.text, ref: { bookId, label: c.label } })
    else if (book) var bookNote = `“${book.title}” has not been read yet — open it once, then ask again to include it.`
  }
  if (!docs.length && !bookDocs.length) throw new Error('No notes yet — press “Update index” to read your OneNote pages.')
  // tf-idf-ish ranking (titles count three times)
  const N = docs.length, df = new Map()
  const toks = docs.map(d => { const tt = terms(d.title), bt = terms(d.text); const set = new Set([...tt, ...bt]); for (const t of qt) if (set.has(t)) df.set(t, (df.get(t) || 0) + 1); return { tt, bt } })
  const scored = docs.map((d, i) => {
    let s = 0
    for (const t of qt) {
      const idf = Math.log(1 + N / (1 + (df.get(t) || 0)))
      const tf = toks[i].bt.filter(x => x === t || (t.length > 4 && x.startsWith(t.slice(0, -1)))).length
      const ti = toks[i].tt.filter(x => x === t).length
      s += idf * (Math.log(1 + tf) + 3 * ti)
    }
    return { d, s }
  }).filter(x => x.s > 0).sort((a, b) => b.s - a.s).slice(0, bookDocs.length ? 6 : 8)
  scored.push(...bookDocs.map(d => ({ d, s: 0 })))
  if (!scored.length) { out.replaceChildren(h('p', { class: 'muted' }, 'Nothing in your notes matches that. Try other words — or press “Update index” if you added OneNote pages recently.')); return }
  const ctx = scored.map((x, i) => `[${i + 1}] ${x.d.kind === 'onenote' ? 'OneNote page' : x.d.kind === 'note' ? 'Marginalia note' : x.d.kind === 'book' ? 'The book' : 'Highlight'} — ${x.d.title}${x.d.where ? ' (' + x.d.where + ')' : ''}\n${snippet(x.d.text, qt)}`).join('\n\n')
  const lang = settings.answerLanguage && settings.answerLanguage !== 'Auto' ? settings.answerLanguage : (/[ğüşıöçĞÜŞİÖÇ]/.test(question) || document.documentElement.lang === 'tr' ? 'Turkish' : 'the language of the question')
  const ans = h('div', { class: 'md' })
  const srcs = h('div', { class: 'on-srcs' })
  out.replaceChildren(ans, srcs)
  if (typeof bookNote === 'string') out.append(h('div', { class: 'muted small' }, bookNote))
  const { chat } = await import('../ai/client.js')
  await chat([{ role: 'user', content: `Answer the question using ONLY my notes (and book passages, if any) below. Cite sources inline as [1], [2]… (the numbers of the notes). If the notes don't contain the answer, say so plainly and say what they do contain. Write formulas in LaTeX. Answer in ${lang}.\n\nQuestion: ${question}\n\nMy notes:\n\n${ctx}` }],
    { model: settings.model, maxTokens: 2500, system: 'You answer from the user\'s own notes, faithfully, with citations.', onDelta: t => { ans.innerHTML = renderMarkdown(t) } })
  srcs.replaceChildren(h('div', { class: 'muted small' }, 'Sources'), ...scored.map((x, i) => h('button', { class: 'on-src', onclick: () => {
    if (x.d.kind === 'onenote') openPage?.({ id: x.d.ref.id, title: x.d.ref.title, modified: x.d.ref.modified, webUrl: x.d.ref.webUrl })
    else if (x.d.kind === 'note') shell.showNotebook(x.d.ref.id)
    else if (x.d.kind === 'book') { const pg = +(/p\. ?(\d+)/.exec(x.d.ref.label)?.[1] || 0); if (shell.reader?.book?.id === x.d.ref.bookId && pg) shell.reader.viewer.goToPage?.(pg); else shell.openBook(x.d.ref.bookId, pg ? { page: pg - 1 } : undefined) }
    else shell.openBook(x.d.ref.bookId, x.d.ref.anchor)
  } }, h('b', {}, `[${i + 1}]`), ' ', h('span', { class: 'on-src-kind ' + x.d.kind }, { onenote: 'OneNote', note: 'Note', quote: 'Highlight', book: 'Book' }[x.d.kind] || ''), ' ', h('span', { class: 'no-i18n' }, x.d.title), h('span', { class: 'muted small no-i18n' }, x.d.where ? ' · ' + x.d.where : ''))))
}

export { sendAllHighlights }


/** 8.9.2: "Test connection" — each step with a tick or the reason it failed. */
export async function testDialog() {
  const body = h('div', { class: 'on-test' }, h('div', { class: 'muted small' }, 'Checking…'))
  modal({ title: 'OneNote connection', body, actions: [{ label: 'Close', primary: true }] })
  try {
    const steps = await G.testConnection()
    body.replaceChildren(...steps.map(([name, ok, note]) => h('div', { class: 'on-test-row ' + (ok ? 'ok' : 'bad') }, icon(ok ? 'check' : 'x', 15), h('b', {}, name), h('span', { class: 'small no-i18n' }, note))),
      steps.every(s => s[1]) ? h('p', { class: 'small' }, 'Everything answers — Marginalia can read and write your OneNote.') : h('p', { class: 'small muted' }, 'Fix the first red line, then press Test connection again.'))
  } catch (e) { body.replaceChildren(h('div', { class: 'err small' }, e.message)) }
}
