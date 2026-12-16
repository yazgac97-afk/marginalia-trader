// Connections graph: notes, books, #tags (and optionally highlights) as a force-directed map.
// [[links]] between notes, note → book, note → tag. Drag to pan, wheel / pinch to zoom, drag a dot to move it,
// click a dot to open it.
import { h, icon, iconBtn } from './dom.js'
import { db } from '../db.js'
import { noteTags } from './noterender.js'

const COL = { note: '#7c9cff', book: '#f2b84b', tag: '#5fd0a0', quote: '#e06c9f' }

export async function graphScreen(shell) {
  const canvas = h('canvas', { class: 'graph-canvas' })
  const info = h('div', { class: 'graph-info muted small' })
  const showQ = h('input', { type: 'checkbox' })
  const search = h('input', { class: 'input', type: 'search', placeholder: 'Find a dot…' })
  const el = h('div', { class: 'screen words graph-screen' },
    h('header', { class: 'topbar' }, iconBtn('back', 'Back', () => shell.showLibrary()), h('h2', {}, 'Connections'), h('div', { class: 'spacer' }), search,
      h('label', { class: 'check small' }, showQ, h('span', {}, 'Highlights')),
      h('div', { class: 'graph-legend' }, Object.entries({ note: 'Notes', book: 'Books', tag: '#Tags', quote: 'Highlights' }).map(([k, l]) => h('span', {}, h('i', { style: { background: COL[k] } }), l)))),
    h('div', { class: 'graph-wrap' }, canvas, info))
  let nodes = [], links = [], byId = new Map()
  const build = async () => {
    const [notes, books, quotes] = await Promise.all([db.allNotes(), db.books(), showQ.checked ? db.quotes() : []])
    nodes = []; links = []; byId = new Map()
    const add = (id, type, label, ref) => { if (!byId.has(id)) { const n = { id, type, label, ref, x: (Math.random() - 0.5) * 600, y: (Math.random() - 0.5) * 600, vx: 0, vy: 0, deg: 0 }; byId.set(id, n); nodes.push(n) } return byId.get(id) }
    const link = (a, b) => { if (a && b && a !== b) { links.push([a, b]); a.deg++; b.deg++ } }
    const bookMap = new Map(books.map(b => [b.id, b]))
    const titleMap = new Map()
    for (const n of notes) titleMap.set((n.title || '').toLowerCase().trim(), n)
    for (const n of notes) {
      const label = n.title || (n.body || '').split('\n').find(l => l.trim())?.replace(/^#+\s*/, '').slice(0, 40) || 'Note'
      const nn = add('n:' + n.id, 'note', label, n)
      if (n.bookId && bookMap.has(n.bookId)) link(nn, add('b:' + n.bookId, 'book', bookMap.get(n.bookId).title, bookMap.get(n.bookId)))
      for (const t of (n.tags?.length ? n.tags : noteTags(n))) link(nn, add('t:' + t, 'tag', '#' + t, t))
      for (const m of (n.body || '').matchAll(/\[\[([^\]]+)\]\]/g)) { const tgt = titleMap.get(m[1].toLowerCase().trim()); if (tgt) link(nn, add('n:' + tgt.id, 'note', tgt.title || 'Note', tgt)) }
    }
    for (const q of quotes.slice(0, 400)) if (bookMap.has(q.bookId)) link(add('q:' + q.id, 'quote', q.text.slice(0, 40), q), add('b:' + q.bookId, 'book', bookMap.get(q.bookId).title, bookMap.get(q.bookId)))
    info.textContent = nodes.length ? `${nodes.filter(n => n.type === 'note').length} notes · ${nodes.filter(n => n.type === 'book').length} books · ${nodes.filter(n => n.type === 'tag').length} tags · ${links.length} links — click a dot to open it` : 'No notes yet — write notes with [[links]] and #tags and they appear here.'
    heat = 1
  }
  // view
  let scale = 1, ox = 0, oy = 0, heat = 1, drag = null, hover = null, raf = 0, found = null
  const ctx = canvas.getContext('2d')
  const size = () => { const r = canvas.getBoundingClientRect(); const d = devicePixelRatio || 1; canvas.width = r.width * d; canvas.height = r.height * d; ctx.setTransform(d, 0, 0, d, 0, 0); return r }
  const radius = n => n.type === 'book' ? 9 + Math.min(10, n.deg) : n.type === 'tag' ? 6 + Math.min(6, n.deg / 2) : n.type === 'quote' ? 3.5 : 5.5 + Math.min(6, n.deg / 2)
  const tick = () => {
    if (heat > 0.02) {
      const k = 60
      for (let i = 0; i < nodes.length; i++) {
        const a = nodes[i]
        for (let j = i + 1; j < nodes.length; j++) {
          const b = nodes[j]; let dx = a.x - b.x, dy = a.y - b.y; const d2 = dx * dx + dy * dy + 0.01
          if (d2 > 160000) continue
          const f = k * k / d2 * 0.6; dx *= f; dy *= f; a.vx += dx; a.vy += dy; b.vx -= dx; b.vy -= dy
        }
      }
      for (const [a, b] of links) { const dx = b.x - a.x, dy = b.y - a.y, d = Math.sqrt(dx * dx + dy * dy) + 0.01, f = (d - (a.type === 'quote' || b.type === 'quote' ? 30 : 80)) * 0.08; a.vx += dx / d * f; a.vy += dy / d * f; b.vx -= dx / d * f; b.vy -= dy / d * f }
      for (const n of nodes) { if (n === drag?.node) continue; n.vx -= n.x * 0.004; n.vy -= n.y * 0.004; n.x += Math.max(-30, Math.min(30, n.vx * heat)); n.y += Math.max(-30, Math.min(30, n.vy * heat)); n.vx *= 0.5; n.vy *= 0.5 }
      heat *= 0.985
    }
    draw()
    raf = requestAnimationFrame(tick)
  }
  const toScreen = n => [n.x * scale + ox, n.y * scale + oy]
  const draw = () => {
    const r = canvas.getBoundingClientRect()
    ctx.clearRect(0, 0, r.width, r.height)
    ctx.lineWidth = 1; ctx.strokeStyle = 'rgba(160,160,190,.25)'
    ctx.beginPath()
    for (const [a, b] of links) { const [x1, y1] = toScreen(a), [x2, y2] = toScreen(b); ctx.moveTo(x1, y1); ctx.lineTo(x2, y2) }
    ctx.stroke()
    for (const n of nodes) {
      const [x, y] = toScreen(n), rr = radius(n) * Math.max(0.6, Math.min(1.6, scale))
      ctx.beginPath(); ctx.arc(x, y, rr, 0, Math.PI * 2); ctx.fillStyle = COL[n.type]; ctx.globalAlpha = found && !found.has(n) ? 0.2 : 1; ctx.fill()
      if (n === hover || found?.has(n)) { ctx.lineWidth = 2; ctx.strokeStyle = '#fff'; ctx.stroke() }
      if (n.type !== 'quote' && (scale > 0.9 || n.type === 'book' || n === hover || n.deg > 3)) {
        ctx.font = `${n.type === 'book' ? 600 : 400} ${n.type === 'book' ? 12.5 : 11.5}px system-ui, sans-serif`; ctx.fillStyle = '#e6e6ee'
        ctx.fillText(n.label.length > 34 ? n.label.slice(0, 34) + '…' : n.label, x + rr + 4, y + 4)
      }
      ctx.globalAlpha = 1
    }
  }
  const pick = (cx, cy) => { let best = null, bd = 16; for (const n of nodes) { const [x, y] = toScreen(n), d = Math.hypot(x - cx, y - cy); if (d < Math.max(bd, radius(n) + 4)) { best = n; bd = d } } return best }
  const pos = e => { const r = canvas.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top] }
  canvas.addEventListener('pointerdown', e => {
    canvas.setPointerCapture(e.pointerId)
    const [x, y] = pos(e); const n = pick(x, y)
    drag = { node: n, x, y, ox, oy, moved: false }
  })
  canvas.addEventListener('pointermove', e => {
    const [x, y] = pos(e)
    if (!drag) { const n = pick(x, y); if (n !== hover) { hover = n; canvas.style.cursor = n ? 'pointer' : 'grab'; info.textContent = n ? `${n.type === 'note' ? 'Note' : n.type === 'book' ? 'Book' : n.type === 'tag' ? 'Tag' : 'Highlight'}: ${n.label} · ${n.deg} links` : info.textContent } return }
    if (Math.hypot(x - drag.x, y - drag.y) > 3) drag.moved = true
    if (drag.node) { drag.node.x = (x - ox) / scale; drag.node.y = (y - oy) / scale; heat = Math.max(heat, 0.3) }
    else { ox = drag.ox + (x - drag.x); oy = drag.oy + (y - drag.y) }
  })
  canvas.addEventListener('pointerup', () => {
    const d = drag; drag = null
    if (d && !d.moved && d.node) open(d.node)
  })
  canvas.addEventListener('wheel', e => {
    e.preventDefault()
    const [x, y] = pos(e), f = Math.exp(-e.deltaY * 0.0015)
    const ns = Math.max(0.2, Math.min(4, scale * f))
    ox = x - (x - ox) * ns / scale; oy = y - (y - oy) * ns / scale; scale = ns
  }, { passive: false })
  const open = n => {
    if (n.type === 'note') shell.showNotebook(n.ref.id)
    else if (n.type === 'book') shell.openBook(n.ref.id)
    else if (n.type === 'quote') shell.openBook(n.ref.bookId, n.ref.anchor)
    else { search.value = n.label; search.dispatchEvent(new Event('input')) }
  }
  search.addEventListener('input', () => { const q = search.value.trim().toLowerCase(); found = q ? new Set(nodes.filter(n => n.label.toLowerCase().includes(q))) : null })
  showQ.addEventListener('change', build)
  await build()
  requestAnimationFrame(() => { const r = size(); ox = r.width / 2; oy = r.height / 2; tick() })
  const ro = new ResizeObserver(() => { const r = size(); if (!ox) { ox = r.width / 2; oy = r.height / 2 } })
  ro.observe(canvas)
  const stop = new MutationObserver(() => { if (!el.isConnected) { cancelAnimationFrame(raf); ro.disconnect(); stop.disconnect() } })
  setTimeout(() => stop.observe(document.body, { childList: true, subtree: true }), 100)
  return el
}
