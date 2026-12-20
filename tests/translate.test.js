// @vitest-environment happy-dom
import { describe, it, expect, vi } from 'vitest'

const settings = { targetLanguage: 'Turkish', model: 'm', fastModel: 'f', cacheAI: true, liveTranslate: true }
const cache = new Map()
const defer = () => { let res, rej; const p = new Promise((a, b) => { res = a; rej = b }); return { p, res, rej } }
const pending = {} // page → deferreds
vi.mock('../src/settings.js', () => ({ settings, LANGUAGES: ['Turkish', 'English'], hasKey: () => true }))
vi.mock('../src/db.js', () => ({ db: { cacheGet: async k => cache.get(k) ?? null, cacheSet: async (k, v) => { cache.set(k, v) } }, uid: () => 'x' }))
vi.mock('../src/ui/keysetup.js', () => ({ keyCard: () => document.createElement('div') }))
vi.mock('../src/ai/prompts.js', () => ({ actionPrompt: (a, s, text, lang) => `${lang}|${text}`, systemPrompt: () => '' }))
vi.mock('../src/ai/client.js', () => ({
  chat: (msgs, opts) => {
    const [lang, text] = msgs[0].content.split('|')
    const d = defer(); (pending[text] ||= []).push({ d, lang, opts })
    opts.signal?.addEventListener('abort', () => { const e = new Error('aborted'); e.name = 'AbortError'; d.rej(e) })
    return d.p
  },
}))
const { TranslatePanel } = await import('../src/ui/sidepanels.js')

function makeApp() {
  let page = 12
  const textWait = {}
  const app = {
    el: document.createElement('div'), book: { id: 'B1', title: 'Book' },
    locationLabel: () => `p. ${page}`,
    viewer: { pageKey: () => `p${page}`, getPageText: () => { const p = page; const d = defer(); (textWait[p] ||= []).push(d); return d.p } },
  }
  return { app, go: n => { page = n }, textWait }
}
const flush = () => new Promise(r => setTimeout(r, 0))

describe('live translation', () => {
  it('fast page changes + language switch: only page 14 in English is shown', async () => {
    const { app, go, textWait } = makeApp()
    const tp = new TranslatePanel(app)
    const t12 = tp.translate()               // page 12, Turkish
    await flush(); go(13); const t13 = tp.translate()
    await flush(); textWait[13][0].res({ text: 'page thirteen' }); await flush()
    go(14); settings.targetLanguage = 'English'; const t14 = tp.translate()
    await flush(); textWait[14][0].res({ text: 'page fourteen' }); await flush()
    pending['page fourteen'][0].d.res('ON DÖRT EN')       // 14 finishes first
    await flush()
    textWait[12][0].res({ text: 'page twelve' })           // 12's local read comes back last
    await flush()
    // 13's network reply was aborted when 14 started; even if a reply sneaks in, it must not paint
    await Promise.allSettled([t12, t13, t14])
    expect(tp.out.textContent).toContain('ON DÖRT EN')
    expect(tp.status.textContent).toBe('p. 14 · English')
    expect(pending['page twelve']).toBeUndefined()         // 12 never even called the model
    expect([...cache.keys()].some(k => k.includes(':English:') && k.endsWith(':p14'))).toBe(true)
    expect([...cache.keys()].some(k => k.endsWith(':p13'))).toBe(false)
  })
  it('a late streamed piece of an old page does not paint', async () => {
    settings.targetLanguage = 'Turkish'; cache.clear()
    const { app, go, textWait } = makeApp()
    const tp = new TranslatePanel(app)
    tp.translate(); await flush(); textWait[12][0].res({ text: 'twelve' }); await flush()
    const old = pending['twelve'].at(-1)
    go(13); tp.translate(); await flush()
    old.opts.onDelta('STALE')                               // a chunk from page 12 arriving late
    expect(tp.out.textContent).not.toContain('STALE')
  })
  it('saved translation shows without the network', async () => {
    settings.targetLanguage = 'Turkish'; cache.clear()
    cache.set('B1:tr:v2:Turkish:f:p12', { text: 'KAYITLI' })
    const { app } = makeApp()
    const tp = new TranslatePanel(app)
    await tp.translate()
    expect(tp.out.textContent).toContain('KAYITLI'); expect(tp.status.textContent).toContain('saved')
  })
  it('cache off: nothing is written', async () => {
    settings.targetLanguage = 'Turkish'; settings.cacheAI = false; cache.clear()
    const { app, textWait } = makeApp()
    const tp = new TranslatePanel(app)
    const p = tp.translate(); await flush(); textWait[12][0].res({ text: 'zz' }); await flush()
    pending['zz'].at(-1).d.res('ÇEVİRİ'); await p
    expect(tp.out.textContent).toContain('ÇEVİRİ'); expect(cache.size).toBe(0)
    settings.cacheAI = true
  })
  it('a page without text clears the old output', async () => {
    settings.targetLanguage = 'Turkish'; cache.clear()
    const { app, textWait } = makeApp()
    const tp = new TranslatePanel(app); tp.out.innerHTML = '<p>OLD</p>'
    const p = tp.translate(); await flush(); textWait[12][0].res({ text: '  ' }); await p
    expect(tp.out.textContent).not.toContain('OLD'); expect(tp.out.textContent).toContain('OCR')
  })
})
