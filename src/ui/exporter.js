// Export highlights (+ notes, flashcards): Markdown, printable PDF, CSV, JSON, or Copy for OneNote.
import { h, icon, toast, modal, renderMarkdown } from './dom.js'
import { db } from '../db.js'
import { saveTextFile } from '../platform.js'
import { copyForOneNote } from './clip.js'

const fmtDate = t => t ? new Date(t).toLocaleDateString() : ''
const slug = s => String(s || 'marginalia').replace(/[\\/:*?"<>|]+/g, '_').slice(0, 60)

async function collect(bookId, { notes = true, cards = false } = {}) {
  const [books, quotes, allNotes, allCards] = await Promise.all([db.books(), db.quotes(bookId), notes ? db.notes(bookId) : [], cards ? db.cards(bookId) : []])
  const bookMap = new Map(books.map(b => [b.id, b]))
  const groups = new Map()
  const g = id => { if (!groups.has(id)) groups.set(id, { book: bookMap.get(id) || { title: 'Other', author: '' }, quotes: [], notes: [], cards: [] }); return groups.get(id) }
  for (const q of quotes) g(q.bookId).quotes.push(q)
  for (const n of allNotes) g(n.bookId || '-').notes.push(n)
  for (const c of allCards) g(c.bookId || '-').cards.push(c)
  for (const x of groups.values()) x.quotes.sort((a, b) => (a.anchor?.fraction ?? a.anchor?.page ?? 0) - (b.anchor?.fraction ?? b.anchor?.page ?? 0))
  return [...groups.values()]
}

export function toMarkdown(groups) {
  const out = ['# Marginalia — highlights & notes', `_Exported ${new Date().toLocaleString()}_`, '']
  for (const { book, quotes, notes, cards } of groups) {
    out.push(`## ${book.title}${book.author ? ` — ${book.author}` : ''}`, '')
    if (quotes.length) {
      out.push('### Highlights', '')
      for (const q of quotes) {
        out.push(`> ${q.text.replace(/\n/g, '\n> ')}`, '', `<sub>${[q.label, q.style === 'underline' ? 'underline' : q.color, fmtDate(q.createdAt)].filter(Boolean).join(' · ')}</sub>`, '')
        if (q.note) out.push(`**Note:** ${q.note}`, '')
      }
    }
    if (notes.length) { out.push('### Notes', ''); for (const n of notes) out.push(`#### ${n.title || 'Note'}`, n.excerpt ? `> ${n.excerpt.replace(/\n/g, '\n> ')}\n` : '', n.body || '', '') }
    if (cards.length) { out.push('### Flashcards', ''); for (const c of cards) out.push(`- **${c.front}** — ${c.back}`); out.push('') }
  }
  return out.join('\n')
}
const toCSV = groups => {
  const esc = s => `"${String(s ?? '').replace(/"/g, '""')}"`
  const rows = [['Book', 'Author', 'Highlight', 'Note', 'Location', 'Colour', 'Date'].map(esc).join(',')]
  for (const { book, quotes } of groups) for (const q of quotes) rows.push([book.title, book.author, q.text, q.note, q.label, q.style === 'underline' ? 'underline' : q.color, fmtDate(q.createdAt)].map(esc).join(','))
  return rows.join('\n')
}

/** Print → the system dialog can "Save as PDF". Uses the app's own styles so LaTeX prints correctly. */
function printHTML(md, title) {
  const frame = h('iframe', { style: { position: 'fixed', right: '0', bottom: '0', width: '0', height: '0', border: '0' } })
  document.body.append(frame)
  const d = frame.contentDocument
  d.open(); d.write(`<!doctype html><html><head><meta charset="utf-8"><title>${title}</title></head><body class="print-export"><div class="md">${renderMarkdown(md)}</div></body></html>`); d.close()
  for (const n of document.querySelectorAll('link[rel="stylesheet"], style')) { const c = n.cloneNode(true); if (n.href) c.href = n.href; d.head.append(c) }
  const st = d.createElement('style'); st.textContent = 'body{background:#fff!important;color:#111!important;margin:28px 36px;font:15px/1.6 Georgia,serif}.md{color:#111!important}.md blockquote{border-left:3px solid #999;color:#222}h1,h2,h3,h4{color:#000!important}sub{color:#666}'
  d.head.append(st)
  setTimeout(() => { frame.contentWindow.focus(); frame.contentWindow.print(); setTimeout(() => frame.remove(), 4000) }, 600)
}

/** The export dialog. bookId: one book, or all books when omitted. */
export function openExport({ bookId = null, title = '' } = {}) {
  const incNotes = h('input', { type: 'checkbox', checked: true })
  const incCards = h('input', { type: 'checkbox' })
  const name = slug(bookId ? title : 'Marginalia highlights')
  const go = async kind => {
    const groups = await collect(bookId, { notes: incNotes.checked, cards: incCards.checked })
    if (!groups.some(g => g.quotes.length || g.notes.length || g.cards.length)) return toast('Nothing to export yet')
    const md = toMarkdown(groups)
    if (kind === 'md') await saveTextFile(`${name}.md`, md, 'text/markdown')
    else if (kind === 'csv') await saveTextFile(`${name}.csv`, toCSV(groups), 'text/csv')
    else if (kind === 'json') await saveTextFile(`${name}.json`, JSON.stringify(groups.map(g => ({ book: { title: g.book.title, author: g.book.author }, highlights: g.quotes, notes: g.notes, flashcards: g.cards })), null, 2), 'application/json')
    else if (kind === 'pdf') printHTML(md, name)
    else if (kind === 'onenote') await copyForOneNote(md)
    m.close()
  }
  const b = (kind, ic, label, sub) => h('button', { class: 'export-opt', onclick: () => go(kind) }, icon(ic, 18), h('span', {}, h('b', {}, label), h('small', { class: 'muted' }, sub)))
  const m = modal({ title: bookId ? `Export — ${title}` : 'Export all highlights', body: h('div', { class: 'col' },
    h('div', { class: 'row' }, h('label', { class: 'check' }, incNotes, h('span', {}, 'Include notes')), h('label', { class: 'check' }, incCards, h('span', {}, 'Include flashcards'))),
    h('div', { class: 'export-grid' },
      b('onenote', 'clipboard', 'Copy for OneNote', 'Paste into OneNote / Word with real equations'),
      b('md', 'download', 'Markdown (.md)', 'Obsidian, Notion, any editor'),
      b('pdf', 'book', 'PDF (print)', 'Choose “Save as PDF” in the print dialog'),
      b('csv', 'list', 'CSV (Excel)', 'One row per highlight'),
      b('json', 'code', 'JSON', 'Everything, for other apps'))),
    actions: [{ label: 'Close' }] })
}
