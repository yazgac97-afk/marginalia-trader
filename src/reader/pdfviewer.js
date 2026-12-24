import { settings } from '../settings.js'
// PDF viewer: continuous scroll, virtualized rendering, selectable text layer,
// highlights, outline/section detection, lasso capture.
import * as pdfjs from 'pdfjs-dist'
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url'
import './pdf-textlayer.css'
import { Emitter, rectInPolygon, bboxOf, intersects, canvasToDataURL } from './emitter.js'
import { TRADERMATH } from '../edition.js'
import { mapPage, boxesOf, between, running } from './textmap.js'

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
    window.addEventListener('pointerup', this.#endDrag); window.addEventListener('blur', this.#endDrag)
    this.#mouseSelect()
    this.#scroll.addEventListener('pointerdown', e => { this.#dragging = e.button === 0; this.#tapAt = Date.now(); this.#lastLoc = null; if (this.#keepOn && !this.#pick) { const ranged = this.#keep?.ranged; this.dropKept(); if (ranged) this.emit('selection', null) } }, true)
    document.addEventListener('copy', this.#onCopy)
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
      this.#arrange(i, textDiv, entry.textLayer.textDivs, tc, vp1)
      this.#drawHighlights(i); this.#drawKeep(i); this.#drawPick(i)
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
    el.querySelector('.textLayer')?.remove(); const m = this.#maps.get(i); if (m) m.divs = null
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
      if (this.#press) { this.#press.wait = true; return } // the mouse is still down: the menu comes when you let go
      const sel = document.getSelection()
      if (!sel || sel.isCollapsed || !this.#root.contains(sel.anchorNode)) {
        // Lost by itself (focus moved, redraw)? Then the mark takes over. Only a tap on the page AFTER selecting lets go of it:
        // the press that made the selection must not count, or opening Search quickly would lose the passage.
        const letGo = this.#dragging || (this.#tapAt > this.#keepAt && Date.now() - this.#tapAt <= 700)
        if (this.#keep && !this.#keepOn && !letGo) this.#showKeep(true)
        this.emit('selection', null); return
      }
      const got = this.#cover(...this.#ends(sel.getRangeAt(0))), text = got.text.replace(/\s+/g, ' ').trim()
      if (!text) { this.emit('selection', null); return }
      this.#picked(got, text)
    }, 220)
  }
  #dragging = false
  #endDrag = () => { this.#dragging = false }

  /**
   * Selecting with the mouse. The browser is asked to leave it to us: a press in the empty space above, below or beside a line
   * means the letter next to the pointer, on every system, and the passage ends exactly where the pointer is. Double and
   * triple click, Shift+click, touch and the keyboard stay with the browser.
   */
  #press = null // { from, xy, moved }
  #mouseSelect() {
    const s = this.#scroll
    s.addEventListener('mousedown', e => {
      this.#press = null
      if (e.button || e.detail > 1 || e.shiftKey || this.#pick || e.target.closest?.('button, a, input, .hl, .margin-note')) return
      if (e.clientX - s.getBoundingClientRect().left > s.clientWidth || !e.target.closest?.('.pdf-pages, .pdf-scroll')) return // the scroll bar
      const from = this.#spotAt(e.clientX, e.clientY) || this.#spotAt(...this.#ontoPage(e.clientX, e.clientY)); if (!from) return
      this.#press = { from, x0: e.clientX, y0: e.clientY, xy: null }
      e.preventDefault() // or the browser goes on selecting by itself as soon as the pointer leaves the page
      if (document.activeElement !== document.body) document.activeElement?.blur?.() // what a press on the page does anyway
      document.getSelection()?.removeAllRanges()
    })
    this._drag = e => {
      const p = this.#press; if (!p) return
      if (!(e.buttons & 1)) { this.#stopDrag(); return }
      if (document.querySelector('.snip-layer.dragging')) { clearInterval(p.timer); this.#press = null; document.getSelection()?.removeAllRanges(); return } // held still first: this drag draws a box
      if (!p.xy && Math.hypot(e.clientX - p.x0, e.clientY - p.y0) < 3) return
      p.xy = [e.clientX, e.clientY]; this.#stretch()
      const v = s.getBoundingClientRect(), d = e.clientY < v.top + 14 ? e.clientY - v.top - 14 : e.clientY > v.bottom - 14 ? e.clientY - v.bottom + 14 : 0
      p.speed = Math.max(-36, Math.min(36, d * 1.6)); if (d) p.timer ??= setInterval(() => { if (!this.#press?.speed) return; s.scrollTop += this.#press.speed; this.#stretch() }, 16); else { clearInterval(p.timer); p.timer = null }
    }
    window.addEventListener('mousemove', this._drag); window.addEventListener('mouseup', this.#stopDrag); window.addEventListener('blur', this.#stopDrag)
  }
  #stopDrag = () => { const p = this.#press; if (!p) return; clearInterval(p.timer); this.#press = null; if (p.wait) this.#onSelChange() }
  #turned = q => this.#maps.has(q.p) && !this.#maps.get(q.p).map.at.has(q.k) // text that runs upwards, e.g. beside the axis of a chart: not in the lines of the page
  #stretch() {
    const p = this.#press, v = this.#scroll.getBoundingClientRect(), x = Math.max(v.left + 2, Math.min(v.left + this.#scroll.clientWidth - 2, p.xy[0])), y = Math.max(v.top + 2, Math.min(v.top + this.#scroll.clientHeight - 2, p.xy[1]))
    const n = q => this.#maps.get(q.p)?.divs?.[q.k]?.firstChild, side = this.#turned(p.from), to = this.#spotAt(x, y, side) || (side ? null : this.#spotAt(...this.#ontoPage(x, y), side)); if (!to) return
    const a = n(p.from), z = n(to)
    if (side) { // whole pieces
      if (to.p !== p.from.p || !a?.isConnected || !z?.isConnected || Math.hypot(x - p.x0, y - p.y0) < 8) return
      const back = to.k < p.from.k; document.getSelection().setBaseAndExtent(a, back ? a.length : 0, z, back ? 0 : z.length); return
    }
    if (a?.isConnected && z?.isConnected) document.getSelection().setBaseAndExtent(a, p.from.off, z, to.off)
  }
  /** The nearest point that lies on a page (the pointer is beside the pages or between two of them). */
  #ontoPage(x, y) {
    let best = [x, y], d = Infinity
    for (const i of this.#rendered.keys()) {
      const r = this.#pages[i].el.getBoundingClientRect(), px = Math.max(r.left + 3, Math.min(r.right - 3, x)), py = Math.max(r.top + 3, Math.min(r.bottom - 3, y)), k = Math.hypot(px - x, py - y)
      if (k < d) { d = k; best = [px, py] }
    }
    return best
  }
  /** The character under (or next to) a point of the screen: { p, k, off }, or null when there is no text there. side: only text that runs upwards (true) or only text in lines (false). */
  #spotAt(x, y, side = null) {
    let d = document.elementFromPoint(x, y)?.closest?.('.textLayer > span')
    if (d && side != null && this.#turned({ p: d._p, k: d._k }) !== side) d = document.elementsFromPoint(x, y).find(e => e._k != null && e.matches('.textLayer > span') && this.#turned({ p: e._p, k: e._k }) === side)
    const n = d?.firstChild
    if (d?._k == null || n?.nodeType !== 3 || !this.#maps.has(d._p)) return null
    const R = document.createRange(); R.setStart(n, 0)
    const w = o => { if (!o) return R.getBoundingClientRect().left; R.setEnd(n, o); return R.getBoundingClientRect().right }
    R.setEnd(n, n.length); const box = R.getBoundingClientRect()
    if (x <= box.left) return { p: d._p, k: d._k, off: 0 }
    if (x >= box.right) return { p: d._p, k: d._k, off: n.length }
    let lo = 0, hi = n.length // the last character that starts left of the point
    while (hi - lo > 1) { const m = (lo + hi) >> 1; if (w(m) <= x) lo = m; else hi = m }
    const a = lo ? w(lo) : box.left, b = w(lo + 1)
    return { p: d._p, k: d._k, off: x - a > b - x ? lo + 1 : lo }
  }
  /** Hand a selected passage to the app: text, place on the page(s), surrounding text. */
  #picked({ rects, page }, text, extra = {}) {
    const pt = (this.#textCache.get(page) || '').replace(/\s+/g, ' '), at = pt.indexOf(text.slice(0, 40))
    const context = at >= 0 ? pt.slice(Math.max(0, at - 300), at + text.length + 300) : ''
    const anchor = this.#anchor({ page, rects })
    if (rects.length) { this.#keep = extra.ranged ? { ...anchor, ranged: true } : anchor; this.#keepAt = Date.now(); this.#showKeep(!!extra.ranged) }
    this.emit('selection', { text, anchor, rect: this.#screenRect(rects), context })
  }

  // ---------- 8.15: the text layer in the order you see ----------
  // The browser selects "from this piece of the file to that piece". In a PDF the pieces are stored in any order, and the space
  // between lines and beside them belongs to nobody: a press there meant "from the top of the page". So the pieces are put in
  // reading order, and each one also owns the empty space around it (invisible padding; the letters do not move).
  #maps = new Map() // page → { map, divs } of the pages seen so far
  #arrange(i, root, divs, tc, vp1) {
    const W = vp1.width, H = vp1.height, bs = boxesOf(tc, vp1), s = this.#scale
    divs.forEach((d, k) => { // where pdf.js really put the letters
      const b = bs[k], x = parseFloat(d.style.left) / 100 * W, y = parseFloat(d.style.top) / 100 * H, h = b ? b.y1 - b.y0 : 0
      d._k = k; d._p = i
      if (!b || b.rot || !d.style.left.endsWith('%') || !d.style.top.endsWith('%')) return
      b.x1 += x - b.x0; b.x0 = x; b.y0 = y + (b.dy || 0); b.y1 = b.y0 + h
    })
    const map = mapPage(bs, W, H), m = parseFloat(root.style.getPropertyValue('--min-font-size')) || 1, frag = document.createDocumentFragment()
    for (const k of [...map.seq, ...map.rest]) {
      const d = divs[k], c = map.cell.get(k), b = map.box.get(k)
      if (!d || !b.s) continue
      if (c) {
        const sx = (parseFloat(d.style.getPropertyValue('--scale-x')) || 1) / m, l = (b.x0 - c.l) * s, t = (b.y0 - c.t) * s
        const over = 1 // neighbours overlap by a pixel, so rounding can never leave a crack between them
        d.style.padding = `${t * m}px ${((c.r - b.x1) * s + over) / sx}px ${((c.b - b.y1) * s + over) * m}px ${l / sx}px`
        d.style.margin = `${(b.dy || 0) * s - t}px 0 0 ${-l}px`
      }
      frag.append(d)
    }
    root.replaceChildren(frag)
    this.#maps.set(i, { map, divs })
  }
  /** The map of any page, on screen or not. */
  async #mapOf(i) {
    if (this.#maps.has(i)) return this.#maps.get(i)
    const page = await this.#pdf.getPage(i + 1), vp1 = page.getViewport({ scale: 1 }), tc = this.#visibleText(i, await page.getTextContent())
    const m = { map: mapPage(boxesOf(tc, vp1), vp1.width, vp1.height), divs: null }
    if (!this.#maps.has(i)) this.#maps.set(i, m)
    return this.#maps.get(i)
  }
  /** The two ends of a browser selection as places on the page: [{ p, k, off }, { p, k, off }]. */
  #ends(range) {
    const at = (n, off) => n.nodeType === 3 && n.parentElement?._k != null && this.#maps.has(n.parentElement._p) ? { p: n.parentElement._p, k: n.parentElement._k, off } : null
    let a = at(range.startContainer, range.startOffset), z = at(range.endContainer, range.endOffset)
    if (a && z) return [a, z]
    const inside = [...this.#pagesEl.querySelectorAll('.textLayer > span')].filter(d => d._k != null && d.textContent && range.intersectsNode(d))
    if (!inside.length) return [null, null]
    a ??= { p: inside[0]._p, k: inside[0]._k, off: 0 }; const l = inside.at(-1); z ??= { p: l._p, k: l._k, off: l.textContent.length }
    return [a, z]
  }
  /** Text and rectangles of everything between two places (also over several pages). Needs the maps of those pages. */
  #cover(a, z) {
    if (!a || !z) return { text: '', rects: [], page: this.#current }
    if (a.p === z.p && this.#turned(a) && this.#turned(z)) { // text that runs upwards: piece by piece
      const m = this.#maps.get(a.p), ks = m.map.rest.filter(k => k >= Math.min(a.k, z.k) && k <= Math.max(a.k, z.k) && m.map.box.get(k).s.trim() && m.divs?.[k]?.isConnected), pr = this.#pages[a.p].el.getBoundingClientRect()
      return { text: ks.map(k => m.map.box.get(k).s.trim()).join(' '), page: a.p, rects: ks.map(k => { const b = m.divs[k].getBoundingClientRect(); return { p: a.p, x: (b.left - pr.left) / pr.width, y: (b.top - pr.top) / pr.height, w: b.width / pr.width, h: b.height / pr.height } }) }
    }
    const map = p => this.#maps.get(p)?.map, rank = x => map(x.p)?.at.get(x.k) ?? 0
    if (a.p > z.p || (a.p === z.p && (rank(a) - rank(z) || a.off - z.off) > 0)) [a, z] = [z, a]
    const texts = [], rects = []
    for (let p = a.p; p <= z.p; p++) {
      const m = this.#maps.get(p); if (!m) continue
      const near = a.p === z.p ? [] : [1, -1, 2, -2].map(d => ({ d, map: map(p + d) })).filter(o => o.map) // over several pages: without running heads and page numbers
      const got = between(m.map, p === a.p ? a : null, p === z.p ? z : null, (k, off) => this.#xOf(p, k, off), near.length ? running(m.map, near) : null)
      if (got.text) texts.push(got.text)
      rects.push(...got.rects.map(r => ({ p, ...r })))
    }
    return { text: texts.join('\n'), rects, page: rects[0]?.p ?? a.p }
  }
  /** x of a character, measured on the letters on screen (null when the page is not on screen). */
  #xOf(p, k, off) {
    const m = this.#maps.get(p), n = m?.divs?.[k]?.firstChild
    if (!n?.isConnected || n.nodeType !== 3 || !off) return null
    const R = document.createRange(), pr = this.#pages[p].el.getBoundingClientRect(); R.setStart(n, 0); R.setEnd(n, Math.min(off, n.length))
    const r = R.getBoundingClientRect(); return r.width ? (r.right - pr.left) / pr.width * m.map.W : null
  }
  #screenRect(rects) {
    const b = { left: Infinity, top: Infinity, right: -Infinity, bottom: -Infinity }, v = this.#scroll.getBoundingClientRect()
    for (const r of rects) {
      const pr = this.#pages[r.p].el.getBoundingClientRect(), t = pr.top + r.y * pr.height
      if (rects.length > 1 && (t + r.h * pr.height < v.top || t > v.bottom)) continue // of a long passage, the part you can see
      b.left = Math.min(b.left, pr.left + r.x * pr.width); b.right = Math.max(b.right, pr.left + (r.x + r.w) * pr.width); b.top = Math.min(b.top, t); b.bottom = Math.max(b.bottom, t + r.h * pr.height)
    }
    if (b.left === Infinity) Object.assign(b, { left: v.left + v.width / 2 - 40, right: v.left + v.width / 2 + 40, top: v.top + v.height / 2, bottom: v.top + v.height / 2 + 20 })
    return { ...b, width: b.right - b.left, height: b.bottom - b.top }
  }
  /** Ctrl+C on the page: the text as you read it, line by line. */
  #onCopy = e => {
    const t = e.target; if (e.defaultPrevented || t?.closest?.('input, textarea, [contenteditable]')) return
    const sel = document.getSelection(), live = sel && !sel.isCollapsed && this.#root.contains(sel.anchorNode)
    const text = live ? this.#cover(...this.#ends(sel.getRangeAt(0))).text : this.#keepOn && this.#keep?.ranged && (!sel || sel.isCollapsed) ? this.#keepText : ''
    if (!text) return
    e.clipboardData.setData('text/plain', text); e.preventDefault()
  }
  #keepText = ''

  // ---------- 8.15: from here to there ----------
  #pick = null
  /**
   * Pick a passage by its first and its last word, with any scrolling in between. on: { from(), done(pages), miss(), cancel() }.
   * Clicks go to the picker until the second word is picked or cancelPick() is called.
   */
  pickRange(on = {}) {
    this.cancelPick(); this.clearSelection()
    const st = this.#pick = { on, from: null }
    st.click = async e => {
      if (e.button || e.target.closest?.('button, a')) return
      e.preventDefault(); e.stopPropagation()
      const w = this.#wordAt(e.clientX, e.clientY)
      if (!w) return on.miss?.()
      if (!st.from) { st.from = w; this.#drawPick(); return on.from?.() }
      this.#stopPick()
      const got = await this.#span(st.from, w), text = got.text.replace(/\s+/g, ' ').trim()
      this.#keepText = got.text
      if (text) this.#picked(got, text, { ranged: true })
      on.done?.(got)
    }
    st.move = e => { // a mouse shows the passage while you look for its end
      if (!st.from || e.pointerType === 'touch') return
      st.xy = [e.clientX, e.clientY]; st.raf ??= requestAnimationFrame(() => { st.raf = null; if (this.#pick === st) this.#preview(st) })
    }
    this.#scroll.addEventListener('click', st.click, true); this.#scroll.addEventListener('pointermove', st.move, { passive: true })
    this.#root.classList.add('picking')
  }
  get picking() { return !!this.#pick }
  cancelPick() { const st = this.#pick; if (!st) return; this.#stopPick(); this.dropKept(); st.on.cancel?.() }
  #stopPick() {
    const st = this.#pick; if (!st) return
    this.#pick = null; if (st.raf) cancelAnimationFrame(st.raf)
    this.#scroll.removeEventListener('click', st.click, true); this.#scroll.removeEventListener('pointermove', st.move)
    this.#root.classList.remove('picking'); this.#pagesEl.querySelectorAll('.pick-mark').forEach(e => e.remove())
  }
  /** The whole word under a point: { p, k, a, b } (piece, first and last character). */
  #wordAt(x, y) {
    const q = this.#spotAt(x, y, false), s = q && this.#maps.get(q.p).map.box.get(q.k).s
    if (!s?.trim()) return null
    let a = Math.min(q.off, s.length - 1), b
    while (a > 0 && /\s/.test(s[a])) a--
    b = a + 1
    while (a > 0 && !/\s/.test(s[a - 1])) a--
    while (b < s.length && !/\s/.test(s[b])) b++
    return { p: q.p, k: q.k, a, b }
  }
  async #span(v, w) {
    const [f, l] = this.#sorted(v, w)
    for (let p = f.p; p <= l.p; p++) await this.#mapOf(p)
    return this.#cover({ p: f.p, k: f.k, off: f.a }, { p: l.p, k: l.k, off: l.b })
  }
  #sorted(v, w) { const rank = x => this.#maps.get(x.p).map.at.get(x.k) ?? 0; return (v.p - w.p || rank(v) - rank(w) || v.a - w.a) > 0 ? [w, v] : [v, w] }
  #preview(st) {
    const w = this.#wordAt(...st.xy); if (!w || Math.abs(w.p - st.from.p) > 6) return
    const [f, l] = this.#sorted(st.from, w)
    for (let p = f.p; p <= l.p; p++) if (!this.#maps.has(p)) return
    this.#keep = this.#cover({ p: f.p, k: f.k, off: f.a }, { p: l.p, k: l.k, off: l.b }); this.#showKeep(true)
  }
  #drawPick(i = this.#pick?.from?.p) {
    const f = this.#pick?.from; if (!f || f.p !== i) return
    const r = this.#cover({ p: f.p, k: f.k, off: f.a }, { p: f.p, k: f.k, off: f.b }).rects[0]
    this.#pagesEl.querySelectorAll('.pick-mark').forEach(e => e.remove())
    if (r) this.#mark(i, r, 'pick-mark')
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
        if (!intersects(span.getBoundingClientRect(), bb)) continue
        const r = lettersOf(span) // without the empty space that belongs to it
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
    document.removeEventListener('selectionchange', this.#onSelChange); document.removeEventListener('copy', this.#onCopy)
    window.removeEventListener('pointerup', this.#endDrag); window.removeEventListener('blur', this.#endDrag)
    this.#stopDrag(); window.removeEventListener('mousemove', this._drag); window.removeEventListener('mouseup', this.#stopDrag); window.removeEventListener('blur', this.#stopDrag)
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

function lettersOf(span) { const R = document.createRange(); R.selectNodeContents(span); return R.getBoundingClientRect() }
