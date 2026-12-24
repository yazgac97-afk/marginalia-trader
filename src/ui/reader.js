// Reader screen: viewer + toolbars + side panel (AI / Notes / Quotes / Contents / Search)
// + selection popup + lasso action sheet + appearance controls.
import { langSwitch } from '../i18n.js'
import { h, icon, iconBtn, toast, renderMarkdown, debounce, $, modal, prompt, confirmBox, placePopover } from './dom.js'
import { db } from '../db.js'
import { settings, onSettings, THEMES, LANGUAGES, hasKey, TRANSLATE_PAIRS, pairLabel, currentPair, translateExtra } from '../settings.js'
import { ReadAloud } from './tts.js'
import { ReadingTracker, fmtDuration } from './stats.js'
import { BookmarksPanel, TranslatePanel } from './sidepanels.js'
import { aiChip, openKeyModal } from './keysetup.js'
import { saveWord, cachedDefinition } from './words.js'
import { ACTIONS, MORE_ACTIONS } from '../ai/prompts.js'
import { bookFromSimpleFile } from '../reader/htmlbook.js'
import { Lasso } from './lasso.js'
import { Snipper } from './snip.js'
import { SnipStudio } from './snipstudio.js'
import { openPagePicker, pickLabel } from './pagepicker.js'
import { copyText, copyForOneNote, oneNoteButton, copyImageData } from './clip.js'
import { snipPrompt, snipSystem } from '../ai/prompts.js'
import { figurePreview, insertFigures, hasFigures, stripImages } from './figures.js'
import { AIPanel } from './aipanel.js'
import { translateMenu, docTarget } from './translate.js'
import { ONENOTE } from '../edition.js'
import { NotesPanel, Notebook } from './notes.js'
import { openExplainWalk } from './explainwalk.js'
import { noteToMarkdown } from './noterender.js'
import { QuotesPanel, saveQuote, QUOTE_COLORS, openHighlightMenu } from './quotes.js'
import { chat } from '../ai/client.js'
import { actionPrompt, systemPrompt } from '../ai/prompts.js'
import { saveTextFile } from '../platform.js'
import { ReadingWindow } from './readwin.js'
import { LIT_RE, PHIL_RE } from '../ai/prompts.js'
import { floatWin, closeUnpinned } from './floatwin.js'
import { NoteEditor } from './noteeditor.js'
import { openChatWindow } from './chatwin.js'
import { showContextMenu } from './ctxmenu.js'
import { readerParts, popMenu } from './readerparts.js'
import { layer } from './layers.js'

const SIMPLE = new Set(['txt', 'md', 'html', 'docx', 'article'])

export class Reader {
  book; viewer; lasso; panelName = null; lastInfo = {}
  constructor(appShell) {
    this.shell = appShell
    this.notes = new NotesPanel(this)
    this.quotes = new QuotesPanel(this)
    this.ai = new AIPanel(this)
    this.bookmarks = new BookmarksPanel(this)
    this.translator = new TranslatePanel(this)
    this.grab = new SnipStudio({
      meta: () => ({ title: this.book?.title, author: this.book?.author, mathMode: this.book?.mathMode, litMode: this.book?.litMode, litKind: this.book?.litKind, spoilerGuard: this.book?.spoilerGuard !== false, position: this.book?.position }),
      onNote: (md, cap) => { this.openPanel('notes', { keep: true }); this.notes.edit(null, { body: md, image: cap?.image, anchor: cap?.anchor, label: cap?.label }) },
      onGoTo: a => this.goToAnchor(a),
      onRegrab: () => this.toggleSnip(true),
      onChange: () => this.renderTray(),
      onPopOut: id => this.openReadingWindow(id),
      book: () => this.book,
    })
  }

  // ------------------------------------------------------------------ open
  async open(bookId, anchor) {
    this.book = await db.book(bookId)
    if (!this.book) throw new Error('Book not found')
    const tb = `${this.book.title} ${this.book.author} ${(this.book.subjects || []).join(' ')}`
    if (this.book.litMode == null) this.book.litMode = !this.book.mathMode && LIT_RE.test(tb) && !/(finance|financial|finans|derivativ|option|trading|econometric|calculus|stochastic)/i.test(tb)
    if (this.book.litKind == null) this.book.litKind = PHIL_RE.test(tb) ? 'philosophy' : 'novel'
    if (this.book.spoilerGuard == null) this.book.spoilerGuard = true
    if (this.book.mathMode == null) this.book.mathMode = /(math|calculus|stochastic|finance|financial|derivativ|option|probab|statistic|algebra|econometric|quant|volatil|interest rate|fixed income|matemat|finans|türev|olasılık|istatistik|opsiyon|hull|shreve|neftci|wilmott)/i.test(`${this.book.title} ${this.book.author}`)
    const file = await db.file(bookId)
    this.#build()
    const isPDF = this.book.format === 'pdf'
    const Viewer = isPDF ? (await import('../reader/pdfviewer.js')).PDFViewer : (await import('../reader/flowviewer.js')).FlowViewer
    this.viewer = new Viewer(this.viewerHost)
    this.viewer.docId = this.book.id // 8.14: every anchor carries the book and the physical page
    if (isPDF && this.book.hiddenText) this.viewer.hiddenText = this.book.hiddenText // 8.5: translated PDF
    this.#wireViewer()
    this.applyAppearance()
    let meta
    try {
      if (isPDF) meta = await this.viewer.open(file, this.book.location)
      else if (SIMPLE.has(this.book.format)) meta = await this.viewer.open(await bookFromSimpleFile(file, this.book.format, { title: this.book.title, author: this.book.author }), this.book.location)
      else meta = await this.viewer.open(file, this.book.location)
      if (this.viewer.toc?.length) import('./chapters.js').then(m => m.cacheToc(this.book, this.viewer.toc)).catch(() => {}) // 8.7: Notebook chapters
    } catch (e) {
      console.error(e)
      this.loading.remove()
      this.viewerHost.append(h('div', { class: 'empty big' }, h('h3', {}, 'Could not open this book'), h('p', {}, e.message || String(e))))
      return
    }
    this.loading.remove()
    this.applyAppearance()
    if (anchor) setTimeout(() => this.goToAnchor(anchor), 300)
    this.renderTOC()
    this.viewer.on('toc', () => { this.renderTOC(); import('./chapters.js').then(m => m.cacheToc(this.book, this.viewer.toc)).catch(() => {}) })
    db.patchBook(this.book.id, { lastOpenedAt: Date.now(), status: this.book.status === 'finished' ? 'finished' : 'reading' })
    this.tracker = new ReadingTracker(this.book)
    this.bookmarks.load()
    await this.refreshHighlights()
    this.ai.load()
    this.ai.refreshMath()
    this.checkScanned().catch(e => console.warn('ocr check', e))
    if (this.book.format === 'pdf') this.bottomExtra.replaceChildren(
      iconBtn('zoomOut', 'Zoom out', () => this.viewer.setZoom(this.viewer.zoom / 1.15)),
      this.zoomLabel = h('button', { class: 'zoom-label', title: 'Page size: fit width, fit page or a fixed zoom (100% = actual size)', onclick: e => this.zoomMenu(e.currentTarget) }),
      iconBtn('zoomIn', 'Zoom in', () => this.viewer.setZoom(this.viewer.zoom * 1.15)))
    const paintZoom = () => this.zoomLabel?.replaceChildren(h('b', {}, Math.round(this.viewer.zoom * 100) + '%'),
      this.viewer.zoomMode === 'fixed' ? null : h('span', { class: 'zoom-mode' }, this.viewer.zoomMode === 'page' ? 'Fit page' : 'Fit width'))
    if (isPDF) { paintZoom(); this.viewer.on('zoom', paintZoom) }
    if (!settings.guideV5) {
      const tip = h('div', { class: 'whatsnew' }, icon('sparkles', 16),
        h('span', {}, h('b', {}, 'New: '), 'hold the mouse & drag to grab an area · ', h('kbd', {}, 'P'), ' picks several pages for the AI'),
        h('button', { class: 'link', onclick: () => { tip.remove(); this.openGuide() } }, 'Quick guide'),
        h('button', { class: 'icon-btn', title: 'Dismiss', onclick: () => { tip.remove(); settings.guideV5 = true } }, icon('x', 16)))
      this.viewerWrap.append(tip)
    }
  }

  close() {
    closeUnpinned()
    this.unsub?.(); this.offLayout?.(); this._tabsRO?.disconnect(); clearTimeout(this._say)
    this.tracker?.dispose()
    this.tts?.stop()
    document.querySelector('.footnote-pop')?.remove()
    document.removeEventListener('keydown', this.#onKey)
    this.ai.stop()
    this.viewer?.destroy()
    this.viewer = null
    this.el?.remove()
  }

  // ------------------------------------------------------------------ layout
  /** 8.7.1: the top bar always fits — labels go first (least used first), then rarely used buttons; nothing is cut off. */
  #fitToolbar(top) {
    const LEVELS = ['fit-1', 'fit-2', 'fit-3', 'fit-4', 'fit-5']
    let raf = 0, busy = false
    const fit = () => {
      raf = 0
      if (busy || !top.isConnected || !top.clientWidth) return
      busy = true
      top.classList.toggle('narrow', top.clientWidth < 700)
      top.classList.remove(...LEVELS)
      for (let i = 0; i <= LEVELS.length; i++) {
        if (top.scrollWidth <= top.clientWidth + 1) break
        if (i < LEVELS.length) top.classList.add(LEVELS[i])
      }
      requestAnimationFrame(() => { busy = false })
    }
    const later = () => { if (!raf) raf = requestAnimationFrame(fit) }
    new ResizeObserver(later).observe(top)
    new MutationObserver(later).observe(top, { childList: true, subtree: true, characterData: true })
    window.addEventListener('resize', later)
    later()
  }

  #build() {
    this.titleEl = h('button', { class: 'title-stack', title: 'Full title, chapter and page', onclick: e => this.titlePop(e.currentTarget) }, h('span', { class: 'book-title' }, this.book.title), this.sectionEl = h('span', { class: 'book-section no-i18n' }, ''))
    const tool = (ic, label, title, fn, cls = '') => h('button', { class: 'icon-btn tool ' + cls, title, 'aria-label': label, onclick: fn }, icon(ic), h('span', { class: 'tb-label' }, label))
    this.snipBtn = tool('crop', 'Grab', 'Grab an area  (S)\nOr just press and hold on the page, then drag.\nImage → Text for OneNote, explain formulas, symbols, worked examples.', () => this.toggleSnip())
    this.lassoBtn = tool('lasso', 'Lasso', 'Lasso  (L)\nCircle any text or graph with a free-hand loop.', () => this.toggleLasso(), 'lasso-tool')
    this.pagesBtn = tool('cards', 'Pages', 'Pick pages & chapters  (P)\nChoose several pages or chapters → copy, convert to OneNote, or ask the AI.', () => openPagePicker(this))
    this.bmBtn = iconBtn('bookmark', 'Bookmark this page (B)', () => this.bookmarks.toggle(), 'bm-tool tb-sec')
    this.mathBtn = tool('sigma', 'Math', 'Math mode  (M)\nAdds → LaTeX and step-by-step math to every menu.', () => this.toggleMath(), 'tb-sec math-btn' + (this.book.mathMode ? ' active' : ''))
    this.litBtn = tool('bookopen', 'Literary', 'Literary mode  (E)\nNovels & philosophy: story so far, characters, themes, close reading, argument maps, concepts, objections — with a spoiler guard.', () => this.toggleLit(), 'tb-sec lit-btn' + (this.book.litMode ? ' active' : ''))
    this.tts = new ReadAloud(this)
    const top = h('header', { class: 'topbar reader-top' },
      iconBtn('back', 'Library', () => this.shell.showLibrary()),
      this.titleEl,
      h('div', { class: 'spacer' }),
      iconBtn('toc', 'Contents', () => this.openPanel('toc'), 'toc-tool tb-sec'),
      iconBtn('search', 'Search in book (Ctrl+F)', () => this.openPanel('search'), 'search-tool tb-sec'),
      h('span', { class: 'tb-divider' }),
      this.selectBtn = h('button', { class: 'icon-btn tool select-btn', title: 'Select what to work on: this page, several pages, chapters, part of a page…', onclick: e => this.selectMenu(e.currentTarget) }, icon('crop'), h('span', { class: 'tb-label always' }, 'Select'), icon('chevD', 14)),
      this.ocrBtn = h('button', { class: 'icon-btn tool ocr-btn tb-sec', title: 'Image → Text  (O)\nDrag a box over anything: it becomes text with the math intact, ready for OneNote.', onclick: () => this.startImageToText() }, icon('ocr'), h('span', { class: 'tb-label always' }, 'Image → Text')),
      this.trBtn = h('button', { class: 'icon-btn tool tr-btn tb-sec', onmouseenter: e => { e.currentTarget.title = `Translate → ${docTarget()}: this page, a selection, the whole article or book, or a ${docTarget()} PDF (same layout)` }, title: `Translate → ${docTarget()}: this page, a selection, the whole article or book, or a ${docTarget()} PDF (same layout)`, onclick: e => translateMenu(this, e.currentTarget) }, icon('translate'), h('span', { class: 'tb-label always' }, 'Translate')),
      this.clearBtn = h('button', { class: 'icon-btn tool clear-btn tb-sec', title: 'Clear selections — the selected text, boxes, lasso, picked pages and your grabs (highlights and notes stay). Undo right after.', onclick: () => this.clearSelections() }, icon('refresh'), h('span', { class: 'tb-label' }, 'Clear')),
      this.mathBtn,
      this.litBtn,
      h('span', { class: 'tb-divider' }),
      this.bmBtn,
      this.typeBtn = iconBtn('type', 'Appearance: theme, font, size', e => this.showAppearance(e.currentTarget), 'type-tool tb-sec'),
      h('button', { class: 'icon-btn tool more-btn', title: 'More: read aloud, notes, highlights, view, help', onclick: e => this.moreMenu(e.currentTarget) }, icon('menu'), h('span', { class: 'tb-label' }, 'More')),
      h('span', { class: 'tb-divider' }),
      aiChip(),
      h('button', { class: 'icon-btn tool chat-top-btn tb-sec', title: 'Chat — ChatGPT-style chat about this book (to ask about a passage: select it → Chat about this)', onclick: () => this.bookChat() }, icon('message'), h('span', { class: 'tb-label' }, 'Chat')),
      h('button', { class: 'icon-btn ai-btn', title: 'AI assistant', onclick: () => this.togglePanel('ai') }, icon('sparkles'), h('span', { class: 'hide-xs' }, 'AI')))
    this.#fitToolbar(top)
    this.viewerHost = h('div', { class: 'viewer-host' })
    this.loading = h('div', { class: 'loading' }, h('div', { class: 'spinner' }), 'Opening…')
    this.warmEl = h('div', { class: 'warm-overlay' })
    this.dimEl = h('div', { class: 'dim-overlay' })
    this.ribbon = h('div', { class: 'bm-ribbon', hidden: true, title: 'Bookmarked — click to remove', onclick: () => this.bookmarks.toggle() })
    this.viewerWrap = h('div', { class: 'viewer-wrap' }, this.viewerHost, this.loading, this.warmEl, this.dimEl, this.ribbon,
      h('button', { class: 'nav-arrow left', title: 'Previous', onclick: () => this.viewer?.prev() }, icon('chevL', 28)),
      h('button', { class: 'nav-arrow right', title: 'Next', onclick: () => this.viewer?.next() }, icon('chevR', 28)))
    this.lasso = new Lasso(this.viewerWrap, (pts, bb) => this.#onLasso(pts, bb))
    this.tray = h('div', { class: 'topic-tray', hidden: true })
    this.viewerWrap.append(this.tray)
    // phone: big thumb buttons for the two most used tools
    this.fab = h('div', { class: 'mobile-fab' },
      h('button', { class: 'fab-btn', title: 'Grab an area (joins your Topic)', onclick: () => this.toggleSnip(true) }, icon('crop', 19)),
      h('button', { class: 'fab-btn', title: 'Clear selections and grabs', onclick: () => this.clearSelections() }, icon('refresh', 18)),
      h('button', { class: 'fab-btn primary', title: 'Image → Text', onclick: () => this.startImageToText() }, icon('ocr', 20)))
    this.snipper = new Snipper(this.viewerWrap, (bb, pts) => this.#onGrab(bb, pts))
    this.snipper.enabled = () => !this.lasso.active
    this.snipper.watch(document, null, this.viewerHost)
    this.panelBody = h('div', { class: 'panel-body' })
    this.panelTabs = h('nav', { class: 'panel-tabs' })
    this.resizer = h('div', { class: 'panel-resizer' })
    this.handle = h('div', { class: 'sheet-handle', role: 'separator', tabindex: 0, 'aria-orientation': 'horizontal', 'aria-label': 'Panel height', title: 'Drag: narrow · half · full height — tap for the next size' }, h('i'))
    this.panel = h('aside', { class: 'side-panel' }, this.resizer, this.handle, this.panelTabs, this.panelBody)
    this.slider = h('input', { type: 'range', min: 0, max: 1, step: 0.0005, value: this.book.progress || 0, class: 'progress', oninput: debounce(e => this.viewer?.goToFraction(+e.target.value), 120) })
    this.locLabel = h('button', { class: 'loc-label', title: 'Go to page / percent (G)', onclick: () => this.goToPrompt() }, this.locMain = h('span', { class: 'loc-main' }), this.locMore = h('span', { class: 'loc-more' }))
    this.bottomExtra = h('div', { class: 'bottom-extra' })
    this.themeBtn = h('button', { class: 'theme-quick', title: 'Page colour: White → Sepia (yellow) → Dark  (T)', onclick: () => { this.cycleTheme(); this.paintThemeBtn() } })
    this.paintThemeBtn()
    const bottom = h('footer', { class: 'bottombar' }, this.themeBtn, this.slider, this.locLabel, this.bottomExtra, this.fab)
    let hideT = 0
    const show = () => { clearTimeout(hideT); this.el.classList.add('show-bars') }
    const hide = () => { clearTimeout(hideT); hideT = setTimeout(() => { if (!this.el.querySelector('.reader-top:hover, .bottombar:hover, .reader-top .popover')) this.el.classList.remove('show-bars') }, 700) }
    const edgeT = h('div', { class: 'rv-edge rv-top', onpointerenter: show }), edgeB = h('div', { class: 'rv-edge rv-bottom', onpointerenter: show })
    top.addEventListener('pointerenter', show); top.addEventListener('pointerleave', hide)
    bottom.addEventListener('pointerenter', show); bottom.addEventListener('pointerleave', hide)
    this.el = h('div', { class: 'screen reader' }, top, edgeT, h('div', { class: 'reader-body' }, h('div', { class: 'reader-main' }, this.viewerWrap, this.tts.el, bottom, edgeB), this.panel))
    this.el.classList.toggle('is-pdf', this.book.format === 'pdf')
    this.shell.mount(this.el, null)
    document.addEventListener('keydown', this.#onKey)
    this.unsub = onSettings(k => { if (['theme', 'backdrop', 'warmth', 'dim', 'brightness', 'contrast', 'paraSpacing', 'pageShadow', 'pdfDark', 'fontSize', 'lineHeight', 'fontFamily', 'justify', 'hyphenate', 'flow', 'animated', 'margin', 'maxWidth', 'columns', 'articleLayout', 'articleFontSize', 'articleFont'].includes(k)) this.applyAppearance() })
    this.renderPanelTabs()
    this.wireResizer()
  }

  #wireViewer() {
    const v = this.viewer
    const save = debounce(info => db.patchBook(this.book.id, { location: info.location, progress: info.fraction, posLabel: [info.section, info.label].filter(Boolean).join(' · ').slice(0, 120), posAt: Date.now() }), 600)
    v.on('relocate', info => {
      this.lastInfo = info
      this.book.position = [info.section, info.label].filter(Boolean).join(' · ') + ` (${Math.round(info.fraction * 100)}% through the book)`
      this.tracker?.onMove(info.fraction)
      const left = this.tracker?.timeLeft(info.fraction)
      this.locMain.textContent = info.label
      this.locMore.textContent = (left != null && left > 30 ? ` · ${fmtDuration(left)} left` : '') + ` · ${Math.round(info.fraction * 100)}%`
      if (this.backPill && !this._backWins?.length && this.book.format === 'pdf' && Math.abs(this.viewer.currentPage - (this._backPage ?? this.viewer.currentPage)) > 3) { this.backPill.remove(); this.backPill = null; this.backTo = null } // you read on from here
      this.updateBookmarkState()
      if (info.fraction >= 0.97 && !this.book.cardOffered && this.book.format !== 'article') { this.book.cardOffered = true; db.patchBook(this.book.id, { cardOffered: true }); setTimeout(() => this.offerBookCard(), 1500) }
      this.translator.onMove()
      this.ai.refreshScope?.()
      this.sectionEl.textContent = info.section || ''
      if (document.activeElement !== this.slider) this.slider.value = info.fraction
      save(info)
      // 8.14: the menu closes when you really move away — not on a late message about a move made before you selected
      const at = this.selPop?._at
      if (!at || this.book.format !== 'pdf' || Math.abs(at.top - v.element.scrollTop) > 40 || at.zoom !== v.zoom) this.hideSelectionPopup()
    })
    v.on('selection', sel => { if (sel) this.lastSel = { ...sel, at: Date.now() }; sel ? this.showSelectionPopup(sel) : this.hideSelectionPopup() })
    v.on('highlight-click', q => openHighlightMenu(this, q))
    if (v.textAt) { // a scanned page has nothing to select: say so once per drag, and offer the tool that works
      let d = null
      this.viewerHost.addEventListener('pointerdown', e => { d = e.pointerType === 'touch' || e.button !== 0 || e.target.closest('button, a, .hl') ? null : { x: e.clientX, y: e.clientY } }, true)
      this.viewerHost.addEventListener('pointerup', e => {
        if (!d || this.snipper?.active || this.snipper?.recent || Math.hypot(e.clientX - d.x, e.clientY - d.y) < 24) return
        if (v.textAt(d.x, d.y) === false) toast('This page has no selectable text', 7000, { label: 'Select an area', run: () => this.toggleSnip(true) })
      }, true)
    }
    v.on('keydown', e => this.#onKey(e))
    v.on('doc', ({ doc, offset }) => {
      this.snipper?.watch(doc, offset)
      doc.addEventListener('contextmenu', e => {
        const text = doc.getSelection()?.toString().replace(/\s+/g, ' ').trim()
        if (!text) return
        e.preventDefault()
        this.bookContextMenu(text)
      })
    })
    v.on('tap', ({ x }) => {
      if (this.lasso.active || this.snipper?.active || this.snipper?.recent) return
      const r = this.viewerWrap.getBoundingClientRect()
      const f = (x - r.left) / r.width
      if (f < 0.22) v.prev(); else if (f > 0.78) v.next()
      else this.el.classList.toggle('immersive')
    })
  }

  #onKey = e => {
    const t = e.target
    if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable) && t.ownerDocument === document) return
    if (document.querySelector('.modal-wrap')) return
    if (t?.closest?.('.floatwin, .tm-sim, select, .panel-resizer, .sheet-handle')) return // keys typed there belong there, not to the book
    const k = e.key
    if (e.altKey && k === 'ArrowLeft' && this.backPill) { e.preventDefault?.(); return this.goBack?.() }
    if ((e.ctrlKey || e.metaKey) && (k === 'f' || k === 'F')) { e.preventDefault?.(); return this.openPanel('search') }
    if (k === 'ArrowRight' || k === 'PageDown' || (k === ' ' && this.book.format !== 'pdf')) { e.preventDefault?.(); this.viewer?.next() }
    else if (k === 'ArrowLeft' || k === 'PageUp') { e.preventDefault?.(); this.viewer?.prev() }
    else if ((e.ctrlKey || e.metaKey) && (k === '=' || k === '+')) { e.preventDefault?.(); this.book.format === 'pdf' ? this.viewer.setZoom(this.viewer.zoom * 1.15) : this.bumpFont(1) }
    else if ((e.ctrlKey || e.metaKey) && k === '-') { e.preventDefault?.(); this.book.format === 'pdf' ? this.viewer.setZoom(this.viewer.zoom / 1.15) : this.bumpFont(-1) }
    else if (e.ctrlKey || e.metaKey || e.altKey) return
    else if (k === 'l' || k === 'L') this.toggleLasso()
    else if (k === 's' || k === 'S') this.toggleSnip()
    else if (k === 'o' || k === 'O') this.startImageToText()
    else if (k === 'p' || k === 'P') openPagePicker(this)
    else if (k === 'b' || k === 'B') this.bookmarks.toggle()
    else if (k === 't' || k === 'T') this.cycleTheme()
    else if (k === 'a' || k === 'A') this.togglePanel('ai')
    else if (k === 'n' || k === 'N') this.notes.edit()
    else if (k === 'r' || k === 'R') this.tts.el.hidden ? this.tts.open() : this.tts.close()
    else if (k === 'g' || k === 'G') this.goToPrompt()
    else if (k === 'f' || k === 'F') this.shell.toggleFullscreen()
    else if (k === 'm' || k === 'M') this.toggleMath()
    else if (k === 'e' || k === 'E') this.toggleLit()
    else if (k === 'v' || k === 'V') this.toggleReadingView()
    else if (k === 'u' || k === 'U') this.underlineSelection?.()
    else if (k === 'Escape') { this.hideSelectionPopup(); this.hideLassoSheet(); if (this.lasso.active) this.toggleLasso(false); if (this.snipper?.active) this.toggleSnip(false) }
  }

  // ------------------------------------------------------------------ appearance
  applyAppearance() {
    const th = settings.theme
    this.shell.applyTheme()
    this.viewer?.applyTheme(th)
    this.readingView ??= localStorage.getItem('marginalia.readingView') === '1'
    const rv = this.readingView && this.book?.format !== 'pdf'
    // 8.1: Substack / web articles read like on Substack — one continuous scroll, single column, Spectral, same spacing
    const art = this.book?.format === 'article' && settings.articleLayout !== 'book'
    if (art) {
      const phone = innerWidth < 640
      this.viewer?.setTypography({ ...settings, substack: true, flow: 'scrolled', columns: '1', justify: false, hyphenate: false,
        fontFamily: settings.articleFont || 'spectral', fontSize: +settings.articleFontSize || (phone ? 18 : 20), lineHeight: 1.6, paraSpacing: 0,
        maxWidth: 728, margin: phone ? 16 : 32 })
    } else this.viewer?.setTypography(rv ? { ...settings, fontFamily: settings.fontFamily === 'publisher' ? 'serif' : settings.fontFamily, lineHeight: Math.max(1.75, settings.lineHeight), justify: true, hyphenate: true, maxWidth: Math.min(settings.maxWidth, 660), margin: Math.max(56, settings.margin) } : { ...settings })
    this.el.classList.toggle('reading-view', !!this.readingView)
    const flow = this.book?.format !== 'pdf'
    this.viewerWrap.classList.toggle('backdrop-white', settings.backdrop === 'white')
    this.viewerWrap.classList.toggle('backdrop-dark', settings.backdrop === 'dark' || !settings.backdrop)
    this.viewerHost.classList.toggle('page-card', flow && settings.backdrop !== 'theme')
    this.viewerHost.style.setProperty('--page-w', settings.columns === '1' || settings.flow === 'scrolled' ? (Number(settings.maxWidth) + Number(settings.margin) * 2 + 64) + 'px' : '1500px')
    this.warmEl.style.opacity = settings.warmth / 100 * 0.45
    const b = +settings.brightness || 100, c = +settings.contrast || 100
    this.viewerHost.style.filter = b !== 100 || c !== 100 ? `brightness(${b}%) contrast(${c}%)` : ''
    this.viewerHost.classList.toggle('no-shadow', settings.pageShadow === false)
    this.dimEl.style.opacity = settings.dim / 100 * 0.7
  }
  paintThemeBtn() {
    const t = THEMES[settings.theme] || THEMES.light
    this.themeBtn?.replaceChildren(h('i', { style: { background: t.bg } }), h('span', {}, t.name))
  }
  bumpFont(d) {
    if (this.book?.format === 'article' && settings.articleLayout !== 'book') settings.articleFontSize = Math.max(14, Math.min(28, (+settings.articleFontSize || (innerWidth < 640 ? 18 : 20)) + d))
    else settings.fontSize = Math.max(12, Math.min(36, settings.fontSize + d))
  }
  cycleTheme() {
    const order = ['light', 'sepia', 'dark']
    settings.theme = order[(order.indexOf(settings.theme) + 1) % 3]
    toast(THEMES[settings.theme].name + ' mode')
    this.paintThemeBtn?.()
  }
  showAppearance(anchorEl) {
    $('.popover')?.remove()
    const row = (label, ctrl) => h('label', { class: 'pop-row' }, h('span', {}, label), ctrl)
    const range = (key, min, max, step, fmt = v => v) => {
      const cur = key === 'articleFontSize' ? (+settings[key] || (innerWidth < 640 ? 18 : 20)) : settings[key]
      const out = h('span', { class: 'val' }, fmt(cur))
      return h('span', { class: 'range-wrap' }, h('input', { type: 'range', min, max, step, value: cur, oninput: e => { settings[key] = +e.target.value; out.textContent = fmt(+e.target.value) } }), out)
    }
    const select = (key, opts) => h('select', { class: 'mini-select', onchange: e => { settings[key] = e.target.value } }, opts.map(([v, l]) => h('option', { value: v, selected: String(settings[key]) === v }, l)))
    const isFlow = this.book.format !== 'pdf'
    const pop = h('div', { class: 'popover appearance' },
      h('div', { class: 'theme-swatches five' }, Object.entries(THEMES).map(([k, t]) =>
        h('button', { class: 'theme-sw' + (settings.theme === k ? ' on' : ''), style: { background: t.bg, color: t.fg }, onclick: ev => { settings.theme = k; pop.querySelectorAll('.theme-sw').forEach(b => b.classList.remove('on')); ev.currentTarget.classList.add('on') } }, h('b', {}, 'Aa'), h('span', {}, t.name)))),
      row('Around the page', select('backdrop', [['dark', 'Dark grey'], ['white', 'White'], ['theme', 'Same as page']])),
      this.book.format === 'pdf' ? row('PDF in dark mode', select('pdfDark', [['invert', 'Dark pages (invert)'], ['dim', 'Original colours, dimmed'], ['original', 'Original colours']])) : null,
      row('Warm light', range('warmth', 0, 100, 1, v => v + '%')),
      row('Dim', range('dim', 0, 80, 1, v => v + '%')),
      row('Brightness', range('brightness', 60, 120, 1, v => v + '%')),
      row('Contrast', range('contrast', 70, 150, 1, v => v + '%')),
      row('Page shadow', h('input', { type: 'checkbox', checked: settings.pageShadow !== false, onchange: e => { settings.pageShadow = e.target.checked } })),
      this.book.format === 'article' ? row('Article layout', select('articleLayout', [['substack', 'Substack (scroll, same spacing)'], ['book', 'Book pages (my settings)']])) : null,
      this.book.format === 'article' && settings.articleLayout !== 'book' ? [
        row('Text size', range('articleFontSize', 14, 28, 1, v => (+v || (innerWidth < 640 ? 18 : 20)) + 'px')),
        row('Font', select('articleFont', [['spectral', 'Substack serif (Spectral)'], ['serif', 'Serif'], ['sans', 'Sans-serif']])),
      ] : isFlow ? [
        row('Font size', range('fontSize', 12, 36, 1, v => v + 'px')),
        row('Line spacing', range('lineHeight', 1.1, 2.4, 0.05, v => (+v).toFixed(2))),
        row('Paragraph spacing', range('paraSpacing', 0, 2, 0.1, v => +v ? (+v).toFixed(1) + ' em' : 'Book')),
        row('Margins', range('margin', 8, 120, 2, v => v + 'px')),
        row('Text width', range('maxWidth', 420, 1400, 20, v => v + 'px')),
        row('Font', select('fontFamily', [['publisher', 'Book default'], ['serif', 'Serif'], ['sans', 'Sans-serif'], ['mono', 'Monospace']])),
        row('Layout', select('flow', [['paginated', 'Pages'], ['scrolled', 'Scroll']])),
        row('Columns', select('columns', [['auto', 'Auto (2 on wide)'], ['1', 'Single']])),
        row('Justify', h('input', { type: 'checkbox', checked: settings.justify, onchange: e => { settings.justify = e.target.checked } })),
        row('Hyphenation', h('input', { type: 'checkbox', checked: settings.hyphenate !== false, onchange: e => { settings.hyphenate = e.target.checked } })),
        row('Page-turn animation', h('input', { type: 'checkbox', checked: settings.animated !== false, onchange: e => { settings.animated = e.target.checked } })),
      ] : h('p', { class: 'muted small' }, 'PDF: zoom with the buttons below, Ctrl + mouse wheel / Ctrl +/−, or pinch.'),
      h('div', { class: 'row' }, h('button', { class: 'btn', onclick: () => this.shell.toggleFullscreen() }, icon('maximize', 16), ' Full screen'),
        h('button', { class: 'btn', onclick: () => { pop.remove(); this.el.classList.toggle('immersive') } }, 'Focus mode')))
    popMenu(pop, anchorEl, { align: 'right' })
  }

  // ------------------------------------------------------------------ panel
  renderPanelTabs() {
    const TABS = [['ai', 'sparkles', 'AI'], ['grab', 'crop', 'Topic'], ['translate', 'translate', 'Translate'], ['notes', 'note', 'Notes'], ['quotes', 'quote', 'Highlights'], ['bookmarks', 'bookmark', 'Bookmarks'], ['toc', 'toc', 'Contents'], ['search', 'search', 'Search']]
    this.tabBtns = new Map(TABS.map(([k, ic, l]) => [k, h('button', { class: 'tab' + (this.panelName === k ? ' on' : ''), 'data-tab': k, title: l, 'aria-pressed': String(this.panelName === k), onclick: () => this.openPanel(k) }, icon(ic, 16), h('span', {}, l))]))
    this.moreTabs = h('button', { class: 'tab tab-more', title: 'All panel tools, by name', 'aria-haspopup': 'menu', onclick: e => {
      const pop = h('div', { class: 'popover menu-pop tab-menu', role: 'menu' }, h('div', { class: 'menu-head' }, 'Panel tools'),
        TABS.filter(([k]) => this.tabBtns.get(k).hidden).map(([k, ic, l]) => h('button', { class: 'menu-item', onclick: () => { pop.remove(); this.openPanel(k) } }, icon(ic, 16), l)))
      popMenu(pop, e.currentTarget, { align: 'right' })
    } }, h('span', {}, 'Tools'), icon('chevD', 14))
    this.panelTabs.replaceChildren(...this.tabBtns.values(), this.moreTabs,
      h('div', { class: 'spacer' }),
      h('button', { class: 'icon-btn panel-size-btn', title: 'Panel size', 'aria-label': 'Panel size', 'aria-haspopup': 'menu', onclick: e => this.panelSizeMenu(e.currentTarget) }, icon('columns', 16)),
      iconBtn('x', 'Close panel', () => this.closePanel(), 'panel-x'))
    this.fitTabs()
    if (!this._tabsRO) { this._tabsRO = new ResizeObserver(() => this.fitTabs()); this._tabsRO.observe(this.panelTabs) }
  }
  /** Named tabs as far as they fit — the open one and the main ones first; the rest stay one tap away under “Tools”. */
  fitTabs() {
    const nav = this.panelTabs, all = this.tabBtns
    if (!nav?.isConnected || !all || nav.clientWidth < 60) return
    const w = nav.clientWidth
    if (this._fitW === w && this._fitN === this.panelName && nav.firstChild === this._fitEl) return
    this._fitW = w; this._fitN = this.panelName; this._fitEl = nav.firstChild
    const order = [this.panelName, 'ai', 'grab', 'search', 'notes', 'translate', 'quotes', 'toc', 'bookmarks'].filter((k, i, a) => k && a.indexOf(k) === i)
    for (const b of all.values()) b.hidden = false
    this.moreTabs.hidden = true
    const over = () => nav.scrollWidth > nav.clientWidth + 1
    for (let i = order.length - 1; i > 0 && over(); i--) { all.get(order[i]).hidden = true; this.moreTabs.hidden = false }
  }

  // ------------------------------------------------------------------ reading window + floating notes
  openReadingWindow(focusId) {
    if (this.rw?.alive) { this.rw.focus(focusId); return this.rw }
    this.rw = new ReadingWindow({
      sources: () => [...this.ai.results(), ...this.grab.results()],
      meta: () => this.book,
      onNote: (md, title) => this.floatNote(null, { body: md, label: title }),
    })
    if (focusId) this.rw.show(focusId)
    else { const all = this.rw.all(); if (all.length) this.rw.show(all[all.length - 1].id) }
    return this.rw
  }
  /** Open a note in its own floating window (drag, resize, pin on top, pop out). */
  async floatNote(noteOrId = null, ctx = {}) {
    let note = typeof noteOrId === 'string' ? (await db.allNotes()).find(n => n.id === noteOrId) : noteOrId
    note ??= { id: Math.random().toString(36).slice(2) + Date.now().toString(36), bookId: this.book.id, bookTitle: this.book.title, title: '', body: ctx.body || '', excerpt: ctx.excerpt || '', image: ctx.image || null,
      anchor: ctx.anchor || this.viewer?.currentAnchor(), label: ctx.label || this.labelFor(ctx.anchor), chapter: this.lastInfo?.section || '', createdAt: Date.now(), updatedAt: Date.now() }
    this.floatNotes ??= new Map()
    const existing = this.floatNotes.get(note.id)
    if (existing?.isOpen()) { existing.focus(); return existing }
    let fw = null
    const ed = new NoteEditor({
      note, app: this, compact: true,
      onChange: n => { fw?.setTitle(n.title || 'Note'); if (this.panelName === 'notes' && !this.notes.el.querySelector('.note-editor')) this.notes.render() },
      onClose: () => fw?.close(),
      onDelete: () => { fw?.close(); this.notes.render() },
      openBook: (id, a) => this.shell.openBook(id, a),
      onOpenNoteByTitle: async t => { const n = (await db.allNotes()).find(x => (x.title || '').toLowerCase() === t.toLowerCase()); this.floatNote(n || null, n ? {} : { body: `# ${t}\n\n` }) },
    })
    fw = floatWin({ title: note.title || 'Note', iconName: 'note', body: h('div', { class: 'float-note' }, ed.el), cls: 'note-win', key: 'note', width: 620, height: 640,
      tools: [h('button', { class: 'fw-btn', title: 'Open in the full notebook', onclick: async () => { await ed.save(false); fw.close(); this.openNotebook(note.id) } }, icon('book', 15))],
      onClose: () => { ed.save(false).catch(() => {}); this.floatNotes.delete(note.id); if (this.panelName === 'notes') this.notes.render() } })
    fw.ws = () => ({ type: 'note', noteId: note.id })
    this.floatNotes.set(note.id, fw)
    setTimeout(() => ed.focus(), 60)
    return fw
  }
  bookChat() { return openChatWindow({ book: this.book, text: '', gpt: true, source: `“${this.book?.title || 'this book'}”`, pageText: async () => (await this.viewer?.getPageText?.())?.text || '', gather: () => this.chatGather(), meta: () => this.aiMeta(), onNote: (md, label) => this.floatNote(null, { body: md, label }) }) }
  togglePanel(name) { if (this.panelName === name && this.el.classList.contains('panel-open')) this.closePanel(); else this.openPanel(name) }
  openPanel(name, { keep } = {}) {
    const same = this.panelName === name
    const from = document.activeElement
    if (from && from !== document.body && !this.panel.contains(from)) this.panelOpener = from
    this.panelName = name
    this.el.classList.add('panel-open')
    this.el.classList.toggle('grab-open', name === 'grab')
    queueMicrotask(() => this.renderTray())
    this.applyPanel()
    this.renderPanelTabs()
    const body = { ai: this.ai.el, grab: this.grab.el, translate: this.translator.el, bookmarks: this.bookmarks.el, notes: this.notes.el, quotes: this.quotes.el, toc: this.tocEl ??= h('div', { class: 'toc-panel' }), search: this.searchEl ??= this.#buildSearch() }[name]
    if (this.panelBody.firstChild !== body) this.panelBody.replaceChildren(body)
    if (name === 'notes' && !keep && !(same && body.querySelector('.note-editor'))) this.notes.render()
    if (name === 'quotes') this.quotes.render()
    if (name === 'bookmarks') this.bookmarks.render()
    if (name === 'translate') this.translator.translate()
    if (name === 'search') setTimeout(() => this.searchInput?.focus(), 50)
  }
  closePanel() {
    const inside = this.panel.contains(document.activeElement)
    this.el.classList.remove('panel-open'); this.renderTray()
    if (inside || document.activeElement === document.body) { // the focus goes back to what opened the panel, else to the book
      const o = this.panelOpener?.isConnected && this.panelOpener.offsetParent ? this.panelOpener : this.viewerWrap
      if (o === this.viewerWrap) o.tabIndex = -1
      o.focus?.({ preventScroll: true })
    }
  }

  renderTOC() {
    this.tocEl ??= h('div', { class: 'toc-panel' })
    const build = (items, depth = 0) => items.map(it => [
      h('button', { class: 'toc-item no-i18n', style: { paddingLeft: 12 + depth * 16 + 'px' }, onclick: () => this.jump(() => this.viewer.goTo(it.target)) }, it.label || '—'),
      it.subitems ? build(it.subitems, depth + 1) : null])
    const toc = this.viewer?.toc || []
    this.tocEl.replaceChildren(...(toc.length ? build(toc).flat(Infinity).filter(Boolean) : [h('div', { class: 'empty' }, 'This book has no table of contents.')]))
  }

  #buildSearch() {
    const results = h('div', { class: 'search-results' })
    const status = h('div', { class: 'muted small' })
    let ctrl
    this.searchInput = h('input', { class: 'input', type: 'search', placeholder: 'Search words or phrases…' })
    const go = async () => {
      const q = this.searchInput.value.trim()
      ctrl?.abort(); ctrl = new AbortController()
      results.replaceChildren()
      const room = on => { if (this.searchHasHits !== on) { this.searchHasHits = on; if (this.panelName === 'search') this.applyPanel() } } // a third while empty, half with results
      if (q.length < 2) { this.viewer.clearSearch(); status.textContent = ''; room(false); return }
      let n = 0
      status.textContent = 'Searching…'
      const sig = ctrl.signal
      await this.viewer.search(q, r => {
        if (sig.aborted) return
        if (r.progress != null) { status.textContent = r.done ? `${n} result${n === 1 ? '' : 's'}` : `Searching… ${Math.round(r.progress * 100)}% · ${n} found`; return }
        n++; if (n === 1) room(true)
        const ex = r.match ? [r.pre, h('mark', {}, r.match), r.post] : highlightIn(r.excerpt, q)
        results.append(h('button', { class: 'search-hit-item', onclick: () => this.jump(() => this.viewer.goTo(r.target)) }, h('div', { class: 'muted small' }, r.label), h('div', {}, ex)))
      }, sig)
    }
    this.searchInput.addEventListener('keydown', e => { if (e.key === 'Enter') go() })
    const aiBtn = h('button', { class: 'btn', onclick: () => { const q = this.searchInput.value.trim(); if (!q) return; this.ai.scope = 'document'; this.openPanel('ai'); this.ai.ask(`Where and how does the book discuss “${q}”? Point me to the relevant parts and explain.`) } }, icon('sparkles', 15), ' Ask AI where')
    return h('div', { class: 'search-panel' }, h('div', { class: 'row' }, this.searchInput, h('button', { class: 'btn primary', onclick: go }, 'Find')), h('div', { class: 'row' }, status, h('div', { class: 'spacer' }), aiBtn), results)
  }

  moreMenu(anchor) {
    document.querySelector('.popover')?.remove()
    const item = (ic, label, hint, keys, fn) => h('button', { class: 'menu-item rich', onclick: () => { pop.remove(); fn() } },
      icon(ic, 17), h('span', { class: 'mi-text' }, h('span', { class: 'mi-label' }, label), hint ? h('span', { class: 'mi-hint' }, hint) : null), keys ? h('kbd', {}, keys) : null)
    const group = (title, ...items) => h('div', { class: 'menu-group' }, h('div', { class: 'menu-head' }, title), items)
    // 8.4: grouped by reader task — Reading · Study · Research · Notes · Workspace
    const pop = h('div', { class: 'popover menu-pop more-menu rich', role: 'menu' },
      h('div', { class: 'menu-group lang-row' }, h('div', { class: 'menu-head' }, 'App language'), langSwitch(h, 'wide')),
      h('div', { class: 'mm-cols' },
      this.hiddenTools().length ? group('Tools', this.hiddenTools().map(([ic, l, hint, fn]) => item(ic, l, hint, '', fn))) : null,
      group('Reading tools',
        item('headphones', this.tts.el.hidden ? 'Read this text aloud' : 'Stop reading aloud', 'Listen to the book from this page', 'R', () => this.tts.el.hidden ? this.tts.open() : this.tts.close()),
        item('eye', this.readingView ? 'Reading view: on' : 'Reading view', 'Book typography and a calm page; bars fade while you read', 'V', () => this.toggleReadingView()),
        item('eye', 'Focus mode', 'Hide the toolbars only — the window stays the same size', '', () => this.el.classList.toggle('immersive')),
        item('maximize', 'Full screen', 'The app fills the whole screen (F11 / Esc to leave)', 'F', () => this.shell.toggleFullscreen()),
        item('sun', 'Next theme', 'Light → Sepia → Paper → Dark → OLED', 'T', () => this.cycleTheme()),
        item('toc', 'Contents', 'Chapters and sections of this book', '', () => this.openPanel('toc')),
        item('lasso', 'Lasso', 'Circle any text or graph with a free-hand loop', 'L', () => this.toggleLasso()),
        item('chevR', 'Go to page…', 'Jump to a page or %', 'G', () => this.goToPrompt()),
        item('bookmark', 'Bookmark this page', 'Find it later under Bookmarks', 'B', () => this.bookmarks.toggle()),
        item('translate', 'Live page translation', `Page side by side in ${settings.targetLanguage}`, '', () => this.openPanel('translate')),
        item('sigma', this.book.mathMode ? 'Math mode: on' : 'Math mode: off', 'LaTeX + step-by-step math tools', 'M', () => this.toggleMath()),
        item('bookopen', this.book.litMode ? 'Literary mode: on' : 'Literary mode: off', 'Novels & philosophy tools, spoiler guard', 'E', () => this.toggleLit())),
      group('Study',
        item('bulb', 'Start a tutor session', 'The AI teaches this chapter by asking you questions', '', () => this.openTutor('section')),
        item('award', 'Exam mode', 'A test on a chapter → score, explanations, pages to reread', '', () => this.openExam('section')),
        item('podcast', 'Generate a chapter discussion', 'A short audio episode about this chapter (one or two hosts)', '', () => this.openPodcast()),
        item('sparkles', 'Explain my underlines', 'Walk through what you underlined, one by one', '', () => this.explainQuotes()),
        item('cards', 'Book card', 'Summary by chapter + key ideas + your highlights & notes', '', () => this.makeBookCard())),
      group('Research',
        item('function', 'Formula lab', 'Calculate: your formula, finance templates, sensitivity', '', () => this.openFormulaLab()),
        item('columns', 'Compare with other books', 'Same question across 2–4 books, with sources', '', () => this.openCompare()),
        item('quote', 'Cite this book', 'APA, MLA, Chicago, Harvard, BibTeX', '', () => this.openCite()),
        this.book.format === 'pdf' ? item('ocr', 'Make searchable (OCR)', 'For scanned PDFs — on this device, free', '', () => this.runOcr()) : null,
        item('sigma', 'OneNote math test', 'Find the copy mode that works in your OneNote', '', () => import('./mathexport.js').then(m => m.openOneNoteTest()))),
      group('Notes',
        item('note', 'Notes for this book', 'Write with Markdown and LaTeX', 'N', () => this.openPanel('notes')),
        item('quote', 'Highlights in this book', 'Highlights and underlines, with their notes', '', () => this.openPanel('quotes')),
        item('book', 'Notebook', 'All notes, full screen', '', () => this.openNotebook()),
        item('download', 'Export notes & highlights', 'Markdown file', '', () => this.exportMarkdown()),
        ONENOTE ? item('send', 'Send all highlights to OneNote', this.book.onenotePageUrl ? 'This book already has a OneNote page — sends a fresh copy' : 'One page with every highlight and note of this book', '', () => import('../onenote/send.js').then(m => m.sendAllHighlights(this.book))) : null,
        ONENOTE && this.book.onenotePageUrl ? item('link', 'Open this book’s OneNote page', '', '', () => window.open(this.book.onenotePageUrl, '_blank')) : null,
        ONENOTE && this.book.onenote?.webUrl ? item('link', 'Open this page in OneNote', '', '', () => window.open(this.book.onenote.webUrl, '_blank')) : null),
      // 8.9.2: the OneNote study tools
      ONENOTE ? group('OneNote',
        item('layers', this.book.onenoteBook ? 'Chapter notebook — change' : 'Chapter notebook in OneNote', this.book.onenoteBook ? `${this.book.onenoteBook.sectionName} · sends go to the chapter you are reading` : 'A section for this book, a page per chapter — sends land on the right chapter', '', () => import('../onenote/study.js').then(S => S.setupChapterNotebook(this.book))),
        item('book', 'Study pack for this chapter', 'Teach me + key formulas + all in one paragraph + cash-flow diagrams, together, as one OneNote page', '', () => import('../onenote/study.js').then(S => S.studyPack(this))),
        item('link', 'Open this chapter in OneNote', '', '', async () => { const S = await import('../onenote/study.js'); const c = await S.currentChapterTarget(); if (!c) return toast('Set up the chapter notebook first'); const p = await S.chapterPage(c.book, c.idx); if (p?.webUrl) window.open(p.webUrl, '_blank') }),
        item('message', 'Ask my notes + this book', 'One answer from your OneNote, your notes and this book — every claim linked', '', () => this.askNotesAndBook()),
        item('refresh', 'Sync with OneNote now', 'Revision ticks and notes edited on either side', '', () => import('../onenote/study.js').then(S => S.syncAll({ quiet: false })))) : null,
      group('Workspace',
        item('layout', 'Workspaces', 'Save / restore this layout (book, page, windows)', '', () => import('./workspace.js').then(m => m.workspacesMenu(this.shell))),
        item('help', 'Quick guide', 'What every tool does', '', () => this.openGuide()),
        item('command', 'Command palette', 'Type any action', 'Ctrl K', () => this.shell.palette()),
        item('list', 'Keyboard shortcuts', '', '?', () => import('./palette.js').then(m => m.shortcutsHelp(modal))))))
    popMenu(pop, anchor, { align: 'right' }) // Esc closes it and gives the focus back to the More button (layers.js)
    pop.querySelector('.menu-item')?.focus({ preventScroll: true })
  }

  /** Toolbar tools that have no room on this screen: the More menu lists them with their names. */
  hiddenTools() {
    const off = sel => { const b = this.el.querySelector('.reader-top ' + sel); return b && !b.offsetParent }
    const at = () => this.el.querySelector('.more-btn')
    return [['.chat-top-btn', 'message', 'Chat about this book', 'Ask in a chat window, ChatGPT style', () => this.bookChat()],
      ['.search-tool', 'search', 'Search in book', 'Words or phrases, with page numbers', () => this.openPanel('search')],
      ['.ocr-btn', 'ocr', 'Image → Text', 'Drag a box: text with the maths intact', () => this.startImageToText()],
      ['.tr-btn', 'globe', 'Translate…', 'This page, a selection, the whole book', () => translateMenu(this, at())],
      ['.clear-btn', 'refresh', 'Clear selections', 'Selected text, boxes, picked pages and grabs — highlights stay', () => this.clearSelections()],
      ['.type-tool', 'type', 'Appearance…', 'Theme, font, brightness', () => this.showAppearance(at())],
      ['.ai-chip', 'key', 'AI model and key…', '', () => openKeyModal()],
    ].filter(([sel]) => off(sel)).map(x => x.slice(1))
  }

  /** The Select menu: choose WHAT the AI works on. */
  selectMenu(anchor) {
    document.querySelector('.popover')?.remove()
    const pdf = this.book.format === 'pdf'
    const item = (ic, label, hint, keys, fn) => h('button', { class: 'menu-item rich', onclick: () => { pop.remove(); fn() } },
      icon(ic, 17), h('span', { class: 'mi-text' }, h('span', { class: 'mi-label' }, label), h('span', { class: 'mi-hint' }, hint)), keys ? h('kbd', {}, keys) : null)
    const toAI = scope => { this.ai.setScope(scope); this.openPanel('ai') }
    const desktop = !!window.marginaliaDesktop?.screenSnip
    const pop = h('div', { class: 'popover menu-pop select-menu' },
      h('div', { class: 'menu-head' }, 'Select — what should the AI work on?'),
      item('note', 'This page', 'The page you are reading', '', () => toAI('page')),
      pdf ? item('cards', 'Several pages…', 'Tick pages or type 3-7, 10', 'P', () => openPagePicker(this, { tab: 'pages' })) : null,
      item('range', 'Range: from here to there', 'Click the first word, scroll, click the last word', '', () => this.startRange()),
      item('toc', 'Chapters…', 'Tick one or more chapters', pdf ? '' : 'P', () => openPagePicker(this, { tab: 'sections' })),
      item('book', 'Current chapter', 'The whole chapter you are in', '', () => toAI('section')),
      item('ocr', 'Image → Text', 'Drag a box: text + math for OneNote', 'O', () => this.startImageToText()),
      item('crop', 'Part of a page', 'Drag a box — or hold the mouse on the page', 'S', () => this.toggleSnip(true)),
      item('lasso', 'Free-hand lasso', 'Circle text or a graph', 'L', () => this.toggleLasso(true)),
      item('globe', 'Whole book', 'Long books are read in parts', '', () => toAI('document')),
      desktop ? item('monitor', 'Anywhere on screen', 'Other apps, websites, PDFs', 'Ctrl⇧Space', () => window.marginaliaDesktop.screenSnip()) : null,
      h('div', { class: 'menu-shape' }, h('span', {}, 'Part-of-page shape'),
        h('div', { class: 'seg' }, [['box', 'Box'], ['free', 'Free-hand']].map(([k, l]) => h('button', { class: 'seg-btn' + ((settings.snipShape || 'box') === k ? ' on' : ''), onclick: e => { settings.snipShape = k; e.currentTarget.parentElement.querySelectorAll('.seg-btn').forEach(b => b.classList.toggle('on', b === e.currentTarget)) } }, l)))),
      h('div', { class: 'menu-foot' }, 'Then: press an AI button, or ask a question about it.'))
    popMenu(pop, anchor)
  }

  /** One-screen guide: what each tool is for and how to start it. */
  openGuide() {
    const desktop = !!window.marginaliaDesktop?.screenSnip
    const card = (ic, title, how, what) => h('div', { class: 'guide-card' }, h('div', { class: 'guide-ic' }, icon(ic, 20)), h('div', {}, h('b', {}, title), h('div', { class: 'guide-how' }, how), h('div', { class: 'muted small' }, what)))
    modal({ title: 'Quick guide', wide: true, body: h('div', { class: 'guide' },
      card('crop', 'Select → Part of a page', 'Press and hold the mouse on the page, then drag a box (or press S).', 'Image → Text for OneNote with real equations, What is this?, Symbols, Formula breakdown, Worked example.'),
      card('cards', 'Select → Several pages / Chapters', 'Select menu or P. Tick pages (Shift+click = range) or whole chapters.', 'Copy their text, convert them to OneNote, or summarize / explain / quiz / ask about all of them at once.'),
      card('highlighter', 'Select text', 'Drag over words as usual.', 'A small menu: Quote, Underline, Define, Translate, Explain, Ask.'),
      card('lasso', 'Lasso', 'L, then draw a loop around text or a graph.', 'For odd shapes and figures.'),
      card('sparkles', 'AI panel', 'AI button or A: 1 · what it reads → 2 · AI buttons → 3 · ask your own question.', 'Your selection stays until you change it, so you can ask several questions.'),
      card('sigma', 'Math mode', 'Σ button or M (on automatically for math & finance books).', '→ LaTeX and step-by-step math in every menu.'),
      card('bookopen', 'Literary mode', 'Literary button or E (on automatically for novels & philosophy).', 'Story so far, characters, themes, close reading, argument maps — with a spoiler guard. V = reading view.'),
      desktop ? card('monitor', 'Grab from screen', 'Ctrl + Shift + Space — anywhere on your PC.', 'Same tools for any app, website or PDF outside Marginalia.') : null,
      card('note', 'Notes & highlights', 'N for a note; type / for LaTeX.', 'Menu → Notebook shows every note; Export saves them as Markdown.')),
      actions: [{ label: 'Got it', primary: true }] })
    settings.guideV5 = true
  }

  toggleMath() {
    this.book.mathMode = !this.book.mathMode
    db.patchBook(this.book.id, { mathMode: this.book.mathMode })
    this.mathBtn.classList.toggle('active', this.book.mathMode)
    this.ai.refreshMath()
    toast(this.book.mathMode ? 'Math mode on — → LaTeX and Explain math in lasso & selection menus' : 'Math mode off')
  }
  toggleLit() {
    this.book.litMode = !this.book.litMode
    db.patchBook(this.book.id, { litMode: this.book.litMode })
    this.litBtn.classList.toggle('active', this.book.litMode)
    this.ai.refreshMath()
    this.grab?.refresh?.()
    toast(this.book.litMode ? `Literary mode on — ${this.book.litKind === 'philosophy' ? 'philosophy' : 'novel'} tools in the AI panel, Topic and selection menus` : 'Literary mode off')
    if (this.book.litMode) this.openPanel('ai')
  }
  setLitKind(k) { this.book.litKind = k; db.patchBook(this.book.id, { litKind: k }); this.ai.refreshMath(); this.grab?.refresh?.() }
  setSpoilerGuard(on) { this.book.spoilerGuard = on; db.patchBook(this.book.id, { spoilerGuard: on }); toast(on ? 'Spoiler guard on — the AI only uses what you have read' : 'Spoiler guard off'); this.ai.refreshMath() }
  toggleReadingView(on = !this.readingView) {
    this.readingView = on
    localStorage.setItem('marginalia.readingView', on ? '1' : '0')
    this.applyAppearance()
    toast(on ? 'Reading view — bars hide while you read; move to the top edge to show them (V to leave)' : 'Reading view off')
  }
  /** Text from the start of the book up to the current position (for spoiler-free work). */
  async textSoFar(status) {
    const v = this.viewer
    if (this.book.format === 'pdf') {
      const cur = v.currentPage + 1 // currentPage is the index; 8.14: page 1 was left out before
      return { title: `PDF 1–${cur}`, text: await v.pagesText(Array.from({ length: cur }, (_, i) => i), status), key: `q${cur}` }
    }
    const parts = v.listParts()
    const idx = parts.sections.filter(s => s.index <= parts.current).map(s => s.index)
    let text = await v.sectionsText(idx.slice(0, -1), status)
    const here = await v.getPageText()   // current section up to the visible page
    const sec = await v.sectionsText([parts.current], status)
    const norm = t => String(t || '').replace(/\s+/g, ' ')
    const ns = norm(sec), tail = norm(here?.text).trim().slice(-170, -30)
    const cut = tail.length > 40 ? ns.indexOf(tail) : -1
    text += '\n\n' + (cut > 0 ? ns.slice(0, cut + tail.length + 30) : sec)
    return { title: 'The book so far', text, key: `s${parts.current}` }
  }
  explainQuotes(id) { openExplainWalk(this, id) }

  // ------------------------------------------------------------------ book card (when a book is finished)
  async offerBookCard() {
    if (!this.el.isConnected || this.book.onenote) return // a OneNote page is not a book to "finish"
    if (await confirmBox('You finished the book 🎉', 'Make a book card? — chapter-by-chapter summary, key ideas and your own highlights & notes in one note.', 'Make book card')) this.makeBookCard()
    db.patchBook(this.book.id, { status: 'finished' })
  }
  async makeBookCard() {
    const { chat } = await import('../ai/client.js')
    const { documentContext } = await import('../ai/docindex.js')
    const { systemPrompt } = await import('../ai/prompts.js')
    const book = this.book
    const label = `Book card — ${book.title}`
    let fw = null
    const body = h('div', { class: 'md' }, h('span', { class: 'snip-status' }, h('span', { class: 'dots' }), 'Reading the whole book…'))
    const foot = h('div', { class: 'snip-card-foot', hidden: true })
    fw = floatWin({ title: label, iconName: 'cards', body: h('div', { class: 'bookcard-win' }, body, foot), key: 'bookcard', width: 720, height: 760 })
    try {
      const [ctx, quotes, notes] = await Promise.all([documentContext(book.id, this.viewer, { onProgress: s => { body.querySelector('.snip-status')?.replaceChildren(h('span', { class: 'dots' }), s) } }), db.quotes(book.id), db.notes(book.id)])
      const mine = [...quotes.map(q => `- Highlight: “${q.text.slice(0, 400)}”${q.note ? ` — my note: ${q.note}` : ''}`), ...notes.map(n => `- Note${n.title ? ` (${n.title})` : ''}: ${(n.body || '').slice(0, 600)}`)].join('\n').slice(0, 30000)
      let raf = 0, latest = ''
      const out = await chat([{ role: 'user', content: `<book title="${book.title.replace(/"/g, '')}" author="${(book.author || '').replace(/"/g, '')}">\n${ctx.text}\n</book>\n\n${mine ? `My highlights and notes:\n${mine}\n\n` : ''}Write my BOOK CARD for this book:\n# ${book.title}\n**In one paragraph:** what the book is about and its main claim.\n## Chapter by chapter\nEach chapter / part: 2–4 bullets with every key idea (formulas in LaTeX).\n## Key ideas\nThe 7–12 ideas worth remembering, each with one line of explanation.\n## What I marked\nGroup MY highlights and notes by theme and say what they show about my reading (quote briefly).\n## Use it\n3–5 ways to apply the book.\n## Questions to remember\n5 questions to test myself (answers in a collapsible list).` }],
        { system: systemPrompt(this.aiMeta()), model: settings.model, maxTokens: 9000, onDelta: t => { latest = t; if (!raf) raf = requestAnimationFrame(() => { raf = 0; body.innerHTML = renderMarkdown(latest) }) } })
      cancelAnimationFrame(raf); body.innerHTML = renderMarkdown(out)
      const now = Date.now()
      const note = { id: Math.random().toString(36).slice(2) + now.toString(36), bookId: book.id, bookTitle: book.title, title: label, body: out, tags: ['bookcard'], excerpt: '', createdAt: now, updatedAt: now }
      await db.putNote(note)
      foot.hidden = false
      const { cardsButton } = await import('./cards.js')
      foot.replaceChildren(h('span', { class: 'muted small' }, 'Saved to your notes (#bookcard)'), h('div', { class: 'spacer' }), oneNoteButton(() => out),
        cardsButton(() => ({ text: out, book, source: 'book card', n: 12 }), 'Make 12 cards'))
    } catch (e) { body.innerHTML = renderMarkdown(`**Error:** ${e.message}`) }
  }

  // ------------------------------------------------------------------ right-click / Ask AI windows
  aiMeta() { return { title: this.book?.title, author: this.book?.author, mathMode: this.book?.mathMode, litMode: this.book?.litMode, litKind: this.book?.litKind, spoilerGuard: this.book?.spoilerGuard !== false, position: this.book?.position } }
  /** 8.14: what can be done with a selected passage. The popup, its long menu and the command palette all call these. */
  selectionActions(sel) {
    const { text, anchor } = sel
    const done = () => this.hideSelectionPopup()
    const toPanel = action => () => { this.ai.setContext({ kind: 'selection', text, image: null, anchor, context: contextSentence(text, sel) }); this.ai.run(action, { scope: 'lasso' }); done() }
    return {
      explain: toPanel('explain'), reasoning: toPanel('reasoning'), mechanics: toPanel('mechanics'),
      translate: () => { done(); this.translateText({ text, anchor, context: contextSentence(text, sel) }, currentPair()) },
      highlight: async () => { await saveQuote(this, { text, anchor, color: 'yellow', quiet: true }); this.viewer.clearSelection(); done(); toast('Highlighted — tap it for colours or a note') },
      ask: () => { done(); this.askWindow(sel) }, chat: () => { done(); this.askWindow(sel, null, true) },
    }
  }
  /** The passage that is selected now (still marked on the page), or null. */
  activeSelection() {
    const s = this.lastSel; if (!s?.text) return null
    if (this.book.format === 'pdf') { const k = this.viewer?.keptSelection; return k && s.anchor?.page === k.page ? s : null }
    return this.selPop || Date.now() - (s.at || 0) < 60000 ? s : null
  }
  /** Book-only items for the right-click menu. Groups: reading · study · export. */
  bookExtras(text) {
    const sel = this.lastSel?.text === text ? this.lastSel : { text, anchor: this.viewer?.currentAnchor() }
    const anchor = sel.anchor
    const mathy = /[=^\\∑∫√±×÷≈]|\d\s*[+\-*/]\s*\d/.test(text)
    const act = this.selectionActions(sel)
    // [icon, label, run, group]
    return [
      ['merge', 'Chain of reasoning', act.reasoning, 'reading'],
      ['share2', 'Visualize the mechanics', act.mechanics, 'reading'],
      ['sparkles', 'Use in the AI panel', () => { this.ai.setContext({ kind: 'selection', text, anchor, context: sel.context || '' }); this.openPanel('ai'); this.hideSelectionPopup() }, 'reading'],
      ['quote', 'Highlight + note', async () => { const q = await saveQuote(this, { text, anchor, color: 'yellow', quiet: true }); this.viewer.clearSelection(); this.hideSelectionPopup(); openHighlightMenu(this, q, { fresh: true, full: true, focusNote: true }) }, 'study'],
      ['note', 'Add note', () => { this.notes.edit(null, { excerpt: text, anchor, label: this.labelFor(anchor) }); this.hideSelectionPopup() }, 'study'],
      ['plus', 'Add to topic', async () => {
        const image = this.viewer.cropAnchor ? await this.viewer.cropAnchor(anchor).catch(() => null) : null
        this.grab.load({ text, image, anchor, label: `${this.book.title} · ${this.labelFor(anchor)}`, source: 'selection' }); this.hideSelectionPopup()
        toast(`Added to topic — ${this.grab.items.length} item${this.grab.items.length === 1 ? '' : 's'}`)
      }, 'study'],
      ['bulb', 'Start a tutor session', () => { this.hideSelectionPopup(); openChatWindow({ book: this.book, text, context: sel.context || '', source: `“${this.book.title}” · ${this.labelFor(anchor)}`, meta: () => this.aiMeta(), onNote: (md, label) => this.floatNote(null, { body: md, label, excerpt: text, anchor }), tutor: { level: localStorage.getItem('marginalia.tutorLevel') || 'intermediate', title: text.slice(0, 60) } }) }, 'study'],
      mathy ? ['function', 'Open in Formula Lab', () => { this.hideSelectionPopup(); this.openFormulaLab(text) }, 'study'] : null,
      ['copy', 'Copy', () => { this.hideSelectionPopup(); copyText(text, 'Copied') }, 'export'],
      ['quote', 'Copy with citation', () => { this.hideSelectionPopup(); this.citeSelection(text, anchor) }, 'export'],
    ].filter(Boolean)
  }
  askWindow(sel, action = null, gpt = false) {
    this.hideSelectionPopup()
    return openChatWindow({ book: this.book, text: sel.text, context: sel.context || '', source: `“${this.book.title}” · ${this.labelFor(sel.anchor)}`, meta: () => this.aiMeta(), onNote: (md, label) => this.floatNote(null, { body: md, label, excerpt: sel.text, anchor: sel.anchor }), anchor: sel.anchor, onSource: a => this.goToAnchor(a), action, gpt })
  }

  // ------------------------------------------------------------------ 8.0 study & research tools
  openExam(source) { import('./exam.js').then(m => m.openExam(this, { source })) }
  openPodcast() { import('./podcast.js').then(m => m.openPodcast(this)) }
  async openTutor(sourceKey = 'section') {
    const { sourceText } = await import('./sources.js')
    toast('Preparing the lesson…', 2500)
    try {
      const s = await sourceText(this, sourceKey)
      openChatWindow({ book: this.book, text: s.text, source: `“${this.book.title}” · ${s.title}`, meta: () => this.aiMeta(), onNote: (md, label) => this.floatNote(null, { body: md, label }), tutor: { level: localStorage.getItem('marginalia.tutorLevel') || 'intermediate', title: s.title } })
    } catch (e) { toast(e.message) }
  }
  async openFormulaLab(text = '') {
    const { openFormulaLab } = await import('./formulalab.js')
    const t = String(text || '').trim()
    const tex = t ? (t.match(/\$\$([\s\S]+?)\$\$/)?.[1] || t.match(/\$([^$]+)\$/)?.[1] || t) : ''
    return openFormulaLab(tex ? { tex: tex.slice(0, 600), title: this.book.title, source: `${this.book.title}, ${this.locationLabel()}` } : { title: this.book.title })
  }
  async citeSelection(text, anchor) {
    const { citeData, inText, formatRef } = await import('./cite.js')
    const { copyForOffice } = await import('./clip.js')
    const d = citeData(await db.book(this.book.id))
    const page = anchor?.page != null ? (this.viewer?.labelOf?.(anchor.page) || anchor.page + 1) : null // a citation needs the number printed in the book
    const st = localStorage.getItem('marginalia.citeStyle') || 'apa'
    copyForOffice(`“${String(text).trim()}” ${inText(d, page, st === 'bibtex' ? 'apa' : st)}\n\n${formatRef(d, st === 'bibtex' ? 'apa' : st)}`)
    if (!d.year) toast('Tip: add the year & publisher once — Menu → Cite this book', 4000)
  }
  openCite() { import('./cite.js').then(m => m.openCite(this.book, { onSaved: async () => { this.book = await db.book(this.book.id) || this.book } })) }
  openCompare() { import('./compare.js').then(m => m.openCompare(this.shell, { ids: [this.book.id] })) }
  async runOcr() {
    if (this.book.format !== 'pdf') return toast('OCR is for scanned PDFs')
    const { ocrPdf, invalidateText } = await import('./ocr.js')
    const ctrl = new AbortController()
    const bar = h('div', { class: 'ocr-bar' }, icon('ocr', 16), this.ocrStatus = h('span', {}, 'Starting OCR…'), h('button', { class: 'btn small', onclick: () => ctrl.abort() }, 'Stop'))
    this.viewerWrap.append(bar)
    try {
      const cache = await ocrPdf(this.book.id, this.viewer.pdfDoc, { signal: ctrl.signal, onProgress: (d, n, p) => { this.ocrStatus.textContent = p ? `Recognising text (on this device) — page ${p} · ${d + 1}/${n}` : '' } })
      this.viewer.setOcr(cache.pages)
      await invalidateText(this.book.id)
      toast(ctrl.signal.aborted ? 'OCR stopped — the pages done so far are searchable' : `Done — ${Object.keys(cache.pages).length} scanned pages are now searchable and readable by the AI`, 5000)
    } catch (e) { toast('OCR failed: ' + e.message, 6000) } finally { bar.remove() }
  }
  async checkScanned() {
    if (this.book.format !== 'pdf' || !this.viewer?.pdfDoc) return
    const { ocrCache, looksScanned } = await import('./ocr.js')
    const cache = await ocrCache(this.book.id)
    this.viewer.setOcr(cache.pages)
    const done = Object.keys(cache.pages).length
    if (done >= this.viewer.pageCount * 0.8 || localStorage.getItem('marginalia.ocrSkip.' + this.book.id)) return
    if (!(await looksScanned(this.viewer.pdfDoc))) return
    const tip = h('div', { class: 'whatsnew ocr-tip' }, icon('scan', 16),
      h('span', {}, h('b', {}, 'Scanned PDF: '), done ? `${done} pages recognised so far. ` : 'its pages are pictures, so search and AI cannot read them yet. '),
      h('button', { class: 'btn small primary', onclick: () => { tip.remove(); this.runOcr() } }, done ? 'Continue OCR' : 'Make it searchable (OCR)'),
      h('button', { class: 'icon-btn', title: 'Not now', onclick: () => { tip.remove(); localStorage.setItem('marginalia.ocrSkip.' + this.book.id, '1') } }, icon('x', 16)))
    this.viewerWrap.append(tip)
  }

  async openNotebook(noteId) {
    document.querySelector('.notebook.overlay')?.remove()
    if (this.nbWin?.isOpen()) { this.nbWin.close() }
    let fw = null
    const nb = new Notebook({ shell: this.shell, app: this, bookId: this.book.id, noteId, overlay: true,
      onFloat: () => {
        nb.el.classList.remove('overlay'); nb.el.classList.add('in-float')
        fw = this.nbWin = floatWin({ title: 'Notebook', iconName: 'note', body: nb.el, cls: 'nb-win', key: 'notebook', width: Math.min(1100, innerWidth - 80), height: Math.min(760, innerHeight - 60), onClose: () => nb.close(),
          tools: [h('button', { class: 'fw-btn', title: 'Back to full screen (stop floating)', onclick: () => { nb.floating = false; localStorage.setItem('marginalia.nbFloat', '0'); const id = nb.current?.id; nb.close().then(() => this.openNotebook(id)) } }, icon('monitor', 15))] })
        nb.floating = true; nb.drawTop?.()
      },
      onClose: () => { if (fw?.isOpen()) { const w = fw; fw = null; w.close() } nb.el.remove(); if (this.panelName === 'notes' && this.el.classList.contains('panel-open')) this.notes.render() } })
    await nb.init()
    document.body.append(nb.el)
    if (localStorage.getItem('marginalia.nbFloat') === '1') nb.opts.onFloat()
  }

  // ------------------------------------------------------------------ bookmarks, go-to, words, commands
  updateBookmarkState() {
    const on = !!this.bookmarks.current()
    this.bmBtn?.classList.toggle('active', on)
    if (this.ribbon) this.ribbon.hidden = !on
  }
  async saveWord(word, definition, context, anchor) {
    try { return await saveWord({ word, definition, context, book: this.book, anchor }) } catch (e) { console.warn(e) }
  }
  commands(q = '') {
    const c = []
    const ai = (a, scope, label) => ({ label, group: 'AI', icon: ACTIONS[a]?.icon, run: () => { this.ai.scope = scope; this.ai.run(a, { scope }) } })
    if (/^\d+%?$/.test(q)) c.push({ always: true, label: this.book.format === 'pdf' && !q.endsWith('%') ? `Go to PDF page ${q}` : `Go to ${parseInt(q)}%`, icon: 'chevR',
      run: () => this.jump(() => this.book.format === 'pdf' && !q.endsWith('%') ? this.viewer.goToPage(+q) : this.viewer.goToFraction(parseInt(q) / 100)) })
    if (q.length <= 8 && this.viewer?.hasLabels) for (const i of this.viewer.pagesWithLabel(q).slice(0, 4)) c.push({ always: true, label: `Go to ${this.viewer.pageName(i)}`, icon: 'chevR', run: () => this.jump(() => this.viewer.goTo({ page: i })) })
    if (q.startsWith('?') && q.length > 2) c.push({ always: true, label: `Ask AI: ${q.slice(1).trim()}`, icon: 'sparkles', run: () => { this.openPanel('ai'); this.ai.ask(q.slice(1).trim()) } })
    else if (q.length > 2 && !/^\d/.test(q)) c.push({ fallback: true, label: `Search in book: “${q}”`, icon: 'search', run: () => { this.openPanel('search'); this.searchInput.value = q; this.searchInput.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' })) } })
    const live = this.activeSelection()
    if (live) { // the passage marked on the page: the same handlers as its own menu
      const a = this.selectionActions(live)
      for (const [ic, l, run] of [['sparkles', 'Explain the selection', a.explain], ['globe', 'Translate the selection', a.translate], ['quote', 'Highlight the selection', a.highlight], ['message', 'Chat about the selection', a.chat]]) c.push({ label: l, group: 'Selection', icon: ic, run })
      for (const [ic, l, run] of this.bookExtras(live.text)) c.push({ label: l, group: 'Selection', icon: ic, run })
    }
    // 8.4: one result per action, run on the current source; type a scope word to pick another one directly
    const ql = q.toLowerCase()
    const typed = /\b(chapter|section|bölüm|kısım)\b/.test(ql) ? 'section' : /\b(whole|book|entire|kitap|tüm|bütün)\b/.test(ql) ? 'document' : /\b(page|sayfa)\b/.test(ql) ? 'page' : null
    const SN = { page: 'page', section: 'chapter', document: 'whole book' }
    for (const [a] of Object.entries(ACTIONS)) {
      if (['graph', 'ocr', 'define', 'translate', 'search'].includes(a)) continue
      if (typed) c.push(ai(a, typed, `${ACTIONS[a].label} — ${SN[typed]}`))
      else {
        const cur = this.ai.context ? 'lasso' : (this.ai.scope || 'page')
        c.push({ label: ACTIONS[a].label, group: 'AI · ' + this.ai.sourceLabel(cur).split(' · ')[0], icon: ACTIONS[a]?.icon, keywords: 'page chapter book sayfa bölüm kitap', run: () => { this.openPanel('ai'); this.ai.run(a, { scope: cur }) } })
      }
    }
    c.push(ai('translate', 'page', `Translate page → ${settings.targetLanguage}`), { label: 'Live bilingual translation', group: 'AI', icon: 'translate', run: () => this.openPanel('translate') },
      { label: 'Analyze graph on this page', group: 'AI', icon: 'chart', run: () => this.ai.run('graph', { scope: 'page' }) },
      { label: 'Transcribe page (OCR)', group: 'AI', icon: 'scan', run: () => this.ai.run('ocr', { scope: 'page' }) },
      { label: 'Page → LaTeX (for OneNote)', group: 'Math', icon: 'sigma', run: () => this.ai.run('latex', { scope: 'page' }) },
      { label: 'Section → LaTeX (for OneNote)', group: 'Math', icon: 'sigma', run: () => this.ai.run('latex', { scope: 'section' }) },
      { label: 'Explain math on this page', group: 'Math', icon: 'sigma', run: () => this.ai.run('mathexplain', { scope: 'page' }) },
      { label: 'Explain my underlines one by one', group: 'Study', icon: 'sparkles', run: () => this.explainQuotes() },
      { label: 'Toggle math mode', keys: 'M', group: 'Math', icon: 'sigma', run: () => this.toggleMath() },
      { label: 'AI key…', group: 'AI', icon: 'key', run: () => openKeyModal() })
    c.push(
      { label: 'Select a range: from here to there', icon: 'range', run: () => this.startRange() },
      { label: 'Lasso tool', keys: 'L', icon: 'lasso', run: () => this.toggleLasso() },
      { label: 'Grab an area (Image → Text, symbols, formula breakdown…)', keys: 'S', icon: 'crop', run: () => this.toggleSnip(true) },
      { label: 'Open Grab panel', group: 'Panel', icon: 'crop', run: () => this.openPanel('grab') },
      { label: 'Pick pages & chapters (copy / OneNote / ask AI)', keys: 'P', icon: 'cards', run: () => openPagePicker(this) },
      { label: 'Quick guide — what every tool does', icon: 'help', run: () => this.openGuide() },
      window.marginaliaDesktop?.screenSnip ? { label: 'Grab from screen (any app)', keys: 'Ctrl+Shift+Space', icon: 'monitor', run: () => window.marginaliaDesktop.screenSnip() } : null,
      { label: 'Bookmark this page', keys: 'B', icon: 'bookmark', run: () => this.bookmarks.toggle() },
      { label: 'Read aloud', keys: 'R', icon: 'headphones', run: () => this.tts.open() },
      { label: 'Exam mode — test me on this chapter', group: 'Study', icon: 'award', run: () => this.openExam('section') },
      { label: 'Socratic tutor — teach me this chapter', group: 'Study', icon: 'bulb', run: () => this.openTutor('section') },
      { label: 'Chapter podcast', group: 'Study', icon: 'podcast', run: () => this.openPodcast() },
      { label: 'Formula lab', group: 'Research', icon: 'function', run: () => this.openFormulaLab() },
      { label: 'Compare with other books', group: 'Research', icon: 'columns', run: () => this.openCompare() },
      { label: 'Cite this book (APA / MLA / Chicago / BibTeX)', group: 'Research', icon: 'quote', run: () => this.openCite() },
      this.book.format === 'pdf' ? { label: 'Make searchable (OCR)', group: 'Research', icon: 'ocr', run: () => this.runOcr() } : null,
      { label: 'Save workspace…', group: 'Workspace', icon: 'layout', run: () => import('./workspace.js').then(m => m.saveWorkspace(this.shell)) },
      { label: 'Workspaces…', group: 'Workspace', icon: 'layout', run: () => import('./workspace.js').then(m => m.workspacesMenu(this.shell)) },
      { label: 'New note', keys: 'N', icon: 'note', run: () => this.notes.edit() },
      { label: 'Open notebook', icon: 'note', run: () => this.openNotebook() },
      { label: 'Go to page…', keys: 'G', icon: 'chevR', run: () => this.goToPrompt() },
      { label: 'Full screen', keys: 'F', icon: 'maximize', run: () => this.shell.toggleFullscreen() },
      { label: 'Focus mode (hide bars)', icon: 'eye', run: () => this.el.classList.toggle('immersive') },
      ...Object.entries(THEMES).map(([k, t]) => ({ label: `Theme: ${t.name}`, group: 'Look', icon: 'sun', run: () => { settings.theme = k } })),
      { label: 'Bigger text', group: 'Look', icon: 'type', run: () => this.book.format === 'pdf' ? this.viewer.setZoom(this.viewer.zoom * 1.15) : this.bumpFont(1) },
      { label: 'Smaller text', group: 'Look', icon: 'type', run: () => this.book.format === 'pdf' ? this.viewer.setZoom(this.viewer.zoom / 1.15) : this.bumpFont(-1) },
      ...['notes', 'quotes', 'bookmarks', 'toc', 'search', 'translate'].map(p => ({ label: `Open ${p === 'toc' ? 'contents' : p}`, group: 'Panel', icon: 'menu', run: () => this.openPanel(p) })),
      { label: 'Export quotes & notes (Markdown)', icon: 'download', run: () => this.exportMarkdown() },
      { label: 'Mark book as finished', icon: 'check', run: async () => { await db.patchBook(this.book.id, { status: 'finished' }); toast('Marked as finished') } },
      { label: 'Back to library', icon: 'back', run: () => this.shell.showLibrary() })
    for (const t of (this.viewer?.toc || []).flatMap(function f(x) { return [x, ...(x.subitems || []).flatMap(f)] }).slice(0, 200))
      c.push({ label: t.label, group: 'Chapter', icon: 'toc', run: () => this.jump(() => this.viewer.goTo(t.target)) })
    return c.filter(Boolean)
  }

  // ------------------------------------------------------------------ navigation helpers
  /** 8.9.2 OneNote: Ask my notes, with this book's passages too. */
  askNotesAndBook() {
    const input = h('input', { class: 'input', placeholder: 'Ask your notes and this book…' })
    const out = h('div', { class: 'on-answer' })
    const go = async () => {
      const q = input.value.trim(); if (!q) return
      out.replaceChildren(h('div', { class: 'muted small' }, 'Searching your notes and the book…'))
      try { const V = await import('../onenote/view.js'); await V.askMyNotes(this.shell, q, out, { bookId: this.book.id, viewer: this.viewer, openPage: p => V.openPageInMarginalia(this.shell, p) }) } catch (e) { out.replaceChildren(h('div', { class: 'err small' }, e.message)) }
    }
    input.addEventListener('keydown', e => { if (e.key === 'Enter') go() })
    modal({ title: 'Ask my notes + this book', wide: true, body: h('div', { class: 'on-ask' }, h('div', { class: 'row' }, input, h('button', { class: 'btn primary', onclick: go }, 'Ask')), out) })
    setTimeout(() => input.focus(), 50)
  }

  locationLabel() { return [this.lastInfo.section, this.lastInfo.label].filter(Boolean).join(' · ') }
  async refreshHighlights() { this.viewer?.setHighlights(await db.quotes(this.book.id)) }
  openSettings(tab) { this.shell.openSettings(tab) }

  async exportMarkdown() {
    const [quotes, notes] = await Promise.all([db.quotes(this.book.id), db.notes(this.book.id)])
    let md = `# ${this.book.title}\n${this.book.author ? `*${this.book.author}*\n` : ''}\n`
    if (quotes.length) md += `## Quotes\n\n` + quotes.map(q => `> ${q.text.replace(/\n/g, '\n> ')}\n\n— ${q.label || ''}${q.note ? `\n\n${q.note}` : ''}\n`).join('\n') + '\n'
    if (notes.length) md += `## Notes\n\n` + notes.map(n => `${n.title ? `### ${n.title}\n\n` : ''}${n.excerpt ? `> ${n.excerpt.replace(/\n/g, '\n> ')}\n\n` : ''}${noteToMarkdown(n, { forExport: true })}\n\n*${n.label || ''}*\n`).join('\n---\n\n')
    await saveTextFile(`${this.book.title.replace(/[\\/:*?"<>|]+/g, '_').slice(0, 80)} – notes.md`, md)
  }

  // ------------------------------------------------------------------ 8.5: translate & clear
  /** This page → Turkish (or the chosen target), in the AI panel. */
  translatePage() { this.ai.run('translate', { scope: 'page', pair: [null, docTarget()] }) }
  /** Translate a text (selection, grab) in the AI panel. */
  translateText({ text, anchor, image = null, context = '' }, pair = [null, docTarget()]) {
    this.ai.setContext({ kind: 'selection', text, image, anchor, context })
    this.ai.run('translate', { scope: 'lasso', pair })
  }
  /** One button clears what is selected now and what was selected before (grabs) — highlights and notes are never touched. */
  clearSelections() {
    const snap = { items: this.grab.items.slice(), ctx: this.ai.context, picked: this.picked, scope: this.ai.scope }
    this.hideSelectionPopup(); this.hideLassoSheet()
    this.viewer?.clearSelection?.()
    try { document.getSelection()?.removeAllRanges() } catch {}
    if (this.lasso.active) this.toggleLasso(false); else this.lasso.clear()
    if (this.snipper?.active) this.toggleSnip(false)
    document.querySelector('.ctx-menu')?.remove()
    this.picked = null
    this.pagesBtn?.classList.remove('active')
    if (this.ai.context) this.ai.setContext(null)
    if (this.ai.scope === 'pages') this.ai.setScope?.('page')
    this.grab.clearItems()
    const n = snap.items.length
    toast(n ? `Cleared — ${n} grab${n === 1 ? '' : 's'} and the selection` : 'Selection cleared', 6000, (n || snap.ctx || snap.picked) ? { label: 'Undo', run: () => {
      this.grab.restoreItems(snap.items)
      if (snap.picked) { this.picked = snap.picked; this.ai.setPicked(snap.picked); this.pagesBtn?.classList.add('active') }
      if (snap.ctx) this.ai.setContext(snap.ctx)
      toast('Restored')
    } } : undefined)
  }

  // ------------------------------------------------------------------ selection popup
  showSelectionPopup(sel) {
    this.hideSelectionPopup()
    if (this.lasso.active) return
    const { text, anchor, rect } = sel
    document.querySelector('#toast.show:not(:has(.toast-act))')?.classList.remove('show') // a message must not sit on the menu
    const words = text.split(/\s+/).length
    const result = h('div', { class: 'pop-result', hidden: true })
    let runCtrl = null
    const runQuick = async (action, force) => {
      result.hidden = false
      result.innerHTML = '<div class="muted small">…</div>'
      if (action === 'define' && !force) {
        const hit = await cachedDefinition(text, this.book.id)
        if (hit?.definition) {
          result.innerHTML = renderMarkdown(hit.definition)
          result.append(h('div', { class: 'row end' }, h('span', { class: 'saved-tag' }, 'in your vocabulary'), h('button', { class: 'link small', onclick: () => runQuick('define', true) }, 'Define again in this context')))
          return
        }
      }
      runCtrl?.abort(); const ctrl = runCtrl = new AbortController(); pop._run = ctrl
      try {
        const prompt = action === 'define' ? actionPrompt('define', null, text, contextSentence(text, sel)) : actionPrompt('translate', 'selection', text, translateExtra())
        const out = await chat([{ role: 'user', content: prompt }], { system: systemPrompt(this.book), model: settings.fastModel, maxTokens: action === 'translate' ? Math.min(6000, 600 + text.length * 2) : 900, signal: ctrl.signal,
          onDelta: t => { if (ctrl === runCtrl) result.innerHTML = renderMarkdown(t) } })
        if (ctrl !== runCtrl) return
        result.innerHTML = renderMarkdown(out)
        if (action === 'define') {
          // 8.4: say where it went — or let you save it when auto-save is off
          const tag = h('div', { class: 'row end def-save' })
          const saved = () => tag.replaceChildren(h('span', { class: 'saved-tag' }, '✓ Saved to Vocabulary'), h('button', { class: 'link small', onclick: () => { this.hideSelectionPopup(); this.shell.showWords() } }, 'Open'))
          if (settings.saveWords) { await this.saveWord(text, out, contextSentence(text, sel), anchor); saved() }
          else tag.replaceChildren(h('button', { class: 'btn small', onclick: async () => { await this.saveWord(text, out, contextSentence(text, sel), anchor); saved() } }, icon('plus', 13), ' Save to Vocabulary'))
          result.append(tag)
        }
      } catch (e) { if (e.name !== 'AbortError') result.innerHTML = `<span class="err">${e.message}</span>` }
    }
    const mathPanel = async action => {
      const image = this.viewer.cropAnchor ? await this.viewer.cropAnchor(anchor).catch(() => null) : null
      this.ai.setContext({ kind: 'selection', text, image, anchor, context: contextSentence(text, sel) })
      this.ai.run(action, { scope: 'lasso' }); this.hideSelectionPopup()
    }
    this.underlineSelection = async () => { await saveQuote(this, { text, anchor, style: 'underline', color: 'blue' }); this.viewer.clearSelection(); this.hideSelectionPopup() }
    const toPanel = action => { this.ai.setContext({ kind: 'selection', text, image: null, anchor, context: contextSentence(text, sel) }); this.ai.run(action, { scope: 'lasso' }); this.hideSelectionPopup() }
    // translation pairs: you pick the direction, then it translates the whole selection (words or full sentences)
    const pairChips = h('div', { class: 'tr-pairs' }, TRANSLATE_PAIRS.map(p => h('button', { class: 'pill tr-pair' + (p === currentPair() ? ' on' : ''), onclick: e => {
      settings.translatePair = p.join('>'); e.currentTarget.parentElement.querySelectorAll('.tr-pair').forEach(b => b.classList.toggle('on', b === e.currentTarget)); runQuick('translate') } }, pairLabel(p))))
    const langSel = pairChips
    // 8.1.1: selecting text never runs anything by itself — it only opens this short menu:
    // Ask AI · Highlight · Translate · Define · ⋯ More (= the full long menu) · × (top-right)
    const more = () => {
      const r = pop.getBoundingClientRect()
      this.hideSelectionPopup()
      // 8.3: open beside the selection (right, else left) so the passage stays readable
      const MW = 300, room = innerWidth - rect.right - 16
      const x = innerWidth < 640 ? 8 : room >= MW ? rect.right + 12 : rect.left - MW - 12 >= 8 ? rect.left - MW - 12 : r.left
      const y = innerWidth < 640 ? Math.max(8, r.top - 420) : Math.max(56, rect.top - 60)
      let dockBelow = null
      if (innerWidth < 640) { // phone: the passage moves to the upper part and the menu takes the space under it
        const sc = this.book.format === 'pdf' ? this.viewer.element : null, want = innerHeight * 0.3
        if (sc && rect.bottom > want) { const t0 = sc.scrollTop; sc.scrollTop += rect.bottom - want; dockBelow = rect.bottom - (sc.scrollTop - t0) } else dockBelow = rect.bottom
      }
      showContextMenu({ x, y, text, context: contextSentence(text, sel), extras: this.bookExtras(text), dockBelow })
    }
    const quick = action => { pop.classList.toggle('translating', action === 'translate'); runQuick(action) }
    const tile = (cls, ic, label, title, fn) => h('button', { class: 'pill sp-t ' + cls, title, onclick: fn }, ic, h('span', { class: 'lbl' }, label))
    const oneWord = words <= 2 && text.length < 40
    // 8.14: the four things people do first, each with one tap; then chat and ask; the rest is under More, by name
    const act = this.selectionActions(sel)
    const compactBar = h('div', { class: 'sp-compact' + (oneWord ? ' word' : ' passage') },
      tile('sp-explain', icon('sparkles', 16), 'Explain', 'Explain this passage in the AI panel, step by step', act.explain),
      tile('sp-tr', icon('globe', 16), 'Translate', 'Translate at once — the language pair can be changed below', () => { pop.classList.add('translating'); quick('translate') }),
      tile('sp-hl', h('i', { class: 'hl-dot' }), 'Highlight', 'Highlight in yellow — tap the highlight later for colours and a note', act.highlight),
      oneWord ? tile('sp-def', icon('book', 16), 'Define', 'Define in this context (saved to your vocabulary)', () => quick('define')) : null,
      tile('sp-chat', icon('message', 16), 'Chat', 'Chat about this passage, ChatGPT style', act.chat),
      tile('sp-ask', icon('help', 16), 'Ask AI', 'Ask AI in a window — keep the conversation going', act.ask),
      tile('sp-more', icon('more', 16), 'More', 'Everything else, by name: reasoning, mechanics, notes, flashcards, copy, cite…', more))
    const xBtn = h('button', { class: 'icon-btn sp-x', title: 'Close', onclick: () => { this.hideSelectionPopup(); this.viewer?.clearSelection?.() } }, icon('x', 14))
    const pop = h('div', { class: 'sel-popup compact', onpointerdown: e => e.stopPropagation() },
      xBtn, compactBar,
      h('button', { class: 'icon-btn sp-close', title: 'Close', onclick: () => { this.hideSelectionPopup(); this.viewer?.clearSelection?.() } }, icon('x', 16)),
      h('div', { class: 'sp-rows' },
        h('div', { class: 'sp-row' }, h('span', { class: 'sp-label' }, 'Save'),
          h('div', { class: 'color-dots' }, QUOTE_COLORS.map(c => h('button', { class: `swatch sw-${c}`, title: `Highlight & save as quote (${c})`, onclick: async () => { const q = await saveQuote(this, { text, anchor, color: c, quiet: true }); this.viewer.clearSelection(); this.hideSelectionPopup(); openHighlightMenu(this, q, { fresh: true }) } }))),
          h('button', { class: 'pill', title: 'Underline (U) — later: Highlights → Explain one by one', onclick: async () => { const q = await saveQuote(this, { text, anchor, style: 'underline', color: 'blue', quiet: true }); this.viewer.clearSelection(); this.hideSelectionPopup(); openHighlightMenu(this, q, { fresh: true }) } }, h('u', {}, 'U'), 'Underline'),
          h('button', { class: 'pill', onclick: () => { this.notes.edit(null, { excerpt: text, anchor, label: this.labelFor(anchor) }); this.hideSelectionPopup() } }, icon('note', 15), 'Note'),
          h('button', { class: 'pill', title: 'Copy text', onclick: () => { copyText(text, 'Text copied'); this.hideSelectionPopup() } }, icon('copy', 15), 'Copy')),
        h('div', { class: 'sp-row' }, h('span', { class: 'sp-label' }, 'AI'),
          h('button', { class: 'pill primary', onclick: () => toPanel('explain') }, icon('sparkles', 15), 'Explain'),
          words <= 6 ? h('button', { class: 'pill', onclick: () => runQuick('define') }, icon('book', 15), 'Define') : null,
          h('button', { class: 'pill', onclick: () => { this.hideSelectionPopup(); this.translateText({ text, anchor, context: contextSentence(text, sel) }, currentPair()) } }, icon('globe', 15), 'Translate'),
          h('button', { class: 'pill', onclick: () => toPanel('search') }, icon('search', 15), 'Research'),
          h('button', { class: 'pill', title: 'Visualize the mechanics — what drives what, as a picture', onclick: () => toPanel('mechanics') }, icon('share2', 15), 'Mechanics'),
          h('button', { class: 'pill', title: 'Chain of reasoning — how the conclusion was reached, step by step, with the numbers', onclick: () => toPanel('reasoning') }, icon('merge', 15), 'Chain of reasoning'),
          h('button', { class: 'pill', title: 'Ask in a window — keep the conversation going (or right-click the selection)', onclick: () => this.askWindow(sel) }, icon('message', 15), 'Ask…'),
          h('button', { class: 'pill', title: 'Add this text to your topic (with your other grabs)', onclick: async () => {
            const image = this.viewer.cropAnchor ? await this.viewer.cropAnchor(anchor).catch(() => null) : null
            this.grab.load({ text, image, anchor, label: `${this.book.title} · ${this.labelFor(anchor)}`, source: 'selection' }); this.viewer.clearSelection(); this.hideSelectionPopup()
            toast(`Added to topic — ${this.grab.items.length} grab${this.grab.items.length === 1 ? '' : 's'}`)
          } }, icon('plus', 15), 'Add to topic')),
        this.book.mathMode ? h('div', { class: 'sp-row' }, h('span', { class: 'sp-label' }, 'Math'),
          h('button', { class: 'pill', onclick: () => mathPanel('latex') }, icon('sigma', 15), '→ LaTeX (OneNote)'),
          h('button', { class: 'pill', onclick: () => mathPanel('mathexplain') }, icon('sigma', 15), 'Explain math'),
          h('button', { class: 'pill', title: 'Take the formulas apart, ways to remember them, then a recall drill', onclick: () => mathPanel('memorize') }, icon('bulb', 15), 'Memorize')) : null,
        this.book.litMode ? h('div', { class: 'sp-row' }, h('span', { class: 'sp-label' }, this.book.litKind === 'philosophy' ? 'Philosophy' : 'Literary'),
          ...(this.book.litKind === 'philosophy'
            ? [['argmap', 'Argument map'], ['concepts', 'Concepts'], ['objections', 'Objections'], ['plainphil', 'Plain words']]
            : [['closereading', 'Close reading'], ['symbolism', 'Symbols'], ['allusions', 'Allusions'], ['oldwords', 'Rare words']]).map(([a, l]) =>
            h('button', { class: 'pill', onclick: () => toPanel(a) }, l))) : null),
      h('div', { class: 'pop-lang' }, h('span', { class: 'muted small' }, 'Translate'), langSel),
      result)
    layer(pop, () => { this.hideSelectionPopup(); this.viewer?.clearSelection?.() })
    this.el.append(pop)
    this.#place(pop, rect)
    pop._at = { top: this.viewer?.element?.scrollTop, zoom: this.viewer?.zoom }
    this.selPop = pop
    // 8.0.2: a tap anywhere outside the menu closes it (phones keep the selection, so it never closed by itself)
    const ctrl = new AbortController(); pop._ctrl = ctrl
    setTimeout(() => document.addEventListener('pointerdown', e => { if (this.selPop === pop && !pop.contains(e.target)) this.hideSelectionPopup() }, { capture: true, signal: ctrl.signal }), 350)
  }
  /** Long-press (phone) or right-click on a book selection: show the short menu, never the long one. */
  bookContextMenu(text) {
    // 8.1.2: NEVER the long menu here. On Android the long-press fires before the selection event,
    // so wait for it; the short menu comes from the selection itself (More opens the long one).
    if (this.selPop) return
    const norm = s => String(s || '').replace(/\s+/g, '') // the same passage, however the spaces were read
    clearTimeout(this._ctxT)
    this._ctxT = setTimeout(() => { if (!this.selPop && this.lastSel?.rect && norm(this.lastSel.text) === norm(text)) this.showSelectionPopup(this.lastSel) }, 450)
  }
  hideSelectionPopup() { this.selPop?._ctrl?.abort(); this.selPop?._run?.abort(); this.selPop?.remove(); this.selPop = null; this.underlineSelection = null }

  #place(pop, rect) {
    const W = innerWidth, H = innerHeight
    if (W < 640) { pop.classList.add('docked'); return }
    const compact = pop.classList.contains('compact')
    const pw = compact ? Math.min(W - 16, pop.offsetWidth || 320) : Math.min(440, W - 16)
    pop.style.width = compact ? 'auto' : pw + 'px'
    const left = Math.max(8, Math.min(W - pw - 8, rect.left + rect.width / 2 - pw / 2))
    // 8.3: never cover the selected lines or the next line. Prefer ABOVE the selection and grow upwards
    // (answers stay clear of the text below); go below only when there is no room above.
    const roomAbove = rect.top - 64, roomBelow = H - rect.bottom - 16
    const above = roomAbove >= Math.min(pop.offsetHeight || 60, 260) || roomAbove > roomBelow
    pop.classList.toggle('above', above)
    if (above) Object.assign(pop.style, { left: left + 'px', top: 'auto', bottom: Math.max(8, H - rect.top + 8) + 'px', maxHeight: Math.max(120, rect.top - 60) + 'px' })
    else Object.assign(pop.style, { left: left + 'px', bottom: 'auto', top: Math.min(H - 80, rect.bottom + 8) + 'px', maxHeight: Math.max(120, H - rect.bottom - 24) + 'px' })
  }

  // ------------------------------------------------------------------ lasso
  toggleSnip(on) {
    if (on === false || (on == null && this.snipper.active)) { this.quickOCR = false; this.ocrBtn?.classList.remove('active') }
    if (on !== false && this.lasso.active) this.toggleLasso(false)
    const active = this.snipper.toggle(on)
    this.snipBtn.classList.toggle('active', active)
    this.selectBtn?.classList.toggle('active', active || this.lasso.active)
    this.el.classList.toggle('snip-mode', active)
    if (active) { this.hideSelectionPopup(); this.viewer?.clearSelection?.() }
    return active
  }
  async #onGrab(bb, pts) {
    this.snipBtn.classList.remove('active'); this.selectBtn?.classList.remove('active'); this.el.classList.remove('snip-mode')
    this.hideSelectionPopup(); this.hideLassoSheet()
    let cap
    try { cap = await this.viewer.captureRegion(bb, pts) } catch (e) { console.error(e); return toast('Could not capture that area') }
    this.viewer?.clearSelection?.()
    if (!cap?.image && !cap?.text) return toast('Nothing captured there — try a bigger area')
    cap = { ...cap, label: `${this.book.title} · ${this.labelFor(cap.anchor)}`, source: 'book' }
    if (this.quickOCR) { this.quickOCR = false; this.ocrBtn.classList.remove('active'); return this.#imageToText(cap, bb) }
    // 8.8.6: desktop — straight into the side panel (Topic) instead of a menu in the middle of the page
    if (settings.grabOpens !== 'popup' && (innerWidth >= 900 || this.panelLayout === 'side')) {
      this.grab.load(cap); this.openPanel('grab')
      const n = this.grab.items.length
      toast(n > 1 ? `Added — your topic has ${n} grabs` : 'Grabbed — pick a tool on the right', 2200)
      return
    }
    this.#grabSheet(cap, bb)
  }
  /** Image → Text: one drag, and the area comes back as text with real equations, ready to paste. */
  startImageToText() {
    this.quickOCR = true
    this.ocrBtn.classList.add('active')
    this.toggleSnip(true)
    toast('Drag a box over the text or formula', 2500)
  }
  async #imageToText(cap, bb) {
    this.hideLassoSheet()
    const body = h('div', { class: 'md ocr-body' }, h('span', { class: 'snip-status' }, h('span', { class: 'dots' }), 'Reading the image…'))
    let md = ''
    const foot = h('div', { class: 'ocr-foot', hidden: true },
      oneNoteButton(() => md, { primary: true }),
      h('button', { class: 'btn small', title: 'Plain text with $LaTeX$', onclick: () => copyText(stripImages(md), 'Copied as text + LaTeX') }, 'Copy text'),
      cap.image ? h('button', { class: 'btn small', onclick: () => copyImageData(cap.image) }, 'Copy image') : null,
      h('button', { class: 'btn small', title: 'Keep this grab in your topic for more AI buttons and questions', onclick: () => { this.grab.load(cap); this.hideLassoSheet(); this.openPanel('grab') } }, icon('plus', 14), ' Topic'))
    const sheet = h('div', { class: 'lasso-sheet ocr-sheet', onpointerdown: e => e.stopPropagation() },
      h('div', { class: 'ocr-head' }, icon('ocr', 16), h('b', {}, 'Image → Text'), h('div', { class: 'spacer' }),
        h('button', { class: 'icon-btn', title: 'Close', onclick: () => { ctrl.abort(); this.hideLassoSheet() } }, icon('x', 16))),
      body, foot)
    const ctrl = new AbortController()
    layer(sheet, () => { this.hideLassoSheet(); this.lasso.clear() })
    this.el.append(sheet)
    this.#place(sheet, bb)
    this.lassoSheet = sheet
    if (!hasKey()) { body.replaceChildren(h('p', {}, 'Add your API key first (key button, top right).')); return }
    try {
      const { chat } = await import('../ai/client.js')
      const content = [...(cap.image ? [{ type: 'image', dataURL: cap.image }] : []), { type: 'text', text: cap.image ? snipPrompt('img2text', cap.text || '') : `Format this text as clean Markdown, all mathematics in LaTeX ($…$ / $$…$$). Output only the text.\n\n${cap.text}` }]
      md = await chat([{ role: 'user', content }], { system: snipSystem({ title: this.book.title, author: this.book.author }, 'Auto'), model: settings.model, maxTokens: 8000, signal: ctrl.signal,
        onDelta: t => { md = t; body.innerHTML = renderMarkdown(figurePreview(t)) } })
      if (hasFigures(md)) { body.innerHTML = renderMarkdown(figurePreview(md)); md = await insertFigures(md, [cap.image]) }
      body.innerHTML = renderMarkdown(md)
      foot.hidden = false
      this.#place(sheet, bb)
      if (settings.snipAutoCopy !== false) copyForOneNote(md)
    } catch (e) { if (e.name !== 'AbortError') body.innerHTML = renderMarkdown(`**Error:** ${e.message}`) }
  }

  /** Lasso-style quick menu right next to a grabbed area. */
  #grabSheet(cap, bb) {
    this.hideLassoSheet()
    this.grab.load(cap)
    const n = this.grab.items.length
    const run = id => () => { this.hideLassoSheet(); this.openPanel('grab'); this.grab.run(id) }
    const pill = (id, ic, label, primary) => h('button', { class: 'pill' + (primary ? ' primary' : ''), onclick: run(id) }, icon(ic, 15), label)
    const sheet = h('div', { class: 'lasso-sheet grab-sheet', onpointerdown: e => e.stopPropagation() },
      h('div', { class: 'grab-prev' }, cap.image ? h('img', { src: cap.image, alt: '' }) : null,
        h('button', { class: 'btn small', onclick: () => { this.hideLassoSheet(); this.toggleSnip(true) } }, icon('plus', 14), ' Add another area'),
        h('button', { class: 'btn small', title: 'Take this area back out of the topic', onclick: () => { const last = this.grab.items.at(-1); if (last) this.grab.remove(last.id); this.hideLassoSheet() } }, icon('trash', 14), ' Remove')),
      h('div', { class: 'grab-added' }, icon('check', 14), n > 1 ? `Added — your topic has ${n} grabs. Buttons use all of them.` : 'Grabbed. Grab more and they join the same topic.'),
      h('div', { class: 'sp-rows' },
        h('div', { class: 'sp-row grab-tr' },
          h('button', { class: 'pill primary', title: 'Translate this area in the AI panel (technical terms keep the original in parentheses)', onclick: () => {
            this.hideLassoSheet()
            if ((cap.text || '').replace(/\s+/g, '').length > 12) this.translateText({ text: cap.text, anchor: cap.anchor, image: cap.image })
            else { this.openPanel('grab'); this.grab.run('translate') } // a picture of text: read and translated from the image
          } }, icon('globe', 15), `Translate → ${({ Turkish: 'TR', English: 'EN', French: 'FR', Italian: 'IT', Spanish: 'ES' })[docTarget()] || docTarget()}`),
          h('button', { class: 'pill', onclick: () => { this.hideLassoSheet(); this.openPanel('grab'); setTimeout(() => this.grab.input.focus(), 50) } }, icon('message', 15), 'Ask AI'),
          pill('explain', 'sparkles', 'Explain')),
        h('div', { class: 'sp-row' }, h('span', { class: 'sp-label' }, 'AI'),
          pill('img2text', 'ocr', n > 1 ? `Image → Text (${n})` : 'Image → Text'), pill('purpose', 'target', 'What is this?'), pill('intuition', 'eye', 'Intuition')),
        h('details', { class: 'sp-more' }, h('summary', {}, 'More AI buttons'),
          h('div', { class: 'sp-row' },
            pill('symbols', 'omega', 'Symbols'), pill('logic', 'layers', 'Formula logic'), pill('decompose', 'layers', 'Formula breakdown'), pill('narrate', 'message', 'Formula explainer'),
            pill('example', 'calc', 'Worked example'), pill('simplify', 'feather', 'Simplify'), pill('compare', 'cards', 'Compare (vs)'),
            pill('application', 'check', 'In practice'), pill('diagram', 'image', 'Draw diagram'), pill('graph', 'chart', 'Graph / table'), pill('translate', 'globe', 'Translate'),
            h('button', { class: 'pill', title: 'All tools, Combine, language', onclick: () => { this.hideLassoSheet(); this.openPanel('grab') } }, icon('crop', 15), 'Open Topic panel'))),
        h('div', { class: 'sp-row' }, h('span', { class: 'sp-label' }, 'Save'),
          cap.text ? h('button', { class: 'pill', onclick: async () => { await saveQuote(this, { text: cap.text, anchor: cap.anchor, image: cap.image }); this.hideLassoSheet() } }, icon('quote', 15), 'Quote') : null,
          h('button', { class: 'pill', onclick: () => { this.notes.edit(null, { excerpt: cap.text, image: cap.image, anchor: cap.anchor, label: this.labelFor(cap.anchor) }); this.hideLassoSheet() } }, icon('note', 15), 'Note'),
          cap.text ? h('button', { class: 'pill', onclick: () => { copyText(cap.text, 'Text copied'); this.hideLassoSheet() } }, icon('copy', 15), 'Copy text') : null,
          cap.image ? h('button', { class: 'pill', onclick: async () => { const { copyImageData } = await import('./clip.js'); copyImageData(cap.image); this.hideLassoSheet() } }, icon('image', 15), 'Copy image') : null,
          h('button', { class: 'pill', title: 'Take this grab back out of the topic', onclick: () => { const last = this.grab.items[this.grab.items.length - 1]; if (last) this.grab.remove(last.id); this.hideLassoSheet() } }, icon('x', 15), 'Undo grab'))),
      h('button', { class: 'icon-btn pop-close', title: 'Close', onclick: () => this.hideLassoSheet() }, icon('x', 16)))
    layer(sheet, () => { this.hideLassoSheet(); this.lasso.clear() })
    this.el.append(sheet)
    this.#place(sheet, bb)
    this.lassoSheet = sheet
  }
  /** 8.13.1: everything currently selected in this book, for the book chat. */
  async chatGather() {
    const sections = [], images = [], labels = []
    const seen = new Set(), norm = t => String(t || '').replace(/\s+/g, ' ').trim()
    const addText = (title, t, label) => { const n = norm(t); if (!n || seen.has(n)) return; seen.add(n); sections.push([title, String(t).slice(0, 40000)]); if (label) labels.push(label) }
    // the text selected on the page (the most recent one, if it is from the last 20 minutes)
    const live = norm(getSelection?.()?.toString?.())
    if (live) addText('selected-text', live, 'selected text')
    else if (this.lastSel?.text && Date.now() - (this.lastSel.at || 0) < 20 * 60e3) addText('selected-text', this.lastSel.text, 'selected text')
    // the AI panel's selection / lasso / captured image
    const c = this.ai?.context
    if (c) {
      if (c.image) { images.push(c.image); labels.push(c.kind === 'image' ? 'captured image' : 'lassoed area') }
      if (c.text) addText(c.kind === 'selection' ? 'selected-text-ai-panel' : 'lassoed-text', c.text, c.image ? null : 'AI panel selection')
    }
    // Topic grabs
    const grabs = this.grab?.items || []
    grabs.forEach((g, i) => { if (g.image && images.length < 8) images.push(g.image); if (g.text) addText(`topic-grab-${i + 1}${g.label ? ' ' + g.label.replace(/[^\w.]+/g, '-') : ''}`, g.text) })
    if (grabs.length) labels.push(`${grabs.length} Topic grab${grabs.length > 1 ? 's' : ''}`)
    // picked pages
    if (this.picked) { try { addText('picked-pages', (await this.pickText(this.picked)).slice(0, 60000), pickLabel(this.picked)) } catch {} }
    // the page you are on
    try { const t = (await this.viewer?.getPageText?.())?.text; if (t) { addText('current-page ' + this.locationLabel().replace(/[^\w.]+/g, '-'), t.slice(0, 15000)); labels.push(this.locationLabel()) } } catch {}
    let hsh = 0; const str = sections.map(x => x[1]).join('|') + '#' + images.map(d => d.length + d.slice(-40)).join('|')
    for (let i = 0; i < str.length; i++) hsh = (hsh * 31 + str.charCodeAt(i)) | 0
    return { sections, images, labels, key: String(hsh) }
  }

  /** Text of a pick (PDF pages or e-book sections), with [p. N] / [§N] markers. */
  pickText(pick, onProgress) {
    return pick.kind === 'pdf' ? this.viewer.pagesText(pick.pages, onProgress) : this.viewer.sectionsText(pick.sections, onProgress)
  }
  /** From the page picker: remember the pick and do the chosen action. */
  async applyPick(pick, action) {
    this.picked = pick
    this.ai.setPicked(pick)
    this.pagesBtn.classList.add('active')
    this.pagesBtn.title = `Picked: ${pickLabel(pick)} — click to change`
    if (action === 'copy') {
      toast('Copying…', 8000)
      const text = await this.pickText(pick, s => toast(s, 8000))
      if (!(await copyText(text, `Copied ${pickLabel(pick)} — ${Math.round(text.length / 1000)}k characters`))) { modal({ title: 'Copy text', wide: true, body: h('textarea', { class: 'input copy-area', rows: 18, value: text }) }) }
    } else if (action === 'img2text') this.ai.transcribePages(pick.pages, 'latex')
    else if (action === 'ask') { this.openPanel('ai'); this.ai.input.placeholder = `Ask about ${pickLabel(pick)}…`; this.ai.input.focus() }
    else this.ai.run(action, { scope: 'pages' })
  }
  /** The strip at the bottom of the page: what you have grabbed so far (one topic). */
  renderTray() {
    const items = this.grab.items
    const open = this.el?.classList.contains('panel-open') && this.panelName === 'grab'
    this.tray.hidden = !items.length || open
    if (this.tray.hidden) return
    this.tray.replaceChildren(
      h('span', { class: 'tray-label' }, icon('crop', 15), h('b', {}, `${items.length} grab${items.length === 1 ? '' : 's'}`), h('span', { class: 'muted' }, ' · one topic')),
      h('div', { class: 'tray-thumbs' }, items.slice(-6).map(it => it.image ? h('img', { src: it.image, alt: '' }) : h('span', { class: 'tray-txt' }, (it.text || '').slice(0, 30)))),
      h('button', { class: 'btn small primary', onclick: () => this.openPanel('grab') }, icon('sparkles', 14), ' Ask AI about them'),
      h('button', { class: 'icon-btn', title: 'Clear — start a new topic', onclick: () => this.grab.newTopic() }, icon('x', 16)))
  }
  /** Show a capture (from the page, the lasso, or the desktop screen grab) in the Grab panel. */
  openGrab(cap) {
    this.openPanel('grab')
    this.grab.load(cap)
  }
  toggleLasso(on) {
    if (on !== false && this.snipper?.active) this.toggleSnip(false)
    const active = this.lasso.toggle(on)
    this.lassoBtn.classList.toggle('active', active)
    this.selectBtn?.classList.toggle('active', active || !!this.snipper?.active)
    this.el.classList.toggle('lasso-mode', active)
    if (!active) this.hideLassoSheet()
    else this.hideSelectionPopup()
  }

  async #onLasso(pts, bb) {
    this.hideLassoSheet()
    const res = await this.viewer.collectLasso(pts)
    if (!res.text && !res.image) { toast('Nothing captured — try a bigger loop'); this.lasso.clear(); return }
    const ctx = { kind: 'lasso', ...res }
    this.ai.setContext(ctx)
    const run = a => () => { this.ai.run(a, { scope: 'lasso' }); this.hideLassoSheet(); this.lasso.clear() }
    const words = res.text.split(/\s+/).filter(Boolean).length
    const sheet = h('div', { class: 'lasso-sheet', onpointerdown: e => e.stopPropagation() },
      h('div', { class: 'lasso-preview' },
        res.image ? h('img', { src: res.image }) : null,
        res.text ? h('div', { class: 'lasso-text' }, res.text.slice(0, 260) + (res.text.length > 260 ? '…' : '')) : null),
      h('div', { class: 'sp-rows' },
        h('div', { class: 'sp-row' }, h('span', { class: 'sp-label' }, 'Use'),
          h('button', { class: 'pill primary', title: 'Image → Text, symbols, formula breakdown, worked example…', onclick: async () => {
            this.hideLassoSheet(); this.lasso.clear(); this.toggleLasso(false)
            await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)))
            let cap = res
            try { const c = await this.viewer.captureRegion(bb); if (c?.image || c?.text) cap = c } catch {}
            this.openGrab({ ...cap, label: `${this.book.title} · ${this.labelFor(cap.anchor)}`, source: 'book' })
          } }, icon('crop', 15), 'Grab tools'),
          h('button', { class: 'pill', onclick: run('explain') }, icon('sparkles', 15), 'Explain'),
          h('button', { class: 'pill', onclick: run('summarize') }, 'Summarize'),
          res.image ? h('button', { class: 'pill', onclick: run('graph') }, icon('chart', 15), 'Graph') : null,
          h('button', { class: 'pill', onclick: () => { this.openPanel('ai'); this.ai.input.focus(); this.hideLassoSheet() } }, icon('message', 15), 'Ask…')),
        h('div', { class: 'sp-row' }, h('span', { class: 'sp-label' }, 'Save'),
          res.text ? h('button', { class: 'pill', onclick: async () => { await saveQuote(this, { text: res.text, anchor: res.anchor, image: res.image }); this.hideLassoSheet() } }, icon('quote', 15), 'Quote') : null,
          res.text ? h('button', { class: 'pill', onclick: async () => { await saveQuote(this, { text: res.text, anchor: res.anchor, image: res.image, style: 'underline', color: 'blue' }); this.hideLassoSheet(); this.lasso.clear() } }, h('u', {}, 'U'), 'Underline') : null,
          h('button', { class: 'pill', onclick: () => { this.notes.edit(null, { excerpt: res.text, image: res.image, anchor: res.anchor, label: this.labelFor(res.anchor) }); this.hideLassoSheet() } }, icon('note', 15), 'Note'),
          res.text ? h('button', { class: 'pill', onclick: () => { copyText(res.text, 'Text copied') } }, icon('copy', 15), 'Copy') : null),
        this.book.litMode ? h('div', { class: 'sp-row' }, h('span', { class: 'sp-label' }, this.book.litKind === 'philosophy' ? 'Philosophy' : 'Literary'),
          ...(this.book.litKind === 'philosophy'
            ? [['argmap', 'Argument map'], ['concepts', 'Concepts'], ['objections', 'Objections'], ['plainphil', 'Plain words']]
            : [['closereading', 'Close reading'], ['symbolism', 'Symbols'], ['allusions', 'Allusions'], ['themes', 'Themes']]).map(([a, l]) =>
            h('button', { class: 'pill', onclick: run(a) }, l))) : null,
        h('details', { class: 'sp-more' }, h('summary', {}, 'More AI'),
          h('div', { class: 'sp-row' },
            this.book.mathMode ? h('button', { class: 'pill', onclick: run('latex') }, icon('sigma', 15), '→ LaTeX') : null,
            this.book.mathMode ? h('button', { class: 'pill', onclick: run('mathexplain') }, icon('sigma', 15), 'Explain math') : null,
            h('button', { class: 'pill', onclick: run('mainpoints') }, 'Main points'),
            h('button', { class: 'pill', onclick: run('arguments') }, 'Arguments'),
            h('button', { class: 'pill', onclick: run('conclusion') }, 'Conclusion'),
            h('button', { class: 'pill', onclick: run('brief') }, 'Brief'),
            h('button', { class: 'pill', onclick: run('translate') }, icon('globe', 15), 'Translate'),
            h('button', { class: 'pill', onclick: run('search') }, icon('search', 15), 'Research'),
            !this.book.mathMode ? h('button', { class: 'pill', onclick: run('latex') }, icon('sigma', 15), '→ LaTeX') : null,
            words && words <= 6 ? h('button', { class: 'pill', onclick: () => { this.hideLassoSheet(); this.ai.run('define', { scope: 'lasso' }) } }, 'Define') : null))),
      h('button', { class: 'icon-btn pop-close', title: 'Close', onclick: () => { this.hideLassoSheet(); this.lasso.clear() } }, icon('x', 16)))
    layer(sheet, () => { this.hideLassoSheet(); this.lasso.clear() })
    this.el.append(sheet)
    this.#place(sheet, bb)
    this.lassoSheet = sheet
  }
  hideLassoSheet() { this.lassoSheet?.remove(); this.lassoSheet = null }
}

function highlightIn(text, q) {
  const i = text.toLowerCase().indexOf(q.toLowerCase())
  if (i < 0) return [text]
  return [text.slice(0, i), h('mark', {}, text.slice(i, i + q.length)), text.slice(i + q.length)]
}

function contextSentence(word, sel) {
  const t = sel?.context || ''
  const i = t.indexOf(word)
  if (i < 0) return t.slice(0, 400) || word
  const s = Math.max(t.lastIndexOf('.', i), t.lastIndexOf('!', i), t.lastIndexOf('?', i)) + 1
  const m = /[.!?]/.exec(t.slice(i + word.length))
  return t.slice(s, m ? i + word.length + m.index + 1 : undefined).trim().slice(0, 500)
}

Object.defineProperties(Reader.prototype, Object.getOwnPropertyDescriptors(readerParts))
