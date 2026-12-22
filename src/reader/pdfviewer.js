import { settings } from '../settings.js'
// PDF viewer: continuous scroll, virtualized rendering, selectable text layer,
// highlights, outline/section detection, lasso capture.
import * as pdfjs from 'pdfjs-dist'
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url'
import './pdf-textlayer.css'
import { Emitter, rectInPolygon, bboxOf, intersects, canvasToDataURL } from './emitter.js'
import { TRADERMATH } from '../edition.js'

pdfjs.GlobalWorkerOptions.workerSrc = workerUrl

const MAX_RENDERED = 10
const CSS_UNITS = 96 / 72 // 1 PDF point = 1/72 inch, 1 CSS px = 1/96 inch → zoom 1 = 100 % = real size

export class PDFViewer extends Emitter {
  kind = 'pdf'
  toc = []
  #pdf; #root; #scroll; #pagesEl; #pages = []
  // 8.14: zoom means one thing — the real scale (100 % = actual size). Three separate modes:
  //   'width' = fit the page to the width · 'page' = fit the whole page · 'fixed' = the scale you chose, never changed by panels
  #scale = 1; #mode = 'width'; #fixed = 1; #baseSize; #box = null
  #rendered = new Map() // index -> {task, textLayer}
  #textCache = new Map()
  #io; #current = 0; #labels = null; #hasLabels = false; #lastLoc = null
  #highlights = []
  #flatOutline = null
  #searchTerm = ''
  #resizeObs

  constructor(container) {
    super()
    this.#root = document.createElement('div')
    this.#root.className = 'pdf-root'
    this.#scroll = document.createElement('div')
    this.#scroll.className = 'pdf-scroll'
    this.#pagesEl = document.createElement('div')
    this.#pagesEl.className = 'pdf-pages'
    this.#scroll.append(this.#pagesEl)
    this.#root.append(this.#scroll)
    container.append(this.#root)
  }

  get element() { return this.#scroll }
  get pageCount() { return this.#pdf?.numPages ?? 0 }
  get currentPage() { return this.#current }

  async open(blob, location) {
    const data = new Uint8Array(await blob.arrayBuffer())
    this._task = pdfjs.getDocument({ data, isEvalSupported: false })
    this.#pdf = await this._task.promise
    const first = await this.#pdf.getPage(1)
    const vp = first.getViewport({ scale: 1 })
    this.#baseSize = { w: vp.width, h: vp.height }
    try { this.#labels = await this.#pdf.getPageLabels() } catch {}
    this.#hasLabels = !!this.#labels?.some((l, i) => l && l !== String(i + 1)) // labels that only repeat the physical number say nothing
    for (let i = 0; i < this.#pdf.numPages; i++) {
      const el = document.createElement('div')
      el.className = 'pdf-page'
      el.dataset.i = i
      el.innerHTML = '<div class="pdf-ph">' + (i + 1) + '</div><div class="hl-layer"></div>'
      this.#pagesEl.append(el)
      this.#pages.push({ el, w: vp.width, h: vp.height, sized: i === 0 })
    }
    this.#box = { w: this.#scroll.clientWidth, h: this.#scroll.clientHeight }
    this.#computeScale()
    this.#layout()
    this.#io = new IntersectionObserver(entries => {
      for (const e of entries) if (e.isIntersecting) this.#render(+e.target.dataset.i)
    }, { root: this.#scroll, rootMargin: '150% 0px' })
    this.#pages.forEach(p => this.#io.observe(p.el))
    this.#scroll.addEventListener('scroll', () => this.#onScroll(), { passive: true })
    this.#resizeObs = new ResizeObserver(() => this.#resized())
    this.#resizeObs.observe(this.#scroll)
    this.#setupZoomGestures()
    document.addEventListener('selectionchange', this.#onSelChange)
    document.addEventListener('selectionchange', this.#guardRange)
    window.addEventListener('pointerup', this.#endDrag); window.addEventListener('blur', this.#endDrag)
    this.#scroll.addEventListener('pointerdown', e => { this.#dragging = e.button === 0; this.#tapAt = Date.now(); this.#lastLoc = null; if (this.#keepOn) this.dropKept() }, true)
    this.#scroll.addEventListener('wheel', () => { this.#lastLoc = null }, { passive: true })
    this.#loadOutline()
    if (TRADERMATH) import('../sims/index.js').then(async m => { const man = await m.loadManifest(this.#pdf); if (man) this.simCount = m.attachButtons(this.#pages, man) }).catch(e => console.warn('sims', e))
    if (location?.page != null) this.goTo(location)
    else this.#onScroll()
    const info = await this.#pdf.getMetadata().catch(() => null)
    return { title: info?.info?.Title, author: info?.info?.Author }
  }

  /** The scale of the current mode for the space there is now. */
  #computeScale() {
    const w = this.#scroll.clientWidth || 800, hgt = this.#scroll.clientHeight || 900
    const pad = w < 600 ? 8 : 48
    const fitW = Math.min(w - pad, 1000) / this.#baseSize.w
    this.#scale = this.#mode === 'fixed' ? this.#fixed * CSS_UNITS
      : Math.max(0.3, Math.min(5, this.#mode === 'page' ? Math.min(fitW, (hgt - 24) / this.#baseSize.h) : fitW))
  }

  #layout() {
    for (const p of this.#pages) {
      p.el.style.width = Math.floor(p.w * this.#scale) + 'px'
      p.el.style.height = Math.floor(p.h * this.#scale) + 'px'
    }
  }

  /** The viewer got wider or narrower (a panel opened, the phone unfolded…). A fixed zoom keeps its scale: only the
   *  part of the page you see changes. The passage you selected stays in view in every mode. */
  #resized() {
    // a panel slides in over ~200 ms: one position is remembered for the whole move, and the page is redrawn a few times, not every frame
    this.#lastLoc ??= this.location()
    clearTimeout(this._rzEnd); this._rzEnd = setTimeout(() => { this.#lastLoc = null }, 260)
    this._rz ??= setTimeout(() => { this._rz = null; this.#applySize() }, 70)
  }
  #applySize() {
    const w = this.#scroll.clientWidth, hgt = this.#scroll.clientHeight
    if (!w || !hgt) return
    const old = this.#scale, was = this.#box
    const typing = /^(INPUT|TEXTAREA)$/.test(document.activeElement?.tagName || '')
    if (this.#mode === 'page' && was && was.w === w && typing) return // the on-screen keyboard must not shrink a fitted page
    this.#box = { w, h: hgt }
    this.#computeScale()
    if (Math.abs(old - this.#scale) / old > 0.004) { this.#rescale(); this.emit('zoom', this.zoom) } else this.#scale = old
    if (was && was.w !== w) this.#keepInView(was)
  }

  #rescale() {
    const loc = this.#lastLoc || this.location()
    this.#reviveSel()
    for (const i of [...this.#rendered.keys()]) this.#unrender(i)
    this.#layout()
    this.goTo(loc)
    // re-trigger rendering for visible pages
    this.#pages.forEach(p => { this.#io.unobserve(p.el); this.#io.observe(p.el) })
  }

  /** Fixed scale (1 = 100 %, actual size). */
  setZoom(z) {
    this.#fixed = Math.max(0.25, Math.min(5, z)); this.#mode = 'fixed'
    this.#computeScale(); this.#rescale(); this.#keepInView()
    this.emit('zoom', this.zoom)
  }
  /** 'width' | 'page' */
  setFit(mode) {
    this.#mode = mode === 'page' ? 'page' : 'width'
    this.#computeScale(); this.#rescale()
    this.emit('zoom', this.zoom)
  }
  /** The real scale on screen now, in every mode. */
  get zoom() { return this.#scale / CSS_UNITS }
  get zoomMode() { return this.#mode }

  async #render(i) {
    if (this.#rendered.has(i)) return
    const entry = { cancelled: false }
    this.#rendered.set(i, entry)
    const p = this.#pages[i]
    try {
      const page = await this.#pdf.getPage(i + 1)
      if (entry.cancelled) return
      let vp1 = page.getViewport({ scale: 1 })
      if (!p.sized) { // correct size of non-uniform pages
        p.w = vp1.width; p.h = vp1.height; p.sized = true
        p.el.style.width = Math.floor(p.w * this.#scale) + 'px'
        p.el.style.height = Math.floor(p.h * this.#scale) + 'px'
      }
      const vp = page.getViewport({ scale: this.#scale })
      const dpr = Math.min(window.devicePixelRatio || 1, 2.5)
      const canvas = document.createElement('canvas')
      canvas.width = Math.floor(vp.width * dpr)
      canvas.height = Math.floor(vp.height * dpr)
      canvas.style.width = Math.floor(vp.width) + 'px'
      canvas.style.height = Math.floor(vp.height) + 'px'
      const ctx = canvas.getContext('2d', { alpha: false })
      entry.task = page.render({ canvasContext: ctx, canvas, viewport: vp, transform: dpr !== 1 ? [dpr, 0, 0, dpr, 0, 0] : null })
      await entry.task.promise
      if (entry.cancelled) return
      const textDiv = document.createElement('div')
      textDiv.className = 'textLayer'
      p.el.style.setProperty('--scale-factor', this.#scale)
      p.el.style.setProperty('--user-unit', 1)
      p.el.style.setProperty('--total-scale-factor', this.#scale)
      p.el.style.setProperty('--scale-round-x', '1px')
      p.el.style.setProperty('--scale-round-y', '1px')
      p.el.querySelector('.pdf-ph')?.remove()
      p.el.querySelector('canvas')?.remove()
      p.el.querySelector('.textLayer')?.remove()
      p.el.prepend(canvas)
      p.el.insertBefore(textDiv, p.el.querySelector('.hl-layer'))
      const tc = this.#visibleText(i, await page.getTextContent())
      if (!this.#textCache.has(i)) { const t = textFromContent(tc); this.#textCache.set(i, t.replace(/\s+/g, '').length < 25 && this.ocrPages?.[i + 1] ? this.ocrPages[i + 1] : t) }
      if (entry.cancelled) return
      entry.textLayer = new pdfjs.TextLayer({ textContentSource: tc, container: textDiv, viewport: vp })
      await entry.textLayer.render()
      const end = document.createElement('div'); end.className = 'endOfContent'; textDiv.append(end)
      this.#drawHighlights(i); this.#drawKeep(i)
      if (this.#searchTerm) this.#markSearch(i)
      this.#evict()
    } catch (e) {
      if (e?.name !== 'RenderingCancelledException') console.warn('PDF render', i, e)
      this.#rendered.delete(i)
    }
  }

  #unrender(i) {
    const e = this.#rendered.get(i)
    if (!e) return
    e.cancelled = true
    try { e.task?.cancel() } catch {}
    try { e.textLayer?.cancel() } catch {}
    const el = this.#pages[i].el
    el.querySelector('canvas')?.remove()
    el.querySelector('.textLayer')?.remove()
    if (!el.querySelector('.pdf-ph')) el.insertAdjacentHTML('afterbegin', `<div class="pdf-ph">${i + 1}</div>`)
    this.#rendered.delete(i)
  }

  #evict() {
    if (this.#rendered.size <= MAX_RENDERED) return
    const far = [...this.#rendered.keys()].sort((a, b) => Math.abs(b - this.#current) - Math.abs(a - this.#current))
    for (const i of far.slice(0, this.#rendered.size - MAX_RENDERED)) if (Math.abs(i - this.#current) > 3) this.#unrender(i)
  }

  #onScroll() {
    const mid = this.#scroll.scrollTop + this.#scroll.clientHeight * 0.35
    // binary search on offsetTop
    let lo = 0, hi = this.#pages.length - 1
    while (lo < hi) {
      const m = (lo + hi + 1) >> 1
      if (this.#pages[m].el.offsetTop <= mid) lo = m; else hi = m - 1
    }
    this.#current = lo
    clearTimeout(this._relT)
    this._relT = setTimeout(() => this.emit('relocate', this.#relocateInfo()), 80)
  }

  #relocateInfo() {
    const i = this.#current, n = this.#pages.length
    return {
      fraction: n > 1 ? i / (n - 1) : 0,
      location: this.location(),
      label: this.pageName(i), page: i, printed: this.labelOf(i),
      section: this.#sectionFor(i)?.title || '',
    }
  }

  // ---------- 8.14: the selected passage stays marked ----------
  // Typing in a panel, a resize or a redraw drops the browser's own selection. The passage you picked keeps a mark until
  // you select something else, tap the page, press Esc or Clear. (Nothing is saved: it is not a highlight.)
  #keep = null; #keepOn = false; #keepAt = 0
  get keptSelection() { return this.#keep }
  #reviveSel() { const sel = document.getSelection(); if (this.#keep && sel && !sel.isCollapsed && this.#root.contains(sel.anchorNode)) this.#showKeep(true) }
  #showKeep(on) { this.#keepOn = on; for (const i of this.#rendered.keys()) this.#drawKeep(i); if (!on) this.#pagesEl.querySelectorAll('.sel-keep').forEach(e => e.remove()) }
  #drawKeep(i) {
    const el = this.#pages[i].el
    el.querySelectorAll('.sel-keep').forEach(e => e.remove())
    if (!this.#keepOn || !this.#keep) return
    for (const r of this.#keep.rects || []) if (r.p === i && r.w) this.#mark(i, r, 'sel-keep')
  }
  #mark(i, r, cls) {
    const d = document.createElement('div'); d.className = cls
    Object.assign(d.style, { left: r.x * 100 + '%', top: r.y * 100 + '%', width: r.w * 100 + '%', height: r.h * 100 + '%' })
    this.#pages[i].el.append(d)
    return d
  }
  dropKept() { this.#keep = null; this.#showKeep(false) }
  /** After a resize: scroll as little as possible so the picked passage is not pushed out of the visible part. */
  #keepInView(was = null) {
    const s = this.#scroll, r = this.#keep?.rects?.find(x => x.w), p = r && this.#pages[r.p]?.el
    if (p) {
      const x = p.offsetLeft + r.x * p.offsetWidth, y = p.offsetTop + r.y * p.offsetHeight, w = Math.min(r.w * p.offsetWidth, s.clientWidth - 24), hh = r.h * p.offsetHeight
      const seenBefore = !was || (y + hh > s.scrollTop - 40 && y < s.scrollTop + was.h + 40)
      if (x < s.scrollLeft + 8) s.scrollLeft = x - 12
      else if (x + w > s.scrollLeft + s.clientWidth - 8) s.scrollLeft = x + w - s.clientWidth + 12
      if (seenBefore) { if (y < s.scrollTop + 8) s.scrollTop = y - 60; else if (y + hh > s.scrollTop + s.clientHeight - 8) s.scrollTop = y + hh - s.clientHeight + 60 }
      return
    }
    // nothing picked: keep the start of the text lines in view when the page became wider than the window
    const cur = this.#pages[this.#current]?.el
    if (cur && was && was.w >= cur.offsetWidth && s.clientWidth < cur.offsetWidth) s.scrollLeft = cur.offsetLeft + cur.offsetWidth * 0.06
  }
  /** Mark a passage for a moment after a source click, so you see where the answer came from. */
  flash(a, ms = 3500) {
    clearTimeout(this._flT); this.#pagesEl.querySelectorAll('.flash-mark').forEach(e => e.remove())
    const rs = (a?.rects || []).filter(r => r.w && r.h && this.#pages[r.p])
    for (const r of rs) this.#mark(r.p, r, 'flash-mark')
    if (!rs.length && a?.page != null && this.#pages[a.page]) this.#mark(a.page, { x: 0, y: 0, w: 1, h: 1 }, 'flash-mark whole')
    this._flT = setTimeout(() => this.#pagesEl.querySelectorAll('.flash-mark').forEach(e => e.remove()), ms)
  }

  // ---------- 8.14: page identity ----------
  // One identity: the physical page (index). The number printed in the book is a label only: it can repeat, be missing or roman,
  // so it is stored next to the index and never computed with a fixed offset.
  get hasLabels() { return this.#hasLabels }
  labelOf(i) { return (this.#hasLabels && this.#labels[i]?.trim()) || null }
  /** “Book p. 4 · PDF 9/96”, or “PDF 9/96” when the book has no page labels (or none on this page). */
  pageName(i = this.#current) { const l = this.labelOf(i); return (l ? `Book p. ${l} · ` : '') + `PDF ${i + 1}/${this.#pages.length}` }
  /** Short form for links inside text. */
  pageShort(i) { const l = this.labelOf(i); return (l ? `p. ${l} · ` : '') + `PDF ${i + 1}` }
  /** Every physical page that carries this printed number (0, 1 or several). */
  pagesWithLabel(x) { const q = String(x).trim().toLowerCase(); return !this.#hasLabels || !q ? [] : this.#labels.flatMap((l, i) => l && l.trim().toLowerCase() === q ? [i] : []) }
  get labelRange() { const ls = (this.#labels || []).filter(l => l?.trim()); return ls.length ? [ls[0], ls.at(-1)] : null }
  /** Section of any page (not only the current one). */
  sectionTitle(i = this.#current) { return this.#sectionFor(i)?.title || '' }

  location() {
    const p = this.#pages[this.#current]
    if (!p) return { page: 0, offset: 0 }
    const off = (this.#scroll.scrollTop - p.el.offsetTop) / (p.el.offsetHeight || 1)
    return { page: this.#current, offset: Math.max(-0.1, Math.min(1, off)) }
  }

  goTo(loc) {
    if (loc == null) return
    if (typeof loc === 'number') loc = { page: loc }
    const p = this.#pages[Math.max(0, Math.min(this.#pages.length - 1, loc.page | 0))]
    if (!p) return
    this.#scroll.scrollTop = p.el.offsetTop + (loc.offset || 0) * p.el.offsetHeight - (loc.offset ? 0 : 8)
    this.#onScroll()
  }
  goToAnchor(a) { if (a?.page != null) this.goTo({ page: a.page, offset: Math.max(0, (a.rects?.[0]?.y ?? 0) - 0.08) }) }
  goToFraction(f) { this.goTo({ page: Math.round(f * (this.#pages.length - 1)) }) }
  next() { this.#scroll.scrollBy({ top: this.#scroll.clientHeight * 0.9, behavior: 'smooth' }) }
  prev() { this.#scroll.scrollBy({ top: -this.#scroll.clientHeight * 0.9, behavior: 'smooth' }) }
  nextPage() { this.goTo({ page: this.#current + 1 }) }
  ttsNext() { if (this.#current >= this.#pages.length - 1) return false; this.nextPage(); return true }
  goToCitation(kind, n) { if (kind === 'p') this.goTo({ page: n - 1 }) }
  goToPage(n) { this.goTo({ page: n - 1 }) }
  pageKey() { return 'p' + this.#current }
  sectionKey() { return 's' + (this.#sectionFor(this.#current)?.start ?? Math.floor(this.#current / 5)) }
  isSameSpot(a) { return a?.page === this.#current }
  prevPage() { this.goTo({ page: this.#current - 1 }) }
  currentAnchor() { return this.#anchor({ page: this.#current, rects: [{ p: this.#current, x: 0, y: Math.max(0, this.location().offset), w: 0, h: 0 }] }) }
  /** An anchor always carries the book, the physical page and (apart from it) the printed label. */
  docId = null
  #anchor(a) { if (this.docId) a.doc = this.docId; const l = this.labelOf(a.page); if (l) a.label = l; return a }

  // ---------- outline / sections ----------
  async #loadOutline() {
    const outline = await this.#pdf.getOutline().catch(() => null)
    if (!outline?.length) { this.#flatOutline = []; this.emit('toc', this.toc); return }
    const resolve = async dest => {
      try {
        const d = typeof dest === 'string' ? await this.#pdf.getDestination(dest) : dest
        if (!d) return null
        return typeof d[0] === 'number' ? d[0] : await this.#pdf.getPageIndex(d[0])
      } catch { return null }
    }
    const flat = []
    const conv = async (items, depth) => Promise.all(items.map(async it => {
      const page = await resolve(it.dest)
      const node = { label: it.title, target: { page: page ?? 0 }, depth, subitems: it.items?.length ? await conv(it.items, depth + 1) : null }
      if (page != null) flat.push({ title: it.title, page, depth })
      return node
    }))
    this.toc = await conv(outline, 0)
    this.#flatOutline = flat.sort((a, b) => a.page - b.page || a.depth - b.depth)
    this.emit('toc', this.toc)
    this.emit('relocate', this.#relocateInfo())
  }

  #sectionFor(i) {
    const fo = this.#flatOutline
    if (!fo?.length) return null
    // deepest item at or before page i, prefer top two levels
    const candidates = fo.filter(x => x.depth <= 1)
    let cur = null
    for (const x of candidates) if (x.page <= i) cur = x
    if (!cur) return null
    const next = candidates.find(x => x.page > cur.page)
    return { title: cur.title, start: cur.page, end: Math.min((next?.page ?? this.#pages.length) - 1, cur.page + 59) }
  }

  // ---------- text ----------
  /** 8.5: in a translated PDF the covered original text is still in the file — drop it from selection, search and AI. */
  hiddenText = null
  #visibleText(i, tc) {
    const hp = this.hiddenText?.[i]
    if (!hp?.rects?.length) return tc
    const inside = it => { const x = it.transform[4] + (it.width || 0) / 2, y = it.transform[5] + Math.abs(it.transform[3] || 0) * 0.3; return hp.rects.some(r => x >= r[0] - 1 && x <= r[2] + 1 && y >= r[1] - 1 && y <= r[3] + 1) }
    return { ...tc, items: tc.items.filter((it, k) => !(k < hp.n && inside(it))) }
  }
  async pageText(i) {
    if (this.#textCache.has(i)) return this.#textCache.get(i)
    const page = await this.#pdf.getPage(i + 1)
    let t = textFromContent(this.#visibleText(i, await page.getTextContent()))
    // scanned page → text recognised by OCR (Make searchable)
    if (t.replace(/\s+/g, '').length < 25 && this.ocrPages?.[i + 1]) t = this.ocrPages[i + 1]
    this.#textCache.set(i, t)
    return t
  }
  /** OCR text arrived (or changed): forget cached page text. */
  setOcr(pages) { this.ocrPages = pages || {}; this.#textCache.clear() }
  get pdfDoc() { return this.#pdf }
  async getPageText(i = this.#current) {
    const t = await this.pageText(i)
    return { title: this.pageName(i), text: `[p. ${i + 1}]\n${t}` }
  }
  async getSectionInfo(at = this.#current) {
    let s = this.#sectionFor(at)
    if (!s) s = { title: `PDF ${Math.max(1, at - 1)}–${Math.min(this.#pages.length, at + 3)}`, start: Math.max(0, at - 2), end: Math.min(this.#pages.length - 1, at + 2) }
    const parts = []
    for (let i = s.start; i <= s.end; i++) parts.push(`[p. ${i + 1}]\n` + await this.pageText(i))
    return { title: s.title, text: parts.join('\n\n') }
  }
  async *iterateText() {
    for (let i = 0; i < this.#pages.length; i++) yield { label: `p. ${i + 1}`, text: await this.pageText(i) }
  }

  // ---------- parts (page / section picker) ----------
  listParts() {
    const fo = this.#flatOutline || []
    const sections = fo.map((x, k) => {
      const next = fo.slice(k + 1).find(y => y.depth <= x.depth)
      return { id: 'o' + k, title: x.title, depth: x.depth, start: x.page, end: Math.max(x.page, (next?.page ?? this.#pages.length) - 1) }
    })
    return { kind: 'pdf', pageCount: this.#pages.length, current: this.#current, sections, sizes: this.#pages.map(p => p.h / p.w) }
  }
  async pagesText(pages, onProgress) {
    const parts = []
    let k = 0
    for (const i of pages) {
      parts.push(`[p. ${i + 1}]\n` + await this.pageText(i))
      if (++k % 10 === 0) onProgress?.(`Reading pages… ${k}/${pages.length}`)
    }
    return parts.join('\n\n')
  }
  async pageThumb(i, width = 160) {
    const page = await this.#pdf.getPage(i + 1)
    const vp1 = page.getViewport({ scale: 1 })
    const vp = page.getViewport({ scale: width * (window.devicePixelRatio || 1) / vp1.width })
    const c = document.createElement('canvas'); c.width = Math.round(vp.width); c.height = Math.round(vp.height)
    const ctx = c.getContext('2d'); ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, c.width, c.height)
    await page.render({ canvasContext: ctx, canvas: c, viewport: vp }).promise
    return c.toDataURL('image/jpeg', 0.8)
  }

  // ---------- search ----------
  async search(query, onResult, signal) {
    this.clearSearch()
    this.#searchTerm = query.toLowerCase()
    const q = this.#searchTerm
    let count = 0
    for (let i = 0; i < this.#pages.length; i++) {
      if (signal?.aborted) return
      const t = await this.pageText(i)
      const low = t.toLowerCase()
      let idx = low.indexOf(q)
      while (idx !== -1 && count < 500) {
        const excerpt = t.slice(Math.max(0, idx - 50), idx + q.length + 50).replace(/\s+/g, ' ')
        onResult({ label: this.pageName(i), excerpt, pre: excerpt, target: { page: i } })
        count++
        idx = low.indexOf(q, idx + q.length)
      }
      if (i % 20 === 0) onResult({ progress: (i + 1) / this.#pages.length })
    }
    onResult({ progress: 1, done: true })
    for (const i of this.#rendered.keys()) this.#markSearch(i)
  }
  #markSearch(i) {
    const tl = this.#pages[i].el.querySelector('.textLayer')
    if (!tl) return
    for (const span of tl.querySelectorAll('span')) span.classList.toggle('search-hit', !!this.#searchTerm && span.textContent.toLowerCase().includes(this.#searchTerm))
  }
  clearSearch() {
    this.#searchTerm = ''
    for (const i of this.#rendered.keys()) this.#markSearch(i)
  }

  // ---------- selection & highlights ----------
  #onSelChange = () => {
    clearTimeout(this._selT)
    this._selT = setTimeout(() => {
      const sel = document.getSelection()
      if (!sel || sel.isCollapsed || !this.#root.contains(sel.anchorNode)) {
        // Lost by itself (focus moved, redraw)? Then the mark takes over. Only a tap on the page AFTER selecting lets go of it:
        // the press that made the selection must not count, or opening Search quickly would lose the passage.
        const letGo = this.#dragging || (this.#tapAt > this.#keepAt && Date.now() - this.#tapAt <= 700)
        if (this.#keep && !this.#keepOn && !letGo) this.#showKeep(true)
        this.emit('selection', null); return
      }
      const text = sel.toString().replace(/\s+/g, ' ').trim()
      if (!text) { this.emit('selection', null); return }
      const range = sel.getRangeAt(0)
      const rects = []
      let page = null
      for (const r of range.getClientRects()) {
        if (r.width < 1 || r.height < 1) continue
        const pi = this.#pageAt(r.left + r.width / 2, r.top + r.height / 2)
        if (pi == null) continue
        page ??= pi
        const pr = this.#pages[pi].el.getBoundingClientRect()
        rects.push({ p: pi, x: (r.left - pr.left) / pr.width, y: (r.top - pr.top) / pr.height, w: r.width / pr.width, h: r.height / pr.height })
      }
      const bounds = range.getBoundingClientRect()
      const pt = (this.#textCache.get(page ?? this.#current) || '').replace(/\s+/g, ' ')
      const at = pt.indexOf(text.slice(0, 40))
      const context = at >= 0 ? pt.slice(Math.max(0, at - 300), at + text.length + 300) : ''
      const anchor = this.#anchor({ page: page ?? this.#current, rects: mergeRects(rects) })
      if (rects.length) { this.#keep = anchor; this.#keepAt = Date.now(); this.#showKeep(false) }
      this.emit('selection', { text, anchor, rect: bounds, context })
    }, 220)
  }
  // 8.14: let go of the mouse a little past the end of a line and the browser used to take every line below as well
  // (the letters are separate absolutely placed boxes). As in the standard PDF viewer, an invisible block moves right behind
  // the last selected piece while you drag, so the selection ends where the pointer is.
  #dragging = false; #prevRange = null
  #guardRange = () => {
    const sel = document.getSelection()
    if (!this.#dragging || !sel?.rangeCount || sel.isCollapsed) return
    const range = sel.getRangeAt(0), prev = this.#prevRange
    const start = !!prev && (range.compareBoundaryPoints(Range.END_TO_END, prev) === 0 || range.compareBoundaryPoints(Range.START_TO_END, prev) === 0)
    let a = start ? range.startContainer : range.endContainer
    if (a.nodeType === 3) a = a.parentNode
    if (!start && range.endOffset === 0) {
      do { while (a && !a.previousSibling) a = a.parentNode; a = a?.previousSibling } while (a && !a.childNodes.length)
    }
    const layer = a?.parentElement?.closest('.textLayer')
    if (!layer || !this.#root.contains(layer)) return
    this.#pagesEl.querySelectorAll('.textLayer').forEach(t => t.classList.toggle('selecting', range.intersectsNode(t)))
    const end = layer.querySelector('.endOfContent')
    if (end) { end.style.userSelect = 'text'; end.style.width = '100%'; end.style.height = '100%'; a.parentElement.insertBefore(end, start ? a : a.nextSibling) }
    this.#prevRange = range.cloneRange()
  }
  #endDrag = () => {
    if (!this.#dragging) return
    this.#dragging = false; this.#prevRange = null
    this.#pagesEl.querySelectorAll('.textLayer.selecting').forEach(t => { t.classList.remove('selecting') })
    this.#pagesEl.querySelectorAll('.endOfContent').forEach(e => { e.style.cssText = ''; const l = e.closest('.textLayer'); if (l?.lastElementChild !== e) l.append(e) })
  }
  #pageAt(x, y) {
    for (const i of this.#rendered.keys()) {
      const r = this.#pages[i].el.getBoundingClientRect()
      if (x >= r.left && x <= r.right && y >= r.top && y <= r.bottom) return i
    }
    return null
  }
  clearSelection() { this.dropKept(); document.getSelection()?.removeAllRanges() }
  #tapAt = 0
  /** Is there selectable text on the page under this point? (false = a scanned page: only area select works) */
  textAt(x, y) { const i = this.#pageAt(x, y); return i == null ? null : !!this.#pages[i].el.querySelector('.textLayer span') || !this.#pages[i].el.querySelector('.textLayer') }

  setHighlights(list) {
    this.#highlights = list.filter(q => q.anchor?.rects)
    for (const i of this.#rendered.keys()) this.#drawHighlights(i)
  }
  #drawHighlights(i) {
    const layer = this.#pages[i].el.querySelector('.hl-layer')
    if (!layer) return
    layer.innerHTML = ''
    for (const q of this.#highlights) for (const r of q.anchor.rects) {
      if (r.p !== i || !r.w) continue
      const d = document.createElement('div')
      d.className = 'hl hl-' + (q.color || 'yellow') + (q.style === 'underline' ? ' ul' : '')
      Object.assign(d.style, { left: r.x * 100 + '%', top: r.y * 100 + '%', width: r.w * 100 + '%', height: r.h * 100 + '%' })
      d.title = q.note || ''
      d.onclick = () => this.emit('highlight-click', q)
      layer.append(d)
    }
    // margin notes: a card beside the page (or a small badge when there is no room)
    const pageEl = this.#pages[i].el
    const room = ((this.#scroll?.clientWidth || 0) - pageEl.offsetWidth) / 2
    pageEl.classList.toggle('mn-out', room >= 210)
    const placed = []
    for (const q of this.#highlights) {
      if (!q.note?.trim()) continue
      const r = q.anchor.rects.find(x => x.p === i && x.w)
      if (!r) continue
      let top = r.y * pageEl.offsetHeight
      for (const p of placed) if (Math.abs(p - top) < 46) top = p + 46
      placed.push(top)
      const m = document.createElement('div')
      m.className = 'margin-note mn-' + (q.color || 'yellow')
      m.style.top = top + 'px'
      const txt = document.createElement('div'); txt.className = 'mn-text'; txt.textContent = q.note.length > 160 ? q.note.slice(0, 160) + '…' : q.note
      const dot = document.createElement('span'); dot.className = 'mn-dot'; dot.textContent = '✎'
      m.append(dot, txt)
      m.title = q.note
      m.onclick = e => { e.stopPropagation(); this.emit('highlight-click', q) }
      layer.append(m)
    }
  }

  // ---------- lasso ----------
  async collectLasso(pts) {
    const bb = bboxOf(pts)
    const words = []
    const canvases = []
    for (const i of this.#rendered.keys()) {
      const el = this.#pages[i].el
      const pr = el.getBoundingClientRect()
      if (!intersects(pr, bb)) continue
      for (const span of el.querySelectorAll('.textLayer span')) {
        if (!span.textContent.trim()) continue
        const r = span.getBoundingClientRect()
        if (!intersects(r, bb)) continue
        if (rectInPolygon(r, pts)) words.push({ t: span.textContent, x: r.left, y: r.top, h: r.height, page: i })
      }
      const c = el.querySelector('canvas')
      if (c) canvases.push({ c, pr, i })
    }
    // order: page, line (y), x
    words.sort((a, b) => a.page - b.page || (Math.abs(a.y - b.y) < a.h * 0.5 ? a.x - b.x : a.y - b.y))
    let text = '', lastY = null
    for (const w of words) {
      if (lastY != null) text += Math.abs(w.y - lastY) > w.h * 0.6 ? '\n' : ' '
      text += w.t; lastY = w.y
    }
    // image crop
    let image = null
    if (canvases.length && bb.width > 8 && bb.height > 8) {
      const k = 2
      const out = document.createElement('canvas')
      out.width = Math.round(bb.width * k); out.height = Math.round(bb.height * k)
      const ctx = out.getContext('2d')
      ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, out.width, out.height)
      for (const { c, pr } of canvases) {
        const sx = c.width / pr.width, sy = c.height / pr.height
        const ix = Math.max(bb.left, pr.left), iy = Math.max(bb.top, pr.top)
        const ix2 = Math.min(bb.right, pr.right), iy2 = Math.min(bb.bottom, pr.bottom)
        if (ix2 <= ix || iy2 <= iy) continue
        ctx.drawImage(c, (ix - pr.left) * sx, (iy - pr.top) * sy, (ix2 - ix) * sx, (iy2 - iy) * sy,
          (ix - bb.left) * k, (iy - bb.top) * k, (ix2 - ix) * k, (iy2 - iy) * k)
      }
      image = canvasToDataURL(out)
    }
    const page = words[0]?.page ?? this.#current
    let anchor = null
    if (words.length) {
      const pr = this.#pages[page].el.getBoundingClientRect()
      anchor = { page, rects: [{ p: page, x: (bb.left - pr.left) / pr.width, y: (bb.top - pr.top) / pr.height, w: bb.width / pr.width, h: bb.height / pr.height }] }
    }
    return { text: text.replace(/[ \t]+/g, ' ').trim(), image, anchor: anchor ?? { page, rects: [] } }
  }

  /**
   * Area grab: text + a sharp, freshly rendered image of a screen rectangle (may span pages).
   * The image is rendered from the PDF itself (not the screen), so it is crisp and free of highlights.
   */
  async captureRegion(bb, shape = null) {
    const pts = shape || [{ x: bb.left, y: bb.top }, { x: bb.right, y: bb.top }, { x: bb.right, y: bb.bottom }, { x: bb.left, y: bb.bottom }]
    const base = await this.collectLasso(pts)
    const k = Math.max(2, Math.min(4, 2400 / Math.max(1, bb.width), 3200 / Math.max(1, bb.height)))
    const out = document.createElement('canvas')
    out.width = Math.max(1, Math.round(bb.width * k)); out.height = Math.max(1, Math.round(bb.height * k))
    const octx = out.getContext('2d')
    octx.fillStyle = '#fff'; octx.fillRect(0, 0, out.width, out.height)
    let drew = false
    for (let i = 0; i < this.#pages.length; i++) {
      const pr = this.#pages[i].el.getBoundingClientRect()
      if (!intersects(pr, bb)) continue
      const ix = Math.max(bb.left, pr.left), iy = Math.max(bb.top, pr.top)
      const ix2 = Math.min(bb.right, pr.right), iy2 = Math.min(bb.bottom, pr.bottom)
      if (ix2 - ix < 2 || iy2 - iy < 2) continue
      try {
        const page = await this.#pdf.getPage(i + 1)
        const vp1 = page.getViewport({ scale: 1 })
        const vp = page.getViewport({ scale: pr.width * k / vp1.width })
        const c = document.createElement('canvas')
        c.width = Math.max(1, Math.round((ix2 - ix) * k)); c.height = Math.max(1, Math.round((iy2 - iy) * k))
        const ctx = c.getContext('2d')
        ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, c.width, c.height)
        await page.render({ canvasContext: ctx, canvas: c, viewport: vp, transform: [1, 0, 0, 1, -(ix - pr.left) * k, -(iy - pr.top) * k] }).promise
        octx.drawImage(c, Math.round((ix - bb.left) * k), Math.round((iy - bb.top) * k))
        drew = true
      } catch (e) { console.warn('captureRegion', e) }
    }
    let image = base.image
    if (drew) {
      image = out.toDataURL('image/png')
      if (image.length > 4_500_000) image = out.toDataURL('image/jpeg', 0.92)
    }
    if (base.anchor) base.anchor = this.#anchor(base.anchor)
    return { ...base, image }
  }

  sectionRange() {
    const s = this.#sectionFor(this.#current)
    return s || { title: this.pageName(this.#current), start: this.#current, end: this.#current }
  }
  async capturePageAt(i, max = 2000) {
    const page = await this.#pdf.getPage(i + 1)
    const vp1 = page.getViewport({ scale: 1 })
    const vp = page.getViewport({ scale: Math.min(3, max / Math.max(vp1.width, vp1.height)) })
    const c = document.createElement('canvas'); c.width = vp.width; c.height = vp.height
    const ctx = c.getContext('2d'); ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, c.width, c.height)
    await page.render({ canvasContext: ctx, canvas: c, viewport: vp }).promise
    return c.toDataURL('image/jpeg', 0.9)
  }
  /** Image of the region a quote/selection covers (for formulas the text layer garbles). */
  async cropAnchor(anchor, pad = 0.012) {
    const rs = (anchor?.rects || []).filter(r => r.p === anchor.page && r.w)
    if (!rs.length) return null
    const x0 = Math.max(0, Math.min(...rs.map(r => r.x)) - pad), y0 = Math.max(0, Math.min(...rs.map(r => r.y)) - pad * 2)
    const x1 = Math.min(1, Math.max(...rs.map(r => r.x + r.w)) + pad), y1 = Math.min(1, Math.max(...rs.map(r => r.y + r.h)) + pad * 2)
    const page = await this.#pdf.getPage(anchor.page + 1)
    const vp1 = page.getViewport({ scale: 1 })
    const scale = Math.min(4, 1600 / (vp1.width * (x1 - x0)))
    const vp = page.getViewport({ scale: Math.max(1.5, scale) })
    const c = document.createElement('canvas'); c.width = vp.width; c.height = vp.height
    const ctx = c.getContext('2d'); ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, c.width, c.height)
    await page.render({ canvasContext: ctx, canvas: c, viewport: vp }).promise
    const out = document.createElement('canvas')
    out.width = Math.round(vp.width * (x1 - x0)); out.height = Math.round(vp.height * (y1 - y0))
    out.getContext('2d').drawImage(c, vp.width * x0, vp.height * y0, out.width, out.height, 0, 0, out.width, out.height)
    return out.toDataURL('image/png')
  }

  async capturePage(i = this.#current) {
    const page = await this.#pdf.getPage(i + 1)
    const vp1 = page.getViewport({ scale: 1 })
    const scale = Math.min(2.5, 1600 / Math.max(vp1.width, vp1.height))
    const vp = page.getViewport({ scale })
    const c = document.createElement('canvas')
    c.width = vp.width; c.height = vp.height
    await page.render({ canvasContext: c.getContext('2d'), canvas: c, viewport: vp }).promise
    return canvasToDataURL(c)
  }

  // ---------- zoom gestures ----------
  #setupZoomGestures() {
    this.#scroll.addEventListener('wheel', e => {
      if (!e.ctrlKey) return
      e.preventDefault()
      clearTimeout(this._wz)
      this._pendingZoom = (this._pendingZoom ?? this.zoom) * (e.deltaY < 0 ? 1.1 : 0.9)
      this.#pagesEl.style.transform = `scale(${this._pendingZoom / this.zoom})`
      this.#pagesEl.style.transformOrigin = `50% ${this.#scroll.scrollTop + e.offsetY}px`
      this._wz = setTimeout(() => { this.#pagesEl.style.transform = ''; this.setZoom(this._pendingZoom); this._pendingZoom = null }, 180)
    }, { passive: false })
    let startDist = 0, ratio = 1
    const dist = t => Math.hypot(t[0].clientX - t[1].clientX, t[0].clientY - t[1].clientY)
    this.#scroll.addEventListener('touchstart', e => { if (e.touches.length === 2) { startDist = dist(e.touches); ratio = 1 } }, { passive: true })
    this.#scroll.addEventListener('touchmove', e => {
      if (e.touches.length !== 2 || !startDist) return
      e.preventDefault()
      ratio = dist(e.touches) / startDist
      this.#pagesEl.style.transform = `scale(${ratio})`
      this.#pagesEl.style.transformOrigin = `50% ${this.#scroll.scrollTop + this.#scroll.clientHeight / 2}px`
    }, { passive: false })
    this.#scroll.addEventListener('touchend', e => {
      if (startDist && e.touches.length < 2) {
        startDist = 0
        this.#pagesEl.style.transform = ''
        if (Math.abs(ratio - 1) > 0.05) this.setZoom(this.zoom * ratio)
      }
    })
  }

  applyTheme(theme) {
    this.#root.classList.remove('light', 'sepia', 'dark')
    this.#root.classList.add(theme === 'dark' || theme === 'black' ? 'dark' : theme === 'light' ? 'light' : 'sepia')
    this.#root.classList.remove('pd-dim', 'pd-original')
    const pd = settings.pdfDark || 'invert'
    if (pd !== 'invert') this.#root.classList.add('pd-' + pd)
  }
  setTypography() {}

  destroy() {
    document.removeEventListener('selectionchange', this.#onSelChange); document.removeEventListener('selectionchange', this.#guardRange)
    window.removeEventListener('pointerup', this.#endDrag); window.removeEventListener('blur', this.#endDrag)
    this.#io?.disconnect()
    this.#resizeObs?.disconnect(); clearTimeout(this._rz); clearTimeout(this._rzEnd); clearTimeout(this._flT)
    for (const i of [...this.#rendered.keys()]) this.#unrender(i)
    this._task?.destroy()
    this.#root.remove()
  }
}

function textFromContent(tc) {
  let s = ''
  for (const it of tc.items) {
    if (it.str == null) continue
    s += it.str
    s += it.hasEOL ? '\n' : (it.str && !it.str.endsWith(' ') ? ' ' : '')
  }
  return s.replace(/[ \t]+\n/g, '\n').replace(/ {2,}/g, ' ').trim()
}

function mergeRects(rects) {
  // merge rects on the same line for cleaner highlights
  const out = []
  for (const r of rects.sort((a, b) => a.p - b.p || a.y - b.y || a.x - b.x)) {
    const last = out[out.length - 1]
    if (last && last.p === r.p && Math.abs(last.y - r.y) < r.h * 0.5 && r.x <= last.x + last.w + 0.01) {
      const x2 = Math.max(last.x + last.w, r.x + r.w)
      last.w = x2 - last.x
      last.h = Math.max(last.h, r.h)
    } else out.push({ ...r })
  }
  return out
}
