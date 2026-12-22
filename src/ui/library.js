import { fileDigest } from '../bookid.js'
// Library screen: grid of books & articles, import (picker, drag & drop, links), quotes library
import { h, icon, iconBtn, toast, prompt, confirmBox, modal } from './dom.js'
import { db } from '../db.js'
import { importFile, importArticle, ACCEPT, findURL } from '../import/importer.js'
import { isNative } from '../platform.js'
import { settings } from '../settings.js'
import { aiChip } from './keysetup.js'
import { readClipboardText } from './clip.js'
import { summary, fmtDuration } from './stats.js'
import { uiLang, setUiLang, langSwitch } from '../i18n.js'

export async function extractMeta(file, format) {
  if (format === 'pdf') {
    const pdfjs = await import('pdfjs-dist')
    const { default: workerUrl } = await import('pdfjs-dist/build/pdf.worker.min.mjs?url')
    pdfjs.GlobalWorkerOptions.workerSrc = workerUrl
    const task = pdfjs.getDocument({ data: new Uint8Array(await file.arrayBuffer()), isEvalSupported: false })
    const pdf = await task.promise
    const info = (await pdf.getMetadata().catch(() => null))?.info || {}
    const page = await pdf.getPage(1)
    const vp1 = page.getViewport({ scale: 1 })
    const vp = page.getViewport({ scale: 320 / vp1.width })
    const c = document.createElement('canvas'); c.width = vp.width; c.height = vp.height
    await page.render({ canvasContext: c.getContext('2d'), canvas: c, viewport: vp }).promise
    const cover = await new Promise(r => c.toBlob(r, 'image/jpeg', 0.82))
    task.destroy()
    const title = info.Title && info.Title.trim().length > 2 && !/^untitled|microsoft word|\.docx?$/i.test(info.Title.trim()) ? info.Title.trim() : null
    return { title, author: info.Author?.trim() || '', cover }
  }
  if (['epub', 'mobi', 'fb2', 'fbz', 'cbz'].includes(format)) {
    const { makeBook } = await import('../lib/foliate/view.js')
    const book = await makeBook(file)
    const m = book.metadata || {}
    const fmt = x => typeof x === 'string' ? x : x ? (Array.isArray(x) ? x.map(fmt).join(', ') : (x.name ? fmt(x.name) : Object.values(x)[0])) : ''
    let cover = null
    try { cover = await book.getCover?.() } catch {}
    return { title: fmt(m.title), author: fmt(m.author), cover }
  }
  return null
}

const coverURLs = new Map()
const coverURL = b => { if (!b.cover) return null; if (!coverURLs.has(b.id)) coverURLs.set(b.id, URL.createObjectURL(b.cover)); return coverURLs.get(b.id) }

const hue = s => [...s].reduce((a, c) => (a * 31 + c.charCodeAt(0)) % 360, 7)

// ---------------------------------------------------------------- custom shelves (collections)
const SHELF_KEY = 'marginalia.shelves'
const savedShelves = () => { try { return JSON.parse(localStorage.getItem(SHELF_KEY) || '[]') } catch { return [] } }
const saveShelves = list => localStorage.setItem(SHELF_KEY, JSON.stringify([...new Set(list)]))
export function allShelves(books) {
  const list = savedShelves()
  for (const b of books) for (const s of b.shelves || []) if (!list.includes(s)) list.push(s)
  return list
}
export async function setBookShelves(id, shelves) { await db.patchBook(id, { shelves: [...new Set(shelves)], updatedAt: Date.now() }) }
export async function newShelf(name) { name = String(name || '').trim().slice(0, 40); if (!name) return null; const l = savedShelves(); if (!l.includes(name)) { l.push(name); saveShelves(l) } return name }

const monogram = t => (String(t || '?').replace(/^(the|a|an)\s+/i, '').match(/[\p{L}\p{N}]/u) || ['?'])[0].toUpperCase()
const shortPos = p => { const y = /(?:Book p\. (\S+) · )?PDF (\d+)\/\d+/.exec(String(p)); if (y) return y[1] ? `p. ${y[1]}` : `PDF ${y[2]}`; const m = String(p).match(/Page (\d+)[^·]*of (\d+)|p\. (\S+)|Loc (\d+)/); return m ? (m[1] ? `p. ${m[1]}` : m[3] ? `p. ${m[3]}` : `loc ${m[4]}`) : '' }
const ago = t => { const d = (Date.now() - t) / 864e5; return d < 1 / 24 ? 'just now' : d < 1 ? `${Math.round(d * 24)} h ago` : d < 2 ? 'yesterday' : `${Math.round(d)} days ago` }

export class Library {
  filter = 'all'
  constructor(shell) { this.shell = shell }

  async render() {
    const fileInput = h('input', { type: 'file', accept: isNative ? '' : ACCEPT, multiple: true, hidden: true, onchange: e => { this.importFiles([...e.target.files]); e.target.value = '' } })
    // 8.3: this box only filters the library by title / author — searching inside books is “Search inside all books”
    this.search = h('input', { class: 'input search-input', type: 'search', placeholder: 'Filter by title or author…', 'aria-label': 'Filter library by title or author', value: sessionStorage.getItem('marginalia.libQuery') || '',
      oninput: e => { sessionStorage.setItem('marginalia.libQuery', e.target.value); this.renderGrid() }, onkeydown: e => { if (e.key === 'Escape' && e.target.value) { e.stopPropagation(); e.target.value = ''; sessionStorage.removeItem('marginalia.libQuery'); this.renderGrid() } } })
    this.continueEl = h('div', { class: 'lib-continue' })
    this.grid = h('div', { class: 'grid' })
    this.filters = h('div', { class: 'seg' })
    const el = h('div', { class: 'screen library' },
      h('header', { class: 'topbar lib-top' },
        h('h2', { class: 'screen-title' }, 'Library'),
        h('div', { class: 'spacer' }),
        this.search,
        h('div', { class: 'import-group', role: 'group', 'aria-label': 'Add to library' },
          h('button', { class: 'btn primary', title: 'Add book files — PDF, EPUB, MOBI, AZW3, FB2, CBZ, DOCX, TXT, Markdown, HTML', onclick: () => fileInput.click() }, icon('upload', 16), h('span', { class: 'hide-xs' }, ' Add files')),
          h('button', { class: 'btn import-link', title: 'Add an article from a link — Substack posts, notes and newsletters, or any blog article. Tip: Ctrl+V on the Library works too.', onclick: () => this.openLink() }, icon('link', 16), h('span', { class: 'hide-xs' }, ' Article link'))),
        langSwitch(h),
        aiChip()),
      this.continueEl,
      this.statsEl = h('div', { class: 'lib-stats' }),
      h('div', { class: 'lib-sub' }, this.filters,
        this.sortSel = h('select', { class: 'mini-select', title: 'Sort', onchange: e => { settings.libSort = e.target.value; this.renderGrid() } },
          [['recent', 'Recently read'], ['added', 'Recently added'], ['title', 'Title'], ['author', 'Author'], ['progress', 'Progress']].map(([v, l]) => h('option', { value: v, selected: settings.libSort === v }, l))),
        h('div', { class: 'spacer' }),
        this.countEl = h('span', { class: 'muted small' }),
        this.viewBtn = iconBtn(settings.libView === 'list' ? 'grid' : 'list', 'Grid / list', () => { settings.libView = settings.libView === 'list' ? 'grid' : 'list'; this.render() })),
      this.shelfRow = h('div', { class: 'shelf-row' }),
      this.grid, fileInput)
    // drag & drop
    el.addEventListener('dragover', e => { e.preventDefault(); el.classList.add('drop') })
    el.addEventListener('dragleave', e => { if (e.target === el) el.classList.remove('drop') })
    el.addEventListener('drop', e => {
      e.preventDefault(); el.classList.remove('drop')
      const files = [...(e.dataTransfer?.files || [])]
      if (files.length) this.importFiles(files)
      else { const t = e.dataTransfer.getData('text/uri-list') || e.dataTransfer.getData('text/plain'); if (t) this.importLink(t) }
    })
    this.fileInput = fileInput
    this.el = el
    if (!Library.pasteHooked) {
      Library.pasteHooked = true
      document.addEventListener('paste', e => {
        if (!this.el?.isConnected || document.querySelector('.modal-wrap')) return
        const t = e.target
        if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable)) return
        const url = findURL(e.clipboardData?.getData('text/plain') || '')
        const file = [...(e.clipboardData?.files || [])][0]
        if (url) { e.preventDefault(); toast('Opening pasted link…', 8000); this.importLink(url) }
        else if (file) { e.preventDefault(); this.importFiles([file]) }
      })
    }
    if (settings.libView === 'list') this.grid.classList.add('as-list')
    this.renderStats()
    this.shell.mount(el, 'library')
    await this.renderGrid()
  }

  renderStats() {
    const s = summary()
    const max = Math.max(1, ...s.week.map(d => d.sec)), never = !s.total, dur = x => x > 0 ? fmtDuration(x) : '0 min' // 8.14: nothing read ≠ under a minute
    this.statsEl.replaceChildren(
      never ? h('button', { class: 'stat-zero', onclick: () => this.shell.showStats() }, icon('clock', 16), h('span', {}, 'No reading yet'), h('span', { class: 'muted small' }, 'Your minutes, streak and week appear here after the first page.')) : null,
      never ? null : h('div', { class: 'stat' }, h('span', { class: 'stat-n' }, dur(s.today)), h('span', { class: 'muted small' }, 'today')),
      never ? null : h('div', { class: 'stat' }, h('span', { class: 'stat-n' }, `${s.streak}`), h('span', { class: 'muted small' }, s.streak === 1 ? 'day streak' : 'days streak')),
      never ? null : h('div', { class: 'stat' }, h('span', { class: 'stat-n' }, dur(s.total)), h('span', { class: 'muted small' }, 'total')),
      never ? null : h('div', { class: 'week', title: 'Last 7 days', onclick: () => this.shell.showStats(), style: { cursor: 'pointer' } }, s.week.map(d => h('div', { class: 'wk-bar', title: `${d.day}: ${dur(d.sec)}` }, h('div', { style: { height: Math.max(3, d.sec / max * 100) + '%' } })))),
      h('div', { class: 'spacer' }),
      this.dueEl = h('div', { class: 'lib-due' }))
    import('./cards.js').then(async ({ dueCounts }) => {
      const d = await dueCounts(), n = d.cards + d.words
      this.dueEl?.replaceChildren(
        h('button', { class: 'btn small' + (n ? ' primary' : ''), onclick: () => this.shell.showReview() }, icon('cards', 14), n ? ` ${n} to review` : ' Daily review'),
        h('button', { class: 'btn small', title: 'Search passages, highlights and notes inside every book', onclick: () => this.shell.showSearch() }, icon('search', 14), ' Search inside all books'),
        h('button', { class: 'btn small', title: 'Compare 2–4 books on a topic, with sources', onclick: () => import('./compare.js').then(m => m.openCompare(this.shell)) }, icon('columns', 14), ' Compare'),
        h('button', { class: 'btn small', title: 'Bibliography of the books shown', onclick: async () => { const { openBibliography } = await import('./cite.js'); openBibliography(this.visible || await db.books()) } }, icon('quote', 14), ' Bibliography'))
    })
  }

  async renderGrid() {
    const all = await db.books()
    const q = this.search?.value.trim().toLowerCase() || ''
    const isArt = b => b.format === 'article'
    if (settings.libShelf === 'articles') { settings.libShelf = 'all'; settings.libType = 'article' } // older setting
    const shelf = settings.libShelf || 'all'
    const type = settings.libType || 'any'
    const shelves = [['all', 'All'], ['reading', 'Reading'], ['toread', 'To read'], ['finished', 'Finished']]
    this.filters.replaceChildren(...shelves.map(([k, l]) =>
      h('button', { class: 'seg-btn' + (shelf === k ? ' on' : ''), 'aria-pressed': String(shelf === k), onclick: () => { settings.libShelf = k; this.renderGrid() } }, l)),
      h('select', { class: 'mini-select type-sel', title: 'Content type', 'aria-label': 'Content type', onchange: e => { settings.libType = e.target.value; this.renderGrid() } },
        [['any', 'Books & articles'], ['book', 'Books'], ['article', 'Articles']].map(([v, l]) => h('option', { value: v, selected: type === v }, l))))
    const custom = allShelves(all)
    this.shelfRow?.replaceChildren(
      h('span', { class: 'shelf-label' }, icon('tag', 14), 'Shelves'),
      ...custom.map(name => {
        const n = all.filter(b => b.shelves?.includes(name)).length
        const chip = h('button', { class: 'shelf-chip' + (shelf === 'shelf:' + name ? ' on' : ''), title: 'Click to show · right-click (long-press) for rename, delete, bibliography · drop a book here to add it',
          onclick: () => { settings.libShelf = shelf === 'shelf:' + name ? 'all' : 'shelf:' + name; this.renderGrid() },
          oncontextmenu: e => { e.preventDefault(); this.shelfMenu(name, all) } }, name, h('span', { class: 'shelf-n' }, String(n)))
        chip.addEventListener('dragover', e => { if (e.dataTransfer.types.includes('text/marginalia-book')) { e.preventDefault(); chip.classList.add('drop') } })
        chip.addEventListener('dragleave', () => chip.classList.remove('drop'))
        chip.addEventListener('drop', async e => { e.preventDefault(); e.stopPropagation(); chip.classList.remove('drop'); const id = e.dataTransfer.getData('text/marginalia-book'); const b = await db.book(id); if (b) { await setBookShelves(id, [...(b.shelves || []), name]); toast(`“${b.title}” → ${name}`); this.renderGrid() } })
        return chip
      }),
      h('button', { class: 'shelf-chip add', title: 'New shelf', onclick: async () => { const n = await newShelf(await prompt('New shelf', { placeholder: 'e.g. Finance, Philosophy, Derivatives' })); if (n) { toast(`Shelf “${n}” created — drag books onto it, or use a book's ⋯ menu`); this.renderGrid() } } }, icon('plus', 13), custom.length ? '' : ' New shelf'))
    const status = b => b.status || (b.progress > 0 ? 'reading' : 'toread')
    const typeOk = b => type === 'any' || (type === 'article' ? isArt(b) : !isArt(b))
    const inShelf = b => typeOk(b) && (shelf.startsWith('shelf:') ? (b.shelves || []).includes(shelf.slice(6)) : shelf === 'all' ? true : status(b) === shelf)
    const sorters = { recent: (a, b) => (b.lastOpenedAt || b.addedAt) - (a.lastOpenedAt || a.addedAt), added: (a, b) => b.addedAt - a.addedAt,
      title: (a, b) => a.title.localeCompare(b.title), author: (a, b) => (a.author || '~').localeCompare(b.author || '~'), progress: (a, b) => (b.progress || 0) - (a.progress || 0) }
    const list = all.filter(b => inShelf(b) && (!q || `${b.title} ${b.author}`.toLowerCase().includes(q))).sort(sorters[settings.libSort] || sorters.recent)
    this.visible = list
    this.countEl.textContent = `${list.length} item${list.length === 1 ? '' : 's'}`
    this.renderContinue(all)
    if (!all.length) {
      this.grid.replaceChildren(h('div', { class: 'welcome' },
        h('div', { class: 'welcome-icon' }, icon('book', 44)),
        h('h2', {}, 'Your library is empty'),
        h('p', {}, 'Add PDF, EPUB, MOBI, AZW3, FB2, CBZ, DOCX, TXT, Markdown or HTML files.'),
        h('div', { class: 'row center' },
          h('button', { class: 'btn primary big', onclick: () => this.fileInput.click() }, icon('upload', 18), ' Add a book'),
          h('button', { class: 'btn big', onclick: () => this.openLink() }, icon('link', 18), ' Add an article link')),
        h('p', { class: 'muted small' }, isNative ? 'Tip: in Substack (or Files, WhatsApp, Drive…) tap Share → Marginalia to send posts and books here.' : 'Tip: drag & drop files or links anywhere on this window.')))
      return
    }
    this.grid.replaceChildren(...list.map(b => this.card(b)))
    if (!list.length) this.grid.replaceChildren(h('div', { class: 'empty-filter' }, h('p', {}, q ? `Nothing in the library matches “${q}”.` : 'No items here.'),
      h('div', { class: 'row center' }, q ? h('button', { class: 'btn', onclick: () => { this.search.value = ''; sessionStorage.removeItem('marginalia.libQuery'); this.renderGrid() } }, 'Clear filter') : null,
        q ? h('button', { class: 'btn', onclick: () => this.shell.showSearch(q) }, icon('search', 14), ` Search inside all books for “${q}”`) : null,
        shelf !== 'all' || type !== 'any' ? h('button', { class: 'btn', onclick: () => { settings.libShelf = 'all'; settings.libType = 'any'; this.renderGrid() } }, 'Show everything') : null)))
  }

  /** “Continue reading”: the last book you had open, with where you were — one click puts you back there. */
  renderContinue(all) {
    const last = all.filter(b => !b.stub && b.lastOpenedAt && b.status !== 'finished').sort((a, b) => b.lastOpenedAt - a.lastOpenedAt)[0]
    if (!last) { this.continueEl.replaceChildren(); this.continueEl.hidden = true; return }
    this.continueEl.hidden = false
    const pct = Math.round((last.progress || 0) * 100)
    const url = coverURL(last)
    const where = last.posLabel || (pct ? `${pct}% through` : 'Start')
    this.continueEl.replaceChildren(h('button', { class: 'continue-card', onclick: () => this.shell.openBook(last.id), title: 'Open at the saved position' },
      url ? h('img', { class: 'cc-cover', src: url, alt: '' }) : h('div', { class: 'cc-cover cover-gen', style: { '--h': hue(last.title) } }, h('span', { class: 'cg-mono' }, monogram(last.title))),
      h('div', { class: 'cc-body' },
        h('div', { class: 'cc-kicker' }, 'Continue reading'),
        h('div', { class: 'cc-title' }, last.title),
        h('div', { class: 'cc-where muted' }, [last.author, where].filter(Boolean).join(' · ')),
        h('div', { class: 'cc-bar' }, h('div', { style: { width: pct + '%' } })),
        h('div', { class: 'cc-pct muted small' }, `${pct}% · last read ${ago(last.lastOpenedAt)}`)),
      h('span', { class: 'btn primary cc-go' }, icon('book', 16), ' Continue')))
  }

  card(b) {
    const url = coverURL(b)
    const cover = url ? h('img', { class: 'cover-img', src: url, loading: 'lazy', alt: '' })
      : h('div', { class: 'cover-gen', style: { '--h': hue(b.title) } }, h('span', { class: 'cg-mono' }, monogram(b.title)), h('span', { class: 'cg-kind' }, b.format === 'article' ? (b.site || 'Article') : (b.scanned ? 'Scanned PDF' : b.format.toUpperCase())))
    const pct = Math.round((b.progress || 0) * 100)
    const openIt = () => b.stub ? this.attachFile(b) : this.shell.openBook(b.id)
    return h('div', { class: 'book-card' + (b.stub ? ' stub' : ''), tabindex: 0, draggable: true, ondragstart: e => { e.dataTransfer.setData('text/marginalia-book', b.id); e.dataTransfer.effectAllowed = 'copy' }, title: b.stub ? 'Synced from your other device — tap to add the book file on this device' : '', onclick: openIt, onkeydown: e => { if (e.key === 'Enter') openIt() },
      oncontextmenu: e => { e.preventDefault(); this.menu(b) } },
      h('div', { class: 'cover' }, cover, h('span', { class: 'fmt' }, b.format === 'article' ? (b.site?.includes('substack') ? 'Substack' : 'Article') : b.format.toUpperCase()),
        pct ? h('div', { class: 'cover-progress' }, h('div', { style: { width: pct + '%' } })) : null),
      h('div', { class: 'book-meta' },
        h('div', { class: 'bm-title', title: b.title }, b.title),
        h('div', { class: 'bm-author' }, b.author || ''),
        b.stub ? h('div', { class: 'bm-stub' }, icon('link', 12), b.syncHeld ? ' Same name as a book here — link the file to confirm' : ' File not on this device — Link the file') : null,
        b.shelves?.length ? h('div', { class: 'bm-shelves' }, b.shelves.slice(0, 3).map(x => h('span', { class: 'bm-shelf' }, x))) : null,
        h('div', { class: 'bm-foot' }, h('span', { class: 'muted small bm-pos', title: b.posLabel || '' }, b.status === 'finished' ? '✓ Finished' : pct ? `${pct}%` + (b.posLabel ? ' · ' + shortPos(b.posLabel) : '') : b.lastOpenedAt ? (shortPos(b.posLabel || '') || 'Started') : 'New'),
          b.readSeconds > 60 ? h('span', { class: 'muted small bm-time' }, '\u00a0·\u00a0' + fmtDuration(b.readSeconds)) : null, h('div', { class: 'spacer' }),
          h('button', { class: 'icon-btn small', title: 'More', onclick: e => { e.stopPropagation(); this.menu(b) } }, icon('menu', 16)))))
  }

  menu(b) {
    modal({
      title: b.title,
      body: h('div', { class: 'menu-list' },
        h('div', { class: 'muted small' }, `${b.format.toUpperCase()} · ${(b.size / 1048576).toFixed(1)} MB${b.sourceUrl ? ' · ' + b.sourceUrl : ''}`),
        h('div', { class: 'row' }, [['toread', 'To read'], ['reading', 'Reading'], ['finished', 'Finished']].map(([k, l]) =>
          h('button', { class: 'btn' + ((b.status || 'toread') === k ? ' primary' : ''), onclick: async () => { await db.patchBook(b.id, { status: k }); document.querySelector('.modal-wrap')?.remove(); this.renderGrid() } }, l))),
        this.shelfPicker(b),
        h('button', { class: 'menu-item', onclick: () => { document.querySelector('.modal-wrap')?.remove(); import('./cite.js').then(m => m.openCite(b, { onSaved: () => this.renderGrid() })) } }, icon('quote', 16), 'Cite (APA, MLA, Chicago, BibTeX)…'),
        h('button', { class: 'menu-item', onclick: () => { document.querySelector('.modal-wrap')?.remove(); import('./compare.js').then(m => m.openCompare(this.shell, { ids: [b.id] })) } }, icon('columns', 16), 'Compare with other books…'),
        h('button', { class: 'menu-item', onclick: async () => { const t = await prompt('Rename', { value: b.title }); if (t) { await db.patchBook(b.id, { title: t }); this.renderGrid() } } }, icon('edit', 16), 'Rename'),
        h('button', { class: 'menu-item', onclick: async () => { const t = await prompt('Author', { value: b.author }); if (t != null) { await db.patchBook(b.id, { author: t }); this.renderGrid() } } }, icon('edit', 16), 'Edit author'),
        b.sourceUrl ? h('button', { class: 'menu-item', onclick: () => window.open(b.sourceUrl, '_blank') }, icon('link', 16), 'Open original') : null,
        h('button', { class: 'menu-item danger', onclick: async () => { if (await confirmBox('Remove from library?', `“${b.title}” and its quotes, notes and AI history will be deleted from this device.`)) { await db.deleteBook(b.id); document.querySelector('.modal-wrap')?.remove(); this.renderGrid() } } }, icon('trash', 16), 'Delete')),
    })
  }

  shelfPicker(b) {
    const box = h('div', { class: 'shelf-pick' })
    const draw = async () => {
      const all = await db.books(), cur = (await db.book(b.id))?.shelves || []
      const input = h('input', { class: 'input small', placeholder: 'New shelf…', onkeydown: async e => { if (e.key === 'Enter' && e.target.value.trim()) { const n = await newShelf(e.target.value); await setBookShelves(b.id, [...cur, n]); draw(); this.renderGrid() } } })
      box.replaceChildren(h('div', { class: 'muted small' }, icon('tag', 13), ' Shelves'), h('div', { class: 'row wrap' },
        ...allShelves(all).map(name => h('button', { class: 'shelf-chip' + (cur.includes(name) ? ' on' : ''), onclick: async () => { await setBookShelves(b.id, cur.includes(name) ? cur.filter(x => x !== name) : [...cur, name]); draw(); this.renderGrid() } }, cur.includes(name) ? '✓ ' : '', name)), input))
    }
    draw()
    return box
  }

  shelfMenu(name, all) {
    const inShelf = all.filter(b => b.shelves?.includes(name))
    modal({ title: `Shelf: ${name}`, body: h('div', { class: 'menu-list' },
      h('div', { class: 'muted small' }, `${inShelf.length} book${inShelf.length === 1 ? '' : 's'}`),
      h('button', { class: 'menu-item', onclick: async () => {
        const t = (await prompt('Rename shelf', { value: name }))?.trim(); if (!t || t === name) return
        for (const b of inShelf) await setBookShelves(b.id, b.shelves.map(x => x === name ? t : x))
        saveShelves(savedShelves().map(x => x === name ? t : x)); document.querySelector('.modal-wrap')?.remove()
        if (settings.libShelf === 'shelf:' + name) settings.libShelf = 'shelf:' + t
        this.renderGrid()
      } }, icon('edit', 16), 'Rename'),
      inShelf.length ? h('button', { class: 'menu-item', onclick: () => { document.querySelector('.modal-wrap')?.remove(); import('./cite.js').then(m => m.openBibliography(inShelf)) } }, icon('quote', 16), 'Bibliography of this shelf') : null,
      inShelf.length > 1 ? h('button', { class: 'menu-item', onclick: () => { document.querySelector('.modal-wrap')?.remove(); import('./compare.js').then(m => m.openCompare(this.shell, { ids: inShelf.slice(0, 4).map(b => b.id) })) } }, icon('columns', 16), 'Compare books on this shelf') : null,
      h('button', { class: 'menu-item danger', onclick: async () => {
        if (!await confirmBox(`Delete shelf “${name}”?`, 'The books stay in your library — only the shelf is removed.')) return
        for (const b of inShelf) await setBookShelves(b.id, b.shelves.filter(x => x !== name))
        saveShelves(savedShelves().filter(x => x !== name)); if (settings.libShelf === 'shelf:' + name) settings.libShelf = 'all'
        document.querySelector('.modal-wrap')?.remove(); this.renderGrid()
      } }, icon('trash', 16), 'Delete shelf')) })
  }

  /** A synced book without its file on this device: pick the file, keep the highlights. */
  attachFile(b) {
    const inp = h('input', { type: 'file', accept: isNative ? '' : ACCEPT, onchange: async e => {
      const f = e.target.files[0]; if (!f) return
      // 8.13.0: check it really is the same book before your notes are attached to it
      const digest = await fileDigest(f).catch(() => null)
      if (b.digest && digest && b.digest !== digest && !confirm(`This file's content is different from “${b.title}” on your other device (a different file or another edition).\n\nAttach it anyway? Notes made on the other device may not line up with these pages.`)) return
      await db.putFile(b.id, f)
      const meta = await extractMeta(f, b.format).catch(() => null)
      await db.patchBook(b.id, { stub: false, fileName: f.name, size: f.size, cover: meta?.cover || null, digest: digest || b.digest || null, syncCandidate: null, syncHeld: null })
      toast(`“${b.title}” is ready on this device`)
      await this.renderGrid(); this.shell.openBook(b.id)
    } })
    toast(`Pick the file of “${b.title}” (${b.fileName || b.format})`, 4000)
    inp.click()
  }

  async importFiles(files) {
    let last = null, n = 0
    for (const f of files) {
      toast(`Adding “${f.name}”…`, 8000)
      try {
        const { book, duplicate } = await importFile(f, extractMeta)
        last = book; if (!duplicate) n++
        else toast(`“${book.title}” is already in your library`)
      } catch (e) { toast(e.message, 6000); console.error(e) }
    }
    await this.renderGrid()
    if (n) toast(n === 1 ? `Added “${last.title}”` : `Added ${n} books`)
    if (files.length === 1 && last) this.shell.openBook(last.id)
  }

  /** Substack button: uses a link already on the clipboard, otherwise asks — pasting into the box opens it at once. */
  async openLink() {
    try {
      const clip = await readClipboardText()
      const url = clip && findURL(clip)
      if (url) { toast('Opening the link from your clipboard…', 8000); return this.importLink(url) }
    } catch { /* clipboard not readable — ask instead */ }
    const input = h('input', { class: 'input', placeholder: 'Paste the Substack link here (Ctrl+V)', spellcheck: false })
    let m
    const go = () => { const url = findURL(input.value); if (!url) return toast('That is not a link'); m.close(); this.importLink(url) }
    input.addEventListener('paste', () => setTimeout(() => { if (findURL(input.value)) go() }, 0))
    input.addEventListener('keydown', e => { if (e.key === 'Enter') go() })
    m = modal({ title: 'Open a Substack post', body: h('div', { class: 'col' }, input,
      h('p', { class: 'muted small' }, 'Paste a link and it opens immediately — Substack posts, newsletters and most articles. In Substack on your phone: Share → Marginalia.')),
      actions: [{ label: 'Cancel' }, { label: 'Open', primary: true, onclick: () => { go(); return false } }] })
    setTimeout(() => input.focus(), 30)
  }

  async importLink(text) {
    try {
      const book = await importArticle(text, s => toast(s, 10000))
      await this.renderGrid()
      this.shell.openBook(book.id)
    } catch (e) {
      toast(e.message.includes('Failed to fetch') ? 'Could not fetch this link here (the site blocks browser access). It works in the desktop and Android apps.' : e.message, 7000)
    }
  }
}
