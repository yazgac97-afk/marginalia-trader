// Shared helpers for the end-to-end tests. Every test runs in its own fresh browser profile (never the user's data),
// with a synthetic book and a fake AI provider: no key, no paid request, nothing leaves the machine.
import { test as base, expect } from '@playwright/test'
import { makeBook, FORMULA, token } from './fixture-pdf.mjs'
export { expect, FORMULA, token, makeBook }

export const sse = text => {
  const ev = [{ type: 'message_start', message: {} }, { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } }]
  for (let i = 0; i < text.length; i += 60) ev.push({ type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: text.slice(i, i + 60) } })
  ev.push({ type: 'message_delta', delta: { stop_reason: 'end_turn' } }, { type: 'message_stop' })
  return ev.map(e => `event: ${e.type}\ndata: ${JSON.stringify(e)}\n\n`).join('')
}
/** A long answer with inline and display maths, sub/superscripts and one very long equation. */
export const LONG_ANSWER = String.raw`The standard error tells you how far an estimated probability typically sits from the true one [p. 9].

With $p=0.5$ and $n=10$ flips, $\mathrm{SE}=\sqrt{\frac{0.25}{10}}\approx 0.16$, so 6 heads in 10 is well within one standard error of a fair coin and says nothing about an edge.

$$\mathrm{SE}=\sqrt{\frac{p(1-p)}{n}}$$

To reach $\mathrm{SE}=1\%$ you need $n=\frac{0.25}{0.01^2}=2{,}500$ flips. Because $\mathrm{SE}\propto\frac{1}{\sqrt{n}}$, halving the error costs four times the data, i.e. $x_1^2+x_2^2$ grows with it.

$$\mathbb{E}\left[\sum_{i=1}^{n} X_i\right]=\sum_{i=1}^{n}\mathbb{E}[X_i]=\underbrace{\mathbb{E}[X_1]+\mathbb{E}[X_2]+\mathbb{E}[X_3]+\mathbb{E}[X_4]+\mathbb{E}[X_5]+\mathbb{E}[X_6]+\mathbb{E}[X_7]+\mathbb{E}[X_8]}_{\text{eight terms}}+\cdots+\mathbb{E}[X_n]=n\mu$$

Paragraph six repeats the idea in words: a small sample is noisy, a large sample is calm, and only the square root of the size helps you, which is why ten times more precision costs a hundred times more data.

Paragraph seven: in an interview, say the formula, plug in the numbers, and round last. The answer 0.158 becomes about 0.16 only at the end.

Paragraph eight: check the assumptions. Independence matters; two copies of the same flip are not two flips.

LAST-PARAGRAPH: this is the end of the long test answer.`

/**
 * Fake provider. ai.calls: every request { body, text, system, lang, page }. ai.reply(req) → string (or {status}).
 * ai.hold(match) → { release() } keeps matching requests waiting, so late and out-of-order replies can be tested.
 */
export class FakeAI {
  calls = []; holds = []
  reply = r => r.lang === 'tr' ? `TR-YANIT sayfa ${r.page ?? '?'}: standart hata $\\mathrm{SE}=0.16$, 2.500 atış.` : LONG_ANSWER
  async install(page) {
    await page.route(/https:\/\/(?!localhost)/, r => r.abort()) // nothing may leave the test
    await page.route('https://api.anthropic.com/**', async route => {
      const body = JSON.parse(route.request().postData() || '{}')
      const flat = c => typeof c === 'string' ? c : (c || []).map(p => p.text || '').join('\n')
      const text = (body.messages || []).map(m => flat(m.content)).join('\n----\n'), last = flat(body.messages?.at(-1)?.content)
      const system = flat(body.system), all = last + '\n' + system
      const lang = /translat/i.test(last) ? (/(into|to|→|language:?)\s+\**(natural\s+)?turkish|Türkçe/i.test(last) ? 'tr' : 'en') : (/turkish|türkçe/i.test(all) ? 'tr' : 'en')
      const req = { body, text, last, system, lang, page: +(/\[p\. (\d+)\]/.exec(last)?.[1] || 0) || null, images: (body.messages || []).flatMap(m => Array.isArray(m.content) ? m.content.filter(p => p.type === 'image') : []).length, at: Date.now() }
      this.calls.push(req)
      const hold = this.holds.find(x => !x.done && x.match(req))
      if (hold) { hold.hit?.(); await hold.wait }
      let out = this.reply(req)
      if (typeof out === 'string') out = { status: 200, body: sse(out) }
      await route.fulfill({ status: out.status, headers: { 'content-type': out.status === 200 ? 'text/event-stream' : 'application/json', 'access-control-allow-origin': '*' }, body: out.body || JSON.stringify({ error: { message: 'test error' } }) }).catch(() => {})
    })
  }
  hold(match = () => true) {
    const x = { match, done: false }
    x.wait = new Promise(r => { x.release = () => { x.done = true; r() } })
    x.reached = new Promise(r => { x.hit = r })
    this.holds.push(x)
    return x
  }
}

let bookCache = {}
export const book = async (key = 'main', opts = {}) => bookCache[key] ||= await makeBook(opts)

export const test = base.extend({
  ai: async ({ page }, use) => { const ai = new FakeAI(); await ai.install(page); await use(ai) },
  errors: [async ({ page }, use) => { const e = []; page.on('pageerror', x => e.push(String(x))); await use(e); expect(e, 'uncaught page errors').toEqual([]) }, { auto: true }],
})

/** Start the app with a fresh profile. */
export async function boot(page, { ui = 'en', settings = {}, local = {} } = {}) {
  await page.addInitScript(([ui, settings, local]) => {
    if (sessionStorage.getItem('e2e.seeded')) return
    sessionStorage.setItem('e2e.seeded', '1')
    localStorage.setItem('marginalia.uiLang', ui)
    localStorage.setItem('marginalia.settings.v1', JSON.stringify({ apiKey: 'sk-ant-test-0000', onboarded: true, guideV5: true, backdropV: 2, answerLanguage: ui === 'tr' ? 'Turkish' : 'English', ...settings }))
    for (const [k, v] of Object.entries(local)) localStorage.setItem(k, v)
  }, [ui, settings, local])
  await page.goto('/')
  await page.waitForSelector('.library')
  await page.evaluate(() => document.querySelector('.modal-wrap')?.remove())
}
export async function importBook(page, buf, name = 'book.pdf') {
  await page.setInputFiles('.library input[type=file]', { name, mimeType: 'application/pdf', buffer: buf })
  await page.waitForSelector('.reader .textLayer span', { timeout: 30000 })
}
/** Go to a physical PDF page and wait until its text layer is there. */
export async function gotoPdf(page, n) {
  await page.evaluate(n => window.marginalia.reader.viewer.goToPage(n), n)
  if (n !== 12) await page.waitForFunction(n => document.querySelector(`.pdf-page[data-i="${n - 1}"] .textLayer span`), n)
  await settle(page)
}
export async function openBookAt(page, n = 9, opts = {}) {
  await boot(page, opts)
  await importBook(page, await book(opts.book || 'main', opts.bookOpts))
  await gotoPdf(page, n)
}
/** Wait until layout stops moving (two equal measurements in a row), instead of a fixed delay. */
export async function settle(page, sel = '.side-panel, .pdf-page canvas, .viewer-wrap, .tm-sim-panel, .bottombar') {
  await page.evaluate(sel => new Promise(res => {
    let last = '', same = 0, n = 0
    const step = () => {
      const s = [...document.querySelectorAll(sel)].slice(0, 30).map(e => { const r = e.getBoundingClientRect(); return [r.x, r.y, r.width, r.height].map(Math.round) }).join('|') + (document.querySelector('.pdf-scroll')?.scrollTop | 0)
      same = s === last ? same + 1 : 0; last = s
      if (same >= 8 || ++n > 200) res(); else setTimeout(step, 40)
    }
    step()
  }), sel)
}
export const pdfPage = page => page.evaluate(() => window.marginalia.reader.viewer.currentPage + 1)
/** Select the formula line (a real DOM range from a real mouse drag on desktop, a real range on touch). */
/** Where the letters of an element are (since 8.15 an element of the text layer also owns the empty space around it). */
export const lettersBox = loc => loc.evaluate(el => { const r = document.createRange(); r.selectNodeContents(el); const b = r.getBoundingClientRect(); return { x: b.x, y: b.y, width: b.width, height: b.height } })
export async function selectFormula(page, { touch = false, text = FORMULA } = {}) {
  const span = page.locator('.textLayer span', { hasText: text }).first()
  await span.scrollIntoViewIfNeeded(); await settle(page); await page.evaluate(() => { getSelection().removeAllRanges(); window.marginalia.reader.lastSel = null }); await page.waitForTimeout(260)
  const b = await lettersBox(span)
  if (!touch) {
    await page.mouse.move(b.x + 1, b.y + b.height / 2); await page.mouse.down()
    await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2, { steps: 4 }); await page.mouse.move(b.x + b.width + 2, b.y + b.height / 2, { steps: 4 }); await page.mouse.up()
  } else await span.evaluate(el => { const r = document.createRange(); r.selectNodeContents(el); const s = getSelection(); s.removeAllRanges(); s.addRange(r) })
  await page.waitForFunction(() => window.marginalia.reader.lastSel?.text)
  return page.evaluate(() => window.marginalia.reader.lastSel.text)
}
/** Is the selected passage (native selection or the app's own mark) on screen and not covered? */
export const selectionVisible = (page, text = FORMULA) => page.evaluate(text => {
  const mark = document.querySelector('.sel-keep')
  const sel = getSelection()
  const native = !sel.isCollapsed && sel.toString().replace(/\s+/g, ' ').includes(text.slice(0, 12)) && sel.anchorNode?.parentElement?.closest('.textLayer')
  if (!mark && !native) return { ok: false, why: 'selection lost' }
  const r = (native ? sel.getRangeAt(0) : mark).getBoundingClientRect()
  const x = Math.min(r.left + r.width / 2, r.left + 120), y = r.top + r.height / 2
  const top = document.elementFromPoint(x, y)
  const inside = !!top?.closest('.viewer-wrap')
  return { ok: inside && r.width > 4, why: inside ? '' : `covered by ${top ? top.className || top.tagName : 'nothing (off screen)'} at ${Math.round(x)},${Math.round(y)}` }
}, text)
export const panelTab = async (page, name) => {
  const tab = page.locator('.panel-tabs .tab', { hasText: new RegExp(`^\\s*${name}\\s*$`) })
  if (await tab.count() && await tab.first().isVisible()) return tab.first().click()
  await page.locator('.panel-tabs .tab-more').click()
  await page.locator('.popover .menu-item', { hasText: name }).first().click()
}
export async function openPanel(page, key) {
  await page.evaluate(k => window.marginalia.reader.openPanel(k), key)
  await settle(page)
}
export const box = async loc => (await loc.boundingBox()) || { x: 0, y: 0, width: 0, height: 0 }
/** Choose a panel size by its name (⅓, Half …) with the panel-size button. Works with the old cycling button too. */
export async function panelSize(page, want) {
  const btn = page.locator('.panel-size-btn')
  if (!(await btn.isVisible())) return 'no button'
  for (let i = 0; i < 6; i++) {
    await btn.click()
    const menu = page.locator('.panel-size-menu')
    if (await menu.count()) {
      const it = menu.locator(`[data-size="${want}"]`)
      if (!(await it.count())) { await page.keyboard.press('Escape'); return 'not offered' }
      await it.click(); await settle(page); return 'ok'
    }
    await settle(page)
    const t = await page.locator('#toast').textContent()
    if ({ third: /⅓/, half: /½|half/i, full: /focus|85/i }[want]?.test(t)) return 'ok'
  }
  return 'not found'
}
/** Panel share of the axis it can grow on: width of the reader body beside the book, height of the body as a sheet. */
export const panelShare = page => page.evaluate(() => {
  const p = document.querySelector('.side-panel').getBoundingClientRect(), b = document.querySelector('.reader-body').getBoundingClientRect()
  const side = p.width < b.width - 4
  return { side, share: side ? p.width / b.width : (Math.min(p.bottom, innerHeight) - p.top) / b.height, w: p.width, h: p.height }
})
/** Which of these controls are not fully inside the viewport, or not hit at their centre? */
export const cutOff = (page, sel) => page.evaluate(sel => {
  const out = [], vw = document.documentElement.clientWidth, vh = visualViewport?.height || innerHeight
  for (const e of document.querySelectorAll(sel)) {
    const cs = getComputedStyle(e), r = e.getBoundingClientRect()
    if (!e.offsetParent && cs.position !== 'fixed' || cs.visibility === 'hidden' || !r.width) continue
    const name = (e.title || e.getAttribute('aria-label') || e.textContent || e.className).trim().slice(0, 40)
    if (r.left < -.5 || r.right > vw + .5 || r.top < -.5 || r.bottom > vh + .5) { out.push(`${name}: outside (${Math.round(r.left)}–${Math.round(r.right)} of ${vw})`); continue }
    const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)
    if (!(hit && (e === hit || e.contains(hit) || hit.contains(e)))) out.push(`${name}: centre covered by ${hit?.className || hit?.tagName}`)
  }
  return out
}, sel)
export const toastText = page => page.locator('#toast').textContent().catch(() => '')
export const isPhone = info => info.project.name === 'phone'
export const isDesktop = info => ['desktop', 'laptop', 'win125', 'win150'].includes(info.project.name)
