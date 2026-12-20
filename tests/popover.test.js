// @vitest-environment happy-dom
import { describe, it, expect } from 'vitest'
const { placePopover } = await import('../src/ui/dom.js')
const fakePop = (w, ht) => { const p = document.createElement('div'); Object.defineProperty(p, 'offsetWidth', { get: () => Math.min(w, parseFloat(p.style.maxWidth) || w) }); Object.defineProperty(p, 'offsetHeight', { get: () => Math.min(ht, parseFloat(p.style.maxHeight) || ht) }); document.body.append(p); return p }
const rect = (left, top, w = 40, hh = 30) => ({ left, top, right: left + w, bottom: top + hh, width: w, height: hh })

describe('popover placement', () => {
  for (const W of [320, 360, 390, 412]) it(`stays on screen at ${W} px (the notes “add book” menu was at −20 px)`, () => {
    globalThis.innerWidth = W; globalThis.innerHeight = 700
    const p = fakePop(340, 300)
    placePopover(p, rect(20, 90))
    const left = parseFloat(p.style.left)
    expect(left).toBeGreaterThanOrEqual(8)
    expect(left + p.offsetWidth).toBeLessThanOrEqual(W - 8 + 0.01)
  })
  it('opens above when there is no room below, and scrolls if it cannot fit', () => {
    globalThis.innerWidth = 800; globalThis.innerHeight = 600
    const p = fakePop(200, 560)
    placePopover(p, rect(100, 540))
    expect(parseFloat(p.style.top)).toBeLessThan(540)
    expect(parseFloat(p.style.top)).toBeGreaterThanOrEqual(8)
    expect(p.style.overflowY).toBe('auto')
  })
  it('right-aligns to the trigger', () => {
    globalThis.innerWidth = 1200; globalThis.innerHeight = 800
    const p = fakePop(300, 200)
    placePopover(p, rect(900, 50, 60), { align: 'right' })
    expect(parseFloat(p.style.left)).toBe(660)
  })
})
