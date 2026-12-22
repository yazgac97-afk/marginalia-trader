// What a study tool (exam, tutor, podcast) works on: this page, the current chapter, any chapter,
// the book so far, my highlights, or the whole book. Returns { title, text } with [p. N] / [§N] markers.
import { h } from './dom.js'
import { db } from '../db.js'

/** Chapters of the open book: [{ id, title, depth, pages? , indices? }] (parts of one chapter merged). */
export function chapterList(reader) {
  const v = reader.viewer
  let parts
  try { parts = v.listParts() } catch { return [] }
  if (parts.kind === 'pdf') return (parts.sections || []).filter(s => s.depth <= 1).map(s => ({ id: s.id, title: s.title, depth: s.depth, pages: [s.start, s.end] }))
  const out = []
  for (const s of parts.sections || []) {
    const base = s.title.replace(/ \(part \d+\)$/, '')
    const last = out[out.length - 1]
    if (last && last.title === base) last.indices.push(s.index)
    else out.push({ id: s.id, title: base, depth: s.depth, indices: [s.index] })
  }
  return out
}

export const SOURCES = [['section', 'Current chapter'], ['page', 'This page'], ['sofar', 'The book so far'], ['quotes', 'My highlights & notes'], ['book', 'Whole book']]

/** A <select> of sources + chapters. */
export function sourceSelect(reader, value = 'section') {
  const chs = reader?.viewer ? chapterList(reader) : []
  return h('select', { class: 'mini-select src-select' },
    SOURCES.map(([k, l]) => h('option', { value: k, selected: k === value }, l)),
    chs.length ? h('optgroup', { label: 'Chapter' }, chs.slice(0, 300).map(c => h('option', { value: 'ch:' + c.id }, (c.depth ? '— ' : '') + c.title))) : null)
}

/** Text for a source key. status(msg) shows progress. */
export async function sourceText(reader, key, status = () => {}) {
  const v = reader.viewer, book = reader.book
  if (key === 'page') { const p = await v.getPageText(); return { title: p.title, text: p.text } }
  if (key === 'section') { const s = await v.getSectionInfo(); return { title: s.title, text: s.text } }
  if (key === 'sofar') { const s = await reader.textSoFar(status); return { title: s.title, text: s.text } }
  if (key === 'quotes') {
    const [qs, ns] = await Promise.all([db.quotes(book.id), db.notes(book.id)])
    const text = [...qs.map(q => `- “${q.text}”${q.note ? ` — my note: ${q.note}` : ''}${q.anchor?.page != null ? ` [p. ${q.anchor.page + 1}]` : ''}`), ...ns.map(n => `- Note${n.title ? ` (${n.title})` : ''}: ${n.body || ''}`)].join('\n')
    if (!text.trim()) throw new Error('No highlights or notes in this book yet')
    return { title: 'My highlights & notes', text }
  }
  if (key === 'book') {
    const { documentContext } = await import('../ai/docindex.js')
    const ctx = await documentContext(book.id, v, { onProgress: status })
    return { title: 'Whole book', text: ctx.text }
  }
  if (key.startsWith('ch:')) {
    const c = chapterList(reader).find(x => x.id === key.slice(3))
    if (!c) throw new Error('Chapter not found')
    status(`Reading “${c.title}”…`)
    if (c.pages) { const [a, b] = c.pages; return { title: c.title, text: await v.pagesText(Array.from({ length: b - a + 1 }, (_, i) => a + i), status) } }
    return { title: c.title, text: await v.sectionsText(c.indices, status) }
  }
  throw new Error('Unknown source')
}

/** Long text → fits the model (condensed in parts when needed, nothing skipped). */
export async function fitText(text, { key, question, status } = {}) {
  if (text.length <= 140000) return text
  const { selectionContext } = await import('../ai/docindex.js')
  return (await selectionContext(text, { key, question, onProgress: status })).text
}

/** Parse "[p. 12]" / "p. 12" / "§3" references and jump there. */
export function goToRef(reader, ref) {
  const m = /(p\.|§)\s?(\d+)/.exec(String(ref || ''))
  if (!m || !reader?.viewer) return false
  reader.goToCitation(m[1] === '§' ? '§' : 'p', +m[2])
  return true
}
/** How a reference is shown: the same name for the page as everywhere else. */
export function refLabel(reader, ref) {
  const m = /(p\.|§)\s?(\d+)/.exec(String(ref || ''))
  return m && reader?.refName ? reader.refName(m[1] === '§' ? '§' : 'p', +m[2]) : String(ref || '')
}
