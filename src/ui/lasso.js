// Freehand lasso overlay: draw a loop around text/figures with mouse, finger or pen.
import { h } from './dom.js'
import { bboxOf } from '../reader/emitter.js'

export class Lasso {
  active = false
  #el; #svg; #path; #pts = []; #drawing = false; #onDone
  constructor(host, onDone) {
    this.#onDone = onDone
    this.#el = h('div', { class: 'lasso-layer' })
    this.#svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
    this.#path = document.createElementNS('http://www.w3.org/2000/svg', 'path')
    this.#path.setAttribute('class', 'lasso-path')
    this.#svg.append(this.#path)
    this.#el.append(this.#svg, h('div', { class: 'lasso-hint' }, 'Draw a circle around text or a graph'))
    host.append(this.#el)
    this.#el.addEventListener('pointerdown', this.#down)
    this.#el.addEventListener('pointermove', this.#move)
    this.#el.addEventListener('pointerup', this.#up)
    this.#el.addEventListener('pointercancel', () => { this.#drawing = false; this.clear() })
  }
  toggle(on = !this.active) {
    this.active = on
    this.#el.classList.toggle('on', on)
    if (!on) this.clear()
    return on
  }
  clear() { this.#pts = []; this.#path.setAttribute('d', ''); this.#el.classList.remove('has-shape') }
  #down = e => {
    if (e.button > 0) return
    e.preventDefault()
    this.#el.setPointerCapture(e.pointerId)
    this.#drawing = true
    this.#pts = [{ x: e.clientX, y: e.clientY }]
    this.#el.classList.add('drawing'); this.#el.classList.remove('has-shape')
    this.#redraw()
  }
  #move = e => {
    if (!this.#drawing) return
    const evs = e.getCoalescedEvents?.() ?? [e]
    for (const ev of evs) {
      const last = this.#pts[this.#pts.length - 1]
      if (Math.hypot(ev.clientX - last.x, ev.clientY - last.y) > 2) this.#pts.push({ x: ev.clientX, y: ev.clientY })
    }
    this.#redraw()
  }
  #up = () => {
    if (!this.#drawing) return
    this.#drawing = false
    this.#el.classList.remove('drawing')
    const bb = bboxOf(this.#pts)
    if (this.#pts.length < 6 || bb.width < 12 || bb.height < 8) { this.clear(); return }
    this.#el.classList.add('has-shape')
    this.#redraw(true)
    this.#onDone([...this.#pts], bb)
  }
  #redraw(close) {
    const r = this.#el.getBoundingClientRect()
    const d = this.#pts.map((p, i) => `${i ? 'L' : 'M'}${(p.x - r.left).toFixed(1)},${(p.y - r.top).toFixed(1)}`).join('') + (close ? 'Z' : '')
    this.#path.setAttribute('d', d)
  }
}
