// Quotes (highlights) for the current book + global quotes library
import { h, icon, iconBtn, toast, confirmBox, escapeHTML, renderMarkdown } from './dom.js'
import { copyText } from './clip.js'
import { ONENOTE } from '../edition.js'
import { db, uid } from '../db.js'
import { shareText } from '../platform.js'
import { cardsButton } from './cards.js'

export const QUOTE_COLORS = ['yellow', 'green', 'blue', 'pink', 'purple']

export async function saveQuote(app, { text, anchor, color = 'yellow', note = '', style = 'highlight', image = null, quiet = false }) {
  if (!image && app.viewer?.cropAnchor) image = await app.viewer.cropAnchor(anchor).catch(() => null)
  const q = { id: uid(), bookId: app.book.id, bookTitle: app.book.title, author: app.book.author || '', text, anchor, color, style, image, note, label: app.labelFor?.(anchor) || app.locationLabel(), createdAt: Date.now() }
  await db.putQuote(q)
  await app.refreshHighlights()
  if (!quiet) toast(style === 'underline' ? 'Underlined' : 'Quote saved')
  if (ONENOTE) import('../onenote/send.js').then(m => m.autoHighlight(app.book, q)).catch(e => console.warn('onenote', e))
  return q
}

export class QuotesPanel {
  constructor(app) { this.app = app; this.el = h('div', { class: 'quotes-panel' }) }
  async render() {
    const quotes = await db.quotes(this.app.book.id)
    this.el.replaceChildren(
      h('div', { class: 'panel-toolbar' },
        h('span', { class: 'muted' }, `${quotes.length} quote${quotes.length === 1 ? '' : 's'}`),
        h('div', { class: 'spacer' }),
        quotes.length ? h('button', { class: 'btn primary', title: 'Go through your highlights and underlines one by one with AI explanations', onclick: () => this.app.explainQuotes() }, icon('sparkles', 15), ' Explain one by one') : null,
        quotes.length ? iconBtn('download', 'Export highlights & notes (OneNote, Markdown, PDF, CSV)', async () => (await import('./exporter.js')).openExport({ bookId: this.app.book.id, title: this.app.book.title })) : null),
      quotes.length ? null : h('div', { class: 'empty' }, h('p', {}, 'No quotes yet.'), h('p', { class: 'muted small' }, 'Select text (or lasso it) and tap “Quote” to save it with a color.')),
      ...quotes.map(q => quoteCard(q, {
        onGo: () => this.app.goToAnchor(q.anchor),
        onChange: async () => { await this.app.refreshHighlights(); this.render() },
        onNote: () => this.app.notes.edit(null, { excerpt: q.text, image: q.image, anchor: q.anchor, label: q.label }),
        onExplain: () => this.app.explainQuotes(q.id),
      })))
  }
}

const COLOR_NAME = { yellow: 'Yellow', green: 'Green', blue: 'Blue', pink: 'Pink', purple: 'Purple' }
/** One highlight: passage, book + location, colour, note — with Open passage first. */
export function quoteCard(q, { onGo, onChange, onNote, onExplain, showBook } = {}) {
  const colorRow = h('div', { class: 'color-row', role: 'group', 'aria-label': 'Recolour' }, QUOTE_COLORS.map(c =>
    h('button', { class: `swatch sw-${c} ${q.color === c ? 'on' : ''}`, title: COLOR_NAME[c] || c, 'aria-label': COLOR_NAME[c] || c, onclick: async () => { q.color = c; await db.putQuote(q); onChange?.() } })))
  const where = [showBook ? q.bookTitle : '', q.label || (q.anchor?.page != null ? `p. ${q.anchor.page + 1}` : '')].filter(Boolean).join(' · ')
  return h('div', { class: `card quote-card qc-${q.color}${q.style === 'underline' ? ' qs-underline' : ''}` },
    h('div', { class: 'qc-head' },
      h('span', { class: `qc-color sw-${q.color || 'yellow'}`, title: (COLOR_NAME[q.color] || 'Yellow') + (q.style === 'underline' ? ' underline' : ' highlight') }),
      h('span', { class: 'qc-where', title: where }, where || 'Highlight'),
      q.createdAt ? h('span', { class: 'muted small qc-date' }, new Date(q.createdAt).toLocaleDateString()) : null,
      h('div', { class: 'spacer' }),
      onGo ? h('button', { class: 'btn small primary qc-open', title: 'Open the book at this passage', onclick: onGo }, icon('book', 13), ' Open passage') : null),
    q.image ? h('img', { class: 'quote-img', src: q.image, alt: 'Captured region', onclick: onGo }) : null,
    h('blockquote', { class: 'quote-text', onclick: onGo }, q.text),
    q.note ? h('div', { class: 'quote-note md', html: renderMarkdown(q.note) }) : null,
    q.explanation ? h('details', { class: 'quote-expl' }, h('summary', {}, 'AI explanation'), h('div', { class: 'md', html: renderMarkdown(q.explanation) })) : null,
    h('div', { class: 'card-foot' },
      colorRow,
      h('div', { class: 'spacer' }),
      onExplain ? iconBtn('sparkles', 'Explain with AI', onExplain) : null,
      onNote ? iconBtn('note', q.note ? 'Edit note' : 'Add note', onNote) : null,
      cardsButton(() => ({ text: q.text + (q.note ? '\n\nNote: ' + q.note : ''), context: q.text, book: { id: q.bookId, title: q.bookTitle, author: q.author }, anchor: q.anchor, source: 'Highlight' }), 'Flashcard'),
      iconBtn('copy', 'Copy with source', () => { copyText(`“${q.text}” — ${q.author ? q.author + ', ' : ''}${q.bookTitle}${q.label ? ', ' + q.label : ''}`, 'Copied with source') }),
      iconBtn('share', 'Share', () => shareText(`“${q.text}”\n— ${q.author ? q.author + ', ' : ''}${q.bookTitle}`, q.bookTitle)),
      iconBtn('trash', 'Delete highlight', async () => {
        const copy = { ...q }
        await db.deleteQuote(q.id); onChange?.()
        toast('Highlight deleted', 7000, { label: 'Undo', run: async () => { await db.putQuote(copy); onChange?.() } })
      })))
}

/** All highlights from every book. Remembers search, filters and scroll, so Back from a passage returns here. */
export async function quotesLibraryView(onBack, openBook) {
  const ss = k => sessionStorage.getItem('marginalia.hl.' + k) || ''
  const list = h('div', { class: 'quotes-lib-list' })
  const count = h('span', { class: 'muted small' })
  const search = h('input', { class: 'input', placeholder: 'Search highlights and their notes…', type: 'search', 'aria-label': 'Search highlights', value: ss('q') })
  const all = await db.quotes()
  const books = [...new Map(all.map(x => [x.bookId, x.bookTitle])).entries()].sort((a, b) => String(a[1]).localeCompare(String(b[1])))
  const bookSel = h('select', { class: 'mini-select', 'aria-label': 'Book' }, h('option', { value: '' }, 'All books'), books.map(([id, t]) => h('option', { value: id, selected: ss('book') === id }, t)))
  const colorSel = h('select', { class: 'mini-select', 'aria-label': 'Colour' }, h('option', { value: '' }, 'All colours'), QUOTE_COLORS.map(c => h('option', { value: c, selected: ss('color') === c }, COLOR_NAME[c])), h('option', { value: '_note', selected: ss('color') === '_note' }, 'With a note'))
  const body = h('div', { class: 'quotes-lib-body' })
  const render = async (keepScroll = false) => {
    const data = await db.quotes()
    const q = search.value.trim().toLowerCase(), b = bookSel.value, c = colorSel.value
    sessionStorage.setItem('marginalia.hl.q', search.value); sessionStorage.setItem('marginalia.hl.book', b); sessionStorage.setItem('marginalia.hl.color', c)
    const f = data.filter(x => (!b || x.bookId === b) && (!c || (c === '_note' ? !!x.note : x.color === c)) && (!q || (x.text + ' ' + x.bookTitle + ' ' + (x.note || '')).toLowerCase().includes(q)))
      .sort((x, y) => (y.createdAt || 0) - (x.createdAt || 0))
    count.textContent = `${f.length} highlight${f.length === 1 ? '' : 's'}`
    const top = body.scrollTop
    list.replaceChildren(...(f.length ? f.map(x => quoteCard(x, { showBook: true, onGo: () => { sessionStorage.setItem('marginalia.hl.scroll', String(body.scrollTop)); openBook(x.bookId, x.anchor) }, onChange: () => render(true) }))
      : [h('div', { class: 'empty' }, data.length ? 'No highlights match these filters.' : 'No highlights yet — select text in a book and choose Highlight.')]))
    if (keepScroll) body.scrollTop = top
  }
  search.addEventListener('input', () => render()); bookSel.onchange = colorSel.onchange = () => render()
  body.append(h('div', { class: 'hl-filters' }, search, bookSel, colorSel, count), list)
  await render()
  requestAnimationFrame(() => { body.scrollTop = +ss('scroll') || 0 })
  return h('div', { class: 'screen quotes-lib' },
    h('header', { class: 'topbar' }, iconBtn('back', 'Back', onBack), h('h2', {}, 'Highlights'), h('div', { class: 'spacer' }),
      h('button', { class: 'btn', onclick: async () => (await import('./exporter.js')).openExport() }, icon('download', 15), ' Export')),
    body)
}

// ---------------------------------------------------------------- highlight menu (tap a highlight, or right after highlighting)
let hlMenu = null
export function closeHighlightMenu() { hlMenu?.close() }
/**
 * A small sheet for one highlight: colour / underline, a quick note (LaTeX allowed, saved as you type),
 * full LaTeX note, Explain / Ask AI, copy, delete.  Phone: bottom sheet; desktop: docked at the bottom of the page.
 */
export function openHighlightMenu(app, q, { fresh = false, full = false, focusNote = false } = {}) {
  closeHighlightMenu()
  let saveT = 0
  const orig = q.note || ''
  const save = async () => { await db.putQuote(q); await app.refreshHighlights(); if (app.panelName === 'quotes') app.quotes?.render?.() }
  const preview = h('div', { class: 'md hl-note-preview' })
  const paint = () => { const t = ta.value.trim(); preview.hidden = !/[$\\]/.test(t); if (!preview.hidden) preview.innerHTML = renderMarkdown(t) }
  const ta = h('textarea', { class: 'hl-note', rows: 2, placeholder: 'Add a note to this highlight…  (LaTeX: $x^2$)' })
  ta.value = q.note || ''
  ta.addEventListener('input', () => { q.note = ta.value; paint(); ta.style.height = 'auto'; ta.style.height = Math.min(160, ta.scrollHeight) + 'px'; clearTimeout(saveT); saveT = setTimeout(save, 400) })
  const math = mathBar(ta)
  const colors = h('div', { class: 'color-dots' }, QUOTE_COLORS.map(c => h('button', { class: `swatch sw-${c}${q.color === c && q.style !== 'underline' ? ' on' : ''}`, title: c, onclick: async () => { q.color = c; q.style = 'highlight'; await save(); open() } })),
    h('button', { class: 'pill' + (q.style === 'underline' ? ' on' : ''), title: 'Underline instead of highlight', onclick: async () => { q.style = q.style === 'underline' ? 'highlight' : 'underline'; await save(); open() } }, h('u', {}, 'U'), 'Underline'))
  const sel = { text: q.text, anchor: q.anchor, context: '' }
  // 8.3: one short bar — Edit note · Color · Ask AI · More · ×  (More = everything: explain, cards, copy, cite, delete)
  const expand = focusNote => { el.classList.remove('compact'); if (focusNote) setTimeout(() => ta.focus(), 30) }
  const dot = h('i', { class: `hl-dot sw-${q.color || 'yellow'}` + (q.style === 'underline' ? ' ul' : '') })
  const inlineColors = h('div', { class: 'hl-colors-inline', hidden: true, role: 'group', 'aria-label': 'Highlight colour' },
    ...QUOTE_COLORS.map(c => h('button', { class: `swatch sw-${c}${q.color === c && q.style !== 'underline' ? ' on' : ''}`, title: c[0].toUpperCase() + c.slice(1), 'aria-label': c, onclick: async () => { q.color = c; q.style = 'highlight'; await save(); repaint() } })),
    h('button', { class: 'pill small' + (q.style === 'underline' ? ' on' : ''), title: 'Underline instead of highlight', onclick: async () => { q.style = q.style === 'underline' ? 'highlight' : 'underline'; await save(); repaint() } }, h('u', {}, 'U')))
  const repaint = () => {
    dot.className = `hl-dot sw-${q.color || 'yellow'}` + (q.style === 'underline' ? ' ul' : '')
    inlineColors.querySelectorAll('.swatch').forEach(b => b.classList.toggle('on', b.classList.contains('sw-' + q.color) && q.style !== 'underline'))
    inlineColors.querySelector('.pill').classList.toggle('on', q.style === 'underline')
  }
  const compact = h('div', { class: 'hl-compact-wrap' }, h('div', { class: 'hl-compact' },
    fresh ? h('span', { class: 'hl-done', title: 'Highlighted' }, dot, '✓') : dot,
    h('button', { class: 'pill hl-primary', title: 'Write or edit the note on this highlight (LaTeX toolbar included)', onclick: () => expand(true) }, icon('note', 15), q.note ? 'Edit note' : 'Add note'),
    h('button', { class: 'pill', title: 'Colour or underline', 'aria-expanded': 'false', onclick: e => { inlineColors.hidden = !inlineColors.hidden; e.currentTarget.setAttribute('aria-expanded', String(!inlineColors.hidden)) } }, h('i', { class: 'hl-rainbow' }), 'Color'),
    app.askWindow ? h('button', { class: 'pill', onclick: () => { close(); app.askWindow(sel) } }, icon('message', 15), 'Ask AI') : null,
    h('button', { class: 'pill', title: 'Explain, flashcards, copy, cite, delete…', onclick: () => expand(false) }, icon('more', 15), h('span', { class: 'lbl' }, 'More')),
    h('button', { class: 'icon-btn hl-x', title: 'Close (Esc)', 'aria-label': 'Close', onclick: () => close() }, icon('x', 15))), inlineColors)
  const el = h('div', { class: 'hl-menu' + (full ? '' : ' compact'), role: 'dialog', onpointerdown: e => e.stopPropagation() },
    compact,
    h('div', { class: 'hl-head' }, icon('quote', 15), h('b', {}, fresh ? 'Highlighted' : 'Highlight'), h('span', { class: 'muted small hl-snip' }, `“${q.text.length > 80 ? q.text.slice(0, 80) + '…' : q.text}”`), h('div', { class: 'spacer' }), iconBtn('x', 'Close', () => close())),
    colors,
    h('div', { class: 'hl-note-wrap' }, ta, math, preview),
    h('div', { class: 'hl-actions' },
      h('button', { class: 'pill', title: 'Open a full note (LaTeX editor) with this passage', onclick: () => { close(); app.notes.edit(null, { excerpt: q.text, image: q.image, anchor: q.anchor, label: q.label, body: q.note ? q.note + '\n\n' : '' }) } }, icon('note', 15), 'Full note'),
      app.askWindow ? h('button', { class: 'pill', onclick: () => { close(); app.askWindow(sel, 'explain') } }, icon('sparkles', 15), 'Explain') : null,
      app.askWindow ? h('button', { class: 'pill', onclick: () => { close(); app.askWindow(sel) } }, icon('message', 15), 'Ask AI') : null,
      h('button', { class: 'pill', title: 'Make flashcards from this highlight (Daily review)', onclick: async () => { const { makeCards } = await import('./cards.js'); makeCards({ text: q.text + (q.note ? `\nMy note: ${q.note}` : ''), book: { id: q.bookId, title: q.bookTitle }, anchor: q.anchor, source: 'highlight', n: 2 }) } }, icon('cards', 15), 'Cards'),
      h('button', { class: 'pill', onclick: () => copyText(q.note ? `“${q.text}”\n\nNote: ${q.note}` : `“${q.text}”`, 'Copied') }, icon('copy', 15), 'Copy'),
      ONENOTE ? h('button', { class: 'pill', title: 'Send this highlight (and its note) to OneNote as a page', onclick: async () => { const { insertToOneNote } = await import('../onenote/send.js'); insertToOneNote({ title: `${q.bookTitle || 'Highlight'} — ${q.text.slice(0, 50)}${q.text.length > 50 ? '…' : ''}`, md: `> ${q.text.replace(/\n/g, '\n> ')}${q.note ? `\n\n${q.note}` : ''}`, image: q.image && !q.text ? q.image : null, source: { book: q.bookTitle, where: q.label } }) } }, icon('send', 15), 'Insert to OneNote') : null,
      h('button', { class: 'pill', title: 'Copy the quote with an in-text citation (APA/MLA/Chicago… — set the style in Cite this book)', onclick: () => app.citeSelection?.(q.text, q.anchor) }, icon('quote', 15), 'Cite'),
      h('button', { class: 'pill danger', onclick: async () => {
        // 8.3: delete at once, with Undo (the record is put back exactly as it was)
        const copy = { ...q }
        await db.deleteQuote(q.id); await app.refreshHighlights(); close(); if (app.panelName === 'quotes') app.quotes?.render?.()
        toast('Highlight deleted', 7000, { label: 'Undo', run: async () => { await db.putQuote(copy); await app.refreshHighlights(); if (app.panelName === 'quotes') app.quotes?.render?.(); toast('Highlight restored') } })
      } }, icon('trash', 15), 'Delete')))
  const host = app.viewerWrap || document.body
  el._close = close
  host.append(el)
  paint()
  if (focusNote) setTimeout(() => ta.focus(), 60)
  const away = e => { if (!el.contains(e.target) && !e.target.closest?.('.modal-wrap, .ctx-menu')) close() }
  const key = e => { if (e.key === 'Escape') { e.stopPropagation(); close() } }
  setTimeout(() => { document.addEventListener('pointerdown', away, true); document.addEventListener('touchstart', away, true); document.addEventListener('keydown', key) }, 50)
  function open() { openHighlightMenu(app, q, { fresh, full: true }) }
  function close() {
    clearTimeout(saveT); if ((q.note || '') !== orig) save()
    document.removeEventListener('pointerdown', away, true); document.removeEventListener('touchstart', away, true); document.removeEventListener('keydown', key)
    el.remove(); if (hlMenu?.el === el) hlMenu = null
  }
  hlMenu = { el, close }
  return hlMenu
}

/** A row of LaTeX buttons for typing math on a phone (works anywhere there is a textarea). */
export function mathBar(ta, { compact = true } = {}) {
  const ins = (before, after = '', inner = '') => {
    const s = ta.selectionStart ?? ta.value.length, e = ta.selectionEnd ?? s
    const mid = ta.value.slice(s, e) || inner
    ta.setRangeText(before + mid + after, s, e, 'end')
    const pos = s + before.length + mid.length
    if (!ta.value.slice(s, e) && inner === '') ta.setSelectionRange(s + before.length, s + before.length)
    else ta.setSelectionRange(pos, pos)
    ta.focus(); ta.dispatchEvent(new Event('input', { bubbles: true }))
  }
  const K = [
    ['$x$', 'Inline math', () => ins('$', '$')], ['$$', 'Display math (own line)', () => ins('\n$$\n', '\n$$\n')],
    ['a/b', 'Fraction', () => ins('\\frac{', '}{}')], ['x²', 'Power', () => ins('^{', '}')], ['xᵢ', 'Subscript', () => ins('_{', '}')],
    ['√', 'Square root', () => ins('\\sqrt{', '}')], ['Σ', 'Sum', () => ins('\\sum_{i=1}^{n} ')], ['∫', 'Integral', () => ins('\\int_{a}^{b} ', ' \\,dx')],
    ['∂', 'Partial', () => ins('\\partial ')], ['lim', 'Limit', () => ins('\\lim_{x \\to ', '}')], ['E[·]', 'Expectation', () => ins('\\mathbb{E}[', ']')],
    ['α', 'alpha', () => ins('\\alpha ')], ['β', 'beta', () => ins('\\beta ')], ['σ', 'sigma', () => ins('\\sigma ')], ['μ', 'mu', () => ins('\\mu ')],
    ['Δ', 'Delta', () => ins('\\Delta ')], ['θ', 'theta', () => ins('\\theta ')], ['λ', 'lambda', () => ins('\\lambda ')], ['ρ', 'rho', () => ins('\\rho ')], ['π', 'pi', () => ins('\\pi ')],
    ['≤', 'less or equal', () => ins('\\le ')], ['≥', 'greater or equal', () => ins('\\ge ')], ['≠', 'not equal', () => ins('\\neq ')], ['≈', 'approximately', () => ins('\\approx ')],
    ['→', 'arrow', () => ins('\\to ')], ['∞', 'infinity', () => ins('\\infty ')], ['·', 'times', () => ins('\\cdot ')], ['±', 'plus-minus', () => ins('\\pm ')],
  ]
  return h('div', { class: 'math-bar' + (compact ? ' compact' : ''), title: 'Math keys (LaTeX)' },
    K.map(([l, t, f]) => h('button', { class: 'mk', type: 'button', title: t, onpointerdown: e => e.preventDefault(), onclick: f }, l)))
}
