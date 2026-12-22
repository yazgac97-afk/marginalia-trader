// Reading statistics: active reading time, daily totals/streak, reading speed and time-left estimates.
import { db } from '../db.js'

const KEY = 'marginalia.stats.v1'
const load = () => { try { return JSON.parse(localStorage.getItem(KEY) || '{}') } catch { return {} } }
const save = s => { try { localStorage.setItem(KEY, JSON.stringify(s)) } catch {} }
// 8.4: days are the reader's local calendar day (not UTC — after midnight in Istanbul is already 'today')
const localKey = d => { const x = new Date(d); x.setMinutes(x.getMinutes() - x.getTimezoneOffset()); return x.toISOString().slice(0, 10) }
const today = () => localKey(new Date())

export class ReadingTracker {
  #book; #lastActive = Date.now(); #lastTick = Date.now(); #timer; #last = null
  constructor(book) {
    this.#book = book
    this.rate = book.readRate || null // fraction per second (EMA)
    this.seconds = book.readSeconds || 0
    const bump = () => { this.#lastActive = Date.now() }
    for (const ev of ['pointerdown', 'keydown', 'wheel', 'touchstart']) window.addEventListener(ev, bump, { passive: true, capture: true })
    this.#timer = setInterval(() => this.#tick(), 15000)
    this.dispose = () => {
      clearInterval(this.#timer); this.#tick(true)
      for (const ev of ['pointerdown', 'keydown', 'wheel', 'touchstart']) window.removeEventListener(ev, bump, { capture: true })
    }
  }
  /** called on every relocate with the new fraction */
  onMove(fraction) {
    this.#lastActive = Date.now()
    const now = Date.now()
    if (this.#last) {
      const df = fraction - this.#last.f, dt = (now - this.#last.t) / 1000
      if (df > 0 && df < 0.03 && dt > 4 && dt < 900) {
        const r = df / dt
        this.rate = this.rate ? this.rate * 0.85 + r * 0.15 : r
      }
    }
    this.#last = { f: fraction, t: now }
  }
  #tick(final) {
    const now = Date.now()
    const dt = Math.min(now - this.#lastTick, 20000) / 1000
    this.#lastTick = now
    const active = document.visibilityState === 'visible' && now - this.#lastActive < 3 * 60_000
    if (!active || dt <= 0) return
    this.seconds += dt
    const s = load()
    s.days ??= {}
    s.days[today()] = (s.days[today()] || 0) + dt
    s.total = (s.total || 0) + dt
    save(s)
    db.patchBook(this.#book.id, { readSeconds: Math.round(this.seconds), readRate: this.rate })
  }
  timeLeft(fraction) {
    if (!this.rate || this.rate <= 0) return null
    return (1 - fraction) / this.rate
  }
}

export function fmtDuration(sec) {
  if (sec == null || !isFinite(sec)) return ''
  sec = Math.max(0, Math.round(sec))
  const h = Math.floor(sec / 3600), m = Math.round((sec % 3600) / 60)
  if (h >= 1) return `${h} h ${m} min`
  if (m >= 1) return `${m} min`
  return '<1 min'
}

export function summary() {
  const s = load()
  const days = s.days || {}
  const t = days[today()] || 0
  let streak = 0
  const d = new Date()
  if (!days[today()]) d.setDate(d.getDate() - 1)
  for (;;) {
    const k = localKey(d)
    if ((days[k] || 0) >= 60) { streak++; d.setDate(d.getDate() - 1) } else break
  }
  const week = Array.from({ length: 7 }, (_, i) => { const x = new Date(); x.setDate(x.getDate() - (6 - i)); const k = localKey(x); return { day: k, sec: days[k] || 0 } })
  return { today: t, streak, total: s.total || 0, week }
}

// ---------------------------------------------------------------- Stats screen
export const statsData = () => load()
export function mergeStats(remote) { // used by sync: keep the larger value per day
  const s = load(); s.days ??= {}
  for (const [d, v] of Object.entries(remote?.days || {})) s.days[d] = Math.max(s.days[d] || 0, v)
  s.total = Object.values(s.days).reduce((a, b) => a + b, 0)
  save(s)
}
export async function statsScreen(shell) {
  const { h, icon, iconBtn } = await import('./dom.js')
  const s = load(), days = s.days || {}
  const goal = +(localStorage.getItem('marginalia.dailyGoal') || 20)
  const sum = summary()
  const last30 = Array.from({ length: 30 }, (_, i) => { const x = new Date(); x.setDate(x.getDate() - (29 - i)); const k = localKey(x); return { day: k, sec: days[k] || 0, label: x.getDate() } })
  const max = Math.max(goal * 60, ...last30.map(d => d.sec))
  const weekSum = a => a.reduce((x, d) => x + d.sec, 0)
  const thisWeek = weekSum(last30.slice(-7)), prevWeek = weekSum(last30.slice(-14, -7))
  const [books, quotes, notes, cards, words] = await Promise.all([db.books(), db.quotes(), db.allNotes(), db.cards(), db.words()])
  const perBook = books.filter(b => b.readSeconds > 30).sort((a, b) => b.readSeconds - a.readSeconds).slice(0, 12)
  const bmax = Math.max(1, ...perBook.map(b => b.readSeconds))
  const minToday = sum.today / 60
  const minLabel = minToday < 10 ? (Math.round(minToday * 10) / 10).toLocaleString() : String(Math.round(minToday))
  const pct = Math.min(100, Math.round(minToday / goal * 100))
  const goalInput = h('input', { class: 'input goal-input', type: 'number', min: 5, max: 600, value: goal, onchange: async e => { localStorage.setItem('marginalia.dailyGoal', Math.max(5, +e.target.value || 20)); shell.mount(await statsScreen(shell), 'stats') } })
  const card = (n, l) => h('div', { class: 'st-card' }, h('b', {}, n), h('span', { class: 'muted small' }, l))
  return h('div', { class: 'screen words stats-screen' },
    h('header', { class: 'topbar' }, iconBtn('back', 'Back', () => shell.showLibrary()), h('h2', {}, 'Reading stats'), h('div', { class: 'spacer' })),
    h('div', { class: 'quotes-lib-body' },
      h('div', { class: 'st-top' },
        h('div', { class: 'st-ring', style: { '--p': pct } }, h('div', { title: 'Today’s reading time against your daily goal' }, h('b', {}, `${pct}%`), h('span', { class: 'muted small' }, `${minLabel} of ${goal} min today`))),
        h('div', { class: 'st-cards' },
          card(String(sum.streak), sum.streak === 1 ? 'day streak' : 'days streak'),
          card(thisWeek > 0 ? fmtDuration(thisWeek) : '0 min', `this week (${prevWeek ? (thisWeek >= prevWeek ? '+' : '') + Math.round((thisWeek - prevWeek) / Math.max(1, prevWeek) * 100) + '%' : 'new'})`),
          card(sum.total > 0 ? fmtDuration(sum.total) : '0 min', 'total'),
          card(String(books.filter(b => b.status === 'finished').length), 'books finished'),
          card(String(quotes.length), 'highlights'), card(String(notes.length), 'notes'), card(String(cards.length), 'flashcards'), card(String(words.length), 'words')),
        h('label', { class: 'field goal-field' }, h('span', { class: 'field-label' }, 'Daily goal (minutes)'), goalInput)),
      h('h3', {}, 'Last 30 days'),
      h('div', { class: 'st-bars' }, last30.map(d => h('div', { class: 'st-bar' + (d.sec >= goal * 60 ? ' hit' : ''), title: `${d.day}: ${d.sec > 0 ? fmtDuration(d.sec) : '0 min'}` },
        h('div', { class: 'st-fill', style: { height: Math.max(2, d.sec / max * 100) + '%' } }), h('span', {}, String(d.label))))),
      h('div', { class: 'st-goal-line muted small' }, `Bars: minutes read per day · green = daily goal reached (${goal} min)`),
      perBook.length ? h('h3', {}, 'Time per book') : null,
      h('div', { class: 'st-books' }, perBook.map(b => h('button', { class: 'st-book', onclick: () => shell.openBook(b.id) },
        h('span', { class: 'st-book-t' }, b.title), h('div', { class: 'st-book-bar' }, h('div', { style: { width: b.readSeconds / bmax * 100 + '%' } })),
        h('span', { class: 'muted small', title: 'Time spent reading · how far through the book you are' }, `${fmtDuration(b.readSeconds)} read · ${Math.round((b.progress || 0) * 100)}% through`))))))
}
