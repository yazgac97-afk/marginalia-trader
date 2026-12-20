// 8.13.0: exam grading as plain data, kept apart from the screen so it can be tested.
// One result per question: { state, score, feedback, by }
//   state: 'empty' (not answered → 0 points, the rule shown before the exam starts)
//          'pending' (written answer waiting for a grade) · 'graded' · 'error' (grading failed — still pending, never 0)
//   by:    'local' (multiple choice / true-false, checked on the device) · 'ai' · 'self' (you graded it from the answer key)
// A technical failure is never turned into a wrong answer, and the total only counts real grades.

export const ALLOWED_SCORES = [0, 0.5, 1]
export const isLocalType = t => t === 'mc' || t === 'tf'
const blank = a => a == null || (typeof a === 'string' && !a.trim())

/** First pass, fully on the device. */
export function gradeLocal(qs, answers) {
  return qs.map((q, i) => {
    const a = answers[i]
    if (blank(a)) return { state: 'empty', score: 0, feedback: 'Not answered', by: 'local' }
    if (isLocalType(q.type)) return { state: 'graded', score: Number(a) === Number(q.answer) ? 1 : 0, feedback: '', by: 'local' }
    return { state: 'pending', score: null, feedback: '', by: null }
  })
}

/** Indexes still waiting for a grade (pending or failed). */
export const pendingIds = res => res.map((r, i) => (r.state === 'pending' || r.state === 'error') ? i : -1).filter(i => i >= 0)

/** Pull the JSON array out of a model reply; anything malformed gives []. */
export function parseGrades(out) {
  try { const m = String(out ?? '').match(/\[[\s\S]*\]/); const v = JSON.parse(m ? m[0] : '[]'); return Array.isArray(v) ? v : [] } catch { return [] }
}

/** Apply a model reply. Only ids that were sent, are still waiting, appear once, and carry an allowed score are used.
 *  Returns { applied, ignored } — ignored lists the reasons, for the log. */
export function applyGrades(res, out, askedIds, attempt = null, currentAttempt = attempt) {
  const ignored = []
  if (attempt !== currentAttempt) return { applied: 0, ignored: ['stale attempt'] }
  const asked = new Set(askedIds), seen = new Set()
  let applied = 0
  for (const g of parseGrades(out)) {
    const i = Number(g?.i)
    if (!Number.isInteger(i) || !asked.has(i)) { ignored.push(`unknown id ${g?.i}`); continue }
    if (seen.has(i)) { ignored.push(`duplicate id ${i}`); continue }
    seen.add(i)
    const s = typeof g.score === 'number' ? g.score : (typeof g.score === 'string' && g.score.trim() !== '' ? Number(g.score) : NaN)
    if (!ALLOWED_SCORES.includes(s)) { ignored.push(`bad score for ${i}`); continue }
    const r = res[i]
    if (!r || !(r.state === 'pending' || r.state === 'error')) { ignored.push(`already graded ${i}`); continue }
    res[i] = { state: 'graded', score: s, feedback: String(g.feedback || ''), by: 'ai' }
    applied++
  }
  for (const i of askedIds) if (res[i]?.state === 'pending') res[i] = { ...res[i], state: 'error', feedback: 'Not graded yet — the reply had no valid grade for this answer' }
  return { applied, ignored }
}

/** Mark the asked ids as failed (network error, timeout) — still pending, never 0. */
export function markError(res, ids, msg = 'Grading failed — try again') {
  for (const i of ids) if (res[i] && (res[i].state === 'pending' || res[i].state === 'error')) res[i] = { ...res[i], state: 'error', feedback: msg }
}

/** You grade it yourself from the answer key (offline). A later model reply can't change it. */
export function selfGrade(res, i, score) {
  if (!ALLOWED_SCORES.includes(score)) throw new Error('score must be 0, 0.5 or 1')
  res[i] = { state: 'graded', score, feedback: 'Graded by you from the answer key', by: 'self' }
}

/** Totals. pct only when nothing is waiting. */
export function summarize(res) {
  const n = res.length
  const counted = res.filter(r => r.state === 'graded' || r.state === 'empty')
  const got = counted.reduce((a, r) => a + r.score, 0)
  const pending = n - counted.length
  const final = pending === 0
  return { n, got, gradedOf: counted.length, pending, final, pct: final && n ? Math.round(got / n * 1000) / 10 : null }
}

const fmtNum = x => (Math.round(x * 100) / 100).toString()
/** “2.5 / 3 points · 1 awaiting grading” or “3.5 / 4 points · 87.5%”. */
export function scoreLine(sum) {
  return sum.final ? `${fmtNum(sum.got)} / ${sum.n} points · ${sum.pct}%` : `${fmtNum(sum.got)} / ${sum.gradedOf} points · ${sum.pending} awaiting grading`
}
