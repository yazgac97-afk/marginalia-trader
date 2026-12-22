// B5 · Basis convergence: the numbers, wrong input, and a header that never breaks word by word.
import { test, expect, openBookAt, settle, cutOff } from './helpers.mjs'
const num = t => Number(String(t).replace(/,/g, '').replace('−', '-'))
const open = async page => { await openBookAt(page, 20); await page.locator('.tm-run').first().click(); await expect(page.locator('.tm-sim-panel')).toBeVisible(); await settle(page) }
const read = page => page.locator('.tm-ro').evaluateAll(e => Object.fromEntries(e.map(x => [x.querySelector('.tm-ro-k').textContent, x.querySelector('.tm-ro-v').textContent])))
const set = async (page, i, v) => { const b = page.locator('.tm-num').nth(i); await b.fill(String(v)); await b.press('Enter') }

test('B5.1 S=4000, carry 4 %, T=1 → F ≈ 4163.24, basis ≈ −163.24; T=0 → F=S, basis 0', async ({ page }) => {
  await open(page); let r = await read(page)
  expect(num(r.Future)).toBeCloseTo(4000 * Math.exp(.04), 1); expect(num(r['Basis (S − F)'])).toBeCloseTo(-163.24, 1)
  await set(page, 2, 0); r = await read(page); expect(num(r.Future)).toBe(4000); expect(num(r['Basis (S − F)'])).toBe(0)
  const flat = await page.evaluate(() => { const d = document.querySelector('.tm-sim-chart .sim-line-a')?.getAttribute('d') || document.querySelector('.tm-sim-chart .sim-line-a')?.getAttribute('points') || ''; const ys = [...d.matchAll(/[-\d.]+[ ,]([-\d.]+)/g)].map(m => +m[1]); return Math.max(...ys) - Math.min(...ys) })
  expect(flat, 'the chart line is flat at T=0').toBeLessThan(.5)
})
test('B5.2 negative carry, decimal comma, wrong and empty input, reset', async ({ page }) => {
  await open(page)
  await set(page, 1, '-3'); let r = await read(page); expect(num(r.Future)).toBeCloseTo(4000 * Math.exp(-.03), 1)
  await set(page, 1, '4,5'); r = await read(page); expect(num(r.Future)).toBeCloseTo(4000 * Math.exp(.045), 1)
  expect(await page.locator('.tm-range').nth(1).inputValue()).toBe('4.5')
  const good = r.Future
  for (const bad of ['abc', '', '1.2.3']) { await set(page, 1, bad); await expect(page.locator('.tm-err:visible')).toHaveCount(1); expect((await read(page)).Future, `after “${bad}”`).toBe(good) }
  await set(page, 2, '-1'); await expect(page.locator('.tm-err:visible')).toHaveCount(2); expect((await read(page)).Future).toBe(good)
  await page.locator('button', { hasText: 'Reset to the recording' }).click(); r = await read(page)
  expect(num(r.Future)).toBeCloseTo(4163.24, 1); await expect(page.locator('.tm-err:visible')).toHaveCount(0); expect(await page.locator('.tm-num').nth(1).inputValue()).toBe('4')
})
test('B5.3 boxes, readouts, explanation and chart show the same state', async ({ page }) => {
  await open(page); await page.locator('.tm-range').first().evaluate(e => { e.value = 5000; e.dispatchEvent(new Event('input')) })
  const r = await read(page); expect(await page.locator('.tm-num').first().inputValue()).toBe('5000'); expect(num(r.Spot)).toBe(5000)
  const exp = await page.locator('.tm-exp').innerText(); expect(exp.replace(/,/g, '')).toContain(String(Math.round(5000 * Math.exp(.04))).slice(0, 4)); expect(await page.locator('.tm-sim-chart').innerText()).toMatch(/5,[02]00/)
})
test('B5.4 lesson name on its own full-width row; nothing is cut', async ({ page }) => {
  await open(page)
  const g = await page.evaluate(() => { const n = document.querySelector('.tm-sim-name'), p = document.querySelector('.tm-sim-panel').getBoundingClientRect(), r = n.getBoundingClientRect(), reset = [...document.querySelectorAll('.tm-sim-head button')].find(b => /Reset/.test(b.textContent)).getBoundingClientRect(); return { lines: Math.round(r.height / parseFloat(getComputedStyle(n).lineHeight)), w: r.width / p.width, below: reset.top >= r.bottom - 1, over: [...document.querySelectorAll('.tm-sim-chart svg, .tm-ctl-line, .tm-num, .tm-sim-head *')].filter(e => { const q = e.getBoundingClientRect(); return q.width && (q.right > p.right + 1 || q.left < p.left - 1) }).length } })
  expect(g.lines).toBe(1); expect(g.w).toBeGreaterThan(.6); expect(g.below, 'reset is on the second row').toBe(true); expect(g.over).toBe(0)
})
