// B4 · “Explain one by one” with 0, 1 and 3 highlights.
import { test, expect, openBookAt, settle } from './helpers.mjs'
const start = async (page, n) => {
  await openBookAt(page, 9)
  await page.evaluate(async n => { const r = window.marginalia.reader, { saveQuote } = await import('/src/ui/quotes.js'); for (let i = 0; i < n; i++) await saveQuote(r, { text: `Highlight number ${i + 1}`, anchor: { page: 8 + i, rects: [{ p: 8 + i, x: .1, y: .2, w: .3, h: .02 }] }, quiet: true }); r.explainQuotes() }, n)
  await expect(page.locator('.walk')).toBeVisible(); return page.locator('.walk')
}
test('B4.1 none: no Previous / Next, one way back to the book', async ({ page }) => {
  const w = await start(page, 0)
  await expect(w.getByRole('button', { name: /Previous/ })).toHaveCount(0); await expect(w.getByRole('button', { name: /^Next/ })).toHaveCount(0)
  await w.getByRole('button', { name: 'Back to the book and select text' }).click(); await expect(page.locator('.walk')).toHaveCount(0); await expect(page.locator('.reader')).toBeVisible()
})
test('B4.2 one: no navigation', async ({ page, ai }) => {
  const w = await start(page, 1); await expect(w).toContainText('Highlight number 1')
  await expect(w.getByRole('button', { name: /Previous/ })).toHaveCount(0); await expect(w.getByRole('button', { name: /^Next/ })).toHaveCount(0)
})
test('B4.3 three: stops at both ends; deleting the open one moves to a neighbour', async ({ page, ai }) => {
  const w = await start(page, 3), prev = w.getByRole('button', { name: /Previous/ }), next = w.getByRole('button', { name: /^Next/ })
  await expect(prev).toBeDisabled(); await expect(next).toBeEnabled()
  await next.click(); await next.click(); await expect(w).toContainText('Highlight number 3'); await expect(next).toBeDisabled(); await page.keyboard.press('ArrowRight'); await expect(w).toContainText('3 / 3')
  await w.getByRole('button', { name: 'Delete highlight' }).click(); await expect(w).toContainText('2 / 2'); await expect(w).toContainText('Highlight number 2')
  await prev.click(); await expect(w).toContainText('Highlight number 1'); await w.getByRole('button', { name: 'Delete highlight' }).click(); await expect(w).toContainText('Highlight number 2'); await expect(prev).toHaveCount(0)
  await w.getByRole('button', { name: 'Delete highlight' }).click(); await expect(w.getByRole('button', { name: 'Back to the book and select text' })).toBeVisible()
})
