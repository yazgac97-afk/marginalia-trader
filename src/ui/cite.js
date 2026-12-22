// Citations & bibliography: APA 7, MLA 9, Chicago, Harvard, BibTeX. Book details come only from the book
// file itself or from what you type / confirm — Open Library (ISBN or title) and Crossref (DOI) lookups are
// shown as suggestions with their source; nothing is invented.
import { h, icon, toast, modal } from './dom.js'
import { db } from '../db.js'
import { copyText, copyForOffice } from './clip.js'
import { saveTextFile } from '../platform.js'

export const STYLES = [['apa', 'APA 7'], ['mla', 'MLA 9'], ['chicago', 'Chicago'], ['harvard', 'Harvard'], ['bibtex', 'BibTeX']]
const style = () => localStorage.getItem('marginalia.citeStyle') || 'apa'

// ---------------------------------------------------------------- names
export function parseAuthors(s) {
  s = String(s || '').trim()
  if (!s) return []
  let parts
  if (s.includes(';')) parts = s.split(';')
  else if (/^[^,]+,\s*[^,]+$/.test(s) && !/\s(and|&|ve)\s/i.test(s) && s.split(',')[1].trim().split(/\s+/).length <= 2 && !s.split(',')[0].trim().includes(' ')) parts = [s]
  else parts = s.split(/\s*,\s*|\s+(?:and|&|ve)\s+/i)
  return parts.map(p => p.trim()).filter(Boolean).map(p => {
    if (p.includes(',')) { const [family, given] = p.split(',').map(x => x.trim()); return { family, given } }
    const w = p.split(/\s+/)
    return w.length === 1 ? { family: w[0], given: '' } : { family: w[w.length - 1], given: w.slice(0, -1).join(' ') }
  })
}
const initials = g => g.split(/[\s-]+/).filter(Boolean).map(x => x[0].toLocaleUpperCase('tr') + '.').join(' ')
const fullName = a => [a.given, a.family].filter(Boolean).join(' ')
const invName = a => a.given ? `${a.family}, ${a.given}` : a.family
const ord = n => { n = +n; if (!n || n === 1) return ''; const s = ['th', 'st', 'nd', 'rd'], v = n % 100; return n + (s[(v - 20) % 10] || s[v] || s[0]) }

/** Citation details of a book: saved fields, else what the book record knows. */
export function citeData(book) {
  const c = book.cite || {}
  return {
    type: c.type || (book.format === 'article' ? 'web' : 'book'),
    authors: c.authors ?? book.author ?? '', title: c.title ?? book.title ?? '', subtitle: c.subtitle || '',
    year: c.year ?? (book.published ? String(new Date(book.published).getFullYear() || '') : ''), date: c.date || book.published || '',
    publisher: c.publisher || '', place: c.place || '', edition: c.edition || '', isbn: c.isbn || '', doi: c.doi || '',
    url: c.url ?? book.sourceUrl ?? '', site: c.site ?? book.site ?? '', accessed: c.accessed || '', source: c.source || '',
  }
}

const it = s => s ? `*${s}*` : ''
const fullTitle = d => d.subtitle ? `${d.title}: ${d.subtitle}` : d.title
const end = s => s && !/[.?!]$/.test(s) ? s + '.' : s
const doiUrl = d => d.doi ? `https://doi.org/${d.doi.replace(/^https?:\/\/(dx\.)?doi\.org\//, '')}` : d.url

/** Bibliography entry (Markdown, *italics*). */
export function formatRef(d, st = style()) {
  const A = parseAuthors(d.authors), yr = d.year || 'n.d.'
  if (st === 'bibtex') return bibtex(d)
  if (st === 'apa') {
    const names = A.map(a => `${a.family}${a.given ? ', ' + initials(a.given) : ''}`)
    const au = names.length > 20 ? [...names.slice(0, 19), '… ' + names[names.length - 1]].join(', ') : names.length > 1 ? names.slice(0, -1).join(', ') + ', & ' + names[names.length - 1] : names[0] || ''
    if (d.type === 'web') {
      const dt = d.date ? new Date(d.date) : null
      const when = dt && !isNaN(dt) ? `${dt.getFullYear()}, ${dt.toLocaleString('en-US', { month: 'long' })} ${dt.getDate()}` : yr
      return `${au ? au + ' ' : ''}(${when}). ${it(fullTitle(d))}. ${d.site ? end(d.site) + ' ' : ''}${d.url}`.trim()
    }
    return `${au ? end(au) + ' ' : ''}(${yr}). ${it(fullTitle(d))}${d.edition && +d.edition > 1 ? ` (${ord(d.edition)} ed.)` : ''}. ${d.publisher ? end(d.publisher) : ''}${doiUrl(d) ? ' ' + doiUrl(d) : ''}`.replace(/\s+/g, ' ').trim()
  }
  if (st === 'mla') {
    const au = A.length === 0 ? '' : A.length === 1 ? invName(A[0]) : A.length === 2 ? `${invName(A[0])}, and ${fullName(A[1])}` : `${invName(A[0])}, et al`
    if (d.type === 'web') return `${au ? end(au) + ' ' : ''}“${fullTitle(d)}.” ${it(d.site)}${d.date ? ', ' + new Date(d.date).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }) : ''}, ${d.url.replace(/^https?:\/\//, '')}.`
    return `${au ? end(au) + ' ' : ''}${it(fullTitle(d))}. ${d.edition && +d.edition > 1 ? ord(d.edition) + ' ed., ' : ''}${d.publisher ? d.publisher + ', ' : ''}${yr}.`
  }
  if (st === 'chicago') {
    const au = A.length === 0 ? '' : A.length === 1 ? invName(A[0]) : A.length <= 10 ? [invName(A[0]), ...A.slice(1, -1).map(fullName)].join(', ') + ', and ' + fullName(A[A.length - 1]) : invName(A[0]) + ' et al'
    if (d.type === 'web') return `${au ? end(au) + ' ' : ''}“${fullTitle(d)}.” ${d.site ? end(d.site) + ' ' : ''}${d.date ? new Date(d.date).toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric' }) + '. ' : ''}${d.url}.`
    return `${au ? end(au) + ' ' : ''}${it(fullTitle(d))}. ${d.edition && +d.edition > 1 ? ord(d.edition) + ' ed. ' : ''}${d.place ? d.place + ': ' : ''}${d.publisher ? d.publisher + ', ' : ''}${yr}.${d.doi ? ' ' + doiUrl(d) + '.' : ''}`
  }
  // harvard
  const au = A.length ? (A.length > 1 ? A.slice(0, -1).map(a => `${a.family}, ${initials(a.given)}`).join(', ') + ' and ' : '') + `${A[A.length - 1].family}, ${initials(A[A.length - 1].given)}` : ''
  if (d.type === 'web') return `${au ? au + ' ' : ''}(${yr}) ${it(fullTitle(d))}. Available at: ${d.url}${d.accessed ? ` (Accessed: ${d.accessed})` : ''}.`
  return `${au ? au + ' ' : ''}(${yr}) ${it(fullTitle(d))}. ${d.edition && +d.edition > 1 ? ord(d.edition) + ' edn. ' : ''}${d.place ? d.place + ': ' : ''}${d.publisher ? end(d.publisher) : ''}`.trim()
}

/** In-text citation, e.g. (Hull, 2018, p. 12). */
export function inText(d, page, st = style()) {
  const A = parseAuthors(d.authors), yr = d.year || 'n.d.'
  const fam = A.length === 0 ? (d.title.split(/\s+/).slice(0, 3).join(' ')) : A.length === 1 ? A[0].family : A.length === 2 ? `${A[0].family} ${st === 'apa' ? '&' : 'and'} ${A[1].family}` : `${A[0].family} et al.`
  const p = page != null && page !== '' ? page : null
  if (st === 'mla') return `(${fam}${p ? ' ' + p : ''})`
  if (st === 'chicago') return `${A.length ? A.map(fullName).slice(0, 3).join(', ') : ''}, ${it(fullTitle(d))}${d.publisher || d.year ? ` (${[d.place && d.place + ':', d.publisher, d.year].filter(Boolean).join(' ')})` : ''}${p ? ', ' + p : ''}.`
  if (st === 'bibtex') return `\\cite${p ? `[p.~${p}]` : ''}{${bibKey(d)}}`
  return `(${fam}, ${yr}${p ? `, p. ${p}` : ''})`
}

export const bibKey = d => { const A = parseAuthors(d.authors); return `${(A[0]?.family || 'anon').normalize('NFD').replace(/[^\w]/g, '').toLowerCase()}${d.year || ''}${(d.title.match(/[\p{L}]{4,}/u)?.[0] || 'x').normalize('NFD').replace(/[^\w]/g, '').toLowerCase()}` }
function bibtex(d) {
  const esc = s => String(s).replace(/([&%$#_{}])/g, '\\$1')
  const f = [['author', parseAuthors(d.authors).map(invName).join(' and ')], ['title', fullTitle(d)], ['year', d.year], ['edition', d.edition], ['publisher', d.publisher], ['address', d.place], ['isbn', d.isbn], ['doi', d.doi], ['url', d.type === 'web' || !d.doi ? d.url : ''], ['howpublished', d.type === 'web' ? d.site : '']].filter(([, v]) => v)
  return `@${d.type === 'web' ? 'misc' : 'book'}{${bibKey(d)},\n${f.map(([k, v]) => `  ${k} = {${esc(v)}}`).join(',\n')}\n}`
}

/** Page label of a highlight (PDF page, or the book's printed page list when known). */
export const quotePage = q => q?.page ?? q?.anchor?.label ?? (q?.anchor?.page != null ? q.anchor.page + 1 : null)

/** Metadata read from the book file itself (EPUB/MOBI: publisher, date, ISBN; PDF: author/title). */
export async function fileMeta(book) {
  try {
    const file = await db.file(book.id)
    if (!file) return {}
    if (['epub', 'mobi', 'azw', 'azw3', 'kf8', 'prc', 'fb2', 'fbz'].includes(book.format)) {
      const { makeBook } = await import('../lib/foliate/view.js')
      const m = (await makeBook(file)).metadata || {}
      const str = x => typeof x === 'string' ? x : x ? (Array.isArray(x) ? x.map(str).filter(Boolean).join(', ') : x.name ? str(x.name) : Object.values(x)[0]) : ''
      const ids = [].concat(m.identifier || [], m.altIdentifier || []).map(str).join(' ')
      const isbn = (ids.match(/(97[89][\d-]{10,14}|\b\d{9}[\dXx]\b)/) || [])[0]?.replace(/-/g, '') || ''
      const yr = String(m.published || m.date || '').match(/\d{4}/)?.[0] || ''
      return { publisher: str(m.publisher), year: yr, isbn, source: 'book file' }
    }
  } catch (e) { console.warn('fileMeta', e) }
  return {}
}

// ---------------------------------------------------------------- online lookups (suggestions only)
async function getJSON(url) {
  try { const r = await fetch(url); if (r.ok) return r.json() } catch {}
  const t = await window.marginaliaDesktop?.fetchText?.(url).catch(() => null)
  return t ? JSON.parse(t) : null
}
export async function lookupISBN(isbn) {
  const k = String(isbn).replace(/[^\dXx]/g, '')
  const j = await getJSON(`https://openlibrary.org/api/books?bibkeys=ISBN:${k}&format=json&jscmd=data`)
  const b = j?.[`ISBN:${k}`]
  if (!b) return []
  return [{ title: b.title, subtitle: b.subtitle || '', authors: (b.authors || []).map(a => a.name).join('; '), year: String(b.publish_date || '').match(/\d{4}/)?.[0] || '', publisher: b.publishers?.[0]?.name || '', place: b.publish_places?.[0]?.name || '', isbn: k, source: `Open Library (ISBN ${k})`, link: b.url }]
}
export async function lookupTitle(title, author) {
  const j = await getJSON(`https://openlibrary.org/search.json?title=${encodeURIComponent(title)}${author ? `&author=${encodeURIComponent(author.split(/[;,]/)[0])}` : ''}&limit=6&fields=title,subtitle,author_name,first_publish_year,publisher,isbn,key,edition_count`)
  return (j?.docs || []).map(d => ({ title: d.title, subtitle: d.subtitle || '', authors: (d.author_name || []).join('; '), year: d.first_publish_year ? String(d.first_publish_year) : '', publisher: d.publisher?.[0] || '', isbn: d.isbn?.find(x => x.length === 13) || d.isbn?.[0] || '', source: 'Open Library search (first published year — check your edition)', link: `https://openlibrary.org${d.key}` }))
}
export async function lookupDOI(doi) {
  const k = String(doi).replace(/^https?:\/\/(dx\.)?doi\.org\//, '').trim()
  const j = await getJSON(`https://api.crossref.org/works/${encodeURIComponent(k)}`)
  const m = j?.message
  if (!m) return []
  return [{ title: m.title?.[0] || '', subtitle: m.subtitle?.[0] || '', authors: (m.author || []).map(a => `${a.family}, ${a.given || ''}`.trim()).join('; '), year: String(m.issued?.['date-parts']?.[0]?.[0] || ''), publisher: m.publisher || '', doi: k, source: `Crossref (DOI ${k})`, link: m.URL }]
}

// ---------------------------------------------------------------- UI
const styleSeg = (cur, onPick) => h('div', { class: 'seg small' }, STYLES.map(([k, l]) => h('button', { class: 'seg-btn' + (cur === k ? ' on' : ''), onclick: e => { localStorage.setItem('marginalia.citeStyle', k); e.currentTarget.parentElement.querySelectorAll('.seg-btn').forEach(b => b.classList.toggle('on', b === e.currentTarget)); onPick(k) } }, l)))

/** Cite one book: edit details, see every style, copy. */
export async function openCite(book, { page = null, quote = null, onSaved } = {}) {
  book = await db.book(book.id) || book
  const d = citeData(book)
  const F = {}
  const field = (k, label, ph = '') => h('label', { class: 'cite-f' }, h('span', {}, label), F[k] = h('input', { class: 'input', value: d[k] || '', placeholder: ph, oninput: draw }))
  const typeSel = h('select', { class: 'mini-select', onchange: draw }, [['book', 'Book'], ['web', 'Web article / post']].map(([v, l]) => h('option', { value: v, selected: d.type === v }, l)))
  const srcNote = h('div', { class: 'muted small cite-src' }, d.source ? `Details from: ${d.source}` : 'Details from the book record — check and complete them (nothing is guessed).')
  const out = h('div', { class: 'cite-out' })
  const sugg = h('div', { class: 'cite-sugg' })
  const pageIn = h('input', { class: 'input cite-page', value: page ?? '', placeholder: 'page', oninput: draw })
  let st = style()
  const cur = () => { const x = { type: typeSel.value, source: d.source }; for (const k in F) x[k] = F[k].value.trim(); return x }
  // 8.4: only the fields that belong to this kind of source (hidden ones keep their values)
  const FIELDS = { book: ['authors', 'year', 'title', 'subtitle', 'publisher', 'place', 'edition', 'isbn', 'doi'], web: ['authors', 'title', 'site', 'date', 'url', 'year'] }
  function draw() {
    const show = FIELDS[typeSel.value] || FIELDS.book
    for (const k in F) F[k].closest('.cite-f').hidden = !show.includes(k)
    body?.querySelectorAll('[data-for]').forEach(b => { b.hidden = !b.dataset.for.split(' ').includes(typeSel.value) })
    const x = cur()
    const ref = formatRef(x, st), intx = inText(x, pageIn.value.trim(), st)
    out.replaceChildren(
      h('div', { class: 'cite-block' }, h('div', { class: 'muted small' }, 'Full reference (bibliography)'), h('div', { class: st === 'bibtex' ? 'cite-code' : 'cite-ref', html: st === 'bibtex' ? '' : mdItal(ref) }, st === 'bibtex' ? ref : ''),
        h('div', { class: 'row' }, h('button', { class: 'mini-btn', onclick: () => st === 'bibtex' ? copyText(ref, 'BibTeX copied') : copyForOffice(ref) }, icon('copy', 12), ' Copy'),
          st === 'bibtex' ? h('button', { class: 'mini-btn', onclick: () => saveTextFile(`${bibKey(x)}.bib`, ref + '\n', 'application/x-bibtex') }, '.bib') : null)),
      h('div', { class: 'cite-block' }, h('div', { class: 'row' }, h('span', { class: 'muted small' }, 'In-text citation · page'), pageIn), h('div', { class: 'cite-ref', html: mdItal(intx) }),
        h('div', { class: 'row' }, h('button', { class: 'mini-btn', onclick: () => copyForOffice(intx) }, icon('copy', 12), ' Copy'),
          quote ? h('button', { class: 'mini-btn', title: 'The highlight in quotes + the in-text citation, and the reference', onclick: () => copyForOffice(`“${quote.trim()}” ${intx}\n\n${st === 'bibtex' ? '' : ref}`) }, icon('quote', 12), ' Copy quote with citation') : null)))
  }
  const mdItal = s => String(s).replace(/[&<>]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c])).replace(/\*([^*]+)\*/g, '<i>$1</i>')
  const showSugg = (list, what) => {
    if (!list.length) { sugg.replaceChildren(h('div', { class: 'muted small' }, `Nothing found on ${what}.`)); return }
    sugg.replaceChildren(h('div', { class: 'muted small' }, 'Suggestions — pick the one that matches YOUR edition:'), ...list.map(s => h('div', { class: 'cite-cand' },
      h('div', {}, h('b', {}, s.title), s.subtitle ? `: ${s.subtitle}` : '', h('div', { class: 'muted small' }, [s.authors, s.publisher, s.place, s.year, s.isbn && 'ISBN ' + s.isbn].filter(Boolean).join(' · ')), h('div', { class: 'muted small' }, 'Source: ', s.link ? h('a', { href: s.link, target: '_blank' }, s.source) : s.source)),
      h('button', { class: 'btn small', onclick: () => { for (const k of ['title', 'subtitle', 'authors', 'year', 'publisher', 'place', 'isbn', 'doi']) if (s[k] && F[k]) F[k].value = s[k]; d.source = s.source; srcNote.textContent = `Details from: ${s.source} — check them`; draw() } }, 'Use'))))
  }
  const fromFile = async () => { const m = await fileMeta(book); let n = 0; for (const k of ['publisher', 'year', 'isbn']) if (m[k] && !F[k].value) { F[k].value = m[k]; n++ } if (n) { d.source = 'book file'; srcNote.textContent = 'Details from: the book file — check them' } draw(); toast(n ? `Filled ${n} field${n > 1 ? 's' : ''} from the book file` : 'The book file has no more details') }
  let body
  body = h('div', { class: 'cite' },
    h('div', { class: 'row' }, typeSel, h('div', { class: 'spacer' }), styleSeg(st, k => { st = k; draw() })),
    h('div', { class: 'cite-grid' }, field('authors', 'Author(s)', 'Hull, John C.; Basu, Sankarshan'), field('year', 'Year'), field('title', 'Title'), field('subtitle', 'Subtitle'),
      field('publisher', 'Publisher'), field('place', 'City'), field('edition', 'Edition', '10'), field('isbn', 'ISBN'), field('doi', 'DOI'), field('url', 'URL'), field('site', 'Website / newsletter'), field('date', 'Date (web)', '2026-03-14')),
    srcNote,
    h('div', { class: 'row wrap' },
      h('button', { class: 'btn small', 'data-for': 'book', onclick: fromFile }, icon('book', 14), ' From the book file'),
      h('button', { class: 'btn small', 'data-for': 'book', onclick: async () => { const i = F.isbn.value.trim(); if (!i) return toast('Type the ISBN first (back of the title page)'); toast('Looking up…'); showSugg(await lookupISBN(i).catch(() => []), 'Open Library') } }, icon('search', 14), ' ISBN lookup'),
      h('button', { class: 'btn small', 'data-for': 'book', onclick: async () => { toast('Searching…'); showSugg(await lookupTitle(F.title.value, F.authors.value).catch(() => []), 'Open Library') } }, icon('search', 14), ' Search by title'),
      h('button', { class: 'btn small', 'data-for': 'book', onclick: async () => { const i = F.doi.value.trim(); if (!i) return toast('Type the DOI first'); toast('Looking up…'); showSugg(await lookupDOI(i).catch(() => []), 'Crossref') } }, icon('search', 14), ' DOI lookup')),
    sugg, out)
  draw()
  modal({ title: `Cite — ${book.title}`, body, wide: true, actions: [{ label: 'Close' }, { label: 'Save details', primary: true, onclick: async () => {
    const x = cur(); const { type, source, ...rest } = x
    await db.patchBook(book.id, { cite: { type, source: d.source || '', ...rest }, updatedAt: Date.now() }); toast('Citation details saved'); onSaved?.()
  } }] })
}

/** Bibliography of several books (a shelf, the whole library) in one style. */
export async function openBibliography(books) {
  let st = style()
  books = books.filter(b => !b.stub || b.title).sort((a, b) => (parseAuthors(citeData(a).authors)[0]?.family || a.title).localeCompare(parseAuthors(citeData(b).authors)[0]?.family || b.title, 'tr'))
  const out = h('div', { class: 'cite-bib' })
  const text = () => books.map(b => formatRef(citeData(b), st)).join(st === 'bibtex' ? '\n\n' : '\n\n')
  const draw = () => out.replaceChildren(...books.map(b => { const d = citeData(b), r = formatRef(d, st), missing = !d.year || (d.type === 'book' && !d.publisher)
    return h('div', { class: 'cite-bib-row' + (missing ? ' incomplete' : '') }, st === 'bibtex' ? h('pre', { class: 'cite-code' }, r) : h('div', { html: r.replace(/[&<>]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c])).replace(/\*([^*]+)\*/g, '<i>$1</i>') }),
      missing ? h('button', { class: 'link small', title: 'Year or publisher missing', onclick: () => openCite(b, { onSaved: async () => { books = await Promise.all(books.map(x => db.book(x.id).then(y => y || x))); draw() } }) }, '⚠ complete') : null) }))
  draw()
  modal({ title: `Bibliography — ${books.length} item${books.length === 1 ? '' : 's'}`, wide: true, body: h('div', { class: 'cite' }, styleSeg(st, k => { st = k; draw() }),
    h('p', { class: 'muted small' }, 'Entries marked ⚠ miss the year or publisher — click to complete them (from the book file, ISBN or title lookup).'), out),
    actions: [{ label: 'Close' },
      { label: 'Save file', onclick: () => { saveTextFile(st === 'bibtex' ? 'bibliography.bib' : 'bibliography.md', text() + '\n', st === 'bibtex' ? 'application/x-bibtex' : 'text/markdown'); return false } },
      { label: 'Copy all', primary: true, onclick: () => { st === 'bibtex' ? copyText(text(), 'BibTeX copied') : copyForOffice(text()); return false } }] })
}
