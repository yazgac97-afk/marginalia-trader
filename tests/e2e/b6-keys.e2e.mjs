// B6 · keys: nothing fires while you type; Esc closes the top layer; one answer per question; every kind of score.
import { test, expect, openBookAt, openPanel, settle, isDesktop, pdfPage } from './helpers.mjs'

const spy = page => page.evaluate(() => { const r = window.marginalia.reader; window.__cmd = []; for (const k of ['toggleSnip', 'toggleLasso', 'startImageToText', 'cycleTheme', 'goToPrompt', 'toggleMath', 'toggleLit', 'toggleReadingView', 'togglePanel']) { const o = r[k].bind(r); r[k] = (...a) => { window.__cmd.push(k); return o(...a) } } const b = r.bookmarks.toggle.bind(r.bookmarks); r.bookmarks.toggle = () => { window.__cmd.push('bookmark'); return b() } })
test('B6.1 single-key shortcuts stay silent in every text field, and work in the book', async ({ page }, info) => {
  test.skip(!isDesktop(info))
  await openBookAt(page, 20); await spy(page)
  const type = async loc => { await loc.click(); await page.keyboard.type('bsgltaomevp'); expect(await page.evaluate(() => window.__cmd), 'commands fired while typing').toEqual([]) }
  await openPanel(page, 'ai'); await type(page.locator('.ai-panel .ai-input'))
  await openPanel(page, 'search'); await type(page.locator('.search-panel input'))
  await page.evaluate(() => document.querySelector('.chat-top-btn').click()); await type(page.locator('.cw.gpt .ai-input')); await page.locator('.chat-win .fw-close').click()
  await page.evaluate(() => window.marginalia.reader.closePanel()); await page.locator('.tm-run').first().click(); await type(page.locator('.tm-ai-in')); await type(page.locator('.tm-num').first()); await page.locator('.tm-sim-x').click()
  await page.evaluate(() => window.marginalia.reader.openExam('page')); const sel = page.locator('.exam select').first(); await sel.focus(); await page.keyboard.press('s'); await page.keyboard.press('g'); expect(await page.evaluate(() => window.__cmd)).toEqual([]); await page.locator('.exam-win .fw-close').click()
  await page.evaluate(() => document.activeElement?.blur()); await page.keyboard.press('b'); expect(await page.evaluate(() => window.__cmd)).toEqual(['bookmark'])
})
test('B6.2 Esc closes only the top layer and gives the focus back', async ({ page }, info) => {
  test.skip(!isDesktop(info))
  await openBookAt(page, 9)
  await page.locator('.more-btn').click(); await expect(page.locator('.more-menu')).toBeVisible()
  await page.keyboard.press('Control+k'); await expect(page.locator('.palette-wrap')).toBeVisible()
  await page.keyboard.press('Escape'); await expect(page.locator('.palette-wrap')).toHaveCount(0); await expect(page.locator('.more-menu'), 'the menu below stays').toHaveCount(1)
  await page.keyboard.press('Escape'); await expect(page.locator('.more-menu')).toHaveCount(0); expect(await page.evaluate(() => document.activeElement?.classList.contains('more-btn'))).toBe(true)
  await page.locator('.loc-label').click(); await page.waitForFunction(() => document.activeElement?.closest('.modal')); await page.keyboard.press('Escape'); await expect(page.locator('.modal-wrap')).toHaveCount(0)
  expect(await page.evaluate(() => document.activeElement?.classList.contains('loc-label'))).toBe(true)
})

const Q = [{ type: 'mc', q: 'Q-ONE', options: ['a', 'b', 'c', 'd'], answer: 1, explanation: 'E1', topic: 'T', ref: 'p. 9' }, { type: 'mc', q: 'Q-TWO', options: ['a', 'b', 'c', 'd'], answer: 2, explanation: 'E2', topic: 'T', ref: 'p. 9' }, { type: 'tf', q: 'Q-THREE', options: ['True', 'False'], answer: 0, explanation: 'E3', topic: 'U', ref: 'p. 10' }, { type: 'short', q: 'Q-FOUR', answer: '2500', explanation: 'E4', topic: 'U', ref: 'p. 9' }]
const exam = async (page, ai, { qs = Q, timer = '0', grade = '[{"i":3,"score":1,"feedback":"ok"}]' } = {}) => {
  ai.reply = r => /Grade these exam/.test(r.last) ? grade : JSON.stringify(qs)
  await openBookAt(page, 9); await page.evaluate(() => window.marginalia.reader.openExam('page'))
  await page.locator('.exam-form select').nth(3).selectOption(timer); await page.getByRole('button', { name: 'Start exam' }).click(); await expect(page.locator('.exam-card')).toContainText('Q-ONE')
}
test('B6.3 exam by keyboard: arrows, digits and Enter record exactly one answer each', async ({ page, ai }, info) => {
  test.skip(!isDesktop(info))
  await exam(page, ai); const card = page.locator('.exam-card')
  await page.keyboard.press('ArrowDown'); await page.keyboard.press('ArrowDown'); await page.keyboard.press('Enter'); await expect(card).toContainText('Q-TWO')
  await page.keyboard.press('3'); await expect(card).toContainText('Q-THREE'); await page.waitForTimeout(500); await expect(card).toContainText('Q-THREE')
  await page.keyboard.press('1'); await expect(card).toContainText('Q-FOUR'); expect(await pdfPage(page), 'arrow keys did not turn the book page').toBe(9)
  await page.locator('.exam-ta').fill('2500'); await page.locator('.exam-card').getByRole('button', { name: 'Finish' }).click()
  await expect(page.locator('.exam-score')).toContainText('4 / 4')
})
test('B6.4 a double tap or a held Enter never skips a question', async ({ page, ai }, info) => {
  await exam(page, ai); const card = page.locator('.exam-card')
  await page.locator('.exam-opt').nth(1).dblclick(); await expect(card).toContainText('Q-TWO'); await page.waitForTimeout(700); await expect(card, 'after a double tap').toContainText('Q-TWO')
  const skip = page.getByRole('button', { name: 'Skip →' }); await skip.focus(); await page.keyboard.down('Enter'); for (let i = 0; i < 6; i++) await page.keyboard.down('Enter'); await page.keyboard.up('Enter'); await page.waitForTimeout(300); await expect(card, 'after a held Enter').toContainText('Q-THREE')
})
test('B6.5 scores: right, wrong and blank count; an unreadable AI grade waits, and is never a zero', async ({ page, ai }) => {
  await exam(page, ai, { grade: 'Sorry, I cannot grade this.' }); const card = page.locator('.exam-card')
  await page.locator('.exam-opt').nth(1).click(); await expect(card).toContainText('Q-TWO'); await page.locator('.exam-opt').nth(0).click(); await expect(card).toContainText('Q-THREE')
  await page.getByRole('button', { name: 'Skip →' }).click(); await page.locator('.exam-ta').fill('2500'); await card.getByRole('button', { name: 'Finish' }).click()
  await expect(page.locator('.exam-score')).toContainText('1 / 3 points · 1 awaiting grading')
  const revs = page.locator('.exam-rev'); await expect(revs.nth(0)).toContainText('✓'); await expect(revs.nth(1)).toContainText('✗'); await expect(revs.nth(2)).toContainText('not answered'); await expect(revs.nth(3)).toContainText('awaiting grading')
  ai.reply = () => '[{"i":3,"score":1,"feedback":"ok"}]'; await page.getByRole('button', { name: /Grade the waiting answers/ }).click(); await expect(page.locator('.exam-score')).toContainText('2 / 4 points · 50%')
})
test('B6.6 time runs out: the open question counts as blank and the exam moves on once', async ({ page, ai }) => {
  await page.clock.install()
  await exam(page, ai, { qs: Q.slice(0, 2), timer: 'q45' }); const card = page.locator('.exam-card')
  await page.clock.runFor(46_000); await expect(card).toContainText('Q-TWO'); await page.locator('.exam-opt').nth(2).click(); await page.clock.runFor(46_000)
  await expect(page.locator('.exam-score')).toContainText('1 / 2 points · 50%'); await expect(page.locator('.exam-rev').nth(0)).toContainText('not answered')
})
