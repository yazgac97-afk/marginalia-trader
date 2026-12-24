// 8.15.0: the map of a page (columns, lines, fractions) and what lies between two places.
import { describe, it, expect } from 'vitest'
import { mapPage, between, running, boxesOf } from '../src/reader/textmap.js'
const B = list => list.map(([s, x0, y0, x1, h = 10], k) => ({ k, s, x0, y0, x1, y1: y0 + h })), text = m => m.lines.map(l => l.items.map(k => m.box.get(k).s).join('|'))
const all = m => between(m, null, null).text
describe('reading order', () => {
  it('lines come from top to bottom whatever the order in the file', () => { const m = mapPage(B([['third', 10, 40, 60], ['first', 10, 10, 60], ['second', 10, 25, 60]]), 200, 100); expect(text(m)).toEqual(['first', 'second', 'third']) })
  it('a fraction is one line: main row, above, below', () => { const m = mapPage(B([['c d', 52, 27, 70], ['x =', 20, 20, 45], ['+ 1', 80, 20, 95], ['a b', 50, 13, 72], ['Before', 20, 0, 60], ['After', 20, 45, 50]]), 200, 100); expect(all(m)).toBe('Before\nx = a b c d + 1\nAfter') })
  it('index and power belong to their letter: x_i^2 reads below, then above', () => { const m = mapPage(B([['σ', 20, 20, 27], ['2', 27.4, 17, 31, 7], ['i', 27, 25, 30, 7], ['+ w', 36, 20, 55]]), 200, 100); expect(text(m)).toEqual(['σ|i|2|+ w']) })
  it('a small fraction after an operator reads above, then below', () => { const m = mapPage(B([['=', 20, 20, 28], ['12', 34, 25, 42, 7], ['1', 36, 17, 40, 7], ['of all', 46, 20, 80]]), 200, 100); expect(text(m)).toEqual(['=|1|12|of all']) })
  it('limits under a sum stay with the sum', () => { const m = mapPage(B([['∑', 40, 20, 55], ['x', 58, 20, 64], ['y', 66, 20, 72], ['i=1', 41, 31, 53, 7], ['Next line of words', 10, 60, 120]]), 200, 100); expect(m.lines).toHaveLength(2) })
  it('a fraction in front of a sum with limits is still one line', () => {
    const m = mapPage(B([['draws with mean', 20, 40, 100], ['1', 112, 33, 117], ['n', 126, 30, 131, 7], ['n', 112, 48, 118], ['i=1', 122, 53, 135, 7], ['∑', 120, 40, 136], ['X', 138, 40, 146], ['A line of words below it', 20, 80, 150]]), 200, 120)
    expect(text(m)).toEqual(['draws with mean|1|n|∑|n|i=1|X', 'A line of words below it'])
  })
  it('several sums: their limits stay with them', () => { const m = mapPage(B([['Loss =', 20, 20, 50], ['∑', 54, 20, 68], ['(y - z) +', 70, 20, 115], ['∑', 118, 20, 132], ['b', 134, 20, 140], ['i', 59, 32, 63, 7], ['j', 123, 32, 127, 7]]), 200, 60); expect(m.lines).toHaveLength(1) })
  const col = (x, w, n, dy = 0) => Array.from({ length: n }, (_, i) => [`${w}${i} some words in a column`, x, 10 + i * 14 + dy, x + 120])
  it('two columns of running text: left first, then right', () => { const L = col(10, 'L', 10), R = col(160, 'R', 10, 5), m = mapPage(B(L.flatMap((l, i) => [l, R[i]])), 300, 200); expect(text(m).map(t => t.slice(0, 2))).toEqual([...L, ...R].map(l => l[0].slice(0, 2))) })
  it('a table keeps its rows', () => { const m = mapPage(B(Array.from({ length: 8 }, (_, i) => [[`row ${i}`, 10, 10 + i * 14, 40], [`${i}.5`, 200, 10 + i * 14, 220]]).flat()), 300, 200); expect(text(m)[3]).toBe('row 3|3.5') })
  it('a table with two pairs of label and value keeps its rows, although each half is long', () => {
    const L = ['Square root of 252', '(one-tailed) z', '(99%, two-tailed)', '(52 over 5)', 'Var of a die', '1 - (5/6)^4'], R = ['P(|Z| < 1), (< 2), (< 3)', '(95%, two-tailed) z', 'z for 80% power', 'the constant e', 'ln 2 rounded', 'pi to four places']
    const m = mapPage(B(L.flatMap((l, i) => [[l, 10, 10 + i * 14, 90], ['1.234567', 100, 10 + i * 14, 135], [R[i], 160, 10 + i * 14, 250], ['68%, 95%', 255, 10 + i * 14, 290]])), 300, 200)
    expect(text(m)).toHaveLength(6); expect(text(m)[4]).toBe('Var of a die|1.234567|ln 2 rounded|68%, 95%')
  })
  it('a table whose last column holds whole sentences keeps its rows too', () => {
    const L = [['Returns', 'Normal'], ['', 'approx.'], ['Prices', 'Lognormal'], ['', 'positive'], ['Up and down moves', 'Binomial'], ['Defaults and rare events', 'Poisson']]
    const m = mapPage(B(L.flatMap(([a, b], i) => [...(a ? [[a, 10, 10 + i * 12, 10 + a.length * 4]] : []), [b, 115, 10 + i * 12, 150], ['a price cannot be negative which rules it', 170, 10 + i * 12, 290]])), 300, 200)
    expect(text(m)).toHaveLength(6); expect(text(m)[2]).toBe('Prices|Lognormal|a price cannot be negative which rules it')
  })
  it('a heading over two columns comes first', () => { const m = mapPage(B([...col(160, 'R', 8, 30), ...col(10, 'L', 8, 30), ['A title that runs over both of the columns', 10, 10, 280]]), 300, 250); expect(text(m)[0]).toMatch(/^A title/); expect(text(m)[1]).toMatch(/^L0/) })
})
describe('the area of each piece', () => {
  it('covers the whole page without a gap', () => {
    const m = mapPage(B([['one two three', 30, 20, 120], ['four', 30, 40, 60], ['five', 70, 40, 100], ['x', 40, 70, 48], ['2', 48, 66, 52, 7]]), 200, 120), cells = [...m.cell.values()]
    for (let x = 1; x < 200; x += 3) for (let y = 1; y < 120; y += 3) expect(cells.some(c => x >= c.l && x <= c.r && y >= c.t && y <= c.b), `${x},${y}`).toBe(true)
  })
})
describe('between two places', () => {
  const m = mapPage(B([['line three', 10, 40, 110], ['line one', 10, 10, 90], ['line two', 10, 25, 90]]), 200, 100)
  it('takes part of the first and of the last line', () => { const g = between(m, { k: 1, off: 5 }, { k: 0, off: 4 }); expect(g.text).toBe('one\nline two\nline'); expect(g.rects).toHaveLength(3); expect(g.rects[0].x).toBeCloseTo((10 + 80 * 5 / 8) / 200); expect(g.rects[2].x + g.rects[2].w).toBeCloseTo((10 + 100 * .4) / 200) })
  it('does not care which end comes first', () => expect(between(m, { k: 0, off: 4 }, { k: 1, off: 5 })).toEqual(between(m, { k: 1, off: 5 }, { k: 0, off: 4 })))
  it('nothing selected, nothing painted', () => expect(between(m, { k: 2, off: 3 }, { k: 2, off: 3 })).toEqual({ text: '', rects: [] }))
})
describe('running heads', () => {
  const pg = (n, ch = 'Foundations of Probability', first = `Text of page ${n} starts here`) => mapPage(B([['Fundamentals of Probability', 20, 10, 150], [ch, 200, 10, 320], [first, 20, 60, 180], [`and goes on ${n}`, 20, 80, 120], [String(n), 190, 480, 200]]), 400, 500)
  const left = (m, near) => between(m, null, null, null, running(m, near)).text
  it('head and page number are left out, also when the chapter name on the right changes', () => { expect(left(pg(4), [{ d: 1, map: pg(5) }])).toBe('Text of page 4 starts here\nand goes on 4'); expect(left(pg(4), [{ d: 1, map: pg(5, 'Another chapter') }])).toBe('Text of page 4 starts here\nand goes on 4') })
  it('a page number with the chapter name in one line', () => { const p = n => mapPage(B([[`${n} · Chapter One`, 20, 10, 100], [`body ${n}`, 20, 60, 90]]), 400, 500); expect(left(p(7), [{ d: -1, map: p(6) }])).toBe('body 7') })
  it('text and numbers that only look alike stay', () => {
    const t = (n, s) => mapPage(B([[s, 20, 40, 100], [`x${n}`, 20, 90, 60], [`z${n}`, 20, 300, 60]]), 400, 500)
    expect(left(t(1, 'G01x01 plain text'), [{ d: 1, map: t(2, 'G02x01 plain text') }])).toContain('G01x01'); expect(left(t(1, '120'), [{ d: 1, map: t(2, '135') }])).toContain('120'); expect(left(t(1, 'The same words'), [{ d: 1, map: t(2, 'Other words') }])).toContain('The same words')
  })
  it('a passage that begins in the head keeps it', () => { const m = pg(4); expect(between(m, { k: 0, off: 0 }, null, null, running(m, [{ d: 1, map: pg(5) }])).text).toMatch(/^Fundamentals/) })
})
describe('no spot is painted twice', () => {
  it('a tall root sign reaching into the line above gives way; ordinary lines stay whole', () => {
    const m = mapPage(B([['A line of ordinary words over the page', 10, 20, 190], ['more words', 10, 34, 60], ['√', 62, 26, 68, 14], ['n and so on', 70, 34, 130]]), 200, 100), { rects } = between(m, null, null)
    for (const [i, a] of rects.entries()) for (const b of rects.slice(i + 1)) if (Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x) > 0.001) expect(Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y)).toBeLessThan(0.0001)
    expect(Math.min(...rects.map(r => r.y))).toBeCloseTo(0.2); expect(Math.max(...rects.map(r => r.y + r.h))).toBeCloseTo(0.44)
  })
})
describe('a tall narrow strip across a wide one', () => {
  it('is cut into the part above and the part below', () => {
    const m = mapPage(B([['one long line of words over the page', 10, 40, 190], ['∣', 100, 30, 104, 30]]), 200, 100), { rects } = between(m, null, null)
    for (const [i, a] of rects.entries()) for (const b of rects.slice(i + 1)) if (Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x) > 0.001) expect(Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y)).toBeLessThan(0.0001)
  })
})
describe('the root sign', () => {
  const it2 = (str, x, y, width) => ({ str, transform: [10, 0, 0, 10, x, y], width, fontName: 'f' }), vp = { transform: [1, 0, 0, -1, 0, 200] }
  const page = [it2('the line above it, quite long', 20, 114, 150), it2('grows with', 20, 100, 50), it2('√', 74, 107.5, 8), it2('n', 82, 100, 6), it2(': slowly', 88, 100, 40)]
  it('stands in its own line, although the file puts it higher', () => {
    const m = mapPage(boxesOf({ items: page, styles: { f: { ascent: 0.8, descent: -0.2 } } }, vp), 300, 200); expect(text(m)).toEqual(['the line above it, quite long', 'grows with|√|n|: slowly'])
    const g = between(m, { k: 1, off: 0 }, { k: 4, off: 8 }); expect(g.rects).toHaveLength(1); expect(g.rects[0].h * 200).toBeCloseTo(10)
  })
  it('a root sign that already stands right is left alone', () => { const b = boxesOf({ items: [it2('√', 74, 100, 8), it2('n', 82, 100, 6)] }, vp); expect(b[0].dy).toBeUndefined(); expect(b[0].y0).toBe(b[1].y0) })
})
