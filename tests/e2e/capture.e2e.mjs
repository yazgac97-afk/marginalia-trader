// C · screenshots that prove what they show. Every pair that used to be byte-identical is taken again, but only after the
// thing the file name promises has been found in the page. No fixed waits as proof, no toast text as proof, no masks.
// Pictures: E2E_SHOTS=folder npx playwright test capture
import { test, expect, openBookAt, openPanel, selectFormula, settle, boot, isDesktop, isPhone, pdfPage, LONG_ANSWER, gotoPdf } from './helpers.mjs'
import { createHash } from 'node:crypto'
import { mkdirSync, writeFileSync } from 'node:fs'

const shot = async (page, info, name) => { // moving counters are the only thing hidden
  await settle(page); const b = await page.screenshot({ animations: 'disabled', mask: [page.locator('.exam-clock')] }); const dir = process.env.E2E_SHOTS
  if (dir) { mkdirSync(dir, { recursive: true }); writeFileSync(`${dir}/${info.project.name} ${name}.png`, b) }
  return createHash('sha1').update(b).digest('hex')
}
const differ = (a, b, what) => expect(a, what + ': the two pictures must not be the same').not.toBe(b)

test('C1 (M001/012, F001/012) library, then the menu of the right book', async ({ page }, info) => {
  await boot(page); await page.evaluate(async () => { const { db } = await import('/src/db.js'); for (const [i, t] of ['First Book', 'Second Book', 'Third Book'].entries()) await db.putBook({ id: 'c' + i, title: t, author: 'A', format: 'pdf', size: 1e6, addedAt: Date.now() - i * 1000 }); await window.marginalia.showLibrary() })
  await expect(page.locator('.book-card')).toHaveCount(3); const a = await shot(page, info, '01 library')
  await page.locator('.book-card', { hasText: 'Second Book' }).locator('.bm-foot button').click()
  await expect(page.locator('.modal h3')).toHaveText('Second Book'); await expect(page.locator('.modal .menu-item').first()).toBeVisible()
  differ(a, await shot(page, info, '02 book menu - Second Book'), 'library / book menu')
})
test('C2 (M079/080) a real selection, its menu, then the extra commands', async ({ page }, info) => {
  await openBookAt(page, 9); const text = await selectFormula(page, { touch: !isDesktop(info) }); expect(text.length).toBeGreaterThan(5)
  await expect(page.locator('.sel-popup .sp-more')).toBeVisible(); const a = await shot(page, info, '03 selection menu')
  await page.locator('.sel-popup .sp-more').click(); await expect(page.locator('.ctx-menu .ctx-item').first()).toBeVisible(); expect(await page.locator('.ctx-menu .ctx-item:visible').count()).toBeGreaterThan(5)
  differ(a, await shot(page, info, '04 selection menu - more'), 'menu / more')
})
test('C3 (M073/074, F034/035, T030/031) long answer: top, then really scrolled to the last paragraph', async ({ page, ai }, info) => {
  await openBookAt(page, 9); await openPanel(page, 'ai'); await page.evaluate(() => window.marginalia.reader.ai.run('explain', { scope: 'page' })); await page.waitForSelector('text=LAST-PARAGRAPH'); await settle(page, '.ai-chat .msg')
  const st = () => page.evaluate(() => { const c = document.querySelector('.ai-chat'); return { top: c.scrollTop, room: c.scrollHeight - c.clientHeight } }), s0 = await st(); expect(s0.room, 'the answer overflows its own container').toBeGreaterThan(50)
  const a = await shot(page, info, '05 AI answer - top')
  const c = await page.locator('.ai-chat').boundingBox(); await page.mouse.move(c.x + c.width / 2, c.y + c.height / 2); for (let i = 0; i < 12; i++) await page.mouse.wheel(0, 500)
  await settle(page, '.ai-chat .msg'); await page.locator('.ai-chat .mdb', { hasText: 'LAST-PARAGRAPH' }).scrollIntoViewIfNeeded()
  expect((await st()).top, 'inner scroll position grew').toBeGreaterThan(s0.top + 50)
  const v = await page.evaluate(() => { const c = document.querySelector('.ai-chat').getBoundingClientRect(), p = [...document.querySelectorAll('.ai-chat .mdb p')].find(x => x.textContent.includes('LAST-PARAGRAPH')).getBoundingClientRect(); return p.top >= c.top - 1 && p.bottom <= c.bottom + 1 }); expect(v, 'last paragraph on screen').toBe(true)
  differ(a, await shot(page, info, '06 AI answer - last paragraph'), 'answer top / bottom')
})
test('C4 (F041/042, T048/049) simulator: “full” is the long capture — the last lesson content is on screen', async ({ page }, info) => {
  await openBookAt(page, 20); await page.locator('.tm-run').first().click(); await expect(page.locator('.tm-sim-chart svg')).toBeVisible(); const a = await shot(page, info, '07 simulator - top')
  const foot = page.locator('.tm-sim-foot'); await foot.scrollIntoViewIfNeeded(); await expect(foot).toBeInViewport({ ratio: .9 }); await expect(page.locator('.tm-ai-in')).toBeInViewport(); expect(await page.evaluate(() => document.querySelector('.tm-sim-body').scrollTop)).toBeGreaterThan(100)
  differ(a, await shot(page, info, '08 simulator - end of the lesson'), 'simulator top / end')
})
test('C5 (T038/039) exam result, then the feedback and source of the last question', async ({ page, ai }, info) => {
  ai.reply = () => JSON.stringify(['ONE', 'TWO', 'THREE', 'LAST'].map((k, i) => ({ type: 'mc', q: 'Question ' + k, options: ['yes', 'no', 'maybe', 'never'], answer: 1, explanation: `Feedback for ${k}: the standard error shrinks with the square root of n.`, topic: 'Standard error', ref: 'p. 9' })))
  await openBookAt(page, 9); await page.evaluate(() => window.marginalia.reader.openExam('page')); await page.getByRole('button', { name: 'Start exam' }).click()
  for (const [i, k] of ['ONE', 'TWO', 'THREE', 'LAST'].entries()) { await expect(page.locator('.exam-card')).toContainText('Question ' + k); await page.locator('.exam-opt').nth(i === 3 ? 0 : 1).click() }
  await page.locator('.exam-top').getByRole('button', { name: 'Finish' }).click(); await expect(page.locator('.exam-score')).toContainText('3 / 4'); const a = await shot(page, info, '09 exam - result')
  const last = page.locator('.exam-rev').last(), link = last.locator('.link'); await link.scrollIntoViewIfNeeded(); await expect(link).toBeInViewport(); await expect(last.locator('.exam-expl')).toContainText('Feedback for LAST'); await expect(last.locator('.exam-expl')).toBeInViewport()
  differ(a, await shot(page, info, '10 exam - last question, feedback and source'), 'exam top / last question')
})
test('C6 (T014/027) both ways to search: same query, same hit, and back', async ({ page }, info) => {
  await openBookAt(page, 9); const ways = [['toolbar or More menu', async () => { const b = page.locator('.reader-top .search-tool'); if (await b.isVisible()) await b.click(); else { await page.locator('.more-btn').click(); await page.locator('.more-menu .menu-item', { hasText: 'Search in book' }).click() } }], ['panel tab', async () => { await openPanel(page, 'ai'); const t = page.locator('.panel-tabs .tab[data-tab="search"]'); if (await t.isVisible()) await t.click(); else { await page.locator('.tab-more').click(); await page.locator('.tab-menu .menu-item', { hasText: 'Search' }).click() } }]], landed = []
  for (const [i, [name, go]] of ways.entries()) {
    await gotoPdf(page, 30); await go(); await page.locator('.search-panel input').fill('PDFTOKEN040'); await page.locator('.search-panel input').press('Enter')
    const hit = page.locator('.search-hit-item').first(); await expect(hit).toContainText('PDF 40/96'); await shot(page, info, `${11 + i} search from ${name}`); await hit.click(); await expect.poll(() => pdfPage(page)).toBe(40); landed.push(await pdfPage(page))
    await page.locator('.back-pill .bp-go').click(); await expect.poll(() => pdfPage(page)).toBe(30); await page.evaluate(() => { const r = window.marginalia.reader; r.searchInput.value = ''; r.closePanel() })
  }
  expect(landed[0]).toBe(landed[1])
})
