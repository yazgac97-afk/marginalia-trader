// 8.5: "Turkish PDF" — the same PDF, same layout, with only its English text in Turkish.
// Each paragraph is found from the PDF's own text positions, covered with its own background colour
// and redrawn in the same place, size, alignment and colour. Pictures, drawings, equations,
// numbers and figure labels are never touched; a paragraph on a busy background is left alone.
import * as pdfjs from 'pdfjs-dist'
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url'
import { translateSegments, Cancelled } from './doctr.js'

pdfjs.GlobalWorkerOptions.workerSrc ||= workerUrl

const MATH_FONT = /CMMI|CMSY|CMEX|CMBSY|MSBM|MSAM|EUFM|EUSM|RSFS|STIX.*Math|Math|Symbol|MTSY|MTMI|TeXGyre.*Math|LMMath|txsy|pxsy|esint|wasy/i
const SANS = /sans|arial|helvet|calibri|verdana|tahoma|segoe|futura|gill|avenir|frutiger|myriad|lato|roboto|cmss|lmss|univers|franklin|gothic|trebuchet|inter\b|montserrat|poppins|carlito/i
const SERIF = /times|serif|roman|cmr|cmbx|cmti|cmsl|lmr|garamond|georgia|palatino|minion|cambria|book|century|caslon|baskerville|charter|utopia|caladea|nimbus ?rom|tex ?gyre ?(ter|pag|sch|bon)|libertin|tinos|bodoni|didot|bembo|sabon|plantin|times/i
const STOP = new Set('the of and to in a is that for it as with was on be by are this which or from an at not have has but their its can we they these were been more one all also will than other such into may when there between only how two both our most each about over'.split(' '))
const SAMPLE_SCALE = 1.25

/** Liberation fonts (same metrics as Times / Arial) + DejaVu for rare symbols; fetched only when needed. */
async function loadFonts(pdfDoc) {
  const fontkit = (await import('@pdf-lib/fontkit')).default
  pdfDoc.registerFontkit(fontkit)
  const base = (import.meta.env?.BASE_URL || './') + 'fonts/tr/'
  const cache = {}
  const get = async file => {
    if (cache[file]) return cache[file]
    const bytes = new Uint8Array(await (await fetch(base + file)).arrayBuffer())
    const font = await pdfDoc.embedFont(bytes, { subset: true })
    const fk = fontkit.create(bytes)
    return (cache[file] = { font, has: cp => fk.hasGlyphForCodePoint(cp) })
  }
  return {
    async pick(st) {
      const fam = st.serif ? 'Serif' : 'Sans'
      const v = st.bold && st.italic ? 'BoldItalic' : st.bold ? 'Bold' : st.italic ? 'Italic' : 'Regular'
      return get(`Liberation${fam}-${v}.ttf`)
    },
    fallback: () => get('DejaVuSans.ttf'),
  }
}

function styleOf(name = '', family = '') {
  const n = name.replace(/^[A-Z]{6}\+/, '')
  return {
    serif: SANS.test(n) ? false : SERIF.test(n) ? true : !/sans/i.test(family),
    bold: /bold|black|heavy|semibold|demi|CMBX|CMB10|-B$|\.B$|BX\d/i.test(n),
    italic: /italic|oblique|CMTI|CMSL|-It|\bIt\b|Ital|CMMI(?!B)/i.test(n),
    math: MATH_FONT.test(n),
  }
}

/** Lines → paragraphs from the page's text items (PDF user space). */
function paragraphs(tc, fontInfo) {
  const items = []
  tc.items.forEach((it, idx) => {
    if (!it.str || it.str.trim() === '' && !it.width) return
    const t = it.transform
    if (Math.abs(t[1]) > 0.01 || Math.abs(t[2]) > 0.01 || t[0] <= 0 || t[3] <= 0) return // rotated / mirrored text stays as it is
    const size = Math.hypot(t[2], t[3])
    if (size < 3) return
    items.push({ idx, str: it.str, x: t[4], y: t[5], w: it.width, size, st: fontInfo(it.fontName) })
  })
  // lines: same baseline, close horizontally
  items.sort((a, b) => b.y - a.y || a.x - b.x)
  const lines = []
  for (const it of items) {
    const ln = lines.find(l => Math.abs(l.y - it.y) < 0.35 * Math.max(l.size, it.size) && it.x >= l.x1 - 0.5 * it.size && it.x - l.x1 < 1.0 * it.size && Math.abs(l.size - it.size) < 0.45 * l.size)
    if (ln) {
      const gap = it.x - ln.x1
      ln.text += (gap > 0.12 * it.size && !/\s$/.test(ln.text) && !/^\s/.test(it.str) ? ' ' : '') + it.str
      ln.parts.push(it); ln.x1 = Math.max(ln.x1, it.x + it.w)
      if (it.str.trim().length > 1) ln.size = Math.max(ln.size, it.size) // a sub/superscript never sets the size
    } else lines.push({ y: it.y, x0: it.x, x1: it.x + it.w, size: it.size, text: it.str, parts: [it] })
  }
  lines.sort((a, b) => b.y - a.y || a.x0 - b.x0)
  // table cells: short lines sharing a baseline with other short lines — never merged into paragraphs
  for (const ln of lines) ln.cell = ln.x1 - ln.x0 < 14 * ln.size && lines.some(o => o !== ln && Math.abs(o.y - ln.y) < 0.3 * ln.size && o.x1 - o.x0 < 14 * o.size)
  // right edge of the column a line belongs to (lines starting at about the same left margin)
  const colRight = ln => Math.max(...lines.filter(o => !o.cell && Math.abs(o.x0 - ln.x0) < 2.5 * ln.size && Math.abs(o.size - ln.size) < 0.15 * ln.size).map(o => o.x1))
  // paragraphs: next line below, same size, overlapping horizontally, normal line gap
  const paras = []
  for (const ln of lines) {
    const p = paras.find(p => {
      const last = p.lines[p.lines.length - 1]
      const step = last.y - ln.y
      const overlap = Math.min(p.x1, ln.x1) - Math.max(p.x0, ln.x0)
      return !p.closed && !ln.cell && !last.cell && step > 0.7 * ln.size && step < 1.75 * Math.max(ln.size, last.size) && Math.abs(last.size - ln.size) < 0.12 * last.size &&
        overlap > 0.35 * Math.min(p.x1 - p.x0, ln.x1 - ln.x0) && Math.abs(p.x0 - ln.x0) < 3 * ln.size && sameStyle(p, ln)
    })
    if (p) {
      const last = p.lines[p.lines.length - 1]
      // a short previous line ends the paragraph (the new line starts a new one)
      const ended = p.lines.length >= 2 ? last.x1 < p.x1 - 2.5 * ln.size
        : last.x1 < colRight(last) - 2 * ln.size && ln.x1 - ln.x0 < 0.6 * (last.x1 - last.x0) // a short one-line paragraph, then something else short (a table row…)
      if (ended) { p.closed = true; paras.push(newPara(ln)); continue }
      p.lines.push(ln); p.x0 = Math.min(p.x0, ln.x0); p.x1 = Math.max(p.x1, ln.x1)
    } else paras.push(newPara(ln))
  }
  return paras
}
const newPara = ln => ({ lines: [ln], x0: ln.x0, x1: ln.x1 })
const mainStyle = parts => {
  const n = { bold: 0, italic: 0, serif: 0, all: 0 }
  for (const it of parts) { if (it.st.math) continue; const c = it.str.length; n.all += c; if (it.st.bold) n.bold += c; if (it.st.italic) n.italic += c; if (it.st.serif) n.serif += c }
  return { bold: n.bold > n.all * 0.6, italic: n.italic > n.all * 0.6, serif: n.all ? n.serif >= n.all * 0.5 : true }
}
const sameStyle = (p, ln) => { const a = mainStyle(p.lines.flatMap(l => l.parts)), b = mainStyle(ln.parts); return a.bold === b.bold }

/** Text of a paragraph for the AI: de-hyphenated; formula pieces become ⟦N⟧. */
function paraText(p) {
  const math = []
  let text = ''
  p.lines.forEach((ln, li) => {
    let s = ''
    let prev = null
    for (const it of ln.parts) {
      const gap = prev ? it.x - (prev.x + prev.w) : 0
      const sp = prev && gap > 0.12 * it.size && !/\s$/.test(s) && !/^\s/.test(it.str) ? ' ' : ''
      if (it.st.math && it.str.trim()) {
        const lastTok = /⟦(\d+)⟧$/.exec(s)
        if (lastTok && !sp) math[+lastTok[1] - 1] += it.str // glue adjacent formula pieces
        else { math.push(it.str); s += sp + `⟦${math.length}⟧` }
      } else s += sp + it.str
      prev = it
    }
    s = s.trim()
    if (li && /\p{Ll}-$/u.test(text) && /^\p{Ll}/u.test(s)) text = text.slice(0, -1) + s
    else text += (li ? ' ' : '') + s
  })
  return { text: text.replace(/\s+/g, ' ').trim(), math }
}

function worthTranslating(p, text, bodySize, mathChars, allChars) {
  const words = text.replace(/⟦\d+⟧/g, ' ').match(/\p{L}{2,}/gu) || []
  if (!words.length) return false
  if (mathChars > 0.3 * allChars) return false // an equation
  const letters = (text.match(/\p{L}/gu) || []).length
  if (letters < 0.45 * text.replace(/\s/g, '').length) return false // mostly numbers / symbols (tables, data)
  const size = p.lines[0].size
  const stop = words.filter(w => STOP.has(w.toLowerCase())).length
  if (words.length >= 5) return stop >= 1 || words.length >= 12 // a sentence (with English function words)
  // short pieces: headings and captions yes; small labels inside figures no
  if (size < 0.85 * bodySize) return words.length >= 3 && stop >= 1
  return words.some(w => w.length >= 4) && (size >= 1.05 * bodySize || p.lines.length === 1)
}

function sampleColors(ctx, vp, rect) {
  const T = vp.transform, pt = (x, y) => [T[0] * x + T[2] * y + T[4], T[1] * x + T[3] * y + T[5]]
  const [a, b] = pt(rect[0], rect[1]), [c, d] = pt(rect[2], rect[3])
  const x = Math.max(0, Math.floor(Math.min(a, c))), y = Math.max(0, Math.floor(Math.min(b, d)))
  const w = Math.min(ctx.canvas.width - x, Math.ceil(Math.abs(c - a))), h = Math.min(ctx.canvas.height - y, Math.ceil(Math.abs(d - b)))
  if (w < 2 || h < 2) return null
  const px = ctx.getImageData(x, y, w, h).data
  const hist = new Map()
  const n = px.length / 4
  const stepPx = Math.max(1, Math.floor(n / 40000))
  let count = 0
  for (let i = 0; i < n; i += stepPx) {
    const k = ((px[i * 4] >> 4) << 8) | ((px[i * 4 + 1] >> 4) << 4) | (px[i * 4 + 2] >> 4)
    hist.set(k, (hist.get(k) || 0) + 1); count++
  }
  let bgK = 0, best = 0
  for (const [k, v] of hist) if (v > best) { best = v; bgK = k }
  // exact average of the background bucket
  let br = 0, bgc = 0, bb = 0, bn = 0, tr = 0, tg = 0, tb = 0, tn = 0
  for (let i = 0; i < n; i += stepPx) {
    const r = px[i * 4], g = px[i * 4 + 1], bl = px[i * 4 + 2]
    const k = ((r >> 4) << 8) | ((g >> 4) << 4) | (bl >> 4)
    if (k === bgK) { br += r; bgc += g; bb += bl; bn++ }
  }
  const bg = [br / bn, bgc / bn, bb / bn]
  const lum = c => 0.299 * c[0] + 0.587 * c[1] + 0.114 * c[2]
  // text colour: the pixels furthest from the background
  const far = []
  for (let i = 0; i < n; i += stepPx) {
    const r = px[i * 4], g = px[i * 4 + 1], bl = px[i * 4 + 2]
    const dd = Math.abs(r - bg[0]) + Math.abs(g - bg[1]) + Math.abs(bl - bg[2])
    if (dd > 180) far.push([dd, r, g, bl])
  }
  // the dominant colour direction away from the background (stray pixels of a neighbour don't win), then its strongest pixels
  const dirKey = f => [1, 2, 3].map(j => Math.round((f[j] - bg[j - 1]) / f[0] * 6)).join(',')
  const dirs = new Map()
  for (const f of far) { const k = dirKey(f); dirs.set(k, (dirs.get(k) || 0) + 1) }
  let domK = null, domN = 0
  for (const [k, v] of dirs) if (v > domN) { domN = v; domK = k }
  const mine = far.filter(f => dirKey(f) === domK).sort((p, q) => q[0] - p[0])
  for (const f of mine.slice(0, Math.max(3, Math.floor(mine.length * 0.25)))) { tr += f[1]; tg += f[2]; tb += f[3]; tn++ }
  let fg = tn ? [tr / tn, tg / tn, tb / tn] : (lum(bg) > 128 ? [0, 0, 0] : [255, 255, 255])
  if (Math.max(...fg) - Math.min(...fg) < 16 && lum(fg) < 70) fg = [0, 0, 0] // (anti-aliased) black is black
  // share of pixels that are background or text-like: a busy background (photo, gradient, chart) → leave alone
  let plain = 0
  for (let i = 0; i < n; i += stepPx) {
    const r = px[i * 4], g = px[i * 4 + 1], bl = px[i * 4 + 2]
    const dBg = Math.abs(r - bg[0]) + Math.abs(g - bg[1]) + Math.abs(bl - bg[2])
    // anti-aliased text lies on the line between background and text colour
    const t = (lum([r, g, bl]) - lum(bg)) / ((lum(fg) - lum(bg)) || 1)
    const onLine = t > -0.1 && t < 1.15 && [0, 1, 2].every(j => Math.abs(bg[j] + t * (fg[j] - bg[j]) - [r, g, bl][j]) < 40)
    if (dBg < 24 || onLine) plain++
  }
  return { bg, fg, plain: plain / count, bgShare: best / count }
}

/** Break text into lines that fit width w at font size s. Tokens: words (with their font). */
async function layout(words, w, s, measure) {
  const lines = []
  let cur = [], cw = 0
  const space = measure(' ', s)
  for (const wd of words) {
    const ww = measure(wd, s)
    if (cur.length && cw + space + ww > w) { lines.push({ words: cur, width: cw }); cur = []; cw = 0 }
    cw += (cur.length ? space : 0) + ww
    cur.push(wd)
  }
  if (cur.length) lines.push({ words: cur, width: cw })
  return lines
}

/**
 * Make the translated PDF.
 * bytes: the original PDF. opts: { target, from, to (1-based, inclusive), signal, onStatus(text), onProgress(fraction) }
 * → { bytes, hidden: { [pageIndex]: { n, rects } }, translated: number of paragraphs }
 */
export async function translatePdf(bytes, { target = 'Turkish', from = 1, to = Infinity, signal, onStatus, onProgress } = {}) {
  const { PDFDocument, rgb } = await import('pdf-lib')
  const task = pdfjs.getDocument({ data: bytes.slice(), isEvalSupported: false, fontExtraProperties: true })
  const src = await task.promise
  to = Math.min(to, src.numPages); from = Math.max(1, from)
  const out = await PDFDocument.load(bytes, { ignoreEncryption: true, updateMetadata: false })
  const fonts = await loadFonts(out)
  const hidden = {}
  let translated = 0
  const CH = 6 // pages analysed and translated together
  for (let start = from; start <= to; start += CH) {
    if (signal?.aborted) throw new Cancelled()
    const end = Math.min(to, start + CH - 1)
    onStatus?.(`Reading pages ${start}–${end} of ${to}…`)
    const work = [] // { pageIndex, para, text, math, colors, st }
    for (let n = start; n <= end; n++) {
      const page = await src.getPage(n)
      const vp = page.getViewport({ scale: SAMPLE_SCALE })
      const canvas = document.createElement('canvas')
      canvas.width = Math.ceil(vp.width); canvas.height = Math.ceil(vp.height)
      const ctx = canvas.getContext('2d', { willReadFrequently: true })
      await page.render({ canvasContext: ctx, viewport: vp, canvas }).promise
      const tc = await page.getTextContent()
      const fontInfo = id => {
        let f = null
        try { f = page.commonObjs.has(id) ? page.commonObjs.get(id) : null } catch {}
        const st = styleOf(f?.name || '', f?.fallbackName || tc.styles?.[id]?.fontFamily || '')
        if (f?.bold || f?.black) st.bold = true
        if (f?.italic && !st.math) st.italic = true
        return st
      }
      const gfx = await graphicBoxes(page)
      const paras = paragraphs(tc, fontInfo)
      // body size = the size carrying the most characters
      const sz = new Map()
      for (const p of paras) for (const l of p.lines) { const k = Math.round(l.size * 2) / 2; sz.set(k, (sz.get(k) || 0) + l.text.length) }
      const bodySize = [...sz.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] || 10
      const body = paras.flatMap(p => p.lines).filter(l => l.size >= bodySize * 0.95 && !l.cell)
      const area = body.length ? [Math.min(...body.map(l => l.x0)), Math.max(...body.map(l => l.x1))] : null
      for (const p of paras) {
        const parts = p.lines.flatMap(l => l.parts)
        const all = parts.reduce((a, it) => a + it.str.length, 0)
        const mathC = parts.reduce((a, it) => a + (it.st.math ? it.str.length : 0), 0)
        const { text, math } = paraText(p)
        if (!worthTranslating(p, text, bodySize, mathC, all)) continue
        const size = median(p.lines.map(l => l.size))
        const top = p.lines[0].y + 0.80 * size, bottom = p.lines[p.lines.length - 1].y - 0.24 * size
        const rect = [p.x0 - 0.5, bottom, p.x1 + 0.5, top]
        const st = mainStyle(parts)
        const nWords = (text.match(/\p{L}{2,}/gu) || []).length
        if (nWords < 6 && !st.bold && size <= 1.08 * bodySize && isFigureLabel(gfx, rect, size)) continue // graphics stay untouched
        const colors = sampleColors(ctx, vp, rect)
        if (!colors || colors.plain < 0.85 || colors.bgShare < 0.45) continue // text over a picture / chart: leave it
        const below = freeBelow(paras, gfx, p, rect)
        work.push({ n, p, text, math, size, rect, below, colors, st, area, idx: parts.map(it => it.idx), nItems: tc.items.length })
      }
      canvas.width = canvas.height = 0
      page.cleanup()
    }
    if (!work.length) { onProgress?.((end - from + 1) / (to - from + 1)); continue }
    onStatus?.(`Translating pages ${start}–${end} of ${to}…`)
    const done0 = (start - from) / (to - from + 1), span = (end - start + 1) / (to - from + 1)
    const res = await translateSegments(work.map(w => w.text), { target, signal, onProgress: (d, t) => onProgress?.(done0 + span * 0.9 * d / t) })
    onStatus?.(`Writing pages ${start}–${end}…`)
    for (let k = 0; k < work.length; k++) {
      const w = work[k]
      let tr = res[k]
      if (!tr || tr === w.text) continue
      tr = tr.replace(/⟦(\d+)⟧/g, (m, i) => w.math[+i - 1] ?? '').replace(/\s+/g, ' ').trim()
      const page = out.getPage(w.n - 1)
      await drawParagraph(page, w, tr, fonts, rgb)
      const hp = (hidden[w.n - 1] ||= { n: w.nItems, rects: [] })
      hp.rects.push(w.rect.map(v => Math.round(v * 10) / 10))
      translated++
    }
    onProgress?.(done0 + span)
  }
  await task.destroy?.()
  out.setProducer('Marginalia — translated layout-preserving copy')
  onStatus?.('Saving the PDF…')
  return { bytes: await out.save(), hidden, translated }
}

/** Boxes (PDF user space) of everything drawn that is not text: paths, images, form objects. */
async function graphicBoxes(page) {
  const O = pdfjs.OPS, boxes = []
  let ol
  try { ol = await page.getOperatorList() } catch { return boxes }
  const view = page.view, pageArea = (view[2] - view[0]) * (view[3] - view[1])
  const mul = (m, n) => [m[0] * n[0] + m[2] * n[1], m[1] * n[0] + m[3] * n[1], m[0] * n[2] + m[2] * n[3], m[1] * n[2] + m[3] * n[3], m[0] * n[4] + m[2] * n[5] + m[4], m[1] * n[4] + m[3] * n[5] + m[5]]
  const box = (m, x0, y0, x1, y1) => {
    const pts = [[x0, y0], [x1, y0], [x0, y1], [x1, y1]].map(([x, y]) => [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]])
    const xs = pts.map(p => p[0]), ys = pts.map(p => p[1])
    return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)]
  }
  let ctm = [1, 0, 0, 1, 0, 0]
  const stack = []
  for (let i = 0; i < ol.fnArray.length; i++) {
    const fn = ol.fnArray[i], a = ol.argsArray[i]
    if (fn === O.save) stack.push(ctm)
    else if (fn === O.restore) ctm = stack.pop() || ctm
    else if (fn === O.transform) ctm = mul(ctm, a)
    else if (fn === O.paintFormXObjectBegin) { stack.push(ctm); if (a?.[0]) ctm = mul(ctm, a[0]) }
    else if (fn === O.paintFormXObjectEnd) ctm = stack.pop() || ctm
    else if (fn === O.constructPath) {
      const mm = a?.[2]
      if (mm && isFinite(mm[0])) boxes.push({ b: box(ctm, mm[0], mm[1], mm[2], mm[3]), img: false })
    } else if (fn === O.paintImageXObject || fn === O.paintInlineImageXObject || fn === O.paintImageMaskXObject || fn === O.paintImageXObjectRepeat) boxes.push({ b: box(ctm, 0, 0, 1, 1), img: true })
  }
  // a page-sized background is not a figure
  return boxes.filter(x => (x.b[2] - x.b[0]) * (x.b[3] - x.b[1]) < 0.4 * pageArea)
}
/** Empty space under a paragraph (to the next text line or drawing in its columns). */
function freeBelow(paras, gfx, p, rect) {
  let best = rect[1] - 36 // bottom margin
  for (const q of paras) {
    if (q === p) continue
    for (const l of q.lines) {
      const top = l.y + 0.8 * l.size
      if (top <= rect[1] + 0.5 && l.x1 > p.x0 && l.x0 < p.x1) best = Math.max(best, top)
    }
  }
  for (const { b } of gfx) if (b[3] <= rect[1] + 0.5 && b[2] > p.x0 && b[0] < p.x1) best = Math.max(best, b[3])
  return Math.max(0, rect[1] - best)
}
/** A short phrase sitting among drawings (axis labels, labels in a diagram) or on a picture. */
function isFigureLabel(gfx, rect, size) {
  const R = 5 * size
  let near = 0
  for (const { b, img } of gfx) {
    if (img && b[0] <= rect[0] + 1 && b[2] >= rect[2] - 1 && b[1] <= rect[1] + 1 && b[3] >= rect[3] - 1) return true
    if (b[2] >= rect[0] - R && b[0] <= rect[2] + R && b[3] >= rect[1] - R && b[1] <= rect[3] + R) near++
  }
  return near >= 3
}

const median = a => { const s = a.slice().sort((x, y) => x - y); return s[Math.floor(s.length / 2)] }

async function drawParagraph(page, w, text, fonts, rgb) {
  const { p, size, rect, colors, st } = w
  const main = await fonts.pick(st)
  const fb = await fonts.fallback()
  const fontOf = word => [...word].every(ch => main.has(ch.codePointAt(0))) ? main.font : fb.font
  const measure = (word, s) => { try { return fontOf(word).widthOfTextAtSize(word, s) } catch { return word.length * s * 0.5 } }
  const n = p.lines.length
  let W = Math.max(p.x1 - p.x0, size * 2), cx = null
  // a one-line heading or sentence may use the whole text width (centred ones stay centred) instead of shrinking
  if (n === 1 && !p.lines[0].cell && w.area) {
    const lc = (p.x0 + p.x1) / 2, ac = (w.area[0] + w.area[1]) / 2
    if (Math.abs(lc - ac) < 1.5 * size && p.x0 - w.area[0] > 2 * size) { W = w.area[1] - w.area[0]; cx = lc }
    else W = Math.max(W, w.area[1] - p.x0)
  }
  const lh0 = n > 1 ? (p.lines[0].y - p.lines[n - 1].y) / (n - 1) : size * 1.2
  const availH = rect[3] - rect[1]
  const words = text.split(' ').filter(Boolean)
  // the biggest size and line height that fit: first the original box, then the free space below it, then smaller
  const maxH = availH + Math.max(0, (w.below ?? 0) - 0.35 * size)
  let s = size, lh = lh0, lines
  const height = () => (lines.length - 1) * lh + s * 1.04
  const tryFit = async (fmin, H, oneLine) => {
    for (let f = 1; f >= fmin - 1e-9; f -= 0.02) {
      s = size * f; lh = Math.max(lh0 * f, s * 1.05)
      lines = await layout(words, W, s, measure)
      if (oneLine && lines.length > 1) continue
      if (height() <= H + 0.2 * lh) return true
    }
    return false
  }
  const ok = (n === 1 && await tryFit(0.8, availH, true)) || await tryFit(0.8, availH) || await tryFit(0.8, maxH) || await tryFit(0.6, availH) || await tryFit(0.6, maxH) || await tryFit(0.45, maxH)
  if (!ok) lh = Math.max(s * 1.0, (maxH - s) / Math.max(1, lines.length - 1)) // still too tall: tighten the leading
  // cover the English with the paragraph's own background
  const pad = 0.12 * size
  const [br, bgc, bb] = colors.bg.map(v => v / 255)
  page.drawRectangle({ x: rect[0] - pad, y: rect[1] - pad, width: rect[2] - rect[0] + 2 * pad, height: rect[3] - rect[1] + 2 * pad, color: rgb(br, bgc, bb), borderWidth: 0 })
  const color = rgb(...colors.fg.map(v => Math.min(1, Math.max(0, v / 255))))
  // alignment from the original lines
  const rights = p.lines.slice(0, -1).map(l => l.x1)
  const justify = n >= 2 && rights.every(r => Math.abs(r - p.x1) < 0.6 * size)
  const c0 = (p.x0 + p.x1) / 2
  const centered = n >= 1 && p.lines.every(l => Math.abs((l.x0 + l.x1) / 2 - c0) < 0.5 * size) && !justify && p.lines.some(l => l.x0 - p.x0 > 1.5 * size || n === 1) && n > 1
  const indent = n >= 2 && p.lines[0].x0 - p.lines[1].x0 > 0.6 * size ? p.lines[0].x0 - p.lines[1].x0 : 0
  let y = p.lines[0].y + 0.80 * size - 0.80 * s
  lines.forEach((ln, i) => {
    const last = i === lines.length - 1
    let x = p.x0 + (i === 0 ? indent : 0)
    const width = W - (i === 0 ? indent : 0)
    const space = measure(' ', s)
    let gap = space
    if (justify && !last && ln.words.length > 1) { const g = space + (width - ln.width) / (ln.words.length - 1); if (g < space * 3.2) gap = g }
    if (centered) x = c0 - ln.width / 2
    if (cx != null) x = cx - ln.width / 2
    if (gap === space) {
      // words that share a font are drawn as one run (fewer operations, natural spacing)
      const runs = []
      for (const wd of ln.words) { const f = fontOf(wd); const r = runs[runs.length - 1]; if (r && r.f === f) r.t += ' ' + wd; else runs.push({ f, t: wd }) }
      for (const r of runs) { page.drawText(r.t, { x, y, size: s, font: r.f, color }); x += measure(r.t, s) + space }
    } else {
      for (const wd of ln.words) { page.drawText(wd, { x, y, size: s, font: fontOf(wd), color }); x += measure(wd, s) + gap }
    }
    y -= lh
  })
}
