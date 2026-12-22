// Marginalia — app shell
import 'katex/dist/katex.min.css'
import './styles.css'
// 8.11.2: load the formula fonts up front, so the first formula of an answer doesn't shift the text when its font arrives
try { for (const f of ['16px KaTeX_Main', 'italic 16px KaTeX_Math', 'bold 16px KaTeX_Main', '16px KaTeX_Size1', '16px KaTeX_Size2', '16px KaTeX_Size3', '16px KaTeX_Size4', '16px KaTeX_AMS']) document.fonts?.load(f) } catch {}
import { h, icon, toast, $, modal } from './ui/dom.js'
import { settings, onSettings, THEMES, DARK_THEMES, loadSecrets } from './settings.js'
import { Library, extractMeta } from './ui/library.js'
import { Reader } from './ui/reader.js'
import { openSettings } from './ui/settingsui.js'
import { quotesLibraryView } from './ui/quotes.js'
import { wordsScreen, quoteReview } from './ui/words.js'
import { reviewScreen } from './ui/cards.js'
import { Notebook } from './ui/notes.js'
import { openPalette, shortcutsHelp } from './ui/palette.js'
import { maybeWelcome, openKeyModal } from './ui/keysetup.js'
import { isNative, onIncoming, onBackButton, isElectron } from './platform.js'
import { importFile, importArticle, findURL } from './import/importer.js'
import { db, uid } from './db.js'
import { SnipStudio } from './ui/snipstudio.js'
import { copyEquation, copyText } from './ui/clip.js'
import { diagramAction } from './ui/diagram.js'
import { installContextMenu, watchDocument } from './ui/ctxmenu.js'
import { fwHooks } from './ui/floatwin.js'
import { closeTopLayer, installEsc } from './ui/layers.js'
import { installCites } from './ui/cites.js'
import { installI18n, uiLang, setUiLang, langSwitch } from './i18n.js'
import { ONENOTE, TRADERMATH, APP_NAME } from './edition.js'

// Neutral interface palettes — the reading theme only colours the page itself.
// The interface (bars, menus, panels) is always dark and neutral — only the book page takes the reading theme.
const UI = { bg: '#0d0d10', fg: '#ececf1', muted: '#8f8f9b', link: '#8eaaff', chrome: '#131317', line: '#26262d', card: '#1a1a1f', accent: '#5b86ff', 'accent-fg': '#ffffff',
  shadow: '0 1px 2px rgba(0,0,0,.5), 0 12px 32px rgba(0,0,0,.55)' }

class Shell {
  root = document.getElementById('app')
  reader = null
  constructor() {
    this.library = new Library(this)
    this.applyTheme()
    onSettings(k => { if (k === 'theme') this.applyTheme() })
    fwHooks.onDetach = d => { watchDocument(d); installI18n(d); installCites(d) }
    installCites()
    installEsc(() => { const r = this.reader; if (r?.lasso?.active) { r.toggleLasso(false); return true } if (r?.snipper?.active) { r.toggleSnip(false); return true } return false })
    installContextMenu(() => {
      const r = this.reader?.book ? this.reader : null
      return {
        meta: () => r ? r.aiMeta() : {},
        onNote: r ? (md, label) => r.floatNote(null, { body: md, label }) : async (md, label) => {
          const now = Date.now(); await db.putNote({ id: uid(), bookId: null, title: label || 'AI answer', body: md, createdAt: now, updatedAt: now }); toast('Saved to notes')
        },
        isBookSelection: t => !!(r && t?.closest?.('.viewer-wrap')),
        bookContext: () => r?.lastSel?.context || '',
        bookExtras: text => r ? r.bookExtras(text) : null,
        bookShortMenu: text => r?.bookContextMenu(text),
        bookSelection: () => r?.lastSel || null,
        book: () => r?.book || null,
        beforeOpen: () => { r?.hideSelectionPopup(); r?.viewer?.clearSelection?.() },
      }
    })
    document.addEventListener('keydown', e => {
      const t = e.target
      const typing = t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable)
      if ((e.ctrlKey || e.metaKey) && (e.key === 'k' || e.key === 'K')) { e.preventDefault(); this.palette() }
      else if (e.key === 'F11') { e.preventDefault(); this.toggleFullscreen() }
      else if (e.key === '?' && !typing && !$('.modal-wrap')) shortcutsHelp(modal)
    })
  }
  navKey = 'library'
  /** Mount a screen. nav: which rail item is active (null = full-screen, e.g. the reader). */
  mount(el, nav = this.navKey) {
    if (!nav) { this.root.replaceChildren(el); return }
    this.navKey = nav
    this.rail ??= this.#buildRail()
    this.rail.querySelectorAll('.rail-item').forEach(b => b.classList.toggle('on', b.dataset.key === nav))
    const main = h('main', { class: 'app-main' }, el)
    this.root.replaceChildren(h('div', { class: 'app-frame' }, this.rail, main))
  }
  #buildRail() {
    const item = (key, ic, label, fn) => h('button', { class: 'rail-item', 'data-key': key, title: label, onclick: fn }, icon(ic, 19), h('span', {}, label))
    return h('nav', { class: 'rail' },
      h('div', { class: 'rail-brand' }, h('span', { class: 'brand-mark' }, icon('book', 20)), h('span', { class: 'no-i18n' }, APP_NAME)),
      item('library', 'grid', 'Library', () => this.showLibrary()),
      item('search', 'search', 'Search', () => this.showSearch()),
      item('notebook', 'note', 'Notebook', () => this.showNotebook()),
      ONENOTE ? item('onenote', 'send', 'OneNote', () => this.showOneNote()) : null,
      item('grab', 'crop', 'Topic', () => this.showGrab()),
      item('quotes', 'quote', 'Highlights', () => this.showQuotes()),
      item('words', 'cards', 'Vocabulary', () => this.showWords()),
      item('review', 'refresh', 'Daily review', () => this.showReview()),
      item('graph', 'share2', 'Connections', () => this.showGraph()),
      item('stats', 'chart', 'Stats', () => this.showStats()),
      h('div', { class: 'spacer' }),
      h('div', { class: 'rail-lang', title: uiLang() === 'tr' ? 'Uygulama dili' : 'App language' }, h('span', { class: 'rl-ic' }, icon('globe', 17)), langSwitch(h)),
      item('palette', 'command', 'Commands', () => this.palette()),
      item('settings', 'settings', 'Settings', () => this.openSettings()))
  }
  applyTheme() {
    const t = THEMES[settings.theme] || THEMES.sepia
    const dark = DARK_THEMES.has(settings.theme)
    document.body.className = `theme-${settings.theme}${dark ? ' is-dark' : ''} ui-dark`
    const ui = UI
    const root = document.documentElement.style
    for (const [k, v] of Object.entries(ui)) root.setProperty('--' + k, v)
    if (ONENOTE) root.setProperty('--accent', '#e0475a') // Marginalia OneNote: red
    if (TRADERMATH) root.setProperty('--accent', '#f07d1a') // Tradermath Course: orange
    root.setProperty('--page-bg', t.bg); root.setProperty('--page-fg', t.fg)
    $('meta[name=theme-color]')?.setAttribute('content', ui.chrome)
  }
  async showLibrary() {
    this.reader?.close(); this.reader = null
    await this.library.render()
  }
  async openBook(id, anchor) {
    this.reader?.close()
    this.reader = new Reader(this)
    try { await this.reader.open(id, anchor) } catch (e) { toast(e.message); this.showLibrary() }
  }
  async showQuotes() { this.reader?.close(); this.reader = null; this.mount(await quotesLibraryView(() => this.showLibrary(), (id, anchor) => this.openBook(id, anchor)), 'quotes') }
  async showWords() { this.reader?.close(); this.reader = null; this.mount(await wordsScreen(this), 'words') }
  async showNotebook(noteId) { this.reader?.close(); this.reader = null; const nb = new Notebook({ shell: this, noteId, onClose: () => this.showLibrary() }); this.mount(nb.el, 'notebook'); await nb.init() }
  /** Marginalia OneNote: notebooks, pages, Ask my notes. */
  async showOneNote() {
    this.reader?.close(); this.reader = null
    const { OneNoteScreen } = await import('./onenote/view.js')
    this.oneNote?.destroy()
    this.oneNote = new OneNoteScreen(this)
    this.mount(this.oneNote.el, 'onenote')
    await this.oneNote.render()
  }
  /** Standalone Grab studio (screen grabs, pasted or dropped images). */
  showGrab(cap) {
    this.reader?.close(); this.reader = null
    this.grabStudio ??= new SnipStudio({
      full: true,
      meta: () => ({}),
      onNote: async (md, c) => {
        await db.putNote({ id: uid(), bookId: null, bookTitle: '', title: '', body: md || '', excerpt: '', image: c?.image || null, tags: ['grab'], createdAt: Date.now(), updatedAt: Date.now() })
        toast('Saved to Notebook')
      },
      onPickBook: () => this.pickBookForArea(),
    })
    const top = h('header', { class: 'topbar' }, h('h2', { class: 'screen-title' }, 'Topic'),
      h('span', { class: 'muted small hide-xs' }, 'Grab screens, images or pasted pictures — they form one topic you can ask about'))
    this.mount(h('div', { class: 'screen grab-screen' }, top, h('div', { class: 'grab-wrap' }, this.grabStudio.el)), 'grab')
    if (cap) this.grabStudio.load(cap)
  }
  /** Topic without an open book: choose the book, then drag over the area. What you collected so far comes along. */
  async pickBookForArea() {
    const books = (await db.books()).filter(b => !b.stub)
    if (!books.length) { toast('Your library is empty — add a book first'); return this.showLibrary() }
    const m = modal({ title: 'From which book?', body: h('div', { class: 'menu-list' }, books.slice(0, 200).map(b => h('button', { class: 'menu-item book-choice', onclick: async () => {
      m.close()
      const carry = this.grabStudio?.items?.slice() || []
      await this.openBook(b.id)
      const r = this.reader; if (!r?.viewer) return
      if (carry.length && !r.grab.items.length) r.grab.restoreItems(carry)
      r.toggleSnip(true)
    } }, icon('book', 16), h('span', { class: 'no-i18n' }, b.title)))) })
  }
  /** A screen grab arrived from the desktop shell (Ctrl+Shift+Space or the Screen button). */
  onScreenGrab({ image }) {
    if (!image) return
    const cap = { image, text: '', label: 'Screen grab · ' + new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }), source: 'screen' }
    if (this.reader?.book) this.reader.openGrab(cap)
    else this.showGrab(cap)
  }
  async showSearch(q) { this.reader?.close(); this.reader = null; const { searchScreen } = await import('./ui/libsearch.js'); this.mount(await searchScreen(this, typeof q === 'string' ? q : undefined), 'search') }
  async showGraph() { this.reader?.close(); this.reader = null; const { graphScreen } = await import('./ui/graph.js'); this.mount(await graphScreen(this), 'graph') }
  async showStats() { this.reader?.close(); this.reader = null; const { statsScreen } = await import('./ui/stats.js'); this.mount(await statsScreen(this), 'stats') }
  async showReview() { this.reader?.close(); this.reader = null; this.mount(await reviewScreen(this), 'review') }
  openSettings(tab) { openSettings(tab, this) }
  toggleFullscreen() {
    if (document.fullscreenElement) document.exitFullscreen?.()
    else document.documentElement.requestFullscreen?.().catch(() => toast('Full screen is not available here'))
  }
  async palette() {
    const books = await db.books()
    openPalette(q => {
      const base = this.reader ? this.reader.commands(q) : []
      return [
        ...base,
        ...books.map(b => ({ label: b.title, group: b.author || 'Book', icon: 'book', run: () => this.openBook(b.id) })),
        { label: 'Library', icon: 'grid', run: () => this.showLibrary() },
        { label: 'Notebook (all notes)', icon: 'note', run: () => this.showNotebook() },
        { label: 'Grab studio (images, screen grabs)', icon: 'crop', run: () => this.showGrab() },
        window.marginaliaDesktop?.screenSnip ? { label: 'Grab from screen (any app)', icon: 'monitor', keys: 'Ctrl+Shift+Space', run: () => window.marginaliaDesktop.screenSnip() } : null,
        { label: 'Vocabulary (words you looked up)', icon: 'cards', run: () => this.showWords() },
        { label: 'Daily review', icon: 'refresh', run: () => this.showReview() },
        { label: 'Highlights (all books)', icon: 'quote', run: () => this.showQuotes() },
        { label: 'Add books…', icon: 'upload', run: async () => { if (this.reader) await this.showLibrary(); this.library.fileInput?.click() } },
        { label: 'Open a link (Substack, article)…', icon: 'link', run: async () => { if (this.reader) await this.showLibrary(); this.library.openLink() } },
        { label: 'Compare books (2–4, with sources)', group: 'Research', icon: 'columns', run: () => import('./ui/compare.js').then(m => m.openCompare(this)) },
        { label: 'Formula lab (calculator)', group: 'Research', icon: 'function', run: () => import('./ui/formulalab.js').then(m => m.openFormulaLab()) },
        { label: 'Bibliography of my library', group: 'Research', icon: 'quote', run: async () => (await import('./ui/cite.js')).openBibliography(await db.books()) },
        { label: 'OneNote math compatibility test', group: 'Research', icon: 'sigma', run: () => import('./ui/mathexport.js').then(m => m.openOneNoteTest()) },
        { label: 'Workspaces…', group: 'Workspace', icon: 'layout', run: () => import('./ui/workspace.js').then(m => m.workspacesMenu(this)) },
        { label: 'Back up now', group: 'Data', icon: 'shield', run: async () => { try { await (await import('./backup.js')).writeBackup('manual'); toast('Backup saved ✓') } catch (e) { toast(e.message) } } },
        { label: 'Settings', icon: 'settings', run: () => this.openSettings() },
        { label: 'AI key…', icon: 'key', run: () => openKeyModal() },
        { label: 'Keyboard shortcuts', icon: 'help', run: () => shortcutsHelp(modal) },
        { label: 'Full screen', icon: 'maximize', run: () => this.toggleFullscreen() },
      ]
    })
  }

  async handleIncoming({ text, file, link }) {
    if (link) { if (ONENOTE) (await import('./onenote/study.js')).openDeepLink(this, link); return }
    try {
      if (file && (file.type?.startsWith('image/') || /\.(png|jpe?g|webp|gif|heic)$/i.test(file.name))) {
        // a screenshot / photo shared into Marginalia → it joins the Topic
        const image = await new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(r.result); r.onerror = rej; r.readAsDataURL(file) })
        this.onScreenGrab({ image })
        toast('Added to your Topic — press an AI button or ask a question')
      } else if (file) {
        toast(`Adding “${file.name}”…`, 8000)
        const { book } = await importFile(file, extractMeta)
        await this.openBook(book.id)
      } else if (text && findURL(text)) {
        const book = await importArticle(text, s => toast(s, 10000))
        await this.openBook(book.id)
      } else if (text) toast('Shared text has no link to open')
    } catch (e) { toast(e.message, 7000); console.error(e) }
  }

  /** Android back button: close overlays → panel → reader. Return false to exit app. */
  back() {
    if (closeTopLayer()) return true // the same rule as Esc: the top layer first (layers.js)
    if (this.reader?.el?.classList.contains('panel-open')) { this.reader.closePanel(); return true }
    if (this.reader?.lasso?.active) { this.reader.toggleLasso(false); return true }
    if (this.reader?.snipper?.active) { this.reader.toggleSnip(false); return true }
    if (this.reader || !$('.library')) { this.showLibrary(); return true }
    return false
  }
}

await loadSecrets()
installI18n()
// 8.11.0: answer line spacing (airy / compact)
document.documentElement.classList.toggle('spacing-compact', settings.answerSpacing === 'compact')
onSettings((k, v) => { if (k === 'answerSpacing') document.documentElement.classList.toggle('spacing-compact', v === 'compact') })
if (ONENOTE) { // the OneNote edition: its own name, red logo and accent
  document.title = APP_NAME
  document.documentElement.classList.add('ed-onenote')
  document.querySelector('link[rel=icon]')?.setAttribute('href', './icon-onenote.svg')
}
if (TRADERMATH) { // Tradermath Course: its own name, orange logo and Roboto UI font; live simulators in the trainer PDFs
  Promise.all(['400', '500', '700'].map(w => import(`@fontsource/roboto/${w}.css`))).catch(() => {})
  document.documentElement.style.setProperty('--ui', "'Roboto', 'Segoe UI', system-ui, -apple-system, Arial, sans-serif")
  document.title = APP_NAME
  document.documentElement.classList.add('ed-tradermath')
  document.querySelector('link[rel=icon]')?.setAttribute('href', './icon-tradermath.svg')
}
// 8.1.3: phone — bring back books/articles the WebView storage lost, then keep mirroring everything
if (isNative || window.__mirrorFS) {
  try { const m = await import('./mirror.js'); const n = await m.restoreIfMissing(); if (n) setTimeout(() => toast(`Library restored from the phone's safe copy — ${n} item${n === 1 ? '' : 's'}`, 6000), 1200); m.startMirror() } catch (e) { console.warn('mirror', e) }
}
// 8.0: back up everything when the version changes (and daily) — before anything else touches the data
import('./backup.js').then(b => b.autoBackup()).catch(e => console.warn('backup', e))
import('./sync.js').then(s => { s.startAutoSync(); addEventListener('marginalia:synced', e => { const d = e.detail; if (d.held || d.conflicts) import('./ui/dom.js').then(D => D.toast('Sync: ' + s.syncSummary(d), 9000)); if ((d.added || d.updated || d.books) && window.marginalia?.navKey === 'library' && !window.marginalia.reader) window.marginalia.library.renderGrid() }) })
const shell = new Shell()
window.marginalia = shell
await shell.showLibrary()
try { // 8.8.4: after switching the interface language, return to where the user was
  const back = JSON.parse(sessionStorage.getItem('marginalia.afterLang') || 'null')
  sessionStorage.removeItem('marginalia.afterLang')
  if (back?.book) await shell.openBook(back.book)
  else if (back?.nav && back.nav !== 'library') document.querySelector(`.rail-item[data-key="${back.nav}"]`)?.click()
} catch (e) { console.warn('afterLang', e) }
maybeWelcome()
if (ONENOTE) import('./onenote/send.js').then(m => m.flushQueue()).catch(() => {}) // highlights that waited for the network
// 8.9.2: OneNote ⇄ Marginalia (revision ticks, notes edited on either side) — shortly after start, then every 10 minutes
if (ONENOTE) {
  const sync = () => import('./onenote/study.js').then(S => S.syncAll({ quiet: true })).catch(() => {})
  setTimeout(sync, 8000); setInterval(sync, 10 * 60000)
  window.addEventListener('focus', () => { if (Date.now() - (window.__onSyncAt || 0) > 3 * 60000) { window.__onSyncAt = Date.now(); sync() } })
}
onIncoming(p => shell.handleIncoming(p))
onBackButton(() => shell.back())
// 8.8.5: "Start memorizing" / "Add to Daily review" on a formula recall drill (any answer, note or topic result)
document.addEventListener('click', e => {
  const b = e.target.closest?.('[data-drill-start], [data-drill-cards]')
  if (!b) return
  import('./ui/drill.js').then(m => {
    const items = m.parseDrill(decodeURIComponent(b.dataset.drillStart || b.dataset.drillCards))
    if (!items?.length) return toast('Could not read the drill — press Regenerate on the answer')
    b.dataset.drillStart ? m.openDrill(items) : m.addDrillCards(items)
  })
})
// Diagram buttons (Copy image / Save PNG / Save SVG) under AI-drawn diagrams
document.addEventListener('click', e => {
  const b = e.target.closest?.('[data-dg]')
  if (!b) return
  const svg = b.closest('.diagram')?.querySelector('svg')
  if (svg) diagramAction(b.dataset.dg, svg)
})
// Click a picture (cut-out figure) in an answer → copy it / save it
document.addEventListener('click', e => {
  const img = e.target.closest?.('.md img, .ocr-body img')
  if (!img || !img.src.startsWith('data:image')) return
  document.querySelector('.eq-pop')?.remove()
  const pop = h('div', { class: 'popover eq-pop' },
    h('button', { class: 'btn small primary', onclick: async () => { pop.remove(); const { copyImageData } = await import('./ui/clip.js'); copyImageData(img.src, 'Figure copied — paste into OneNote (Ctrl+V)') } }, icon('image', 14), ' Copy figure'),
    h('button', { class: 'btn small', onclick: () => { pop.remove(); const a = h('a', { href: img.src, download: `figure.${img.src.startsWith('data:image/jpeg') ? 'jpg' : 'png'}` }); document.body.append(a); a.click(); a.remove() } }, icon('download', 14), ' Save'))
  if (isNative) pop.append(h('button', { class: 'btn small', onclick: async () => { pop.remove(); const { shareImage } = await import('./platform.js'); shareImage(img.src, 'figure.png') } }, icon('share', 14), ' Share'))
  document.body.append(pop)
  const r = img.getBoundingClientRect()
  pop.style.top = Math.min(innerHeight - 50, r.top + 8) + 'px'
  pop.style.left = Math.max(8, Math.min(innerWidth - pop.offsetWidth - 8, r.left + 8)) + 'px'
  setTimeout(() => document.addEventListener('pointerdown', function close(ev) { if (!pop.contains(ev.target)) { pop.remove(); document.removeEventListener('pointerdown', close) } }), 0)
})
// Click an equation in any AI answer or note → copy just that equation for OneNote / as LaTeX
document.addEventListener('click', e => {
  const k = e.target.closest?.('.md .katex, .note-md .katex')
  if (!k || e.target.closest('a')) return
  const tex = k.querySelector('annotation[encoding="application/x-tex"]')?.textContent
  if (!tex) return
  document.querySelector('.eq-pop')?.remove()
  const display = !!k.closest('.katex-display')
  const pop = h('div', { class: 'popover eq-pop' },
    h('button', { class: 'btn small primary', onclick: async () => { pop.remove(); await copyEquation(tex, display) } }, icon('clipboard', 14), ' Copy equation (OneNote)'),
    h('button', { class: 'btn small', onclick: async () => { pop.remove(); await copyText(display ? `$$${tex}$$` : `$${tex}$`, 'LaTeX copied') } }, 'Copy LaTeX'),
    h('button', { class: 'btn small', title: 'MathML, .tex, .md, image, with citation', onclick: async () => { pop.remove(); (await import('./ui/mathexport.js')).openMathExport(`$$${tex}$$`, { title: 'Equation', citation: shell.reader?.book ? `${shell.reader.book.title}, ${shell.reader.locationLabel()}` : '' }) } }, 'More…'),
    h('button', { class: 'btn small', title: 'Calculate with it in the formula lab', onclick: async () => { pop.remove(); (await import('./ui/formulalab.js')).openFormulaLab({ tex, title: shell.reader?.book?.title, source: shell.reader?.book ? `${shell.reader.book.title}, ${shell.reader.locationLabel()}` : '' }) } }, icon('function', 14), ' Calculate'))
  document.body.append(pop)
  const r = k.getBoundingClientRect()
  pop.style.top = Math.min(innerHeight - 50, r.bottom + 6) + 'px'
  pop.style.left = Math.max(8, Math.min(innerWidth - pop.offsetWidth - 8, r.left)) + 'px'
  setTimeout(() => document.addEventListener('pointerdown', function close(ev) { if (!pop.contains(ev.target)) { pop.remove(); document.removeEventListener('pointerdown', close) } }), 0)
})
if (window.marginaliaDesktop?.onScreenSnip) {
  window.marginaliaDesktop.onScreenSnip(p => shell.onScreenGrab(p))
  const hk = () => window.marginaliaDesktop.setSnipHotkey?.(settings.snipHotkey !== false).then(ok => { if (settings.snipHotkey !== false && ok === false) toast('Ctrl+Shift+Space is used by another app — screen grab hotkey is off', 6000) })
  hk(); onSettings(k => { if (k === 'snipHotkey') hk() })
}
navigator.storage?.persist?.().catch(() => {})
