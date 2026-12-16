// Build a foliate-compatible "book" from HTML sections.
// Used for TXT, Markdown, HTML, DOCX and web articles (Substack).
import DOMPurify from 'dompurify'

const wrap = (title, body, lang = '') => `<!DOCTYPE html>
<html xmlns="http://www.w3.org/1999/xhtml" lang="${lang}"><head><meta charset="utf-8"/><title>${title.replace(/</g, '&lt;')}</title>
<style>img,svg,video{max-width:100%;height:auto} figure{margin:1em 0} figcaption{font-size:.85em;opacity:.75}
pre{white-space:pre-wrap} table{border-collapse:collapse;max-width:100%} td,th{border:1px solid rgba(128,128,128,.4);padding:.25em .5em}
blockquote{margin:1em 0;padding-left:1em;border-left:3px solid rgba(128,128,128,.5)} .article-meta{opacity:.7;font-size:.9em;margin-bottom:2em}</style>
</head><body>${body}</body></html>`

export function sanitize(html) {
  return DOMPurify.sanitize(html, {
    FORBID_TAGS: ['script', 'style', 'iframe', 'form', 'input', 'button', 'object', 'embed', 'link', 'meta'],
    FORBID_ATTR: ['style', 'onerror', 'onload', 'srcset'],
  })
}

/** Split an HTML string into sections at h1/h2 headings. */
export function splitByHeadings(html, fallbackTitle = 'Text') {
  const doc = new DOMParser().parseFromString(`<body>${html}</body>`, 'text/html')
  const sections = []
  let cur = { title: fallbackTitle, nodes: [] }
  for (const node of [...doc.body.childNodes]) {
    if (node.nodeType === 1 && /^H[12]$/.test(node.tagName) && cur.nodes.some(n => n.textContent.trim())) {
      sections.push(cur)
      cur = { title: node.textContent.trim().slice(0, 120) || fallbackTitle, nodes: [] }
    } else if (node.nodeType === 1 && /^H[12]$/.test(node.tagName) && !cur.nodes.length) {
      cur.title = node.textContent.trim().slice(0, 120) || cur.title
    }
    cur.nodes.push(node)
  }
  sections.push(cur)
  const out = sections.map(s => ({ title: s.title, html: s.nodes.map(n => n.outerHTML ?? escapeText(n.textContent)).join('') }))
  // merge very small sections, split huge ones
  return rebalance(out)
}

const escapeText = t => t.replace(/[&<>]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]))

function rebalance(sections) {
  const MAX = 120_000
  const res = []
  for (const s of sections) {
    if (s.html.length <= MAX) { res.push(s); continue }
    // split by paragraphs
    const parts = s.html.split(/(?=<p[\s>])/)
    let buf = '', n = 1
    for (const p of parts) {
      if (buf.length + p.length > MAX && buf) { res.push({ title: `${s.title} (${n++})`, html: buf }); buf = '' }
      buf += p
    }
    if (buf) res.push({ title: n > 1 ? `${s.title} (${n})` : s.title, html: buf })
  }
  return res
}

export function textToSections(text, title) {
  text = text.replace(/\r\n?/g, '\n')
  const heading = /^\s*((chapter|chap\.|part|book|bölüm|kısım|chapitre|capitolo|capítulo|section)\s+[\w\dIVXLC]+.*|[IVXLC]{1,6}\.?\s*)$/i
  const paras = text.split(/\n\s*\n/)
  const sections = []
  let cur = { title: title || 'Text', paras: [] }
  let size = 0
  for (const raw of paras) {
    const p = raw.trim()
    if (!p) continue
    const isHead = p.length < 80 && !p.includes('\n') && heading.test(p)
    if ((isHead && cur.paras.length) || size > 60_000) {
      sections.push(cur)
      cur = { title: isHead ? p : `${title} (cont.)`, paras: [] }
      size = 0
    }
    cur.paras.push(isHead ? `<h2>${escapeText(p)}</h2>` : `<p>${escapeText(p).replace(/\n/g, '<br/>')}</p>`)
    size += p.length
  }
  sections.push(cur)
  return sections.map((s, i) => ({ title: s.title || `Part ${i + 1}`, html: s.paras.join('\n') }))
}

export function makeHTMLBook({ title = 'Untitled', author = '', language = '', sections }) {
  const urls = new Map()
  const full = sections.map(s => wrap(s.title, s.html, language))
  return {
    metadata: { title, author, language },
    dir: 'ltr',
    rendition: {},
    toc: sections.map((s, i) => ({ label: s.title, href: `s${i}` })),
    sections: sections.map((s, i) => ({
      id: i,
      linear: 'yes',
      size: full[i].length,
      load: () => {
        if (!urls.has(i)) urls.set(i, URL.createObjectURL(new Blob([full[i]], { type: 'text/html' })))
        return urls.get(i)
      },
      unload: () => { const u = urls.get(i); if (u) { URL.revokeObjectURL(u); urls.delete(i) } },
      createDocument: () => new DOMParser().parseFromString(full[i], 'text/html'),
    })),
    resolveHref: href => {
      const m = /^s(\d+)/.exec(href)
      return m ? { index: +m[1], anchor: doc => doc.body } : null
    },
    splitTOCHref: href => [+(/^s(\d+)/.exec(href)?.[1] ?? 0), null],
    getTOCFragment: doc => doc.body,
    isExternal: href => /^\w+:/i.test(href),
  }
}

/** Convert a stored File of a "simple" format into a foliate book. */
export async function bookFromSimpleFile(file, format, meta = {}) {
  const name = (meta.title || file.name || 'Untitled').replace(/\.[^.]+$/, '')
  if (format === 'txt') {
    const text = await file.text()
    return makeHTMLBook({ title: name, author: meta.author, sections: textToSections(text, name) })
  }
  if (format === 'md') {
    const { marked } = await import('marked')
    const html = sanitize(marked.parse(await file.text()))
    return makeHTMLBook({ title: name, author: meta.author, sections: splitByHeadings(html, name) })
  }
  if (format === 'html' || format === 'article') {
    const raw = await file.text()
    const doc = new DOMParser().parseFromString(raw, 'text/html')
    const t = meta.title || doc.querySelector('title')?.textContent?.trim() || name
    const author = meta.author || doc.querySelector('meta[name=author]')?.content || ''
    const body = sanitize(doc.body?.innerHTML || raw)
    const sections = format === 'article' ? [{ title: t, html: body }] : splitByHeadings(body, t)
    return makeHTMLBook({ title: t, author, language: doc.documentElement.lang, sections })
  }
  if (format === 'docx') {
    const mammoth = (await import('mammoth/mammoth.browser.js')).default
    const { value } = await mammoth.convertToHtml({ arrayBuffer: await file.arrayBuffer() })
    return makeHTMLBook({ title: name, author: meta.author, sections: splitByHeadings(sanitize(value), name) })
  }
  throw new Error('Unsupported format: ' + format)
}
