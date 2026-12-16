// Vocabulary builder: every word you look up is saved with its context; review with spaced repetition.
import { h, icon, iconBtn, renderMarkdown, toast, confirmBox } from './dom.js'
import { db, uid } from '../db.js'
import { saveTextFile } from '../platform.js'

const norm = w => w.toLowerCase().normalize('NFKC').replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, '')

/** The saved entry for this word — the one from the same book first (a word can mean different things in different books). */
export async function cachedDefinition(word, bookId = null) {
  const list = await db.wordsFor(norm(word))
  return list.find(w => bookId && w.bookId === bookId) || list[0] || null
}

export async function saveWord({ word, definition, context, book, anchor }) {
  const key = norm(word)
  if (!key || key.length > 60) return
  const list = await db.wordsFor(key)
  // 8.4: one entry per sense — same book updates it, another book keeps its own entry
  const existing = list.find(w => w.bookId === book?.id) || (list.length && !book?.id ? list[0] : null)
  const w = existing || { id: uid(), word: key, createdAt: Date.now(), due: Date.now(), interval: 0, ease: 2.5, reps: 0 }
  Object.assign(w, { display: word.trim(), definition, context: context || w.context || '', bookId: book?.id, bookTitle: book?.title || '', anchor: anchor ? JSON.parse(JSON.stringify(anchor)) : w.anchor, updatedAt: Date.now() })
  await db.putWord(w)
  return w
}

function schedule(w, grade) { // grade: 0 again, 1 hard, 2 good, 3 easy
  const day = 86400000
  if (grade === 0) { w.interval = 0; w.reps = 0; w.ease = Math.max(1.3, w.ease - 0.2); w.due = Date.now() + 10 * 60000 }
  else {
    w.reps++
    w.ease = Math.max(1.3, w.ease + (grade === 3 ? 0.15 : grade === 1 ? -0.15 : 0))
    w.interval = w.reps === 1 ? (grade === 3 ? 3 : 1) : w.reps === 2 ? (grade === 3 ? 7 : 4) : Math.round(w.interval * w.ease * (grade === 1 ? 0.7 : grade === 3 ? 1.3 : 1))
    w.due = Date.now() + w.interval * day
  }
  return db.putWord(w)
}

export async function wordsScreen(shell) {
  const list = h('div', { class: 'words-list' })
  const search = h('input', { class: 'input', type: 'search', placeholder: 'Search your words…' })
  const counts = h('span', { class: 'muted small' })
  const render = async () => {
    const all = await db.words()
    const q = search.value.trim().toLowerCase()
    const f = q ? all.filter(w => (w.word + ' ' + w.definition + ' ' + w.context).toLowerCase().includes(q)) : all
    const due = all.filter(w => (w.due || 0) <= Date.now()).length
    counts.textContent = `${all.length} word${all.length === 1 ? '' : 's'} · ${due} due for review`
    reviewBtn.disabled = !due
    reviewBtn.replaceChildren(icon('cards', 16), due ? ` Review ${due} due` : ' Nothing due')
    list.replaceChildren(...(f.length ? f.map(w => h('details', { class: 'card word-card' },
      h('summary', {},
        h('div', { class: 'wc-line' }, h('b', { class: 'wc-word' }, w.display || w.word), h('span', { class: 'wc-status ' + reviewState(w)[0] }, reviewState(w)[1])),
        h('div', { class: 'wc-mean' }, firstLine(w.definition) || '—'),
        w.context ? h('div', { class: 'wc-ctx muted small' }, '“', w.context.slice(0, 140), w.context.length > 140 ? '…”' : '”') : null,
        h('div', { class: 'muted small wc-src' }, w.bookTitle || 'No book')),
      h('div', { class: 'md', html: renderMarkdown(w.definition || '') }),
      h('div', { class: 'card-foot' }, h('div', { class: 'spacer' }),
        w.bookId ? h('button', { class: 'btn small primary', title: w.anchor ? 'Open the book at the sentence where you looked it up' : 'Open the book', onclick: () => shell.openBook(w.bookId, w.anchor) }, icon('book', 13), w.anchor ? ' Open sentence' : ' Open book') : null,
        iconBtn('trash', 'Delete', async () => { if (await confirmBox('Delete word?', w.word)) { await db.deleteWord(w.id); render() } }))))
      : [h('div', { class: 'empty' }, h('p', {}, 'No words yet.'), h('p', { class: 'muted small' }, 'Select a word while reading and tap “Define” — it is saved here with its sentence, ready to review.'))]))
  }
  const reviewBtn = h('button', { class: 'btn primary', onclick: async () => shell.mount(await reviewWords(shell)) }, icon('cards', 16), ' Review')
  search.addEventListener('input', render)
  await render()
  return h('div', { class: 'screen words' },
    h('header', { class: 'topbar' }, iconBtn('back', 'Back', () => shell.showLibrary()), h('h2', {}, 'Vocabulary'), h('div', { class: 'spacer' }),
      reviewBtn,
      iconBtn('download', 'Export for Anki (CSV)', async () => {
        const all = await db.words()
        const esc = s => `"${String(s || '').replace(/"/g, '""')}"`
        await saveTextFile('marginalia-vocabulary.csv', all.map(w => [esc(w.display || w.word), esc(w.definition), esc(w.context), esc(w.bookTitle)].join(',')).join('\n'), 'text/csv')
      })),
    h('div', { class: 'quotes-lib-body' }, h('div', { class: 'row' }, search), counts, list))
}

const firstLine = md => {
  const lines = (md || '').replace(/[*_#>`]/g, '').split('\n').map(s => s.trim()).filter(Boolean)
  const ctx = lines.find(l => /context/i.test(l))?.replace(/^-?\s*in this context:\s*/i, '')
  const dash = lines.find(l => / — | - /.test(l))?.split(/ — | - /).slice(1).join(' — ')
  return (ctx || dash || lines[1] || lines[0] || '').slice(0, 140)
}
const reviewState = w => {
  if (!w.reps) return ['new', 'New']
  const d = Math.round(((w.due || 0) - Date.now()) / 864e5)
  return d <= 0 ? ['due', 'Due now'] : ['later', d === 1 ? 'Review tomorrow' : `Review in ${d} days`]
}

async function reviewWords(shell) {
  const all = await db.words()
  const queue = all.filter(w => (w.due || 0) <= Date.now()).sort((a, b) => (a.due || 0) - (b.due || 0)).slice(0, 30)
  const stage = h('div', { class: 'review-stage' })
  let i = 0
  const next = () => {
    if (i >= queue.length) {
      stage.replaceChildren(h('div', { class: 'empty big' }, h('h3', {}, queue.length ? 'Session complete' : 'Nothing due right now'), h('p', { class: 'muted' }, queue.length ? `You reviewed ${queue.length} words.` : 'Look up words while reading — they will show up here.'),
        h('button', { class: 'btn primary', onclick: async () => shell.mount(await wordsScreen(shell)) }, 'Back to words')))
      return
    }
    const w = queue[i]
    const back = h('div', { class: 'flash-back', hidden: true }, h('div', { class: 'md', html: renderMarkdown(w.definition || '') }),
      h('div', { class: 'grade-row' }, [['Again', 0], ['Hard', 1], ['Good', 2], ['Easy', 3]].map(([l, g]) =>
        h('button', { class: 'btn' + (g === 2 ? ' primary' : ''), onclick: async () => { await schedule(w, g); i++; next() } }, l))))
    const reveal = h('button', { class: 'btn primary big', onclick: () => { back.hidden = false; reveal.remove() } }, 'Show meaning')
    stage.replaceChildren(h('div', { class: 'flashcard' },
      h('div', { class: 'muted small' }, `${i + 1} / ${queue.length}`),
      h('div', { class: 'flash-word' }, w.display || w.word),
      w.context ? h('blockquote', { class: 'excerpt' }, w.context) : null,
      reveal, back))
  }
  next()
  return h('div', { class: 'screen words' },
    h('header', { class: 'topbar' }, iconBtn('back', 'Back', async () => shell.mount(await wordsScreen(shell))), h('h2', {}, 'Review words'), h('div', { class: 'spacer' })),
    h('div', { class: 'quotes-lib-body' }, stage))
}

/** Quote resurfacing ("Daily review"): random highlights, older/less-seen first. */
export async function quoteReview(shell) {
  const quotes = await db.quotes()
  const seen = JSON.parse(localStorage.getItem('marginalia.qseen') || '{}')
  const pick = quotes.map(q => ({ q, w: Math.random() * 0.6 + Math.min(1, (Date.now() - (seen[q.id] || q.createdAt)) / (30 * 86400000)) }))
    .sort((a, b) => b.w - a.w).slice(0, 7).map(x => x.q)
  const stage = h('div', { class: 'review-stage' })
  let i = 0
  const show = () => {
    if (i >= pick.length) { stage.replaceChildren(h('div', { class: 'empty big' }, h('h3', {}, pick.length ? 'That’s today’s review' : 'No quotes yet'), h('p', { class: 'muted' }, pick.length ? 'Come back tomorrow for a new set.' : 'Save quotes while reading and they will resurface here.'))); return }
    const q = pick[i]
    seen[q.id] = Date.now(); localStorage.setItem('marginalia.qseen', JSON.stringify(seen))
    stage.replaceChildren(h('div', { class: `flashcard quote-flash qc-${q.color}` },
      h('div', { class: 'muted small' }, `${i + 1} / ${pick.length}`),
      h('blockquote', { class: 'quote-big' }, q.text),
      h('div', { class: 'muted' }, `— ${q.author ? q.author + ', ' : ''}${q.bookTitle}`),
      q.note ? h('div', { class: 'quote-note' }, q.note) : null,
      h('div', { class: 'row center' },
        h('button', { class: 'btn', onclick: () => shell.openBook(q.bookId, q.anchor) }, 'Open in book'),
        h('button', { class: 'btn primary', onclick: () => { i++; show() } }, i + 1 < pick.length ? 'Next' : 'Done'))))
  }
  show()
  return h('div', { class: 'screen words' },
    h('header', { class: 'topbar' }, iconBtn('back', 'Back', () => shell.showLibrary()), h('h2', {}, 'Daily review'), h('div', { class: 'spacer' })),
    h('div', { class: 'quotes-lib-body' }, stage))
}
