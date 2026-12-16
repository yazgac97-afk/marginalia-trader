// Screen grab overlay: shows the frozen screen, lets you drag a box, sends it back.
const shot = document.getElementById('shot'), box = document.getElementById('box'), size = document.getElementById('size')
let start = null, cur = null
window.snipAPI.getShot().then(src => { if (src) shot.src = src; else window.snipAPI.cancel() })
const rect = () => {
  const x = Math.min(start.x, cur.x), y = Math.min(start.y, cur.y)
  return { x, y, w: Math.abs(cur.x - start.x), h: Math.abs(cur.y - start.y) }
}
const draw = () => {
  const r = rect()
  Object.assign(box.style, { left: r.x + 'px', top: r.y + 'px', width: r.w + 'px', height: r.h + 'px' })
  size.textContent = `${Math.round(r.w)} × ${Math.round(r.h)}`
}
addEventListener('pointerdown', e => {
  if (e.button === 2) return window.snipAPI.cancel()
  if (e.button !== 0) return
  document.body.setPointerCapture?.(e.pointerId)
  start = cur = { x: e.clientX, y: e.clientY }
  document.body.classList.add('dragging'); draw()
})
addEventListener('pointermove', e => { if (start) { cur = { x: e.clientX, y: e.clientY }; draw() } })
addEventListener('pointerup', e => {
  if (!start) return
  cur = { x: e.clientX, y: e.clientY }
  const r = rect()
  start = null
  document.body.classList.remove('dragging')
  if (r.w < 8 || r.h < 8) return
  window.snipAPI.done({ ...r, vw: innerWidth, vh: innerHeight })
})
addEventListener('keydown', e => { if (e.key === 'Escape') window.snipAPI.cancel() })
addEventListener('contextmenu', e => { e.preventDefault(); window.snipAPI.cancel() })
