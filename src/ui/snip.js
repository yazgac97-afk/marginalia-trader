// Area grab ("snip"): press and hold the mouse on the page, then drag a rectangle.
// Also an explicit mode (S key / toolbar button) where any drag grabs at once — works with touch and pen.
import { h } from './dom.js'
import { settings } from '../settings.js'

const HOLD_MS = 550      // how long to hold still before the grab starts
const SLOP = 6           // px the pointer may wobble while holding
const MIN_W = 14, MIN_H = 10
const TOUCH_SLOP = 10    // a finger wobbles more than a mouse

export class Snipper {
  active = false          // explicit grab mode
  enabled = () => true    // reader can veto (e.g. while the lasso is on)
  #el; #rect; #ring; #hint; #size; #svg; #path
  #hold = null            // { x, y, timer, doc, offset }
  #drag = null            // { x0, y0, x1, y1, doc, offset }
  #justGrabbed = 0
  #watched = new WeakSet()
  #onGrab

  constructor(host, onGrab) {
    this.host = host
    this.#onGrab = onGrab
    this.#rect = h('div', { class: 'snip-rect' }, this.#size = h('span', { class: 'snip-size' }))
    this.#ring = h('div', { class: 'snip-ring' })
    this.#hint = h('div', { class: 'snip-hint' }, 'Drag over the area to grab · Esc cancels')
    this.#svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
    this.#svg.setAttribute('class', 'snip-free')
    this.#path = document.createElementNS('http://www.w3.org/2000/svg', 'path')
    this.#svg.append(this.#path)
    this.#el = h('div', { class: 'snip-layer' }, this.#rect, this.#svg, this.#hint)
    host.append(this.#el, this.#ring)
    this.#el.addEventListener('pointerdown', this.#overlayDown)
    this.#el.addEventListener('pointermove', e => this.#moveTo(e.clientX, e.clientY))
    this.#el.addEventListener('pointerup', e => this.#finish(e.clientX, e.clientY))
    this.#el.addEventListener('pointercancel', () => this.cancel())
    this.#el.addEventListener('contextmenu', e => { e.preventDefault(); this.cancel() })
    document.addEventListener('keydown', this.#onKey, true)
  }

  destroy() { document.removeEventListener('keydown', this.#onKey, true); this.#el.remove(); this.#ring.remove() }

  /** True for a short moment after a grab, so the click that ends it isn't treated as a page tap. */
  get recent() { return Date.now() - this.#justGrabbed < 450 }

  toggle(on = !this.active) {
    this.active = on
    this.#el.classList.toggle('on', on)
    this.#el.classList.toggle('explicit', on)
    if (!on) this.#reset()
    return on
  }

  cancel() {
    const wasExplicit = this.active
    this.#reset()
    if (wasExplicit) this.toggle(false)
  }

  /**
   * Listen for press-and-hold inside a document. offset() returns the position of the document's
   * frame in top-level coordinates (null/undefined for the top document itself).
   * within: optional element that must contain the press (top document only).
   */
  watch(doc, offset = null, within = null) {
    if (!doc || this.#watched.has(doc)) return
    this.#watched.add(doc)
    const toTop = (e) => { const o = offset?.() || { left: 0, top: 0 }; return { x: e.clientX + o.left, y: e.clientY + o.top } }
    doc.addEventListener('pointerdown', e => {
      if (!settings.snipHold || this.active || !this.enabled()) return
      if (e.button !== 0 || e.pointerType === 'touch' || e.ctrlKey || e.metaKey || e.altKey || e.shiftKey) return
      const t = e.target
      if (within && !within.contains(t)) return
      if (t.closest?.('a, button, input, textarea, select, [contenteditable], .nav-arrow, .hl')) return
      this.#cancelHold()
      const p = toTop(e)
      const hold = { x: p.x, y: p.y, cx: e.clientX, cy: e.clientY, doc, offset }
      hold.ringT = setTimeout(() => this.#showRing(p.x, p.y), 170)
      hold.timer = setTimeout(() => this.#beginFromHold(hold), HOLD_MS)
      this.#hold = hold
    }, true)
    doc.addEventListener('pointermove', e => {
      if (e.pointerType === 'touch' && (this.#hold?.touch || this.#drag?.touch)) return // handled by the touch events below
      if (this.#hold && this.#hold.doc === doc) {
        if (Math.hypot(e.clientX - this.#hold.cx, e.clientY - this.#hold.cy) > SLOP) this.#cancelHold()
        return
      }
      if (this.#drag && this.#drag.doc === doc) { const p = toTop(e); e.preventDefault(); this.#moveTo(p.x, p.y) }
    }, true)
    doc.addEventListener('pointerup', e => {
      if (e.pointerType === 'touch' && (this.#hold?.touch || this.#drag?.touch)) return
      if (this.#hold && this.#hold.doc === doc) { this.#cancelHold(); return }
      if (this.#drag && this.#drag.doc === doc) { const p = toTop(e); e.preventDefault(); e.stopPropagation(); this.#finish(p.x, p.y) }
    }, true)
    // Swallow the click that ends a grab (would otherwise turn the page / toggle focus mode)
    doc.addEventListener('click', e => { if (this.recent) { e.preventDefault(); e.stopPropagation() } }, true)
    doc.addEventListener('selectstart', e => { if (this.#drag || this.#hold?.touch) e.preventDefault() }, true)
    // 8.5 phones: long-press the page (hold still), then stretch a box with the finger. Lift without moving = select that word.
    const touchPt = t => { const o = offset?.() || { left: 0, top: 0 }; return { x: t.clientX + o.left, y: t.clientY + o.top } }
    doc.addEventListener('touchstart', e => {
      if (settings.touchHold === 'select' || this.active || !this.enabled() || e.touches.length !== 1) { if (this.#hold?.touch) this.#cancelHold(); return }
      const t = e.target
      if (within && !within.contains(t)) return
      if (t.closest?.('a, button, input, textarea, select, [contenteditable], .nav-arrow, .sel-popup, .lasso-sheet, .popover')) return
      const sel = doc.getSelection?.()
      if (sel && !sel.isCollapsed) return // adjusting an existing selection
      this.#cancelHold()
      const tc = e.touches[0], p = touchPt(tc)
      const hold = { x: p.x, y: p.y, cx: tc.clientX, cy: tc.clientY, doc, offset, touch: true }
      this.#noSelect(doc, true)
      hold.ringT = setTimeout(() => this.#showRing(p.x, p.y), 200)
      hold.timer = setTimeout(() => {
        if (this.#hold !== hold) return
        try { navigator.vibrate?.(12) } catch {}
        this.#beginFromHold(hold)
        if (this.#drag) { this.#drag.touch = true; this.#drag.cx = hold.cx; this.#drag.cy = hold.cy; this.#drag.tdoc = doc }
        this.#hint.textContent = 'Drag to stretch the box · lift to grab'
      }, HOLD_MS)
      this.#hold = hold
    }, { capture: true, passive: true })
    doc.addEventListener('touchmove', e => {
      const tc = e.touches[0]
      if (!tc) return
      if (this.#hold?.touch && this.#hold.doc === doc) {
        if (Math.hypot(tc.clientX - this.#hold.cx, tc.clientY - this.#hold.cy) > TOUCH_SLOP) { this.#cancelHold(); this.#noSelect(doc, false) } // scrolling
        return
      }
      if (this.#drag?.touch && this.#drag.tdoc === doc) {
        if (e.cancelable) e.preventDefault()
        e.stopImmediatePropagation()
        const p = touchPt(tc); this.#moveTo(p.x, p.y)
      }
    }, { capture: true, passive: false })
    const touchEnd = e => {
      if (this.#hold?.touch && this.#hold.doc === doc) { this.#cancelHold(); this.#noSelect(doc, false); return }
      if (!(this.#drag?.touch && this.#drag.tdoc === doc)) return
      if (e.cancelable) e.preventDefault()
      e.stopImmediatePropagation()
      const tc = e.changedTouches[0], d = this.#drag
      this.#noSelect(doc, false)
      if (e.type === 'touchcancel') { this.cancel(); return }
      const p = touchPt(tc)
      if (Math.hypot(tc.clientX - d.cx, tc.clientY - d.cy) < 14) { // no drag: behave like a normal long-press → select the word
        this.#justGrabbed = Date.now(); this.#reset(); this.#hint.textContent = 'Drag over the area to grab · Esc cancels'
        this.#selectWordAt(doc, d.cx, d.cy)
        return
      }
      this.#hint.textContent = 'Drag over the area to grab · Esc cancels'
      this.#finish(p.x, p.y)
    }
    doc.addEventListener('touchend', touchEnd, { capture: true, passive: false })
    doc.addEventListener('touchcancel', touchEnd, { capture: true, passive: false })
    doc.addEventListener('contextmenu', e => { if (this.#hold?.touch || this.#drag?.touch || (this.recent && Date.now() - this.#justGrabbed < 900)) { e.preventDefault(); e.stopImmediatePropagation() } }, true)
    doc.addEventListener('dragstart', e => { if (this.#hold || this.#drag) { e.preventDefault(); this.#cancelHold() } }, true)
    doc.addEventListener('keydown', this.#onKey, true)
  }

  // ---------------------------------------------------------------- internals
  #noSelect(doc, on) {
    const el = doc.documentElement
    if (!el) return
    if (on) { el.style.setProperty('-webkit-user-select', 'none'); el.style.setProperty('user-select', 'none'); el.style.setProperty('-webkit-touch-callout', 'none') }
    else { el.style.removeProperty('-webkit-user-select'); el.style.removeProperty('user-select'); el.style.removeProperty('-webkit-touch-callout') }
  }
  /** Long-press without dragging: select the word under the finger (the usual text menu opens). */
  #selectWordAt(doc, x, y) {
    try {
      const r = doc.caretRangeFromPoint?.(x, y) || (() => { const p = doc.caretPositionFromPoint?.(x, y); if (!p) return null; const rr = doc.createRange(); rr.setStart(p.offsetNode, p.offset); return rr })()
      const node = r?.startContainer
      if (!node || node.nodeType !== 3) return
      const txt = node.data
      let a = r.startOffset, b = r.startOffset
      while (a > 0 && /[\p{L}\p{N}'’-]/u.test(txt[a - 1])) a--
      while (b < txt.length && /[\p{L}\p{N}'’-]/u.test(txt[b])) b++
      if (b <= a) return
      const range = doc.createRange(); range.setStart(node, a); range.setEnd(node, b)
      const sel = doc.getSelection(); sel.removeAllRanges(); sel.addRange(range)
    } catch (e) { console.warn('select word', e) }
  }
  #onKey = e => { if (e.key === 'Escape' && (this.#drag || this.active)) { e.preventDefault(); e.stopPropagation(); this.cancel() } }

  #showRing(x, y) {
    const r = this.host.getBoundingClientRect()
    this.#ring.style.left = (x - r.left) + 'px'; this.#ring.style.top = (y - r.top) + 'px'
    this.#ring.classList.remove('go'); void this.#ring.offsetWidth; this.#ring.classList.add('go')
  }
  #cancelHold() {
    if (!this.#hold) return
    clearTimeout(this.#hold.timer); clearTimeout(this.#hold.ringT)
    this.#hold = null
    this.#ring.classList.remove('go')
  }
  #beginFromHold(hold) {
    if (this.#hold !== hold) return
    this.#hold = null
    try { hold.doc.getSelection()?.removeAllRanges() } catch {}
    try { document.getSelection()?.removeAllRanges() } catch {}
    this.#begin(hold.x, hold.y, hold.doc)
    this.#ring.classList.remove('go')
  }
  #overlayDown = e => {
    if (e.button > 0) return
    e.preventDefault()
    this.#el.setPointerCapture?.(e.pointerId)
    this.#begin(e.clientX, e.clientY, null)
  }
  get #free() { return settings.snipShape === 'free' }
  #begin(x, y, doc) {
    this.#drag = { x0: x, y0: y, x1: x, y1: y, doc, pts: [{ x, y }] }
    this.#el.classList.toggle('free', this.#free)
    this.#el.classList.add('on', 'dragging')
    this.#draw()
  }
  #moveTo(x, y) {
    if (!this.#drag) return
    this.#drag.x1 = x; this.#drag.y1 = y
    const last = this.#drag.pts[this.#drag.pts.length - 1]
    if (Math.hypot(x - last.x, y - last.y) > 2) this.#drag.pts.push({ x, y })
    try { this.#drag.doc?.getSelection()?.removeAllRanges() } catch {}
    this.#draw()
  }
  #box() {
    const d = this.#drag
    if (this.#free && d.pts.length > 2) {
      const xs = d.pts.map(p => p.x), ys = d.pts.map(p => p.y)
      const left = Math.min(...xs), top = Math.min(...ys), width = Math.max(...xs) - left, height = Math.max(...ys) - top
      return { left, top, width, height, right: left + width, bottom: top + height }
    }
    const left = Math.min(d.x0, d.x1), top = Math.min(d.y0, d.y1)
    const width = Math.abs(d.x1 - d.x0), height = Math.abs(d.y1 - d.y0)
    return { left, top, width, height, right: left + width, bottom: top + height }
  }
  #draw() {
    const b = this.#box(), r = this.host.getBoundingClientRect()
    Object.assign(this.#rect.style, { left: b.left - r.left + 'px', top: b.top - r.top + 'px', width: b.width + 'px', height: b.height + 'px' })
    this.#size.textContent = `${Math.round(b.width)} × ${Math.round(b.height)}`
    if (this.#free) this.#path.setAttribute('d', this.#drag.pts.map((p, i) => `${i ? 'L' : 'M'}${(p.x - r.left).toFixed(1)},${(p.y - r.top).toFixed(1)}`).join(''))
  }
  async #finish(x, y) {
    if (!this.#drag) return
    this.#moveTo(x, y)
    const b = this.#box()
    const pts = this.#free && this.#drag.pts.length > 5 ? this.#drag.pts.slice() : null
    const explicit = this.active
    this.#justGrabbed = Date.now()
    this.#reset()
    if (explicit) this.toggle(false)
    if (b.width < MIN_W || b.height < MIN_H) return
    // clip to the host (the visible reading area)
    const hr = this.host.getBoundingClientRect()
    const bb = { left: Math.max(b.left, hr.left), top: Math.max(b.top, hr.top), right: Math.min(b.right, hr.right), bottom: Math.min(b.bottom, hr.bottom) }
    bb.width = bb.right - bb.left; bb.height = bb.bottom - bb.top
    if (bb.width < MIN_W || bb.height < MIN_H) return
    // let the overlay disappear before anything takes a screenshot
    await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)))
    try { await this.#onGrab(bb, pts) } finally { this.#flash(bb) }
  }
  #flash(bb) {
    const r = this.host.getBoundingClientRect()
    const f = h('div', { class: 'snip-flash', style: { left: bb.left - r.left + 'px', top: bb.top - r.top + 'px', width: bb.width + 'px', height: bb.height + 'px' } })
    this.host.append(f)
    setTimeout(() => f.remove(), 700)
  }
  #reset() {
    this.#cancelHold()
    this.#drag = null
    this.#el.classList.remove('dragging')
    if (!this.active) this.#el.classList.remove('on')
    Object.assign(this.#rect.style, { width: '0px', height: '0px' })
    this.#path.setAttribute('d', '')
  }
}
