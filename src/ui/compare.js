// Multi-book research: compare 2–4 books on a question. Each book is searched for the relevant passages,
// the AI compares ONLY those passages (cited as [A p. 12]), says where a book is silent, separates source
// from interpretation — and every citation and passage opens the book at that page.
import { h, icon, toast, renderMarkdown } from './dom.js'
import { floatWin } from './floatwin.js'
import { chat } from '../ai/client.js'
import { settings, hasKey } from '../settings.js'
import { db } from '../db.js'
import { bookSegments, fold } from './libsearch.js'
import { oneNoteButton, copyText } from './clip.js'
import { speakButton } from './voice.js'

const L = 'ABCD'
const BUDGET = 32000           // characters of passages per book

async function keywords(q) {
  try {
    const out = await chat([{ role: 'user', content: `Search keywords to find passages about this question in books (which may be in English or Turkish):\n"${q}"\nGive 8–16 keywords/short phrases: the key terms, synonyms, formula / model names, in BOTH English and Turkish. Reply with ONLY a JSON array of strings.` }],
      { model: settings.fastModel || settings.model, maxTokens: 400, system: 'JSON only.' })
    const arr = JSON.parse(out.match(/\[[\s\S]*\]/)?.[0] || '[]')
    if (arr.length) return arr.map(String)
  } catch {}
  return q.split(/\s+/).filter(w => w.length > 3)
}

/** Best passages of one book for a list of keywords (or an even sample when there is no question). */
function pick(segs, kws) {
  if (!kws) {
    const step = Math.max(1, Math.floor(segs.length / Math.ceil(BUDGET / 2600)))
    return segs.filter((_, i) => i % step === 0).slice(0, Math.ceil(BUDGET / 2600)).map(s => ({ s, score: 0 }))
  }
  const terms = kws.map(k => fold(k)).filter(t => t.length > 1)
  const scored = segs.map((s, i) => {
    const t = fold(s.text)
    let score = 0, hit = 0
    for (const k of terms) { let c = 0, j = t.indexOf(k); while (j !== -1 && c < 20) { c++; j = t.indexOf(k, j + k.length) } if (c) { hit++; score += Math.log2(1 + c) * (k.includes(' ') ? 2 : 1) } }
    return { s, i, score: score * (1 + hit / terms.length) }
  }).filter(x => x.score > 0).sort((a, b) => b.score - a.score)
  const out = []; let len = 0
  for (const x of scored) { if (len > BUDGET) break; out.push(x); len += x.s.text.length }
  return out.sort((a, b) => a.i - b.i)
}

export async function openCompare(shell, { ids = [], question = '' } = {}) {
  const books = (await db.books()).filter(b => !b.stub)
  if (books.length < 2) return toast('Add at least two books to compare')
  const body = h('div', { class: 'compare' })
  const win = floatWin({ title: 'Compare books', iconName: 'columns', body, cls: 'compare-win', key: 'compare', width: 980, height: 820, persistent: true })
  win.ws = () => ({ type: 'compare', ids: sels.map(s => s.value).filter(Boolean) })
  const sels = [0, 1, 2, 3].map(i => h('select', { class: 'mini-select cmp-sel' }, h('option', { value: '' }, i < 2 ? '— choose a book —' : '— (optional) —'),
    books.map(b => h('option', { value: b.id, selected: ids[i] ? ids[i] === b.id : false, title: b.title }, (b.title.length > 64 ? b.title.slice(0, 62) + '…' : b.title) + (b.author ? ` — ${b.author.split(',')[0]}` : '')))))
  if (!ids[1]) { const other = books.find(b => b.id !== (ids[0] || sels[0].value)); if (!ids[0]) sels[0].value = books[0].id; if (other && !sels[1].value) sels[1].value = (books.find(b => b.id !== sels[0].value) || other).id }
  const q = h('textarea', { class: 'input cmp-q', rows: 2, placeholder: 'What should be compared? e.g. "How does each author derive the Black–Scholes equation and what assumptions do they make?" — leave empty for an overall comparison' }, question)
  const out = h('div', { class: 'cmp-out' })
  let booksRow, addBtn
  sels.forEach(s => s.addEventListener('change', () => { s.title = s.selectedOptions[0]?.textContent || '' }))
  body.replaceChildren(
    h('div', { class: 'cmp-form' },
      // 8.4: the question first, then two books; "Add a book" for a third and fourth
      h('label', { class: 'field-label' }, 'Question'), q,
      booksRow = h('div', { class: 'cmp-books' }, sels.map((s, i) => h('label', { class: 'cmp-book', hidden: i > 1 && !s.value }, h('b', { class: 'cmp-letter l' + i }, L[i]), s,
        i > 1 ? h('button', { class: 'icon-btn', title: 'Remove this book', 'aria-label': 'Remove book', onclick: e => { e.preventDefault(); s.value = ''; s.closest('.cmp-book').hidden = true; addBtn.hidden = false } }, icon('x', 13)) : null))),
      addBtn = h('button', { class: 'btn small', hidden: sels.filter(s => s.value).length >= 4, onclick: () => { const next = [...booksRow.children].find(c => c.hidden); if (next) { next.hidden = false; next.querySelector('select').focus() } addBtn.hidden = ![...booksRow.children].some(c => c.hidden) } }, icon('plus', 13), ' Add a book'),
      h('div', { class: 'row' }, h('span', { class: 'muted small' }, 'The AI only uses passages found in the books, cites them, and says when a book does not cover the question.'), h('div', { class: 'spacer' }),
        h('button', { class: 'btn primary', onclick: run }, icon('columns', 15), ' Compare'))),
    out)
  if (question) run()

  async function run() {
    if (!hasKey()) return toast('Add your API key first (the key button in the top bar)')
    const chosen = [...new Set(sels.map(s => s.value).filter(Boolean))].map(id => books.find(b => b.id === id)).filter(Boolean)
    if (chosen.length < 2) return toast('Choose at least two different books')
    const question = q.value.trim()
    const status = h('div', { class: 'snip-status' }, h('span', { class: 'dots' }), 'Reading the books…')
    out.replaceChildren(status)
    const say = t => status.replaceChildren(h('span', { class: 'dots' }), t)
    try {
      const kws = question ? (say('Finding search terms…'), await keywords(question)) : null
      const found = []
      for (const [i, b] of chosen.entries()) {
        say(`Searching “${b.title}”…`)
        const segs = await bookSegments(b, f => say(`Indexing “${b.title}” ${Math.round(f * 100)}%…`))
        found.push({ b, letter: L[i], picks: pick(segs, kws), total: segs.length })
      }
      const ctx = found.map(f => `<book id="${f.letter}" title="${f.b.title.replace(/"/g, '')}" author="${(f.b.author || '').replace(/"/g, '')}">\n${f.picks.length ? f.picks.map(x => `[${f.letter} ${x.s.label}]\n${x.s.text}`).join('\n\n') : '(no passage of this book matched the question)'}\n</book>`).join('\n\n')
      const lang = settings.answerLanguage === 'Auto' ? 'the language of the question' : settings.answerLanguage
      const ask = question || 'Compare these books overall: their aims, main claims, method, style and audience.'
      say('Comparing…')
      const res = renderResult(found, ask, kws)
      const msgs = [{ role: 'user', content: `${ctx}\n\nQuestion: ${ask}\n\nCompare the books using ONLY the passages above.
Format (Markdown, formulas in LaTeX):
1. **Short answer** — 3–5 sentences.
2. A comparison table: rows = the aspects that matter for the question; one column per book (${found.map(f => `${f.letter} = ${f.b.title}`).join('; ')}).
3. **${found.map(f => f.letter).join(' vs ')}** — for each aspect: what each book says, with citations exactly like [A p. 12] or [B §3] taken from the passage labels.
4. **Similarities**, **Differences**, **Different assumptions / definitions / notation**.
5. **Synthesis** — how the views fit together, and which book to read for what.
Rules: every claim about a book needs a citation. If a book's passages do not cover something, write "Not found in X" (X = that book's letter) instead of guessing. Mark your own reasoning with "*Interpretation:*" and anything not from the passages with "*General knowledge:*". Language: ${lang}.` }]
      let latest = '', raf = 0
      const text = await chat(msgs, { model: settings.model, maxTokens: 9000, system: 'You are a careful research assistant who never attributes a position to an author without a cited passage.',
        onDelta: t => { latest = t; if (!raf) raf = requestAnimationFrame(() => { raf = 0; res.setAnswer(latest) }) } })
      cancelAnimationFrame(raf)
      res.setAnswer(text, true)
      msgs.push({ role: 'assistant', content: text })
      res.enableFollowUp(msgs)
      status.remove()
    } catch (e) { out.replaceChildren(h('div', { class: 'empty' }, `Could not compare: ${e.message}`)) }
  }

  function renderResult(found, ask, kws) {
    const ans = h('div', { class: 'md cmp-answer' })
    const foot = h('div', { class: 'snip-card-foot', hidden: true })
    const thread = h('div', { class: 'cmp-thread' })
    const fq = h('textarea', { class: 'ai-input', rows: 1, placeholder: 'Ask a follow-up about these books…' })
    const askRow = h('div', { class: 'ai-compose', hidden: true }, fq, h('button', { class: 'icon-btn send', onclick: () => follow() }, icon('send')))
    let msgs = null, current = ''
    const open = (letter, label) => {
      const f = found.find(x => x.letter === letter); if (!f) return
      const m = /(p\.|§)\s?(\d+)/.exec(label || ''); const anchor = m ? (m[1] === '§' ? { section: +m[2] - 1 } : { page: +m[2] - 1 }) : null
      win.setPinned(true)
      shell.openBook(f.b.id, anchor)
    }
    const linkify = el => {
      el.querySelectorAll('p, li, td, th').forEach(n => {
        if (!/\[[A-D][^\]]*\]/.test(n.innerHTML)) return
        n.innerHTML = n.innerHTML.replace(/\[([A-D])((?:\s*(?:p\.|§)\s?\d+(?:[–-]\d+)?[,;]?)+)\]/g, (all, l, refs) =>
          refs.split(/[,;]/).map(r => r.trim()).filter(Boolean).map(r => `<button class="cmp-cite l${L.indexOf(l)}" data-l="${l}" data-r="${r}">${l} ${r}</button>`).join(' '))
      })
      el.querySelectorAll('.cmp-cite').forEach(b => b.onclick = () => open(b.dataset.l, b.dataset.r))
    }
    const columns = h('div', { class: 'cmp-cols' }, found.map((f, i) => h('div', { class: 'cmp-col' },
      h('div', { class: 'cmp-col-head' }, h('b', { class: 'cmp-letter l' + i }, f.letter), h('div', {}, h('b', {}, f.b.title), h('div', { class: 'muted small' }, f.b.author || ''))),
      h('div', { class: 'muted small' }, f.picks.length ? `${f.picks.length} passage${f.picks.length > 1 ? 's' : ''} used (source text)` : 'No matching passage — this book may not cover it'),
      ...f.picks.slice(0, 40).map(x => h('button', { class: 'cmp-pass', onclick: () => open(f.letter, x.s.label) }, h('span', { class: 'ls-label' }, x.s.label), h('span', {}, x.s.text.replace(/\s+/g, ' ').slice(0, 260) + '…'))))))
    const tabs = h('div', { class: 'seg small' }, [['ans', 'Comparison (AI)'], ['src', 'Source passages side by side']].map(([k, l], j) => h('button', { class: 'seg-btn' + (j === 0 ? ' on' : ''), onclick: e => { tabs.querySelectorAll('.seg-btn').forEach(b => b.classList.toggle('on', b === e.currentTarget)); ansWrap.hidden = k !== 'ans'; columns.hidden = k !== 'src' } }, l)))
    const ansWrap = h('div', {}, ans, foot, thread, askRow)
    columns.hidden = true
    out.append(h('div', { class: 'cmp-head' }, h('b', {}, ask), kws ? h('div', { class: 'muted small' }, 'Searched for: ' + kws.slice(0, 12).join(', ')) : null), tabs, ansWrap, columns)
    async function follow() {
      const t = fq.value.trim(); if (!t || !msgs) return
      fq.value = ''
      const qEl = h('div', { class: 'cw-q' }, icon('message', 14), h('span', {}, t)), aEl = h('div', { class: 'md' }, h('span', { class: 'snip-status' }, h('span', { class: 'dots' }), 'Thinking…'))
      thread.append(h('div', { class: 'cw-turn' }, qEl, aEl))
      msgs.push({ role: 'user', content: t + '\n(Use only the passages above; cite like [A p. 12]; say "Not found" when a book is silent.)' })
      try {
        let raf = 0, latest = ''
        const r = await chat(msgs.length > 9 ? [msgs[0], msgs[1], ...msgs.slice(-7)] : msgs, { model: settings.model, maxTokens: 5000, system: 'You are a careful research assistant who never attributes a position to an author without a cited passage.', onDelta: x => { latest = x; if (!raf) raf = requestAnimationFrame(() => { raf = 0; aEl.innerHTML = renderMarkdown(latest) }) } })
        cancelAnimationFrame(raf); aEl.innerHTML = renderMarkdown(r); linkify(aEl); msgs.push({ role: 'assistant', content: r })
      } catch (e) { aEl.innerHTML = renderMarkdown('**Error:** ' + e.message); msgs.pop() }
    }
    fq.addEventListener('keydown', e => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); follow() } })
    return {
      setAnswer(t, done) {
        current = t; ans.innerHTML = renderMarkdown(t)
        if (done) {
          linkify(ans)
          const full = () => `# ${ask}\n\n${found.map(f => `- **${f.letter}** = ${f.b.title}${f.b.author ? ' — ' + f.b.author : ''}`).join('\n')}\n\n${current}`
          foot.hidden = false
          foot.replaceChildren(oneNoteButton(full), speakButton(() => current), h('button', { class: 'mini-btn', onclick: () => copyText(full(), 'Copied') }, 'Copy text'),
            h('button', { class: 'mini-btn', onclick: async () => { const now = Date.now(); await db.putNote({ id: Math.random().toString(36).slice(2) + now.toString(36), bookId: null, title: `Comparison — ${ask.slice(0, 60)}`, body: full(), tags: ['comparison'], createdAt: now, updatedAt: now }); toast('Saved to notes (#comparison)') } }, 'Save note'))
        }
      },
      enableFollowUp(m) { msgs = m; askRow.hidden = false },
    }
  }
  return win
}
