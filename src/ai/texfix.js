// 8.9.3: exp(…) is always written as e^{…} — whatever is inside the brackets.
//   \exp(rT) → e^{rT}   exp(-\lambda t) → e^{-\lambda t}   \exp\left(\frac{a}{b}\right) → e^{\frac{a}{b}}
//   \operatorname{exp}(x), \mathrm{exp}(x), \exp{x}, \exp\big[x\big] too. A power right after it keeps its meaning:
//   \exp(x)^2 → \left(e^{x}\right)^2.

/** Read the bracketed argument starting at i (after an optional \left / \big…): { inner, end } or null. */
function group(s, i) {
  let j = i
  while (s[j] === ' ') j++
  const size = /^\\(?:left|[bB]igg?l?)\s*/.exec(s.slice(j))
  if (size) j += size[0].length
  let open, close, start
  if (s.startsWith('\\{', j)) { open = '\\{'; close = '\\}'; start = j + 2 }
  else if (s[j] === '(' || s[j] === '[') { open = s[j]; close = s[j] === '(' ? ')' : ']'; start = j + 1 }
  else if (s[j] === '{' && !size) { open = '{'; close = '}'; start = j + 1 }
  else return null
  let depth = 1, k = start
  while (k < s.length) {
    if (open === '{') {
      if (s[k] === '\\') { k += 2; continue }
      if (s[k] === '{') depth++
      else if (s[k] === '}' && --depth === 0) break
      k++; continue
    }
    if (s.startsWith(close, k)) { if (--depth === 0) break; k += close.length; continue }
    if (s.startsWith(open, k)) { depth++; k += open.length; continue }
    if (s[k] === '\\') { k += 2; continue }
    k++
  }
  if (k >= s.length) return null
  const inner = s.slice(start, k).replace(/\\(?:right|[bB]igg?r?)\s*$/, '').trim()
  return { inner, end: k + close.length }
}

/** e^{…} for exp(…), and (8.11.1) stacked fractions for a/b. */
export function expToE(tex) { return slashToFrac(expOnly(tex)) }

function expOnly(tex) {
  let s = String(tex ?? '')
  if (!/exp/.test(s)) return s
  const re = /\\exp\b|\\operatorname\s*\{\s*exp\s*\}|\\mathrm\s*\{\s*exp\s*\}|\\text\s*\{\s*exp\s*\}|(?<![A-Za-z\\])exp(?=\s*(\\left|\\big|\\Big|[([{]))/g
  let out = '', last = 0, m
  while ((m = re.exec(s))) {
    const g = group(s, m.index + m[0].length)
    if (!g) continue
    const inner = expOnly(g.inner)
    let rep = `e^{${inner}}`
    let end = g.end
    if (/^\s*\^/.test(s.slice(end))) rep = `\\left(${rep}\\right)` // \exp(x)^2 keeps its meaning
    out += s.slice(last, m.index) + rep
    last = end
    re.lastIndex = end
  }
  return out + s.slice(last)
}

/** Apply expToE to the mathematics inside Markdown: $…$, $$…$$, \(…\), \[…\] and ```latex / ```tex blocks. */
export function fixMath(md) {
  const s = String(md ?? '')
  if (!/exp|\//.test(s)) return s
  return s
    .replace(/```(latex|tex|math)\s*\n([\s\S]*?)```/g, (_, l, t) => '```' + l + '\n' + expToE(t) + '```')
    .replace(/\$\$([\s\S]+?)\$\$/g, (_, t) => '$$' + expToE(t) + '$$')
    .replace(/\\\[([\s\S]+?)\\\]/g, (_, t) => '\\[' + expToE(t) + '\\]')
    .replace(/\\\(([\s\S]+?)\\\)/g, (_, t) => '\\(' + expToE(t) + '\\)')
    .replace(/(^|[^\\$])\$(?!\s)([^$\n]+?)(?<!\s)\$(?!\d)/g, (_, pre, t) => pre + '$' + expToE(t) + '$')
}

// 8.11.1: fractions are always drawn stacked. The AI sometimes writes a/b inside maths
//   ($X/n$, $\sqrt{0.25/10}$, $n = 0.25/0.0001$); every such slash becomes \frac{a}{b}.
//   Left side = the run of terms right before the slash (np(1-p)/n → \frac{np(1-p)}{n});
//   right side = one term with its powers and indices (a/n^2, a/\sqrt{n}, a/(1-p) → \frac{a}{1-p}).
//   \text{…}, \mathrm{…}, \operatorname{…} and similar are left exactly as they are (units such as m/s).
const RAW_CMDS = new Set(['text', 'textrm', 'textit', 'textbf', 'textsf', 'texttt', 'mathrm', 'mbox', 'hbox', 'operatorname', 'label', 'tag', 'url', 'href', 'textnormal', 'mathtt'])
const OP_CMDS = new Set(['cdot', 'times', 'pm', 'mp', 'approx', 'le', 'ge', 'leq', 'geq', 'neq', 'ne', 'sim', 'simeq', 'cong', 'to', 'rightarrow', 'Rightarrow', 'leftarrow', 'Leftarrow', 'leftrightarrow', 'Leftrightarrow', 'implies', 'iff', 'quad', 'qquad', 'in', 'notin', 'equiv', 'propto', 'mid', 'cdots', 'ldots', 'dots', 'vdots', 'ddots', 'land', 'lor', 'cap', 'cup', 'subset', 'subseteq', 'supset', 'gets', 'mapsto', 'coloneqq', 'begin', 'end', 'hline', 'left', 'right', 'big', 'Big', 'bigg', 'Bigg', 'bigl', 'bigr', 'Bigl', 'Bigr', 'biggl', 'biggr', 'middle', 'over', 'choose', 'div', 'll', 'gg', 'perp', 'parallel', 'setminus', 'wedge', 'vee', 'oplus', 'otimes', 'circ', 'ast', 'star', 'colon', 'lt', 'gt', 'nolimits', 'limits', 'displaystyle', 'textstyle', 'notag', 'nonumber', 'newline'])
const FUNC_CMDS = /^\\(?:log|ln|lg|exp|sin|cos|tan|cot|sec|csc|arcsin|arccos|arctan|sinh|cosh|tanh|max|min|sup|inf|det|Pr|operatorname\s*\{[^}]*\}|mathrm\s*\{[^}]*\}|Var|Cov|Corr|E|mathbb\s*\{[^}]*\})$/

/** Index just past the brace/bracket group opening at i (s[i] is one of { ( [), or -1. */
function matchClose(s, i) {
  const open = s[i], close = { '{': '}', '(': ')', '[': ']' }[open]
  let depth = 0
  for (let k = i; k < s.length; k++) {
    const c = s[k]
    if (c === '\\') { k++; continue }
    if (c === open) depth++
    else if (c === close && --depth === 0) return k + 1
  }
  return -1
}

function tokens(s) {
  const out = []
  const last = () => out.length && out[out.length - 1].t === 'a' ? out[out.length - 1] : null
  let i = 0
  while (i < s.length) {
    const c = s[i]
    if (c === '/') { out.push({ t: '/', x: '/' }); i++; continue }
    if (/\s/.test(c)) { let j = i; while (j < s.length && /\s/.test(s[j])) j++; out.push({ t: 's', x: s.slice(i, j) }); i = j; continue }
    if (c === '^' || c === '_' ) {
      let j = i + 1
      while (s[j] === ' ') j++
      let arg
      if (s[j] === '{') { const e = matchClose(s, j); if (e < 0) { out.push({ t: 'o', x: s.slice(i) }); break } arg = '{' + slashToFrac(s.slice(j + 1, e - 1)) + '}'; j = e }
      else if (s[j] === '\\') { const m = /^\\([A-Za-z]+|.)/.exec(s.slice(j)); arg = m ? m[0] : '\\'; j += arg.length }
      else { arg = s[j] ?? ''; j++ }
      const a = last()
      if (a) { a.x += c + arg; a.p = false } else out.push({ t: 'o', x: c + arg })
      i = j; continue
    }
    if (c === "'" || c === '!') { const a = last(); if (a) a.x += c; else out.push({ t: 'o', x: c }); i++; continue }
    if (c === '\\') {
      const m = /^\\([A-Za-z]+)\*?/.exec(s.slice(i))
      if (!m) { // \, \; \! \\ \{ \} \% …
        const x = s.slice(i, i + 2); out.push({ t: 'o', x }); i += 2; continue
      }
      const name = m[1]
      let j = i + m[0].length
      if (RAW_CMDS.has(name)) {
        let k = j; while (s[k] === ' ') k++
        if (s[k] === '{') { const e = matchClose(s, k); if (e > 0) j = e }
        out.push({ t: 'a', x: s.slice(i, j), fn: name === 'operatorname' || name === 'mathrm' })
        i = j; continue
      }
      if (name === 'left') { // \left( … \right) is one term
        const dm = /^\\left\s*(\\\{|\\langle|\\lvert|\\lVert|[([|.])/.exec(s.slice(i))
        if (dm) {
          let depth = 0, k = i, end = -1, innerEnd = -1
          const re = /\\left\b|\\right\b/g
          re.lastIndex = i
          let mm
          while ((mm = re.exec(s))) {
            if (mm[0] === '\\left') depth++
            else if (--depth === 0) { innerEnd = mm.index; const d = /^\\right\s*(\\\}|\\rangle|\\rvert|\\rVert|[)\]|.])/.exec(s.slice(mm.index)); end = d ? mm.index + d[0].length : -1; break }
          }
          if (end > 0) {
            const inner = slashToFrac(s.slice(i + dm[0].length, innerEnd))
            out.push({ t: 'a', x: s.slice(i, i + dm[0].length) + inner + s.slice(innerEnd, end), p: dm[1] === '(', inner: dm[1] === '(' ? inner : null })
            i = end; continue
          }
        }
      }
      if (OP_CMDS.has(name)) {
        if (name === 'begin' || name === 'end') { let k = j; if (s[k] === '{') { const e = matchClose(s, k); if (e > 0) j = e } }
        out.push({ t: 'o', x: s.slice(i, j) }); i = j; continue
      }
      let x = s.slice(i, j)
      for (;;) { // optional [..] and {..} arguments
        let k = j; while (s[k] === ' ') k++
        if (s[k] === '[' && name === 'sqrt' || s[k] === '{') {
          const e = matchClose(s, k); if (e < 0) break
          x += s[k] + slashToFrac(s.slice(k + 1, e - 1)) + s[e - 1]; j = e
        } else break
      }
      out.push({ t: 'a', x, fn: FUNC_CMDS.test(s.slice(i, i + m[0].length)) })
      i = j; continue
    }
    if (c === '{' || c === '(' || c === '[') {
      const e = matchClose(s, i)
      if (e < 0) { out.push({ t: 'o', x: c }); i++; continue }
      const inner = s.slice(i + 1, e - 1)
      out.push({ t: 'a', x: c + slashToFrac(inner) + s[e - 1], p: c === '(', inner: c === '(' ? slashToFrac(inner) : null })
      i = e; continue
    }
    const num = /^(?:\d+(?:[.,]\d+)*|\.\d+)/.exec(s.slice(i))
    if (num) { out.push({ t: 'a', x: num[0] }); i += num[0].length; continue }
    if (/[A-Za-z]/.test(c)) { out.push({ t: 'a', x: c, letter: true }); i++; continue }
    out.push({ t: 'o', x: c }); i++
  }
  return out
}

const bare = a => (a.length === 1 && a[0].p && a[0].inner != null && !/\\right\s*$/.test(a[0].inner)) ? a[0].inner : a.map(t => t.x).join('')

export function slashToFrac(tex) {
  const s = String(tex ?? '')
  if (!s.includes('/')) return s
  const tk = tokens(s)
  for (let k = 0; k < tk.length; k++) {
    if (tk[k].t !== '/') continue
    if (tk[k + 1]?.t === '/' || tk[k - 1]?.t === '/') continue // //
    let l = k - 1; while (l >= 0 && tk[l].t === 's') l--
    let r = k + 1; while (r < tk.length && tk[r].t === 's') r++
    if (l < 0 || r >= tk.length || tk[l].t !== 'a' || tk[r].t !== 'a') continue
    let ls = l; while (ls - 1 >= 0 && tk[ls - 1].t === 'a') ls--
    if (ls - 1 >= 0 && /^\\(big|Big|bigg|Bigg)/.test(tk[ls - 1].x)) continue
    let re = r
    if ((tk[r].letter || tk[r].fn) && tk[r + 1]?.t === 'a' && tk[r + 1].p) re = r + 1 // g(x), \log(x)
    const left = tk.slice(ls, l + 1), right = tk.slice(r, re + 1)
    const frac = { t: 'a', x: `\\frac{${bare(left)}}{${bare(right)}}` }
    tk.splice(ls, re - ls + 1, frac)
    k = ls
  }
  return tk.map(t => t.x).join('')
}
