// D2 · 8.15: from here to there. First word, scroll, last word.
import { test, expect, boot, importBook, gotoPdf, settle, isDesktop, isPhone } from './helpers.mjs'
import { makeHardBook } from './fixture-pdf.mjs'

let hard; const open = async (page, n = 3, opts) => { await boot(page, opts); await importBook(page, hard ||= await makeHardBook()); await gotoPdf(page, n); await page.waitForTimeout(2700) }
const at = (page, w) => page.evaluate(w => { for (const s of document.querySelectorAll('.textLayer > span')) { const n = s.firstChild, a = n?.data?.indexOf(w) ?? -1; if (a < 0) continue; const R = document.createRange(); R.setStart(n, a); R.setEnd(n, a + w.length); const b = R.getBoundingClientRect(); if (b.top < 70 || b.bottom > innerHeight - 90) s.scrollIntoView({ block: 'center' }); const c = R.getBoundingClientRect(); return [c.left + c.width / 2, c.top + c.height / 2] } }, w)
const click = async (page, info, w) => { await page.waitForFunction(w => [...document.querySelectorAll('.textLayer > span')].some(s => s.textContent.includes(w)), w); await at(page, w); await settle(page); const p = await at(page, w); if (isDesktop(info)) await page.mouse.click(...p); else await page.touchscreen.tap(...p) }
const start = async page => { await page.evaluate(() => { window.marginalia.reader.lastSel = null }); await page.locator('.select-btn').click(); await page.locator('.select-menu .menu-item', { hasText: /Range|Aralık/ }).click(); await expect(page.locator('.range-bar')).toBeVisible() }
const sel = async page => { await page.waitForFunction(() => window.marginalia.reader.lastSel?.text); return page.evaluate(() => window.marginalia.reader.lastSel) }

test('D2.1 two clicks on one page select everything between them and open the usual menu', async ({ page }, info) => {
  await open(page); await start(page); await expect(page.locator('.range-bar')).toContainText(isDesktop(info) ? 'Click the first word' : 'Tap the first word')
  await click(page, info, 'G03x04'); await expect(page.locator('.range-bar')).toContainText('last word'); await expect(page.locator('.pick-mark')).toHaveCount(1)
  await click(page, info, 'G03x07'); const s = await sel(page); expect(s.text.match(/G\d\dx\d\d/g)).toEqual(['G03x04', 'G03x05', 'G03x06', 'G03x07']); expect(s.text.endsWith('G03x07')).toBe(true)
  await expect(page.locator('.sel-popup')).toBeVisible(); await expect(page.locator('.range-bar, .pick-mark')).toHaveCount(0); expect(await page.locator('.sel-keep').count()).toBe(4)
})
test('D2.2 over ten pages, also clicked in the wrong order; the highlight covers every page', async ({ page }, info) => {
  await open(page, 13); await start(page); await click(page, info, 'G13x02'); await gotoPdf(page, 3); await click(page, info, 'G03x24')
  const s = await sel(page), t = s.text.match(/G\d\dx\d\d/g); expect(t[0]).toBe('G03x24'); expect(t.at(-1)).toBe('G13x02'); expect(t).toHaveLength(2 + 9 * 25 + 2); expect(s.text, 'running heads are not part of the text').not.toContain('RUNNINGHEAD'); expect([...new Set(s.anchor.rects.map(r => r.p))]).toEqual([2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12])
  await page.locator('.sel-popup .sp-hl').click(); await gotoPdf(page, 8); await expect(page.locator('.pdf-page[data-i="7"] .hl')).toHaveCount(25) // 25 lines, not the head or the page number
})
test('D2.3 Explain gets exactly the range', async ({ page, ai }, info) => {
  await open(page); await start(page); await click(page, info, 'G03x20'); await gotoPdf(page, 4); await click(page, info, 'G04x03'); await sel(page)
  await page.locator('.sel-popup .sp-explain').click(); await expect.poll(() => ai.calls.length).toBe(1); expect(ai.calls[0].last.match(/G\d\dx\d\d/g)).toEqual(['G03x20', 'G03x21', 'G03x22', 'G03x23', 'G03x24', 'G03x25', 'G04x01', 'G04x02', 'G04x03'])
})
test('D2.4 Esc and Cancel leave nothing behind, and the page works as before', async ({ page }, info) => {
  await open(page); await start(page); await click(page, info, 'G03x04'); await page.keyboard.press('Escape'); await expect(page.locator('.range-bar, .pick-mark, .sel-keep')).toHaveCount(0); expect(await page.evaluate(() => window.marginalia.reader.viewer.picking)).toBe(false)
  await start(page); await page.locator('.range-bar .btn').click(); await expect(page.locator('.range-bar')).toHaveCount(0); await expect(page.locator('.pdf-root.picking')).toHaveCount(0)
  if (isDesktop(info)) { const p = await at(page, 'G03x05'); await page.evaluate(() => { window.marginalia.reader.lastSel = null }); await page.mouse.dblclick(...p); await expect.poll(() => page.evaluate(() => window.marginalia.reader.lastSel?.text)).toBe('G03x05') }
})
test('D2.5 a tap on the page lets go of the range and closes its menu', async ({ page }, info) => {
  await open(page); await start(page); await click(page, info, 'G03x04'); await click(page, info, 'G03x05'); await sel(page); await expect(page.locator('.sel-popup')).toBeVisible(); await page.waitForTimeout(450)
  await click(page, info, 'G03x10'); await expect(page.locator('.sel-popup')).toHaveCount(0); await expect(page.locator('.sel-keep')).toHaveCount(0)
})
test('D2.6 the bar fits the screen in Turkish, its button is big enough', async ({ page }, info) => {
  await open(page, 3, { ui: 'tr' }); await start(page); await click(page, info, 'G03x04'); await expect(page.locator('.range-bar')).toContainText('son kelimeye')
  const b = await page.locator('.range-bar').boundingBox(), v = page.viewportSize(); expect(b.x).toBeGreaterThanOrEqual(0); expect(b.x + b.width).toBeLessThanOrEqual(v.width); expect(b.height).toBeLessThan(isPhone(info) ? 90 : 64)
  if (!isDesktop(info)) expect((await page.locator('.range-bar .btn').boundingBox()).height).toBeGreaterThanOrEqual(44)
})
test('D2.7 an e-book: inside a chapter', async ({ page }) => {
  await boot(page); const para = n => `Paragraph${n} alpha beta gamma delta ending${n}.`
  await page.setInputFiles('.library input[type=file]', { name: 'notes.md', mimeType: 'text/markdown', buffer: Buffer.from(`# One\n\n${Array.from({ length: 8 }, (_, i) => para(i + 1)).join('\n\n')}\n`) })
  await page.waitForFunction(() => window.marginalia.reader?.viewer?.view?.renderer?.getContents?.()[0]?.doc?.body?.textContent.includes('Paragraph3')); await settle(page); await page.waitForTimeout(600); await start(page)
  const hit = async w => { const p = await page.evaluate(w => { const { doc } = window.marginalia.reader.viewer.view.renderer.getContents()[0], tw = doc.createTreeWalker(doc.body, 4); let n; while ((n = tw.nextNode())) { const a = n.data.indexOf(w); if (a >= 0) { const r = doc.createRange(); r.setStart(n, a); r.setEnd(n, a + w.length); const b = r.getBoundingClientRect(), f = doc.defaultView.frameElement.getBoundingClientRect(); return [f.left + b.left + b.width / 2, f.top + b.top + b.height / 2] } } }, w); await page.mouse.click(...p) }
  await hit('Paragraph2'); await expect(page.locator('.range-bar')).toContainText('last word'); await hit('ending3')
  await page.waitForFunction(() => window.marginalia.reader.lastSel?.text); const t = await page.evaluate(() => window.marginalia.reader.lastSel.text); expect(t.startsWith('Paragraph2')).toBe(true); expect(t).toMatch(/ending3\.?$/)
})
