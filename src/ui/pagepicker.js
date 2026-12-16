// Pick pages & sections: choose several pages (thumbnails, ranges like "3-7, 10") or chapters,
// then copy their text, convert them to OneNote-ready text, or hand them to the AI.
import { h, icon, toast } from './dom.js'

/** "3-7, 10, 12" ⇄ [2,3,4,5,6,9,11] (0-based) */
export function parseRanges(str, max) {
  const out = new Set()
  for (const part of String(str).split(/[,;\s]+/).filter(Boolean)) {
    const m = /^(\d+)\s*[-–]\s*(\d+)$/.exec(part) || /^(\d+)$/.exec(part)
    if (!m) continue
    let a = +m[1], b = +(m[2] ?? m[1])
    if (a > b) [a, b] = [b, a]
    for (let i = Math.max(1, a); i <= Math.min(max, b); i++) out.add(i - 1)
  }
  return [...out].sort((x, y) => x - y)
}
export function formatRanges(list) {
  const s = [...list].sort((a, b) => a - b)
  const out = []
  for (let i = 0; i < s.length; i++) {
    let j = i
    while (j + 1 < s.length && s[j + 1] === s[j] + 1) j++
    out.push(i === j ? `${s[i] + 1}` : `${s[i] + 1}–${s[j] + 1}`)
    i = j
  }
  return out.join(', ')
}

/** Human label for a pick. */
export function pickLabel(pick) {
  if (!pick) return ''
  if (pick.kind === 'pdf') return `${pick.pages.length === 1 ? 'p.' : 'pp.'} ${formatRanges(pick.pages)} (${pick.pages.length} page${pick.pages.length === 1 ? '' : 's'})`
  return `${pick.sections.length} section${pick.sections.length === 1 ? '' : 's'}: ${pick.titles.slice(0, 2).join(', ')}${pick.titles.length > 2 ? '…' : ''}`
}

/**
 * Open the picker. reader: the Reader. Resolves through reader.applyPick(pick, action).
 */
export function openPagePicker(reader, { tab } = {}) {
  document.querySelector('.picker-wrap')?.remove()
  const v = reader.viewer
  const parts = v.listParts?.()
  if (!parts) return toast('This book type cannot be split into pages')
  const isPDF = parts.kind === 'pdf'
  const prev = reader.picked
  const sel = new Set(isPDF ? (prev?.kind === 'pdf' ? prev.pages : [parts.current]) : (prev?.kind === 'flow' ? prev.sections : [parts.current]))
  let anchorIdx = null
  tab ??= isPDF ? 'pages' : 'sections'

  const close = () => { io?.disconnect(); wrap.remove(); document.removeEventListener('keydown', onKey, true) }
  const onKey = e => { if (e.key === 'Escape') { e.stopPropagation(); close() } }
  document.addEventListener('keydown', onKey, true)

  // ---- summary + actions
  const summary = h('div', { class: 'pk-summary' })
  const btn = (label, ic, fn, cls = '', title = '') => h('button', { class: 'btn ' + cls, title, onclick: fn }, ic ? icon(ic, 15) : null, label)
  const pick = () => isPDF
    ? { kind: 'pdf', pages: [...sel].sort((a, b) => a - b) }
    : { kind: 'flow', sections: [...sel].sort((a, b) => a - b), titles: [...sel].sort((a, b) => a - b).map(i => parts.sections.find(s => s.index === i)?.title || `Section ${i + 1}`) }
  const go = action => () => {
    if (!sel.size) return toast(isPDF ? 'Pick at least one page' : 'Pick at least one section')
    close(); reader.applyPick(pick(), action)
  }
  const actions = h('div', { class: 'pk-actions' },
    h('div', { class: 'pk-act-group' },
      h('span', { class: 'pk-act-label' }, 'Copy'),
      btn('Copy text', 'copy', go('copy'), '', 'Copy the plain text of the picked pages (fast, no AI)'),
      isPDF ? btn('Image → Text (OneNote)', 'type', go('img2text'), '', 'AI reads each page image: exact text with real equations, ready for OneNote') : null),
    h('div', { class: 'pk-act-group' },
      h('span', { class: 'pk-act-label' }, 'AI'),
      btn('Summarize', 'sparkles', go('summarize')),
      btn('Main points', 'toc', go('mainpoints')),
      btn('Explain', 'help', go('explain')),
      btn('Quiz me', 'check', go('quiz')),
      btn('Diagram', 'image', go('diagram'), '', 'Draw a chart / flow / concept map of the picked pages'),
      btn('Ask AI about these…', 'message', go('ask'), 'primary')))

  // ---- pages tab (PDF)
  let grid, rangeInput, io
  const thumbs = new Map()
  const refresh = () => {
    const n = sel.size
    if (isPDF) {
      summary.replaceChildren(h('b', {}, n ? `${n} page${n === 1 ? '' : 's'}` : 'No pages'), n ? h('span', { class: 'muted' }, ` · pp. ${formatRanges(sel)}`) : null,
        n > 40 ? h('span', { class: 'muted small' }, ' · long picks are read in parts, nothing is skipped') : null)
      if (document.activeElement !== rangeInput && rangeInput) rangeInput.value = formatRanges(sel)
      grid?.querySelectorAll('.pk-page').forEach(el => el.classList.toggle('on', sel.has(+el.dataset.i)))
    } else {
      summary.replaceChildren(h('b', {}, n ? `${n} section${n === 1 ? '' : 's'}` : 'No sections'), h('span', { class: 'muted' }, n ? ' · ' + pick().titles.slice(0, 3).join(' · ') + (n > 3 ? ' …' : '') : ''))
    }
    secList?.querySelectorAll('.pk-sec').forEach(el => {
      const cb = el.querySelector('input')
      if (isPDF) {
        const s = parts.sections[+el.dataset.k]
        let on = 0
        for (let i = s.start; i <= s.end; i++) if (sel.has(i)) on++
        cb.checked = on === s.end - s.start + 1; cb.indeterminate = on > 0 && !cb.checked
      } else cb.checked = sel.has(+el.dataset.i)
    })
  }
  const setPages = (list, add = false) => { if (!add) sel.clear(); list.forEach(i => sel.add(i)); refresh() }

  const pagesView = () => {
    rangeInput = h('input', { class: 'input pk-range', placeholder: 'e.g. 3-7, 10, 12', value: formatRanges(sel), spellcheck: false })
    rangeInput.addEventListener('change', () => setPages(parseRanges(rangeInput.value, parts.pageCount)))
    rangeInput.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); setPages(parseRanges(rangeInput.value, parts.pageCount)) } })
    const cur = parts.current
    const sec = parts.sections.filter(s => s.start <= cur && s.end >= cur).pop()
    const quick = h('div', { class: 'pk-quick' },
      h('button', { class: 'chip-btn', onclick: () => setPages([cur]) }, 'This page'),
      h('button', { class: 'chip-btn', onclick: () => setPages(Array.from({ length: Math.min(5, parts.pageCount - cur) }, (_, k) => cur + k)) }, 'This + next 4'),
      sec ? h('button', { class: 'chip-btn', title: sec.title, onclick: () => setPages(Array.from({ length: sec.end - sec.start + 1 }, (_, k) => sec.start + k)) }, 'This chapter') : null,
      h('button', { class: 'chip-btn', onclick: () => setPages(Array.from({ length: parts.pageCount }, (_, k) => k)) }, 'All'),
      h('button', { class: 'chip-btn', onclick: () => setPages([]) }, 'Clear'))
    grid = h('div', { class: 'pk-grid' })
    for (let i = 0; i < parts.pageCount; i++) {
      const ratio = parts.sizes?.[i] || 1.3
      const el = h('button', { class: 'pk-page', 'data-i': i, title: `Page ${i + 1} — click to pick, Shift+click for a range`, style: { '--r': ratio } },
        h('div', { class: 'pk-img' }), h('span', { class: 'pk-num' }, i + 1), h('span', { class: 'pk-check' }, icon('check', 14)))
      el.addEventListener('click', e => {
        if (e.shiftKey && anchorIdx != null) {
          const [a, b] = [Math.min(anchorIdx, i), Math.max(anchorIdx, i)]
          const turnOn = !sel.has(i) || sel.has(anchorIdx)
          for (let k = a; k <= b; k++) turnOn ? sel.add(k) : sel.delete(k)
        } else { sel.has(i) ? sel.delete(i) : sel.add(i); anchorIdx = i }
        refresh()
      })
      grid.append(el)
    }
    // lazy thumbnails, one at a time
    const queue = []
    let busy = false
    const pump = async () => {
      if (busy) return
      busy = true
      while (queue.length) {
        const i = queue.shift()
        if (thumbs.has(i)) continue
        try { const src = await v.pageThumb(i, 150); thumbs.set(i, src); const box = grid.querySelector(`.pk-page[data-i="${i}"] .pk-img`); if (box) box.replaceChildren(h('img', { src, alt: '' })) } catch {}
      }
      busy = false
    }
    io = new IntersectionObserver(es => { for (const e of es) if (e.isIntersecting) { const i = +e.target.dataset.i; io.unobserve(e.target); queue.push(i); pump() } }, { root: grid, rootMargin: '300px' })
    grid.querySelectorAll('.pk-page').forEach(el => io.observe(el))
    setTimeout(() => grid.querySelector(`.pk-page[data-i="${cur}"]`)?.scrollIntoView({ block: 'center' }), 30)
    return h('div', { class: 'pk-pages' },
      h('div', { class: 'pk-row' }, h('label', { class: 'pk-range-wrap' }, h('span', {}, 'Pages'), rangeInput), quick),
      grid)
  }

  // ---- sections tab
  let secList
  const sectionsView = () => {
    if (!parts.sections.length) return h('div', { class: 'empty' }, h('p', {}, 'This PDF has no table of contents. Pick pages instead — type a range like 12-30.'))
    secList = h('div', { class: 'pk-secs' }, parts.sections.map((s, k) => {
      const cb = h('input', { type: 'checkbox' })
      const row = h('label', { class: 'pk-sec', 'data-k': k, 'data-i': s.index ?? '', style: { paddingLeft: 10 + Math.min(s.depth, 4) * 18 + 'px' } },
        cb, h('span', { class: 'pk-sec-title' }, s.title), isPDF ? h('span', { class: 'muted small' }, s.start === s.end ? `p. ${s.start + 1}` : `pp. ${s.start + 1}–${s.end + 1}`) : null)
      cb.addEventListener('change', () => {
        if (isPDF) { for (let i = s.start; i <= s.end; i++) cb.checked ? sel.add(i) : sel.delete(i) }
        else cb.checked ? sel.add(s.index) : sel.delete(s.index)
        refresh()
      })
      return row
    }))
    return h('div', { class: 'pk-sections' },
      h('p', { class: 'muted small' }, isPDF ? 'Tick chapters to pick all their pages. Mix with single pages on the Pages tab.' : 'Tick the chapters / sections you want.'),
      secList)
  }

  const body = h('div', { class: 'pk-body' })
  const tabs = h('div', { class: 'seg' })
  const draw = t => {
    tab = t
    tabs.replaceChildren(...(isPDF ? [['pages', 'Pages'], ['sections', 'Chapters']] : [['sections', 'Chapters']]).map(([k, l]) => h('button', { class: 'seg-btn' + (k === t ? ' on' : ''), onclick: () => draw(k) }, l)))
    io?.disconnect()
    grid = null; secList = null
    body.replaceChildren(t === 'pages' ? pagesView() : sectionsView())
    refresh()
  }
  const wrap = h('div', { class: 'modal-wrap picker-wrap', onclick: e => { if (e.target === wrap) close() } },
    h('div', { class: 'modal wide picker' },
      h('div', { class: 'modal-head' }, h('div', {}, h('h3', {}, 'Pick pages & chapters'), h('div', { class: 'muted small' }, 'Choose what to copy or give to the AI — several pages or whole chapters at once.')),
        h('div', { class: 'spacer' }), tabs, h('button', { class: 'icon-btn', title: 'Close', onclick: close }, icon('x'))),
      body,
      h('div', { class: 'pk-foot' }, summary, actions)))
  document.body.append(wrap)
  draw(tab)
}
