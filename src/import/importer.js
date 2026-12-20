import { fileDigest } from '../bookid.js'
// Import files and web articles (Substack etc.) into the library
import { db, uid } from '../db.js'
import { fetchText, fetchDataURL } from '../platform.js'
import { sanitize } from '../reader/htmlbook.js'

export const ACCEPT = '.pdf,.epub,.mobi,.azw,.azw3,.kf8,.prc,.fb2,.fbz,.cbz,.txt,.md,.markdown,.html,.htm,.xhtml,.docx,application/pdf,application/epub+zip,text/plain,text/html'

export async function detectFormat(file) {
  const name = (file.name || '').toLowerCase()
  const head = new Uint8Array(await file.slice(0, 68).arrayBuffer())
  const ascii = String.fromCharCode(...head)
  if (ascii.startsWith('%PDF-')) return 'pdf'
  if (ascii.slice(60, 68) === 'BOOKMOBI' || ascii.slice(60, 68) === 'TEXtREAd') {
    // PalmDOC header encryption field: non-zero = DRM-protected Kindle book
    try {
      const dv = new DataView(await file.slice(0, 90).arrayBuffer())
      const rec0 = dv.getUint32(78)
      const enc = new DataView(await file.slice(rec0 + 12, rec0 + 14).arrayBuffer()).getUint16(0)
      if (enc !== 0) throw new Error('DRM')
    } catch (e) {
      if (e.message === 'DRM') throw new Error('This Kindle book is DRM-protected, so no reader app outside Kindle can open it. DRM-free AZW/AZW3/MOBI files work.')
    }
    return 'mobi'
  }
  if (head[0] === 0x50 && head[1] === 0x4b) {
    if (name.endsWith('.cbz')) return 'cbz'
    if (name.endsWith('.docx')) return 'docx'
    if (name.endsWith('.fbz') || name.endsWith('.fb2.zip')) return 'fbz'
    return 'epub'
  }
  if (name.endsWith('.fb2')) return 'fb2'
  if (/\.(md|markdown)$/.test(name)) return 'md'
  if (/\.(html?|xhtml)$/.test(name)) return 'html'
  if (/\.(azw|azw3|kf8|prc|mobi)$/.test(name)) {
    if (ascii.includes('TPZ') || ascii.startsWith('TPZ')) throw new Error('This is a Topaz (.azw) Kindle file, which can’t be opened. Convert it to EPUB first.')
    throw new Error('This Kindle file appears to be DRM-protected. Only DRM-free AZW/AZW3/MOBI files can be opened.')
  }
  if (name.endsWith('.txt') || file.type.startsWith('text/')) return 'txt'
  // last resort: sniff text
  const isText = head.every(b => b === 9 || b === 10 || b === 13 || (b >= 32 && b < 127) || b >= 128)
  if (isText) return 'txt'
  throw new Error('Unsupported file type: ' + (file.name || 'unknown'))
}

/** Import a File. Returns the book record. `extract` is called by the app to fill metadata+cover. */
export async function importFile(file, extract) {
  const format = await detectFormat(file)
  // 8.13.0: same name and size is only a candidate — the content digest decides
  const digest = await fileDigest(file).catch(() => null)
  const all = await db.books()
  let existing = null
  for (const b of all.filter(b => b.fileName === file.name && b.size === file.size)) {
    let d = b.digest
    if (!d && !b.stub) { d = await fileDigest(await db.file(b.id)).catch(() => null); if (d) { b.digest = d; await db.putBook(b) } }
    if (!d || !digest || d === digest) { existing = b; break }
  }
  existing ||= digest ? all.find(b => b.digest === digest) || null : null
  if (existing?.stub) { // synced from another device: attach the file, keep its highlights & notes
    await db.putFile(existing.id, file)
    existing.stub = false
    if (digest) existing.digest = digest
    delete existing.syncCandidate; delete existing.syncHeld
    try { const meta = await extract?.(file, format); if (meta?.cover) existing.cover = meta.cover } catch {}
    await db.putBook(existing)
    return { book: existing }
  }
  if (existing) return { book: existing, duplicate: true }
  const id = uid()
  const book = {
    id, format, fileName: file.name, size: file.size, digest,
    title: file.name.replace(/\.[^.]+$/, '').replace(/[_]+/g, ' '), author: '',
    addedAt: Date.now(), lastOpenedAt: 0, progress: 0, location: null, cover: null,
  }
  await db.putFile(id, file)
  try {
    const meta = await extract?.(file, format)
    if (meta?.title) book.title = meta.title
    if (meta?.author) book.author = meta.author
    if (meta?.cover) book.cover = meta.cover
  } catch (e) { console.warn('metadata', e) }
  await db.putBook(book)
  return { book }
}

export const findURL = text => (String(text).match(/https?:\/\/[^\s<>"')]+/) || [])[0]?.replace(/[.,;]+$/, '')

/** Import a web article (Substack, blogs, news) as a clean, readable book. */
export async function importArticle(input, onStatus) {
  const url = findURL(input)
  if (!url) throw new Error('No link found in what was shared.')
  const { maybeSubstack, resolveSubstack, preloadsPost } = await import('./substack.js')
  // 8.2.1: Substack first, through its own API — works for every link shape (app shares, p-123, notes, custom domains)
  let sub = null
  if (maybeSubstack(url)) {
    onStatus?.('Opening Substack post…')
    sub = await resolveSubstack(url).catch(e => { console.warn('substack api', e); return null })
  }
  let finalUrl = sub?.url || url, meta = () => '', art = null, docLang = ''
  if (!sub) {
    onStatus?.('Fetching article…')
    const r = await fetchText(url)
    const html = r.text; finalUrl = r.url || url
    sub = preloadsPost(html) // any Substack-hosted page carries the post as JSON
    if (!sub && maybeSubstack(finalUrl) && finalUrl !== url) sub = await resolveSubstack(finalUrl).catch(() => null)
    if (sub) finalUrl = sub.url || finalUrl
    else {
      const doc = new DOMParser().parseFromString(html, 'text/html')
      const base = doc.createElement('base'); base.href = finalUrl; doc.head.prepend(base)
      meta = n => doc.querySelector(`meta[property="${n}"], meta[name="${n}"]`)?.content?.trim()
      docLang = doc.documentElement.lang || ''
      const { Readability } = await import('@mozilla/readability')
      art = new Readability(doc.cloneNode(true), { charThreshold: 300, keepClasses: false }).parse()
      if (!art?.content) throw new Error('Could not extract an article from this page.')
      art.title ||= meta('og:title') || doc.title
    }
  }
  if (sub) art = {
    content: (sub.subtitle ? `<h3 class="subtitle">${esc(sub.subtitle)}</h3>` : '') + sub.html + (sub.paywalled ? '<hr/><p><em>Paid post — only the free preview is public. Open it on Substack to read the rest.</em></p>' : ''),
    title: sub.title, byline: sub.author, siteName: sub.site, lang: '',
  }
  // absolutize & inline images (so the article works offline)
  const cdoc = new DOMParser().parseFromString(`<base href="${finalUrl || url}"><div id="root">${art.content}</div>`, 'text/html')
  const root = cdoc.getElementById('root')
  for (const a of root.querySelectorAll('a[href]')) a.setAttribute('href', a.href)
  const imgs = [...root.querySelectorAll('img')]
  onStatus?.(`Saving ${imgs.length} images…`)
  let saved = 0
  await Promise.all(imgs.slice(0, 60).map(async img => {
    const src = img.getAttribute('src') ? img.src : (img.dataset.src || '')
    img.removeAttribute('srcset'); img.removeAttribute('sizes')
    if (!src) { img.remove(); return }
    const data = await fetchDataURL(src)
    img.setAttribute('src', data || src)
    if (data) saved++
  }))
  for (const el of root.querySelectorAll('button, form, input, picture source, svg[class*=icon], .subscribe-widget, .button-wrapper, [class*="subscribe"], [class*="share"]')) el.remove()
  const title = art.title || meta('og:title') || 'Article'
  const author = art.byline || meta('author') || meta('article:author') || ''
  const site = art.siteName || meta('og:site_name') || new URL(finalUrl || url).hostname
  const date = sub?.date || meta('article:published_time') || ''
  const header = `<h1>${esc(title)}</h1><div class="article-meta">${esc([author, site, date ? new Date(date).toLocaleDateString() : ''].filter(Boolean).join(' · '))}<br/><a href="${esc(finalUrl || url)}">${esc(finalUrl || url)}</a></div>`
  const body = sanitize(header + root.innerHTML)
  const full = `<!DOCTYPE html><html lang="${esc(art.lang || docLang)}"><head><meta charset="utf-8"><title>${esc(title)}</title><meta name="author" content="${esc(author)}"></head><body>${body}</body></html>`
  const file = new File([full], (title.slice(0, 80) || 'article') + '.html', { type: 'text/html' })
  const id = uid()
  let cover = null
  const og = sub?.cover || meta('og:image')
  if (og) { const d = await fetchDataURL(og); if (d) cover = await (await fetch(d)).blob() }
  const book = {
    id, format: 'article', fileName: file.name, size: file.size, title, author: author || site, site,
    sourceUrl: finalUrl || url, published: date || '', addedAt: Date.now(), lastOpenedAt: 0, progress: 0, location: null, cover,
  }
  await db.putFile(id, file)
  await db.putBook(book)
  onStatus?.(`Saved “${title}”${imgs.length ? ` (${saved}/${imgs.length} images offline)` : ''}`)
  return book
}

const esc = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]))
