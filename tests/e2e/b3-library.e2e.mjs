// B3 · library cards line up; zero is shown as zero, not as empty lines or “<1 min”.
import { test, expect, boot, settle } from './helpers.mjs'
const seed = (page, list) => page.evaluate(async list => { const { db } = await import('/src/db.js'); for (const [i, t] of list.entries()) await db.putBook({ id: 'b' + i, title: t, author: 'A', format: 'pdf', size: 1e6, addedAt: Date.now() - i * 1000, progress: i % 2 ? 0 : .3, posLabel: i % 2 ? '' : 'Sec · Book p. 4 · PDF 9/96' }); await window.marginalia.showLibrary() }, list)

test('B3.1 one- and two-line titles: status and menu sit on one line (≤ 2 px)', async ({ page }) => {
  await boot(page); await seed(page, ['Short', 'Fundamentals of Probability and Statistics for Trading Interviews', 'Options Market Making Workbook with a long name that needs more than two lines to show']); await settle(page, '.book-card')
  const m = await page.locator('.book-card').evaluateAll(c => c.map(e => { const r = e.querySelector('.bm-foot button').getBoundingClientRect(), t = e.querySelector('.bm-title'), lh = parseFloat(getComputedStyle(t).lineHeight); return { row: Math.round(e.getBoundingClientRect().top), y: r.top + r.height / 2, lines: Math.round(t.getBoundingClientRect().height / lh) } }))
  for (const a of m) { expect(a.lines, 'title lines').toBeLessThanOrEqual(2); for (const b of m) if (a.row === b.row) expect(Math.abs(a.y - b.y)).toBeLessThanOrEqual(2) }
  expect(Math.max(...m.map(x => x.lines))).toBe(2)
})
test('B3.2 never read says so; under a minute is something else', async ({ page }) => {
  await boot(page); await seed(page, ['One'])
  const s = page.locator('.lib-stats'); await expect(s).toContainText('No reading yet'); await expect(s).not.toContainText('<1 min'); await expect(s.locator('.wk-bar')).toHaveCount(0)
  await page.evaluate(() => { const d = new Date(); d.setMinutes(d.getMinutes() - d.getTimezoneOffset()); localStorage.setItem('marginalia.stats.v1', JSON.stringify({ days: { [d.toISOString().slice(0, 10)]: 20 }, total: 20 })); window.marginalia.showLibrary() })
  await expect(s).toContainText('<1 min'); await expect(s).not.toContainText('No reading yet'); await expect(s.locator('.wk-bar')).toHaveCount(7)
})
for (const n of [0, 1, 3, 100]) test(`B3.3 ${n} books: the last card can be reached`, async ({ page }) => {
  await boot(page); await seed(page, Array.from({ length: n }, (_, i) => `Book ${i + 1}` + (i % 3 ? ' with a longer title that wraps onto a second line' : '')))
  if (!n) return void await expect(page.locator('.welcome')).toBeVisible()
  await expect(page.locator('.book-card')).toHaveCount(n)
  const btn = page.locator('.book-card').last().locator('.bm-foot button'); await btn.scrollIntoViewIfNeeded(); await btn.click()
  await expect(page.locator('.modal h3')).toContainText(`Book ${n}`)
})
