// @vitest-environment happy-dom
// 8.14.0: page names in Turkish, source links in answers, and the numbers behind the Basis convergence simulator.
import { describe, it, expect, beforeAll } from 'vitest'
let t, linkCites, SIMS
beforeAll(async () => {
  localStorage.setItem('marginalia.uiLang', 'tr')
  const i = await import('../src/i18n.js'); i.installI18n(); t = i.t
  linkCites = (await import('../src/ui/cites.js')).linkCites; SIMS = (await import('../src/sims/catalog.js')).SIMS
})
const num = s => Number(String(s).replace(/,/g, ''))
describe('page names', () => {
  it.each([
    ['Book p. 4 · PDF 9/96', 'Kitap s. 4 · PDF 9/96'], ['Book p. iv · PDF 4/96', 'Kitap s. iv · PDF 4/96'], ['PDF 9/96', 'PDF 9/96'],
    ['→ Book p. 4 · PDF 9/96', '→ Kitap s. 4 · PDF 9/96'], ['Current page · A Book · Book p. 4 · PDF 9/96', 'Bu sayfa · A Book · Kitap s. 4 · PDF 9/96'],
    ['p. 4 · PDF 9', 's. 4 · PDF 9'], ['Panel: ⅓ of the height (33%)', 'Panel: yüksekliğin ⅓’i (%33)'],
  ])('%s → %s', (en, tr) => expect(t(en)).toBe(tr))
})
describe('source links', () => {
  it('[p. 9] is the physical page and becomes one link; other brackets stay', () => {
    const h = linkCites('see [p. 9] and [§3] but not [p. x] or [9]')
    expect(h.match(/class="cite"/g)).toHaveLength(2); expect(h).toContain('data-kind="p" data-n="9"'); expect(h).toContain('>s. 9<'); expect(h).toContain('not [p. x] or [9]')
  })
})
describe('basis convergence', () => {
  const run = p => Object.fromEntries(SIMS.basis.compute({ mode: 'exp', sign: 'S-F', S: 4000, carry: 4, tau: 1, ...p }).readouts)
  it('S=4000, 4 %, T=1 → F=4163.24, basis −163.24', () => { const r = run({}); expect(num(r.Future)).toBe(4163.24); expect(num(r['Basis (S − F)'])).toBe(-163.24) })
  it('T=0 → F=S, basis 0', () => { const r = run({ tau: 0 }); expect(num(r.Future)).toBe(4000); expect(num(r['Basis (S − F)'])).toBe(0) })
  it('negative carry → F below S', () => expect(num(run({ carry: -3 }).Future)).toBeCloseTo(4000 * Math.exp(-0.03), 2))
})
