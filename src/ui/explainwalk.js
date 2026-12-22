// "Explain one by one": walk through your underlines/highlights with an AI tutor.
// Explanations are cached on each quote, so revisiting is instant and free.
import { h, icon, iconBtn, renderMarkdown, toast } from './dom.js'
import { db } from '../db.js'
import { chat } from '../ai/client.js'
import { actionPrompt, systemPrompt } from '../ai/prompts.js'
import { settings, hasKey } from '../settings.js'
import { copyForOneNote, copyForOffice } from './clip.js'

export async function openExplainWalk(app, startId) {
  document.querySelector('.walk-wrap')?.remove()
  let all = (await db.quotes(app.book.id)).sort((a, b) => (a.anchor?.page ?? a.anchor?.fraction ?? 0) - (b.anchor?.page ?? b.anchor?.fraction ?? 0) || a.createdAt - b.createdAt)
  let filter = 'all'
  let list = all
  let i = Math.max(0, list.findIndex(q => q.id === startId))
  let ctrl = null
  const stage = h('div', { class: 'walk-stage' })
  const counter = h('span', { class: 'muted small' })
  const filterSel = h('select', { class: 'mini-select', onchange: e => { filter = e.target.value; list = filter === 'underline' ? all.filter(q => q.style === 'underline') : filter === 'unexplained' ? all.filter(q => !q.explanation) : all; i = 0; show() } },
    [['all', 'All highlights'], ['underline', 'Underlines only'], ['unexplained', 'Not yet explained']].map(([v, l]) => h('option', { value: v }, l)))
  const close = () => { ctrl?.abort(); wrap.remove(); app.refreshHighlights(); if (app.panelName === 'quotes') app.quotes.render() }
  let foot
  // 8.14: moving buttons only when there is somewhere to go; they stop at both ends
  const prevB = h('button', { class: 'btn', onclick: () => { if (i > 0) { i--; show() } } }, icon('chevL', 16), ' Previous')
  const nextB = h('button', { class: 'btn primary', onclick: () => { if (i < list.length - 1) { i++; show() } } }, 'Next ', icon('chevR', 16))
  const drop = async q => {
    const copy = { ...q }, at = all.indexOf(q)
    await db.deleteQuote(q.id)
    all = all.filter(x => x !== q); list = list.filter(x => x !== q); i = Math.max(0, Math.min(i, list.length - 1)); show()
    app.refreshHighlights()
    toast('Highlight deleted', 7000, { label: 'Undo', run: async () => { await db.putQuote(copy); app.refreshHighlights(); if (!wrap.isConnected) return; all.splice(at, 0, copy); filterSel.dispatchEvent(new Event('change')); i = Math.max(0, list.indexOf(copy)); show() } })
  }
  const wrap = h('div', { class: 'walk-wrap' },
    h('div', { class: 'walk' },
      h('header', { class: 'walk-head' }, icon('sparkles', 18), h('b', {}, 'Explain one by one'), counter, h('div', { class: 'spacer' }), filterSel, iconBtn('x', 'Close (Esc)', close)),
      stage,
      foot = h('footer', { class: 'walk-foot' })))
  const keys = e => {
    if (!wrap.isConnected) return document.removeEventListener('keydown', keys)
    if (document.querySelector('.modal-wrap')) return
    if (e.target.tagName === 'TEXTAREA' || e.target.tagName === 'INPUT') return
    if (e.key === 'ArrowRight') { e.preventDefault(); if (i < list.length - 1) { i++; show() } }
    else if (e.key === 'ArrowLeft') { e.preventDefault(); if (i > 0) { i--; show() } }
    else if (e.key === 'Escape') close()
  }
  document.addEventListener('keydown', keys)
  wrap._close = close; wrap._opener = document.activeElement
  document.body.append(wrap)

  async function explain(q, out, force) {
    ctrl?.abort()
    if (q.explanation && !force) { out.innerHTML = renderMarkdown(q.explanation); return }
    if (!hasKey()) { window.dispatchEvent(new Event('marginalia:need-key')); out.innerHTML = '<p class="muted">Add your API key to get explanations.</p>'; return }
    out.innerHTML = '<p class="muted pulse">Explaining…</p>'
    ctrl = new AbortController()
    const isMath = app.book.mathMode || /[=∑∫∂√σμλ^_\\]|\$/.test(q.text)
    let context = ''
    try { context = (await app.viewer.getSectionInfo()).text.slice(0, 20000) } catch {}
    const content = [{ type: 'text', text: `${context ? `<surrounding_section>\n${context}\n</surrounding_section>\n\n` : ''}${actionPrompt(isMath ? 'mathexplain' : 'explain', 'selection', q.text)}${q.note ? `\n\nMy note on it: ${q.note}` : ''}` }]
    if (q.image) content.unshift({ type: 'image', dataURL: q.image })
    try {
      const t = await chat([{ role: 'user', content }], { system: systemPrompt(app.book), signal: ctrl.signal, maxTokens: 3500, onDelta: t => { out.innerHTML = renderMarkdown(t) } })
      q.explanation = t
      await db.putQuote(q)
    } catch (e) { if (e.name !== 'AbortError') out.innerHTML = `<p class="err">${e.message}</p>` }
  }

  function show() {
    counter.textContent = list.length ? `${i + 1} / ${list.length}` : ''
    ctrl?.abort()
    if (!list.length) {
      stage.replaceChildren(h('div', { class: 'empty big' }, h('h3', {}, all.length ? 'Nothing matches this filter' : 'No highlights yet'), h('p', { class: 'muted' }, all.length ? 'Choose “All highlights” above.' : 'Select a passage in the book and choose Highlight. Then this walks you through them, one by one.')))
      foot.replaceChildren(h('div', { class: 'spacer' }), h('button', { class: 'btn primary', onclick: close }, icon('book', 16), ' Back to the book and select text'), h('div', { class: 'spacer' }))
      return
    }
    prevB.disabled = i === 0; nextB.disabled = i === list.length - 1
    foot.replaceChildren(...(list.length > 1 ? [prevB, h('div', { class: 'spacer' }), h('span', { class: 'muted small hide-xs' }, '← → to move · Esc to close'), h('div', { class: 'spacer' }), nextB] : [h('div', { class: 'spacer' }), h('button', { class: 'btn', onclick: close }, 'Back to the book'), h('div', { class: 'spacer' })]))
    const q = list[i]
    const out = h('div', { class: 'md walk-out' })
    stage.replaceChildren(
      h('div', { class: 'walk-quote' },
        q.image ? h('img', { class: 'walk-img', src: q.image }) : null,
        h('blockquote', { class: `quote-text qc-${q.color}` }, q.text),
        h('div', { class: 'row' },
          h('span', { class: 'muted small' }, q.label || ''), h('div', { class: 'spacer' }),
          h('button', { class: 'link small', onclick: () => { close(); app.goToAnchor(q.anchor) } }, 'Show in book'))),
      out,
      h('div', { class: 'row walk-actions' },
        h('button', { class: 'btn', onclick: () => explain(q, out, true) }, icon('refresh', 15), ' Explain again'),
        h('button', { class: 'btn', onclick: () => { close(); app.ai.setContext({ kind: 'selection', text: q.text, image: q.image, anchor: q.anchor }); app.openPanel('ai'); app.ai.input.focus() } }, icon('sparkles', 15), ' Ask a follow-up'),
        h('button', { class: 'btn', onclick: () => q.explanation && copyForOneNote(`> ${q.text}\n\n${q.explanation}`) }, icon('copy', 15), ' Copy for OneNote'),
        h('button', { class: 'btn', onclick: () => { close(); app.notes.edit(null, { excerpt: q.text, image: q.image, anchor: q.anchor, label: q.label, body: q.explanation || '' }) } }, icon('note', 15), ' Save as note'),
        h('button', { class: 'btn', title: 'Delete highlight', 'aria-label': 'Delete highlight', onclick: () => drop(q) }, icon('trash', 15))))
    explain(q, out)
  }
  show()
}
