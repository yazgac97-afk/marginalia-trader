// Advanced note editor: formatting toolbar & shortcuts, smart lists, "/" LaTeX mode, live preview,
// checklists, #tags, [[note links]], 📍 location links, images (paste/drop/pick), sketches,
// templates, AI writing tools, autosave.
import { mathBar } from './quotes.js'
import { h, icon, iconBtn, toast, confirmBox, debounce, renderMarkdown } from './dom.js'
import { copyText } from './clip.js'
import { db, uid } from '../db.js'
import { attachSlashLatex } from './latex.js'
import { renderNote, toggleTask, noteTitle, noteTags, noteToMarkdown } from './noterender.js'
import { openSketch } from './sketch.js'
import { chat } from '../ai/client.js'
import { settings, hasKey } from '../settings.js'
import { saveTextFile } from '../platform.js'
import { ONENOTE } from '../edition.js'

export const NOTE_COLORS = ['none', 'yellow', 'green', 'blue', 'pink', 'purple']

const TEMPLATES = {
  'Cornell notes': `## Cues / Questions\n- \n\n## Notes\n- \n\n## Summary\n`,
  'Chapter summary': `## Chapter summary\n**Main idea:** \n\n**Key points**\n1. \n2. \n3. \n\n**Quotes worth keeping**\n> \n\n**My take:** \n`,
  'Formula sheet': `## Formulas\n| Name | Formula | Notes |\n|---|---|---|\n|  | $ $ |  |\n\n$$\n\n$$\n`,
  'Argument map': `## Thesis\n\n## Supporting arguments\n- **Claim:** \n  - Evidence: \n\n## Objections\n- \n\n## Verdict\n`,
  'Book review': `## Book review\n**Rating:** ⭐⭐⭐⭐☆\n\n**In one sentence:** \n\n**What I learned**\n- \n\n**What I disagree with**\n- \n\n**Who should read it:** \n`,
  'Vocabulary': `## Words\n| Word | Meaning | Example |\n|---|---|---|\n|  |  |  |\n`,
  'Study checklist': `## To do\n- [ ] Read the chapter\n- [ ] Write a summary\n- [ ] Make flashcards\n- [ ] Solve the exercises\n`,
  'Mathematical derivation': `## Derivation: \n**Source:** (book, p. )\n\n### Goal\n$$\n\n$$\n\n### Assumptions\n1. \n\n### Steps\n1. Start from\n$$\n\n$$\n2. \n$$\n\n$$\n\n### Result\n$$\n\n$$\n\n### Check\n- Limits / special cases: \n- Units: \n- Numerical check: \n`,
  'Research memo': `## Research memo\n**Question:** \n**Date:** \n\n### Short answer\n\n### Evidence (with sources)\n- [ ] Source 1 — p. : \n- [ ] Source 2 — p. : \n\n### Interpretation\n\n### Open questions\n- \n\n### Next steps\n- [ ] \n`,
  'Literature review': `## Literature review: \n| Source | Claim | Method / evidence | Assumptions | Page |\n|---|---|---|---|---|\n|  |  |  |  |  |\n\n### Where they agree\n- \n\n### Where they disagree\n- \n\n### Gaps\n- \n`,
  'Argument analysis': `## Argument analysis\n**Thesis:** \n\n### Premises\n1. \n2. \n\n### Inference\n\n### Hidden assumptions\n- \n\n### Strongest objection\n\n### Reply\n\n### Verdict (valid? sound?)\n`,
  'Trading research note': `## Trading research note — \n**Instrument / market:** \n**Date:** \n\n### Idea (one line)\n\n### Pricing / formula\n$$\n\n$$\n\n### Inputs & conventions\n| Input | Value | Convention |\n|---|---|---|\n|  |  | ACT/360, simple |\n\n### Carry & risk\n- Carry / day: \n- Sensitivities (Δ, DV01, vega): \n- Scenario P&L: \n\n### What breaks it\n- \n\n### Execution\n- [ ] \n\n### Sources\n- \n`,
}

const AI_TOOLS = [
  ['polish', 'Polish & format', 'Rewrite this note into clean, well-structured Markdown (headings, bullets, bold key terms). Keep every fact and all LaTeX math; fix typos and grammar; do not add new content. Keep the original language.'],
  ['expand', 'Expand with explanations', 'Expand this note: explain each point more clearly, add short examples and intuition, and fill obvious gaps. Use the book context if provided. Keep the original language and all LaTeX.'],
  ['summarize', 'Summarize note', 'Summarize this note into 3–6 crisp bullet points plus a one-line takeaway. Keep the original language.'],
  ['flashcards', 'Make flashcards', 'Turn this note into 6–12 flashcards as a Markdown table with columns Question | Answer. Prefer understanding questions over trivia. Keep the original language; use LaTeX for math.'],
  ['math', 'Check math & LaTeX', 'Check the mathematics and LaTeX in this note: point out errors, then give a corrected version of each wrong formula in LaTeX with a one-line explanation. If everything is correct, say so.'],
  ['continue', 'Continue writing', 'Continue this note naturally from where it stops (2–4 paragraphs or bullets), consistent in style and language. Use the book context if provided. Output only the continuation.'],
  ['questions', 'Questions to test me', 'Write 5 questions that test whether I really understood this note, each with a hidden answer in <details><summary>Answer</summary>…</details>.'],
  ['translate', 'Translate note', `Translate this note into ${'{lang}'}, preserving Markdown and LaTeX exactly. Output only the translation.`],
]

export class NoteEditor {
  /**
   * opts: { note, app?(reader), compact?, onClose(saved), onChange(note), allNotes?() }
   */
  constructor(opts) {
    this.opts = opts
    this.note = opts.note
    this.note.attachments ??= {}
    this.note.anchors ??= {}
    this.note.tags ??= []
    this.mode = opts.compact ? 'edit' : (innerWidth > 1100 ? 'split' : 'edit')
    this.dirty = false
    this.el = this.#build()
  }

  // ---------------------------------------------------------------- build
  #build() {
    const n = this.note
    this.ta = h('textarea', { class: 'ne-input', spellcheck: true, placeholder: 'Write… Markdown works. Type / for LaTeX math, [[ to link a note, #tag to tag, - [ ] for a checklist.', value: n.body || '' })
    this.preview = h('div', { class: 'ne-preview' })
    this.titleIn = h('input', { class: 'ne-title', placeholder: 'Title (optional)', value: n.title || '', oninput: () => { n.title = this.titleIn.value; this.#changed() } })
    this.status = h('span', { class: 'ne-status muted small' })
    this.count = h('span', { class: 'muted small' })
    this.aiBox = h('div', { class: 'ne-ai', hidden: true })
    this.pinBtn = h('button', { class: 'icon-btn small' + (n.pinned ? ' active' : ''), title: 'Pin note', onclick: () => { n.pinned = !n.pinned; this.pinBtn.classList.toggle('active', n.pinned); this.#changed() } }, icon('pin', 16))
    const colors = h('div', { class: 'ne-colors' }, NOTE_COLORS.map(c => h('button', { class: `nc nc-${c}` + ((n.color || 'none') === c ? ' on' : ''), title: c === 'none' ? 'No color' : c, onclick: e => { n.color = c; e.currentTarget.parentNode.querySelectorAll('.nc').forEach(b => b.classList.toggle('on', b === e.currentTarget)); this.#changed() } })))
    this.viewSeg = h('div', { class: 'seg small-seg' })
    this.#renderViewSeg()
    const tb = (ic, title, fn, label) => h('button', { class: 'tb-btn', title, onmousedown: e => e.preventDefault(), onclick: fn }, ic ? icon(ic, 16) : null, label ? h('span', {}, label) : null)
    const T = (txt, title, fn, cls = '') => h('button', { class: 'tb-btn txt ' + cls, title, onmousedown: e => e.preventDefault(), onclick: fn }, txt)
    this.slash = attachSlashLatex(this.ta, this.composerHost = h('div', { class: 'ne-composer-host' }))
    const toolbar = h('div', { class: 'ne-toolbar' },
      T('B', 'Bold (Ctrl+B)', () => this.wrap('**', '**', 'bold'), 'b'),
      T('I', 'Italic (Ctrl+I)', () => this.wrap('*', '*', 'italic'), 'i'),
      T('S', 'Strikethrough', () => this.wrap('~~', '~~', 'text'), 's'),
      T('H', 'Highlight (Ctrl+Shift+H)', () => this.wrap('==', '==', 'highlight'), 'hl'),
      T('H₁', 'Heading', () => this.cycleHeading()),
      h('span', { class: 'tb-sep' }),
      T('•', 'Bullet list', () => this.prefixLines('- ')),
      T('1.', 'Numbered list', () => this.prefixLines('1. ')),
      T('☑', 'Checklist (Ctrl+Shift+L)', () => this.prefixLines('- [ ] ')),
      T('❝', 'Quote', () => this.prefixLines('> ')),
      T('</>', 'Code', () => this.wrap('`', '`', 'code')),
      T('⊞', 'Table', () => this.insert('\n| Column | Column |\n|---|---|\n|  |  |\n')),
      T('―', 'Divider', () => this.insert('\n---\n')),
      h('span', { class: 'tb-sep' }),
      tb('sigma', 'Math (LaTeX) — or type /', () => { this.ta.focus(); this.slash.open() }),
      T('∑⌨', 'Math keys — a row of LaTeX buttons (always on for phones)', () => { const on = this.mathKeys.classList.toggle('show'); localStorage.setItem('marginalia.mathKeys', on ? '1' : '0') }, 'mk-toggle'),
      this.opts.app?.viewer ? tb('bookmark', 'Link to this place in the book', () => this.insertLocation()) : null,
      tb('link', 'Link another note [[ ]]', e => this.pickNoteLink(e.currentTarget)),
      tb('image', 'Insert image (or paste / drop one)', () => this.pickImage()),
      tb('edit', 'Sketch / handwriting / graph', () => this.sketch(), 'Sketch'),
      tb('toc', 'Templates', e => this.templatesMenu(e.currentTarget)),
      h('button', { class: 'tb-btn ai', title: 'AI writing tools', onmousedown: e => e.preventDefault(), onclick: e => this.aiMenu(e.currentTarget) }, icon('sparkles', 16), h('span', {}, 'AI')))
    this.ta.addEventListener('input', () => { this.#changed(); this.#refreshPreview() })
    this.ta.addEventListener('keydown', e => this.#keys(e))
    this.ta.addEventListener('paste', e => this.#paste(e))
    this.ta.addEventListener('drop', e => this.#drop(e))
    this.fileIn = h('input', { type: 'file', accept: 'image/*', hidden: true, onchange: async e => { for (const f of e.target.files) await this.#addImageFile(f); e.target.value = '' } })

    const ctx = n.excerpt || n.image ? h('div', { class: 'ne-context' },
      n.image ? h('img', { src: n.image }) : null,
      n.excerpt ? h('blockquote', { class: 'excerpt', onclick: () => this.#goLoc(n.anchor) }, n.excerpt.slice(0, 500)) : null,
      n.label ? h('button', { class: 'link small', onclick: () => this.#goLoc(n.anchor) }, 'Go to: ' + n.label) : null) : null

    this.mathKeys = mathBar(this.ta, { compact: false })
    if (localStorage.getItem('marginalia.mathKeys') === '1') this.mathKeys.classList.add('show')
    this.body = h('div', { class: 'ne-body mode-' + this.mode }, h('div', { class: 'ne-edit' }, this.ta, this.composerHost), this.preview)
    const el = h('div', { class: 'ne' + (this.opts.compact ? ' compact' : '') },
      h('div', { class: 'ne-top' }, this.titleIn, this.pinBtn, colors,
        h('div', { class: 'spacer' }), this.viewSeg,
        iconBtn('more', 'More', e => this.moreMenu(e.currentTarget))),
      ctx, toolbar, this.mathKeys, this.aiBox, this.body, this.fileIn,
      h('div', { class: 'ne-foot' }, this.count, this.status, h('div', { class: 'spacer' }),
        ONENOTE ? h('button', { class: 'btn on-send', title: 'Send this note to OneNote as a page', onclick: async () => { await this.save?.(true); const { insertToOneNote } = await import('../onenote/send.js'); insertToOneNote({ title: noteTitle(this.note || n) || 'Note', md: (this.note?.excerpt ? `> ${this.note.excerpt.replace(/\n/g, '\n> ')}\n\n` : '') + this.ta.value, image: this.note?.image || null, source: { book: this.note?.bookTitle, where: this.note?.label } }) } }, icon('send', 14), ' Insert to OneNote') : null,
        // 8.9.2: keep this note in step with OneNote (edits on either side reach the other)
        ONENOTE ? h('button', { class: 'btn on-sync', title: 'Keep this note in step with OneNote: an edit in either place reaches the other', onclick: async e => {
          const b = e.currentTarget; b.disabled = true
          try {
            await this.save?.(true)
            const S = await import('../onenote/study.js')
            const cur = this.note?.id ? (await (await import('../db.js')).db.allNotes()).find(x => x.id === this.note.id) : null
            if (cur?.onenote) { const r = await S.syncNotes(); toast(r.pulled ? 'Updated from OneNote — reopen the note to see it' : r.pushed ? 'Sent your changes to OneNote' : 'Already in step with OneNote') }
            else if (cur) await S.linkNote(cur)
          } finally { b.disabled = false }
        } }, icon('refresh', 14), ' Sync with OneNote') : null,
        // 8.4: notes save themselves — one status (Saving… / Saved / Failed) and one Close
        this.opts.onClose ? h('button', { class: 'btn', title: 'Close (your note is saved automatically)', onclick: () => this.close() }, 'Close') : null))
    this.#refreshPreview(); this.#updateCount()
    this.autosave = debounce(() => this.save(false), 900)
    return el
  }

  #renderViewSeg() {
    const modes = this.opts.compact ? [['edit', 'Write'], ['preview', 'Preview']] : [['edit', 'Write'], ['split', 'Split'], ['preview', 'Preview']]
    this.viewSeg.replaceChildren(...modes.map(([k, l]) => h('button', { class: 'seg-btn' + (this.mode === k ? ' on' : ''), onclick: () => this.setMode(k) }, l)))
  }
  setMode(m) {
    this.mode = m
    this.body.className = 'ne-body mode-' + m
    this.#renderViewSeg(); this.#refreshPreview()
    if (m !== 'preview') this.ta.focus()
  }
  focus() { setTimeout(() => { this.ta.focus(); this.ta.setSelectionRange(this.ta.value.length, this.ta.value.length) }, 60) }

  // ---------------------------------------------------------------- preview
  #refreshPreview = debounce(() => {
    if (this.mode === 'edit') return
    this.note.body = this.ta.value
    const el = renderNote(this.note, {
      onLoc: a => this.#goLoc(a),
      onNoteLink: t => this.opts.onOpenNoteByTitle?.(t),
      onTag: t => this.opts.onTag?.(t),
      onToggle: (i, checked) => { this.ta.value = toggleTask(this.ta.value, i, checked); this.#changed() },
    })
    if (!this.ta.value.trim()) el.innerHTML = '<p class="muted">Preview appears here — math, checklists, tags and links are live.</p>'
    this.preview.replaceChildren(el)
  }, 120)

  #goLoc(a) {
    if (!a) return
    if (a.cite) { this.opts.app?.viewer?.goToCitation(a.cite.kind, a.cite.n); return }
    const anchor = a.anchor ?? a
    if (this.opts.app?.viewer && (!this.note.bookId || this.note.bookId === this.opts.app.book?.id)) this.opts.app.goToAnchor(anchor)
    else if (this.note.bookId) this.opts.openBook?.(this.note.bookId, anchor)
  }

  // ---------------------------------------------------------------- editing helpers
  insert(text, { select } = {}) {
    const ta = this.ta
    ta.focus()
    const s = ta.selectionStart
    ta.setRangeText(text, s, ta.selectionEnd, 'end')
    if (select) ta.setSelectionRange(s + select[0], s + select[1])
    ta.dispatchEvent(new Event('input'))
  }
  wrap(before, after, placeholder) {
    const ta = this.ta
    ta.focus()
    const s = ta.selectionStart, e = ta.selectionEnd
    const sel = ta.value.slice(s, e)
    if (sel.startsWith(before) && sel.endsWith(after) && sel.length >= before.length + after.length) {
      ta.setRangeText(sel.slice(before.length, sel.length - after.length), s, e, 'select')
    } else if (ta.value.slice(s - before.length, s) === before && ta.value.slice(e, e + after.length) === after) {
      ta.setRangeText(sel, s - before.length, e + after.length, 'select')
    } else {
      const t = sel || placeholder
      ta.setRangeText(before + t + after, s, e, 'end')
      ta.setSelectionRange(s + before.length, s + before.length + t.length)
    }
    ta.dispatchEvent(new Event('input'))
  }
  #lineRange() {
    const v = this.ta.value
    const s = v.lastIndexOf('\n', this.ta.selectionStart - 1) + 1
    let e = v.indexOf('\n', this.ta.selectionEnd); if (e < 0) e = v.length
    return [s, e]
  }
  prefixLines(prefix) {
    const ta = this.ta
    ta.focus()
    const [s, e] = this.#lineRange()
    const lines = ta.value.slice(s, e).split('\n')
    const strip = l => l.replace(/^(\s*)(?:[-*+]\s+\[[ xX]\]\s+|[-*+]\s+|\d+[.)]\s+|>\s?)/, '$1')
    const all = lines.every(l => l.trimStart().startsWith(prefix.trim()) || (prefix === '1. ' && /^\s*\d+[.)]\s/.test(l)))
    const out = lines.map((l, i) => all ? strip(l) : (prefix === '1. ' ? `${i + 1}. ` : prefix) + strip(l)).join('\n')
    ta.setRangeText(out, s, e, 'end')
    ta.dispatchEvent(new Event('input'))
  }
  cycleHeading() {
    const ta = this.ta
    const [s, e] = this.#lineRange()
    const line = ta.value.slice(s, e)
    const m = /^(#{1,3})\s/.exec(line)
    const next = !m ? '# ' : m[1].length < 3 ? '#'.repeat(m[1].length + 1) + ' ' : ''
    ta.setRangeText(next + line.replace(/^#{1,6}\s/, ''), s, e, 'end')
    ta.focus(); ta.dispatchEvent(new Event('input'))
  }

  #keys(e) {
    const mod = e.ctrlKey || e.metaKey
    const k = e.key.toLowerCase()
    if (mod && k === 'b') { e.preventDefault(); this.wrap('**', '**', 'bold') }
    else if (mod && k === 'i') { e.preventDefault(); this.wrap('*', '*', 'italic') }
    else if (mod && e.shiftKey && k === 'h') { e.preventDefault(); this.wrap('==', '==', 'highlight') }
    else if (mod && e.shiftKey && k === 'l') { e.preventDefault(); this.prefixLines('- [ ] ') }
    else if (mod && k === 'k') { e.preventDefault(); e.stopPropagation(); this.wrap('[', '](https://)', 'link') }
    else if (mod && k === 's') { e.preventDefault(); this.save(true) }
    else if (mod && k === 'enter') { e.preventDefault(); this.close() }
    else if (k === 'tab') {
      // indent / outdent list items
      e.preventDefault()
      const [s, en] = this.#lineRange()
      const lines = this.ta.value.slice(s, en).split('\n')
      const out = lines.map(l => e.shiftKey ? l.replace(/^( {1,2}|\t)/, '') : '  ' + l).join('\n')
      this.ta.setRangeText(out, s, en, 'end'); this.ta.dispatchEvent(new Event('input'))
    } else if (k === 'enter' && !e.shiftKey) {
      // continue lists
      const v = this.ta.value, pos = this.ta.selectionStart
      const ls = v.lastIndexOf('\n', pos - 1) + 1
      const line = v.slice(ls, pos)
      const m = /^(\s*)([-*+]\s+\[[ xX]\]\s+|[-*+]\s+|(\d+)([.)])\s+|>\s?)/.exec(line)
      if (!m) return
      e.preventDefault()
      if (line.trim() === m[0].trim()) { this.ta.setRangeText('', ls, pos, 'end'); this.ta.dispatchEvent(new Event('input')); return } // empty item ends list
      let next = m[2]
      if (m[3]) next = `${+m[3] + 1}${m[4]} `
      else if (/\[[xX]\]/.test(next)) next = next.replace(/\[[xX]\]/, '[ ]')
      this.insert('\n' + m[1] + next)
    } else if (e.key === '[' && this.ta.value[this.ta.selectionStart - 1] === '[') {
      e.preventDefault()
      this.insert('[]]', { select: [1, 1] })
      this.pickNoteLink(this.ta, true)
    }
  }

  // ---------------------------------------------------------------- rich inserts
  insertLocation() {
    const app = this.opts.app
    if (!app?.viewer) return
    const id = uid().slice(0, 8)
    const label = app.locationLabel() || 'location'
    this.note.anchors[id] = { anchor: { ...app.viewer.currentAnchor(), fraction: app.lastInfo?.fraction }, label }
    this.insert(`[${label}](loc:${id})`)
    if (!this.note.bookId) { this.note.bookId = app.book.id; this.note.bookTitle = app.book.title }
  }
  async pickNoteLink(anchorEl, inBrackets) {
    document.querySelector('.popover')?.remove()
    const all = (await (this.opts.allNotes?.() ?? db.allNotes())).filter(x => x.id !== this.note.id)
    const input = h('input', { class: 'input', placeholder: 'Find a note…' })
    const list = h('div', { class: 'menu-list' })
    const pop = h('div', { class: 'popover menu-pop note-link-pop' }, input, list)
    const choose = t => {
      pop.remove()
      if (inBrackets) { const p = this.ta.selectionStart; this.ta.setRangeText(t, p, p, 'end'); this.ta.selectionStart = this.ta.selectionEnd = p + t.length + 2; this.ta.dispatchEvent(new Event('input')); this.ta.focus() }
      else this.insert(`[[${t}]]`)
    }
    const render = () => {
      const q = input.value.toLowerCase()
      const f = all.filter(x => noteTitle(x).toLowerCase().includes(q)).slice(0, 12)
      list.replaceChildren(...f.map(x => h('button', { class: 'menu-item', onclick: () => choose(noteTitle(x)) }, icon('note', 15), noteTitle(x))),
        q ? h('button', { class: 'menu-item', onclick: () => choose(input.value.trim()) }, icon('plus', 15), `Link “${input.value.trim()}” (new)`) : null)
    }
    input.addEventListener('input', render)
    input.addEventListener('keydown', e => { if (e.key === 'Enter') list.querySelector('.menu-item')?.click(); if (e.key === 'Escape') pop.remove() })
    render()
    document.body.append(pop)
    const r = (anchorEl.getBoundingClientRect?.() ?? this.ta.getBoundingClientRect())
    pop.style.top = Math.min(r.bottom + 6, innerHeight - 320) + 'px'
    pop.style.left = Math.max(8, Math.min(innerWidth - 270, r.left)) + 'px'
    input.focus()
    setTimeout(() => document.addEventListener('pointerdown', function close(e) { if (!pop.contains(e.target)) { pop.remove(); document.removeEventListener('pointerdown', close) } }), 0)
  }
  pickImage() { this.fileIn.click() }
  async #addImageFile(file, kind = 'image') {
    const url = await downscale(file)
    if (!url) return toast('Could not read image')
    this.#insertAttachment(url, kind)
  }
  #insertAttachment(dataURL, alt = 'image') {
    const id = uid().slice(0, 8)
    this.note.attachments[id] = dataURL
    this.insert(`\n![${alt}](att:${id})\n`)
  }
  async #paste(e) {
    const img = [...(e.clipboardData?.items || [])].find(i => i.type.startsWith('image/'))
    if (img) { e.preventDefault(); await this.#addImageFile(img.getAsFile()) }
  }
  async #drop(e) {
    const imgs = [...(e.dataTransfer?.files || [])].filter(f => f.type.startsWith('image/'))
    if (imgs.length) { e.preventDefault(); for (const f of imgs) await this.#addImageFile(f) }
  }
  async sketch() {
    const url = await openSketch()
    if (url) this.#insertAttachment(url, 'sketch')
  }

  templatesMenu(anchor) {
    menu(anchor, Object.keys(TEMPLATES).map(name => [name, () => this.insert((this.ta.value && !this.ta.value.endsWith('\n') ? '\n' : '') + TEMPLATES[name])]))
  }

  moreMenu(anchor) {
    menu(anchor, [
      ['Copy as Markdown', () => { copyText(noteToMarkdown(this.note, { forExport: true }), 'Copied') }],
      ['Export as .md file', () => saveTextFile(`${noteTitle(this.note).replace(/[\\/:*?"<>|]+/g, '_').slice(0, 60)}.md`, noteToMarkdown(this.note, { forExport: true }))],
      ['Duplicate', async () => { const c = { ...structuredClone(this.note), id: uid(), title: (this.note.title || noteTitle(this.note)) + ' (copy)', createdAt: Date.now(), updatedAt: Date.now() }; await db.putNote(c); toast('Duplicated'); this.opts.onChange?.(c) }],
      ['Delete note', async () => { if (await confirmBox('Delete note?', 'This cannot be undone.')) { await db.deleteNote(this.note.id); this.deleted = true; this.opts.onClose?.(false); this.opts.onDelete?.(this.note) } }],
    ])
  }

  aiMenu(anchor) {
    menu(anchor, AI_TOOLS.map(([k, label, instr]) => [label, () => this.runAI(k, label, instr.replace('{lang}', settings.targetLanguage))]))
  }

  async runAI(kind, label, instruction) {
    if (!hasKey()) { window.dispatchEvent(new Event('marginalia:need-key')); return }
    const sel = this.ta.value.slice(this.ta.selectionStart, this.ta.selectionEnd)
    const text = sel || this.ta.value
    if (!text.trim() && !this.note.excerpt) return toast('Write something first')
    let bookCtx = ''
    if (['expand', 'continue'].includes(kind) && this.opts.app?.viewer) {
      try { bookCtx = (await this.opts.app.viewer.getPageText()).text.slice(0, 12000) } catch {}
    }
    const out = h('div', { class: 'md' })
    const ctrl = new AbortController()
    const actions = h('div', { class: 'row', hidden: true })
    this.aiBox.hidden = false
    this.aiBox.replaceChildren(h('div', { class: 'row' }, icon('sparkles', 15), h('b', {}, label + (sel ? ' (selection)' : '')), h('div', { class: 'spacer' }), iconBtn('x', 'Close', () => { ctrl.abort(); this.aiBox.hidden = true })), out, actions)
    try {
      const prompt = `${bookCtx ? `<book_context>\n${bookCtx}\n</book_context>\n\n` : ''}${this.note.excerpt ? `<excerpt_from_book>\n${this.note.excerpt}\n</excerpt_from_book>\n\n` : ''}<note>\n${text}\n</note>\n\n${instruction}`
      const result = await chat([{ role: 'user', content: prompt }], {
        system: `You help the user write study notes while reading${this.opts.app?.book ? ` "${this.opts.app.book.title}"` : ''}. Output Markdown only (no preamble). Use LaTeX ($…$, $$…$$) for math.`,
        signal: ctrl.signal, maxTokens: 3000, onDelta: t => { out.innerHTML = renderMarkdown(t) },
      })
      actions.hidden = false
      actions.replaceChildren(
        h('button', { class: 'btn primary', onclick: () => { if (sel) this.insert(result); else { this.ta.value = result; this.ta.dispatchEvent(new Event('input')) } this.aiBox.hidden = true } }, sel ? 'Replace selection' : 'Replace note'),
        h('button', { class: 'btn', onclick: () => { const p = this.ta.value.length; this.ta.setSelectionRange(p, p); this.insert('\n\n' + result); this.aiBox.hidden = true } }, 'Append'),
        h('button', { class: 'btn', onclick: () => { this.insert(result); this.aiBox.hidden = true } }, 'Insert at cursor'),
        h('button', { class: 'btn', onclick: () => { this.aiBox.hidden = true } }, 'Discard'))
    } catch (e) { if (e.name !== 'AbortError') out.innerHTML = `<p class="err">${e.message}</p>` }
  }

  // ---------------------------------------------------------------- save
  #changed() { this.dirty = true; this.#state('pending'); this.#updateCount(); this.autosave?.() }
  #updateCount() {
    const w = (this.ta.value.match(/\S+/g) || []).length
    this.count.textContent = `${w} word${w === 1 ? '' : 's'}`
  }
  async save(explicit) {
    if (this.deleted) return
    const n = this.note
    n.body = this.ta.value
    n.title = this.titleIn.value.trim()
    n.tags = noteTags(n)
    // drop attachments/anchors no longer referenced
    for (const id of Object.keys(n.attachments)) if (!n.body.includes(`att:${id}`)) delete n.attachments[id]
    for (const id of Object.keys(n.anchors)) if (!n.body.includes(`loc:${id}`)) delete n.anchors[id]
    if (!n.body.trim() && !n.title && !n.excerpt) { if (explicit) toast('Empty note not saved'); return false }
    n.updatedAt = Date.now()
    n.createdAt ??= Date.now()
    this.#state('saving')
    try { await db.putNote(JSON.parse(JSON.stringify(n))) }
    catch (e) { this.#state('failed', e); return false }
    this.dirty = false
    this.#state('saved')
    this.opts.onChange?.(n)
    if (explicit) toast('Note saved')
    return true
  }
  #state(s, err) {
    const st = this.status
    st.className = 'ne-status ' + s
    st.replaceChildren(...({
      pending: ['Unsaved changes…'], saving: ['Saving…'], saved: ['Saved'],
      failed: ['Not saved — ' + (err?.message || 'storage error') + ' ', h('button', { class: 'link small', onclick: () => this.save(true) }, 'Retry')],
    }[s] || []))
  }
  async close() {
    if (this.dirty) this.autosave?.cancel?.()
    await this.save(false)
    this.opts.onClose?.(true)
  }
}

function menu(anchor, items) {
  document.querySelector('.popover')?.remove()
  const pop = h('div', { class: 'popover menu-pop' }, items.map(([label, fn]) => h('button', { class: 'menu-item', onclick: () => { pop.remove(); fn() } }, label)))
  document.body.append(pop)
  const r = anchor.getBoundingClientRect()
  pop.style.top = Math.min(r.bottom + 6, innerHeight - pop.offsetHeight - 8) + 'px'
  pop.style.left = Math.max(8, Math.min(innerWidth - pop.offsetWidth - 8, r.left)) + 'px'
  setTimeout(() => document.addEventListener('pointerdown', function close(e) { if (!pop.contains(e.target)) { pop.remove(); document.removeEventListener('pointerdown', close) } }), 0)
}

async function downscale(file, max = 1400) {
  try {
    const url = URL.createObjectURL(file)
    const img = await new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = rej; i.src = url })
    const k = Math.min(1, max / Math.max(img.naturalWidth, img.naturalHeight))
    const c = document.createElement('canvas'); c.width = Math.round(img.naturalWidth * k); c.height = Math.round(img.naturalHeight * k)
    const ctx = c.getContext('2d'); ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, c.width, c.height); ctx.drawImage(img, 0, 0, c.width, c.height)
    URL.revokeObjectURL(url)
    return file.type === 'image/png' && c.width * c.height < 600_000 ? c.toDataURL('image/png') : c.toDataURL('image/jpeg', 0.86)
  } catch { return null }
}
