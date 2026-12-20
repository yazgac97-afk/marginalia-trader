// Formula lab: deterministic math next to the book (math.js — not the AI). Editable parameters with instant
// results, explicit day-count / compounding conventions, sensitivity tables and charts, two-way scenarios,
// goal seek, symbolic simplify and derivative (checked numerically), equivalence check — for finance
// templates or any formula you type or capture (LaTeX is converted, shown beside the source, editable).
import { h, icon, toast, renderTeX } from './dom.js'
import { floatWin } from './floatwin.js'
import { copyText, copyForOffice, copyEquation } from './clip.js'
import { parseNum } from '../numparse.js'
import { bs as bsMath } from '../sims/math.js'

let M = null
const mathjs = async () => M ??= (await import('mathjs'))

// ---------------------------------------------------------------- normal distribution
const erf = x => { const s = Math.sign(x); x = Math.abs(x); const t = 1 / (1 + 0.3275911 * x); const y = 1 - (((((1.061405429 * t - 1.453152027) * t) + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * Math.exp(-x * x); return s * y }
export const N = x => 0.5 * (1 + erf(x / Math.SQRT2))
const npdf = x => Math.exp(-x * x / 2) / Math.sqrt(2 * Math.PI)

// ---------------------------------------------------------------- conventions
export const DAYCOUNTS = { 'ACT/360': 360, 'ACT/365': 365, '30/360': 360, 'ACT/ACT': 365.25 }
/** Rate conversions between compounding conventions (t in years). */
export const growth = (r, t, comp) => comp === 'simple' ? 1 + r * t : comp === 'cont' ? Math.exp(r * t) : Math.pow(1 + r / +comp, +comp * t)
const COMPS = [['simple', 'Simple (linear)'], ['1', 'Annual compounding'], ['2', 'Semi-annual'], ['4', 'Quarterly'], ['12', 'Monthly'], ['cont', 'Continuous']]
const compName = c => COMPS.find(x => x[0] === String(c))?.[1] || c

// ---------------------------------------------------------------- templates
const v = (label, value, unit = '', step) => ({ label, value, unit, step })
export const TEMPLATES = [
  { id: 'fut', group: 'Futures & forwards', name: 'Futures fair value (cost of carry)', tex: 'F = S\\,(1 + r\\,\\tfrac{d}{B}) - D',
    vars: { S: v('Spot', 100), r: v('Financing rate', 0.45, '% → decimal'), d: v('Days to maturity', 90, 'days', 1), D: v('Dividends / income until maturity', 0) }, conv: true,
    compute: (x, c) => { const t = x.d / c.basis; const F = x.S * growth(x.r, t, c.comp) - x.D; return [['Fair futures F', F], ['Basis F − S', F - x.S], ['Carry per day', (F - x.S) / Math.max(1, x.d)]] } },
  { id: 'impl', group: 'Futures & forwards', name: 'Implied financing rate (from futures)', tex: 'r = \\left(\\tfrac{F + D}{S} - 1\\right)\\tfrac{B}{d}',
    vars: { S: v('Spot', 100), F: v('Futures price', 111), d: v('Days to maturity', 90, 'days', 1), D: v('Dividends until maturity', 0) }, conv: true,
    compute: (x, c) => { const t = x.d / c.basis, g = (x.F + x.D) / x.S; const r = c.comp === 'simple' ? (g - 1) / t : c.comp === 'cont' ? Math.log(g) / t : +c.comp * (Math.pow(g, 1 / (+c.comp * t)) - 1); return [['Implied rate r', r, 'pct'], ['Basis F − S', x.F - x.S], ['Basis %', (x.F - x.S) / x.S, 'pct']] } },
  { id: 'fx', group: 'Futures & forwards', name: 'FX forward (covered interest parity)', tex: 'F = S\\,\\frac{1 + r_d\\,d/B_d}{1 + r_f\\,d/B_f}',
    vars: { S: v('Spot (domestic per foreign)', 40), rd: v('Domestic rate', 0.45), rf: v('Foreign rate', 0.04), d: v('Days', 30, 'days', 1), Bd: v('Domestic day basis', 365, 'days', 1), Bf: v('Foreign day basis', 360, 'days', 1) },
    compute: x => { const F = x.S * (1 + x.rd * x.d / x.Bd) / (1 + x.rf * x.d / x.Bf); return [['Forward F', F], ['Forward points (F − S)', F - x.S], ['Points ×10⁴', (F - x.S) * 1e4]] }, note: 'Money-market (simple) rates on each currency’s own day basis.' },
  { id: 'df', group: 'Rates', name: 'Discount factor & rate conversion', tex: 'DF = \\frac{1}{g(r,t)}',
    vars: { r: v('Rate', 0.4), d: v('Days', 365, 'days', 1) }, conv: true,
    compute: (x, c) => { const t = x.d / c.basis, g = growth(x.r, t, c.comp); return [['Discount factor', 1 / g, 'df'], ['Growth factor', g, 'df'], ['= simple rate', (g - 1) / t, 'pct'], ['= annual compounded', Math.pow(g, 1 / t) - 1, 'pct'], ['= continuous', Math.log(g) / t, 'pct']] } },
  { id: 'bond', group: 'Rates', name: 'Bond price, duration & convexity', tex: 'P = \\sum_{i=1}^{n} \\frac{c/m}{(1+y/m)^{i}} + \\frac{100}{(1+y/m)^{n}}',
    vars: { c: v('Coupon rate', 0.3), y: v('Yield', 0.32), T: v('Years to maturity', 5, 'years'), m: v('Coupons per year', 2, '', 1) },
    compute: x => { const n = Math.max(1, Math.round(x.T * x.m)), cf = 100 * x.c / x.m, k = 1 + x.y / x.m; let P = 0, D = 0, C = 0
      for (let i = 1; i <= n; i++) { const f = cf + (i === n ? 100 : 0), pv = f / Math.pow(k, i); P += pv; D += (i / x.m) * pv; C += pv * i * (i + 1) / (x.m * x.m) }
      const mac = D / P, mod = mac / k, conv = C / (P * k * k); return [['Price (per 100)', P], ['Macaulay duration', mac, 'yr'], ['Modified duration', mod, 'yr'], ['Convexity', conv], ['DV01 (per 100)', mod * P / 1e4]] } },
  { id: 'bs', group: 'Options', name: 'Black–Scholes(–Merton) price & Greeks', tex: 'C = S e^{-qT} N(d_1) - K e^{-rT} N(d_2),\\; d_{1,2} = \\frac{\\ln(S/K) + (r - q \\pm \\sigma^2/2)T}{\\sigma\\sqrt{T}}',
    vars: { S: v('Spot', 100), K: v('Strike', 100), T: v('Years to expiry', 0.5, 'years'), r: v('Rate (continuous)', 0.05), q: v('Dividend yield (continuous)', 0), sigma: v('Volatility', 0.25) },
    compute: x => {
      // 8.13.0: T = 0 → payoff; σ = 0 → discounted forward intrinsic; invalid inputs refused (same engine as the live simulators)
      if (!(x.T > 0 && x.sigma > 0)) { const c = bsMath('call', x.S, x.K, x.sigma, x.T, x.r, x.q), p = bsMath('put', x.S, x.K, x.sigma, x.T, x.r, x.q)
        if (c.error) return [['Not computed', c.error]]
        const u = n => c.undefinedAt.includes(n) ? 'undefined here (kink)' : null
        return [['Call', c.price], ['Put', p.price], ['d1', 'undefined (σ√T = 0)'], ['d2', 'undefined (σ√T = 0)'], ['Δ call', u('delta') || c.delta], ['Δ put', u('delta') || p.delta], ['Γ', u('gamma') || c.gamma], ['Vega (per 1 vol pt)', u('vega') || c.vega], ['Θ call (per day)', u('theta') || c.theta], ['ρ call (per 1%)', u('rho') || c.rho], ['Note', c.note]] }
      const sq = x.sigma * Math.sqrt(x.T), d1 = (Math.log(x.S / x.K) + (x.r - x.q + x.sigma ** 2 / 2) * x.T) / sq, d2 = d1 - sq, eq = Math.exp(-x.q * x.T), er = Math.exp(-x.r * x.T)
      const C = x.S * eq * N(d1) - x.K * er * N(d2), P = x.K * er * N(-d2) - x.S * eq * N(-d1)
      return [['Call', C], ['Put', P], ['d1', d1], ['d2', d2], ['Δ call', eq * N(d1)], ['Δ put', eq * (N(d1) - 1)], ['Γ', eq * npdf(d1) / (x.S * sq)], ['Vega (per 1 vol pt)', x.S * eq * npdf(d1) * Math.sqrt(x.T) / 100],
        ['Θ call (per day)', (-x.S * eq * npdf(d1) * x.sigma / (2 * Math.sqrt(x.T)) - x.r * x.K * er * N(d2) + x.q * x.S * eq * N(d1)) / 365], ['ρ call (per 1%)', x.K * x.T * er * N(d2) / 100], ['Put–call parity check C − P − (Se^{−qT} − Ke^{−rT})', C - P - (x.S * eq - x.K * er)]] } },
  { id: 'port', group: 'Portfolio', name: 'Two-asset portfolio risk', tex: '\\sigma_p^2 = w_1^2\\sigma_1^2 + w_2^2\\sigma_2^2 + 2w_1w_2\\rho\\,\\sigma_1\\sigma_2',
    vars: { w1: v('Weight 1', 0.6), s1: v('Vol 1', 0.2), s2: v('Vol 2', 0.3), rho: v('Correlation', 0.3), mu1: v('Return 1', 0.1), mu2: v('Return 2', 0.14) },
    compute: x => { const w2 = 1 - x.w1, vp = x.w1 ** 2 * x.s1 ** 2 + w2 ** 2 * x.s2 ** 2 + 2 * x.w1 * w2 * x.rho * x.s1 * x.s2; return [['Weight 2', w2], ['Portfolio vol σp', Math.sqrt(vp), 'pct'], ['Portfolio return', x.w1 * x.mu1 + w2 * x.mu2, 'pct'], ['Min-variance w1', (x.s2 ** 2 - x.rho * x.s1 * x.s2) / (x.s1 ** 2 + x.s2 ** 2 - 2 * x.rho * x.s1 * x.s2)]] } },
  { id: 'var', group: 'Portfolio', name: 'Parametric VaR', tex: '\\text{VaR} = z_\\alpha\\,\\sigma\\,\\sqrt{h}\\,V',
    vars: { V: v('Position value', 1e6), sigma: v('Daily vol', 0.02), h: v('Horizon (days)', 10, 'days', 1), z: v('z (99% = 2.326)', 2.326) },
    compute: x => [['VaR', x.z * x.sigma * Math.sqrt(x.h) * x.V], ['VaR %', x.z * x.sigma * Math.sqrt(x.h), 'pct']] },
]

// ---------------------------------------------------------------- LaTeX → math.js
const GREEK = 'alpha beta gamma delta epsilon varepsilon zeta eta theta vartheta iota kappa lambda mu nu xi pi rho sigma tau upsilon phi varphi chi psi omega Gamma Delta Theta Lambda Xi Pi Sigma Phi Psi Omega'.split(' ')
const FUN = { ln: 'log', log: 'log', exp: 'exp', sqrt: 'sqrt', sin: 'sin', cos: 'cos', tan: 'tan', max: 'max', min: 'min', abs: 'abs' }
/** Best-effort conversion; the user always sees and can edit the result. */
export function texToExpr(tex) {
  let s = String(tex).replace(/\\(left|right|displaystyle|textstyle|bigl?|bigr?|Bigl?|Bigr?)\b/g, '').replace(/\\[,;:! ]/g, ' ').replace(/\\(mathrm|text|operatorname|mathit|mathbf)\{([^}]*)\}/g, '$2')
    .replace(/\\(cdot|times)/g, '*').replace(/\\div/g, '/').replace(/\\tfrac|\\dfrac/g, '\\frac').replace(/[{]\s*[}]/g, '').replace(/&|\\\\/g, ' ')
    .replace(/\^\{?\s*(?:\*|\\ast|\\star)\s*\}?/g, '_{star}') // i^* (foreign rate) → variable i_star
  const group = i => { // s[i] === '{' → [content, end]
    let d = 0
    for (let j = i; j < s.length; j++) { if (s[j] === '{') d++; else if (s[j] === '}' && --d === 0) return [s.slice(i + 1, j), j + 1] }
    return [s.slice(i + 1), s.length]
  }
  const arg = i => { while (s[i] === ' ') i++; if (s[i] === '{') return group(i); if (s[i] === '\\') { const m = /^\\[a-zA-Z]+/.exec(s.slice(i)); return [m[0], i + m[0].length] } return [s[i] || '', i + 1] }
  let out = '', i = 0, prevAtom = false
  const atom = t => { if (prevAtom) out += '*'; out += t; prevAtom = true }
  while (i < s.length) {
    const c = s[i]
    if (c === '\\') {
      const m = /^\\([a-zA-Z]+)/.exec(s.slice(i)); const name = m ? m[1] : ''; i += name.length + 1
      if (name === 'frac') { const [a, j] = arg(i); const [b, k] = arg(j); atom(`((${texToExpr(a)})/(${texToExpr(b)}))`); i = k }
      else if (name === 'sqrt') { if (s[i] === '[') { const e = s.indexOf(']', i); const n = s.slice(i + 1, e); const [a, k] = arg(e + 1); atom(`nthRoot(${texToExpr(a)}, ${texToExpr(n)})`); i = k } else { const [a, k] = arg(i); atom(`sqrt(${texToExpr(a)})`); i = k } }
      else if (FUN[name]) { if (prevAtom) out += '*'; out += FUN[name]; prevAtom = false; if (s[i] !== '(' && s[i] !== '{') { const [a, k] = arg(i); out += `(${texToExpr(a)})`; i = k; prevAtom = true } }
      else if (GREEK.includes(name)) { atom(name); i = sub(i) }
      else if (name === 'pm') { out += '+'; prevAtom = false }
      else if (name === 'infty') atom('Infinity')
      else { /* unknown command: drop */ }
      continue
    }
    if (c === '^') { const [a, k] = arg(i + 1); out += `^(${texToExpr(a)})`; i = k; prevAtom = true; continue }
    if (c === '_') { i = sub(i); continue }
    if (/[a-zA-Z]/.test(c)) {
      if (c === 'e' && s[i + 1] === '^') { const [a, k] = arg(i + 2); atom(`exp(${texToExpr(a)})`); i = k; continue }
      if (c === 'N' && (s[i + 1] === '(' || s[i + 1] === '\\')) { if (prevAtom) out += '*'; out += 'N'; prevAtom = false; i++; continue }
      atom(c); i = sub(i + 1); continue
    }
    if (/[0-9.]/.test(c)) { const m = /^[0-9.]+/.exec(s.slice(i)); if (prevAtom && /[)a-zA-Z_0-9]$/.test(out) && !/[0-9.]$/.test(out)) out += '*'; out += m[0]; i += m[0].length; prevAtom = true; continue }
    if (c === '(' || c === '[') { if (prevAtom) out += '*'; out += '('; prevAtom = false; i++; continue }
    if (c === ')' || c === ']') { out += ')'; prevAtom = true; i++; continue }
    if (c === '{' ) { const [a, k] = group(i); atom(`(${texToExpr(a)})`); i = k; continue }
    if (c === ' ') { i++; continue }
    out += c; prevAtom = false; i++
  }
  return out
  function sub(j) { // attach a subscript to the last symbol: x_1, r_{f}, sigma_{12}
    if (s[j] !== '_') return j
    const [a, k] = arg(j + 1)
    const clean = a.replace(/\\([a-zA-Z]+)/g, '$1').replace(/[^a-zA-Z0-9]/g, '')
    out += '_' + clean
    return k
  }
}

/** Split "F = …" into { lhs, rhs }. */
const splitEq = e => { const i = e.indexOf('='); return i > 0 && e[i + 1] !== '=' ? { lhs: e.slice(0, i).trim(), rhs: e.slice(i + 1).trim() } : { lhs: '', rhs: e.trim() } }
const KNOWN = new Set(['e', 'pi', 'N', 'log', 'exp', 'sqrt', 'sin', 'cos', 'tan', 'max', 'min', 'abs', 'nthRoot', 'Infinity'])

const fmt = (x, kind) => {
  if (typeof x !== 'number' || !isFinite(x)) return String(x)
  if (kind === 'pct') return (x * 100).toLocaleString(undefined, { maximumFractionDigits: 4 }) + ' %'
  if (kind === 'df') return x.toFixed(8)
  const a = Math.abs(x)
  return a !== 0 && (a < 1e-4 || a >= 1e9) ? x.toExponential(6) : x.toLocaleString(undefined, { maximumFractionDigits: a < 1 ? 8 : 6 })
}

/** i_star → i^*, sigma_12 → \sigma_{12}: how a variable name is shown in maths. */
const GREEK_N = new Set(['alpha','beta','gamma','delta','epsilon','theta','lambda','mu','nu','pi','rho','sigma','tau','phi','chi','psi','omega','Delta','Sigma','Omega','Gamma','Theta','Lambda','Phi','Psi'])
/** math.js → LaTeX that reads like the book: e^{…} instead of exp(…), i^* instead of i_star. */
const TEXOPT = { parenthesis: 'auto', implicit: 'hide', handler: (node, o) => {
  if (node.isSymbolNode && /_/.test(node.name)) return " " + symTex(node.name)
  if (node.isFunctionNode && node.fn?.name === 'exp' && node.args.length === 1) return ` e^{${node.args[0].toTex(o)}}`
} }
export function symTex(n) {
  let [base, ...rest] = String(n).split('_')
  const star = rest[rest.length - 1] === 'star' ? (rest.pop(), '^{*}') : ''
  base = GREEK_N.has(base) ? '\\' + base : base.length > 1 ? `\\mathrm{${base}}` : base
  return base + (rest.length ? `_{${rest.join(',')}}` : '') + star
}

// ---------------------------------------------------------------- UI
/** Open the lab. opts: { tex, expr, template, title, source } */
export async function openFormulaLab(opts = {}) {
  const math = await mathjs()
  const body = h('div', { class: 'flab' })
  const win = floatWin({ title: opts.title ? `Formula lab — ${opts.title}` : 'Formula lab', iconName: 'function', body, cls: 'flab-win', key: 'flab', width: 820, height: 800 })
  win.ws = () => ({ type: 'flab', opts: tpl ? { template: tpl.id, title: opts.title } : { expr: custom?.src || opts.expr, tex: opts.tex, title: opts.title } })
  const conv = { basis: +(localStorage.getItem('marginalia.flabBasis') || 360), comp: localStorage.getItem('marginalia.flabComp') || 'simple' }
  let tpl = null, vals = {}, custom = null, showSub = false
  const meta = {} // 8.4: per-variable meaning / unit you confirm: { name: { label, unit } }
  const pick = h('select', { class: 'mini-select flab-pick' }, h('option', { value: 'custom' }, '✎ My formula (type or captured)'),
    [...new Set(TEMPLATES.map(t => t.group))].map(g => h('optgroup', { label: g }, TEMPLATES.filter(t => t.group === g).map(t => h('option', { value: t.id }, t.name)))))
  const top = h('div', { class: 'flab-top' })
  const params = h('div', { class: 'flab-params' })
  const results = h('div', { class: 'flab-results' })
  const tools = h('div', { class: 'flab-tools' })
  const extra = h('div', { class: 'flab-extra' })
  body.replaceChildren(h('div', { class: 'row' }, icon('function', 18), pick, h('div', { class: 'spacer' }), h('span', { class: 'muted small' }, 'Calculated by a math engine — not by the AI')), top, h('div', { class: 'flab-grid' }, params, results), tools, extra)
  pick.onchange = () => load(pick.value)

  const scope = () => ({ ...vals, N })
  const missing = () => (custom?.names || []).filter(n => typeof vals[n] !== 'number' || !isFinite(vals[n]))
  const outputs = () => {
    if (tpl) return tpl.compute(vals, conv).map(([l, x, k]) => ({ label: l, value: x, kind: k }))
    if (!custom?.node) return []
    if (missing().length) return [{ label: custom.lhs || 'Result', value: NaN, missing: missing() }]
    try { return [{ label: custom.lhs || 'Result', value: custom.code.evaluate(scope()) }] } catch (e) { return [{ label: 'Error', value: e.message }] }
  }
  const primary = () => { const o = outputs()[0]; return typeof o?.value === 'number' ? o.value : NaN }

  function load(id) {
    extra.replaceChildren()
    if (id === 'custom') { tpl = null; return loadCustom(custom?.src ?? opts.expr ?? (opts.tex ? texToExpr(opts.tex) : 'F = S * exp((r - q) * T)'), custom ? null : opts.tex) }
    tpl = TEMPLATES.find(t => t.id === id); custom = null
    vals = Object.fromEntries(Object.entries(tpl.vars).map(([k, x]) => [k, x.value]))
    top.replaceChildren(h('div', { class: 'flab-tex', html: renderTeX(tpl.tex, true) }), tpl.note ? h('div', { class: 'muted small' }, tpl.note) : null,
      tpl.conv ? convBar() : null)
    drawParams(); recalc(); drawTools()
  }
  function convBar() {
    return h('div', { class: 'flab-conv' }, h('span', { class: 'muted small' }, 'Convention:'),
      h('select', { class: 'mini-select', onchange: e => { conv.basis = +e.target.value; localStorage.setItem('marginalia.flabBasis', e.target.value); recalc() } }, Object.entries(DAYCOUNTS).map(([k, b]) => h('option', { value: b, selected: conv.basis === b && (k !== '30/360') }, `${k} (÷${b})`))),
      h('select', { class: 'mini-select', onchange: e => { conv.comp = e.target.value; localStorage.setItem('marginalia.flabComp', e.target.value); recalc() } }, COMPS.map(([k, l]) => h('option', { value: k, selected: conv.comp === k }, l))))
  }
  function loadCustom(src, tex) {
    const ed = h('input', { class: 'input flab-expr', value: src, spellcheck: false, placeholder: 'e.g.  F = S * exp((r - q) * T)   — or paste LaTeX' })
    const texIn = h('input', { class: 'input flab-texin', value: tex || '', placeholder: 'LaTeX (optional) → converted below', spellcheck: false })
    const preview = h('div', { class: 'flab-tex' })
    const err = h('div', { class: 'flab-err' })
    const parse = () => {
      const { lhs, rhs } = splitEq(ed.value)
      try {
        const node = math.parse(rhs)
        const names = [...new Set(node.filter(n => n.isSymbolNode && !n.isFunctionNode).map(n => n.name))].filter(n => !KNOWN.has(n) && !(node.filter(f => f.isFunctionNode && f.fn?.name === n).length))
        custom = { src: ed.value, lhs, rhs, node, code: node.compile(), names }
        for (const n of names) if (!(n in vals)) vals[n] = undefined // 8.4: unknown until you enter it
        for (const k of Object.keys(vals)) if (!names.includes(k)) delete vals[k]
        preview.innerHTML = renderTeX((lhs ? symTex(lhs) + ' = ' : '') + node.toTex(TEXOPT), true)
        err.textContent = ''
        drawParams(); recalc(); drawTools()
      } catch (e) { err.textContent = 'Cannot read this formula: ' + e.message; custom = null; results.replaceChildren() }
    }
    texIn.addEventListener('change', () => { if (texIn.value.trim()) { const { lhs, rhs } = splitEq(texIn.value); ed.value = (lhs ? texToExpr(lhs).replace(/\*/g, '') + ' = ' : '') + texToExpr(rhs); parse() } })
    ed.addEventListener('change', parse)
    ed.addEventListener('keydown', e => { if (e.key === 'Enter') parse() })
    top.replaceChildren(
      tex ? h('div', { class: 'flab-src' }, h('div', { class: 'muted small flab-step' }, h('b', {}, '1 · Captured'), opts.source ? ` — ${opts.source}` : ''), h('div', { class: 'flab-tex', html: renderTeX(tex, true) })) : null,
      h('div', { class: 'muted small flab-step' }, h('b', {}, tex ? '2 · Recognised formula' : '1 · Formula'), tex ? ' — check it and fix it here before calculating' : ' — math.js syntax: * multiply, ^ power, exp(), log(), sqrt(), N() = normal CDF'),
      ed, preview, err, h('details', { class: 'flab-texbox' }, h('summary', { class: 'muted small' }, 'Paste LaTeX instead'), texIn))
    vals = {}
    parse()
  }
  function drawParams() {
    const spec = tpl ? tpl.vars : Object.fromEntries((custom?.names || []).map(n => [n, { label: meta[n]?.label || '', unit: meta[n]?.unit || '' }]))
    params.replaceChildren(h('h4', {}, tpl ? 'Parameters' : '3 · Parameters'),
      h('div', { class: 'flab-ph muted small' }, h('span', {}, 'Symbol'), h('span', {}, 'Meaning'), h('span', {}, 'Value'), h('span', {}, 'Unit')),
      ...Object.entries(spec).map(([k, x]) => {
        const undef = typeof vals[k] !== 'number' || !isFinite(vals[k])
        const hint = h('div', { class: 'flab-hint muted small', 'aria-live': 'polite' })
        const row = h('div', { class: 'flab-p' + (undef ? ' undef' : '') },
          h('span', { class: 'flab-sym', html: renderTeX(symTex(k), false), title: k }),
          tpl ? h('span', { class: 'muted small flab-mean' }, x.label !== k ? x.label : '')
            : h('input', { class: 'input flab-mean-in', placeholder: 'meaning (optional)', value: x.label, oninput: e => { (meta[k] ||= {}).label = e.target.value } }),
          h('div', { class: 'flab-valwrap' },
            h('input', { class: 'input flab-val', type: 'text', inputmode: 'decimal', autocomplete: 'off', spellcheck: false, value: undef ? '' : String(vals[k]), placeholder: 'empty', 'aria-label': `Value of ${k}${x.label && x.label !== k ? ' — ' + x.label : ''}`,
              // 8.13.0: 0,05 = 0.05 · %5 / 5% / 500 bp are converted and shown · ambiguous thousands are refused · empty is no value, not 0
              oninput: e => { const r = parseNum(e.target.value); vals[k] = r.value; row.classList.toggle('undef', r.value === undefined); hint.textContent = r.error || r.shown; hint.classList.toggle('err', !!r.error); recalc() },
              onkeydown: e => { if (e.key !== 'ArrowUp' && e.key !== 'ArrowDown') return; const cur = vals[k]; if (typeof cur !== 'number') return; e.preventDefault(); const st = +x.step || (Math.abs(cur) >= 10 ? 1 : 0.01); const nv = +(cur + (e.key === 'ArrowUp' ? st : -st)).toPrecision(12); e.target.value = String(nv); e.target.dispatchEvent(new Event('input')) } }),
            hint),
          tpl ? h('span', { class: 'muted small' }, x.unit || '') : h('input', { class: 'input flab-unit-in', placeholder: 'unit', value: x.unit, oninput: e => { (meta[k] ||= {}).unit = e.target.value } }))
        return row
      }))
  }
  /** “Show substitution”: the formula with today's numbers put in, as maths. */
  function substitution() {
    if (!custom?.node || missing().length) return null
    try {
      const subst = custom.node.transform(n => n.isSymbolNode && n.name in vals && typeof vals[n.name] === 'number' ? new math.ConstantNode(vals[n.name]) : n)
      return renderTeX(`${custom.lhs ? symTex(custom.lhs) + ' = ' : ''}${subst.toTex({ ...TEXOPT, implicit: 'show' })} \\approx ${fmt(primary()).replace(/,/g, '{,}')}`, true)
    } catch { return null }
  }
  function recalc() {
    const out = outputs()
    const subHtml = showSub ? substitution() : null
    results.replaceChildren(h('h4', {}, tpl ? 'Result' : '4 · Result'),
      ...out.map((o, i) => o.missing ? h('div', { class: 'flab-r main undef' }, h('span', {}, o.label), h('b', {}, 'Enter: ' + o.missing.join(', ')))
        : h('div', { class: 'flab-r' + (i === 0 ? ' main' : '') }, h('span', {}, o.label), h('b', {}, fmt(o.value, o.kind)))),
      custom ? h('label', { class: 'check mini flab-subt' }, h('input', { type: 'checkbox', checked: showSub, onchange: e => { showSub = e.target.checked; recalc() } }), h('span', {}, 'Show substitution')) : null,
      subHtml ? h('div', { class: 'flab-sub flab-tex', html: subHtml }) : null,
      tpl?.conv ? h('div', { class: 'muted small flab-convnote' }, `Convention used: t = days ÷ ${conv.basis}, ${compName(conv.comp)}`) : null,
      h('div', { class: 'muted small flab-engine' }, 'Exact evaluation by the math engine. Rates as decimals: 45% = 0.45; time T in years unless the formula says otherwise.'))
  }
  const varNames = () => tpl ? Object.keys(tpl.vars) : custom?.names || []
  function drawTools() {
    // tools that need numbers wait until every variable has a value
    const needVals = fn => () => { const m = missing(); if (m.length) { extra.replaceChildren(h('div', { class: 'flab-box' }, h('b', {}, 'Enter a value first: '), m.join(', '))); return } fn() }
    const btn = (ic, label, fn, title = '') => h('button', { class: 'btn small', title, onclick: ['Simplify', 'Equivalent to…', 'Copy equation for OneNote'].includes(label) ? fn : needVals(fn) }, icon(ic, 14), ' ', label)
    tools.replaceChildren(
      btn('chart', 'Sensitivity', sensitivity, 'How the result moves when one input changes'),
      btn('grid', 'Scenario table', scenario, 'Two inputs at once'),
      btn('target', 'Goal seek', goalSeek, 'Which input value gives a target result?'),
      custom ? btn('function', 'Simplify', () => symb('simplify')) : null,
      custom ? btn('function', 'Derivative', () => symb('derivative'), 'd/dx, checked against a numerical derivative') : null,
      custom ? btn('check', 'Equivalent to…', equivalence, 'Is another form of this formula the same?') : null,
      btn('copy', 'Copy', copyAll, 'Formula + inputs + results (Markdown with LaTeX)'),
      custom ? btn('sigma', 'Copy equation for OneNote', () => copyEquation(custom.node.toTex(TEXOPT), true)) : h('button', { class: 'btn small', onclick: () => copyEquation(tpl.tex, true) }, icon('sigma', 14), ' Copy equation for OneNote'))
  }
  const varSel = (def) => h('select', { class: 'mini-select' }, varNames().map(n => h('option', { value: n, selected: n === def }, n)))
  function sensitivity() {
    const sel = varSel(varNames()[0]), span = h('select', { class: 'mini-select' }, [10, 25, 50, 100].map(p => h('option', { value: p, selected: p === 25 }, `±${p}%`)))
    const out = h('div')
    const draw = () => {
      const k = sel.value, base = vals[k] || 1, p = +span.value / 100, rows = []
      for (let i = -5; i <= 5; i++) { const x = base * (1 + p * i / 5); const save = vals[k]; vals[k] = x; const o = outputs(); vals[k] = save; rows.push([x, o.map(z => z.value)]) }
      const labels = outputs().map(o => o.label)
      out.replaceChildren(chart(rows.map(r => [r[0], r[1][0]]), k, labels[0]),
        h('table', { class: 'flab-table' }, h('tr', {}, h('th', {}, k), labels.slice(0, 5).map(l => h('th', {}, l))),
          rows.map(([x, ys], i) => h('tr', { class: i === 5 ? 'base' : '' }, h('td', {}, fmt(x)), ys.slice(0, 5).map((y, j) => h('td', {}, fmt(y, outputs()[j]?.kind)))))))
    }
    sel.onchange = span.onchange = draw
    extra.replaceChildren(h('div', { class: 'flab-box' }, h('div', { class: 'row' }, h('b', {}, 'Sensitivity of '), sel, span), out)); draw()
  }
  function scenario() {
    const names = varNames(); const a = varSel(names[0]), b = varSel(names[1] || names[0])
    const out = h('div')
    const draw = () => {
      const ka = a.value, kb = b.value, va = vals[ka] || 1, vb = vals[kb] || 1
      const xs = [-0.2, -0.1, 0, 0.1, 0.2].map(p => va * (1 + p)), ys = [-0.2, -0.1, 0, 0.1, 0.2].map(p => vb * (1 + p))
      const sa = vals[ka], sb = vals[kb]
      const cell = (x, y) => { vals[ka] = x; vals[kb] = y; const r = primary(); vals[ka] = sa; vals[kb] = sb; return r }
      out.replaceChildren(h('table', { class: 'flab-table' }, h('tr', {}, h('th', {}, `${kb} ↓  ${ka} →`), xs.map(x => h('th', {}, fmt(x)))),
        ys.map((y, j) => h('tr', {}, h('th', {}, fmt(y)), xs.map((x, i) => h('td', { class: i === 2 && j === 2 ? 'base' : '' }, fmt(cell(x, y))))))), h('div', { class: 'muted small' }, `Result: ${outputs()[0]?.label} · ±10% and ±20% around today's inputs`))
    }
    a.onchange = b.onchange = draw
    extra.replaceChildren(h('div', { class: 'flab-box' }, h('div', { class: 'row' }, h('b', {}, 'Scenario: '), a, ' × ', b), out)); draw()
  }
  function goalSeek() {
    const sel = varSel(varNames()[0]), target = h('input', { class: 'input', type: 'number', step: 'any', value: +primary().toFixed(6) })
    const out = h('div', { class: 'flab-r main' })
    const go = () => {
      const k = sel.value, T = +target.value, save = vals[k]
      const f = x => { vals[k] = x; const r = primary() - T; vals[k] = save; return r }
      let x0 = save || 1, x1 = x0 * 1.05 + 0.01, f0 = f(x0), f1 = f(x1), ok = false
      for (let i = 0; i < 80 && isFinite(f1); i++) { if (Math.abs(f1) < 1e-10) { ok = true; break } const x2 = x1 - f1 * (x1 - x0) / (f1 - f0 || 1e-12); x0 = x1; f0 = f1; x1 = x2; f1 = f(x1) }
      if (!ok && Math.abs(f1) < 1e-7) ok = true
      out.replaceChildren(h('span', {}, ok ? `${k} =` : 'No solution found near today’s inputs'), ok ? h('b', {}, fmt(x1)) : null, ok ? h('button', { class: 'mini-btn', onclick: () => { vals[k] = x1; drawParams(); recalc() } }, 'Use it') : null)
    }
    extra.replaceChildren(h('div', { class: 'flab-box' }, h('div', { class: 'row' }, h('b', {}, 'Find '), sel, h('span', {}, ` so that ${outputs()[0]?.label} =`), target, h('button', { class: 'btn small primary', onclick: go }, 'Solve')), out))
  }
  function symb(kind) {
    if (!custom) return
    if (kind === 'simplify') {
      const s = math.simplify(custom.node)
      extra.replaceChildren(h('div', { class: 'flab-box' }, h('b', {}, 'Simplified'), h('div', { class: 'flab-tex', html: renderTeX(s.toTex(), true) }), h('code', {}, s.toString()),
        h('div', { class: 'muted small' }, `Check at today's inputs: original ${fmt(custom.code.evaluate(scope()))} · simplified ${fmt(s.evaluate(scope()))}`)))
      return
    }
    const sel = varSel(custom.names[0]), out = h('div')
    const draw = () => {
      try {
        const k = sel.value, d = math.derivative(custom.node, k), dv = d.evaluate(scope())
        const x = vals[k], hh = Math.max(1e-6, Math.abs(x) * 1e-5)
        const num = (custom.code.evaluate({ ...scope(), [k]: x + hh }) - custom.code.evaluate({ ...scope(), [k]: x - hh })) / (2 * hh)
        const agree = Math.abs(dv - num) <= 1e-4 * Math.max(1, Math.abs(num))
        out.replaceChildren(h('div', { class: 'flab-tex', html: renderTeX(`\\frac{\\partial ${custom.lhs || 'f'}}{\\partial ${k}} = ${math.simplify(d).toTex()}`, true) }),
          h('div', { class: 'flab-r' }, h('span', {}, 'Value at today’s inputs'), h('b', {}, fmt(dv))),
          h('div', { class: 'muted small ' + (agree ? 'ok' : 'bad') }, agree ? `✓ Verified: numerical derivative ${fmt(num)} agrees` : `⚠ Numerical derivative ${fmt(num)} differs — check the formula`))
      } catch (e) { out.textContent = e.message }
    }
    sel.onchange = draw
    extra.replaceChildren(h('div', { class: 'flab-box' }, h('div', { class: 'row' }, h('b', {}, 'Derivative with respect to '), sel), out)); draw()
  }
  function equivalence() {
    const other = h('input', { class: 'input', placeholder: 'Another form, e.g.  S*exp(r*T)*exp(-q*T)  (or LaTeX)' })
    const out = h('div')
    const go = () => {
      try {
        const src = /\\/.test(other.value) ? texToExpr(splitEq(other.value).rhs) : splitEq(other.value).rhs
        const n2 = math.parse(src).compile()
        let max = 0
        for (let t = 0; t < 40; t++) { const sc = { N }; for (const k of custom.names) sc[k] = (vals[k] || 1) * (0.5 + Math.random()); const a = custom.code.evaluate(sc), b = n2.evaluate(sc); max = Math.max(max, Math.abs(a - b) / Math.max(1, Math.abs(a))) }
        let sym = ''
        try { sym = math.simplify(`(${custom.rhs}) - (${src})`).toString() } catch {}
        out.replaceChildren(h('div', { class: max < 1e-9 ? 'ok' : 'bad' }, max < 1e-9 ? '✓ Equivalent (agrees at 40 random points' + (sym === '0' ? ', and symbolically' : '') + ')' : `✗ Not equivalent — largest relative difference ${max.toExponential(2)}`))
      } catch (e) { out.textContent = e.message }
    }
    extra.replaceChildren(h('div', { class: 'flab-box' }, h('div', { class: 'row' }, other, h('button', { class: 'btn small primary', onclick: go }, 'Check')), out))
  }
  function copyAll() {
    const tex = tpl ? tpl.tex : (custom.lhs ? custom.lhs + ' = ' : '') + custom.node.toTex(TEXOPT)
    const spec = tpl ? tpl.vars : {}
    const md = `${opts.title ? `**${opts.title}**\n\n` : ''}$$${tex}$$\n\n| Input | Value |\n|---|---|\n${varNames().map(k => `| ${k}${spec[k]?.label ? ' — ' + spec[k].label : ''} | ${fmt(vals[k])} |`).join('\n')}\n\n| Result | Value |\n|---|---|\n${outputs().map(o => `| ${o.label} | ${fmt(o.value, o.kind)} |`).join('\n')}${tpl?.conv ? `\n\nConvention: t = days ÷ ${conv.basis}, ${compName(conv.comp)}.` : ''}${opts.source ? `\n\nSource: ${opts.source}` : ''}`
    copyForOffice(md)
  }
  function chart(pts, xl, yl) {
    const W = 520, H = 170, P = 34
    const xs = pts.map(p => p[0]), ys = pts.map(p => p[1]).filter(isFinite)
    if (!ys.length) return h('div')
    const x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys) || y0 + 1
    const X = x => P + (x - x0) / ((x1 - x0) || 1) * (W - 2 * P), Y = y => H - P + 6 - (y - y0) / ((y1 - y0) || 1) * (H - 2 * P)
    const d = pts.filter(p => isFinite(p[1])).map((p, i) => `${i ? 'L' : 'M'}${X(p[0]).toFixed(1)},${Y(p[1]).toFixed(1)}`).join('')
    const svg = `<svg viewBox="0 0 ${W} ${H}" class="flab-chart"><line x1="${P}" y1="${H - P + 6}" x2="${W - P}" y2="${H - P + 6}" class="ax"/><line x1="${P}" y1="10" x2="${P}" y2="${H - P + 6}" class="ax"/><path d="${d}" class="ln"/><circle cx="${X(pts[5][0])}" cy="${Y(pts[5][1])}" r="4" class="pt"/><text x="${W - P}" y="${H - 6}" text-anchor="end">${xl}</text><text x="${P + 4}" y="14">${yl} (${fmt(y0)} … ${fmt(y1)})</text></svg>`
    return h('div', { html: svg })
  }
  if (opts.template) { pick.value = opts.template; load(opts.template) }
  else if (opts.tex || opts.expr) load('custom')
  else { pick.value = 'fut'; load('fut') }
  return win
}
