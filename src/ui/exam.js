// Exam mode: a timed test from a chapter (or any source), graded at the end — score, time, results by topic,
// weak topics, every question with the right answer, explanation and a link to the page. Mistakes → flashcards.
import { h, icon, toast, renderMarkdown } from './dom.js'
import { floatWin } from './floatwin.js'
import { chat } from '../ai/client.js'
import { settings, hasKey } from '../settings.js'
import { db, uid } from '../db.js'
import { sourceSelect, sourceText, fitText, goToRef, refLabel } from './sources.js'
import { ONENOTE } from '../edition.js'
import { gradeLocal, pendingIds, applyGrades, markError, selfGrade, summarize, scoreLine } from './examgrade.js'

const examKey = id => `${id}:exams`
const openKey = id => `${id}:exam:open` // 8.13.0: the exam in progress (answers + grades) survives closing the app
const lang = () => settings.answerLanguage === 'Auto' ? 'the language of the text' : settings.answerLanguage
const fmtT = s => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`
const md = t => h('div', { class: 'md', html: renderMarkdown(String(t ?? '')) })
const parseJSON = (out, open = '[') => { try { const re = open === '[' ? /\[[\s\S]*\]/ : /\{[\s\S]*\}/; return JSON.parse(out.match(re)?.[0] || (open === '[' ? '[]' : '{}')) } catch { return open === '[' ? [] : {} } }

export async function examHistory(bookId) { return (await db.cacheGet(examKey(bookId)).catch(() => null)) || [] }

export function openExam(reader, { source = 'section' } = {}) {
  const body = h('div', { class: 'exam' })
  const win = floatWin({ title: `Exam — ${reader.book.title}`, iconName: 'award', body, cls: 'exam-win', key: 'exam', width: 760, height: 760, onClose: () => { clearInterval(state.tick); state.ctrl?.abort() } })
  const state = { tick: 0, ctrl: null }
  win.ws = () => ({ type: 'exam' })
  setup()

  async function setup() {
    clearInterval(state.tick)
    const src = sourceSelect(reader, source)
    const count = h('select', { class: 'mini-select' }, [5, 10, 15, 20, 30].map(n => h('option', { value: n, selected: n === 10 }, `${n} questions`)))
    const diff = h('select', { class: 'mini-select' }, [['mixed', 'Mixed difficulty'], ['easy', 'Easy'], ['medium', 'Medium'], ['hard', 'Hard']].map(([v, l]) => h('option', { value: v }, l)))
    const timer = h('select', { class: 'mini-select' }, [['0', 'No time limit'], ['q45', '45 s per question'], ['q90', '90 s per question'], ['t10', '10 minutes total'], ['t20', '20 minutes total'], ['t45', '45 minutes total']].map(([v, l]) => h('option', { value: v, selected: v === 'q90' }, l)))
    const types = [['mc', 'Multiple choice', true], ['tf', 'True / false', true], ['short', 'Short answer (graded by AI)', true], ['calc', 'Calculation / formula', !!reader.book.mathMode]]
      .map(([k, l, on]) => h('label', { class: 'check' }, h('input', { type: 'checkbox', value: k, checked: on }), h('span', {}, l)))
    const practice = h('label', { class: 'check' }, h('input', { type: 'checkbox' }), h('span', {}, 'Practice: show the answer after each question'))
    const hist = await examHistory(reader.book.id)
    const open = await db.cacheGet(openKey(reader.book.id)).catch(() => null)
    const resume = open?.qs?.length ? h('div', { class: 'exam-weak' }, icon('clock', 16), h('span', {}, h('b', {}, 'Unfinished: '), `${open.title} — `,
      open.res ? scoreLine(summarize(open.res)) : `${open.answers.filter(a => a != null && a !== '').length} / ${open.qs.length} answered`),
      h('div', { class: 'spacer' }), h('button', { class: 'btn small primary', onclick: () => open.res ? showResult(open) : run(open, true) }, open.res ? 'Open results' : 'Resume'),
      h('button', { class: 'btn small', onclick: async () => { await db.cacheSet(openKey(reader.book.id), null).catch(() => {}); setup() } }, 'Discard')) : null
    body.replaceChildren(resume,
      h('div', { class: 'exam-hero' }, icon('award', 28), h('div', {}, h('h2', {}, 'Exam mode'), h('div', { class: 'muted' }, 'A timed test on what you read — then your score, weak topics and the pages to re-read.'))),
      h('div', { class: 'exam-form' },
        h('label', { class: 'pop-row' }, h('span', {}, 'On'), src),
        h('label', { class: 'pop-row' }, h('span', {}, 'Questions'), count),
        h('label', { class: 'pop-row' }, h('span', {}, 'Difficulty'), diff),
        h('label', { class: 'pop-row' }, h('span', {}, 'Time'), timer),
        h('div', { class: 'exam-types' }, types), practice,
        h('div', { class: 'muted small' }, 'Rules: an unanswered question counts 0 points. Multiple choice and true/false are checked on this device; written answers are graded by the AI after you finish — if that fails they stay “awaiting grading”, never wrong.')),
      h('div', { class: 'row' }, h('div', { class: 'spacer' }),
        h('button', { class: 'btn primary big', onclick: () => generate({
          src: src.value, srcLabel: src.selectedOptions[0]?.textContent, n: +count.value, diff: diff.value, timer: timer.value,
          types: types.map(t => t.querySelector('input')).filter(i => i.checked).map(i => i.value), practice: practice.querySelector('input').checked }) }, icon('play', 16), ' Start exam')),
      hist.length ? h('div', { class: 'exam-hist' }, h('h4', {}, 'Your last exams'),
        hist.slice(0, 6).map(x => h('div', { class: 'exam-hist-row' }, h('span', {}, new Date(x.at).toLocaleDateString()), h('span', { class: 'muted' }, x.title), h('div', { class: 'spacer' }),
          x.weak?.length ? h('span', { class: 'muted small' }, 'weak: ' + x.weak.slice(0, 2).join(', ')) : null, h('b', { class: 'exam-pct ' + gradeCls(x.pct) }, x.pct + '%')))) : null)
  }

  async function generate(cfg) {
    if (!hasKey()) return toast('Add your API key first (the key button in the top bar)')
    if (!cfg.types.length) return toast('Pick at least one question type')
    const status = h('div', { class: 'snip-status' }, h('span', { class: 'dots' }), 'Reading…')
    body.replaceChildren(h('div', { class: 'exam-loading' }, status))
    const say = t => status.replaceChildren(h('span', { class: 'dots' }), t)
    try {
      const s = await sourceText(reader, cfg.src, say)
      const text = await fitText(s.text, { key: `${reader.book.id}:exam:${cfg.src}`, status: say })
      say(`Writing ${cfg.n} questions…`)
      state.ctrl = new AbortController()
      const out = await chat([{ role: 'user', content: `<text title="${(s.title || '').replace(/"/g, '')}">\n${text}\n</text>\n\nWrite an exam of exactly ${cfg.n} questions that tests real understanding of this text (not trivia). Difficulty: ${cfg.diff}. Question types to use (mix them): ${cfg.types.map(t => ({ mc: 'multiple choice with 4 options (one correct, plausible distractors)', tf: 'true/false', short: 'short answer (1–3 sentences)', calc: 'calculation / formula question with a numeric or formula answer' }[t])).join('; ')}.
Cover the whole text; every question has a topic (2–4 words; reuse the same topic names so they can be grouped) and a source reference copied from the [p. N] / [§N] markers.
Math in LaTeX ($…$). Language: ${lang()}.
Reply with ONLY a JSON array:
[{"type":"mc|tf|short|calc","q":"…","options":["…","…","…","…"],"answer":0,"explanation":"why, 1–3 sentences","topic":"…","ref":"p. 12"}]
- mc: "answer" = index (0–3) of the correct option. tf: "options":["True","False"], "answer" 0 or 1. short/calc: no options, "answer" = the model answer text.` }],
      { model: settings.model, maxTokens: 9000, signal: state.ctrl.signal, system: 'You write rigorous, fair exams from a given text. Reply with JSON only.' })
      const qs = parseJSON(out).filter(q => q?.q && (q.type === 'short' || q.type === 'calc' || Array.isArray(q.options))).slice(0, cfg.n)
      if (!qs.length) throw new Error('The AI did not return questions — try again or pick a longer source')
      run({ ...cfg, title: s.title, qs })
    } catch (e) {
      if (e.name === 'AbortError') return
      body.replaceChildren(h('div', { class: 'empty' }, h('p', {}, `Could not make the exam: ${e.message}`), h('button', { class: 'btn', onclick: setup }, 'Back')))
    }
  }

  function run(ex, resume = false) {
    if (!resume) { ex.answers = ex.qs.map(() => null); ex.times = ex.qs.map(() => 0); ex.started = Date.now(); delete ex.res; delete ex.secs; ex.attempt = 0; ex.logged = false; ex.id = undefined }
    ex.finished = false
    let i = 0, qStart = Date.now()
    const per = ex.timer.startsWith('q') ? +ex.timer.slice(1) : 0
    const total = ex.timer.startsWith('t') ? +ex.timer.slice(1) * 60 : 0
    const clock = h('span', { class: 'exam-clock' }), prog = h('div', { class: 'exam-prog' }, h('div'))
    const card = h('div', { class: 'exam-card' })
    const nav = h('div', { class: 'exam-dots' })
    body.replaceChildren(h('div', { class: 'exam-top' }, h('b', {}, ex.title), h('div', { class: 'spacer' }), icon('clock', 15), clock,
      h('button', { class: 'btn small', onclick: () => finish() }, 'Finish')), prog, nav, card)
    const left = () => per ? per - (Date.now() - qStart) / 1000 : total ? total - (Date.now() - ex.started) / 1000 : (Date.now() - ex.started) / 1000
    state.tick = setInterval(() => {
      const t = left()
      clock.textContent = fmtT(Math.max(0, t)); clock.classList.toggle('low', (per || total) && t < 10)
      if ((per || total) && t <= 0) { if (per && i < ex.qs.length - 1) { save(); show(i + 1) } else finish() }
    }, 250)
    const save = () => { ex.times[i] += (Date.now() - qStart) / 1000; qStart = Date.now(); persist(ex) }
    // 8.14: one tap, one key press, one step. A move belongs to the question it was made on; the second half of a double tap
    // (event.detail 2) and a held key (event.repeat, below) are not a new decision.
    const again = ev => (ev?.detail || 0) > 1
    const move = (from, to, ev = null) => { if (ex.finished || i !== from || again(ev)) return false; save(); show(to); return true }
    const show = k => {
      i = k; qStart = Date.now()
      const at = k; let taken = false
      const q = ex.qs[i]
      prog.firstChild.style.width = (i / ex.qs.length * 100) + '%'
      nav.replaceChildren(...ex.qs.map((_, j) => h('button', { class: 'exam-dot' + (j === i ? ' cur' : '') + (ex.answers[j] != null && ex.answers[j] !== '' ? ' done' : ''), onclick: () => { save(); show(j) } }, String(j + 1))))
      const choose = (v, ev) => {
        if (ex.finished || i !== at || taken || again(ev)) return
        taken = true
        ex.answers[at] = v; persist(ex)
        if (ex.practice && (q.type === 'mc' || q.type === 'tf')) return reveal()
        card.querySelectorAll('.exam-opt').forEach((b, j) => b.classList.toggle('on', j === v))
        if (at < ex.qs.length - 1) setTimeout(() => move(at, at + 1), 260); else taken = false // the last answer can still be changed
      }
      const reveal = () => {
        card.querySelectorAll('.exam-opt').forEach((b, j) => { b.disabled = true; b.classList.toggle('right', j === +q.answer); b.classList.toggle('wrong', j === ex.answers[i] && j !== +q.answer) })
        card.append(h('div', { class: 'exam-expl' }, md(q.explanation || ''), q.ref ? h('button', { class: 'link small', onclick: () => goToRef(reader, q.ref) }, '→ ' + refLabel(reader, q.ref)) : null))
      }
      const head = h('div', { class: 'exam-qhead' }, h('span', { class: 'tag' }, `${i + 1} / ${ex.qs.length}`), h('span', { class: 'muted small' }, q.topic || ''))
      let ctrl
      if (q.type === 'mc' || q.type === 'tf') ctrl = h('div', { class: 'exam-opts' }, q.options.map((o, j) => h('button', { class: 'exam-opt' + (ex.answers[i] === j ? ' on' : ''), onclick: e => choose(j, e) }, h('kbd', {}, String(j + 1)), md(o))))
      else {
        const ta = h('textarea', { class: 'input exam-ta', rows: 4, placeholder: q.type === 'calc' ? 'Your answer (number or formula; LaTeX ok)…' : 'Your answer…', oninput: e => { ex.answers[i] = e.target.value; persistSoon(ex) } }, ex.answers[i] || '')
        ctrl = h('div', {}, ta, h('div', { class: 'row' }, h('div', { class: 'spacer' }), ex.practice ? h('button', { class: 'btn', onclick: () => card.append(h('div', { class: 'exam-expl' }, h('b', {}, 'Model answer: '), md(q.answer), md(q.explanation || ''))) }, 'Show answer') : null,
          h('button', { class: 'btn primary', onclick: e => { at < ex.qs.length - 1 ? move(at, at + 1, e) : !again(e) && finish() } }, i < ex.qs.length - 1 ? 'Next →' : 'Finish')))
        setTimeout(() => ta.focus(), 30)
      }
      card.replaceChildren(head, md(q.q), ctrl,
        h('div', { class: 'row exam-foot' }, i > 0 ? h('button', { class: 'btn small', onclick: e => move(at, at - 1, e) }, '← Back') : null, h('div', { class: 'spacer' }),
          at < ex.qs.length - 1 ? h('button', { class: 'btn small', onclick: e => move(at, at + 1, e) }, 'Skip →') : null))
      if ((q.type === 'mc' || q.type === 'tf') && (document.activeElement === document.body || body.contains(document.activeElement))) card.focus({ preventScroll: true }) // the next key belongs to this question, not to the book
    }
    // ↑ ↓ choose, Enter confirms, 1–4 answer at once, ← → previous / next question. Held keys do nothing.
    card.addEventListener('keydown', e => {
      if (e.key === 'Enter' && e.repeat) return e.preventDefault()
      if (e.target.tagName === 'TEXTAREA') return
      const opts = [...card.querySelectorAll('.exam-opt')], n = +e.key
      if (e.repeat && !/^Arrow(Up|Down)$/.test(e.key)) return e.preventDefault()
      if (n >= 1 && n <= opts.length) { e.preventDefault(); return opts[n - 1].click() }
      if ((e.key === 'ArrowDown' || e.key === 'ArrowUp') && opts.length) {
        e.preventDefault()
        const cur = opts.findIndex(o => o.classList.contains('focus')), nx = cur < 0 ? (e.key === 'ArrowDown' ? 0 : opts.length - 1) : (cur + (e.key === 'ArrowDown' ? 1 : -1) + opts.length) % opts.length
        opts.forEach((o, j) => o.classList.toggle('focus', j === nx)); return opts[nx].focus({ preventScroll: true })
      }
      if (e.key === 'Enter' && e.target === card) { const f = opts.find(o => o.classList.contains('focus') || o.classList.contains('on')); if (f) { e.preventDefault(); f.click() } }
      if (e.key === 'ArrowRight' && i < ex.qs.length - 1) { e.preventDefault(); move(i, i + 1) }
      if (e.key === 'ArrowLeft' && i > 0) { e.preventDefault(); move(i, i - 1) }
    })
    card.tabIndex = 0
    show(0); setTimeout(() => card.focus(), 50)
    async function finish() {
      if (ex.finished) return // timer and click, double click, held Enter: one submission
      ex.finished = true
      clearInterval(state.tick); save()
      await gradeExam(ex)
    }
  }

  let persistT = 0
  function persist(ex) { clearTimeout(persistT); const { finished, ...keep } = ex; return db.cacheSet(openKey(reader.book.id), JSON.parse(JSON.stringify(keep))).catch(() => {}) }
  function persistSoon(ex) { clearTimeout(persistT); persistT = setTimeout(() => persist(ex), 600) }

  async function gradeExam(ex) {
    ex.res ||= gradeLocal(ex.qs, ex.answers)
    ex.secs ??= Math.round((Date.now() - ex.started) / 1000)
    await persist(ex)
    await gradePending(ex)
    showResult(ex)
  }

  // Sends only the answers still waiting. A failure keeps them waiting; a late reply from an older attempt is ignored.
  async function gradePending(ex) {
    const ids = pendingIds(ex.res)
    if (!ids.length) return
    if (!hasKey() || (typeof navigator !== 'undefined' && navigator.onLine === false)) { markError(ex.res, ids, 'Offline — grade it yourself from the answer key, or try again later'); return persist(ex) }
    body.replaceChildren(h('div', { class: 'exam-loading' }, h('div', { class: 'snip-status' }, h('span', { class: 'dots' }), `Grading ${ids.length} written answer${ids.length > 1 ? 's' : ''}…`)))
    const attempt = ex.attempt = (ex.attempt || 0) + 1
    const ctrl = state.ctrl = new AbortController()
    const timeout = setTimeout(() => ctrl.abort(), 90000)
    try {
      const out = await chat([{ role: 'user', content: `Grade these exam answers fairly. For each: score 0, 0.5 or 1 and one short line of feedback (what was right / missing). Equivalent formulas or numbers within rounding count as correct. Language: ${lang()}.\n${ids.map(i => `#${i}\nQuestion: ${ex.qs[i].q}\nModel answer: ${ex.qs[i].answer}\nStudent answer: ${ex.answers[i]}`).join('\n\n')}\n\nGrade exactly these ids: ${ids.join(', ')}. Reply with ONLY JSON: [{"i":${ids[0]},"score":1,"feedback":"…"}]` }],
        { model: settings.model, maxTokens: 3000, signal: ctrl.signal, system: 'You are a fair, precise examiner. JSON only.' })
      const r = applyGrades(ex.res, out, ids, attempt, ex.attempt)
      if (r.ignored.length) console.warn('[exam] ignored grades:', r.ignored)
    } catch (e) {
      markError(ex.res, ids, e.name === 'AbortError' ? 'Grading timed out — try again' : 'Grading failed: ' + e.message)
    } finally { clearTimeout(timeout) }
    await persist(ex)
  }

  async function showResult(ex) {
    const res = ex.res, sum = summarize(res)
    const secs = ex.secs || 0
    const answerText = (q, a) => q.type === 'mc' || q.type === 'tf' ? (a == null ? '—' : q.options[a]) : (a || '—')
    const right = q => q.type === 'mc' || q.type === 'tf' ? q.options[+q.answer] : q.answer
    const counted = r => r.state === 'graded' || r.state === 'empty'
    const topics = {}
    ex.qs.forEach((q, i) => { const t = q.topic || 'General'; (topics[t] ||= { n: 0, got: 0, refs: new Set() }); if (!counted(res[i])) return; topics[t].n++; topics[t].got += res[i].score; if (res[i].score < 1 && q.ref) topics[t].refs.add(q.ref) })
    const tl = Object.entries(topics).filter(([, x]) => x.n).map(([t, x]) => ({ t, ...x, pct: Math.round(x.got / x.n * 100) })).sort((a, b) => a.pct - b.pct)
    const weak = sum.final ? tl.filter(x => x.pct < 70).map(x => x.t) : []
    const wrong = ex.qs.map((q, i) => ({ q, i, r: res[i] })).filter(x => counted(x.r) && x.r.score < 1)
    const pct = sum.pct
    // history, weak topics and streaks only once every answer has a grade — and only once per exam
    if (sum.final && !ex.logged) {
      ex.logged = true
      const hist = await examHistory(reader.book.id)
      if (!hist.some(x => x.id === ex.id)) {
        ex.id ||= uid()
        hist.unshift({ id: ex.id, at: Date.now(), title: ex.title, n: ex.qs.length, got: sum.got, pct, secs, weak, topics: tl.map(({ refs, ...x }) => x) })
        await db.cacheSet(examKey(reader.book.id), hist.slice(0, 50)).catch(() => {})
      }
      await db.cacheSet(openKey(reader.book.id), null).catch(() => {})
    }
    const scoreBy = r => r.by === 'self' ? ' (graded by you)' : r.by === 'ai' ? ' (graded by AI)' : ''
    const reportMd = () => `# Exam — ${ex.title}\n**${scoreLine(sum)}** · ${fmtT(secs)}\n\n## By topic\n${tl.map(x => `- ${x.t}: ${x.pct}%`).join('\n')}\n\n## Questions\n${ex.qs.map((q, i) => `${i + 1}. ${q.q}\n   - Your answer: ${answerText(q, ex.answers[i])}\n   - Score: ${counted(res[i]) ? res[i].score + scoreBy(res[i]) : 'awaiting grading'}\n   - Correct: ${right(q)}\n   - ${q.explanation || ''} ${q.ref ? `[${q.ref}]` : ''}`).join('\n')}`
    const cls = sum.final ? gradeCls(pct) : 'g-c'
    const waiting = pendingIds(res)
    body.replaceChildren(
      h('div', { class: 'exam-result' },
        h('div', { class: 'exam-score ' + cls }, h('b', {}, sum.final ? pct + '%' : '…'), h('span', {}, `${scoreLine(sum)} · ${fmtT(secs)}`)),
        h('div', { class: 'exam-topics' }, h('h4', {}, 'By topic'), tl.map(x => h('div', { class: 'exam-topic' },
          h('span', {}, x.t), h('div', { class: 'exam-bar' }, h('div', { class: gradeCls(x.pct), style: { width: Math.max(4, x.pct) + '%' } })), h('b', {}, x.pct + '%'),
          x.refs.size ? h('span', { class: 'exam-refs' }, [...x.refs].slice(0, 3).map(r => h('button', { class: 'link small', title: 'Re-read', onclick: () => goToRef(reader, r) }, refLabel(reader, r)))) : null)))),
      waiting.length ? h('div', { class: 'exam-weak' }, icon('clock', 16), h('span', {}, h('b', {}, `${waiting.length} awaiting grading. `), 'Final %, history and weak topics wait until every answer has a grade.'),
        h('div', { class: 'spacer' }), h('button', { class: 'btn small primary', onclick: async () => { await gradePending(ex); showResult(ex) } }, icon('refresh', 14), ' Grade the waiting answers')) : null,
      !sum.final ? null : weak.length ? h('div', { class: 'exam-weak' }, icon('target', 16), h('span', {}, h('b', {}, 'Weak topics: '), weak.join(', '))) : h('div', { class: 'exam-weak good' }, '✓ No weak topics — well done'),
      h('div', { class: 'row wrap exam-actions' },
        wrong.length ? h('button', { class: 'btn primary', onclick: async () => {
          const now = Date.now()
          const made = []
          for (const { q } of wrong) { const card = { id: uid(), front: q.q + (q.options && q.type === 'mc' ? '\n\n' + q.options.map((o, j) => `${'ABCD'[j]}) ${o}`).join('\n') : ''), back: `${right(q)}\n\n${q.explanation || ''}`, source: 'exam mistake', excerpt: q.ref || '', bookId: reader.book.id, bookTitle: reader.book.title, createdAt: now, due: now, interval: 0, ease: 2.5, reps: 0 }; made.push(card); await db.putCard(card) }
          toast(`${wrong.length} flashcards from your mistakes — in Daily review`)
          if (ONENOTE && reader.book.onenoteBook?.sectionId) import('../onenote/study.js').then(S => S.addRevision(made.map(c => ({ ...c, anchor: reader.viewer?.currentAnchor?.() || null, chapter: reader.lastInfo?.section || '' }))))
        } }, icon('cards', 15), ` Flashcards from my ${wrong.length} mistakes`) : null,
        weak.length ? h('button', { class: 'btn', onclick: () => import('./chatwin.js').then(({ openChatWindow }) => openChatWindow({ book: reader.book, text: wrong.map(({ q, i }) => `Q: ${q.q}\nMy answer: ${answerText(q, ex.answers[i])}\nCorrect: ${right(q)}`).join('\n\n'), source: `exam on “${ex.title}”`, meta: () => reader.aiMeta(), tutor: { level: localStorage.getItem('marginalia.tutorLevel') || 'intermediate', title: 'my weak topics: ' + weak.join(', ') }, onNote: (m, l) => reader.floatNote(null, { body: m, label: l }) })) }, icon('bulb', 15), ' Teach me my weak topics') : null,
        wrong.length && sum.final ? h('button', { class: 'btn', onclick: () => run({ ...ex, id: undefined, logged: false, qs: wrong.map(x => x.q), title: ex.title + ' (retake)' }) }, icon('refresh', 15), ' Retake wrong ones') : null,
        h('button', { class: 'btn', onclick: () => reader.floatNote(null, { body: reportMd(), label: `Exam — ${ex.title} (${sum.final ? pct + '%' : 'grading pending'})` }) }, icon('note', 15), ' Save as note'),
        h('button', { class: 'btn', onclick: setup }, ' New exam')),
      h('div', { class: 'exam-review' }, h('h4', {}, 'Answers'), ex.qs.map((q, i) => {
        const r = res[i], wait = !counted(r)
        return h('div', { class: 'exam-rev ' + (wait ? 'half' : r.score >= 1 ? 'ok' : r.score > 0 ? 'half' : 'bad') },
          h('div', { class: 'exam-qhead' }, h('span', { class: 'tag' }, String(i + 1)), h('span', { class: 'muted small' }, q.topic || ''), h('div', { class: 'spacer' }),
            h('b', {}, wait ? '… awaiting grading' : r.state === 'empty' ? '✗ not answered' : (r.score >= 1 ? '✓' : r.score > 0 ? '½' : '✗') + scoreBy(r))),
          md(q.q),
          h('div', { class: 'exam-ans' }, h('span', { class: 'muted small' }, 'Your answer: '), md(answerText(q, ex.answers[i]))),
          wait || r.score < 1 ? h('div', { class: 'exam-ans right' }, h('span', { class: 'muted small' }, 'Correct: '), md(right(q))) : null,
          r.feedback ? h('div', { class: 'muted small' }, r.feedback) : null,
          wait ? h('div', { class: 'row' }, h('span', { class: 'muted small' }, 'Grade it yourself:'), [[0, '0'], [0.5, '½'], [1, '1']].map(([v, l]) => h('button', { class: 'btn small', onclick: async () => { selfGrade(res, i, v); await persist(ex); showResult(ex) } }, l))) : null,
          q.explanation ? h('div', { class: 'exam-expl' }, md(q.explanation)) : null,
          q.ref ? h('button', { class: 'link small', onclick: () => goToRef(reader, q.ref) }, '→ ' + refLabel(reader, q.ref)) : null)
      })))
  }
  return win
}
const gradeCls = p => p >= 85 ? 'g-a' : p >= 70 ? 'g-b' : p >= 50 ? 'g-c' : 'g-d'
