// LaTeX composer: typing "/" in a note switches to LaTeX mode with live KaTeX preview.
import { h, icon, renderTeX } from './dom.js'

const SNIPPETS = [
  ['\\frac{a}{b}', '\\frac{}{}', 6], ['x^{2}', '^{}', 2], ['x_{i}', '_{}', 2], ['\\sqrt{x}', '\\sqrt{}', 6],
  ['\\sum_{i=1}^{n}', '\\sum_{i=1}^{n} ', 15], ['\\int_{a}^{b}', '\\int_{a}^{b} ', 13], ['\\prod', '\\prod_{i=1}^{n} ', 16],
  ['\\lim_{x\\to\\infty}', '\\lim_{x \\to \\infty} ', 20], ['\\partial', '\\partial ', 9], ['\\nabla', '\\nabla ', 7],
  ['\\mathbb{E}', '\\mathbb{E}\\left[  \\right]', 18], ['\\sigma', '\\sigma', 6], ['\\mu', '\\mu', 3], ['\\alpha', '\\alpha', 6],
  ['\\beta', '\\beta', 5], ['\\Delta', '\\Delta', 6], ['\\theta', '\\theta', 6], ['\\lambda', '\\lambda', 7],
  ['\\le', '\\le ', 4], ['\\ge', '\\ge ', 4], ['\\ne', '\\ne ', 4], ['\\approx', '\\approx ', 8], ['\\infty', '\\infty', 6],
  ['\\to', '\\to ', 4], ['\\Rightarrow', '\\Rightarrow ', 12], ['\\cdot', '\\cdot ', 6], ['\\times', '\\times ', 7],
  ['\\pm', '\\pm ', 4], ['\\hat{x}', '\\hat{}', 5], ['\\bar{x}', '\\bar{}', 5], ['\\vec{v}', '\\vec{}', 5],
  ['\\begin{pmatrix}a&b\\\\c&d\\end{pmatrix}', '\\begin{pmatrix}  &  \\\\  &  \\end{pmatrix}', 16],
  ['\\left(\\right)', '\\left(  \\right)', 7], ['\\binom{n}{k}', '\\binom{}{}', 7], ['\\ln', '\\ln ', 4], ['e^{x}', 'e^{}', 3],
]

export function latexComposer({ onInsert, onCancel, initial = '' }) {
  const input = h('textarea', { class: 'tex-input', rows: 2, spellcheck: false, placeholder: 'LaTeX… e.g. \\frac{dS}{S} = \\mu\\,dt + \\sigma\\,dW', value: initial })
  const preview = h('div', { class: 'tex-preview' })
  const render = () => { preview.innerHTML = input.value.trim() ? renderTeX(input.value, true) : '<span class="muted">Live preview</span>' }
  const insertSnip = (code, caret) => {
    const s = input.selectionStart, e = input.selectionEnd
    input.value = input.value.slice(0, s) + code + input.value.slice(e)
    input.selectionStart = input.selectionEnd = s + caret
    input.focus(); render()
  }
  const finish = display => { const v = input.value.trim(); if (!v) { onCancel?.(false); return } onInsert(v, display) }
  input.addEventListener('input', render)
  input.addEventListener('keydown', e => {
    if (e.key === 'Enter' && !e.ctrlKey) { e.preventDefault(); finish(e.shiftKey) }
    else if (e.key === 'Escape') { e.preventDefault(); onCancel?.(false) }
    else if (e.key === '/' && !input.value) { e.preventDefault(); onCancel?.(true) } // "//" → literal slash
  })
  input.addEventListener('beforeinput', e => { if (e.data === '/' && !input.value) { e.preventDefault(); onCancel?.(true) } })
  const palette = h('div', { class: 'tex-palette' }, SNIPPETS.map(([show, code, caret]) =>
    h('button', { class: 'tex-sym', title: code, onmousedown: e => e.preventDefault(), onclick: () => insertSnip(code, caret), html: renderTeX(show) })))
  const el = h('div', { class: 'tex-composer' },
    h('div', { class: 'tex-head' }, icon('sigma', 16), h('b', {}, 'LaTeX mode'), h('span', { class: 'muted small' }, 'Enter = inline · Shift+Enter = block · Esc = cancel · type / again for a plain /')),
    input, preview, palette,
    h('div', { class: 'row end' },
      h('button', { class: 'btn', onclick: () => onCancel?.(false) }, 'Cancel'),
      h('button', { class: 'btn', onclick: () => finish(true) }, 'Insert block'),
      h('button', { class: 'btn primary', onclick: () => finish(false) }, 'Insert inline')))
  render()
  setTimeout(() => input.focus(), 20)
  return el
}

/** Attach "/" → LaTeX behaviour to a textarea. */
export function attachSlashLatex(textarea, host) {
  let open = null
  const isTrigger = () => {
    const prev = textarea.value[textarea.selectionStart - 1]
    return !prev || /[\s(\[{,;:]/.test(prev) // allow URLs like a/b, 1/2
  }
  const openComposer = () => {
    if (open) return
    const pos = textarea.selectionStart, end = textarea.selectionEnd
    const close = () => { open?.remove(); open = null; textarea.focus() }
    open = latexComposer({
      onInsert: (tex, display) => {
        const ins = display ? `\n$$\n${tex}\n$$\n` : `$${tex}$`
        textarea.setRangeText(ins, pos, end, 'end')
        textarea.dispatchEvent(new Event('input'))
        close()
      },
      onCancel: literal => {
        if (literal) { textarea.setRangeText('/', pos, end, 'end'); textarea.dispatchEvent(new Event('input')) }
        close()
      },
    })
    if (textarea.parentNode === host) host.insertBefore(open, textarea.nextSibling); else host.append(open)
    open.querySelector('.tex-input').focus()
    open.scrollIntoView({ block: 'nearest', behavior: 'smooth' })
  }
  textarea.addEventListener('keydown', e => {
    if (e.key !== '/' || e.ctrlKey || e.metaKey || open || !isTrigger()) return
    e.preventDefault(); openComposer()
  })
  // mobile soft keyboards often send key "Unidentified": catch the inserted character instead
  textarea.addEventListener('beforeinput', e => {
    if (e.data !== '/' || open || !isTrigger()) return
    e.preventDefault(); openComposer()
  })
  return { open: openComposer }
}

