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

export class TranslatePanel {
  #ctrl; #lastKey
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
  async translate(force) {
    if (!hasKey()) { this.out.replaceChildren(keyCard({ compact: true, onDone: () => this.translate() })); return }
    const v = this.app.viewer
    const key = `${this.app.book.id}:tr:${settings.targetLanguage}:${v.pageKey()}`
    if (key === this.#lastKey && !force) return
    this.#lastKey = key
    this.#ctrl?.abort()
    const cached = !force && settings.cacheAI ? await db.cacheGet(key) : null
    if (cached?.text) { this.out.innerHTML = renderMarkdown(cached.text); this.status.textContent = this.app.locationLabel() + ' · saved'; return }
    const { text } = await v.getPageText()
    const clean = text.replace(/^\[(p\.|§)\s?\d+\]\s*/, '').trim()
    if (!clean) { this.out.innerHTML = '<p class="muted">No text on this page.</p>'; return }
    this.status.textContent = 'Translating ' + this.app.locationLabel() + '…'
    this.out.innerHTML = ''
    const ctrl = this.#ctrl = new AbortController()
    try {
      const t = await chat([{ role: 'user', content: actionPrompt('translate', 'page', clean, settings.targetLanguage) }],
        { system: systemPrompt(this.app.book), model: settings.fastModel || settings.model, signal: ctrl.signal, maxTokens: 4000, onDelta: t => { this.out.innerHTML = renderMarkdown(t) } })
      this.status.textContent = this.app.locationLabel()
      db.cacheSet(key, { text: t }).catch(() => {})
    } catch (e) { if (e.name !== 'AbortError') { this.status.textContent = ''; this.out.innerHTML = `<p class="err">${e.message}</p>`; this.#lastKey = null } }
  }
}
