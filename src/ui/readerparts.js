// 8.14: reader pieces that belong together — panel layout and sizes, page zoom menu, title sheet, go to page, source jumps.
// Mixed into Reader (reader.js).
import { h, icon, toast, modal, placePopover } from './dom.js'
import { layer } from './layers.js'
import { t } from '../i18n.js'

const SHORT = new Set(['search', 'toc', 'bookmarks', 'quotes']) // quick jobs: a narrow panel is enough
const store = { get: k => { try { return localStorage.getItem(k) } catch { return null } }, set: (k, v) => { try { v == null ? localStorage.removeItem(k) : localStorage.setItem(k, String(v)) } catch {} } }
const PRESET = { third: 1 / 3, half: 1 / 2, two: 2 / 3, focus: 0.85, full: 1 }
const NAME = { third: '⅓', half: '½', two: '⅔' }
const TOL = 0.03

/** A popover that closes on a tap outside, on Esc and on Back, and gives the focus back. */
export function popMenu(pop, anchor, opts) {
  document.querySelectorAll('.popover').forEach(p => p.remove())
  layer(pop, null, anchor)
  document.body.append(pop)
  placePopover(pop, anchor, opts)
  setTimeout(() => document.addEventListener('pointerdown', function close(e) { if (!pop.isConnected || !pop.contains(e.target)) { pop.remove(); document.removeEventListener('pointerdown', close, true) } }, true), 0)
  pop.querySelector('button.on, button, input')?.focus?.({ preventScroll: true })
  return pop
}

export const readerParts = {
  // ------------------------------------------------------------------ where the panel is, and how big
  // side  = beside the book (wide windows, and an open Fold unless you choose the bottom)
  // sheet = from the bottom (phones, or an open Fold by choice). Widths belong to 'side', heights to 'sheet' — they never mix.
  get panelLayout() { const w = innerWidth; return w > 900 ? 'side' : w >= 700 ? (store.get('marginalia.foldLayout') === 'sheet' ? 'sheet' : 'side') : 'sheet' },
  get panelGroup() { return SHORT.has(this.panelName) ? 'short' : 'long' },
  panelKey() { return `marginalia.panel.${this.panelLayout === 'sheet' ? 'sheet' : innerWidth > 900 ? 'side' : 'fold'}.${this.panelGroup}` },
  panelBox() { return this.el.querySelector('.reader-body').getBoundingClientRect() },
  /** The usable height for a sheet: from under the top bar to the bottom of what you can see (an open keyboard is left out). */
  usable() { const b = this.panelBox(), vv = window.visualViewport, bottom = Math.min(b.bottom, vv ? vv.offsetTop + vv.height : innerHeight); return { top: b.top, h: Math.max(80, bottom - b.top), below: Math.max(0, innerHeight - bottom), full: b.height } },
  defaultSide(total) {
    if (innerWidth <= 900) return Math.min(344, total * 0.42)
    if (this.panelGroup === 'short') return Math.min(400, total * 0.36)
    return Math.min(520, total * 0.44)
  },
  clampSide(px, total) { const dock = this.el.querySelector('.tm-sim.dock')?.offsetWidth || 0; return Math.round(Math.max(Math.min(290, total * 0.45), Math.min(px, total - dock - (dock ? 380 : 220)))) },
  /** The sizes this screen can really show. A size the layout would have to change is not offered. */
  panelSizes() {
    const total = this.panelBox().width
    if (this.panelLayout === 'sheet') return ['third', 'half', 'full']
    return ['third', 'half', 'two', innerWidth > 900 ? 'focus' : 'full'].filter(k => k === 'full' || Math.abs(this.clampSide(PRESET[k] * total, total) / total - PRESET[k]) <= TOL)
  },
  applyPanel() {
    if (!this.el?.isConnected) return
    const lay = this.panelLayout, pref = store.get(this.panelKey()), cl = this.el.classList
    cl.toggle('panel-side', lay === 'side'); cl.toggle('panel-sheet', lay === 'sheet')
    const full = pref === 'full' || (lay === 'sheet' && !pref && this.sheetDefault() === 'full')
    cl.toggle('panel-full', full)
    if (lay === 'side') {
      const total = this.panelBox().width
      const px = full ? total : this.clampSide(+pref > 0 ? +pref * total : this.defaultSide(total), total)
      this.el.style.setProperty('--panel-w', px + 'px')
      this.resizer.setAttribute('aria-valuenow', Math.round(px / total * 100))
    } else {
      const u = this.usable(), f = PRESET[pref] || +pref || PRESET[this.sheetDefault()]
      const kb = u.full - u.h > 120 || innerHeight < 560 // keyboard open: the panel needs room for its input line
      const px = Math.round(Math.min(u.h, Math.max(f * u.h, kb ? Math.min(u.h, 330) : 200)))
      this.el.style.setProperty('--sheet-h', px + 'px'); this.el.style.setProperty('--kb', Math.round(u.below) + 'px')
      this.handle?.setAttribute('aria-valuenow', Math.round(px / u.h * 100))
    }
  },
  /** Before you choose: an empty search takes a third, short lists a half, long answers the whole height. */
  sheetDefault() { return this.panelName === 'search' ? (this.searchHasHits ? 'half' : 'third') : this.panelGroup === 'short' ? 'half' : 'full' },
  /** name: third | half | two | focus | full | null (default) */
  setPanelSize(name) {
    if (!this.el.classList.contains('panel-open')) this.openPanel(this.panelName || 'ai')
    store.set(this.panelKey(), name == null ? null : this.panelLayout === 'sheet' || name === 'full' ? name : PRESET[name])
    this.applyPanel(); this.sayPanelSize()
  },
  /** A width in px beside the book (drag, keys). null = back to the default of this kind of panel. */
  setPanelWidth(px, save = true) {
    const total = this.panelBox().width
    if (px == null) store.set(this.panelKey(), null)
    else if (save) store.set(this.panelKey(), this.clampSide(px, total) / total)
    this.applyPanel()
    clearTimeout(this._rsz); this._rsz = setTimeout(() => dispatchEvent(new Event('resize')), 260)
  },
  /** What the panel really measures now, as a share of the axis it can grow on. */
  panelShare() {
    const p = this.panel.getBoundingClientRect()
    return this.panelLayout === 'side' ? p.width / this.panelBox().width : p.height / this.usable().h
  },
  /** The message comes from the finished layout, never from the button that was pressed. */
  sayPanelSize() {
    clearTimeout(this._say)
    let last = -1
    const look = () => {
      const s = this.panelShare()
      if (Math.abs(s - last) > 0.002) { last = s; this._say = setTimeout(look, 60); return }
      const near = Object.entries(NAME).find(([k]) => Math.abs(s - PRESET[k]) <= TOL)?.[1], pct = Math.round(s * 100)
      toast(this.panelLayout === 'side' ? (s > .97 ? 'Panel: full screen (100%)' : `Panel: ${near ? near + ' of the width' : 'width'} (${pct}%)`) : (s > .97 ? 'Panel: full height (100%)' : `Panel: ${near ? near + ' of the height' : 'height'} (${pct}%)`))
    }
    this._say = setTimeout(look, 80)
  },
  panelSizeMenu(anchor) {
    const lay = this.panelLayout, cur = this.panelShare(), pref = store.get(this.panelKey())
    const L = { third: lay === 'sheet' ? 'Narrow (⅓)' : 'One third (⅓)', half: 'Half (½)', two: 'Two thirds (⅔)', focus: 'Large (85%)', full: lay === 'sheet' ? 'Full height' : 'Full screen' }
    const pop = h('div', { class: 'popover menu-pop panel-size-menu', role: 'menu' },
      h('div', { class: 'menu-head' }, 'Panel size'),
      h('button', { class: 'menu-item' + (pref ? '' : ' on'), 'data-size': 'default', onclick: () => { pop.remove(); this.setPanelSize(null) } }, 'Default'),
      this.panelSizes().map(k => h('button', { class: 'menu-item' + (pref && Math.abs(cur - PRESET[k]) <= TOL ? ' on' : ''), 'data-size': k, onclick: () => { pop.remove(); this.setPanelSize(k) } }, L[k])),
      innerWidth >= 700 && innerWidth <= 900 ? [h('div', { class: 'menu-head' }, 'Where'),
        ...[['side', 'columns', 'Beside the book'], ['sheet', 'chevU', 'At the bottom']].map(([k, ic, l]) => h('button', { class: 'menu-item' + (lay === k ? ' on' : ''), 'data-layout': k, onclick: () => { pop.remove(); store.set('marginalia.foldLayout', k); this.applyPanel(); this.renderPanelTabs(); this.sayPanelSize() } }, icon(ic, 15), ' ' + l))] : null)
    popMenu(pop, anchor, { align: 'right' })
  },
  wireResizer() {
    const r = this.resizer
    Object.entries({ role: 'separator', tabindex: 0, 'aria-orientation': 'vertical', 'aria-label': 'Panel width', 'aria-valuemin': 10, 'aria-valuemax': 90 }).forEach(([k, v]) => r.setAttribute(k, v))
    r.title = 'Drag to resize the panel · ← → when focused · double-click to reset'
    r.addEventListener('dblclick', () => this.setPanelWidth(null))
    r.addEventListener('keydown', e => {
      const step = e.shiftKey ? 80 : 24, w = this.panel.getBoundingClientRect().width
      if (e.key === 'ArrowLeft') this.setPanelWidth(w + step); else if (e.key === 'ArrowRight') this.setPanelWidth(w - step); else if (e.key === 'Home') this.setPanelWidth(null); else return
      e.preventDefault(); e.stopPropagation()
    })
    r.addEventListener('pointerdown', e => {
      if (e.button !== 0 || this.panelLayout !== 'side') return
      e.preventDefault(); r.focus({ preventScroll: true }); r.setPointerCapture(e.pointerId)
      this.el.classList.add('resizing')
      const right = this.panelBox().right, x0 = e.clientX
      let moved = false
      const move = ev => { if (!moved && Math.abs(ev.clientX - x0) < 3) return; moved = true; this.setPanelWidth(right - ev.clientX) }
      const up = () => { r.removeEventListener('pointermove', move); r.removeEventListener('pointerup', up); r.removeEventListener('pointercancel', up); this.el.classList.remove('resizing') }
      r.addEventListener('pointermove', move); r.addEventListener('pointerup', up); r.addEventListener('pointercancel', up)
    })
    // the sheet's handle: drag it (it settles on narrow / half / full), tap it for the next size, drag it down to close
    const g = this.handle, KEYS = ['third', 'half', 'full']
    const near = () => { const s = this.panelShare(); return KEYS.reduce((a, k) => Math.abs(PRESET[k] - s) < Math.abs(PRESET[a] - s) ? k : a, 'third') }
    g.addEventListener('pointerdown', e => {
      if (e.button !== 0 || this.panelLayout !== 'sheet') return
      e.preventDefault(); g.setPointerCapture(e.pointerId)
      const u = this.usable(), y0 = e.clientY; let moved = false, f = this.panelShare()
      const move = ev => {
        if (!moved && Math.abs(ev.clientY - y0) < 6) return
        if (!moved) { moved = true; this.el.classList.add('resizing'); this.el.classList.remove('panel-full') }
        f = Math.max(0.05, Math.min(1, (u.top + u.h - ev.clientY) / u.h)); this.el.style.setProperty('--sheet-h', Math.round(f * u.h) + 'px')
      }
      const up = () => {
        g.removeEventListener('pointermove', move); g.removeEventListener('pointerup', up); g.removeEventListener('pointercancel', up)
        this.el.classList.remove('resizing')
        if (!moved) return this.setPanelSize(KEYS[(KEYS.indexOf(near()) + 1) % KEYS.length])
        if (f < 0.16) { this.closePanel(); return this.applyPanel() }
        this.setPanelSize(KEYS.reduce((a, k) => Math.abs(PRESET[k] - f) < Math.abs(PRESET[a] - f) ? k : a, 'third'))
      }
      g.addEventListener('pointermove', move); g.addEventListener('pointerup', up); g.addEventListener('pointercancel', up)
    })
    g.addEventListener('keydown', e => {
      const i = KEYS.indexOf(near())
      if (e.key === 'ArrowUp') this.setPanelSize(KEYS[Math.min(2, i + 1)]); else if (e.key === 'ArrowDown') this.setPanelSize(KEYS[Math.max(0, i - 1)]); else if (e.key === 'Enter' || e.key === ' ') this.setPanelSize(KEYS[(i + 1) % 3]); else return
      e.preventDefault(); e.stopPropagation()
    })
    // one width shared by every tab (before 8.14) becomes the width of the long panels; search starts narrow
    const old = +store.get('marginalia.panelW'); if (old > 0) { if (!store.get('marginalia.panel.side.long')) store.set('marginalia.panel.side.long', old); store.set('marginalia.panelW', null) }
    const again = () => { this.applyPanel(); this.fitTabs?.() }
    window.addEventListener('resize', again); window.visualViewport?.addEventListener('resize', again)
    this.offLayout = () => { window.removeEventListener('resize', again); window.visualViewport?.removeEventListener('resize', again) }
    this.applyPanel()
  },
  /** After a jump into the book: a panel that covers the page closes; one that leaves room stays open. */
  /**
   * 8.15: a passage by its two ends. Click the first word, scroll as far as you like, click the last word; everything between
   * them is selected and the usual menu opens. No dragging, so it also works with a thumb and over many pages.
   */
  startRange() {
    const v = this.viewer
    if (!v?.pickRange) return toast('This book type cannot select a range')
    this.hideSelectionPopup(); this.hideLassoSheet?.()
    if (this.lasso.active) this.toggleLasso(false); if (this.snipper?.active) this.toggleSnip(false)
    if (this.panelLayout === 'sheet' && this.el.classList.contains('panel-open')) this.closePanel()
    const touch = matchMedia('(pointer: coarse)').matches, step = h('b', { class: 'rb-n' }), say = h('span', { class: 'rb-t' })
    const at = (n, text) => { step.textContent = n; say.textContent = t(text) }
    const bar = h('div', { class: 'range-bar', role: 'status', 'aria-live': 'polite' }, step, say, h('button', { class: 'btn small', onclick: () => v.cancelPick() }, 'Cancel'))
    document.querySelector('.range-bar')?.remove()
    at('1', touch ? 'Tap the first word' : 'Click the first word')
    this.viewerWrap.append(layer(bar, () => v.cancelPick(), null))
    v.pickRange({
      from: () => at('2', touch ? 'Scroll as far as you like, then tap the last word' : 'Scroll as far as you like, then click the last word'),
      miss: why => toast(why || 'There is no text here. Pick a word.'),
      cancel: () => bar.remove(),
      done: got => {
        bar.remove()
        const n = got?.rects?.length ? got.rects.at(-1).p - got.rects[0].p + 1 : 1
        if ((got?.text?.length || 0) > 150_000) toast(`${n} pages selected. That is more than the AI can read at once: it will use the first part. For whole chapters use Select → Chapters…`, 9000)
      },
    })
  },
  makeRoom() { if (this.el.classList.contains('panel-open') && (this.el.classList.contains('panel-full') || (this.panelLayout === 'sheet' && this.panelShare() > 0.6))) this.closePanel() },

  // ------------------------------------------------------------------ zoom menu, title sheet
  zoomMenu(anchor) {
    const v = this.viewer, m = v.zoomMode, z = Math.round(v.zoom * 100)
    const fit = (k, l, hint) => h('button', { class: 'menu-item rich' + (m === k ? ' on' : ''), 'data-fit': k, onclick: () => { pop.remove(); v.setFit(k) } }, icon(k === 'width' ? 'columns' : 'note', 17), h('span', { class: 'mi-text' }, h('span', { class: 'mi-label' }, l), h('span', { class: 'mi-hint' }, hint)))
    const pop = h('div', { class: 'popover menu-pop zoom-menu', role: 'menu' },
      h('div', { class: 'menu-head' }, 'Page size'),
      fit('width', 'Fit width', 'Follows the space beside the panel'), fit('page', 'Fit page', 'The whole page on screen'),
      h('div', { class: 'menu-head' }, 'Fixed zoom (panels never change it)'),
      h('div', { class: 'zoom-grid' }, [.5, .75, 1, 1.25, 1.5, 2].map(k => h('button', { class: 'menu-item' + (m === 'fixed' && z === k * 100 ? ' on' : ''), 'data-zoom': k, onclick: () => { pop.remove(); v.setZoom(k) } }, k * 100 + '%'))),
      m === 'fixed' ? null : h('button', { class: 'menu-item', 'data-zoom': 'keep', onclick: () => { pop.remove(); v.setZoom(v.zoom) } }, `Keep ${z}%`))
    popMenu(pop, anchor, { align: 'right' })
  },
  titlePop(anchor) {
    const b = this.book, i = this.lastInfo
    popMenu(h('div', { class: 'popover title-pop' }, h('b', { class: 'no-i18n' }, b.title), b.author ? h('div', { class: 'muted no-i18n' }, b.author) : null,
      i.section ? h('div', { class: 'tp-sec no-i18n' }, i.section) : null, h('div', { class: 'muted small' }, i.label || ''),
      h('div', { class: 'row' }, h('button', { class: 'btn small', onclick: () => { document.querySelector('.title-pop')?.remove(); this.openPanel('toc') } }, icon('toc', 14), ' Contents'),
        h('button', { class: 'btn small', onclick: () => { document.querySelector('.title-pop')?.remove(); this.goToPrompt() } }, icon('chevR', 14), ' Go to page…'))), anchor)
  },

  // ------------------------------------------------------------------ go to page: says which number it wants
  goToPrompt() {
    const v = this.viewer, pdf = this.book.format === 'pdf', opener = document.activeElement
    const range = pdf && v.hasLabels ? v.labelRange : null
    let kind = range && store.get('marginalia.gotoKind') === 'book' ? 'book' : 'pdf'
    const input = h('input', { class: 'input', inputmode: 'text', autocomplete: 'off', 'aria-label': 'Page number' })
    const hint = h('div', { class: 'muted small goto-hint' }), pick = h('div', { class: 'goto-pick row wrap' })
    const seg = range ? h('div', { class: 'seg goto-kind', role: 'group', 'aria-label': 'Which number' }, [['pdf', 'PDF page'], ['book', 'Printed page']].map(([k, l]) =>
      h('button', { class: 'seg-btn', 'data-kind': k, onclick: () => { kind = k; store.set('marginalia.gotoKind', k); paint(); input.focus() } }, l))) : null
    const find = () => {
      const q = input.value.trim(); if (!q) return []
      if (!pdf) return null
      if (kind === 'book') return v.pagesWithLabel(q)
      const n = /^\d+$/.test(q) ? +q : NaN; return n >= 1 && n <= v.pageCount ? [n - 1] : []
    }
    const go = i => { m.close(); this.jump(() => v.goTo({ page: i })) }
    const paint = () => {
      seg?.querySelectorAll('button').forEach(b => { b.classList.toggle('on', b.dataset.kind === kind); b.setAttribute('aria-pressed', String(b.dataset.kind === kind)) })
      input.placeholder = !pdf ? 'e.g. 50%' : kind === 'book' ? `e.g. ${v.labelOf(v.currentPage) || range[1]}` : 'e.g. 42'
      const q = input.value.trim(), hits = find()
      pick.replaceChildren()
      hint.textContent = !pdf ? 'Percent (0–100%) or page number'
        : !q ? (kind === 'book' ? `The number printed on the page (${range[0]} … ${range[1]})` : `The page of the PDF file, 1–${v.pageCount}` + (range ? ' — not the number printed on the page' : ''))
        : !hits.length ? (kind === 'book' ? `No page is printed “${q}” in this book` : `Type a number from 1 to ${v.pageCount}`)
        : hits.length > 1 ? `“${q}” is printed on ${hits.length} pages — pick one:` : `→ ${v.pageName(hits[0])}`
      if (hits?.length > 1) pick.append(...hits.map(i => h('button', { class: 'btn small', onclick: () => go(i) }, v.pageName(i))))
    }
    const enter = () => {
      const q = input.value.trim(); if (!q) return
      if (pdf) { const hits = find(); if (hits.length === 1) go(hits[0]); else paint(); return }
      const n = parseFloat(q.replace(',', '.')); if (isNaN(n)) return
      m.close()
      this.jump(() => /%/.test(q) || !v.book?.pageList?.length ? v.goToFraction(Math.max(0, Math.min(1, n / 100))) : v.goToPage(n))
    }
    input.addEventListener('input', paint)
    input.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); enter() } })
    const m = modal({ title: 'Go to page', body: h('div', { class: 'goto-box' }, seg, input, hint, pick), actions: [{ label: 'Cancel' }, { label: 'Go', primary: true, onclick: () => { enter(); return false } }] })
    m.el._opener = opener
    paint(); setTimeout(() => input.focus(), 30)
  },

  // ------------------------------------------------------------------ sources: go there, and back again
  /** “Section · Book p. 4 · PDF 9/96” of an anchor — its own page, not the page you happen to be on. */
  labelFor(anchor) {
    const v = this.viewer
    if (this.book?.format === 'pdf' && anchor?.page != null && v?.pageName) return [v.sectionTitle(anchor.page), v.pageName(anchor.page)].filter(Boolean).join(' · ')
    return this.locationLabel()
  },
  /** Readable name of a [p. N] / [§N] marker. N is always the physical page. */
  refName(kind, n) { return kind === '§' ? `§${n}` : this.viewer?.pageShort && n >= 1 && n <= this.viewer.pageCount ? this.viewer.pageShort(n - 1) : `p. ${n}` },
  goToCitation(kind, n) {
    const v = this.viewer; if (!v) return
    this.jump(() => v.goToCitation(kind, n), kind === 'p' && this.book.format === 'pdf' ? { page: n - 1, rects: [] } : null)
  },
  goToAnchor(a) { if (this.viewer && a) this.jump(() => this.viewer.goToAnchor(a), a) },
  /** Every jump keeps the reading position you came from and offers the way back. */
  jump(go, anchor = null) {
    const v = this.viewer; if (!v) return
    const from = v.location(), name = this.lastInfo?.label || ''
    // a window that covers most of the page (exam, chat on a phone) would hide the source: it steps aside and comes back with the pill
    const vr = this.viewerWrap.getBoundingClientRect(), covers = w => { const r = w.getBoundingClientRect(), a = Math.max(0, Math.min(r.right, vr.right) - Math.max(r.left, vr.left)) * Math.max(0, Math.min(r.bottom, vr.bottom) - Math.max(r.top, vr.top)); return a > vr.width * vr.height * 0.45 }
    const wins = [...document.querySelectorAll('.floatwin')].filter(w => getComputedStyle(w).display !== 'none' && (w.classList.contains('max') || covers(w)))
    wins.forEach(w => { w.style.display = 'none' })
    this.makeRoom()
    go()
    if (anchor) requestAnimationFrame(() => v.flash?.(anchor))
    const to = v.location()
    if (!wins.length && this.book.format === 'pdf' && to.page === from.page && Math.abs((to.offset || 0) - (from.offset || 0)) < 0.35) return
    this.offerBack(this.backTo || { from, name }, wins)
  },
  offerBack(at, wins = []) {
    this.backTo = at
    const hidden = [...(this._backWins || []), ...wins]; this._backWins = hidden
    this.backPill?.remove()
    const done = () => { this.backPill?.remove(); this.backPill = null; this.backTo = null; this._backWins = null }
    const back = () => { hidden.forEach(w => { w.style.display = '' }); done(); this.viewer?.goTo(this.book.format === 'pdf' ? at.from : (at.from.cfi || at.from)) }
    this.goBack = back
    const t = hidden.length ? hidden.at(-1).querySelector('.fw-title')?.textContent : ''
    this.backPill = h('div', { class: 'back-pill' }, h('button', { class: 'bp-go', title: 'Back to where you were reading (Alt + ←)', onclick: back }, icon('back', 15), h('span', {}, hidden.length ? 'Back to: ' : 'Back to '), h('span', { class: hidden.length ? 'no-i18n' : '' }, t || at.name)),
      hidden.length ? null : h('button', { class: 'bp-x', title: 'Stay here', 'aria-label': 'Stay here', onclick: done }, icon('x', 14)))
    this.viewerWrap.append(this.backPill)
    this._backPage = this.viewer?.currentPage
  },
}
