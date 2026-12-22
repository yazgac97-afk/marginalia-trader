// A5 · one page identity (book + physical page), printed label kept apart; right source and right language, always.
import { test, expect, openBookAt, openPanel, settle, gotoPdf, pdfPage, selectFormula, FORMULA, book, boot, importBook, LONG_ANSWER, isPhone, isDesktop } from './helpers.mjs'

test('A5.1 the same page is named the same way everywhere: book page + PDF page', async ({ page, ai }) => {
  await openBookAt(page, 9)
  const NAME = /p\. 4 · PDF 9\/96/
  await expect(page.locator('.loc-label')).toHaveText(NAME)
  await openPanel(page, 'ai'); await expect(page.locator('.src-chip')).toHaveText(NAME)
  await page.evaluate(() => window.marginalia.reader.ai.run('explain', { scope: 'page' })); await page.waitForSelector('text=LAST-PARAGRAPH')
  await expect(page.locator('.msg-src').last()).toHaveText(NAME)
  const cite = page.locator('.msg.ai .cite').first(); expect((await cite.textContent()) + ' ' + (await cite.getAttribute('title'))).toMatch(/PDF 9/)
  await openPanel(page, 'search'); await page.fill('.search-panel input', 'standard error says'); await page.press('.search-panel input', 'Enter')
  await expect(page.locator('.search-hit-item').first()).toContainText(NAME)
})

test('A5.2 Turkish interface: “Kitap s. 4 · PDF 9/96”', async ({ page }) => {
  await openBookAt(page, 9, { ui: 'tr' }); await expect(page.locator('.loc-label')).toHaveText(/Kitap s\. 4 · PDF 9\/96/)
})

test('A5.3 Go to page says which number it wants and handles both numberings', async ({ page }) => {
  await openBookAt(page, 9)
  await page.locator('.loc-label').click()
  const m = page.locator('.goto-box'); await expect(m).toBeVisible(); await expect(m).toContainText(/PDF page/i); await expect(m).toContainText(/printed/i); await expect(m).toContainText('96')
  await m.locator('[data-kind="pdf"]').click(); await m.locator('input').fill('30'); await page.keyboard.press('Enter'); await settle(page); expect(await pdfPage(page)).toBe(30)
  await page.locator('.loc-label').click(); await m.locator('[data-kind="book"]').click(); await m.locator('input').fill('4'); await page.keyboard.press('Enter'); await settle(page); expect(await pdfPage(page)).toBe(9)
  await page.locator('.loc-label').click(); await m.locator('[data-kind="book"]').click(); await m.locator('input').fill('iv'); await page.keyboard.press('Enter'); await settle(page); expect(await pdfPage(page)).toBe(4)
})

test('A5.4 repeated and missing labels: no fixed offset is assumed', async ({ page }) => {
  await boot(page); await importBook(page, await book('messy', { pages: 12, labels: 'messy', sims: false, title: 'Messy labels' }))
  await gotoPdf(page, 10); await expect(page.locator('.loc-label')).toHaveText(/^PDF 10\/12/)
  await gotoPdf(page, 7); await expect(page.locator('.loc-label')).toHaveText(/p\. 2 · PDF 7\/12/)
  await page.locator('.loc-label').click(); const m = page.locator('.goto-box'); await m.locator('[data-kind="book"]').click(); await m.locator('input').fill('2')
  await expect(m.locator('.goto-pick button')).toHaveCount(2); await m.locator('.goto-pick button', { hasText: 'PDF 4' }).click(); await settle(page); expect(await pdfPage(page)).toBe(4)
})

for (const how of ['run', 'ask', 'ask-selection']) test(`A5.5 asked on PDF 9, answered while on PDF 10: the answer stays with PDF 9 (${how})`, async ({ page, ai }) => {
  const hold = ai.hold()
  await openBookAt(page, 9)
  if (how === 'ask-selection') { await selectFormula(page, { touch: true }); await page.evaluate(() => { const r = window.marginalia.reader; r.ai.setContext({ kind: 'selection', text: r.lastSel.text, anchor: r.lastSel.anchor }); }); await gotoPdf(page, 10) }
  await openPanel(page, 'ai')
  await page.evaluate(how => { const a = window.marginalia.reader.ai; how === 'run' ? a.run('explain', { scope: 'page' }) : a.ask('What is this about?') }, how)
  await page.evaluate(() => window.marginalia.reader.viewer.goToPage(10)) // turn the page at once, before the request is even built
  await hold.reached; hold.release(); await page.waitForSelector('text=LAST-PARAGRAPH')
  const m = await page.evaluate(() => { const m = window.marginalia.reader.ai.messages.at(-1); return { page: m.anchor?.page + 1, source: m.source } })
  expect(m.page).toBe(9); expect(m.source).toMatch(/PDF 9/)
  if (how !== 'ask-selection') expect(ai.calls.at(-1).page).toBe(9)
})

test('A5.6 a source click opens the page and marks the passage; Back returns to the old reading position', async ({ page, ai }) => {
  await openBookAt(page, 9); await selectFormula(page, { touch: true })
  await page.evaluate(async () => { const r = window.marginalia.reader, { saveQuote } = await import('/src/ui/quotes.js'); await saveQuote(r, { text: r.lastSel.text, anchor: r.lastSel.anchor, quiet: true }); r.viewer.clearSelection() })
  await openPanel(page, 'ai'); await page.evaluate(() => window.marginalia.reader.ai.run('explain', { scope: 'page' })); await page.waitForSelector('text=LAST-PARAGRAPH')
  const from = async (label, act) => {
    await gotoPdf(page, 30); const pos = () => page.evaluate(() => { const l = window.marginalia.reader.viewer.location(); return l.page + l.offset }), top0 = await pos()
    await act(); await page.waitForFunction(() => window.marginalia.reader.viewer.currentPage === 8, null, { timeout: 6000 }).catch(() => {}); await settle(page)
    expect(await pdfPage(page), label).toBe(9)
    const back = page.locator('.back-pill button').first(); await expect(back, label + ': back button').toBeVisible(); await back.click(); await settle(page)
    expect(Math.abs(await pos() - top0), label + ': back').toBeLessThan(.03)
  }
  await from('citation', async () => { await openPanel(page, 'ai'); await page.locator('.msg.ai .cite').first().click() })
  await from('answer source', async () => { await openPanel(page, 'ai'); await page.locator('.msg.ai .msg-foot button', { hasText: 'Source' }).first().click() })
  await from('highlight', async () => { await openPanel(page, 'quotes'); await page.locator('.quote-card .qc-open').first().click(); await expect(page.locator('.flash-mark').first()).toBeVisible() })
})

test('A5.7 a highlight on the next visible page is labelled with its own page', async ({ page }) => {
  await openBookAt(page, 9)
  const label = await page.evaluate(async () => {
    const r = window.marginalia.reader, { saveQuote } = await import('/src/ui/quotes.js')
    const q = await saveQuote(r, { text: 'x', anchor: { page: 9, rects: [{ p: 9, x: .1, y: .1, w: .3, h: .02 }] }, quiet: true }); return q.label
  })
  expect(label).toMatch(/PDF 10/); expect(label).toContain('Conditional probability')
})

test('A5.8 TR → EN → TR on one page: right language, own cache, offline too, late replies ignored', async ({ page, ai, context }) => {
  ai.reply = r => r.lang === 'tr' ? `TR-YANIT ${r.page || ''} standart hata $\\mathrm{SE}=0.16$, 2500 atış` : `EN-REPLY ${r.page || ''} standard error $\\mathrm{SE}=0.16$, 2500 flips`
  await openBookAt(page, 9, { settings: { targetLanguage: 'Turkish' } }); await openPanel(page, 'translate')
  const out = page.locator('.tr-out'), lang = page.locator('.translate-panel select').first()
  await expect(out).toContainText('TR-YANIT'); expect(ai.calls.at(-1).lang).toBe('tr')
  await lang.selectOption('English'); await expect(out).toContainText('EN-REPLY'); expect(ai.calls.at(-1).lang).toBe('en')
  const n = ai.calls.length; await context.setOffline(true)
  await lang.selectOption('Turkish'); await expect(out).toContainText('TR-YANIT'); expect(ai.calls.length, 'cached, no request').toBe(n)
  await expect(out.locator('.katex')).toHaveCount(1); await expect(out).toContainText('2500'); await context.setOffline(false)
  // reversed replies: TR for PDF 10 is held back, EN for PDF 10 arrives first, then TR arrives late
  const late = ai.hold(r => r.lang === 'tr')
  await gotoPdf(page, 10); await late.reached
  await lang.selectOption('English'); await expect(out).toContainText('EN-REPLY'); late.release(); await page.waitForTimeout(400)
  await expect(out).toContainText('EN-REPLY'); await expect(out).not.toContainText('TR-YANIT')
  // explanations keep their own cache per language
  ai.reply = r => r.lang === 'tr' ? 'TR-AÇIKLAMA LAST-PARAGRAPH' : 'EN-EXPLANATION LAST-PARAGRAPH'
  await openPanel(page, 'ai')
  const explain = l => page.evaluate(async l => { const { settings } = await import('/src/settings.js'); settings.answerLanguage = l; await window.marginalia.reader.ai.run('explain', { scope: 'page' }); return window.marginalia.reader.ai.messages.at(-1).display }, l)
  expect(await explain('Turkish')).toContain('TR-AÇIKLAMA'); expect(await explain('English')).toContain('EN-EXPLANATION'); const k = ai.calls.length
  expect(await explain('Turkish')).toContain('TR-AÇIKLAMA'); expect(ai.calls.length).toBe(k)
})
