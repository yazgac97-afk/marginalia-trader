// @vitest-environment happy-dom
// 8.15.0: every math button asks for numbers first; no other button changed its request.
import { describe, it, expect, beforeAll } from 'vitest'
import { createHash } from 'node:crypto'
import base from './prompts-8.14.json'
let P, M, D
beforeAll(async () => { P = await import('../src/ai/prompts.js'); M = await import('../src/ai/plainmath.js'); D = await import('../src/ui/dom.js') })
const TOOLS = ['mathexplain', 'symbols', 'logic', 'decompose', 'narrate', 'example', 'dissect', 'dissectex', 'dissectder', 'payoff', 'keyformulas', 'memorize']
const hash = s => createHash('sha1').update(String(s)).digest('hex').slice(0, 12), TEXT = 'A plain paragraph about the history of trading floors in London.'
describe('math buttons', () => {
  it.each(TOOLS)('%s: numbers first, one move per step, from a selection and from a grab', id => {
    expect(M.MATH_TOOLS.has(id)).toBe(true)
    const a = P.actionPrompt(id, 'selection', 'SE = sqrt(p(1-p)/n)', ''); expect(a).toContain('NUMBERS FIRST, LETTERS AFTER'); expect(a).toContain('ONE move per step'); expect(a).toContain('SE = sqrt')
    if (id !== 'mathexplain') expect(P.snipPrompt(id, 'hint text', '')).toContain('NUMBERS FIRST, LETTERS AFTER')
    expect(a).not.toMatch(/undefined|finance practitioner|\[object/); expect(a.split('HOW TO EXPLAIN').length, 'the rules are sent once').toBe(2)
  })
  it('each answers its own question', () => { const q = TOOLS.slice(0, 10).map(id => /(?:to answer|The question to answer): ([A-Z][^.?]+\?)/.exec(P.actionPrompt(id, 'page', 'x', ''))?.[1]); expect(q.every(Boolean), JSON.stringify(q)).toBe(true); expect(new Set(q).size).toBe(10) })
  it('no table is wider than three columns', () => { for (const id of TOOLS.slice(0, 10)) for (const l of P.actionPrompt(id, 'page', 'x', '').split('\n')) if (/^\|.*\|$/.test(l.trim()) || /\| .* \| .* \|/.test(l)) expect((l.match(/\|/g) || []).length, `${id}: ${l}`).toBeLessThanOrEqual(4) })
  it('the example stays in a short answer, and lengths differ', () => { const s = P.lengthRule('short', null, 'example'); expect(s).toContain('calculation with numbers'); expect(s).not.toContain('80–150 words'); expect(new Set(['short', 'medium', 'long', 'xl'].map(l => P.lengthRule(l, null, 'logic'))).size).toBe(4); expect(P.lengthRule('short', 'OLD ANSWER', 'logic')).toContain('OLD ANSWER') })
  it('the recall drill data of Key formulas and Memorize is still asked for', () => { for (const id of ['keyformulas', 'memorize']) { const a = P.actionPrompt(id, 'page', 'x', ''); expect(a).toContain('```drill'); expect(a).toContain('"cloze"') } })
  it('several angles: the rules come along only when one of them is mathematical', () => { expect(P.comboPrompt(['summarize', 'example'], 'x')).toContain('NUMBERS FIRST'); expect(P.comboPrompt(['summarize', 'purpose'], 'x')).not.toContain('NUMBERS FIRST') })
  it('Explain puts numbers first only for a mathematical passage', () => { expect(P.actionPrompt('explain', 'selection', 'Var(X) = E[X^2]')).toContain('NUMBERS FIRST'); expect(P.actionPrompt('explain', 'selection', TEXT)).not.toContain('NUMBERS FIRST') })
})
describe('everything else', () => {
  it.each(Object.keys(base))('%s is the same request as in 8.14.0', k => {
    const [kind, id] = k.split(':'), now = kind === 'act' ? P.actionPrompt(id, 'page', TEXT, '') : kind === 'snip' ? P.snipPrompt(id, '', '') : kind === 'len' ? P.lengthRule(id) : P.systemPrompt({ title: 'x' })
    expect(hash(now)).toBe(base[k])
  })
})
describe('steps on screen', () => {
  it.each(['**Step 1 · multiply**', '**Adım 12 · böl**', '**Étape 2: diviser**'])('%s becomes a step', md => expect(D.renderMarkdown('Intro.\n\n' + md + '\n\ntext')).toMatch(/class="step-h"><strong><span class="step-n">[^<]+ \d+<\/span>/))
  it.each(['**Read it:** left to right', '**In 2024 the rate rose**', 'Step 1 is easy'])('%s stays a paragraph', md => expect(D.renderMarkdown('Intro.\n\n' + md)).not.toContain('step-h'))
})
