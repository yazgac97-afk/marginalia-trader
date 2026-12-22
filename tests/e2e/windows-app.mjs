// Starts the PACKAGED desktop app (not the dev server) with an empty temporary profile and a synthetic book, and walks
// through the things that depend on the real shell: window, import, zoom, panels, selection, simulator, keys, restart.
// node tests/e2e/windows-app.mjs "Marginalia Trader/Marginalia Trader.exe"
import { _electron as electron } from '@playwright/test'
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { makeBook, FORMULA } from './fixture-pdf.mjs'

const exe = resolve(process.argv[2]), extra = process.argv.slice(3), profile = mkdtempSync(join(tmpdir(), 'mt-test-')), out = 'app-screens'
mkdirSync(out, { recursive: true })
const pdf = join(profile, 'test-book.pdf'); writeFileSync(pdf, await makeBook())
let n = 0, failed = 0
const check = (name, ok, info = '') => { console.log(`${ok ? '✓' : '✘'} ${name}${info !== '' ? ` (${info})` : ''}`); if (!ok) failed++ }
const launch = async () => {
  const app = await electron.launch({ executablePath: exe, args: extra, env: { ...process.env, MARGINALIA_TEST_DATA: profile }, timeout: 90000 }), page = await app.firstWindow({ timeout: 90000 })
  page.setDefaultTimeout(20000); await page.waitForSelector('.library', { timeout: 60000 })
  await page.evaluate(() => { document.querySelectorAll('.modal-wrap').forEach(m => m.remove()) })
  return { app, page }
}
const wait = (page, ms = 700) => page.waitForTimeout(ms)
const shot = async (page, name) => { await wait(page); await page.screenshot({ path: `${out}/${String(++n).padStart(2, '0')} ${name}.png` }) }
const R = 'window.marginalia.reader'
try {
  let { app, page } = await launch()
  const size = await app.evaluate(({ BrowserWindow, screen, app }) => ({ win: BrowserWindow.getAllWindows()[0].getContentBounds(), scale: screen.getPrimaryDisplay().scaleFactor, version: app.getVersion(), name: app.getName(), data: app.getPath('userData') }))
  console.log('app', JSON.stringify(size)); check('own test profile, not the user’s data folder', size.data.includes('mt-test-'), size.data)
  await page.setInputFiles('.library input[type=file]', pdf); await page.waitForSelector('.reader .textLayer span', { timeout: 60000 })
  await page.evaluate(`${R}.viewer.goToPage(9)`); await page.waitForSelector('.pdf-page[data-i="8"] .textLayer span'); await wait(page)
  check('page name', /p\. 4 · PDF 9\/96/.test(await page.locator('.loc-main').innerText()), await page.locator('.loc-main').innerText()); await shot(page, 'reader')
  await page.click('button[title="Zoom in"]'); await wait(page, 1200)
  const h = () => page.locator('.textLayer span', { hasText: FORMULA }).first().evaluate(e => e.getBoundingClientRect().height)
  const h0 = await h(); await page.evaluate(`${R}.openPanel('ai')`); await page.evaluate(`${R}.setPanelSize('half')`); await wait(page, 1200); const h1 = await h()
  check('fixed zoom: panel does not shrink the text', Math.abs(h1 - h0) <= 1, `${h0.toFixed(1)} → ${h1.toFixed(1)} px`); await shot(page, 'AI panel half'); await page.evaluate(`${R}.closePanel()`); await wait(page)
  const b = await page.locator('.textLayer span', { hasText: FORMULA }).first().boundingBox()
  await page.mouse.move(b.x + 1, b.y + b.height / 2); await page.mouse.down(); await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2, { steps: 5 }); await page.mouse.move(b.x + b.width + 2, b.y + b.height / 2, { steps: 5 }); await page.mouse.up()
  await page.waitForSelector('.sel-popup .sp-explain'); check('selection is exactly the line', await page.evaluate(`${R}.lastSel.text`) === FORMULA, await page.evaluate(`${R}.lastSel.text`)); await shot(page, 'selection menu')
  await page.locator('.sel-popup .sp-hl').click(); await wait(page); check('highlight drawn', await page.locator('.hl').count() > 0)
  await page.keyboard.press('Control+k'); await page.waitForSelector('.palette-wrap'); await page.keyboard.press('Escape'); await wait(page, 200); check('Ctrl+K opens, Esc closes the palette', await page.locator('.palette-wrap').count() === 0)
  await page.evaluate(`${R}.viewer.goToPage(20)`); await page.locator('.tm-run').first().click(); await page.waitForSelector('.tm-sim-chart svg'); await wait(page)
  const over = await page.evaluate(() => { const s = document.querySelector('.tm-sim-panel').getBoundingClientRect(), p = document.querySelector('.viewer-wrap').getBoundingClientRect(); return Math.max(0, p.right - s.left) }); check('simulator beside the book', innerSide(over), `overlap ${over}px`); await shot(page, 'simulator'); await page.locator('.tm-sim-x').click()
  await page.evaluate(`${R}.viewer.goToPage(9)`); await wait(page, 1500); await app.close()
  ;({ app, page } = await launch()); await page.locator('.continue-card').click(); await page.waitForSelector('.reader .textLayer span', { timeout: 60000 }); await wait(page, 1500)
  check('after a restart: same page', await page.evaluate(`${R}.viewer.currentPage`) === 8); check('after a restart: the highlight is there once', new Set(await page.locator('.hl').evaluateAll(e => e.map(x => x.style.top))).size === 1); await shot(page, 'after restart')
  await app.close()
} catch (e) { failed++; console.log('✘ stopped:', String(e.message || e).slice(0, 600)) }
function innerSide(o) { return o <= 1 }
console.log(failed ? `${failed} failed` : 'all passed'); process.exit(failed ? 1 : 0)
