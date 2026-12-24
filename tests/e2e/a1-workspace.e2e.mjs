// A1 · desktop workspace: zoom means one thing, panels don't shrink the text, simulator sits beside the book.
import { test, expect, openBookAt, selectFormula, selectionVisible, openPanel, panelTab, panelSize, panelShare, settle, box, pdfPage, FORMULA, gotoPdf, isDesktop, lettersBox } from './helpers.mjs'

test.beforeEach(({}, info) => { test.skip(!isDesktop(info), 'desktop layouts only') })
const textH = page => page.locator('.textLayer span', { hasText: FORMULA }).first().evaluate(e => e.getBoundingClientRect().height)
const pageW = page => page.locator('.pdf-page[data-i="8"]').evaluate(e => e.getBoundingClientRect().width)
const pct = async page => +(/(\d+)\s*%/.exec(await page.locator('.zoom-label').textContent())?.[1] || 0)

test('A1.1 zoom label follows the real page scale in fit mode and names the mode', async ({ page }) => {
  await openBookAt(page, 9)
  const w0 = await pageW(page), p0 = await pct(page), label = await page.locator('.zoom-label').innerText()
  await openPanel(page, 'ai')
  await page.evaluate(() => window.marginalia.reader.setPanelWidth(800)); await settle(page)
  const w1 = await pageW(page), p1 = await pct(page)
  expect(w1, 'fit width really changed the page').toBeLessThan(w0 - 40)
  expect(Math.abs(p1 / p0 - w1 / w0), `label ${p0}% → ${p1}% while the page went ${w0} → ${w1}px`).toBeLessThan(0.03)
  expect(label).toMatch(/fit width/i)
})

test('A1.2 at a fixed zoom the panel never shrinks the text; the document scrolls inside itself', async ({ page }) => {
  await openBookAt(page, 9)
  await page.click('button[title="Zoom in"]'); await settle(page)
  await page.waitForSelector('.pdf-page[data-i="8"] .textLayer span')
  const h0 = await textH(page), p0 = await pct(page)
  await openPanel(page, 'ai'); await page.evaluate(() => window.marginalia.reader.setPanelWidth(innerWidth / 2)); await settle(page)
  await page.waitForSelector('.pdf-page[data-i="8"] .textLayer span')
  const h1 = await textH(page)
  expect(Math.abs(h1 - h0), `text height ${h0} → ${h1}`).toBeLessThanOrEqual(1)
  expect(await pct(page)).toBe(p0)
  const o = await page.evaluate(() => ({ body: document.documentElement.scrollWidth - innerWidth, doc: document.querySelector('.pdf-scroll').scrollWidth >= document.querySelector('.pdf-page').offsetWidth }))
  expect(o.body, 'the page itself must not scroll sideways').toBeLessThanOrEqual(0); expect(o.doc).toBe(true)
})

test('A1.3 fit width, fit page and a fixed zoom are separate choices', async ({ page }) => {
  await openBookAt(page, 9)
  await page.click('.zoom-label')
  await page.locator('.zoom-menu [data-fit="page"]').click(); await settle(page)
  const r = await page.evaluate(() => ({ p: document.querySelector('.pdf-page').offsetHeight, v: document.querySelector('.pdf-scroll').clientHeight }))
  expect(r.p).toBeLessThanOrEqual(r.v); expect(await page.locator('.zoom-label').innerText()).toMatch(/fit page/i)
  await page.click('.zoom-label'); await page.locator('.zoom-menu [data-zoom="1"]').click(); await settle(page)
  expect(await pct(page)).toBe(100); expect(await page.locator('.zoom-label').innerText()).not.toMatch(/fit/i)
  expect(Math.abs(await pageW(page) - 595.28 * 96 / 72)).toBeLessThan(2) // 100 % = real size
})

test('A1.4 search opens narrow; AI and search remember their own width', async ({ page }, info) => {
  await openBookAt(page, 9)
  await openPanel(page, 'search')
  const w = (await panelShare(page)).w
  if (info.project.name === 'desktop') { expect(w).toBeGreaterThanOrEqual(380); expect(w).toBeLessThanOrEqual(440) } else expect(w).toBeLessThanOrEqual(440)
  await openPanel(page, 'ai'); expect(await panelSize(page, 'half')).toBe('ok')
  expect(Math.abs((await panelShare(page)).share - .5)).toBeLessThan(.03)
  await openPanel(page, 'search'); expect(Math.abs((await panelShare(page)).w - w), 'search keeps its narrow width').toBeLessThan(3)
  await openPanel(page, 'ai'); expect(Math.abs((await panelShare(page)).share - .5), 'AI keeps the chosen half').toBeLessThan(.03)
})

test('A1.5 the divider works with mouse and keyboard; double click resets', async ({ page }) => {
  await openBookAt(page, 9); await openPanel(page, 'search')
  const w0 = (await panelShare(page)).w, b = await box(page.locator('.panel-resizer'))
  await page.mouse.move(b.x + b.width / 2, 400); await page.mouse.down(); await page.mouse.move(b.x - 150, 400, { steps: 5 }); await page.mouse.up(); await settle(page)
  const w1 = (await panelShare(page)).w; expect(w1).toBeGreaterThan(w0 + 120)
  const rz = page.locator('.panel-resizer'); await rz.focus(); await expect(rz).toHaveAttribute('role', 'separator')
  await page.keyboard.press('ArrowLeft'); await settle(page); expect((await panelShare(page)).w).toBeGreaterThan(w1)
  await rz.dblclick(); await settle(page); expect(Math.abs((await panelShare(page)).w - w0)).toBeLessThan(3)
})

test('A1.6 closing the panel and every other tab stay visible', async ({ page }) => {
  await openBookAt(page, 9)
  for (const k of ['search', 'ai']) {
    await openPanel(page, k)
    const p = await box(page.locator('.side-panel'))
    const x = await box(page.locator('.panel-tabs button[title="Close panel"]'))
    expect(x.x + x.width).toBeLessThanOrEqual(p.x + p.width + .5)
    const cut = await page.evaluate(() => { const p = document.querySelector('.panel-tabs').getBoundingClientRect(); return [...document.querySelectorAll('.panel-tabs button')].filter(b => b.offsetParent).filter(b => { const r = b.getBoundingClientRect(); return r.left < p.left - .5 || r.right > p.right + .5 }).map(b => b.textContent || b.title) })
    expect(cut, 'tabs scrolled out of the panel').toEqual([])
  }
})

test('A1.7 simulator sits beside the book: nothing covered, no dimming, own scrolling, parameters survive a selection', async ({ page }) => {
  await openBookAt(page, 20)
  await page.locator('.tm-run').first().click(); await page.waitForSelector('.tm-sim-panel'); await settle(page)
  const g = await page.evaluate(() => {
    const s = document.querySelector('.tm-sim-panel').getBoundingClientRect(), v = document.querySelector('.viewer-wrap').getBoundingClientRect(), pg = document.querySelector('.pdf-page[data-i="19"]').getBoundingClientRect()
    const root = document.querySelector('.tm-sim'), bg = getComputedStyle(root).backgroundColor
    const hit = document.elementFromPoint(v.left + 60, 500)
    return { overlap: Math.max(0, Math.min(s.right, pg.right) - Math.max(s.left, pg.left)), dim: /rgba?\(0, 0, 0, 0\)|transparent/.test(bg) ? '' : bg, hit: !!hit?.closest('.viewer-wrap') }
  })
  expect(g.overlap, 'simulator covers the page').toBe(0); expect(g.dim, 'the book is dimmed').toBe(''); expect(g.hit, 'the book can be used').toBe(true)
  const num = page.locator('.tm-num').first(); await num.fill('5000'); await num.press('Enter')
  const st = () => page.evaluate(() => document.querySelector('.tm-sim-body').scrollTop)
  const s0 = await st(); await page.mouse.move(300, 500); await page.mouse.wheel(0, 200); await settle(page)
  expect(await st()).toBe(s0)
  await gotoPdf(page, 20); await selectFormula(page, { text: 'Paragraph 1 of page 20' })
  await expect(page.locator('.tm-sim-panel')).toBeVisible(); expect(await num.inputValue()).toMatch(/^5[,.]?000$/)
})

test('A1.8 search → AI → half → close → simulator → close keeps document, page and the selected formula in view', async ({ page }) => {
  await openBookAt(page, 9)
  await page.click('button[title="Zoom in"]'); await settle(page); await page.waitForSelector('.pdf-page[data-i="8"] .textLayer span')
  await selectFormula(page)
  const h0 = await textH(page), id = await page.evaluate(() => window.marginalia.reader.book.id), bad = []
  const check = async step => {
    await settle(page)
    const s = await selectionVisible(page); if (!s.ok) bad.push(`${step}: ${s.why}`)
    if (await pdfPage(page) !== 9) bad.push(`${step}: page ${await pdfPage(page)}`)
    if (await page.evaluate(() => window.marginalia.reader.book.id) !== id) bad.push(step + ': other book')
    const h = await textH(page).catch(() => 0); if (Math.abs(h - h0) > 1) bad.push(`${step}: text height ${h0} → ${h}`)
  }
  await page.click('button[title^="Search in book"]'); await page.waitForTimeout(100); await check('search')
  await panelTab(page, 'AI'); await check('AI')
  await panelSize(page, 'half'); await check('half')
  await page.click('button[title="Close panel"]'); await check('close')
  await page.evaluate(async () => { const { openSim } = await import('/src/sims/index.js'); openSim({ type: 'basis', title: 'Basis convergence', params: { S: 4000, carry: 4, tau: 1, mode: 'exp', sign: 'S-F' } }, { workbook: 'T' }) }); await check('simulator')
  await page.locator('.tm-sim-x').click(); await check('simulator closed')
  expect(bad).toEqual([])
})

test('A1.10 a quick hand: Search right after selecting keeps the mark; a click on the page still removes it', async ({ page }) => {
  await openBookAt(page, 9)
  await page.waitForSelector('.pdf-page[data-i="8"] .textLayer span')
  // press, drag and focus change all within the time a fast user (or a fast computer) needs
  const span = page.locator('.textLayer span', { hasText: FORMULA }).first(), b = await lettersBox(span)
  await page.mouse.move(b.x + 1, b.y + b.height / 2); await page.mouse.down(); await page.mouse.move(b.x + b.width + 2, b.y + b.height / 2, { steps: 2 }); await page.mouse.up()
  await page.waitForFunction(() => window.marginalia.reader.lastSel?.text)
  await page.evaluate(() => { document.querySelector('button[title^="Search in book"]').click() })
  await page.waitForFunction(() => document.activeElement?.type === 'search'); await page.waitForTimeout(500); await settle(page)
  expect(await selectionVisible(page)).toEqual({ ok: true, why: '' })
  // clicking the empty part of the page lets go of it, also right after selecting
  const p = await page.locator('.pdf-page[data-i="8"]').boundingBox()
  await page.mouse.click(p.x + p.width / 2, p.y + Math.min(p.height, 600) * .8); await page.waitForTimeout(500)
  expect(await page.locator('.sel-keep').count()).toBe(0)
  const c = await lettersBox(span)
  await page.mouse.move(c.x + 1, c.y + c.height / 2); await page.mouse.down(); await page.mouse.move(c.x + c.width + 2, c.y + c.height / 2, { steps: 2 }); await page.mouse.up()
  await page.waitForFunction(() => !getSelection().isCollapsed); await page.waitForTimeout(300)
  await page.mouse.click(p.x + p.width / 2, p.y + Math.min(p.height, 600) * .8); await page.waitForTimeout(500)
  expect(await page.locator('.sel-keep').count()).toBe(0)
})

test('A1.9 closing the panel gives the focus back and does not move the page', async ({ page }) => {
  await openBookAt(page, 9)
  const top = () => page.evaluate(() => document.querySelector('.pdf-scroll').scrollTop / document.querySelector('.pdf-page').offsetHeight)
  const t0 = await top(), btn = page.locator('button[title^="Search in book"]')
  await btn.click(); await page.waitForFunction(() => document.activeElement?.type === 'search')
  await page.click('button[title="Close panel"]'); await settle(page)
  expect(Math.abs(await top() - t0)).toBeLessThan(.01)
  expect(await page.evaluate(() => document.activeElement === document.body || !document.activeElement?.isConnected), 'focus lost to the body').toBe(false)
})
