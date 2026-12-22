// Command palette (Ctrl+K / ⌘K): every action, every book, go to page, ask AI — from the keyboard.
import { h, icon } from './dom.js'
import { t } from '../i18n.js'

const RECENT = 'marginalia.recentCommands'
const recent = () => { try { return JSON.parse(localStorage.getItem(RECENT) || '[]') } catch { return [] } }

export function openPalette(getCommands) {
  document.querySelector('.palette-wrap')?.remove()
  const input = h('input', { class: 'palette-input', placeholder: 'Type a command, a book, a page number, or “? question” for AI…', spellcheck: false })
  const list = h('div', { class: 'palette-list' })
  let items = [], sel = 0
  const score = (label, q) => {
    label = label.toLowerCase()
    if (!q) return 1
    if (label.startsWith(q)) return 3
    if (label.includes(q)) return 2
    let i = 0; for (const c of label) if (c === q[i]) i++
    return i === q.length ? 1 : 0
  }
  const render = () => {
    const q = input.value.trim().toLowerCase()
    const all = getCommands(input.value.trim()).filter(Boolean)
    // 8.4: English and Turkish both match; recently used commands come first
    const rec = recent()
    const key = c => `${c.label} ${c.group || ''} ${t(c.label)} ${c.keywords || ''}`
    const sc = c => Math.max(score(c.label + ' ' + (c.group || ''), q), score(t(c.label), q), q.split(/\s+/).length > 1 ? score(key(c), q.split(/\s+/)[0]) : 0)
    const whole = c => { const l = c.label.toLowerCase(), tl = t(c.label).toLowerCase(); return q && (l === q || tl === q) ? 2 : q && (l.includes(q) || tl.includes(q)) ? 1 : 0 } // the full phrase beats a match on its first word
    const rank = c => c.always ? 9 : c.fallback ? -1 : sc(c) + whole(c) + (rec.includes(c.label) ? 1.5 - rec.indexOf(c.label) * 0.1 : 0)
    items = all.filter(c => c.always || c.fallback || sc(c) > 0)
      .sort((a, b) => rank(b) - rank(a)).slice(0, 60)
    sel = Math.min(sel, Math.max(0, items.length - 1))
    list.replaceChildren(...items.map((c, i) => h('button', { class: 'palette-item' + (i === sel ? ' on' : ''), onmousemove: () => { if (sel !== i) { sel = i; mark() } }, onclick: () => run(c) },
      c.icon ? icon(c.icon, 16) : h('span', { class: 'pi-dot' }), h('span', { class: 'pi-label' }, c.label), c.group ? h('span', { class: 'pi-group' }, c.group) : null, c.keys ? h('kbd', {}, c.keys) : null)))
  }
  const mark = () => list.querySelectorAll('.palette-item').forEach((b, i) => b.classList.toggle('on', i === sel))
  const close = () => wrap.remove()
  const run = c => { close(); try { localStorage.setItem(RECENT, JSON.stringify([c.label, ...recent().filter(x => x !== c.label)].slice(0, 8))) } catch {} setTimeout(() => c.run(), 10) }
  input.addEventListener('input', () => { sel = 0; render() })
  input.addEventListener('keydown', e => {
    if (e.key === 'ArrowDown') { e.preventDefault(); sel = Math.min(items.length - 1, sel + 1); mark(); list.children[sel]?.scrollIntoView({ block: 'nearest' }) }
    else if (e.key === 'ArrowUp') { e.preventDefault(); sel = Math.max(0, sel - 1); mark(); list.children[sel]?.scrollIntoView({ block: 'nearest' }) }
    else if (e.key === 'Enter') { e.preventDefault(); if (items[sel]) run(items[sel]) }
    else if (e.key === 'Escape') close()
  })
  const wrap = h('div', { class: 'palette-wrap', onpointerdown: e => { if (e.target === wrap) close() } },
    h('div', { class: 'palette' }, h('div', { class: 'palette-head' }, icon('command', 18), input), list,
      h('div', { class: 'palette-foot muted small' }, '↑↓ to move · Enter to run · Esc to close')))
  wrap._opener = document.activeElement
  document.body.append(wrap)
  render()
  input.focus()
}

export function shortcutsHelp(modal) {
  const rows = [
    ['Ctrl + K', 'Command palette'], ['← / →, PgUp / PgDn, Space', 'Turn pages'], ['Hold mouse + drag', 'Grab an area → Image → Text, formula tools'], ['O', 'Image → Text (drag a box → text with math, for OneNote)'], ['S', 'Grab mode (drag a box)'], ['P', 'Pick pages & chapters'], ['Ctrl + Shift + Space', 'Grab from screen — any app (desktop)'], ['L', 'Lasso tool'], ['B', 'Bookmark this page'],
    ['T', 'Cycle theme'], ['A', 'AI panel'], ['N', 'New note'], ['R', 'Read aloud'], ['G', 'Go to page / %'], ['F / F11', 'Full screen'],
    ['Ctrl + F', 'Search in book'], ['Ctrl + = / −', 'Bigger / smaller text (PDF zoom)'], ['Esc', 'Close popups'], ['?', 'This help'],
  ]
  modal({ title: 'Keyboard shortcuts', body: h('table', { class: 'shortcuts' }, rows.map(([k, d]) => h('tr', {}, h('td', {}, h('kbd', {}, k)), h('td', {}, d)))) })
}
