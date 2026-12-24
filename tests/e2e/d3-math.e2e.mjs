// D3 · 8.15: the math buttons ask for plain explanations, and the answer is easy to follow on screen.
import { test, expect, openBookAt, openPanel, selectFormula, settle, isDesktop, boot, importBook, book, gotoPdf } from './helpers.mjs'

const PLAIN = String.raw`### What is it about?

You flip a coin 10 times.

### With numbers

**Step 1 · Multiply the two chances**

Both results are possible.

$$0.5 \times 0.5 = 0.25$$

This is the noise of one flip.

**Step 2 · Divide by the flips**

More flips calm it down.

$$\frac{0.25}{10} = 0.025$$

This is the noise of ten flips.

### The same with letters

$$SE = \sqrt{\frac{p(1-p)}{n}}$$

| Letter | In our example | In plain words |
|---|---|---|
| $p$ | $0.5$ | chance of heads |
| $n$ | $10$ | how many flips |

### Your turn

What if you flip 40 times?

<details><summary>Answer</summary>

About $0.08$.

</details>`
const ctx = page => page.evaluate(() => { const r = window.marginalia.reader; r.ai.setContext({ kind: 'selection', text: 'SE = sqrt( p x (1 - p) / n )', anchor: r.viewer.currentAnchor(), context: '' }) })
const run = async (page, a) => { await ctx(page); await page.evaluate(a => window.marginalia.reader.ai.run(a, { scope: 'lasso' }), a); await page.waitForSelector('.msg.ai:not(.closed) .katex-display') }

test('D3.1 the math buttons of the AI panel send the plain rules and their own question', async ({ page, ai }) => {
  ai.reply = () => PLAIN; await openBookAt(page, 9); await openPanel(page, 'ai')
  for (const [a, q] of [['mathexplain', 'WHAT DOES THIS MEAN'], ['symbols', 'WHAT IS EACH OF THESE LETTERS'], ['logic', 'WHY DOES THE FORMULA LOOK LIKE THIS'], ['example', 'HOW DO I DO IT WITH NUMBERS'], ['dissect', 'WHICH PIECE IS WHAT']]) { await run(page, a); const c = ai.calls.at(-1).last; expect(c, a).toContain(q); expect(c, a).toContain('NUMBERS FIRST, LETTERS AFTER'); expect(c, a).toContain('SE = sqrt') }
})
test('D3.2 the Topic buttons do the same on a grabbed area', async ({ page, ai }) => {
  ai.reply = () => PLAIN; await openBookAt(page, 9)
  await page.evaluate(() => { const r = window.marginalia.reader; r.grab.load({ text: 'SE = sqrt( p x (1 - p) / n )', image: null, anchor: r.viewer.currentAnchor(), label: 'x', source: 'selection' }) }); await openPanel(page, 'grab')
  for (const [a, q] of [['decompose', 'WHAT DOES EACH PIECE DO'], ['narrate', 'LIKE A SENTENCE']]) { await page.evaluate(a => window.marginalia.reader.grab.run(a), a); await expect.poll(() => ai.calls.at(-1)?.last || '').toContain(q); expect(ai.calls.at(-1).text).toContain('NUMBERS FIRST') }
  await expect(page.locator('.snip-card .msg-again:visible')).toHaveCount(2); await page.locator('.snip-card .msg-again:visible .btn').first().click()
  await expect.poll(() => ai.calls.at(-1).last).toContain('much simpler'); expect(ai.calls.at(-1).last).toContain('noise of ten flips')
})
test('D3.3 every step stands apart; nothing scrolls sideways; on a touch screen one + per step', async ({ page, ai }, info) => {
  ai.reply = () => PLAIN; await openBookAt(page, 9); await openPanel(page, 'ai'); await run(page, 'mathexplain'); await page.waitForSelector('.md[data-editable] .step-h'); await settle(page); await page.mouse.move(2, 2)
  expect(await page.locator('.step-h .step-n').allInnerTexts()).toEqual(['Step 1', 'Step 2'])
  const g = await page.evaluate(() => { const md = document.querySelector('.md[data-editable]'), bs = [...md.querySelectorAll(':scope > .mdb')], top = i => bs[i].getBoundingClientRect(); const s = bs.map((b, i) => b.querySelector(':scope > .step-h') ? i : -1).filter(i => i > 0); return { before: s.map(i => top(i).top - top(i - 1).bottom), after: s.map(i => top(i + 1).top - top(i).bottom), wide: md.scrollWidth - md.clientWidth, plus: bs.filter(b => { const t = b.querySelector(':scope > .mdb-tools'); return t && getComputedStyle(t).display !== 'none' }).length, blocks: bs.length } })
  g.before.slice(1).forEach((b, i) => expect(b, 'more space before a step than inside it').toBeGreaterThan(g.after[i + 1])); expect(g.wide).toBeLessThanOrEqual(0)
  if (!isDesktop(info)) { expect(g.plus, JSON.stringify(g)).toBeLessThanOrEqual(6); expect(g.plus).toBeGreaterThanOrEqual(4) } else expect(g.plus).toBe(0)
})
test('D3.4 Simpler and Another example: under the answer, about that answer, linked to the same source', async ({ page, ai }) => {
  ai.reply = () => PLAIN; await openBookAt(page, 9); await openPanel(page, 'ai'); await run(page, 'mathexplain'); const src = await page.evaluate(() => window.marginalia.reader.ai.messages.at(-1).source)
  const b = page.locator('.msg.ai:not(.closed) .msg-again .btn'); await expect(b).toHaveText(['Simpler', 'Another example']); await b.nth(0).click()
  await expect.poll(() => ai.calls.length).toBe(2); expect(ai.calls[1].last).toContain('much simpler'); expect(ai.calls[1].last).toContain('This is the noise of ten flips'); expect(ai.calls[1].last).toContain('SE = sqrt')
  await expect.poll(() => page.evaluate(() => [window.marginalia.reader.ai.messages.at(-1).label, window.marginalia.reader.ai.messages.at(-1).source])).toEqual(['Simpler · Explain math', src])
  await page.locator('.msg.ai:not(.closed) .msg-again .btn').nth(1).click(); await expect.poll(() => ai.calls.length).toBe(3); expect(ai.calls[2].last).toContain('one more worked example')
})
test('D3.5 no such buttons under an answer without mathematics; the length menu still works', async ({ page, ai }) => {
  ai.reply = r => /history/.test(r.last) ? 'Plain words only.' : PLAIN; await openBookAt(page, 9); await openPanel(page, 'ai')
  await page.evaluate(() => { const r = window.marginalia.reader; r.ai.setContext({ kind: 'selection', text: 'history of trading floors', anchor: r.viewer.currentAnchor(), context: '' }); return r.ai.run('summarize', { scope: 'lasso' }) }); await expect(page.locator('.msg.ai .md')).toContainText('Plain words only'); await expect(page.locator('.msg-again:visible')).toHaveCount(0)
  await run(page, 'logic'); expect(ai.calls.at(-1).last).toContain('LENGTH: MEDIUM. All sections above'); await page.evaluate(() => window.marginalia.reader.ai.run('logic', { scope: 'lasso', length: 'short', force: true })); await expect.poll(() => ai.calls.at(-1).last).toContain('calculation with numbers in at most 4 steps')
})
test('D3.6 pressing the same math button again reuses the new-style answer', async ({ page, ai }) => {
  ai.reply = () => PLAIN; await openBookAt(page, 9); await openPanel(page, 'ai'); await run(page, 'example'); await run(page, 'example'); expect(ai.calls.length, 'no second request').toBe(1)
  expect(await page.evaluate(() => new Promise(res => { const r = indexedDB.open('marginalia'); r.onsuccess = () => { const d = r.result, s = [...d.objectStoreNames].find(n => /cache/i.test(n)); if (!s) return res('no store'); const q = d.transaction(s).objectStore(s).getAllKeys(); q.onsuccess = () => res(q.result.filter(k => /act:example/.test(k)).every(k => /~plain1/.test(k))) } }))).toBe(true)
})
