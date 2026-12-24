// 8.15: what stands where on a PDF page.
// A PDF stores its pieces of text in any order it likes, and says nothing about lines or columns. This module looks only at
// where the pieces ARE: it finds columns, lines and fractions, and puts them in the order you read them. Selecting,
// highlighting and "from here to there" all use this one map, so they can only cover what lies between the two points.
//
// box: { k, x0, y0, x1, y1, s, rot?, rtl? } — one piece of text, y grows downwards. k = its number on the page.

const ink = b => !!b.s.trim()
const hgt = b => b.y1 - b.y0, wid = b => b.x1 - b.x0, cy = b => (b.y0 + b.y1) / 2, cx = b => (b.x0 + b.x1) / 2
const vOver = (a, b) => Math.min(a.y1, b.y1) - Math.max(a.y0, b.y0)
const hOver = (a, b) => Math.min(a.x1, b.x1) - Math.max(a.x0, b.x0)
const median = a => { const s = [...a].sort((x, y) => x - y); return s.length ? s[s.length >> 1] : 0 }
const hull = bs => ({ x0: Math.min(...bs.map(b => b.x0)), y0: Math.min(...bs.map(b => b.y0)), x1: Math.max(...bs.map(b => b.x1)), y1: Math.max(...bs.map(b => b.y1)) })
const words = bs => bs.map(b => b.s).join(' ').split(/\s+/).filter(w => /\p{L}{3,}/u.test(w)).length

/** Small letters (², ᵢ, ₓ) belong to the letter they stand next to, not to the line they happen to reach into. script → its letter */
function scriptsOf(bs) {
  const host = new Map(), byX = [...bs].sort((a, b) => a.x0 - b.x0)
  byX.forEach((b, i) => {
    let best = null, d = Infinity
    for (let j = i - 1; j >= 0 && byX[j].x0 > b.x0 - 400; j--) {
      const o = byX[j], big = hgt(o) >= hgt(b) * 1.2, same = host.has(o) && Math.abs(hgt(o) - hgt(b)) < hgt(b) * 0.12 && Math.abs(cy(o) - cy(b)) < hgt(b) * 0.25
      if (!big && !same) continue
      const gap = b.x0 - o.x1, h = hgt(o)
      if (gap > h * 0.3 || gap < -Math.max(h * 0.35, wid(b) * 0.3) || vOver(o, b) < hgt(b) * 0.15) continue
      const k = Math.abs(gap) + (big ? 0 : 0.01); if (k < d) { d = k; best = big ? o : host.get(o) }
    }
    if (best) host.set(b, best)
  })
  return host
}
/** Pieces that sit on the same line of letters. The biggest piece of a row decides where the row is, so rows never grow into each other. */
function rowsOf(bs) {
  const rows = [], host = scriptsOf(bs), of = new Map(), weight = b => b.s.length * hgt(b) ** 2
  for (const b of bs.filter(b => !host.has(b)).sort((a, c) => weight(c) - weight(a) || a.k - c.k)) {
    let best = null, o = 0
    for (const r of rows) { const v = vOver(b, r.ref) / Math.min(hgt(b), hgt(r.ref)); if (v >= 0.5 && v > o) { o = v; best = r } }
    if (best) best.bs.push(b); else rows.push(best = { ref: b, bs: [b] })
    of.set(b, best)
  }
  for (const [b, h] of host) { let o = h; while (host.has(o)) o = host.get(o); of.get(o).bs.push(b) }
  return rows.map(r => ({ ...r, ...hull(r.bs.filter(b => hgt(b) >= hgt(r.ref) * 0.75)), all: hull(r.bs) }))
}

/** Does a small piece stand right above or below a big operator (∑, ∏, ∫) of a row? */
const limit = (b, m) => m.bs.some(c => {
  const at = c.s.trimEnd().search(/[∑∏∫⋃⋂]/), h = hgt(c); if (at < 0 || hgt(b) > h * 0.82) return false
  const n = c.s.trimEnd().length, x0 = at === 0 ? c.x0 : at === n - 1 ? c.x1 - h * 1.5 : c.x0 + wid(c) * at / n - h * 0.4, x1 = n === 1 ? c.x1 : x0 + h * 1.6
  return cx(b) > x0 - h * 0.3 && cx(b) < x1 + h * 0.3
})
/** Rows that belong to one line: the top and the bottom of a fraction, and limits under a sum. Returns [{ main, up, down }]. */
function linesOf(bs) {
  const rows = rowsOf(bs).sort((a, b) => cy(a.ref) - cy(b.ref)), used = new Set(), out = []
  const apart = (m, r) => { const bs = r.bs.filter(b => !limit(b, m)); return bs.reduce((s, b) => s + m.bs.reduce((t, c) => t + Math.max(0, hOver(b, c)), 0), 0) < 0.15 * bs.reduce((s, b) => s + wid(b), 0) + 0.01 }
  const lead = (m, r) => r.bs.filter(b => !limit(b, m)).reduce((x, b) => !x || hgt(b) > hgt(x) * 1.05 ? b : x, null) || r.ref // the limits of a sum do not say where its row stands
  const touches = (m, r) => { const q = lead(m, r), v = vOver(m.ref, q) / Math.min(hgt(m.ref), hgt(q)); return v >= 0.06 && v < 0.62 }
  rows.forEach((m, i) => { // a fraction: one row half above, one row half below, both standing where the middle row has a gap
    if (used.has(m)) return
    const near = rows.slice(Math.max(0, i - 3), i + 4).filter(r => r !== m && !used.has(r) && touches(m, r) && apart(m, r) && words(r.bs) < 5)
    const up = near.filter(r => cy(r.ref) < cy(m.ref)), down = near.filter(r => cy(r.ref) > cy(m.ref))
    if (words(m.bs) > 12 || !up.some(u => down.some(d => hOver(u.all, d.all) > 0.4 * Math.min(wid(u.all), wid(d.all))))) return
    for (const r of [m, ...up, ...down]) used.add(r)
    out.push({ main: m, up, down })
  })
  for (const r of rows) if (!used.has(r)) out.push({ main: r, up: [], down: [] })
  // limits of a sum, labels under a brace: a short row in small letters right above or below a line
  for (const s of [...out]) {
    if (s.up.length || s.down.length || words(s.main.bs) > 2) continue
    const host = out.filter(l => l !== s && l.main.bs.length > 1 && hgt(s.main.ref) < hgt(l.main.ref) * 0.82 && (wid(s.main.all) < 0.5 * wid(l.main.all) || s.main.bs.every(b => limit(b, l.main)))
      && s.main.all.x0 >= l.main.all.x0 - hgt(l.main.ref) && s.main.all.x1 <= l.main.all.x1 + hgt(l.main.ref)
      && -vOver(s.main.ref, l.main.ref) < hgt(l.main.ref) * 0.45).sort((a, b) => vOver(s.main.ref, b.main.ref) - vOver(s.main.ref, a.main.ref))[0]
    if (!host) continue
    ;(cy(s.main.ref) < cy(host.main.ref) ? host.up : host.down).push(s.main); out.splice(out.indexOf(s), 1)
  }
  return out
}

/**
 * Small letters between two big ones, stacked on each other. After a letter or a closing bracket they are its index and its
 * power (xᵢ²: first below, then above); after an operator or an opening bracket they are a small fraction (first above, then below).
 */
function stacks(row, ref, byX) {
  const out = []; let small = [], prev = null
  const flush = () => {
    if (small.length > 1) {
      const up = small.filter(b => cy(b) < cy(ref)), down = small.filter(b => cy(b) >= cy(ref))
      if (up.length && down.length && hOver(hull(up), hull(down)) > 0) small = prev && /[\p{L}\p{N})\]}|∑∏∫]$/u.test(prev.s.trim()) && small[0].x0 - prev.x1 < hgt(prev) * 0.3 ? [...down, ...up] : [...up, ...down]
    }
    out.push(...small); small = []
  }
  for (const b of [...row].sort(byX)) if (hgt(b) < hgt(ref) * 0.82) small.push(b); else { flush(); out.push(b); prev = b }
  flush(); return out
}
/** Reading order inside one line. Between two pieces of the main row: first what stands above, then what stands below. */
function order(l, rtl) {
  const byX = (a, b) => (rtl ? b.x1 - a.x1 : a.x0 - b.x0) || a.y0 - b.y0 || a.k - b.k
  const main = stacks(l.main.bs, l.main.ref, byX), big = main.filter(m => hgt(m) >= hgt(l.main.ref) * 0.82), slot = b => big.filter(m => rtl ? cx(m) > cx(b) : cx(m) < cx(b)).length
  const extra = [[l.up, 0], [l.down, 1]].flatMap(([rows, n]) => rows.flatMap(r => stacks(r.bs, r.ref, byX).map((b, i) => [slot(b), n, i, b]))).sort((a, b) => a[0] - b[0] || a[1] - b[1] || a[2] - b[2])
  const out = []; let n = 0
  for (const m of main) { if (big.includes(m)) { while (extra.length && extra[0][0] <= n) out.push(extra.shift()[3]); n++ } out.push(m) }
  return [...out, ...extra.map(e => e[3])]
}

/** An empty strip between two blocks of running text = a gutter. Tables and tables of contents have no running text on both sides, so they stay whole. */
function gutter(bs, l, r) {
  const em = median(bs.map(hgt)) || 10, W = r - l, span = hull(bs)
  let best = null
  const prose = side => {
    const n = new Set(side.map(b => Math.round(cy(b) / (em * 1.1)))).size, chars = side.reduce((s, b) => s + [...b.s.trim()].length, 0)
    if (n < 4 || chars / n < 16 || words(side) / n < 2.2) return false // "Var of a die  35/12" is a row of a table, not a sentence
    const rows = new Map(); for (const b of side) { const k = Math.round(cy(b) / (em * 1.1)), r = rows.get(k); if (r) r.push(b); else rows.set(k, [b]) }
    const holes = [...rows.values()].filter(r => r.sort((p, q) => p.x0 - q.x0).some((b, i) => i && b.x0 - Math.max(...r.slice(0, i).map(q => q.x1)) > em * 1.3)).length
    if (holes / rows.size > 0.35) return false // most lines have a wide hole in the same half: columns of a table
    const w = [...rows.values()].map(r => { const h = hull(r); return h.x1 - h.x0 }).sort((p, q) => p - q), full = w[Math.floor(w.length * 0.9)] || 0
    return w.filter(q => q > full * 0.75).length / w.length >= (n >= 25 ? 0.4 : 0.7) // running text fills its lines; the cells of a table end where they like
  }
  for (let x = l + W * 0.22; x <= l + W * 0.78; x += Math.max(1.5, W / 300)) {
    const cross = bs.filter(b => b.x0 < x + em * 0.35 && b.x1 > x - em * 0.35).map(b => [b.y0, b.y1]).sort((a, b) => a[0] - b[0])
    const free = []; let y = span.y0 - 1
    for (const [a, b] of [...cross, [span.y1 + 1, span.y1 + 1]]) { if (a - y > em * 4) free.push([y, a]); y = Math.max(y, b) }
    const ok = free.filter(([a, b]) => { const z = bs.filter(q => cy(q) > a && cy(q) < b); return prose(z.filter(q => cx(q) < x)) && prose(z.filter(q => cx(q) > x)) })
    const score = ok.reduce((s, [a, b]) => s + b - a, 0)
    if (score > 0 && (!best || score > best.score * 1.02)) best = { x, xs: [x], score, free: ok }
    else if (best && score > best.score * 0.98 && x - best.xs.at(-1) < W / 60) best.xs.push(x)
  }
  if (best) best.x = best.xs[best.xs.length >> 1]
  return best
}

/** Cut the page into blocks in reading order; each block knows the area that belongs to it. */
function blocks(bs, area, depth = 0) {
  if (!bs.length) return []
  const g = depth < 3 && bs.length > 10 ? gutter(bs, depth ? area.l : Math.min(...bs.map(b => b.x0)), depth ? area.r : Math.max(...bs.map(b => b.x1))) : null
  if (!g) return [{ bs, area }]
  const zones = []; let y = -Infinity
  for (const [a, b] of g.free) { zones.push({ a: y, b: a }); zones.push({ a, b, cols: true }); y = b }
  zones.push({ a: y, b: Infinity })
  const filled = zones.map(z => ({ ...z, bs: bs.filter(b => cy(b) > z.a && cy(b) <= z.b) })).filter(z => z.bs.length).map(z => ({ ...z, h: hull(z.bs) }))
  return filled.flatMap((z, i) => {
    const t = i ? (filled[i - 1].h.y1 + z.h.y0) / 2 : area.t, b = i < filled.length - 1 ? (z.h.y1 + filled[i + 1].h.y0) / 2 : area.b
    if (!z.cols) return [{ bs: z.bs, area: { ...area, t, b } }]
    return [...blocks(z.bs.filter(q => cx(q) < g.x), { l: area.l, r: g.x, t, b }, depth + 1), ...blocks(z.bs.filter(q => cx(q) >= g.x), { l: g.x, r: area.r, t, b }, depth + 1)]
  })
}

/**
 * The map of one page. lines: in reading order, each { items: [k…], x0, y0, x1, y1 }; seq: every k in reading order;
 * cell: k → { l, t, r, b }, the area of the page that belongs to that piece. The cells leave no gap: every point of the page
 * belongs to the piece next to it, so letting go of the mouse between two lines can never mean "somewhere else".
 */
export function mapPage(boxes, W, H) {
  const flat = boxes.filter(b => !b.rot), solid = flat.filter(ink), lines = [], cell = new Map()
  for (const { bs, area } of blocks(solid, { l: 0, t: 0, r: W, b: H })) {
    const ls = linesOf(bs).map(l => ({ ...l, box: hull([l.main, ...l.up, ...l.down].flatMap(r => r.bs)), core: hull([l.main, ...l.up.map(r => r.all), ...l.down.map(r => r.all)]) })).sort((a, b) => cy(a.core) - cy(b.core))
    ls.forEach((l, i) => {
      const all = [l.main, ...l.up, ...l.down].flatMap(r => r.bs)
      const rtl = all.filter(b => b.rtl).reduce((s, b) => s + b.s.length, 0) > all.reduce((s, b) => s + b.s.length, 0) / 2
      const top = i ? (ls[i - 1].core.y1 + l.core.y0) / 2 : area.t, bot = i < ls.length - 1 ? (l.core.y1 + ls[i + 1].core.y0) / 2 : area.b
      lines.push({ seq: order(l, rtl), ...l.box, core: l.core, rtl, area: { l: area.l, r: area.r, t: Math.min(top, l.core.y0 + hgt(l.core) * 0.4), b: Math.max(bot, l.core.y1 - hgt(l.core) * 0.4) } })
    })
  }
  // spaces: they go where they stand, inside the line around them
  for (const b of flat) {
    if (ink(b)) continue
    const l = lines.filter(l => vOver(b, l) > 0 && b.x0 >= l.x0 - 2 && b.x0 <= l.x1 + hgt(b)).sort((p, q) => vOver(b, q.core) - vOver(b, p.core))[0]
    if (!l) continue
    let at = l.seq.findIndex(q => l.rtl ? q.x0 < b.x0 : q.x0 > b.x0 + 0.01); if (at < 0) at = l.seq.length
    l.seq.splice(at, 0, b)
  }
  for (const l of lines) {
    const bs = l.seq.filter(ink)
    for (const b of bs) {
      let L = l.area.l, R = l.area.r, T = l.area.t, B = l.area.b
      for (const o of bs) {
        if (o === b) continue
        if (vOver(o, b) > 0.05 * Math.min(hgt(o), hgt(b))) {
          if (cx(o) < cx(b)) L = Math.max(L, Math.min(b.x0, (o.x1 + b.x0) / 2)); else if (cx(o) > cx(b)) R = Math.min(R, Math.max(b.x1, (b.x1 + o.x0) / 2))
        } else if (hOver(o, b) > 0) {
          if (cy(o) < cy(b)) T = Math.max(T, Math.min(b.y0, (o.y1 + b.y0) / 2)); else B = Math.min(B, Math.max(b.y1, (b.y1 + o.y0) / 2))
        }
      }
      cell.set(b.k, { l: Math.min(L, b.x0), t: Math.min(T, b.y0), r: Math.max(R, b.x1), b: Math.max(B, b.y1) })
    }
  }
  const byK = new Map(boxes.map(b => [b.k, b]))
  const out = lines.map(l => ({ items: l.seq.map(b => b.k), x0: l.x0, y0: l.y0, x1: l.x1, y1: l.y1 }))
  const seq = out.flatMap(l => l.items), at = new Map(seq.map((k, i) => [k, i]))
  return { W, H, lines: out, seq, at, cell, box: byK, rest: boxes.filter(b => !at.has(b.k)).map(b => b.k) }
}

/**
 * Running heads, running feet and page numbers: lines at the edge of a page that stand in the same place on a page nearby.
 * near: [{ map, d }], d = how many pages away. Returns a Set of lines of map. A passage over several pages leaves them out.
 */
export function running(map, near) {
  const out = new Set(), lines = m => { const l = m.lines.filter(l => l.items.some(k => ink(m.box.get(k)))).sort((a, b) => a.y0 - b.y0); return [...new Set([...l.slice(0, 2).filter(l => l.y1 < m.H * 0.14), ...l.slice(-2).filter(l => l.y0 > m.H * 0.86)])] }
  const read = (m, l) => l.items.map(k => m.box.get(k).s).join(' ').replace(/\s+/g, ' ').trim(), letters = s => (s.match(/\p{L}/gu) || []).length
  const bare = s => s.replace(/^[\d\s·|–—-]+|[\d\s·|–—-]+$/g, '') // "4 · Chapter One" and "5 · Chapter One" are the same head
  for (const l of lines(map)) {
    const t = read(map, l), no = /^[\s·|–—-]*(\d{1,4})[\s·|–—-]*$/.exec(t), pieces = l.items.map(k => map.box.get(k)).filter(b => letters(b.s) >= 8)
    for (const { map: o, d } of near) {
      const same = lines(o).some(q => {
        if (Math.abs((q.y0 + q.y1) / 2 / o.H - (l.y0 + l.y1) / 2 / map.H) > 0.008) return false
        const u = read(o, q), n = /^[\s·|–—-]*(\d{1,4})[\s·|–—-]*$/.exec(u)
        if (no || n) return !!(no && n) && +n[1] - +no[1] === d
        return (letters(bare(t)) >= 3 && bare(t) === bare(u)) || pieces.some(b => q.items.some(k => { const c = o.box.get(k); return c.s.trim() === b.s.trim() && Math.abs(c.x0 - b.x0) < 2 }))
      })
      if (same) { out.add(l); break }
    }
  }
  return out
}

/** Is a space missing between two neighbours of one line? */
const gapBetween = (a, b) => { const g = Math.max(b.x0 - a.x1, a.x0 - b.x1); return !/\s$/.test(a.s) && !/^\s/.test(b.s) && (g > 0.16 * Math.min(hgt(a), hgt(b)) || hOver(a, b) > 0.5 * Math.min(wid(a), wid(b))) }

/**
 * Everything between two places of one page. from / to: { k, off } (piece, character) or null for the start / end of the page.
 * xAt(k, off) → x of that character. Returns { text, rects } with rects as fractions of the page, one per line.
 * skip: lines to leave out (running heads), unless the passage begins or ends in them.
 */
export function between(map, from, to, xAt = null, skip = null) {
  const x = (k, off) => { const b = map.box.get(k); return xAt?.(k, off) ?? b.x0 + (b.x1 - b.x0) * (b.s.length ? off / b.s.length : 0) }
  let a = from ? map.at.get(from.k) : 0, z = to ? map.at.get(to.k) : map.seq.length - 1
  if (a == null || z == null) return { text: '', rects: [] }
  let p = from?.off ?? 0, q = to ? to.off : Infinity
  if (a > z || (a === z && p > q)) { [a, z] = [z, a]; [p, q] = [q, p] }
  const texts = [], rects = []; let n = 0
  for (const l of map.lines) {
    if (skip?.has(l) && !l.items.includes(from?.k) && !l.items.includes(to?.k)) { n += l.items.length; continue }
    let text = '', prev = null; const cover = []
    for (const k of l.items) {
      const i = n++; if (i < a || i > z) continue
      const b = map.box.get(k), s0 = i === a ? Math.min(p, b.s.length) : 0, s1 = i === z ? Math.min(q, b.s.length) : b.s.length
      const s = b.s.slice(s0, s1); if (!s) continue
      if (prev && gapBetween(prev, b)) text += ' '
      text += s; prev = b
      if (s.trim()) cover.push({ x0: s0 ? x(k, s0) : b.x0, x1: s1 < b.s.length ? x(k, s1) : b.x1, y0: b.y0, y1: b.y1 })
    }
    if (text.trim()) texts.push(text)
    if (cover.length) { const c = hull(cover.map(c => ({ ...c, x0: Math.min(c.x0, c.x1), x1: Math.max(c.x0, c.x1) }))); if (c.x1 - c.x0 > 0.2) rects.push({ x: c.x0 / map.W, y: c.y0 / map.H, w: (c.x1 - c.x0) / map.W, h: (c.y1 - c.y0) / map.H }) }
  }
  return { text: texts.join('\n').replace(/[ \t]+/g, ' ').trim(), rects: apart(rects) }
}
/** No spot is painted twice (that would be a darker patch): the narrower of two overlapping strips gives up what the wider one already covers. */
function apart(rects) {
  const done = []
  for (const r of rects.map((r, i) => ({ ...r, i })).sort((a, b) => b.w - a.w)) {
    let free = [[r.y, r.y + r.h]]
    for (const o of done) {
      if (r.x < o.x - r.w * 0.03 || r.x + r.w > o.x + o.w + r.w * 0.03) continue
      free = free.flatMap(([t, b]) => o.y + o.h <= t || o.y >= b ? [[t, b]] : [[t, o.y], [o.y + o.h, b]].filter(([t, b]) => b - t > r.h * 0.12))
    }
    for (const [t, b] of free) done.push({ ...r, y: t, h: b - t })
  }
  return done.sort((a, b) => a.i - b.i || a.y - b.y).map(({ i, ...r }) => r)
}

/** The pieces of a pdf.js text content as boxes, in page units (scale 1). Same order and count as the elements of the text layer. */
export function boxesOf(tc, vp1) {
  const out = [], m = vp1.transform
  for (const it of tc.items) {
    if (it.str === undefined) continue
    const t = it.transform, a = m[0] * t[0] + m[2] * t[1], b = m[1] * t[0] + m[3] * t[1], c = m[0] * t[2] + m[2] * t[3], d = m[1] * t[2] + m[3] * t[3]
    const e = m[0] * t[4] + m[2] * t[5] + m[4], f = m[1] * t[4] + m[3] * t[5] + m[5], st = tc.styles?.[it.fontName] || {}
    const size = Math.hypot(c, d), asc = size * (st.ascent > 0.4 && st.ascent < 1.3 ? st.ascent / Math.max(1, st.ascent - (st.descent || 0)) : 0.8)
    const rot = !!st.vertical || Math.abs(Math.atan2(b, a)) > 0.02
    out.push({ k: out.length, s: it.str, x0: e, x1: e + (it.width || 0), y0: f - asc, y1: f - asc + size, rot, rtl: it.dir === 'rtl' })
  }
  // TeX hangs a root sign from its top: in the file it stands almost a line too high. Put it back beside the letter it belongs to.
  out.forEach((b, i) => {
    if (b.s.trim() !== '√' || b.rot) return
    const n = out.slice(i + 1, i + 3).find(ink), h = hgt(b), dy = n ? n.y1 - b.y1 : 0
    if (n && dy > h * 0.45 && dy < h * 1.2 && Math.abs(n.x0 - b.x1) < h * 0.4) { b.y0 += dy; b.y1 += dy; b.dy = dy }
  })
  return out
}
