// D1 · 8.15: what you select is what gets selected. A book whose lines are stored in a shuffled order, with a fraction and two columns.
import { test, expect, boot, importBook, gotoPdf, settle, isDesktop } from './helpers.mjs'
import { makeHardBook } from './fixture-pdf.mjs'

let hard; const open = async (page, n = 1) => { await boot(page); await importBook(page, hard ||= await makeHardBook()); await gotoPdf(page, n); await page.waitForTimeout(2700) }
/** Box of a word on screen (its letters). */
const box = (page, w) => page.evaluate(w => { for (const s of document.querySelectorAll('.textLayer > span')) { const n = s.firstChild, a = n?.data?.indexOf(w) ?? -1; if (a < 0) continue; const R = document.createRange(); R.setStart(n, a); R.setEnd(n, a + w.length); const b = R.getBoundingClientRect(); return { l: b.left, t: b.top, r: b.right, b: b.bottom, m: (b.top + b.bottom) / 2 } } }, w)
const drag = async (page, a, z) => {
  await page.evaluate(() => { const r = window.marginalia.reader; r.viewer.clearSelection(); r.hideSelectionPopup(); r.lastSel = null }); await page.waitForTimeout(260)
  await page.mouse.move(...a); await page.mouse.down(); await page.mouse.move((a[0] + z[0]) / 2, (a[1] + z[1]) / 2, { steps: 5 }); await page.mouse.move(...z, { steps: 5 }); await page.mouse.up()
  await page.waitForFunction(() => window.marginalia.reader.lastSel?.text); return page.evaluate(() => window.marginalia.reader.lastSel)
}
const lines = (s, re = /P\d\d/g) => s.text.match(re) || []
const P = (a, b, p = 'P') => Array.from({ length: b - a + 1 }, (_, i) => p + String(a + i).padStart(2, '0'))

test.describe('with the mouse', () => {
  test.beforeEach(({}, info) => test.skip(!isDesktop(info), 'mouse'))
  test('D1.1 only the lines between press and release, wherever the hand starts and stops', async ({ page }) => {
    await open(page); const a = await box(page, 'P03'), z = await box(page, 'E06'), pg = await page.locator('.pdf-page[data-i="0"]').boundingBox()
    const starts = { 'on the word': [a.l + 1, a.m], 'just above it': [a.l + 1, a.t - 1], 'left margin': [pg.x + 12, a.m] }, ends = { 'on the word': [z.r - 1, z.m], 'past the line end': [z.r + 40, z.m], 'right margin': [pg.x + pg.width - 8, z.m], 'just below it': [z.r - 1, z.b + 1], 'beside the page': [pg.x + pg.width + 60, z.m] }
    for (const [sn, s] of Object.entries(starts)) for (const [en, e] of Object.entries(ends)) {
      const got = await drag(page, s, e), h = pg.height, name = `${sn} → ${en}`
      expect(lines(got), name).toEqual(P(3, 6)); expect(got.text.startsWith('P03') && got.text.endsWith('E06'), name + ': ' + got.text.slice(-20)).toBe(true)
      for (const r of got.anchor.rects) { expect(pg.y + (r.y + r.h / 2) * h, name).toBeGreaterThan(a.t - 2); expect(pg.y + (r.y + r.h / 2) * h, name).toBeLessThan(z.b + 2) }
      expect(got.anchor.rects.length, name + ': one bar per line').toBe(4)
      const back = await drag(page, e, s); expect(lines(back), name + ', backwards').toEqual(P(3, 6))
    }
  })
  test('D1.2 the saved highlight is exactly the selection; nothing else is painted', async ({ page }) => {
    await open(page); const a = await box(page, 'P14'), z = await box(page, 'E15')
    const got = await drag(page, [a.l - 30, a.t - 1], [z.r + 30, z.m]); expect(lines(got)).toEqual(['P14', 'P15'])
    await page.locator('.sel-popup .sp-hl').click(); await expect(page.locator('.hl')).toHaveCount(2)
    const q = await page.evaluate(async () => { const { db } = await import('/src/db.js'); return (await db.quotes(window.marginalia.reader.book.id)).map(q => [q.text, q.anchor.rects]) })
    expect(q).toHaveLength(1); expect(q[0]).toEqual([got.text, got.anchor.rects])
    for (const b of await page.locator('.hl').evaluateAll(e => e.map(x => x.getBoundingClientRect().toJSON()))) { expect(b.top).toBeGreaterThan(a.t - 3); expect(b.bottom).toBeLessThan(z.b + 3); expect(b.left).toBeGreaterThan(a.l - 3) }
  })
  test('D1.3 a fraction is one line: top, then bottom, and the lines around it stay out', async ({ page }) => {
    await open(page); const a = await box(page, 'rho'), z = await box(page, '+ 1')
    const got = await drag(page, [a.l + 1, a.m], [z.r - 1, z.m]); expect(got.text.replace(/\s+/g, ' ')).toBe('rho = Cov XY sX sY + 1'); expect(got.anchor.rects).toHaveLength(1)
  })
  test('D1.4 two columns: the left one alone, then on into the right one', async ({ page }) => {
    await open(page, 2); const a = await box(page, 'L05'), z = await box(page, 'L09'), tall = page.viewportSize().height > 800
    const one = await drag(page, [a.l + 1, a.m], [z.r + 60, z.m]); expect(lines(one, /[LR]\d\d/g)).toEqual(P(5, 9, 'L'))
    if (!tall) return // the foot of the left column and the head of the right one are not on screen together
    const r = await box(page, 'R02'), l = await box(page, 'L29'), two = await drag(page, [l.l + 1, l.m], [r.r - 1, r.m]); expect(lines(two, /[LR]\d\d/g)).toEqual(['L29', 'L30', 'R01', 'R02'])
  })
  test('D1.5 copying gives the text as you read it, line by line', async ({ page, context }) => {
    await context.grantPermissions(['clipboard-read', 'clipboard-write']); await open(page)
    const a = await box(page, 'P01'), z = await box(page, 'E03'); await drag(page, [a.l + 1, a.m], [z.r - 1, z.m]); await page.keyboard.press('Control+c')
    const c = (await page.evaluate(() => navigator.clipboard.readText())).split(/\r?\n/); expect(c.map(l => l.slice(0, 3))).toEqual(['P01', 'P02', 'P03'])
  })
  test('D1.6 dragging past the bottom scrolls on and keeps selecting; double click still picks one word', async ({ page }) => {
    await open(page, 3); const a = await box(page, 'G03x01'), v = await page.locator('.pdf-scroll').boundingBox()
    await page.evaluate(() => { window.marginalia.reader.lastSel = null }); await page.mouse.move(a.l + 1, a.m); await page.mouse.down(); await page.mouse.move(a.l + 60, a.m + 60, { steps: 4 }); await page.mouse.move(a.l + 90, v.y + v.height - 2, { steps: 6 }); await page.waitForFunction(() => /^G04x/.test(getSelection().focusNode?.data || '')); await page.mouse.up()
    await page.waitForFunction(() => window.marginalia.reader.lastSel?.text); const t = await page.evaluate(() => window.marginalia.reader.lastSel.text); expect(t.startsWith('G03x01')).toBe(true); expect(t).toContain('G04x')
    await page.keyboard.press('Escape'); await gotoPdf(page, 6); const w = await box(page, 'G06x03'); await page.evaluate(() => { window.marginalia.reader.lastSel = null }); await page.mouse.dblclick((w.l + w.r) / 2, w.m)
    await expect.poll(() => page.evaluate(() => window.marginalia.reader.lastSel?.text)).toBe('G06x03')
  })
})
test('D1.10 hold still, then drag: a box is grabbed and no text gets selected', async ({ page }, info) => {
  test.skip(!isDesktop(info), 'mouse'); await open(page); const a = await box(page, 'P05'), z = await box(page, 'E08')
  await page.evaluate(() => { window.marginalia.reader.lastSel = null }); await page.mouse.move(a.l - 8, a.t - 2); await page.mouse.down(); await page.waitForTimeout(800); await page.mouse.move((a.l + z.r) / 2, a.m + 30, { steps: 5 }); expect(await page.locator('.snip-layer.dragging').count()).toBe(1); await page.mouse.move(z.r + 8, z.b + 3, { steps: 5 })
  expect(await page.evaluate(() => getSelection().toString())).toBe(''); await page.mouse.up(); await expect.poll(() => page.evaluate(() => window.marginalia.reader.grab.items.map(i => i.text).join())).toContain('P06'); expect(await page.evaluate(() => window.marginalia.reader.lastSel)).toBe(null)
})
test('D1.11 text that runs upwards beside the lines neither disturbs a selection nor gets lost', async ({ page }, info) => {
  test.skip(!isDesktop(info), 'mouse'); await open(page); const ax = await page.evaluate(() => { const s = [...document.querySelectorAll('.pdf-page[data-i="0"] .textLayer > span')].find(s => s.textContent.includes('AXISLABEL')); const r = s.getBoundingClientRect(); return { x: r.left + r.width / 2, t: r.top, b: r.bottom, h: r.height } }); expect(ax.h).toBeGreaterThan(80)
  const sel = () => page.evaluate(() => window.marginalia.reader.lastSel?.text || ''), a = await box(page, 'P05'); await page.evaluate(() => { window.marginalia.reader.lastSel = null })
  await page.mouse.move(a.l + 60, a.m); await page.mouse.down(); await page.mouse.move(ax.x + 6, ax.b - 20, { steps: 6 }); await page.mouse.move(ax.x, ax.b - 20, { steps: 3 }); expect((await page.evaluate(() => getSelection().toString())).length).toBeLessThan(900); await page.mouse.up(); await expect.poll(sel).toMatch(/P0[56]/); expect(await sel()).not.toContain('AXISLABEL')
  await page.keyboard.press('Escape'); await page.evaluate(() => { window.marginalia.reader.viewer.clearSelection(); window.marginalia.reader.lastSel = null }); await page.waitForTimeout(400)
  await page.mouse.move(ax.x, ax.b - 10); await page.mouse.down(); await page.mouse.move(ax.x, ax.t + 10, { steps: 6 }); await page.mouse.up(); await expect.poll(sel).toBe('AXISLABEL return in percent')
})
test('D1.7 no point of the page belongs to nobody, and the letters did not move', async ({ page }) => {
  await open(page, 1)
  const r = await page.evaluate(() => {
    const p = document.querySelector('.pdf-page[data-i="0"]'), b = p.getBoundingClientRect(), v = document.querySelector('.pdf-scroll').getBoundingClientRect(), miss = []
    for (let y = Math.max(b.top, v.top) + 4; y < Math.min(b.bottom, v.bottom) - 4; y += 3.7) for (let x = Math.max(b.left, 0) + 4; x < Math.min(b.right, innerWidth) - 4; x += 23.3) { const e = document.elementFromPoint(x, y); if (e?.closest('.viewer-wrap') && e.matches('.textLayer, canvas, .pdf-page')) miss.push([Math.round(x), Math.round(y)]) }
    const s = [...p.querySelectorAll('.textLayer > span')].find(s => s.textContent.startsWith('P01')), R = document.createRange(); R.selectNodeContents(s); const c = R.getBoundingClientRect()
    return { miss, x: (c.left - b.left) / b.width, y: (c.top - b.top) / b.height }
  })
  expect(r.miss.slice(0, 5)).toEqual([]); expect(r.x).toBeCloseTo(70 / 595.28, 2); expect(r.y).toBeGreaterThan(.068); expect(r.y).toBeLessThan(.09)
})
test('D1.8 a touch selection made in the page gives the same clean result', async ({ page }, info) => {
  test.skip(isDesktop(info), 'touch'); await open(page)
  await page.evaluate(() => { const f = w => [...document.querySelectorAll('.textLayer > span')].find(s => s.textContent.includes(w)).firstChild, r = document.createRange(), a = f('P11'), z = f('P13'); r.setStart(a, 0); r.setEnd(z, z.length); const s = getSelection(); s.removeAllRanges(); s.addRange(r) })
  await page.waitForFunction(() => window.marginalia.reader.lastSel?.text); const got = await page.evaluate(() => window.marginalia.reader.lastSel); expect(lines(got)).toEqual(P(11, 13)); expect(got.anchor.rects).toHaveLength(3)
})
test('D1.9 lasso text and the search mark use the letters only', async ({ page }) => {
  await open(page); const a = await box(page, 'P05'), z = await box(page, 'E05')
  const got = await page.evaluate(([l, t, r, b]) => window.marginalia.reader.viewer.collectLasso([{ x: l, y: t }, { x: r, y: t }, { x: r, y: b }, { x: l, y: b }].map(p => Array.isArray(window.__pt) ? [p.x, p.y] : p)), [a.l - 6, a.t - 1, z.r + 6, z.b + 1])
  expect(got.text.match(/P\d\d/g)).toEqual(['P05'])
  await page.evaluate(async () => { await window.marginalia.reader.viewer.search('number 7', { onResult() {} }) }).catch(() => {})
  expect(await page.evaluate(() => { const s = document.createElement('span'); s.className = 'search-hit'; document.querySelector('.textLayer').append(s); const c = getComputedStyle(s).backgroundClip; s.remove(); return c })).toBe('content-box')
})
