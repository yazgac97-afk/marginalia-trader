// B2 · Topic: says what to do on a phone, combines areas with their own sources, dragging never selects the bars.
import { test, expect, openBookAt, openPanel, settle, gotoPdf, isDesktop, boot, importBook, book } from './helpers.mjs'

const grab = async (page, n, y = .12) => { // a real drag over the page in area-select mode
  await page.evaluate(() => window.marginalia.reader.toggleSnip(true)); await settle(page)
  const b = await page.locator(`.pdf-page[data-i="${n - 1}"]`).boundingBox(), v = await page.locator('.viewer-wrap').boundingBox()
  const x0 = Math.max(b.x, v.x) + 20, y0 = Math.max(b.y, v.y) + Math.min(b.height, v.height) * y
  await page.mouse.move(x0, y0); await page.mouse.down(); await page.mouse.move(x0 + 150, y0 + 60, { steps: 8 }); await page.mouse.up()
}
test('B2.1 empty Topic: two named actions; no mouse or Ctrl+V advice on a touch screen', async ({ page }, info) => {
  await openBookAt(page, 9); await openPanel(page, 'grab')
  const e = page.locator('.reader .snip-empty'); await expect(e.getByRole('button', { name: 'Select an area in the book' })).toBeVisible(); await expect(e.getByRole('button', { name: 'Add an image' })).toBeVisible()
  if (!isDesktop(info)) expect(await e.innerText()).not.toMatch(/mouse|Ctrl/i)
  await e.getByRole('button', { name: 'Select an area in the book' }).click(); expect(await page.evaluate(() => window.marginalia.reader.snipper.active)).toBe(true)
})
test('B2.2 Topic without an open book lets you choose the book first', async ({ page }) => {
  await openBookAt(page, 9); await page.evaluate(() => window.marginalia.showGrab()); await settle(page)
  await page.getByRole('button', { name: 'Select an area in the book' }).click()
  await page.locator('.modal .book-choice').first().click()
  await page.waitForSelector('.reader .textLayer span'); await expect.poll(() => page.evaluate(() => window.marginalia.reader?.snipper?.active)).toBe(true)
})
test('B2.3 two areas from two pages: preview, remove, add another; both keep their own source in the request', async ({ page, ai }) => {
  await openBookAt(page, 9); await grab(page, 9)
  await page.waitForFunction(() => window.marginalia.reader.grab.items.length === 1)
  if (await page.locator('.lasso-sheet').count()) await page.evaluate(() => window.marginalia.reader.hideLassoSheet?.())
  await openPanel(page, 'grab'); const st = page.locator('.reader .snip-studio')
  await expect(st.locator('.topic-item img')).toHaveCount(1); await expect(st.locator('.topic-item button[title="Remove from topic"]')).toHaveCount(1)
  await expect(st.getByRole('button', { name: 'Add another area' })).toBeVisible(); await expect(st.getByRole('button', { name: /^Explain/ }).first()).toBeVisible()
  await page.evaluate(() => window.marginalia.reader.closePanel()); await gotoPdf(page, 10); await grab(page, 10)
  await page.waitForFunction(() => window.marginalia.reader.grab.items.length === 2)
  const items = await page.evaluate(() => window.marginalia.reader.grab.items.map(i => [i.anchor.page + 1, i.label]))
  expect(items[0][0]).toBe(9); expect(items[0][1]).toContain('PDF 9/96'); expect(items[1][0]).toBe(10); expect(items[1][1]).toContain('PDF 10/96')
  await openPanel(page, 'grab'); await page.evaluate(() => window.marginalia.reader.grab.run('explain')); await expect.poll(() => ai.calls.length).toBe(1)
  expect(ai.calls[0].images).toBe(2); expect(ai.calls[0].text).toMatch(/Grab 1 — .*PDF 9\/96/); expect(ai.calls[0].text).toMatch(/Grab 2 — .*PDF 10\/96/)
})
test('B2.4 dragging an area selects no toolbar text; book and answer text stay selectable', async ({ page, ai }) => {
  await openBookAt(page, 9)
  const us = sel => page.evaluate(s => { const e = document.querySelector(s); return e ? getComputedStyle(e).userSelect : 'none?' }, sel)
  for (const s of ['.reader-top', '.bottombar', '.panel-tabs']) expect(await us(s), s).toBe('none')
  expect(await us('.textLayer span')).toBe('text')
  await grab(page, 9); expect(await page.evaluate(() => getSelection().toString())).toBe('')
  await openPanel(page, 'ai'); await page.evaluate(() => window.marginalia.reader.ai.run('explain', { scope: 'page' })); await page.waitForSelector('text=LAST-PARAGRAPH')
  const sel = await page.evaluate(() => { const r = document.createRange(); r.selectNodeContents(document.querySelector('.md[data-editable] .mdb p')); const s = getSelection(); s.removeAllRanges(); s.addRange(r); return s.toString() })
  expect(sel).toContain('standard error')
})
