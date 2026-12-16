// Sketch pad: draw graphs, diagrams and handwriting with mouse, finger or pen (pressure-aware).
import { h, icon, modal } from './dom.js'

const COLORS = ['#1b1b1b', '#1f5fbf', '#c0392b', '#1e8e4e', '#d97706', '#7c3aed']

export function openSketch({ initial = null } = {}) {
  return new Promise(resolve => {
    let color = COLORS[0], size = 3, tool = 'pen', paper = 'grid'
    const strokes = []
    let cur = null, penSeen = false
    const canvas = h('canvas', { class: 'sketch-canvas' })
    const ctx = canvas.getContext('2d')
    const wrap = h('div', { class: 'sketch-wrap paper-grid' }, canvas)
    let bgImg = null
    if (initial) { bgImg = new Image(); bgImg.src = initial; bgImg.onload = () => redraw() }
    const fit = () => {
      const r = wrap.getBoundingClientRect()
      const dpr = Math.min(2, devicePixelRatio || 1)
      canvas.width = r.width * dpr; canvas.height = r.height * dpr
      canvas.style.width = r.width + 'px'; canvas.style.height = r.height + 'px'
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
      redraw()
    }
    const drawStroke = s => {
      ctx.save()
      ctx.globalCompositeOperation = s.tool === 'eraser' ? 'destination-out' : 'source-over'
      ctx.globalAlpha = s.tool === 'marker' ? 0.35 : 1
      ctx.strokeStyle = s.color; ctx.lineCap = 'round'; ctx.lineJoin = 'round'
      const p = s.pts
      for (let i = 1; i < p.length; i++) {
        ctx.lineWidth = s.size * (s.tool === 'marker' ? 5 : s.tool === 'eraser' ? 6 : (0.4 + p[i].p * 1.2))
        ctx.beginPath()
        const m0 = i > 1 ? { x: (p[i - 2].x + p[i - 1].x) / 2, y: (p[i - 2].y + p[i - 1].y) / 2 } : p[i - 1]
        const m1 = { x: (p[i - 1].x + p[i].x) / 2, y: (p[i - 1].y + p[i].y) / 2 }
        ctx.moveTo(m0.x, m0.y); ctx.quadraticCurveTo(p[i - 1].x, p[i - 1].y, m1.x, m1.y); ctx.stroke()
      }
      if (p.length === 1) { ctx.fillStyle = s.color; ctx.beginPath(); ctx.arc(p[0].x, p[0].y, s.size / 1.5, 0, 7); ctx.fill() }
      ctx.restore()
    }
    const redraw = () => {
      ctx.clearRect(0, 0, canvas.width, canvas.height)
      if (bgImg?.complete) ctx.drawImage(bgImg, 0, 0, Math.min(bgImg.naturalWidth, canvas.clientWidth), bgImg.naturalHeight * Math.min(1, canvas.clientWidth / bgImg.naturalWidth))
      strokes.forEach(drawStroke)
    }
    const pos = e => { const r = canvas.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top, p: e.pressure && e.pointerType === 'pen' ? e.pressure : 0.5 } }
    canvas.addEventListener('pointerdown', e => {
      if (e.pointerType === 'pen') penSeen = true
      if (penSeen && e.pointerType === 'touch') return // palm rejection when using a stylus
      canvas.setPointerCapture(e.pointerId)
      cur = { tool, color, size, pts: [pos(e)] }
      strokes.push(cur); redraw()
    })
    canvas.addEventListener('pointermove', e => {
      if (!cur) return
      for (const ev of e.getCoalescedEvents?.() ?? [e]) cur.pts.push(pos(ev))
      redraw()
    })
    const end = () => { cur = null }
    canvas.addEventListener('pointerup', end); canvas.addEventListener('pointercancel', end)
    canvas.style.touchAction = 'none'

    const btn = (label, title, on, active) => h('button', { class: 'sk-btn' + (active ? ' on' : ''), title, onclick: e => { on(e); e.currentTarget.parentNode.querySelectorAll('.sk-btn.tool').forEach(b => b.classList.remove('on')); if (e.currentTarget.classList.contains('tool')) e.currentTarget.classList.add('on') } }, label)
    const tools = h('div', { class: 'sk-group' },
      Object.assign(btn('Pen', 'Pen', () => { tool = 'pen' }, true), { className: 'sk-btn tool on' }),
      Object.assign(btn('Marker', 'Highlighter', () => { tool = 'marker' }), { className: 'sk-btn tool' }),
      Object.assign(btn('Eraser', 'Eraser', () => { tool = 'eraser' }), { className: 'sk-btn tool' }))
    const colors = h('div', { class: 'sk-group' }, COLORS.map((c, i) => h('button', { class: 'sk-color' + (i ? '' : ' on'), style: { background: c }, onclick: e => { color = c; if (tool === 'eraser') tool = 'pen'; e.currentTarget.parentNode.querySelectorAll('.sk-color').forEach(b => b.classList.toggle('on', b === e.currentTarget)) } })))
    const sizes = h('select', { class: 'mini-select', onchange: e => { size = +e.target.value } }, [[2, 'Fine'], [3, 'Medium'], [5, 'Bold'], [8, 'Thick']].map(([v, l]) => h('option', { value: v, selected: v === 3 }, l)))
    const paperSel = h('select', { class: 'mini-select', onchange: e => { paper = e.target.value; wrap.className = 'sketch-wrap paper-' + paper } }, [['grid', 'Graph paper'], ['lines', 'Lined'], ['dots', 'Dots'], ['plain', 'Plain']].map(([v, l]) => h('option', { value: v }, l)))
    const body = h('div', { class: 'sketch' },
      h('div', { class: 'sk-bar' }, tools, colors, sizes, paperSel,
        h('button', { class: 'sk-btn', title: 'Undo (Ctrl+Z)', onclick: () => { strokes.pop(); redraw() } }, 'Undo'),
        h('button', { class: 'sk-btn', title: 'Clear', onclick: () => { strokes.length = 0; bgImg = null; redraw() } }, 'Clear')),
      wrap)
    const keyUndo = e => { if ((e.ctrlKey || e.metaKey) && e.key === 'z') { e.preventDefault(); strokes.pop(); redraw() } }
    document.addEventListener('keydown', keyUndo)
    let done = false
    const m = modal({
      title: 'Sketch', wide: true, body,
      actions: [{ label: 'Cancel' }, { label: 'Insert into note', primary: true, onclick: () => { done = true; resolve(exportPNG()) } }],
      onClose: () => { document.removeEventListener('keydown', keyUndo); if (!done) resolve(null) },
    })
    m.el.querySelector('.modal').classList.add('sketch-modal')
    requestAnimationFrame(fit)

    function exportPNG() {
      if (!strokes.length && !bgImg) return null
      // trim to drawn area + padding, on a white background (with the paper pattern)
      const pts = strokes.flatMap(s => s.pts)
      let x0 = Math.min(...pts.map(p => p.x)), y0 = Math.min(...pts.map(p => p.y)), x1 = Math.max(...pts.map(p => p.x)), y1 = Math.max(...pts.map(p => p.y))
      if (bgImg || !pts.length) { x0 = 0; y0 = 0; x1 = canvas.clientWidth; y1 = canvas.clientHeight }
      const pad = 24
      x0 = Math.max(0, x0 - pad); y0 = Math.max(0, y0 - pad); x1 = Math.min(canvas.clientWidth, x1 + pad); y1 = Math.min(canvas.clientHeight, y1 + pad)
      const k = 2, out = document.createElement('canvas')
      out.width = (x1 - x0) * k; out.height = (y1 - y0) * k
      const o = out.getContext('2d')
      o.fillStyle = '#fff'; o.fillRect(0, 0, out.width, out.height)
      if (paper !== 'plain') {
        o.strokeStyle = paper === 'grid' ? '#dfe7f1' : '#e4e4e4'; o.fillStyle = '#cfd6df'; o.lineWidth = 1
        const step = 24 * k, ox = -(x0 * k) % step, oy = -(y0 * k) % step
        if (paper === 'dots') for (let x = ox; x < out.width; x += step) for (let y = oy; y < out.height; y += step) { o.beginPath(); o.arc(x, y, 1.6, 0, 7); o.fill() }
        else {
          if (paper === 'grid') for (let x = ox; x < out.width; x += step) { o.beginPath(); o.moveTo(x, 0); o.lineTo(x, out.height); o.stroke() }
          for (let y = oy; y < out.height; y += step) { o.beginPath(); o.moveTo(0, y); o.lineTo(out.width, y); o.stroke() }
        }
      }
      const dpr = canvas.width / canvas.clientWidth
      o.drawImage(canvas, x0 * dpr, y0 * dpr, (x1 - x0) * dpr, (y1 - y0) * dpr, 0, 0, out.width, out.height)
      const max = 1400, s = Math.min(1, max / Math.max(out.width, out.height))
      if (s < 1) { const c2 = document.createElement('canvas'); c2.width = out.width * s; c2.height = out.height * s; c2.getContext('2d').drawImage(out, 0, 0, c2.width, c2.height); return c2.toDataURL('image/png') }
      return out.toDataURL('image/png')
    }
  })
}
