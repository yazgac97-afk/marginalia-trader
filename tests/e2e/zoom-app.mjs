// Browser zoom (Ctrl + / Ctrl −) inside the real desktop shell. Not the same thing as Windows display scaling, which the
// win125 / win150 layouts cover. node tests/e2e/zoom-app.mjs <electron executable> [args…]
import { _electron as electron } from '@playwright/test'
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { makeBook, FORMULA } from './fixture-pdf.mjs'
import { cutOff } from './helpers.mjs'

const profile = mkdtempSync(join(tmpdir(), 'mt-test-')), out = process.env.E2E_SHOTS || 'app-screens'
mkdirSync(out, { recursive: true })
const pdf = join(profile, 'test-book.pdf'); writeFileSync(pdf, await makeBook())
let failed = 0
const check = (name, ok, info = '') => { console.log(`${ok ? '✓' : '✘'} ${name}${info !== '' ? ` (${info})` : ''}`); if (!ok) failed++ }
const app = await electron.launch({ executablePath: resolve(process.argv[2]), args: process.argv.slice(3), env: { ...process.env, MARGINALIA_TEST_DATA: profile }, timeout: 90000 }), page = await app.firstWindow()
page.setDefaultTimeout(20000); await page.waitForSelector('.library', { timeout: 60000 })
await page.evaluate(() => document.querySelectorAll('.modal-wrap').forEach(m => m.remove()))
await page.setInputFiles('.library input[type=file]', pdf); await page.waitForSelector('.reader .textLayer span', { timeout: 60000 })
const R = 'window.marginalia.reader', wait = (ms = 900) => page.waitForTimeout(ms)
await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(1366, 768)); await wait()
for (const z of [1, 1.25, 1.5]) {
  await app.evaluate(({ BrowserWindow }, z) => BrowserWindow.getAllWindows()[0].webContents.setZoomFactor(z), z); await wait(1200)
  const w = await page.evaluate(() => [innerWidth, innerHeight, +devicePixelRatio.toFixed(2)].join(' × ')), n = `zoom ${z * 100}% [${w}]`
  await page.evaluate(`${R}.viewer.goToPage(9)`); await page.waitForSelector('.pdf-page[data-i="8"] .textLayer span'); await wait()
  check(`${n}: every button of the bars is inside and free`, !(await cutOff(page, '.topbar button, .bottombar button')).length, (await cutOff(page, '.topbar button, .bottombar button')).join('; '))
  await page.evaluate(`${R}.openPanel('ai')`); await wait(1200)
  const c = await cutOff(page, '.panel-tabs button, .topbar button'); check(`${n}: panel open, tabs and Close reachable`, !c.length && await page.locator('button[title="Close panel"]').isVisible(), c.join('; '))
  check(`${n}: the page does not scroll sideways as a whole`, await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1))
  // page.screenshot counts in CSS pixels and would cut the picture off at a zoom other than 100%: ask the window itself
  writeFileSync(`${out}/zoom ${z * 100}.png`, Buffer.from(await app.evaluate(async ({ BrowserWindow }) => (await BrowserWindow.getAllWindows()[0].webContents.capturePage()).toPNG().toString('base64')), 'base64'))
  await page.evaluate(`${R}.closePanel()`); await wait()
  const b = await page.locator('.textLayer span', { hasText: FORMULA }).first().boundingBox()
  await page.mouse.move(b.x + 1, b.y + b.height / 2); await page.mouse.down(); await page.mouse.move(b.x + b.width + 2, b.y + b.height / 2, { steps: 6 }); await page.mouse.up()
  await page.waitForSelector('.sel-popup .sp-explain'); const m = await cutOff(page, '.sel-popup button')
  check(`${n}: exactly the formula is selected, its menu is on screen`, await page.evaluate(`${R}.lastSel.text`) === FORMULA && !m.length, m.join('; '))
  await page.keyboard.press('Escape'); await wait(400)
}
await app.close(); console.log(failed ? `${failed} failed` : 'all passed'); process.exit(failed ? 1 : 0)
