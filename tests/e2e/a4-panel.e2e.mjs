// A4 · open Fold and phone: panel sizes are real, the message says what was measured, folding keeps everything.
import { test, expect, openBookAt, openPanel, panelSize, panelShare, settle, toastText, pdfPage, box, isPhone, selectFormula, selectionVisible } from './helpers.mjs'

const fold = info => info.project.name === 'fold'
test.beforeEach(({}, info) => { test.skip(!isPhone(info) && !fold(info), 'phone and Fold only') })

test('A4.1 ⅓ and ½ are what they say (±0.03), and the message matches', async ({ page }) => {
  await openBookAt(page, 9); await openPanel(page, 'ai')
  for (const [k, v] of [['third', 1 / 3], ['half', 1 / 2]]) {
    const r = await panelSize(page, k); if (r === 'not offered') continue
    expect(r, `size button: ${k}`).toBe('ok')
    const s = await panelShare(page); expect(Math.abs(s.share - v), `${k}: measured ${s.share.toFixed(3)}`).toBeLessThanOrEqual(.03)
    expect(await toastText(page)).toContain(`${Math.round(s.share * 100)}%`)
  }
})

test('A4.2 open Fold starts side by side: ~540 px book + ~344 px panel', async ({ page }, info) => {
  test.skip(!fold(info))
  await openBookAt(page, 9); await openPanel(page, 'ai')
  const s = await panelShare(page); expect(s.side).toBe(true); expect(Math.abs(s.w - 344)).toBeLessThanOrEqual(12)
  const v = await box(page.locator('.viewer-wrap')); expect(Math.abs(v.width - 540)).toBeLessThanOrEqual(12)
})

test('A4.3 open Fold can use the bottom sheet and full screen; heights apply to the usable height', async ({ page }, info) => {
  test.skip(!fold(info))
  await openBookAt(page, 9); await openPanel(page, 'ai')
  await page.locator('.panel-size-btn').click(); await page.locator('.panel-size-menu [data-layout="sheet"]').click(); await settle(page)
  for (const [k, v] of [['third', 1 / 3], ['half', .5], ['full', 1]]) { expect(await panelSize(page, k)).toBe('ok'); const s = await panelShare(page); expect(s.side).toBe(false); expect(Math.abs(s.share - v), k).toBeLessThanOrEqual(.03) }
  await page.locator('.panel-size-btn').click(); await page.locator('.panel-size-menu [data-layout="side"]').click(); await settle(page)
  expect((await panelShare(page)).side).toBe(true)
})

test('A4.4 phone: narrow, half and full with the handle and with the button', async ({ page }, info) => {
  test.skip(!isPhone(info))
  await openBookAt(page, 9); await openPanel(page, 'ai')
  for (const [k, v] of [['third', 1 / 3], ['half', .5], ['full', 1]]) { expect(await panelSize(page, k)).toBe('ok'); expect(Math.abs((await panelShare(page)).share - v), k).toBeLessThanOrEqual(.03) }
  const drag = async to => {
    const b = await box(page.locator('.sheet-handle')), body = await box(page.locator('.reader-body'))
    await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2); await page.mouse.down(); await page.mouse.move(b.x + b.width / 2, body.y + body.height * (1 - to), { steps: 8 }); await page.mouse.up(); await settle(page)
  }
  await drag(.52); expect(Math.abs((await panelShare(page)).share - .5)).toBeLessThanOrEqual(.03)
  await drag(.31); expect(Math.abs((await panelShare(page)).share - 1 / 3)).toBeLessThanOrEqual(.03)
  await drag(.97); expect((await panelShare(page)).share).toBeGreaterThan(.96)
})

test('A4.5 an empty search panel leaves most of the book visible', async ({ page }) => {
  await openBookAt(page, 9); await openPanel(page, 'search')
  const s = await panelShare(page); expect(s.share, `panel takes ${Math.round(s.share * 100)}%`).toBeLessThan(.5)
})

test('A4.6 412 → 884 → 412 without reload keeps draft, selection, page, zoom, tool and conversation', async ({ page, ai }, info) => {
  test.skip(!isPhone(info))
  await openBookAt(page, 9)
  await openPanel(page, 'ai'); await page.evaluate(() => window.marginalia.reader.ai.run('explain', { scope: 'page' })); await page.waitForSelector('text=LAST-PARAGRAPH')
  await page.evaluate(() => window.marginalia.reader.closePanel()); await settle(page)
  await selectFormula(page, { touch: true })
  await page.evaluate(() => { const v = window.marginalia.reader.viewer; v.setZoom(v.zoom * 1.15) }); await settle(page)
  await openPanel(page, 'ai'); await panelSize(page, 'third')
  await page.locator('.ai-panel .ai-input').fill('my unfinished draft')
  const snap = () => page.evaluate(() => { const r = window.marginalia.reader; return { page: r.viewer.currentPage + 1, zoom: +r.viewer.zoom.toFixed(3), tool: r.panelName, open: r.el.classList.contains('panel-open'), draft: r.ai.input.value, msgs: r.ai.messages.length, book: r.book.id } })
  const a = await snap()
  await page.setViewportSize({ width: 884, height: 1000 }); await settle(page); const b = await snap()
  await page.setViewportSize({ width: 412, height: 915 }); await settle(page); const c = await snap()
  expect(b).toEqual(a); expect(c).toEqual(a); expect(await selectionVisible(page)).toEqual({ ok: true, why: '' })
})
