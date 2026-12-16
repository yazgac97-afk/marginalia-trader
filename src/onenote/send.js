// Marginalia OneNote — phase 1: Marginalia → OneNote. Answers, highlights, notes and grabs become OneNote pages;
// highlights can flow automatically into one page per book.
import { h, icon, toast, modal } from '../ui/dom.js'
import { settings } from '../settings.js'
import { db } from '../db.js'
import * as G from './graph.js'
import { markLanguage } from '../ui/clip.js'

const esc = s => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
export const openLink = url => { if (url) window.open(url, '_blank') }

/** Markdown + LaTeX → OneNote HTML. Equations become sharp pictures (or stay as LaTeX text, by setting). */
export async function mdToOneNote(md) {
  md = String(md || '').replace(/```drill[\s\S]*?(```|$)/g, '') // 8.8.5: drill data stays in the app
  if (/```svg/.test(md)) md = await (await import('./study.js')).svgBlocksToImages(md) // 8.9.2: AI diagrams as pictures
  const { stashMath } = await import('../ui/clip.js')
  const { marked } = await import('marked')
  const DOMPurify = (await import('dompurify')).default
  const asText = settings.onenoteMath === 'latex'
  const { s, math } = asText ? { s: md, math: [] } : stashMath(md)
  let html = oneNoteShape(DOMPurify.sanitize(marked.parse(s, { gfm: true, breaks: true })))
  if (!math.length) return html
  const imgs = await Promise.all(math.map(m => texImage(m.tex, m.display).catch(() => null)))
  return html.replace(/%%MATH(\d+)%%/g, (_, i) => {
    const m = math[+i], im = imgs[+i]
    if (!im) return esc(m.display ? `$$${m.tex}$$` : `$${m.tex}$`)
    const tag = `<img src="${im.src}" width="${im.w}" height="${im.h}" alt="${esc(m.tex)}" />`
    return m.display ? `<p>${tag}</p>` : tag
  })
}

/** Keep the look in OneNote: code, quotes, check-lists, tables, rules and marks in the forms OneNote understands. */
export function oneNoteShape(html) {
  const doc = new DOMParser().parseFromString(`<body>${html}</body>`, 'text/html')
  const b = doc.body
  const mk = (tag, attrs = {}, inner = '') => { const e = doc.createElement(tag); for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v); if (inner) e.innerHTML = inner; return e }
  // code blocks → monospace paragraph, line breaks and indentation kept
  for (const pre of b.querySelectorAll('pre')) {
    const code = pre.textContent.replace(/\n$/, '')
    const lines = code.split('\n').map(l => esc(l).replace(/^ +/, m => '&nbsp;'.repeat(m.length)).replace(/\t/g, '&nbsp;&nbsp;&nbsp;&nbsp;'))
    pre.replaceWith(mk('p', { style: 'font-family:Consolas;font-size:10pt;background-color:#f2f2f2' }, lines.join('<br />')))
  }
  for (const c of b.querySelectorAll('code')) c.replaceWith(mk('span', { style: 'font-family:Consolas;font-size:10pt;background-color:#f2f2f2' }, esc(c.textContent)))
  // check-lists → OneNote to-do tags
  for (const li of b.querySelectorAll('li')) {
    const box = li.querySelector(':scope > input[type=checkbox], :scope > p > input[type=checkbox]')
    if (!box) continue
    const done = box.checked || box.hasAttribute('checked')
    box.remove()
    const p = mk('p', { 'data-tag': done ? 'to-do:completed' : 'to-do' }, li.innerHTML.replace(/^\s+/, ''))
    const list = li.parentElement
    list.parentElement.insertBefore(p, list)
    li.remove()
    if (!list.children.length) list.remove()
  }
  // quotes → grey italic paragraphs with a bar
  for (const q of [...b.querySelectorAll('blockquote')].reverse()) {
    const frag = doc.createDocumentFragment()
    const parts = q.querySelectorAll(':scope > p').length ? [...q.querySelectorAll(':scope > p')] : [q]
    for (const part of parts) frag.append(mk('p', { style: 'color:#595959;font-style:italic' }, '│ ' + part.innerHTML))
    q.replaceWith(frag)
  }
  for (const hr of b.querySelectorAll('hr')) hr.replaceWith(mk('p', { style: 'color:#a6a6a6' }, '────────────────────────'))
  for (const m of b.querySelectorAll('mark')) m.replaceWith(mk('span', { style: 'background-color:#fff3a3' }, m.innerHTML))
  for (const del of b.querySelectorAll('del, s')) del.replaceWith(mk('span', { style: 'text-decoration:line-through' }, del.innerHTML))
  // tables: visible borders, header row bold
  for (const t of b.querySelectorAll('table')) {
    t.setAttribute('border', '1')
    for (const th of t.querySelectorAll('th')) { const td = mk('td', {}, `<b>${th.innerHTML}</b>`); if (th.getAttribute('align')) td.setAttribute('style', `text-align:${th.getAttribute('align')}`); th.replaceWith(td) }
    for (const td of t.querySelectorAll('td[align]')) td.setAttribute('style', `text-align:${td.getAttribute('align')}`)
  }
  markLanguage(b) // 8.8.6: right proofing language, no squiggles
  return b.innerHTML
}
async function texImage(tex, display) {
  const katex = (await import('katex')).default
  const { renderPicture } = await import('../ui/clip.js')
  const html = katex.renderToString(tex, { displayMode: display, throwOnError: false, output: 'html' })
  const src = await renderPicture(`<div style="display:inline-block;padding:2px 4px;font-size:${display ? 17 : 15}px">${html}</div>`)
  const dim = await new Promise(res => { const i = new Image(); i.onload = () => res({ w: Math.round(i.naturalWidth / 2), h: Math.round(i.naturalHeight / 2) }); i.onerror = () => res({ w: 0, h: 0 }); i.src = src })
  return { src, ...dim }
}

/** The small "from Marginalia" line under every page. */
const sourceLine = src => src ? `<p style="color:#7a7a7a;font-size:9pt">${esc(['Marginalia', src.book, src.where].filter(Boolean).join(' · '))}${src.url ? ` · <a href="${esc(src.url)}">${esc(src.url)}</a>` : ''}</p>` : ''

/** Sign-in window: the code to type at microsoft.com/devicelogin. Resolves true when signed in. */
export function loginDialog() {
  return new Promise(resolve => {
    const ctrl = new AbortController()
    let ok = false
    const body = h('div', { class: 'on-login' })
    const idIn = h('input', { class: 'input', placeholder: 'Application (client) ID — 00000000-0000-…', value: settings.onenoteClientId || '' })
    const tenIn = h('input', { class: 'input', placeholder: 'common', value: settings.onenoteTenant || 'common', style: { maxWidth: '200px' } })
    const status = h('div', { class: 'small muted' })
    const codeBox = h('div', { class: 'on-code', hidden: true })
    const go = async () => {
      settings.onenoteClientId = idIn.value.trim(); settings.onenoteTenant = tenIn.value.trim() || 'common'
      status.textContent = 'Asking Microsoft for a sign-in code…'
      try {
        const s = await G.startLogin({ signal: ctrl.signal })
        codeBox.hidden = false
        codeBox.replaceChildren(
          h('div', { class: 'small' }, '1. Open this page (on this device or your phone):'),
          h('div', { class: 'row' }, h('a', { href: s.url, target: '_blank', class: 'on-url' }, s.url), h('button', { class: 'btn small', onclick: () => openLink(s.url) }, 'Open')),
          h('div', { class: 'small' }, '2. Type this code and sign in with your Microsoft account:'),
          h('div', { class: 'row' }, h('b', { class: 'on-usercode no-i18n' }, s.userCode), h('button', { class: 'btn small', onclick: async () => { const { copyText } = await import('../ui/clip.js'); copyText(s.userCode, 'Code copied') } }, icon('copy', 14), ' Copy')))
        status.textContent = 'Waiting for you to finish signing in…'
        const acc = await s.done
        ok = true
        toast(`Connected to OneNote${acc?.email ? ' — ' + acc.email : ''}`)
        m.close()
      } catch (e) { if (e.name !== 'AbortError') { status.textContent = ''; status.append(h('span', { class: 'err' }, e.message)) } }
    }
    body.append(
      h('p', {}, 'Marginalia OneNote talks to your OneNote with your own Microsoft sign-in. Your notes go only between this device and Microsoft.'),
      h('label', { class: 'field-label' }, 'Application (client) ID'), idIn,
      h('label', { class: 'field-label' }, 'Tenant'), tenIn,
      h('details', { class: 'on-help' }, h('summary', {}, 'How to get the client ID (one time, 3 minutes)'),
        h('ol', {},
          h('li', {}, 'entra.microsoft.com → App registrations → New registration (or open the one you already have).'),
          h('li', {}, 'Supported accounts: “Accounts in any organizational directory and personal Microsoft accounts”.'),
          h('li', {}, 'Authentication → Advanced settings → Allow public client flows: Yes → Save.'),
          h('li', {}, 'API permissions → Microsoft Graph → Delegated: Notes.ReadWrite, User.Read, offline_access.'),
          h('li', {}, 'Overview → copy “Application (client) ID” here. Tenant: common (personal + work), or your organisation’s tenant ID.'))),
      h('div', { class: 'row' }, h('button', { class: 'btn primary', onclick: go }, icon('key', 15), ' Get a sign-in code')),
      codeBox, status)
    const m = modal({ title: 'Connect OneNote', body, onClose: () => { ctrl.abort(); resolve(ok) } })
  })
}

export async function ensureLogin() {
  if (G.signedIn()) return true
  return loginDialog()
}

/** Where pages go: a notebook + section, chosen once (change it any time). */
export function pickTarget({ title = 'Send to which OneNote section?' } = {}) {
  return new Promise(async resolve => {
    let done = false
    const nbSel = h('select', { class: 'input' }, h('option', {}, 'Loading notebooks…'))
    const secSel = h('select', { class: 'input' })
    const newIn = h('input', { class: 'input', placeholder: 'New section name', value: 'Marginalia', hidden: true })
    let nbs = []
    const fillSecs = () => {
      const nb = nbs.find(n => n.id === nbSel.value)
      secSel.replaceChildren(...(nb?.sections || []).map(s => h('option', { value: s.id, selected: s.id === settings.onenoteTarget?.sectionId }, s.name)), h('option', { value: '__new' }, '+ New section…'))
      if (!nb?.sections?.length) secSel.value = '__new'
      newIn.hidden = secSel.value !== '__new'
    }
    secSel.onchange = () => { newIn.hidden = secSel.value !== '__new' }
    nbSel.onchange = fillSecs
    const err = h('div', { class: 'err small' })
    modal({
      title,
      body: h('div', { class: 'on-target' }, h('label', { class: 'field-label' }, 'Notebook'), nbSel, h('label', { class: 'field-label' }, 'Section'), secSel, newIn,
        h('p', { class: 'muted small' }, 'Remembered for next time — change it in Settings → OneNote or on the OneNote screen.'), err),
      actions: [{ label: 'Cancel' }, { label: 'Use this section', primary: true, onclick: async () => {
        const nb = nbs.find(n => n.id === nbSel.value)
        if (!nb) return false
        let sec = nb.sections.find(s => s.id === secSel.value)
        try { if (!sec) sec = await G.createSection(nb.id, newIn.value.trim() || 'Marginalia') } catch (e) { err.textContent = e.message; return false }
        settings.onenoteTarget = { notebookId: nb.id, notebookName: nb.name, sectionId: sec.id, sectionName: sec.name }
        done = true; resolve(settings.onenoteTarget)
      } }],
      onClose: () => { if (!done) resolve(null) },
    })
    try {
      nbs = await G.notebooks()
      nbSel.replaceChildren(...nbs.map(n => h('option', { value: n.id, selected: n.id === settings.onenoteTarget?.notebookId }, n.name)))
      if (!nbs.length) err.textContent = 'No notebooks found in this OneNote account.'
      fillSecs()
    } catch (e) { err.textContent = e.message }
  })
}

async function target() {
  if (settings.onenoteTarget?.sectionId) return settings.onenoteTarget
  return pickTarget()
}

/**
 * Send something to OneNote as a new page.
 * { title, md } (Markdown + LaTeX) or { title, html }; image: optional data URL shown first; source: { book, where, url }
 */
export async function sendToOneNote({ title, md, html, image, source, ask = false } = {}) {
  try {
    if (!(await ensureLogin())) return null
    const t = ask ? await pickTarget() : await target()
    if (!t) return null
    toast('Sending to OneNote…', 20000)
    const body = (image ? `<p><img src="${image}" alt="" /></p>` : '') + (html ?? await mdToOneNote(md || '')) + sourceLine(source)
    const page = await G.createPage(t.sectionId, title || 'From Marginalia', body)
    toast(`Sent to OneNote · ${t.sectionName}`, 7000, page.webUrl ? { label: 'Open', run: () => openLink(page.webUrl) } : null)
    return page
  } catch (e) {
    console.error(e)
    if (e.name === 'NeedLogin') { toast(e.message); return null }
    toast('OneNote: ' + e.message, 6000)
    return null
  }
}

/**
 * Insert to OneNote: choose notebook + section, then a new page or the end of an existing page.
 * Formatting is kept (headings, lists, tables, code, quotes, check-lists, pictures, equations). Remembers the last place.
 */
export async function insertToOneNote({ title, md, html, image, source, anchor } = {}) {
  if (!(await ensureLogin())) return null
  const S = await import('./study.js')
  const chap = await S.currentChapterTarget().catch(() => null)
  const last = settings.onenoteLastInsert || {}
  const tgt = settings.onenoteTarget || {}
  const body = (image ? `<p><img src="${image}" alt="" /></p>` : '') + (html ?? await mdToOneNote(md || '')) + sourceLine(source)
  return new Promise(resolve => {
    let nbs = [], done = false
    const nbSel = h('select', { class: 'input' }, h('option', {}, 'Loading notebooks…'))
    const secSel = h('select', { class: 'input' })
    const pageSel = h('select', { class: 'input', disabled: true }, h('option', {}, '—'))
    const titleIn = h('input', { class: 'input', value: title || 'From Marginalia' })
    const modeChap = chap ? h('input', { type: 'radio', name: 'on-mode', checked: last.mode !== 'other' }) : null
    const modeNew = h('input', { type: 'radio', name: 'on-mode', checked: !chap && last.mode !== 'append' })
    const modeAdd = h('input', { type: 'radio', name: 'on-mode', checked: !chap && last.mode === 'append' })
    const err = h('div', { class: 'err small' })
    const preview = h('div', { class: 'on-preview md no-i18n' })
    preview.innerHTML = body
    const sync = () => { titleIn.disabled = !modeNew.checked; pageSel.disabled = !modeAdd.checked; grid.classList.toggle('dim', !!modeChap?.checked) }
    modeNew.onchange = modeAdd.onchange = sync
    if (modeChap) modeChap.onchange = sync
    const grid = h('div', { class: 'on-ins-grid' },
          h('label', { class: 'field-label' }, 'Notebook'), nbSel,
          h('label', { class: 'field-label' }, 'Section'), secSel)
    const loadPages = async () => {
      pageSel.replaceChildren(h('option', {}, 'Loading pages…'))
      try {
        const list = await G.pages(secSel.value)
        pageSel.replaceChildren(...(list.length ? list.map(p => h('option', { value: p.id, selected: p.id === last.pageId }, p.title)) : [h('option', { value: '' }, 'No pages in this section')]))
      } catch (e) { pageSel.replaceChildren(h('option', { value: '' }, e.message)) }
      sync()
    }
    const fillSecs = () => {
      const nb = nbs.find(n => n.id === nbSel.value)
      const want = last.sectionId || tgt.sectionId
      secSel.replaceChildren(...(nb?.sections || []).map(s => h('option', { value: s.id, selected: s.id === want }, s.name)))
      loadPages()
    }
    nbSel.onchange = fillSecs; secSel.onchange = loadPages
    const m = modal({
      title: 'Insert to OneNote', wide: true,
      body: h('div', { class: 'on-insert' },
        modeChap ? h('label', { class: 'on-mode on-mode-chap' }, modeChap, h('span', {}, 'This chapter’s page'), h('b', { class: 'no-i18n on-chap-name' }, chap.label)) : null,
        grid,
        h('label', { class: 'on-mode' }, modeNew, h('span', {}, 'New page'), titleIn),
        h('label', { class: 'on-mode' }, modeAdd, h('span', {}, 'Add to the end of a page'), pageSel),
        h('div', { class: 'muted small' }, 'Preview — inserted with this formatting'), preview,
        md ? h('div', { class: 'on-eq-row small' }, h('span', { class: 'muted' }, 'Want equations you can edit in OneNote? '),
          h('button', { class: 'link small', title: 'Copies this with Office equations (MathML) and opens OneNote — paste with Ctrl+V', onclick: async () => {
            const { copyForOneNote } = await import('../ui/clip.js')
            await copyForOneNote(md, 'mathml')
            const p = chap ? await S.chapterPage(chap.book, chap.idx).catch(() => null) : null
            const url = p?.clientUrl || p?.webUrl
            toast('Copied with editable equations — paste it in OneNote (Ctrl+V)', 8000)
            if (url) openLink(url)
          } }, 'Copy with editable equations and paste it yourself')) : null,
        err),
      actions: [{ label: 'Cancel' }, { label: 'Insert', primary: true, onclick: async () => {
        if (modeChap?.checked) {
          try {
            const p = await S.sendToChapter({ book: chap.book, chapterIdx: chap.idx, anchor, title: title || '', html: body })
            settings.onenoteLastInsert = { ...last, mode: 'chapter' }
            done = true; resolve(true)
            toast(`Added to OneNote · ${p.title}`, 7000, p.webUrl ? { label: 'Open', run: () => openLink(p.webUrl) } : null)
            return true
          } catch (e) { err.textContent = e.message; return false }
        }
        const nb = nbs.find(n => n.id === nbSel.value), sec = nb?.sections.find(s => s.id === secSel.value)
        if (!sec) { err.textContent = 'Choose a section.'; return false }
        try {
          let url = null
          if (modeAdd.checked) {
            if (!pageSel.value) { err.textContent = 'Choose a page.'; return false }
            await G.appendToPage(pageSel.value, `<p>&nbsp;</p>${body}`)
            const p = (await G.pages(sec.id).catch(() => [])).find(x => x.id === pageSel.value); url = p?.webUrl
          } else {
            const page = await G.createPage(sec.id, titleIn.value.trim() || 'From Marginalia', body); url = page.webUrl
          }
          settings.onenoteLastInsert = { notebookId: nb.id, sectionId: sec.id, pageId: modeAdd.checked ? pageSel.value : null, mode: chap ? 'other' : modeAdd.checked ? 'append' : 'new' }
          if (!settings.onenoteTarget) settings.onenoteTarget = { notebookId: nb.id, notebookName: nb.name, sectionId: sec.id, sectionName: sec.name }
          done = true; resolve(true)
          toast(modeAdd.checked ? `Added to OneNote · ${pageSel.selectedOptions[0]?.textContent || ''}` : `Inserted into OneNote · ${sec.name}`, 7000, url ? { label: 'Open', run: () => openLink(url) } : null)
        } catch (e) { err.textContent = e.message; return false }
      } }],
      onClose: () => { if (!done) resolve(false) },
    })
    ;(async () => {
      try {
        nbs = await G.notebooks()
        const want = last.notebookId || tgt.notebookId
        nbSel.replaceChildren(...nbs.map(n => h('option', { value: n.id, selected: n.id === want }, n.name)))
        if (!nbs.length) err.textContent = 'No notebooks found in this OneNote account.'
        else fillSecs()
      } catch (e) { err.textContent = e.message }
    })()
  })
}

/** A small "OneNote" button for answer footers and sheets. get() → { title, md | html, image, source } */
export function sendButton(get, { label = 'OneNote', cls = 'btn small' } = {}) {
  return h('button', { class: cls + ' on-send', title: 'Send to OneNote as a new page (your chosen section)', onclick: async e => {
    const b = e.currentTarget; b.disabled = true
    try { await insertToOneNote(await get()) } finally { b.disabled = false }
  } }, icon('send', 14), ' ' + label)
}

// ---------------------------------------------------------------- automatic highlights
const QKEY = 'marginalia.onenote.queue'
const queue = () => { try { return JSON.parse(localStorage.getItem(QKEY) || '[]') } catch { return [] } }
const setQueue = q => localStorage.setItem(QKEY, JSON.stringify(q.slice(-300)))
let flushing = false

const quoteHTML = q => {
  const c = { yellow: '#fff3a3', green: '#c8f2c2', blue: '#c9ddff', pink: '#ffd0e4', purple: '#e3d1ff', orange: '#ffdcb3' }[q.color] || '#fff3a3'
  return `<p><span style="background-color:${c}">${esc(q.text)}</span></p>` +
    (q.note ? `<p><i>${esc(q.note)}</i></p>` : '') +
    `<p style="color:#7a7a7a;font-size:9pt">${esc(q.label || '')} · ${new Date(q.createdAt || Date.now()).toLocaleString()}</p>`
}

/** Called after every new highlight: when “Highlights go to OneNote” is on, append it to the book's page. */
export async function autoHighlight(book, q) {
  if (!settings.onenoteAuto || !G.signedIn()) return
  if (book?.onenoteBook?.sectionId) { // 8.9.2: straight to the chapter's page
    const S = await import('./study.js')
    S.sendToChapter({ book, anchor: q.anchor, html: quoteHTML(q) }).catch(e => console.warn('highlight → chapter', e))
    return
  }
  if (!settings.onenoteTarget?.sectionId) return
  setQueue([...queue(), { bookId: book.id, q: { text: q.text, note: q.note, color: q.color, label: q.label, createdAt: q.createdAt, anchor: q.anchor } }])
  flushQueue()
}

export async function flushQueue() {
  if (flushing || !G.signedIn() || !settings.onenoteTarget?.sectionId) return
  flushing = true
  try {
    let q = queue()
    while (q.length) {
      const item = q[0]
      const book = await db.book(item.bookId)
      if (!book) { q.shift(); setQueue(q); continue }
      const html = quoteHTML(item.q)
      try {
        if (book.onenotePageId && book.onenoteSection === settings.onenoteTarget.sectionId) await G.appendToPage(book.onenotePageId, html)
        else throw Object.assign(new Error('no page'), { create: true })
      } catch (e) {
        if (!e.create && !/404|not found/i.test(e.message)) throw e
        const page = await G.createPage(settings.onenoteTarget.sectionId, `${book.title} — Highlights`,
          `<p><b>${esc(book.title)}</b>${book.author ? ' — ' + esc(book.author) : ''}</p><p style="color:#7a7a7a;font-size:9pt">Highlights from Marginalia</p>` + html)
        await db.patchBook(book.id, { onenotePageId: page.id, onenoteSection: settings.onenoteTarget.sectionId, onenotePageUrl: page.webUrl })
      }
      q = queue(); q.shift(); setQueue(q)
    }
  } catch (e) { console.warn('onenote queue', e) } finally { flushing = false }
}

/** Every highlight of a book at once (for books read before the switch was on). */
export async function sendAllHighlights(book) {
  if (!(await ensureLogin())) return
  const t = await target()
  if (!t) return
  const qs = (await db.quotes(book.id)).sort((a, b) => (a.createdAt || 0) - (b.createdAt || 0))
  if (!qs.length) return toast('No highlights in this book yet')
  toast(`Sending ${qs.length} highlights…`, 20000)
  try {
    const page = await G.createPage(t.sectionId, `${book.title} — Highlights`, `<p><b>${esc(book.title)}</b>${book.author ? ' — ' + esc(book.author) : ''}</p>` + qs.map(quoteHTML).join(''))
    await db.patchBook(book.id, { onenotePageId: page.id, onenoteSection: t.sectionId, onenotePageUrl: page.webUrl })
    toast(`${qs.length} highlights sent to OneNote`, 7000, page.webUrl ? { label: 'Open', run: () => openLink(page.webUrl) } : null)
  } catch (e) { toast('OneNote: ' + e.message, 6000) }
}
