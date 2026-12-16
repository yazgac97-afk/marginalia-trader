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

export function expToE(tex) {
  let s = String(tex ?? '')
  if (!/exp/.test(s)) return s
  const re = /\\exp\b|\\operatorname\s*\{\s*exp\s*\}|\\mathrm\s*\{\s*exp\s*\}|\\text\s*\{\s*exp\s*\}|(?<![A-Za-z\\])exp(?=\s*(\\left|\\big|\\Big|[([{]))/g
  let out = '', last = 0, m
  while ((m = re.exec(s))) {
    const g = group(s, m.index + m[0].length)
    if (!g) continue
    const inner = expToE(g.inner)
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
  if (!/exp/.test(s)) return s
  return s
    .replace(/```(latex|tex|math)\s*\n([\s\S]*?)```/g, (_, l, t) => '```' + l + '\n' + expToE(t) + '```')
    .replace(/\$\$([\s\S]+?)\$\$/g, (_, t) => '$$' + expToE(t) + '$$')
    .replace(/\\\[([\s\S]+?)\\\]/g, (_, t) => '\\[' + expToE(t) + '\\]')
    .replace(/\\\(([\s\S]+?)\\\)/g, (_, t) => '\\(' + expToE(t) + '\\)')
    .replace(/(^|[^\\$])\$(?!\s)([^$\n]+?)(?<!\s)\$(?!\d)/g, (_, pre, t) => pre + '$' + expToE(t) + '$')
}
