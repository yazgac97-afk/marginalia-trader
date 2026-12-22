// A3 · the + buttons inside an answer never sit on text or maths, at 100/125/150 % text, in every layout.
import { test, expect, openBookAt, openPanel, settle, LONG_ANSWER } from './helpers.mjs'

/** Sum of the overlap areas between every + button and every text line box / rendered formula box. */
const overlaps = page => page.evaluate(async () => {
  await document.fonts.ready
  const body = document.querySelector('.md[data-editable]'), out = []
  const lines = []
  const tw = document.createTreeWalker(body, NodeFilter.SHOW_TEXT, { acceptNode: n => n.nodeValue.trim() && !n.parentElement.closest('.mdb-tools, .katex-mathml, .katex') ? 1 : 2 })
  let n; while ((n = tw.nextNode())) { const r = document.createRange(); r.selectNodeContents(n); for (const c of r.getClientRects()) if (c.width > 0) lines.push([c, n.nodeValue.trim().slice(0, 30)]) }
  for (const k of body.querySelectorAll('.katex-html')) {
    const host = k.closest('.katex-display, .math-wide'), clip = host?.getBoundingClientRect(), c = k.getBoundingClientRect()
    const l = clip ? Math.max(c.left, clip.left) : c.left, r = clip ? Math.min(c.right, clip.right) : c.right
    lines.push([{ left: l, right: r, top: c.top, bottom: c.bottom }, 'math ' + k.textContent.slice(0, 20)])
  }
  const btns = [...body.querySelectorAll('.mdb-plus')]
  let seen = 0
  for (const b of btns) {
    b.closest('.mdb').dispatchEvent(new MouseEvent('mouseover', { bubbles: true }))
    const r = b.getBoundingClientRect(); if (!r.width) continue
    seen++
    for (const [c, t] of lines) { const w = Math.min(r.right, c.right) - Math.max(r.left, c.left), h = Math.min(r.bottom, c.bottom) - Math.max(r.top, c.top); if (w > .5 && h > .5) out.push(`${t} (${Math.round(w)}×${Math.round(h)})`) }
  }
  return { out, seen, btns: btns.length }
})

for (const [pct, px] of [[100, 14.5], [125, 18], [150, 21.75]]) test(`A3.1 no + button covers text or maths at ${pct}%`, async ({ page, ai }) => {
  await openBookAt(page, 9, { local: { 'marginalia.aiFont': String(px) } })
  await openPanel(page, 'ai')
  await page.evaluate(() => window.marginalia.reader.ai.run('explain', { scope: 'page' }))
  await page.waitForSelector('.md[data-editable] .mdb >> text=LAST-PARAGRAPH'); await settle(page)
  // show the buttons the way a hover does, on every block at once
  await page.addStyleTag({ content: '.md .mdb > .mdb-tools { display: flex !important; }' })
  await page.locator('.md[data-editable]').first().evaluate(e => e.closest('.msg')?.classList.remove('closed'))
  const r = await overlaps(page)
  expect(r.seen, 'buttons shown').toBe(r.btns); expect(r.btns).toBeGreaterThan(6); expect(r.out).toEqual([])
  const wide = await page.evaluate(() => { const b = document.querySelector('.md[data-editable]').getBoundingClientRect(); const d = [...document.querySelectorAll('.md[data-editable] .katex-display')].find(x => x.scrollWidth > x.clientWidth + 4); return { panel: document.querySelector('.ai-chat').scrollWidth - document.querySelector('.ai-chat').clientWidth, own: d ? getComputedStyle(d).overflowX : 'fits', b: b.width } })
  expect(wide.panel, 'the answer list scrolls sideways').toBeLessThanOrEqual(1); expect(['auto', 'scroll', 'fits']).toContain(wide.own)
})

test('A3.2 an example asked on paragraph 2 lands under paragraph 2; Undo removes only that', async ({ page, ai }) => {
  ai.reply = r => /<selected>/.test(r.last) ? 'ADDED-EXAMPLE with $0.55$.' : LONG_ANSWER
  await openBookAt(page, 9); await openPanel(page, 'ai')
  await page.evaluate(() => window.marginalia.reader.ai.run('explain', { scope: 'page' }))
  await page.waitForSelector('.md[data-editable] .mdb >> text=LAST-PARAGRAPH')
  const md0 = await page.evaluate(() => window.marginalia.reader.ai.messages.at(-1).display)
  await page.evaluate(() => { const r = window.marginalia.reader; return r.notes.quickSave({ body: r.ai.messages.at(-1).display, excerpt: '', anchor: r.ai.messages.at(-1).anchor, label: 'x', source: 'AI answer' }) })
  const p2 = page.locator('.md[data-editable] .mdb').nth(1); await p2.scrollIntoViewIfNeeded(); await p2.hover()
  await p2.locator('.mdb-plus').click(); await page.locator('.mdb-pop .menu-item', { hasText: 'Numerical example' }).click()
  await page.waitForFunction(() => document.querySelectorAll('.md[data-editable] .mdb.is-addon:not(.pending)').length === 1)
  const order = await page.locator('.md[data-editable] .mdb').evaluateAll(e => e.slice(0, 4).map(x => (x.classList.contains('is-addon') ? 'ADDON:' : '') + x.textContent.trim().slice(0, 18)))
  expect(order[1]).toMatch(/^With/); expect(order[2]).toMatch(/^ADDON:/)
  await page.locator('#toast .toast-act').click()
  await page.waitForFunction(() => !document.querySelector('.md[data-editable] .mdb.is-addon'))
  expect(await page.evaluate(() => window.marginalia.reader.ai.messages.at(-1).display.trim())).toBe(md0.trim())
  expect(await page.evaluate(async () => { const { db } = await import('/src/db.js'); return (await db.notes(window.marginalia.reader.book.id)).length })).toBe(1)
})
