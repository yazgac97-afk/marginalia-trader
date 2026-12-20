// Bookmarks panel + live page translation panel
import { h, icon, iconBtn, renderMarkdown, toast, debounce } from './dom.js'
import { db, uid } from '../db.js'
import { settings, LANGUAGES, hasKey } from '../settings.js'
import { chat } from '../ai/client.js'
import { actionPrompt, systemPrompt } from '../ai/prompts.js'
import { keyCard } from './keysetup.js'

export class BookmarksPanel {
  list = []
  constructor(app) { this.app = app; this.el = h('div', { class: 'bookmarks-panel' }) }
  async load() { this.list = await db.bookmarks(this.app.book.id); this.app.updateBookmarkState() }
  current() { return this.list.find(b => this.app.viewer?.isSameSpot(b.anchor)) }
  async toggle() {
    const cur = this.current()
    if (cur) { await db.deleteBookmark(cur.id); toast('Bookmark removed') }
    else {
      const v = this.app.viewer
      const { text } = await v.getPageText().catch(() => ({ text: '' }))
      const b = { id: uid(), bookId: this.app.book.id, anchor: { ...v.currentAnchor(), fraction: this.app.lastInfo.fraction }, fraction: this.app.lastInfo.fraction ?? 0,
        label: this.app.locationLabel(), excerpt: text.replace(/\[(p\.|§)\s?\d+\]\s*/g, '').replace(/\s+/g, ' ').trim().slice(0, 160), createdAt: Date.now() }
      await db.putBookmark(b); toast('Bookmarked')
    }
    await this.load()
    if (this.el.isConnected) this.render()
  }
  render() {
    this.el.replaceChildren(
      h('div', { class: 'panel-toolbar' },
        h('button', { class: 'btn primary', onclick: () => this.toggle() }, icon('bookmark', 16), this.current() ? ' Remove bookmark here' : ' Bookmark this page'),
        h('div', { class: 'spacer' }), h('span', { class: 'muted small' }, `${this.list.length}`)),
      this.list.length ? this.list.map(b => h('div', { class: 'card bm-card', onclick: () => this.app.goToAnchor(b.anchor) },
        h('div', { class: 'row' }, h('b', { class: 'small' }, b.label || `${Math.round(b.fraction * 100)}%`), h('div', { class: 'spacer' }),
          iconBtn('trash', 'Delete', async e => { e.stopPropagation(); await db.deleteBookmark(b.id); await this.load(); this.render() })),
        b.excerpt ? h('div', { class: 'bm-excerpt' }, b.excerpt + '…') : null))
        : h('div', { class: 'empty' }, h('p', {}, 'No bookmarks yet.'), h('p', { class: 'muted small' }, 'Press B or the bookmark button to mark a page.')))
  }
}

const TR_PROMPT_V = 'v2' // bump when the translate prompt changes, so old cached output is not reused
export class TranslatePanel {
  #ctrl; #lastKey; #job = 0
  constructor(app) {
    this.app = app
    this.out = h('div', { class: 'md tr-out' })
    this.status = h('div', { class: 'muted small' })
    this.follow = h('input', { type: 'checkbox', checked: settings.liveTranslate !== false, onchange: e => { settings.liveTranslate = e.target.checked; if (e.target.checked) this.translate() } })
    this.lang = h('select', { class: 'mini-select', onchange: e => { settings.targetLanguage = e.target.value; this.#lastKey = null; this.translate() } },
      LANGUAGES.map(l => h('option', { value: l, selected: l === settings.targetLanguage }, l)))
    this.el = h('div', { class: 'translate-panel' },
      h('div', { class: 'panel-toolbar' }, icon('translate', 16), h('span', {}, 'Translate page into'), this.lang, h('div', { class: 'spacer' }),
        iconBtn('refresh', 'Translate again', () => { this.#lastKey = null; this.translate(true) })),
      h('label', { class: 'check small', style: { padding: '0 12px' } }, this.follow, h('span', {}, 'Follow pages automatically (live bilingual reading)')),
      h('div', { class: 'tr-body' }, this.status, this.out))
    this.onMove = debounce(() => { if (this.visible && settings.liveTranslate !== false) this.translate() }, 900)
  }
  get visible() { return this.el.isConnected && this.app.el.classList.contains('panel-open') }
  // 8.13.0: every run pins its book, page, language and job number before the first wait; after each wait (cache,
  // page text, every streamed piece) it checks it is still the current job. A slower older page can no longer paint
  // over the page you are on now, and a saved translation shows without network or key.
  async translate(force) {
    const book = this.app.book, v = this.app.viewer
    if (!book || !v) return
    const lang = settings.targetLanguage, model = settings.fastModel || settings.model
    const page = v.pageKey()
    const key = `${book.id}:tr:${TR_PROMPT_V}:${lang}:${model}:${page}`, legacy = `${book.id}:tr:${lang}:${page}`
    if (key === this.#lastKey && !force) return
    this.#lastKey = key
    this.#ctrl?.abort()
    const ctrl = this.#ctrl = new AbortController()
    const job = ++this.#job
    const label = this.app.locationLabel()
    const live = () => job === this.#job && !ctrl.signal.aborted && this.app.book === book
    this.out.innerHTML = ''; this.status.textContent = `Translating ${label} into ${lang}…`
    if (!force) {
      const cached = (await db.cacheGet(key).catch(() => null)) || (await db.cacheGet(legacy).catch(() => null))
      if (!live()) return
      if (cached?.text) { this.out.innerHTML = renderMarkdown(cached.text); this.status.textContent = `${label} · ${lang} · saved`; return }
    }
    if (!hasKey()) { this.status.textContent = ''; this.out.replaceChildren(keyCard({ compact: true, onDone: () => this.translate() })); return }
    const { text } = await v.getPageText()
    if (!live()) return
    const clean = String(text || '').replace(/^\[(p\.|§)\s?\d+\]\s*/, '').trim()
    if (!clean) { this.status.textContent = label; this.out.innerHTML = '<p class="muted">No text on this page. If it is a scanned page, run OCR first (More → Make scanned pages searchable).</p>'; return }
    try {
      const t = await chat([{ role: 'user', content: actionPrompt('translate', 'page', clean, lang) }],
        { system: systemPrompt(book), model, signal: ctrl.signal, maxTokens: 4000, onDelta: t => { if (live()) this.out.innerHTML = renderMarkdown(t) } })
      if (!live()) return
      this.out.innerHTML = renderMarkdown(t)
      this.status.textContent = `${label} · ${lang}`
      if (settings.cacheAI !== false) db.cacheSet(key, { text: t, at: Date.now() }).catch(() => {})
    } catch (e) {
      if (!live() || e.name === 'AbortError') return
      this.status.textContent = ''; this.out.innerHTML = `<p class="err">${String(e.message || e).replace(/</g, '&lt;')}</p>`; this.#lastKey = null
    }
  }
}
