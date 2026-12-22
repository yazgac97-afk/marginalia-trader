// Notes: in-reader panel + full Notebook workspace (all books, search, tags, pinned).
import { h, icon, iconBtn, toast, debounce, placePopover } from './dom.js'
import { db, uid } from '../db.js'
import { NoteEditor } from './noteeditor.js'
import { renderNote, noteTitle, noteTags, plainPreview, noteToMarkdown } from './noterender.js'
import { saveTextFile } from '../platform.js'
import { bookToc, chapterOf, chapterPath, chapterRange } from './chapters.js'
import { t } from '../i18n.js'
export { latexComposer, attachSlashLatex } from './latex.js'

const fmtDate = t => { const d = new Date(t); const now = new Date(); return d.toDateString() === now.toDateString() ? d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : d.toLocaleDateString() }
const sortNotes = list => list.sort((a, b) => (b.pinned ? 1 : 0) - (a.pinned ? 1 : 0) || (b.updatedAt || b.createdAt) - (a.updatedAt || a.createdAt))

function noteCard(n, { onOpen, active, showBook, chapter }) {
  const thumb = Object.values(n.attachments || {})[0]
  return h('div', { class: `note-item nc-bg-${n.color || 'none'}${active ? ' on' : ''}`, tabindex: 0, onclick: onOpen, onkeydown: e => { if (e.key === 'Enter') onOpen() } },
    h('div', { class: 'ni-main' },
      h('div', { class: 'ni-title' }, n.pinned ? h('span', { class: 'pin-dot', title: 'Pinned' }, icon('pin', 13)) : null, noteTitle(n)),
      h('div', { class: 'ni-prev muted small' }, plainPreview(n) || (n.excerpt ? '“' + n.excerpt.slice(0, 120) + '”' : '')),
      h('div', { class: 'ni-meta' },
        showBook && n.bookTitle ? h('span', { class: 'ni-book' }, n.bookTitle) : null,
        chapter ? h('span', { class: 'ni-ch', title: chapter }, icon('toc', 11), chapter.split(' › ').pop()) : null,
        ...(n.tags || noteTags(n)).slice(0, 4).map(t => h('span', { class: 'tag' }, '#' + t)),
        h('span', { class: 'muted small' }, fmtDate(n.updatedAt || n.createdAt)))),
    thumb ? h('img', { class: 'ni-thumb', src: thumb }) : null)
}

/** Notes tab inside the reader. */
export class NotesPanel {
  editor = null
  constructor(app) { this.app = app; this.el = h('div', { class: 'notes-panel' }) }

  async render() {
    if (this.editor && this.el.contains(this.editor.el)) await this.editor.save(false)
    this.editor = null
    const all = sortNotes(await db.notes(this.app.book.id))
    const search = h('input', { class: 'input', type: 'search', placeholder: 'Search notes…' })
    const list = h('div', { class: 'note-list' })
    const draw = () => {
      const q = search.value.trim().toLowerCase()
      const f = q ? all.filter(n => (n.title + ' ' + n.body + ' ' + (n.excerpt || '')).toLowerCase().includes(q)) : all
      list.replaceChildren(...(f.length ? f.map(n => noteCard(n, { onOpen: () => this.edit(n) }))
        : [h('div', { class: 'empty' }, h('p', {}, all.length ? 'No matches.' : 'No notes for this book yet.'),
          h('p', { class: 'muted small' }, 'Press N anywhere, or select text → Note. In a note: / for LaTeX, [[ to link notes, #tags, - [ ] checklists, Sketch for drawings.'))]))
    }
    search.addEventListener('input', draw)
    this.el.replaceChildren(
      h('div', { class: 'panel-toolbar' },
        h('button', { class: 'btn primary', onclick: () => this.edit() }, icon('plus', 16), ' New note'),
        h('div', { class: 'spacer' }),
        h('button', { class: 'btn', title: 'Open the full notebook', onclick: () => this.app.openNotebook() }, icon('maximize', 15), ' Notebook'),
        all.length ? iconBtn('download', 'Export quotes & notes (Markdown)', () => this.app.exportMarkdown()) : null),
      h('div', { class: 'panel-search' }, search), list)
    draw()
  }

  /** 8.4: save straight to the Notebook (no editor), say where it went, offer “Open note”. */
  async quickSave(ctx = {}) {
    const app = this.app
    const note = { id: uid(), bookId: app.book.id, bookTitle: app.book.title, title: ctx.title || '', body: ctx.body || '', excerpt: ctx.excerpt || '', image: ctx.image || null,
      anchor: ctx.anchor || app.viewer?.currentAnchor(), label: ctx.label || app.labelFor?.(ctx.anchor) || app.locationLabel(), chapter: app.lastInfo?.section || '', createdAt: Date.now(), updatedAt: Date.now(), source: ctx.source || '' }
    await db.putNote(note)
    if (app.panelName === 'notes') this.render()
    toast(`Saved to Notebook · ${note.label || app.book.title}`, 7000, { label: 'Open note', run: () => this.edit(note) })
    return note
  }

  /** Open the editor in the panel. ctx: { excerpt, anchor, label, body, image } */
  edit(note = null, ctx = {}) {
    const app = this.app
    note ??= { id: uid(), bookId: app.book.id, bookTitle: app.book.title, title: '', body: ctx.body || '', excerpt: ctx.excerpt || '', image: ctx.image || null,
      anchor: ctx.anchor || app.viewer?.currentAnchor(), label: ctx.label || app.labelFor?.(ctx.anchor) || app.locationLabel(), chapter: app.lastInfo?.section || '', createdAt: Date.now(), updatedAt: Date.now() }
    this.editor = new NoteEditor({
      note, app, compact: true,
      onClose: () => this.render(),
      onDelete: () => this.render(),
      openBook: (id, a) => app.shell.openBook(id, a),
      onOpenNoteByTitle: async t => { const n = (await db.allNotes()).find(x => noteTitle(x).toLowerCase() === t.toLowerCase()); n ? this.edit(n) : this.edit(null, { body: `# ${t}\n\n` }) },
    })
    this.el.replaceChildren(h('div', { class: 'panel-toolbar' }, iconBtn('back', 'All notes', () => this.render()), h('b', {}, 'Note'), h('div', { class: 'spacer' }),
      h('button', { class: 'btn', title: 'Open this note in a floating window you can drag, resize and pin on top while you read and write', onclick: async () => { await this.editor.save(false); app.floatNote(note.id).then(() => this.render()) } }, icon('popout', 15), ' Float'),
      h('button', { class: 'btn', onclick: async () => { await this.editor.save(false); app.openNotebook(note.id) } }, icon('maximize', 15), ' Full screen')), this.editor.el)
    app.openPanel('notes', { keep: true })
    this.editor.focus()
  }
}

/** Full-screen notebook. opts: { shell, app?(reader), bookId?, noteId?, overlay?, onClose } */
export class Notebook {
  filter = { book: 'all', tag: null, pinned: false, q: '', chapter: null }
  current = null
  toc = null; tocBook = null; chOpen = new Set() // 8.7: the selected book's chapters
  constructor(opts) {
    this.opts = opts
    if (opts.bookId) this.filter.book = opts.bookId
    this.el = h('div', { class: 'screen notebook' + (opts.overlay ? ' overlay' : '') })
    this.el._close = () => this.close()
  }
  async init() {
    this.books = await db.books()
    this.side = h('aside', { class: 'nb-side' })
    this.listEl = h('div', { class: 'nb-list' })
    this.editorHost = h('section', { class: 'nb-editor' })
    this.searchIn = h('input', { class: 'input', type: 'search', placeholder: 'Search all notes…', oninput: debounce(() => { this.filter.q = this.searchIn.value.trim().toLowerCase(); this.drawList() }, 120) })
    this.el.replaceChildren(
      h('header', { class: 'topbar' },
        iconBtn('back', this.opts.overlay ? 'Back to book' : 'Library', () => this.close()),
        h('h2', {}, 'Notebook'), h('div', { class: 'spacer' }), this.searchIn,
        h('button', { class: 'btn primary', onclick: () => this.newNote() }, icon('plus', 16), h('span', { class: 'hide-xs' }, ' New note')),
        iconBtn('download', 'Export notes (Markdown)', () => this.exportAll()),
        this.opts.onFloat ? this.floatBtn = h('button', { class: 'btn', title: 'Make the notebook a floating window over the book — drag, resize, pin on top', onclick: () => { if (this.floating) return; localStorage.setItem('marginalia.nbFloat', '1'); this.opts.onFloat() } }, icon('popout', 15), h('span', { class: 'hide-xs' }, ' Float')) : null),
      h('div', { class: 'nb-body' }, this.side, this.listEl, this.editorHost))
    await this.reload()
    this.loadToc()
    if (this.opts.noteId) { const n = this.notes.find(x => x.id === this.opts.noteId); if (n) this.open(n) }
    else this.#emptyEditor()
    return this
  }
  async reload() {
    this.notes = sortNotes(await db.allNotes())
    this.drawSide(); this.drawList()
  }
  /** Load the chapters of the selected book (from the reader's memory, or read once from the file). */
  async loadToc() {
    const id = this.filter.book
    if (id === 'all' || id === '_') { this.toc = null; this.tocBook = null; return }
    if (this.tocBook === id && this.toc) return
    const book = this.books.find(b => b.id === id)
    this.tocBook = id; this.toc = null
    const flat = book ? await bookToc(book) : []
    if (this.tocBook !== id) return
    this.toc = flat
    this.chOpen = new Set(flat.length && flat.filter(x => x.d === 0).length <= 14 ? flat.map((x, i) => x.d === 0 ? i : -1).filter(i => i >= 0) : [])
    this.drawSide(); this.drawList()
  }
  /** Notes of the selected book, by chapter index (−1 = no chapter). */
  #chIndex(n) { return this.toc ? chapterOf(n, this.toc) : -1 }
  #chLabel(n) { const i = this.#chIndex(n); return i >= 0 ? chapterPath(this.toc, i).join(' › ') : '' }
  #chapterTree() {
    const flat = this.toc
    if (!flat?.length) return this.tocBook === this.filter.book && this.toc ? h('div', { class: 'muted small nb-ch-none' }, 'This book has no chapters list.') : h('div', { class: 'muted small nb-ch-none' }, 'Reading the chapters…')
    const mine = this.notes.filter(n => n.bookId === this.filter.book)
    const per = new Map()
    for (const n of mine) { const i = this.#chIndex(n); per.set(i, (per.get(i) || 0) + 1) }
    const hasKids = i => flat[i + 1]?.d > flat[i].d
    const visible = i => { let d = flat[i].d; for (let k = i - 1; k >= 0 && d > 0; k--) if (flat[k].d < d) { if (!this.chOpen.has(k)) return false; d = flat[k].d } return true }
    const total = i => chapterRange(flat, i).reduce((a, k) => a + (per.get(k) || 0), 0)
    const rows = []
    flat.forEach((x, i) => {
      if (!visible(i)) return
      const c = total(i)
      rows.push(h('div', { class: 'nb-ch' + (this.filter.chapter === i ? ' on' : ''), style: { paddingLeft: 4 + x.d * 14 + 'px' } },
        hasKids(i) ? h('button', { class: 'nb-ch-caret', title: this.chOpen.has(i) ? 'Collapse' : 'Show sub-chapters', onclick: () => { this.chOpen.has(i) ? this.chOpen.delete(i) : this.chOpen.add(i); this.drawSide() } }, icon(this.chOpen.has(i) ? 'chevD' : 'chevR', 12)) : h('span', { class: 'nb-ch-caret' }),
        h('button', { class: 'nb-ch-name no-i18n', title: x.l, onclick: () => { this.filter.chapter = this.filter.chapter === i ? null : i; this.drawSide(); this.drawList() } }, x.l),
        c ? h('span', { class: 'muted small' }, c) : null,
        h('button', { class: 'nb-ch-add', title: 'New note for this chapter', onclick: () => this.newNote('', i) }, icon('plus', 13))))
    })
    return h('div', { class: 'nb-chapters' }, h('div', { class: 'nb-head muted small' }, 'Chapters'), ...rows)
  }
  drawSide() {
    const counts = new Map()
    for (const n of this.notes) counts.set(n.bookId || '_', (counts.get(n.bookId || '_') || 0) + 1)
    const tags = new Map()
    for (const n of this.notes) for (const t of (n.tags || noteTags(n))) tags.set(t, (tags.get(t) || 0) + 1)
    const item = (label, active, on, count, ic) => h('button', { class: 'nb-filter' + (active ? ' on' : ''), onclick: on }, ic ? icon(ic, 15) : null, h('span', {}, label), count != null ? h('span', { class: 'muted small' }, count) : null)
    const f = this.filter
    this.side.replaceChildren(
      item('All notes', f.book === 'all' && !f.tag && !f.pinned, () => { Object.assign(f, { book: 'all', tag: null, pinned: false, chapter: null }); this.loadToc(); this.drawSide(); this.drawList() }, this.notes.length, 'note'),
      item('Pinned', f.pinned, () => { Object.assign(f, { pinned: !f.pinned, tag: null }); this.drawSide(); this.drawList() }, this.notes.filter(n => n.pinned).length, 'bookmark'),
      h('div', { class: 'nb-head muted small' }, 'Books'),
      counts.get('_') ? item('General notes', f.book === '_', () => { Object.assign(f, { book: '_', tag: null, chapter: null }); this.loadToc(); this.drawSide(); this.drawList() }, counts.get('_')) : null,
      ...this.books.filter(b => counts.get(b.id) || b.id === f.book).flatMap(b => [item(b.title, f.book === b.id, () => { Object.assign(f, { book: b.id, tag: null, chapter: null }); this.drawSide(); this.drawList(); this.loadToc() }, counts.get(b.id) || 0, 'book'),
        f.book === b.id ? this.#chapterTree() : null]),
      h('button', { class: 'nb-filter nb-addbook', title: 'Write notes for a book that has none yet — chapter by chapter', onclick: () => this.#pickBook() }, icon('plus', 15), h('span', {}, 'Notes for another book…')),
      tags.size ? h('div', { class: 'nb-head muted small' }, 'Tags') : null,
      tags.size ? h('div', { class: 'nb-tags' }, [...tags].sort((a, b) => b[1] - a[1]).map(([t, c]) => h('button', { class: 'tag' + (f.tag === t ? ' on' : ''), onclick: () => { f.tag = f.tag === t ? null : t; this.drawSide(); this.drawList() } }, `#${t} ${c}`))) : null)
  }
  filtered() {
    const f = this.filter
    return this.notes.filter(n => (f.book === 'all' || (f.book === '_' ? !n.bookId : n.bookId === f.book))
      && (!f.pinned || n.pinned) && (!f.tag || (n.tags || noteTags(n)).includes(f.tag))
      && (!f.q || `${n.title} ${n.body} ${n.excerpt || ''} ${n.bookTitle || ''}`.toLowerCase().includes(f.q))
      && (f.chapter == null || !this.toc || chapterRange(this.toc, f.chapter).includes(this.#chIndex(n))))
  }
  drawList() {
    const list = this.filtered()
    const flat = this.filter.book !== 'all' && this.filter.book !== '_' && this.toc?.length ? this.toc : null
    const card = n => noteCard(n, { onOpen: () => this.open(n), active: this.current?.id === n.id, showBook: this.filter.book === 'all', chapter: flat ? '' : (n.chapter || '') })
    const head = [h('div', { class: 'nb-list-head muted small' }, `${list.length} note${list.length === 1 ? '' : 's'}`)]
    if (flat) {
      // chapter picker (also the way in on phones, where the side list is hidden)
      const sel = h('select', { class: 'input nb-ch-select no-i18n', onchange: () => { this.filter.chapter = sel.value === '' ? null : +sel.value; this.drawSide(); this.drawList() } },
        h('option', { value: '' }, t('All chapters')), ...flat.map((x, i) => h('option', { value: i, selected: this.filter.chapter === i }, '\u00a0\u00a0'.repeat(x.d) + x.l)))
      head.push(h('div', { class: 'nb-ch-bar' }, sel,
        h('button', { class: 'btn small primary', title: 'New note for the chosen chapter', onclick: () => this.filter.chapter != null ? this.newNote('', this.filter.chapter) : this.#pickChapter() }, icon('plus', 14), ' Chapter note')))
    }
    if (!list.length) { this.listEl.replaceChildren(...head, h('div', { class: 'empty' }, flat ? 'No notes for this chapter yet — press “Chapter note”.' : 'No notes here yet.')); return }
    if (!flat) { this.listEl.replaceChildren(...head, ...list.map(card)); return }
    // grouped in the book's order: chapter → its notes
    const groups = new Map()
    for (const n of list) { const i = this.#chIndex(n); if (!groups.has(i)) groups.set(i, []); groups.get(i).push(n) }
    const order = [...groups.keys()].sort((a, b) => (a < 0 ? 1e9 : a) - (b < 0 ? 1e9 : b))
    this.listEl.replaceChildren(...head, ...order.flatMap(i => [
      h('div', { class: 'nb-group' },
        h('button', { class: 'nb-group-name no-i18n', title: 'Show only this chapter', onclick: () => { if (i >= 0) { this.filter.chapter = i; this.drawSide(); this.drawList() } } }, i >= 0 ? chapterPath(flat, i).join(' › ') : 'No chapter'),
        i >= 0 ? h('button', { class: 'nb-ch-add', title: 'New note for this chapter', onclick: () => this.newNote('', i) }, icon('plus', 13)) : null),
      ...groups.get(i).map(card)]))
  }
  /** Choose a chapter, then write. */
  #pickChapter() {
    const sel = this.listEl.querySelector('.nb-ch-select')
    if (sel) { sel.focus(); sel.showPicker?.() }
    toast('Choose the chapter first')
  }
  /** Start notes for a book that has none yet. */
  #pickBook() {
    const pop = h('div', { class: 'popover menu-pop nb-bookpick' },
      h('div', { class: 'menu-head' }, 'Notes for which book?'),
      ...this.books.slice().sort((a, b) => (b.lastOpenedAt || 0) - (a.lastOpenedAt || 0)).slice(0, 40).map(b => h('button', { class: 'menu-item no-i18n', onclick: () => {
        pop.remove(); Object.assign(this.filter, { book: b.id, tag: null, chapter: null, pinned: false }); this.drawSide(); this.drawList(); this.loadToc() } }, icon('book', 15), h('span', {}, b.title))))
    document.body.append(pop)
    // 8.13.0: was Math.min(innerWidth − 340, left) — off the left edge (−20 px) on a 320 px screen
    placePopover(pop, this.side.querySelector('.nb-addbook') || { left: 20, right: 20, top: 116, bottom: 120 }, { gap: 4 })
    setTimeout(() => document.addEventListener('pointerdown', function c(e) { if (!pop.contains(e.target)) { pop.remove(); document.removeEventListener('pointerdown', c) } }), 0)
  }
  #emptyEditor() {
    this.editorHost.replaceChildren(h('div', { class: 'empty big nb-empty' },
      h('div', { class: 'welcome-icon' }, icon('note', 40)),
      h('h3', {}, 'Your notebook'),
      h('p', { class: 'muted' }, 'Markdown, LaTeX (type /), checklists, #tags, [[links between notes]], links to book pages, images, sketches, templates and AI writing tools.'),
      h('button', { class: 'btn primary', onclick: () => this.newNote() }, icon('plus', 16), ' New note')))
    this.el.classList.remove('editing')
  }
  async open(n) {
    if (this.editor) await this.editor.save(false)
    this.current = n
    this.editor = new NoteEditor({
      note: structuredClone(n), app: this.opts.app?.book?.id === n.bookId ? this.opts.app : null,
      onChange: () => this.reload(),
      onClose: () => { this.current = null; this.editor = null; this.#emptyEditor(); this.reload() },
      onDelete: () => { this.current = null; this.editor = null; this.#emptyEditor(); this.reload() },
      openBook: (id, a) => { this.close(); this.opts.shell.openBook(id, a) },
      onTag: t => { this.filter.tag = t; this.drawSide(); this.drawList() },
      onOpenNoteByTitle: t => { const x = this.notes.find(y => noteTitle(y).toLowerCase() === t.toLowerCase()); x ? this.open(x) : this.newNote(`# ${t}\n\n`) },
      allNotes: async () => this.notes,
    })
    const chHost = h('span', { class: 'nb-ch-host' })
    this.editorHost.replaceChildren(h('div', { class: 'nb-editor-head' }, iconBtn('back', 'Notes list', () => { this.el.classList.remove('editing') }, 'only-xs'),
      this.current.bookTitle ? h('span', { class: 'muted small nb-bookref' }, icon('book', 13), this.current.bookTitle) : h('span', { class: 'muted small' }, 'General note'), chHost), this.editor.el)
    if (n.bookId) this.#chapterSelect(n, chHost)
    this.el.classList.add('editing')
    this.drawList()
    this.editor.focus()
  }
  /** The chapter a note belongs to — change it any time. */
  async #chapterSelect(n, host) {
    const book = this.books.find(b => b.id === n.bookId)
    const flat = book ? (this.tocBook === book.id && this.toc ? this.toc : await bookToc(book)) : []
    if (!flat.length || this.current?.id !== n.id) return
    const cur = chapterOf(n, flat)
    const sel = h('select', { class: 'input small nb-ch-pick no-i18n', title: 'Chapter of this note', onchange: async () => {
      const ed = this.editor
      if (!ed || ed.note.id !== n.id) return
      const i = sel.value === '' ? -1 : +sel.value
      ed.note.chapter = i >= 0 ? flat[i].l : ''
      ed.note.chapterIdx = i >= 0 ? i : null
      if (i >= 0) { ed.note.label = chapterPath(flat, i).join(' › '); if (!ed.note.excerpt && flat[i].t != null) ed.note.anchor = flat[i].t }
      if (await ed.save(false) !== false) { Object.assign(this.current, { chapter: ed.note.chapter, chapterIdx: ed.note.chapterIdx, label: ed.note.label, anchor: ed.note.anchor }); await this.reload() }
    } }, h('option', { value: '' }, t('No chapter')), ...flat.map((x, i) => h('option', { value: i, selected: i === cur }, '\u00a0\u00a0'.repeat(x.d) + x.l)))
    host.replaceChildren(icon('toc', 13), sel)
  }
  newNote(body = '', chapterIdx = null) {
    const book = this.filter.book !== 'all' && this.filter.book !== '_' ? this.books.find(b => b.id === this.filter.book) : (this.opts.app?.book || null)
    const n = { id: uid(), bookId: book?.id || null, bookTitle: book?.title || '', title: '', body, tags: this.filter.tag ? [this.filter.tag] : [], createdAt: Date.now(), updatedAt: Date.now() }
    const flat = book && this.tocBook === book.id ? this.toc : null
    if (flat?.[chapterIdx]) { // 8.7: a note for a chapter — it opens the book right there
      const x = flat[chapterIdx]
      Object.assign(n, { chapter: x.l, chapterIdx, label: chapterPath(flat, chapterIdx).join(' › '), anchor: x.t ?? null })
    }
    if (this.filter.tag) n.body = body || `\n\n#${this.filter.tag}`
    this.open(n)
  }
  async exportAll() {
    const list = this.filtered()
    const md = list.map(n => `# ${noteTitle(n)}\n${n.bookTitle ? `*${n.bookTitle}*\n` : ''}\n${n.excerpt ? `> ${n.excerpt.replace(/\n/g, '\n> ')}\n\n` : ''}${noteToMarkdown(n, { forExport: true })}\n`).join('\n---\n\n')
    await saveTextFile(`marginalia-notes-${new Date().toISOString().slice(0, 10)}.md`, md)
  }
  drawTop() { if (this.floatBtn) this.floatBtn.hidden = !!this.floating }
  async close() {
    if (this.floating) localStorage.setItem('marginalia.nbFloat', '1')
    if (this.editor) await this.editor.save(false)
    this.opts.onClose?.()
  }
}
