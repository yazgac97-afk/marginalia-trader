// Topic: everything you grab (areas, lasso, selections, screen grabs, images) collects here as ONE topic.
// Every AI button and every question uses all the grabs together, and answers build on each other
// like a conversation — so you can keep going on the same topic.
import { floatGrip, openChatWindow } from './chatwin.js'
import { cardsButton } from './cards.js'
import { h, icon, iconBtn, toast, modal, lengthSeg } from './dom.js'
import { renderCited as renderMarkdown } from './cites.js'
import { chat, AIError } from '../ai/client.js'
import { MATH_TOOLS, MATH_STYLE, AGAIN } from '../ai/plainmath.js'
import { SNIP_TOOLS, SNIP_GROUPS, LENSES, DIAGRAM_KINDS, NO_LENGTH, lengthRule, teachLength, chainLength, CHAIN_TOKENS, snipSystem, snipPrompt } from '../ai/prompts.js'
import { settings, LANGUAGES, hasKey } from '../settings.js'
import { copyForOffice, copyForOneNote, oneNoteButton, latexDocument, copyText, copyImageData } from './clip.js'
import { makeEditable } from './answeredit.js'
import { saveTextFile, isElectron } from '../platform.js'
import { keyCard } from './keysetup.js'
import { pickDiagramKind } from './diagram.js'
import { figurePreview, insertFigures, hasFigures, stripImages } from './figures.js'
import { answerRail } from './answerrail.js'
import { fixMath } from '../ai/texfix.js'
import { db } from '../db.js'
import { ONENOTE } from '../edition.js'
import { translateToggle, lengthChip } from './aitr.js'

const TOOL = Object.fromEntries(SNIP_TOOLS.map(t => [t.id, t]))
// 8.9.2 OneNote: Image → Text straight onto the page of the chapter you are reading
if (ONENOTE) TOOL.img2one = { ...TOOL.img2text, id: 'img2one', label: 'Image → Text → OneNote', sub: 'Text as text, diagrams as pictures — added to this chapter’s OneNote page', icon: 'send', primary: true }
const OPEN_DEFAULT = { literature: true, philosophy: true, convert: true, understand: true, math: true, remember: true }
const openGroups = () => { try { return { ...OPEN_DEFAULT, ...JSON.parse(localStorage.getItem('marginalia.topicGroups') || '{}') } } catch { return { ...OPEN_DEFAULT } } }
const MAX_ITEMS = 10

function hashStr(s) {
  let x = 2166136261 >>> 0
  const step = Math.max(1, Math.floor(s.length / 60000))
  for (let i = 0; i < s.length; i += step) { x ^= s.charCodeAt(i); x = Math.imul(x, 16777619) >>> 0 }
  return (x >>> 0).toString(36) + s.length.toString(36)
}

/** Keep images inside API limits (≤ ~4.5 MB, ≤ 2600 px on the long side). */
async function fitImage(dataURL) {
  if (!dataURL) return null
  const img = new Image()
  img.src = dataURL
  try { await img.decode() } catch { return dataURL }
  const max = 2600, k = Math.min(1, max / Math.max(img.naturalWidth, img.naturalHeight))
  if (k === 1 && dataURL.length < 4_500_000) return dataURL
  const c = document.createElement('canvas')
  c.width = Math.round(img.naturalWidth * k); c.height = Math.round(img.naturalHeight * k)
  const ctx = c.getContext('2d'); ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, c.width, c.height)
  ctx.drawImage(img, 0, 0, c.width, c.height)
  const png = c.toDataURL('image/png')
  return png.length < 4_500_000 ? png : c.toDataURL('image/jpeg', 0.9)
}

const fileToDataURL = f => new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(r.result); r.onerror = rej; r.readAsDataURL(f) })
const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`

export class SnipStudio {
  items = []        // { id, image, text, label, anchor, fit }
  cards = []        // conversation entries { key, tool, q, md, done, el, abort }
  combo = null      // null = off; array of lens ids when Combine is on
  showMore = false

  /**
   * opts: meta() → { title, author, mathMode }, onNote(md, item), onGoTo(anchor), onRegrab(), onChange(items), full (standalone screen)
   */
  constructor(opts = {}) {
    this.opts = opts
    this.itemsEl = h('div', { class: 'topic-items' })
    this.toolsEl = h('div', { class: 'snip-tools' })
    this.threadEl = h('div', { class: 'snip-results thread' })
    queueMicrotask(() => { this.rail = answerRail(this.threadEl, '.snip-card') })
    this.countEl = h('span', { class: 'topic-count' })
    this.fileInput = h('input', { type: 'file', accept: 'image/*', multiple: true, hidden: true, onchange: async e => { for (const f of e.target.files) this.load({ image: await fileToDataURL(f), text: '', label: f.name, source: 'file' }); e.target.value = '' } })
    this.langSel = h('select', { class: 'mini-select', title: 'Answer language', onchange: e => { settings.snipLang = e.target.value } },
      ['Auto', ...LANGUAGES].map(l => h('option', { value: l, selected: (settings.snipLang || 'Auto') === l }, l === 'Auto' ? 'Language: auto' : l)))
    this.autoCopy = h('label', { class: 'check mini', title: 'When Image → Text finishes, copy it for OneNote automatically' },
      h('input', { type: 'checkbox', checked: settings.snipAutoCopy !== false, onchange: e => { settings.snipAutoCopy = e.target.checked } }), h('span', {}, 'Auto-copy Image → Text'))
    this.comboSwitch = h('label', { class: 'switch', title: 'Combine: tick several buttons, get ONE answer with a section for each' },
      h('input', { type: 'checkbox', onchange: e => { this.combo = e.target.checked ? [] : null; if (this.combo) this.#renderTools() } }), h('span', { class: 'sw' }), h('span', {}, 'Combine'))
    this.comboBar = h('div', { class: 'combo-bar snip', hidden: true })
    this.input = h('textarea', { class: 'ai-input', rows: 1, placeholder: 'Ask about your topic…' })
    this.input.addEventListener('keydown', e => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); this.ask() } })
    this.input.addEventListener('input', () => { this.input.style.height = 'auto'; this.input.style.height = Math.min(140, this.input.scrollHeight) + 'px' })
    const add = [
      opts.onRegrab ? h('button', { class: 'btn small', title: 'Grab another area — it joins this topic (S, or hold the mouse on the page)', onclick: () => opts.onRegrab() }, icon('plus', 15), ' Grab more') : null,
      isElectron && window.marginaliaDesktop?.screenSnip ? h('button', { class: 'btn small', title: 'Grab from anywhere on your screen (Ctrl+Shift+Space)', onclick: () => window.marginaliaDesktop.screenSnip() }, icon('monitor', 15), ' Screen') : null,
      h('button', { class: 'btn small', title: 'Add an image file (or paste one with Ctrl+V)', onclick: () => this.fileInput.click() }, icon('image', 15), ' Image'),
    ]
    this.el = h('div', { class: 'snip-studio topic' + (opts.full ? ' full' : '') },
      h('div', { class: 'snip-top' }, h('div', { class: 'snip-title' }, icon('crop', 16), h('span', {}, 'Topic'), this.countEl), h('div', { class: 'spacer' }), add, this.fileInput),
      this.itemsEl, this.nextEl = h('div', { class: 'topic-next-wrap' }),
      h('div', { class: 'snip-opts' }, h('span', { class: 'opt-label' }, 'Length'), this.lenSeg = lengthSeg(settings.answerLength || 'medium', k => { settings.answerLength = k }), this.langSel, this.autoCopy),
      h('div', { class: 'snip-step row' }, h('span', { class: 'step-title' }, 'AI buttons'), h('span', { class: 'step-hint' }, '— use all grabs together'), h('div', { class: 'spacer' }), this.comboSwitch),
      this.toolsEl,
      this.comboBar,
      h('div', { class: 'thread-tools' }, h('span', { class: 'step-title' }, 'Results'), h('div', { class: 'spacer' }),
        opts.onPopOut ? h('button', { class: 'btn small rw-open', title: 'Open all results in a large window: combine them, summarize, mnemonic / chain story, ask questions', onclick: () => opts.onPopOut() }, icon('popout', 14), h('span', { class: 'lbl' }, 'Reading window')) : null,
        this.maxBtn = h('button', { class: 'btn small rs-max', onclick: () => this.toggleResultsMax() }),
        h('button', { class: 'btn small rs-clear', title: 'Remove every AI answer in this topic (your grabs stay) — Undo right after', onclick: () => this.clearResults() }, icon('trash', 14), h('span', { class: 'lbl' }, 'Clear all answers')),
        iconBtn('chevU', 'Collapse all results', () => this.foldAll(true), 'rs-fold'),
        iconBtn('chevD', 'Expand all results', () => this.foldAll(false), 'rs-fold')),
      this.threadEl,
      h('div', { class: 'snip-ask' },
        h('div', { class: 'snip-step ask' }, h('span', { class: 'step-title' }, 'Ask'), h('span', { class: 'step-hint' }, '— continues the conversation on this topic')),
        h('div', { class: 'ai-compose' }, this.input, h('button', { class: 'icon-btn send', title: 'Ask', onclick: () => this.ask() }, icon('send')))))
    this.toggleResultsMax(localStorage.getItem('marginalia.topicMax') === '1')
    this.el.addEventListener('paste', e => this.#fromClipboard(e))
    this.el.addEventListener('dragover', e => { if ([...(e.dataTransfer?.items || [])].some(i => i.type.startsWith('image/'))) { e.preventDefault(); this.el.classList.add('drop') } })
    this.el.addEventListener('dragleave', () => this.el.classList.remove('drop'))
    this.el.addEventListener('drop', async e => {
      this.el.classList.remove('drop')
      const fs = [...(e.dataTransfer?.files || [])].filter(f => f.type.startsWith('image/'))
      if (fs.length) { e.preventDefault(); for (const f of fs) this.load({ image: await fileToDataURL(f), text: '', label: f.name, source: 'file' }) }
    })
    this.el.tabIndex = -1
    this.#renderItems()
    this.#renderTools()
  }

  get cap() { return this.items[0] || null }
  refresh() { this.#renderTools() }
  /** Results full height: hide grabs + buttons so the results and the Ask box fill the panel. */
  toggleResultsMax(on = !this.el.classList.contains('results-max')) {
    this.el.classList.toggle('results-max', on)
    localStorage.setItem('marginalia.topicMax', on ? '1' : '0')
    this.maxBtn.replaceChildren(icon(on ? 'chevD' : 'maximize', 14), h('span', { class: 'lbl' }, on ? 'Show buttons' : 'Full height'))
    this.maxBtn.title = on ? 'Bring back the grabs and AI buttons' : 'Hide the grabs and buttons above so the results use the whole panel'
    if (on) this.threadEl.parentElement?.scrollTo?.({ top: 0 })
  }
  /** Finished results, for the reading window. */
  results() { return this.cards.filter(c => c.done && c.md).map(c => ({ id: c.id, title: c.title, md: c.md, origin: 'Topic', icon: c.tool === 'ask' ? 'message' : (TOOL[c.tool]?.icon || 'layers') })) }

  async #fromClipboard(e) {
    const item = [...(e.clipboardData?.items || [])].find(i => i.type.startsWith('image/'))
    if (!item) return
    e.preventDefault()
    this.load({ image: await fileToDataURL(item.getAsFile()), text: '', label: 'Pasted image', source: 'paste' })
  }

  /** Add a grab to the topic. */
  load(cap) {
    if (!cap?.image && !cap?.text) return
    if (this.items.length >= MAX_ITEMS) { toast(`A topic holds up to ${MAX_ITEMS} grabs — start a New topic or remove one`); return }
    this.items.push({ id: Math.random().toString(36).slice(2), ...cap })
    this.#changed()
    if (this.el?.classList.contains('results-max')) this.toggleResultsMax(false) // 8.8.6: a new grab → show the tools
    if (settings.snipAutoRun && settings.snipAutoRun !== 'none' && TOOL[settings.snipAutoRun] && hasKey() && this.items.length === 1) this.run(settings.snipAutoRun)
  }
  remove(id) { this.items = this.items.filter(i => i.id !== id); this.#changed() }
  /** 8.8.1: book › chapter › section and the grabs' pages, for “Teach me”. */
  #whereInBook() {
    const r = window.marginalia?.reader, m = this.opts.meta?.() || {}
    const title = m.title || r?.book?.title
    const pages = [...new Set(this.items.map(i => i.label).filter(Boolean))].slice(0, 4).join(', ')
    return [title ? `“${title}”${m.author ? ` by ${m.author}` : ''}` : '', r?.lastInfo?.section || ''].filter(Boolean).join(' › ') + (pages ? ` · grabbed from ${pages}` : '')
  }
  /** 8.5: the reader's Clear button — grabs go, answers already given stay; restoreItems() is its Undo. */
  clearItems() { if (!this.items.length) return; this.items = []; this.#changed() }
  restoreItems(items) { this.items = items.slice(0, MAX_ITEMS); this.#changed() }
  newTopic() {
    this.cards.forEach(c => c.abort?.abort())
    this.items = []; this.cards = []
    this.threadEl.replaceChildren()
    this.#changed()
  }
  #changed() { this.#renderItems(); this.#renderTools(); this.opts.onChange?.(this.items) }

  #renderItems() {
    const n = this.items.length
    this.countEl.textContent = n ? plural(n, 'grab') : ''
    if (!n) {
      this.nextEl?.replaceChildren()
      this.itemsEl.replaceChildren(h('div', { class: 'snip-empty' },
        h('div', { class: 'snip-empty-icon' }, icon('crop', 26)),
        h('p', {}, 'Pick a formula, a paragraph, a table or a graph. Several areas become one topic you can ask about.'),
        h('div', { class: 'row center wrap snip-start' },
          this.opts.onRegrab || this.opts.onPickBook ? h('button', { class: 'btn primary', onclick: () => (this.opts.onRegrab || this.opts.onPickBook)() }, icon('crop', 16), ' Select an area in the book') : null,
          h('button', { class: 'btn', onclick: () => this.fileInput.click() }, icon('image', 16), ' Add an image')),
        matchMedia('(pointer: coarse)').matches ? null : h('p', { class: 'muted small' }, 'With a mouse: hold it on the page and drag, or press ', h('kbd', {}, 'S'), '. You can also paste (Ctrl+V) or drop an image here.',
          isElectron ? [' Anywhere on your PC: ', h('kbd', {}, 'Ctrl'), '+', h('kbd', {}, 'Shift'), '+', h('kbd', {}, 'Space'), '.'] : null)))
      return
    }
    this.itemsEl.replaceChildren(
      ...this.items.map((it, i) => h('div', { class: 'topic-item', title: it.label || '' },
        h('span', { class: 'ti-num' }, i + 1),
        it.image ? h('img', { src: it.image, alt: '', onclick: () => this.#enlarge(it) }) : h('div', { class: 'ti-text', onclick: () => this.#enlarge(it) }, (it.text || '').slice(0, 140)),
        h('div', { class: 'ti-actions' },
          it.text ? h('button', { title: 'Copy text', onclick: () => copyText(it.text, 'Text copied') }, icon('copy', 13)) : null,
          it.image ? h('button', { title: 'Copy image', onclick: () => copyImageData(it.image) }, icon('image', 13)) : null,
          it.anchor && this.opts.onGoTo ? h('button', { title: 'Show in book', onclick: () => this.opts.onGoTo(it.anchor) }, icon('eye', 13)) : null,
          h('button', { title: 'Remove from topic', onclick: () => this.remove(it.id) }, icon('x', 13))))),
      h('button', { class: 'topic-new', title: 'Clear everything and start a new topic', onclick: () => this.newTopic() }, icon('refresh', 14), h('span', {}, 'New topic')))
    if (this.opts.onRegrab || this.opts.onPickBook) this.nextEl.replaceChildren(h('div', { class: 'topic-next' },
      h('button', { class: 'btn small', title: 'It joins this topic and keeps its own page', onclick: () => (this.opts.onRegrab || this.opts.onPickBook)() }, icon('plus', 14), ' Add another area'),
      h('button', { class: 'btn small primary', onclick: () => this.run('explain') }, icon('sparkles', 14), n > 1 ? ` Explain all ${n}` : ' Explain')))
    this.itemsEl.querySelector('.topic-item:nth-last-child(1 of .topic-item)')?.scrollIntoView?.({ block: 'nearest', inline: 'end' })
  }

  #enlarge(it) {
    modal({ title: it.label || 'Grab', wide: true, body: h('div', {},
      it.image ? h('img', { class: 'snip-big', src: it.image }) : null,
      it.text ? h('pre', { class: 'snip-big-text' }, it.text) : null),
      actions: [it.text ? { label: 'Copy text', onclick: () => { copyText(it.text, 'Text copied'); return false } } : null, it.image ? { label: 'Copy image', onclick: () => { copyImageData(it.image); return false } } : null, { label: 'Close', primary: true }].filter(Boolean) })
  }

  #renderTools() {
    const combo = this.combo, n = this.items.length
    const btn = t => {
      const lens = !!LENSES[t.id]
      const label = t.id === 'img2text' && n > 1 ? `Image → Text (all ${n})` : t.label
      return h('button', {
        class: 'snip-tool' + (t.primary ? ' primary' : '') + (lens ? ' lens' : '') + (combo?.includes(t.id) ? ' picked' : ''), disabled: !n || (combo && !lens), 'data-tool': t.id, title: t.sub,
        onclick: async e => {
          if (combo && lens) return this.#toggleLens(t.id)
          if (t.id === 'diagram') { const k = await pickDiagramKind(e.currentTarget); if (k) this.run('diagram', { kind: k }) }
          else if (t.id === 'img2one') this.run('img2text', { force: true, toOneNote: true })
          else this.run(t.id)
        },
      }, icon(t.icon, 18), h('span', { class: 'st-label' }, label), h('span', { class: 'st-sub' }, t.sub), lens ? h('span', { class: 'lens-check' }, icon('check', 12)) : null)
    }
    this.toolsEl.classList.toggle('combining', !!combo)
    const open = openGroups()
    const setOpen = (k, v) => { open[k] = v; try { localStorage.setItem('marginalia.topicGroups', JSON.stringify(open)) } catch {} ; this.#renderTools() }
    const lit = !!this.opts.meta?.()?.litMode
    // 8.9.0: the 8 tools people use most, always in view; everything else folded under "More tools"
    const MAIN = ONENOTE ? ['img2text', 'img2one', 'translate', 'teach', 'essence', 'keyformulas', 'memorize', 'explain'] : ['img2text', 'translate', 'teach', 'essence', 'keyformulas', 'memorize', 'explain', 'quiz']
    const main = MAIN.map(id => TOOL[id]).filter(Boolean)
    const groups = SNIP_GROUPS.filter(g => g[3] !== 'lit' || lit).map(([k, label, ids]) => {
      const tools = ids.filter(id => combo || !MAIN.includes(id)).map(id => TOOL[id]).filter(Boolean)
      if (!tools.length) return null
      const isOpen = combo ? true : !!open[k]
      const picked = combo ? tools.filter(t => combo.includes(t.id)).length : 0
      return h('div', { class: 'tool-group' + (isOpen ? ' open' : ''), 'data-group': k },
        h('button', { class: 'tool-group-head', title: isOpen ? 'Hide these buttons' : 'Show these buttons', onclick: () => setOpen(k, !open[k]) },
          icon(isOpen ? 'chevD' : 'chevR', 14), h('span', { class: 'tg-label' }, label), h('span', { class: 'tg-count' }, picked ? `${picked} picked` : String(tools.length)),
          isOpen ? null : h('span', { class: 'tg-peek' }, tools.slice(0, 4).map(t => t.label).join(' · ') + (tools.length > 4 ? ' …' : ''))),
        isOpen ? h('div', { class: 'tool-group-grid' }, tools.map(btn)) : null)
    }).filter(Boolean)
    const moreOpen = combo ? true : !!open.__more
    const moreCount = groups.length
    this.toolsEl.replaceChildren(
      combo ? null : h('div', { class: 'snip-main' }, main.map(btn)),
      combo ? null : h('button', { class: 'snip-more-toggle' + (moreOpen ? ' open' : ''), onclick: () => setOpen('__more', !moreOpen) },
        icon(moreOpen ? 'chevD' : 'chevR', 14), h('span', {}, moreOpen ? 'Fewer tools' : 'More tools'), h('span', { class: 'tg-count' }, String(moreCount))),
      moreOpen ? h('div', { class: 'snip-more' }, ...groups) : null)
    this.comboBar.hidden = !combo
    if (!combo) return
    const k = combo.length
    this.comboBar.replaceChildren(
      h('span', { class: 'combo-text' }, k ? combo.map(id => LENSES[id][0]).join(' + ') : 'Tick the buttons you want in one answer'),
      h('button', { class: 'btn small primary', disabled: k < 1 || !n, onclick: () => this.run('combo', { ids: [...combo] }) }, icon('layers', 14), k > 1 ? ` One answer (${k})` : ' Run'),
      k ? h('button', { class: 'link small', onclick: () => { this.combo = []; this.#renderTools() } }, 'Clear') : null)
  }
  #toggleLens(id) {
    const i = this.combo.indexOf(id)
    i >= 0 ? this.combo.splice(i, 1) : this.combo.push(id)
    this.#renderTools()
  }

  #lang(tool) { return tool === 'translate' ? (settings.docTarget || settings.targetLanguage) : (settings.snipLang || 'Auto') }

  /** Messages for the API: all grabs in the first turn, then the conversation so far, then the new request. */
  async #messages(prompt) {
    const parts = []
    for (const [i, it] of this.items.entries()) {
      if (it.image) { it.fit ??= await fitImage(it.image); parts.push({ type: 'image', dataURL: it.fit }) }
      parts.push({ type: 'text', text: `[Grab ${i + 1}${it.label ? ' — ' + it.label : ''}]${it.text ? `\nText layer of this grab (hint only, may be garbled for math):\n${it.text.slice(0, 3000)}` : ''}` })
    }
    const n = this.items.length
    const intro = n > 1 ? `These ${n} grabs belong to ONE topic — treat them together, in order. Wherever the request says "the attached area", it means all ${n} grabs.` : 'This is the grabbed area.'
    const hist = this.cards.filter(c => c.done && c.md && c.q).slice(-6).map(c => ({ ...c, md: c.orig ?? c.md }))
    if (!hist.length) return [{ role: 'user', content: [...parts, { type: 'text', text: `${intro}\n\n${prompt}` }] }]
    const msgs = [{ role: 'user', content: [...parts, { type: 'text', text: `${intro}\n\n${hist[0].q}` }] }, { role: 'assistant', content: hist[0].md }]
    for (const c of hist.slice(1)) msgs.push({ role: 'user', content: c.q }, { role: 'assistant', content: c.md })
    msgs.push({ role: 'user', content: prompt })
    return msgs
  }

  /** Run one tool on the whole topic. Several tools can run at the same time. */
  async run(toolId, { force = false, ids = null, kind = 'auto', length = null, prev = null, replace = null, toOneNote = false } = {}) {
    if (!this.items.length) return toast('Grab something first')
    const tool = toolId === 'combo' ? { label: ids.map(id => LENSES[id][0]).join(' + '), icon: 'layers', tokens: 8000 } : TOOL[toolId]
    const extra = toolId === 'combo' ? ids : toolId === 'diagram' ? kind : null
    const lang = this.#lang(toolId)
    const len = NO_LENGTH.has(toolId) ? null : (length || settings.answerLength || 'medium')
    const itemsKey = hashStr(this.items.map(i => i.image ? hashStr(i.image) : hashStr(i.text || '')).join('|'))
    const key = `snip:${itemsKey}:${toolId === 'combo' ? 'combo-' + ids.join('-') : toolId === 'diagram' ? 'diagram-' + kind : toolId}:${lang}:${len || ''}${MATH_TOOLS.has(toolId) || ['teach', 'intuition', 'explain'].includes(toolId) ? '~' + MATH_STYLE : ''}`
    const existing = this.cards.find(c => c.key === key && c.done)
    if (existing && !force && !prev) { existing.el.classList.remove('flash'); void existing.el.offsetWidth; existing.el.classList.add('flash'); existing.el.scrollIntoView({ block: 'nearest', behavior: 'smooth' }); return }
    const n = this.items.length
    const prompt = toolId === 'img2text' && n > 1
      ? `${snipPrompt('img2text', '', '')}\nTranscribe every grab in order; start each with a line "###### Grab N".`
      : snipPrompt(toolId, '', extra || (toolId === 'translate' ? lang : ['teach', 'memorize', 'keyformulas', 'essence', 'reasoning', 'mechanics', 'flowcash', 'flowcashm', 'dissect', 'dissectex', 'dissectder', 'payoff', 'dissectarg'].includes(toolId) ? this.#whereInBook() : ''))
    const fullPrompt = prompt + (toolId === 'teach' ? teachLength(len) : toolId === 'reasoning' ? chainLength(len) : len ? lengthRule(len, prev, toolId) : '')
    const title = toolId === 'diagram' ? `Diagram — ${DIAGRAM_KINDS.find(k => k[0] === kind)?.[1]}` : (toolId === 'img2text' && n > 1 ? `Image → Text (all ${n})` : tool.label)
    const card = this.#card({ key, tool: toolId, title, iconName: tool.icon, q: fullPrompt, len, lang: toolId === 'translate' ? '→ ' + lang : lang === 'Auto' ? '' : lang, redo: () => this.run(toolId, { force: true, ids, kind, length: len }), relen: (L, md, at) => this.run(toolId, { force: true, ids, kind, length: L, prev: md, replace: at }), replace })
    if (toOneNote) { card.toOneNote = { anchor: this.items[0]?.anchor || null, title: this.items[0]?.label || 'Grab' }; card.title += ' → OneNote' }
    if (!force && !prev && settings.cacheAI && !this.cards.some(c => c !== card && c.done)) {
      const hit = await db.cacheGet(key).catch(() => null)
      if (hit?.text) { this.#fill(card, hit.text, true); return }
    }
    await this.#stream(card, {
      model: tool.fast ? settings.fastModel : settings.model, maxTokens: toolId === 'teach' ? ({ short: 6000, long: 16000, xl: 20000 }[len] || 12000) : toolId === 'reasoning' ? (CHAIN_TOKENS[len] || 2500) : len === 'xl' ? Math.max(12000, tool.tokens || 0) : len === 'long' ? Math.max(8000, tool.tokens || 0) : (tool.tokens || 4096), continues: toolId === 'teach' ? 4 : 2, prompt: fullPrompt,
      store: settings.cacheAI ? key : null,
      onDone: text => { if (toolId === 'img2text' && settings.snipAutoCopy !== false) copyForOneNote(text).catch(() => {}) },
    })
  }

  async ask(q = this.input.value.trim(), { length = null, prev = null, replace = null } = {}) {
    if (!q) return
    if (!this.items.length) return toast('Grab something first')
    if (!replace) { this.input.value = ''; this.input.style.height = 'auto' }
    const len = length || settings.answerLength || 'medium'
    const fullQ = q + lengthRule(len, prev)
    const card = this.#card({ key: null, tool: 'ask', title: q, iconName: 'message', q: fullQ, len, lang: '', isQuestion: true, redo: () => this.ask(q, { length: len }), relen: (L, md, at) => this.ask(q, { length: L, prev: md, replace: at }), replace })
    await this.#stream(card, { model: settings.model, maxTokens: len === 'xl' ? 12000 : len === 'long' ? 8000 : 5000, prompt: fullQ })
  }

  /** 8.15: the same answer again, simpler, or one more example of it. */
  async again(from, kind) {
    const name = kind === 'simpler' ? 'Simpler' : 'Another example', q = `The answer I have just read:\n<answer>\n${stripImages(from.orig ?? from.md).slice(0, 12000)}\n</answer>\n\n${AGAIN[kind]}`
    const card = this.#card({ key: null, tool: 'ask', title: `${name} · ${from.title}`, iconName: kind === 'simpler' ? 'feather' : 'calc', q, lang: '', redo: () => this.again(from, kind) })
    await this.#stream(card, { model: settings.model, maxTokens: 5000, prompt: q })
  }

  /** 8.8.6: remove every answer (grabs stay), with Undo. */
  clearResults() {
    const done = this.cards.filter(c => c.done || !c.abort)
    if (!this.cards.length) return toast('No answers to clear')
    for (const c of this.cards) if (!c.done) c.abort?.abort?.()
    const kept = [...this.cards].filter(c => done.includes(c)), nodes = kept.map(c => c.el)
    this.cards = []; this.threadEl.replaceChildren()
    toast(`Cleared ${kept.length} answer${kept.length === 1 ? '' : 's'}`, 6000, { label: 'Undo', run: () => { this.cards = [...kept, ...this.cards]; this.threadEl.prepend(...nodes) } })
  }

  #card({ key, tool, title, iconName, q, lang, redo, isQuestion, len, relen, replace = null }) {
    const body = h('div', { class: 'md' })
    const status = h('span', { class: 'snip-status' }, h('span', { class: 'dots' }), 'Working…')
    const card = { key, tool, q, md: '', done: false, len, title, id: 't' + Math.random().toString(36).slice(2) }
    const isText = tool === 'img2text' || tool === 'translate'
    const foot = h('div', { class: 'snip-card-foot', hidden: true },
      oneNoteButton(() => card.md, { primary: isText }),
      h('button', { class: 'mini-btn', title: 'Copy as plain text with LaTeX', onclick: () => copyText(stripImages(card.md), 'Copied as text + LaTeX') }, 'Copy text'),
      h('button', { class: 'mini-btn', title: 'Save as a .tex file', onclick: () => saveTextFile(`topic-${tool}.tex`, latexDocument(card.md, ''), 'application/x-tex') }, '.tex'),
      this.opts.onNote ? h('button', { class: 'mini-btn', title: 'Save to notes', onclick: () => this.opts.onNote(card.md, this.items[0]) }, 'Save note') : null,
      h('button', { class: 'mini-btn labelled chat-btn', title: 'Chat with this answer, ChatGPT style — ask follow-ups in a chat window', onclick: () => openChatWindow({ text: '', context: '', source: 'your Topic', meta: () => this.opts.meta?.() || {}, onNote: this.opts.onNote, gpt: true, seed: { title: card.title, answer: card.md } }) }, icon('message', 13), 'Chat'),
      cardsButton(() => ({ text: card.md, book: this.opts.book?.() || null, source: 'Topic' })),
      null /* 8.4: length lives on the card's own Medium ▾ tag */)
    card.el = h('div', { class: 'snip-card' + (isQuestion ? ' question' : '') },
      h('div', { class: 'snip-card-head' }, icon(iconName, 15), h('b', {}, title.length > 90 ? title.slice(0, 90) + '…' : title), lang ? h('span', { class: 'tag' }, lang) : null,
        len && relen ? lengthChip(len, L => relen(L, card.orig ?? card.md, card), { disabled: () => !card.done }) : len ? h('span', { class: 'tag len' }, len[0].toUpperCase() + len.slice(1)) : null,
        tool === 'translate' ? null : card.trBtn = translateToggle(() => card.done ? (card.orig ?? card.md) : '', (md, tr, streaming) => {
          card.body.innerHTML = renderMarkdown(md)
          if (streaming) return
          if (tr) { card.orig ??= card.md; card.md = md } else { card.md = card.orig ?? md; card.orig = null }
          if (card.body._edit) card.body._edit.render()
        }),
        card.savedTag = h('span', { class: 'tag saved', hidden: true, title: 'Saved result — instant and free. ↻ makes a fresh one.' }, 'saved'),
        h('div', { class: 'spacer' }), status,
        this.opts.onPopOut ? iconBtn('popout', 'Open in the reading window — enlarge, combine, summarize, ask', () => this.opts.onPopOut(card.id)) : null,
        floatGrip(() => ({ title: card.title, answer: card.md, context: '', source: 'your Topic', meta: () => this.opts.meta?.() || {}, onNote: this.opts.onNote })),
        card.fold = h('button', { class: 'icon-btn fold-btn', title: 'Collapse / expand this result', onclick: () => this.#fold(card) }, icon('chevD', 16)),
        iconBtn('refresh', 'Regenerate', () => { card.el.remove(); this.cards = this.cards.filter(c => c !== card); redo() }),
        iconBtn('x', 'Remove', () => { card.abort?.abort(); card.el.remove(); this.cards = this.cards.filter(c => c !== card) })),
      body, card.again = isText || tool === 'diagram' ? null : h('div', { class: 'msg-again', hidden: true }, h('span', { class: 'muted small' }, 'Still not clear?'),
        h('button', { class: 'btn small', title: 'The same thing again, much simpler, with smaller numbers', onclick: () => this.again(card, 'simpler') }, icon('feather', 13), 'Simpler'),
        h('button', { class: 'btn small', title: 'One more example with other numbers, then a question for you', onclick: () => this.again(card, 'another') }, icon('calc', 13), 'Another example')), foot)
    card.body = body; card.status = status; card.foot = foot
    // 8.8.9: right-click → Delete this answer (with Undo)
    card.el.dataset.railLabel = title
    card.el.dataset.railIcon = iconName || 'layers'
    card.el._answer = {
      copy: () => copyText(stripImages(card.md), 'Copied as text + LaTeX'),
      fold: () => this.#fold(card),
      remove: () => {
        card.abort?.abort?.()
        const at = this.cards.indexOf(card), next = card.el.nextSibling
        card.el.remove(); this.cards = this.cards.filter(c => c !== card)
        toast('Answer deleted', 6000, { label: 'Undo', run: () => { this.cards.splice(Math.max(0, Math.min(at, this.cards.length)), 0, card); this.threadEl.insertBefore(card.el, next?.isConnected ? next : null) } })
      },
    }
    if (replace && this.cards.includes(replace)) {
      // length changed from the card itself: the new version takes the old card's place
      replace.abort?.abort()
      this.cards.splice(this.cards.indexOf(replace), 1, card)
      replace.el.replaceWith(card.el)
      requestAnimationFrame(() => card.el.scrollIntoView({ block: 'nearest', behavior: 'smooth' }))
      return card
    }
    this.cards.push(card)
    this.threadEl.append(card.el)
    requestAnimationFrame(() => card.el.scrollIntoView({ block: 'start', behavior: 'smooth' }))
    return card
  }

  #fold(card, closed = !card.el.classList.contains('closed')) {
    card.el.classList.toggle('closed', closed)
    card.fold.replaceChildren(icon(closed ? 'chevR' : 'chevD', 16))
    card.fold.title = closed ? 'Expand this result' : 'Collapse this result'
  }
  foldAll(closed) { this.cards.forEach(c => this.#fold(c, closed)) }

  #fill(card, text, saved = false) {
    card.md = text
    card.body.innerHTML = renderMarkdown(text)
    card.done = true
    if (card.toOneNote && !card.sentOneNote && String(text).trim() && !/^\*\*Error/.test(text)) { card.sentOneNote = true; import('../onenote/study.js').then(S => S.grabToOneNote({ md: text, ...card.toOneNote })) }
    card.status.remove()
    card.foot.hidden = false
    if (card.again) card.again.hidden = !/\$/.test(text)
    if (saved) card.savedTag.hidden = false
    // 8.11.0: work inside the result — additions, edits, rewrites
    if (String(text).trim() && !/^\*\*Error/.test(text)) {
      makeEditable(card.body, { get: () => card.md, set: md => { card.md = md; card.orig = null }, system: () => snipSystem(this.opts.meta?.() || {}, settings.snipLang || 'Auto') })
      if (!card.editBtn) {
        card.editBtn = h('button', { class: 'mini-btn ans-edit-btn', title: 'Work inside this result: edit, rewrite or delete parts (hover a part → + adds an example, a question, an explanation)', onclick: () => { const on = card.body._edit?.toggleEdit(); card.editBtn.classList.toggle('on', !!on); card.editBtn.textContent = on ? 'Done editing' : 'Edit answer' } }, 'Edit answer')
        card.foot.append(card.editBtn)
      }
    }
  }

  async #stream(card, { model, maxTokens, continues, prompt, store, onDone }) {
    if (!hasKey()) {
      card.status.remove()
      card.body.replaceChildren(keyCard({ onDone: () => { card.el.remove(); this.cards = this.cards.filter(c => c !== card) } }))
      return
    }
    card.abort = new AbortController()
    let raf = 0, latest = ''
    try {
      const messages = await this.#messages(prompt)
      const text = await chat(messages, {
        system: snipSystem(this.opts.meta?.() || {}, card.tool === 'translate' ? 'Auto' : (settings.snipLang || 'Auto')),
        model, maxTokens, continues, signal: card.abort.signal,
        onDelta: t => { latest = t; if (!raf) raf = requestAnimationFrame(() => { raf = 0; card.body.innerHTML = renderMarkdown(figurePreview(latest)) }) },
      })
      cancelAnimationFrame(raf)
      if (!text.trim()) throw new AIError('Empty answer — try again')
      let final = text
      if (hasFigures(text)) { card.body.innerHTML = renderMarkdown(figurePreview(text)); final = await insertFigures(text, this.items.filter(i => i.image).map(i => i.image)) }
      this.#fill(card, fixMath(final))
      if (store) db.cacheSet(store, { text: final, at: Date.now() }).catch(() => {})
      onDone?.(final)
    } catch (e) {
      cancelAnimationFrame(raf)
      card.status.remove()
      if (e.name === 'AbortError') { card.toOneNote = null; if (latest) this.#fill(card, latest); return }
      card.el.classList.add('error')
      card.body.innerHTML = renderMarkdown((latest ? latest + '\n\n---\n' : '') + `**Error:** ${e.message || e}`)
      card.md = latest
    } finally { card.abort = null }
  }
}
