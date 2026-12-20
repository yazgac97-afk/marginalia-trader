import { describe, it, expect, vi, beforeEach } from 'vitest'

const mem = { books: new Map(), notes: new Map(), quotes: new Map(), bookmarks: new Map(), words: new Map(), cards: new Map(), files: new Map() }
const ls = new Map()
globalThis.localStorage = { getItem: k => ls.has(k) ? ls.get(k) : null, setItem: (k, v) => ls.set(k, String(v)), removeItem: k => ls.delete(k) }
vi.mock('../src/db.js', () => ({
  db: {
    books: async () => [...mem.books.values()],
    raw: async s => [...mem[s].values()],
    rawPut: async (s, x) => { mem[s].set(x.id, structuredClone(x)) },
    rawDelete: async (s, id) => { mem[s].delete(id) },
    file: async id => mem.files.get(id),
  },
  tombs: () => JSON.parse(localStorage.getItem('marginalia.tombs') || '{}'),
}))
vi.mock('../src/ui/stats.js', () => ({ statsData: () => ({}), mergeStats: () => {} }))
vi.mock('../src/platform.js', () => ({ isElectron: false }))
const { mergeSnapshot, syncSummary } = await import('../src/sync.js')
const { matchBook, fileDigest } = await import('../src/bookid.js')

const reset = () => { for (const m of Object.values(mem)) m.clear(); ls.clear() }
const snap = (books, extra = {}) => ({ app: 'marginalia', v: 1, device: 'phone-x', books, notes: [], quotes: [], bookmarks: [], words: [], cards: [], tombs: {}, ...extra })

describe('book matching', () => {
  beforeEach(reset)
  it('same name and size but different content → separate books, notes not merged', async () => {
    mem.books.set('A', { id: 'A', fileName: 'Workbook.pdf', size: 1000, digest: 'aaa', title: 'Workbook', format: 'pdf' })
    const r = await mergeSnapshot(snap([{ id: 'B', fileName: 'Workbook.pdf', size: 1000, digest: 'bbb', title: 'Workbook', format: 'pdf', key: 'Workbook.pdf|1000' }],
      { notes: [{ id: 'n1', bookId: 'B', body: 'their note', updatedAt: 5 }] }), { since: 0 })
    expect(mem.books.size).toBe(2)
    expect(mem.notes.get('n1').bookId).toBe('B')
    expect(r.held).toBe(0); expect(r.books).toBe(1)
  })
  it('same name and size with no digest on one side → held apart, not merged', async () => {
    mem.books.set('A', { id: 'A', fileName: 'Workbook.pdf', size: 1000, title: 'Workbook', format: 'pdf' })
    const r = await mergeSnapshot(snap([{ id: 'B', fileName: 'Workbook.pdf', size: 1000, digest: 'bbb', title: 'Workbook', format: 'pdf' }],
      { notes: [{ id: 'n1', bookId: 'B', body: 'x', updatedAt: 5 }] }), { since: 0 })
    expect(r.held).toBe(1)
    expect(mem.books.get('B')).toMatchObject({ stub: true, syncCandidate: 'A' })
    expect(mem.notes.get('n1').bookId).toBe('B')
  })
  it('same digest under another name (renamed copy) → same book', () => {
    const m = matchBook({ id: 'B', fileName: 'renamed.pdf', size: 1000, digest: 'aaa' }, [{ id: 'A', fileName: 'Workbook.pdf', size: 1000, digest: 'aaa' }])
    expect(m).toMatchObject({ by: 'digest' }); expect(m.book.id).toBe('A')
  })
  it('new edition (same name, different size and digest) → not matched', () => {
    expect(matchBook({ id: 'B', fileName: 'Workbook.pdf', size: 2000, digest: 'ccc' }, [{ id: 'A', fileName: 'Workbook.pdf', size: 1000, digest: 'aaa' }])).toBe(null)
  })
  it('digest of a blob is stable', async () => {
    const d1 = await fileDigest(new Blob(['hello'])), d2 = await fileDigest(new Blob(['hello'])), d3 = await fileDigest(new Blob(['hellO']))
    expect(d1).toBe(d2); expect(d1).not.toBe(d3); expect(d1).toHaveLength(64)
  })
})

describe('records', () => {
  beforeEach(reset)
  const book = { id: 'A', fileName: 'W.pdf', size: 1, digest: 'aaa', title: 'W', format: 'pdf' }
  it('importing the same file three times does not change the counts', async () => {
    mem.books.set('A', { ...book })
    const s = snap([book], { notes: [{ id: 'n1', bookId: 'A', body: 'hi', updatedAt: 10 }], quotes: [{ id: 'q1', bookId: 'A', text: 'q', updatedAt: 10 }] })
    for (let k = 0; k < 3; k++) await mergeSnapshot(structuredClone(s), { since: 0 })
    expect(mem.books.size).toBe(1); expect(mem.notes.size).toBe(1); expect(mem.quotes.size).toBe(1)
  })
  it('a note edited on both devices since the last sync keeps both versions, once', async () => {
    mem.books.set('A', { ...book })
    mem.notes.set('n1', { id: 'n1', bookId: 'A', body: 'mine', updatedAt: 200 })
    const s = snap([book], { notes: [{ id: 'n1', bookId: 'A', body: 'theirs', updatedAt: 300 }] })
    const r = await mergeSnapshot(structuredClone(s), { since: 100 })
    await mergeSnapshot(structuredClone(s), { since: 100 })
    expect(r.conflicts).toBe(1)
    expect(mem.notes.get('n1').body).toBe('mine')
    const copies = [...mem.notes.values()].filter(n => n.conflictOf === 'n1')
    expect(copies).toHaveLength(1); expect(copies[0].body).toBe('theirs')
    expect(syncSummary(r)).toContain('both versions kept')
  })
  it('edited only on the other device → newest wins as before', async () => {
    mem.books.set('A', { ...book })
    mem.notes.set('n1', { id: 'n1', bookId: 'A', body: 'old', updatedAt: 50 })
    await mergeSnapshot(snap([book], { notes: [{ id: 'n1', bookId: 'A', body: 'new', updatedAt: 300 }] }), { since: 100 })
    expect(mem.notes.get('n1').body).toBe('new'); expect(mem.notes.size).toBe(1)
  })
  it('a deleted note is not brought back by an older copy from the other device', async () => {
    mem.books.set('A', { ...book })
    ls.set('marginalia.tombs', JSON.stringify({ notes: { n1: 500 } }))
    await mergeSnapshot(snap([book], { notes: [{ id: 'n1', bookId: 'A', body: 'old', updatedAt: 300 }] }), { since: 0 })
    expect(mem.notes.has('n1')).toBe(false)
  })
})
