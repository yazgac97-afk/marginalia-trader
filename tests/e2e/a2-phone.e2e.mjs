// A2 · phone: every main control fully on screen, named, 44 px, one tap = one command; Back closes the top layer first.
import { test, expect, openBookAt, openPanel, cutOff, settle, panelTab, isPhone, box, pdfPage, boot, importBook, book, gotoPdf } from './helpers.mjs'

const LONG = { en: 'Fundamentals of Probability and Statistics for Trading Interviews — A Very Long Workbook Title', tr: 'Alım Satım Mülakatları İçin Olasılık ve İstatistiğin Temelleri — Çok Uzun Bir Çalışma Kitabı Adı' }
const MAIN = '.reader-top button, .bottombar button, .bottombar input'
test.beforeEach(({}, info) => { test.skip(!isPhone(info), 'phone layout only') })

for (const w of [360, 390, 412]) for (const ui of ['en', 'tr']) test(`A2.1 ${w}px ${ui}: main bar, bottom bar and tabs are fully inside the screen`, async ({ page }) => {
  await page.setViewportSize({ width: w, height: 800 })
  await openBookAt(page, 9, { ui, book: 'long-' + ui, bookOpts: { title: LONG[ui] } })
  expect(await cutOff(page, MAIN), 'reader bars').toEqual([])
  const clip = await page.evaluate(() => [...document.querySelectorAll('.loc-label')].filter(e => e.scrollWidth > e.clientWidth + 1).map(e => e.textContent)); expect(clip, 'page counter cut').toEqual([])
  await openPanel(page, 'ai')
  expect(await cutOff(page, '.panel-tabs button, .ai-scope-row button, .ai-scope-row select, .ai-compose button, .ai-compose textarea'), 'AI panel').toEqual([])
})

test('A2.2 the title opens the full book and chapter name', async ({ page }) => {
  await openBookAt(page, 9, { book: 'long-en', bookOpts: { title: LONG.en } })
  await page.locator('.title-stack').click()
  const pop = page.locator('.title-pop'); await expect(pop).toBeVisible(); await expect(pop).toContainText(LONG.en); await expect(pop).toContainText('Standard error and sample size')
})

test('A2.3 secondary tools are in a menu with names', async ({ page }) => {
  await openBookAt(page, 9)
  await page.locator('.more-btn').click()
  const t = await page.locator('.more-menu').innerText()
  for (const n of ['Contents', 'Search in book', 'Image → Text', 'Translate', 'Clear selections', 'Bookmark', 'Appearance', 'Chat']) expect(t, n).toContain(n)
})

test('A2.4 one scope menu with full names; says why Selection is off; whole book and back', async ({ page, ai }) => {
  await openBookAt(page, 9); await openPanel(page, 'ai')
  const sel = page.locator('.ai-scope-select'); await expect(sel).toBeVisible()
  const opts = await sel.locator('option').allTextContents()
  expect(opts.join('|')).toMatch(/Selection.*\|This page\|.*Pages.*\|.*chapter.*\|Whole book/i); expect(opts[0]).toMatch(/select .*first/i)
  await sel.selectOption('document'); expect(await page.evaluate(() => window.marginalia.reader.ai.scope)).toBe('document')
  await sel.selectOption('page'); expect(await page.evaluate(() => window.marginalia.reader.ai.scope)).toBe('page')
})

test('A2.5 the open tool shows its name, the others are one named tap away, targets are 44 × 44', async ({ page }) => {
  await openBookAt(page, 9); await openPanel(page, 'quotes')
  await expect(page.locator('.panel-tabs .tab.on')).toContainText('Highlights')
  expect(await page.locator('.panel-tabs .tab.on span').first().isVisible(), 'name of the open tool').toBe(true)
  const small = await page.evaluate(() => [...document.querySelectorAll('.panel-tabs button')].filter(b => b.offsetParent).map(b => [b.title || b.textContent, b.getBoundingClientRect()]).filter(([, r]) => r.width < 43.5 || r.height < 43.5).map(([n, r]) => `${n} ${Math.round(r.width)}×${Math.round(r.height)}`))
  expect(small).toEqual([])
  await page.locator('.panel-tabs .tab-more').click()
  const names = await page.locator('.popover .menu-item').allInnerTexts(), shown = await page.locator('.panel-tabs .tab').allInnerTexts()
  const all = [...names, ...shown].join('|'); for (const n of ['AI', 'Topic', 'Translate', 'Notes', 'Highlights', 'Bookmarks', 'Contents', 'Search']) expect(all).toContain(n)
  await page.locator('.popover .menu-item', { hasText: 'Contents' }).click(); await expect(page.locator('.toc-panel')).toBeVisible()
})

test('A2.6 a tap runs its command once', async ({ page }) => {
  await openBookAt(page, 9)
  await page.evaluate(() => { const r = window.marginalia.reader, o = r.openPanel.bind(r); window.__n = 0; r.openPanel = (...a) => { window.__n++; return o(...a) } })
  const b = await box(page.locator('.ai-btn')); await page.touchscreen.tap(b.x + b.width / 2, b.y + b.height / 2); await settle(page)
  expect(await page.evaluate(() => window.__n)).toBe(1); await expect(page.locator('.ai-panel')).toBeVisible()
})

test('A2.7 with the keyboard open the question, Send and Close can be reached', async ({ page }) => {
  await openBookAt(page, 9); await openPanel(page, 'ai')
  await page.locator('.ai-input').first().focus()
  await page.setViewportSize({ width: 412, height: 520 }); await settle(page) // the keyboard takes ~395 px (Android resizes the WebView)
  expect(await cutOff(page, '.ai-panel .ai-input, .ai-panel .send, .panel-tabs button[title="Close panel"]')).toEqual([])
})

test('A2.8 Android Back closes the top temporary layer first', async ({ page }) => {
  await openBookAt(page, 9); await openPanel(page, 'ai')
  await page.locator('.more-btn').click(); await expect(page.locator('.more-menu')).toBeVisible()
  const back = () => page.evaluate(() => window.marginalia.back())
  await back(); await expect(page.locator('.more-menu')).toHaveCount(0); await expect(page.locator('.reader.panel-open')).toHaveCount(1)
  await back(); await expect(page.locator('.reader.panel-open')).toHaveCount(0); await expect(page.locator('.reader')).toBeVisible()
  await back(); await expect(page.locator('.library')).toBeVisible()
})
