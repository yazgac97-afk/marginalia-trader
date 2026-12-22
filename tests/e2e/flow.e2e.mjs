// The whole job, once per layout: open a book → pick a formula → explain → follow-up → save a note → go to the source →
// close and reopen the app. The note is there once, with the right source. Plus: sources from exam, note and chat.
import { test, expect, openBookAt, selectFormula, settle, gotoPdf, pdfPage, isDesktop, cutOff, openPanel, boot, LONG_ANSWER } from './helpers.mjs'

test('FLOW.1 formula → explanation → question → note → source → reopen', async ({ page, ai }, info) => {
  ai.reply = r => /follow-up question/i.test(r.last) ? 'FOLLOW-UP-ANSWER $n=2500$ [p. 9].' : LONG_ANSWER
  await openBookAt(page, 9); await selectFormula(page, { touch: !isDesktop(info) })
  await page.locator('.sel-popup .sp-explain').click(); await page.waitForSelector('text=LAST-PARAGRAPH'); expect(ai.calls[0].last).toContain('SE = sqrt')
  await page.locator('.ai-panel .ai-input').fill('My follow-up question: why n?'); await page.locator('.ai-panel .send').click(); await page.waitForSelector('text=FOLLOW-UP-ANSWER')
  expect(ai.calls[1].last).toContain('SE = sqrt') // the question still knows the selected formula
  const save = page.locator('.msg.ai').last().getByRole('button', { name: 'Save note' }); await save.scrollIntoViewIfNeeded(); await save.click()
  const notes = () => page.evaluate(async () => { const { db } = await import('/src/db.js'); return (await db.allNotes()).map(n => ({ body: n.body, page: n.anchor?.page + 1, doc: n.anchor?.doc === n.bookId, label: n.label, excerpt: n.excerpt })) })
  await expect.poll(async () => (await notes()).length).toBe(1)
  const n0 = (await notes())[0]; expect(n0.page).toBe(9); expect(n0.doc).toBe(true); expect(n0.body).toContain('FOLLOW-UP-ANSWER')
  await gotoPdf(page, 40); await openPanel(page, 'ai')
  await page.locator('.msg.ai').last().getByRole('button', { name: 'Source' }).click()
  await expect.poll(() => pdfPage(page)).toBe(9); await expect(page.locator('.flash-mark').first()).toBeVisible(); await settle(page)
  expect(await cutOff(page, '.reader-top button, .bottombar button')).toEqual([])
  await page.waitForTimeout(800) // the reading position is stored 0.6 s after a move
  await page.reload(); await page.waitForSelector('.library'); await page.locator('.continue-card').click(); await page.waitForSelector('.reader .textLayer span')
  await expect.poll(() => pdfPage(page)).toBe(9); expect(await notes()).toEqual([n0])
  await openPanel(page, 'notes'); await expect(page.locator('.notes-panel')).toContainText('FOLLOW-UP-ANSWER')
  await openPanel(page, 'ai'); await expect(page.locator('.msg.ai')).toHaveCount(2) // the conversation is still there
})

test('FLOW.2 exam: explanation and source link of the last question; the source opens and the exam comes back', async ({ page, ai }) => {
  ai.reply = () => JSON.stringify([{ type: 'mc', q: 'Q-ONE', options: ['a', 'b'], answer: 0, explanation: 'E1', topic: 'T', ref: 'p. 9' }, { type: 'mc', q: 'Q-LAST', options: ['a', 'b'], answer: 1, explanation: 'EXPLANATION-LAST', topic: 'T', ref: 'p. 9' }])
  await openBookAt(page, 30); await page.evaluate(() => window.marginalia.reader.openExam('page')); await page.getByRole('button', { name: 'Start exam' }).click()
  await page.locator('.exam-opt').first().click(); await expect(page.locator('.exam-card')).toContainText('Q-LAST'); await page.locator('.exam-opt').first().click(); await page.locator('.exam-top').getByRole('button', { name: 'Finish' }).click()
  const last = page.locator('.exam-rev').last(); await last.scrollIntoViewIfNeeded(); await expect(last).toContainText('EXPLANATION-LAST'); const link = last.locator('.link', { hasText: 'PDF 9' }); await expect(link).toBeVisible(); await expect(link).toContainText('p. 4')
  await link.click(); await expect.poll(() => pdfPage(page)).toBe(9)
  const seen = await page.evaluate(() => { const v = document.querySelector('.viewer-wrap').getBoundingClientRect(); return [[.15, .3], [.3, .6], [.1, .8]].some(([x, y]) => document.elementFromPoint(v.left + v.width * x, v.top + v.height * y)?.closest('.viewer-wrap')) }); expect(seen, 'the page can be seen').toBe(true)
  await page.locator('.back-pill .bp-go').click(); await expect(page.locator('.exam-win')).toBeVisible(); await expect.poll(() => pdfPage(page)).toBe(30); await expect(page.locator('.exam-score')).toContainText('1 / 2')
})

test('FLOW.3 a source link inside a note and inside a chat opens the same page', async ({ page, ai }) => {
  ai.reply = () => 'CHAT-REPLY from [p. 9].'
  await openBookAt(page, 9); await page.evaluate(() => { const r = window.marginalia.reader; return r.notes.quickSave({ body: 'My note cites [p. 9].', excerpt: '', anchor: r.viewer.currentAnchor(), label: '', source: 'AI answer' }) })
  await gotoPdf(page, 30); await openPanel(page, 'notes'); await page.locator('.notes-panel .note-list > *').first().click(); await page.locator('.notes-panel').getByRole('button', { name: 'Preview' }).click(); const c = page.locator('.notes-panel a.cite').first(); await expect(c).toContainText('PDF 9'); await c.click(); await expect.poll(() => pdfPage(page), 'from the note').toBe(9)
  await page.evaluate(() => window.marginalia.reader.closePanel()); await gotoPdf(page, 30); await page.evaluate(() => window.marginalia.reader.bookChat())
  await page.locator('.cw.gpt .ai-input').fill('where?'); await page.locator('.cw.gpt .send').click(); const k = page.locator('.cw.gpt a.cite').first(); await expect(k).toContainText('PDF 9'); await k.click(); await expect.poll(() => pdfPage(page), 'from the chat').toBe(9)
})

test('FLOW.4 the English and Turkish interface show no leftover English in the new parts', async ({ page, ai }) => {
  await openBookAt(page, 9, { ui: 'tr' }); await page.evaluate(() => { window.__i18nMiss = new Set() })
  const r = f => page.evaluate(f).then(() => settle(page))
  await page.locator('.zoom-label').click(); await settle(page); await page.keyboard.press('Escape')
  await page.locator('.loc-label').click(); await page.locator('.goto-kind [data-kind="book"]').click(); await page.locator('.goto-box input').fill('999'); await page.locator('.goto-box input').fill('4'); await page.locator('.goto-kind [data-kind="pdf"]').click(); await page.locator('.goto-box input').fill('999'); await page.keyboard.press('Escape')
  await page.locator('.title-stack').click(); await settle(page); await page.keyboard.press('Escape'); await page.locator('.more-btn').click(); await settle(page); await page.keyboard.press('Escape')
  // the hint inside every question box, too: with a Turkish text in the dictionary it must not stay English
  const { default: TR0 } = await import('../../src/i18n-tr.js'), hints = []
  for (const k of ['ai', 'grab', 'search', 'quotes', 'toc']) { await openPanel(page, k); hints.push(...await page.evaluate(() => [...document.querySelectorAll('textarea[placeholder], input[placeholder]')].map(e => e.placeholder))) }
  expect(hints.length).toBeGreaterThan(2); expect(hints.filter(x => TR0[x] && TR0[x] !== x)).toEqual([])
  await page.locator('.panel-size-btn').click(); await settle(page); await page.keyboard.press('Escape'); if (await page.locator('.tab-more').isVisible()) { await page.locator('.tab-more').click(); await settle(page); await page.keyboard.press('Escape') }
  await r(() => window.marginalia.reader.setPanelSize('half')); await page.waitForTimeout(500); await r(() => window.marginalia.reader.closePanel())
  await selectFormula(page, { touch: true }); await settle(page); await page.locator('.sp-more').click(); await settle(page); await page.keyboard.press('Escape')
  await r(() => { const r = window.marginalia.reader; r.explainQuotes() }); await page.keyboard.press('Escape'); await r(() => { const r = window.marginalia.reader; r.jump(() => r.viewer.goToPage(40)) })
  await r(() => window.marginalia.showLibrary())
  const { default: TR } = await import('../../src/i18n-tr.js'), done = new Set(Object.values(TR))
  const miss = (await page.evaluate(() => [...window.__i18nMiss])).filter(s => !done.has(s) && !/[çğışöüÇĞİŞÖÜ]/.test(s) && !/^Chat$|Fundamentals of|Probability basics|Conditional prob|Futures and basis|PDF \d+\/\d+|<1 dk|\b0 dk|^%\d+ olarak|Test Workbook|Test Author|PDFTOKEN|SE = sqrt|^Ctrl|Standard error|Front matter/.test(s))
  expect(miss).toEqual([])
})

test('FLOW.5 saves made at the same moment do not wipe each other', async ({ page }) => {
  await boot(page)
  const lost = await page.evaluate(async () => { const { db } = await import('/src/db.js'); await db.putBook({ id: 'r', title: 'R', format: 'pdf', size: 1, addedAt: 1 }); await Promise.all(Array.from({ length: 20 }, (_, i) => db.patchBook('r', { ['f' + i]: i }))); const b = await db.book('r'); return Array.from({ length: 20 }, (_, i) => i).filter(i => b['f' + i] !== i) })
  expect(lost).toEqual([])
})
