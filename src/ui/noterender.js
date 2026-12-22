// Rendering of notes: Markdown + KaTeX + ==highlights== + [[note links]] + 📍 location links
// + [p. 12]/[§3] citations + #tags + interactive checklists + embedded images/sketches.
import { t } from '../i18n.js'
import { renderMarkdown } from './dom.js'

const protect = (src, fn) => {
  const stash = []
  const s = src.replace(/```[\s\S]*?```|`[^`\n]+`/g, m => { stash.push(m); return `${stash.length - 1}` })
  return fn(s).replace(/(\d+)/g, (_, i) => stash[+i])
}

export function noteToMarkdown(note, { forExport = false } = {}) {
  let src = note.body || ''
  src = src.replace(/\]\(att:([\w-]+)\)/g, (m, id) => note.attachments?.[id] ? `](${note.attachments[id]})` : '](#missing)')
  if (forExport) src = src.replace(/\]\(loc:([\w-]+)\)/g, '](#)')
  return src
}

export function renderNote(note, { onLoc, onNoteLink, onToggle, onTag } = {}) {
  let src = noteToMarkdown(note)
  src = protect(src, s => s
    .replace(/==([^=\n]+)==/g, '<mark>$1</mark>')
    .replace(/\[\[([^\]\n]{1,120})\]\]/g, (_, t) => `[${t}](#note:${encodeURIComponent(t.trim())})`)
    .replace(/\]\(loc:([\w-]+)\)/g, '](#loc:$1)'))
  const el = document.createElement('div')
  el.className = 'md note-md'
  el.innerHTML = renderMarkdown(src)
    .replace(/\[(p\.|§)\s?(\d+)(?:\s?[–-]\s?(\d+))?\]/g, (m, k, a, b) => `<a href="#cite:${k === 'p.' ? 'p' : '§'}:${a}" class="cite">${k === 'p.' ? t(window.marginalia?.reader?.refName?.('p', +a) || 'p. ' + a) : '§' + a}${b ? '–' + b : ''}</a>`)
  // tags
  const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT, { acceptNode: n => n.parentElement.closest('code,pre,a,.katex') ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT })
  const nodes = []; for (let n = walker.nextNode(); n; n = walker.nextNode()) if (/(^|\s)#[\p{L}\d_-]{2,}/u.test(n.nodeValue)) nodes.push(n)
  for (const n of nodes) {
    const frag = document.createDocumentFragment()
    let last = 0
    n.nodeValue.replace(/(^|\s)#([\p{L}\d_-]{2,})/gu, (m, pre, tag, off) => {
      frag.append(n.nodeValue.slice(last, off) + pre)
      const t = document.createElement('a'); t.className = 'tag'; t.href = '#tag:' + tag; t.textContent = '#' + tag
      frag.append(t); last = off + m.length
    })
    frag.append(n.nodeValue.slice(last))
    n.replaceWith(frag)
  }
  // checklists
  el.querySelectorAll('input[type=checkbox]').forEach((cb, i) => {
    cb.disabled = false
    cb.dataset.idx = i
    cb.closest('li')?.classList.add('task')
    cb.addEventListener('change', () => onToggle?.(i, cb.checked))
  })
  el.addEventListener('click', e => {
    const a = e.target.closest('a')
    if (!a) return
    const href = a.getAttribute('href') || ''
    if (href.startsWith('#loc:')) { e.preventDefault(); onLoc?.(note.anchors?.[href.slice(5)]) }
    else if (href.startsWith('#note:')) { e.preventDefault(); onNoteLink?.(decodeURIComponent(href.slice(6))) }
    else if (href.startsWith('#tag:')) { e.preventDefault(); onTag?.(href.slice(5)) }
    else if (href.startsWith('#cite:')) { e.preventDefault(); const [, k, n] = href.split(':'); onLoc?.({ cite: { kind: k, n: +n } }) }
    else if (/^https?:/.test(href)) { e.preventDefault(); window.open(href, '_blank') }
  })
  return el
}

/** Toggle the i-th "- [ ]" task in markdown source. */
export function toggleTask(body, idx, checked) {
  let i = -1
  return body.replace(/^(\s*(?:[-*+]|\d+[.)])\s+)\[( |x|X)\]/gm, (m, pre) => (++i === idx ? `${pre}[${checked ? 'x' : ' '}]` : m))
}

export const noteTitle = n => (n.title?.trim()) || (n.body || '').split('\n').map(l => l.replace(/^[#>\-*+\s\d.[\]x]+/i, '').replace(/[*_=`$]/g, '').trim()).find(Boolean)?.slice(0, 80) || (n.excerpt ? `“${n.excerpt.slice(0, 50)}…”` : 'Untitled note')
export const noteTags = n => [...new Set([...(n.body || '').matchAll(/(?:^|\s)#([\p{L}\d_-]{2,})/gu)].map(m => m[1].toLowerCase()))]
export const plainPreview = n => (n.body || '').replace(/!\[[^\]]*\]\([^)]*\)/g, '🖼').replace(/\$\$[\s\S]*?\$\$/g, '∑').replace(/[#>*_=`[\]]/g, '').replace(/\(loc:[\w-]+\)|\(att:[\w-]+\)/g, '').replace(/\s+/g, ' ').trim().slice(0, 160)
