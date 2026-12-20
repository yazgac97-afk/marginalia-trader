// 8.13.0: one way to read a typed number, the same in Turkish and English.
//   0,05 and 0.05 → 0.05 · %5, 5% → 0.05 · 500 bp → 0.05 · 1e-3 → 0.001 · −0,5 → −0.5
// Nothing is guessed: “1,234” (thousands or decimal?) and “1.234,5” are refused with a reason.
// Empty is “no value”, never 0.
// → { value: number|undefined, shown: '= 0.05' | '', error: string|null }

export function parseNum(input) {
  let s = String(input ?? '').trim().replace(/\u2212/g, '-').replace(/\s+/g, ' ')
  if (!s) return { value: undefined, shown: '', error: null }
  let scale = 1, how = ''
  let m
  if ((m = /^(.*?)\s*(bp|bps|baz puan)$/i.exec(s))) { s = m[1].trim(); scale = 1e-4; how = 'bp' }
  else if ((m = /^%\s*(.*)$/.exec(s)) || (m = /^(.*?)\s*%$/.exec(s))) { s = m[1].trim(); scale = 0.01; how = '%' }
  s = s.replace(/ /g, '')
  if (!s) return { value: undefined, shown: '', error: 'Type a number' }
  const commas = (s.match(/,/g) || []).length, dots = (s.match(/\./g) || []).length
  if (commas && dots) return { value: undefined, shown: '', error: `“${input}” mixes , and . — type it without thousands separators (e.g. 1234.5 or 1234,5)` }
  if (commas > 1 || dots > 1) return { value: undefined, shown: '', error: `“${input}” has more than one separator — type it without thousands separators` }
  if (commas === 1) {
    const [a, b] = s.split(',')
    if (/^[-+]?[1-9]\d{0,2}$/.test(a) && /^\d{3}$/.test(b)) return { value: undefined, shown: '', error: `“${input}” could be ${a}${b} or ${a}.${b} — type ${a}${b} or ${a}.${b}` }
    s = a + '.' + b
  }
  if (!/^[-+]?(\d+\.?\d*|\.\d+)(e[-+]?\d+)?$/i.test(s)) return { value: undefined, shown: '', error: `“${input}” is not a number` }
  const value = Number(s) * scale
  if (!isFinite(value)) return { value: undefined, shown: '', error: `“${input}” is out of range` }
  const clean = +value.toPrecision(12)
  const shown = how ? `${how === 'bp' ? s + ' bp' : s + '%'} = ${clean}` : (commas ? `= ${clean}` : '')
  return { value: clean, shown, error: null }
}
