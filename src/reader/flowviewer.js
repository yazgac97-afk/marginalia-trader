// Reflowable/fixed-layout e-book viewer built on foliate-js
// (EPUB, MOBI, AZW, AZW3/KF8, FB2, FBZ, CBZ + our HTML-based books)
import '../lib/foliate/view.js'
import { Overlayer } from '../lib/foliate/overlayer.js'
import { Emitter, rectInPolygon, bboxOf, intersects, canvasToDataURL } from './emitter.js'
import { THEMES, DARK_THEMES } from '../settings.js'
import { FootnoteHandler } from '../lib/foliate/footnotes.js'

const COLORS = { yellow: '#f5c400', green: '#3cb371', blue: '#4a90e2', pink: '#ec4899', purple: '#9b59b6' }

// Spectral (OFL) — the serif Substack posts use by default; bundled so it works offline
import sp400 from '@fontsource/spectral/files/spectral-latin-400-normal.woff2?url'
import sp400i from '@fontsource/spectral/files/spectral-latin-400-italic.woff2?url'
import sp700 from '@fontsource/spectral/files/spectral-latin-700-normal.woff2?url'
import sp700i from '@fontsource/spectral/files/spectral-latin-700-italic.woff2?url'
import spx400 from '@fontsource/spectral/files/spectral-latin-ext-400-normal.woff2?url'
import spx400i from '@fontsource/spectral/files/spectral-latin-ext-400-italic.woff2?url'
import spx700 from '@fontsource/spectral/files/spectral-latin-ext-700-normal.woff2?url'
import spx700i from '@fontsource/spectral/files/spectral-latin-ext-700-italic.woff2?url'
const R_LATIN = 'U+0000-00FF,U+0131,U+0152-0153,U+02BB-02BC,U+02C6,U+02DA,U+02DC,U+0304,U+0308,U+0329,U+2000-206F,U+20AC,U+2122,U+2191,U+2193,U+2212,U+2215,U+FEFF,U+FFFD'
const R_EXT = 'U+0100-02BA,U+02BD-02C5,U+02C7-02CC,U+02CE-02D7,U+02DD-02FF,U+0304,U+0308,U+0329,U+1D00-1DBF,U+1E00-1E9F,U+1EF2-1EFF,U+2020,U+20A0-20AB,U+20AD-20C0,U+2113,U+2C60-2C7F,U+A720-A7FF'
const abs = u => new URL(u, location.href).href
const SPECTRAL_FACES = [[sp400, 400, 'normal', R_LATIN], [sp400i, 400, 'italic', R_LATIN], [sp700, 700, 'normal', R_LATIN], [sp700i, 700, 'italic', R_LATIN],
  [spx400, 400, 'normal', R_EXT], [spx400i, 400, 'italic', R_EXT], [spx700, 700, 'normal', R_EXT], [spx700i, 700, 'italic', R_EXT]]
  .map(([u, w, s, r]) => `@font-face{font-family:'Spectral';font-style:${s};font-weight:${w};font-display:swap;src:url('${abs(u)}') format('woff2');unicode-range:${r}}`).join('\n')

const FONTS = {
  publisher: null,
  spectral: "'Spectral', 'Iowan Old Style', Georgia, 'Times New Roman', serif",
  serif: "'Literata', 'Iowan Old Style', 'Palatino Linotype', Palatino, Georgia, 'Times New Roman', serif",
  sans: "'Inter', 'Segoe UI', Roboto, 'Helvetica Neue', Arial, sans-serif",
  mono: "'JetBrains Mono', Consolas, 'Courier New', monospace",
}

export class FlowViewer extends Emitter {
  kind = 'flow'
  toc = []
  view; book
  #container; #highlights = new Map(); #lastSel = null; #theme = 'sepia'; #typo = {}

  constructor(container) {
    super()
    this.#container = container
    this.view = document.createElement('foliate-view')
    this.view.className = 'flow-view'
    container.append(this.view)
  }
  get element() { return this.view }

  async open(bookOrFile, location) {
    const view = this.view
    await view.open(bookOrFile)
    this.book = view.book
    this.book.transformTarget?.addEventListener('data', ({ detail }) => {
      detail.data = Promise.resolve(detail.data).catch(() => '')
    })
    const conv = items => (items || []).map(it => ({ label: it.label, target: it.href, subitems: it.subitems?.length ? conv(it.subitems) : null }))
    this.toc = conv(this.book.toc)

    view.addEventListener('relocate', e => {
      const d = e.detail
      this.emit('relocate', {
        fraction: d.fraction ?? 0,
        location: { cfi: d.cfi, fraction: d.fraction },
        label: d.location ? `Loc ${d.location.current + 1} of ${d.location.total}` + (d.pageItem ? ` · p. ${d.pageItem.label}` : '') : `${Math.round((d.fraction ?? 0) * 100)}%`,
        section: d.tocItem?.label || '',
      })
    })
    view.addEventListener('load', e => this.#onLoad(e.detail))
    view.addEventListener('create-overlay', e => {
      for (const q of this.#highlights.values()) if (q.anchor?.cfi) view.addAnnotation({ value: q.anchor.cfi }).catch(() => {})
    })
    view.addEventListener('draw-annotation', e => {
      const { draw, annotation } = e.detail
      const q = [...this.#highlights.values()].find(x => x.anchor?.cfi === annotation.value)
      const base = q?.style === 'underline' ? Overlayer.underline : Overlayer.highlight
      const opts = q?.style === 'underline' ? { color: COLORS[q?.color] || COLORS.blue, width: 2.5 } : { color: COLORS[q?.color] || COLORS.yellow }
      if (!q?.note?.trim()) return draw(base, opts)
      // margin note: the highlight plus a small note marker at the end of the line, note text as tooltip
      draw((rects, o) => {
        const ns = 'http://www.w3.org/2000/svg'
        const g = document.createElementNS(ns, 'g')
        g.append(base(rects, o))
        const last = rects[rects.length - 1]
        if (last) {
          const m = document.createElementNS(ns, 'g')
          const c = document.createElementNS(ns, 'circle')
          c.setAttribute('cx', last.left + last.width + 9); c.setAttribute('cy', last.top + Math.min(9, last.height / 2)); c.setAttribute('r', 7)
          c.setAttribute('fill', '#4f7cff')
          const t = document.createElementNS(ns, 'text')
          t.setAttribute('x', last.left + last.width + 9); t.setAttribute('y', last.top + Math.min(9, last.height / 2) + 3.5)
          t.setAttribute('text-anchor', 'middle'); t.setAttribute('font-size', '9'); t.setAttribute('fill', '#fff'); t.textContent = '✎'
          const ttl = document.createElementNS(ns, 'title'); ttl.textContent = q.note
          m.append(ttl, c, t)
          g.append(m)
        }
        return g
      }, opts)
    })
    view.addEventListener('show-annotation', e => {
      const q = [...this.#highlights.values()].find(x => x.anchor?.cfi === e.detail.value)
      if (q) this.emit('highlight-click', q)
    })
    view.addEventListener('external-link', e => { e.preventDefault(); window.open(e.detail.a.href, '_blank') })
    // footnote / endnote popups
    const fh = new FootnoteHandler()
    fh.addEventListener('before-render', e => {
      const fv = e.detail.view
      this.#showFootnote({ view: fv, href: null, type: null })
      fv.renderer.setAttribute('flow', 'scrolled'); fv.renderer.setAttribute('margin', '12px'); fv.renderer.setAttribute('gap', '5%')
      fv.renderer.setStyles?.(this.#css())
    })
    fh.addEventListener('render', e => {
      const { href, type } = e.detail
      const pop = document.querySelector('.footnote-pop')
      if (!pop) return
      pop.querySelector('.fn-head b').textContent = type === 'endnote' ? 'Endnote' : type === 'definition' ? 'Definition' : type === 'biblioentry' ? 'Reference' : 'Note'
      pop._href = href
      pop.classList.add('ready')
    })
    view.addEventListener('link', e => fh.handle(this.book, e)?.catch(err => console.warn('footnote', err)))

    this.#applyLayout()
    this.#applyStyles()
    const fixed = view.isFixedLayout
    await view.init({ lastLocation: location?.cfi || null, showTextStart: !location?.cfi })
    if (!location?.cfi && location?.fraction) await view.goToFraction(location.fraction)
    const m = this.book.metadata || {}
    const fmt = x => typeof x === 'string' ? x : x ? (Array.isArray(x) ? x.map(fmt).join(', ') : (x.name ? fmt(x.name) : Object.values(x)[0])) : ''
    return { title: fmt(m.title), author: fmt(m.author), fixed }
  }

  async getCover() {
    try { return await this.book.getCover?.() } catch { return null }
  }

  #onLoad({ doc, index }) {
    const sel = () => {
      if (this.#pick) return // 8.15: the first word of a range is only marked, it is not a selection yet
      clearTimeout(this._selT)
      this._selT = setTimeout(() => {
        const s = doc.getSelection()
        if (!s || s.isCollapsed || !s.toString().trim()) { if (this.#lastSel?.doc === doc) { this.#lastSel = null; this.emit('selection', null) } return }
        const range = s.getRangeAt(0)
        const cfi = this.view.getCFI(index, range)
        const fr = doc.defaultView.frameElement.getBoundingClientRect()
        const r = range.getBoundingClientRect()
        const rect = { left: fr.left + r.left, top: fr.top + r.top, right: fr.left + r.right, bottom: fr.top + r.bottom, width: r.width, height: r.height }
        this.#lastSel = { doc }
        const block = range.startContainer.parentElement?.closest?.('p,li,blockquote,td,dd,h1,h2,h3,div') || range.startContainer.parentElement
        this.emit('selection', { text: s.toString().replace(/\s+/g, ' ').trim(), anchor: { cfi, index }, rect, context: (block?.textContent || '').replace(/\s+/g, ' ').slice(0, 1500) })
      }, 250)
    }
    doc.addEventListener('click', e => this.#pickClick(e, doc), true)
    doc.addEventListener('selectionchange', sel)
    this.emit('doc', { doc, offset: () => doc.defaultView?.frameElement?.getBoundingClientRect() })
    doc.addEventListener('keydown', e => this.emit('keydown', e))
    // tap zones (delayed so double-click word selection doesn't count as a tap)
    let tapT = null
    doc.addEventListener('click', e => {
      if (e.defaultPrevented || e.target.closest?.('a') || e.detail > 1) { clearTimeout(tapT); return }
      const fr = doc.defaultView.frameElement.getBoundingClientRect()
      const x = fr.left + e.clientX, y = fr.top + e.clientY
      clearTimeout(tapT)
      tapT = setTimeout(() => { if (doc.getSelection().isCollapsed) this.emit('tap', { x, y }) }, 300)
    })
    doc.addEventListener('dblclick', () => { clearTimeout(tapT); setTimeout(sel, 10) })
  }

  // ---------- 8.15: from here to there ----------
  #pick = null
  /** Same as in the PDF viewer: first word, last word. Both must be in the same chapter (each chapter is its own document). */
  pickRange(on = {}) { this.cancelPick(); this.clearSelection?.(); this.#pick = { on, from: null } }
  get picking() { return !!this.#pick }
  cancelPick() { const st = this.#pick; if (!st) return; this.#pick = null; st.from?.doc.getSelection()?.removeAllRanges(); st.on.cancel?.() }
  #pickClick(e, doc) {
    const st = this.#pick; if (!st || e.button) return
    e.preventDefault(); e.stopImmediatePropagation()
    const c = doc.caretRangeFromPoint?.(e.clientX, e.clientY) ?? (() => { const q = doc.caretPositionFromPoint?.(e.clientX, e.clientY); if (!q) return null; const r = doc.createRange(); r.setStart(q.offsetNode, q.offset); return r })()
    const n = c?.startContainer, s = n?.nodeType === 3 ? n.data : ''
    if (!s.trim()) return st.on.miss?.()
    let a = Math.min(c.startOffset, s.length - 1), b
    while (a > 0 && /\s/.test(s[a])) a--
    b = a + 1
    while (a > 0 && !/\s/.test(s[a - 1])) a--
    while (b < s.length && !/\s/.test(s[b])) b++
    const word = doc.createRange(); word.setStart(n, a); word.setEnd(n, b)
    const sel = doc.getSelection()
    if (!st.from) { st.from = { doc, word }; sel.removeAllRanges(); sel.addRange(word); return st.on.from?.() }
    if (st.from.doc !== doc) return st.on.miss?.('In this kind of book both words must be in the same chapter')
    const f = st.from.word, first = f.compareBoundaryPoints(Range.START_TO_START, word) <= 0 ? f : word, last = f.compareBoundaryPoints(Range.END_TO_END, word) >= 0 ? f : word
    const r = doc.createRange(); r.setStart(first.startContainer, first.startOffset); r.setEnd(last.endContainer, last.endOffset)
    this.#pick = null; sel.removeAllRanges(); sel.addRange(r)
    st.on.done?.({ text: r.toString(), rects: [] })
  }

  // ---------- navigation ----------
  next() { return this.view.next() }
  prev() { return this.view.prev() }
  goTo(target) { return this.view.goTo(target) }
  goToFraction(f) { return this.view.goToFraction(f) }
  goToAnchor(a) { if (a?.cfi) return this.view.goTo(a.cfi); if (a?.section != null) return this.view.goTo(a.section); if (a?.fraction != null) return this.view.goToFraction(a.fraction) }
  #index() { return this.view.renderer?.getContents?.()[0]?.index ?? 0 }
  ttsNext() { const before = this.view.lastLocation?.fraction; this.view.next(); return before < 0.9999 }
  goToCitation(kind, n) { if (kind === '§') this.view.goTo(n - 1) }
  goToPage(n) { const pl = this.book.pageList; if (pl?.length) { const it = pl.find(p => p.label === String(n)); if (it) return this.view.goTo(it.href) } }
  pageKey() { return `${this.#index()}:${Math.round((this.view.lastLocation?.fraction ?? 0) * 2000)}` }
  sectionKey() { return 's' + this.#index() }
  isSameSpot(a) { const f = this.view.lastLocation?.fraction; return a?.fraction != null && f != null && Math.abs(a.fraction - f) < 0.0015 }
  location() { return { cfi: this.view.lastLocation?.cfi, fraction: this.view.lastLocation?.fraction } }
  currentAnchor() { return { cfi: this.view.lastLocation?.cfi, fraction: this.view.lastLocation?.fraction } }

  // ---------- text ----------
  async getPageText() {
    const range = this.view.lastLocation?.range
    let text = range ? range.toString() : ''
    const idx = this.#index()
    return { title: this.view.lastLocation?.tocItem?.label || 'Current page', text: `[§${idx + 1}]\n` + text.replace(/\n{3,}/g, '\n\n').trim() }
  }
  #docText(doc) {
    const body = doc.body || doc.documentElement
    if (!body) return ''
    // innerText is unavailable on detached docs; use a walker that respects blocks
    const blocks = 'P,DIV,H1,H2,H3,H4,H5,H6,LI,BLOCKQUOTE,PRE,TR,SECTION,ARTICLE,BR,DT,DD,FIGCAPTION'
    let out = ''
    const walk = n => {
      for (const c of n.childNodes) {
        if (c.nodeType === 3) out += c.nodeValue
        else if (c.nodeType === 1) {
          const tag = c.tagName.toUpperCase()
          if (tag === 'SCRIPT' || tag === 'STYLE') continue
          const blk = blocks.includes(tag)
          if (blk) out += '\n'
          walk(c)
          if (blk) out += '\n'
        }
      }
    }
    walk(body)
    return out.replace(/[ \t ]+/g, ' ').replace(/\n\s*\n\s*/g, '\n\n').trim()
  }
  async getSectionInfo() {
    const loc = this.view.lastLocation
    const index = this.#index()
    const doc = await this.book.sections[index].createDocument()
    let text = `[§${index + 1}]\n` + this.#docText(doc)
    // tiny sections (title pages) → include following sections up to a size
    let i = index
    while (text.length < 1500 && ++i < this.book.sections.length && i < index + 4) {
      const d = await this.book.sections[i].createDocument?.()
      if (d) text += `\n\n[§${i + 1}]\n` + this.#docText(d)
    }
    return { title: loc?.tocItem?.label || `Section ${index + 1}`, text }
  }
  // ---------- parts (section picker) ----------
  listParts() {
    const titles = new Map()
    const walk = (items, depth) => {
      for (const it of items || []) {
        let r = null
        try { r = this.view.resolveNavigation(it.href) } catch {}
        if (r?.index != null && !titles.has(r.index)) titles.set(r.index, { title: it.label?.trim(), depth })
        walk(it.subitems, depth + 1)
      }
    }
    walk(this.book.toc, 0)
    const out = []
    let last = null, part = 1
    this.book.sections.forEach((s, i) => {
      if (!s.createDocument || s.linear === 'no') return
      const t = titles.get(i)
      if (t?.title) { last = t.title; part = 1 }
      out.push({ id: 's' + i, index: i, title: t?.title || (last ? `${last} (part ${++part})` : `Section ${i + 1}`), depth: t?.depth ?? 0, size: s.size || 0 })
    })
    return { kind: 'flow', current: this.#index(), sections: out }
  }
  async sectionsText(indices, onProgress) {
    const parts = []
    let k = 0
    for (const i of indices) {
      try {
        const doc = await this.book.sections[i].createDocument()
        parts.push(`[§${i + 1}]\n` + this.#docText(doc))
      } catch {}
      if (++k % 5 === 0) onProgress?.(`Reading sections… ${k}/${indices.length}`)
    }
    return parts.join('\n\n')
  }

  async *iterateText() {
    const sections = this.book.sections
    for (let i = 0; i < sections.length; i++) {
      if (!sections[i].createDocument || sections[i].linear === 'no') continue
      try {
        const doc = await sections[i].createDocument()
        const text = this.#docText(doc)
        if (text) yield { label: `§${i + 1}`, text }
      } catch {}
    }
  }

  // ---------- search ----------
  async search(query, onResult, signal) {
    for await (const r of this.view.search({ query })) {
      if (signal?.aborted) return
      if (r === 'done') { onResult({ progress: 1, done: true }); return }
      if (r.progress != null) onResult({ progress: r.progress })
      if (r.subitems) for (const s of r.subitems) {
        const ex = s.excerpt
        onResult({ label: r.label, excerpt: `${ex.pre}${ex.match}${ex.post}`, pre: ex.pre, match: ex.match, post: ex.post, target: s.cfi })
      }
    }
  }
  clearSearch() { this.view.clearSearch() }

  // ---------- highlights ----------
  setHighlights(list) {
    const old = this.#highlights
    this.#highlights = new Map(list.filter(q => q.anchor?.cfi).map(q => [q.id, q]))
    for (const [id, q] of old) if (!this.#highlights.has(id)) this.view.deleteAnnotation({ value: q.anchor.cfi }).catch(() => {})
    for (const q of this.#highlights.values()) this.view.addAnnotation({ value: q.anchor.cfi }).catch(() => {})
  }
  clearSelection() { try { this.view.deselect() } catch {} }

  // ---------- lasso ----------
  async collectLasso(pts) {
    const bb = bboxOf(pts)
    const words = []
    const images = []
    let anchorRange = null, anchorIndex = null
    for (const { doc, index } of this.view.renderer.getContents()) {
      const frame = doc.defaultView.frameElement
      const fr = frame.getBoundingClientRect()
      const local = { left: bb.left - fr.left, top: bb.top - fr.top, right: bb.right - fr.left, bottom: bb.bottom - fr.top }
      const lp = pts.map(p => ({ x: p.x - fr.left, y: p.y - fr.top }))
      const walker = doc.createTreeWalker(doc.body, NodeFilter.SHOW_TEXT)
      const range = doc.createRange()
      let first = null, last = null
      for (let n = walker.nextNode(); n; n = walker.nextNode()) {
        if (!n.nodeValue.trim()) continue
        range.selectNodeContents(n)
        const nr = range.getBoundingClientRect()
        if (!intersects(nr, local)) continue
        const re = /\S+/g
        let m
        while ((m = re.exec(n.nodeValue))) {
          range.setStart(n, m.index); range.setEnd(n, m.index + m[0].length)
          const rects = range.getClientRects()
          const r = rects[0]
          if (!r) continue
          if (rectInPolygon(r, lp)) {
            words.push({ t: m[0], x: r.left, y: r.top, h: r.height, node: n })
            if (!first) first = { n, o: m.index }
            last = { n, o: m.index + m[0].length }
          }
        }
      }
      if (first) {
        anchorRange = doc.createRange(); anchorRange.setStart(first.n, first.o); anchorRange.setEnd(last.n, last.o); anchorIndex = index
      }
      for (const el of doc.querySelectorAll('img, svg, canvas, image')) {
        const r = el.getBoundingClientRect()
        if (r.width < 20 || r.height < 20 || !intersects(r, local)) continue
        images.push({ el, r: { left: r.left + fr.left, top: r.top + fr.top, width: r.width, height: r.height } })
      }
    }
    let text = '', lastY = null
    for (const w of words) {
      if (lastY != null) text += Math.abs(w.y - lastY) > w.h * 0.6 ? '\n' : ' '
      text += w.t; lastY = w.y
    }
    const image = images.length ? await this.#composeImages(images, bb) : null
    const anchor = anchorRange ? { cfi: this.view.getCFI(anchorIndex, anchorRange), index: anchorIndex } : this.currentAnchor()
    return { text: text.trim(), image, anchor }
  }

  async #composeImages(images, bb) {
    // Union of image rects (graphs), drawn at natural resolution where possible
    const u = bboxOf(images.flatMap(({ r }) => [{ x: r.left, y: r.top }, { x: r.left + r.width, y: r.top + r.height }]))
    const k = Math.min(3, 1800 / Math.max(u.width, u.height))
    const c = document.createElement('canvas')
    c.width = Math.round(u.width * k); c.height = Math.round(u.height * k)
    const ctx = c.getContext('2d')
    ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, c.width, c.height)
    for (const { el, r } of images) {
      try {
        let src = el
        if (el.tagName.toLowerCase() === 'svg') {
          const xml = new XMLSerializer().serializeToString(el)
          src = await loadImg('data:image/svg+xml;charset=utf-8,' + encodeURIComponent(xml))
        } else if (el.tagName.toLowerCase() === 'image') {
          src = await loadImg(el.href?.baseVal || el.getAttribute('href') || el.getAttribute('xlink:href'))
        } else if (el.tagName.toLowerCase() === 'img' && !el.complete) await el.decode?.()
        ctx.drawImage(src, (r.left - u.left) * k, (r.top - u.top) * k, r.width * k, r.height * k)
      } catch (e) { console.warn('lasso image', e) }
    }
    try { return canvasToDataURL(c) } catch { return null }
  }

  /** Area grab: text under the rectangle + an exact picture of it (desktop) or its figures (elsewhere). */
  async captureRegion(bb, shape = null) {
    const pts = shape || [{ x: bb.left, y: bb.top }, { x: bb.right, y: bb.top }, { x: bb.right, y: bb.bottom }, { x: bb.left, y: bb.bottom }]
    const base = await this.collectLasso(pts)
    let image = null
    if (window.marginaliaDesktop?.captureRect) {
      try { image = await window.marginaliaDesktop.captureRect({ x: bb.left, y: bb.top, width: bb.width, height: bb.height }) } catch (e) { console.warn('captureRect', e) }
    }
    return { ...base, image: image || base.image }
  }

  async capturePage() {
    // Reflowable books have no page bitmap; collect visible figures instead
    const r = this.#container.getBoundingClientRect()
    const pts = [{ x: r.left, y: r.top }, { x: r.right, y: r.top }, { x: r.right, y: r.bottom }, { x: r.left, y: r.bottom }]
    return (await this.collectLasso(pts)).image
  }

  // ---------- appearance ----------
  applyTheme(theme) { this.#theme = theme; this.#applyStyles() }
  setTypography(t) { this.#typo = { ...t }; this.#applyLayout(); this.#applyStyles() }

  #applyLayout() {
    const r = this.view.renderer
    if (!r) return
    const t = this.#typo
    r.setAttribute('flow', t.flow || 'paginated')
    r.setAttribute('margin', (t.margin ?? 48) + 'px')
    r.setAttribute('gap', '6%')
    r.setAttribute('max-inline-size', (t.maxWidth ?? 720) + 'px')
    r.setAttribute('max-column-count', t.columns === '1' ? '1' : '2')
    r.toggleAttribute('animated', t.animated !== false)
  }

  #showFootnote({ view: fv, href, type }) {
    document.querySelector('.footnote-pop')?.remove()
    const th = THEMES[this.#theme] || THEMES.sepia
    const pop = document.createElement('div')
    pop.className = 'footnote-pop'
    pop.style.background = th.bg
    const head = document.createElement('div')
    head.className = 'fn-head'
    head.innerHTML = `<b>${type === 'endnote' ? 'Endnote' : type === 'definition' ? 'Definition' : type === 'biblioentry' ? 'Reference' : 'Note'}</b>`
    const go = document.createElement('button'); go.className = 'btn'; go.textContent = 'Go to note'
    go.onclick = () => { pop.remove(); if (pop._href) this.view.goTo(pop._href) }
    const x = document.createElement('button'); x.className = 'icon-btn'; x.textContent = '✕'; x.onclick = () => pop.remove()
    head.append(go, x)
    fv.style.cssText = 'display:block;width:100%;height:100%'
    const body = document.createElement('div'); body.className = 'fn-body'; body.append(fv)
    pop.append(head, body)
    pop.remove = function () { try { fv.close?.() } catch {} Element.prototype.remove.call(this) }
    document.body.append(pop)
    setTimeout(() => document.addEventListener('pointerdown', function close(e) { if (!pop.contains(e.target)) { pop.remove(); document.removeEventListener('pointerdown', close) } }), 0)
  }

  #css() {
    const th = THEMES[this.#theme] || THEMES.sepia
    return `html { background: ${th.bg} !important; color: ${th.fg} !important; font-size: ${this.#typo.fontSize ?? 19}px !important } body { background: transparent !important; color: ${th.fg} !important } a:any-link { color: ${th.link} !important }`
  }

  #applyStyles() {
    const th = THEMES[this.#theme] || THEMES.sepia
    const t = this.#typo
    const font = FONTS[t.fontFamily]
    const sub = t.substack
    const css = `
      ${t.fontFamily === 'spectral' ? SPECTRAL_FACES : ''}
      ${sub ? `
      body { max-width: none !important; }
      p, li { line-height: ${t.lineHeight ?? 1.6} !important; margin: 0 0 1em !important; text-align: start !important; hyphens: manual !important; }
      h1, h2, h3, h4 { font-family: inherit; line-height: 1.25 !important; margin: 1.4em 0 .5em !important; font-weight: 700; }
      h1 { font-size: 1.9em; } h2 { font-size: 1.5em; } h3 { font-size: 1.25em; }
      img { display: block; margin: 1.2em auto; height: auto; }
      figcaption { font-size: .78em; opacity: .75; text-align: center; margin-top: -.6em; }
      blockquote { border-left: 3px solid currentColor; padding-left: 1em; margin: 1.2em 0; font-style: italic; opacity: .9; }
      hr { border: 0; border-top: 1px solid rgba(128,128,128,.35); margin: 2em auto; width: 40%; }` : ''}
      html { color-scheme: ${DARK_THEMES.has(this.#theme) ? 'dark' : 'light'}; background: ${th.bg} !important; color: ${th.fg} !important; font-size: ${t.fontSize ?? 19}px !important; }
      body { background: transparent !important; color: ${th.fg} !important; }
      body * { color: inherit; background-color: transparent; }
      ${font ? `body, body p, body div, body span, body li, body blockquote, body td { font-family: ${font} !important; }` : ''}
      p, li, blockquote, dd, div { line-height: ${t.lineHeight ?? 1.6}; }
      ${sub ? '' : ''}p { text-align: ${t.justify === false || sub ? 'start' : 'justify'}; hyphens: ${t.hyphenate === false ? 'manual' : 'auto'}; -webkit-hyphens: ${t.hyphenate === false ? 'manual' : 'auto'}; widows: 2; orphans: 2; }
      ${+t.paraSpacing ? `p { margin-block: 0 ${t.paraSpacing}em !important; }` : ''}
      [align="center"] { text-align: center; } [align="right"] { text-align: right; }
      a:any-link { color: ${th.link} !important; }
      img, svg, video { max-width: 100%; ${DARK_THEMES.has(this.#theme) ? 'filter: brightness(.88);' : ''} }
      pre { white-space: pre-wrap !important; }
      ::selection { background: ${DARK_THEMES.has(this.#theme) ? 'rgba(143,184,255,.35)' : 'rgba(255,190,60,.45)'}; }
      aside[epub|type~="footnote"], aside[epub|type~="endnote"] { display: none; }
    `
    this.view.renderer?.setStyles?.(['@namespace epub "http://www.idpf.org/2007/ops";', '@namespace epub "http://www.idpf.org/2007/ops";' + css])
    this.view.style.background = th.bg
  }

  destroy() { try { this.view.close() } catch {} this.view.remove() }
}

const loadImg = src => new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = rej; i.src = src })
