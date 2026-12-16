// 8.2.1 — open anything that comes from Substack, whatever link shape it arrives in.
// Substack's own JSON API gives the full post body (body_html), so we don't depend on the page being
// readable HTML (substack.com/@x/p-123 and app links are JavaScript shells with no article in them).
//   …/p/<slug>                        (pub.substack.com or a custom domain) → <host>/api/v1/posts/<slug>
//   open.substack.com/pub/<pub>/p/<slug>                                     → <pub>.substack.com/api/v1/posts/<slug>
//   substack.com/@x/p-<id> · /home/post/p-<id> · /inbox/post/<id> · ?post_id=<id> → substack.com/api/v1/posts/by-id/<id>
//   substack.com/@x/note/c-<id>  (Notes)                                      → substack.com/api/v1/reader/comment/<id>
//   substack.com/redirect/…  (email links)                                   → followed, then resolved again
import { fetchText } from '../platform.js'

const esc = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]))

async function getJSON(url) {
  const { text } = await fetchText(url)
  const t = String(text || '').trim()
  if (!/^[[{]/.test(t)) throw new Error('not JSON')
  return JSON.parse(t)
}

/** Does this link look like it could be Substack? (custom domains are tried too when the path is /p/<slug>) */
export function maybeSubstack(url) {
  try {
    const u = new URL(url)
    return /(^|\.)substack\.com$/i.test(u.hostname) || /^\/p\/[^/]+/.test(u.pathname)
  } catch { return false }
}

function postId(u) {
  return u.pathname.match(/\/p-(\d+)/)?.[1] || u.pathname.match(/\/(?:inbox|home)\/post\/(?:p-)?(\d+)/)?.[1] || u.searchParams.get('post_id') || null
}

function fromPost(p, pub = {}) {
  if (!p) return null
  const author = (p.publishedBylines || []).map(b => b.name).filter(Boolean).join(', ')
  let html = p.body_html || ''
  let paywalled = false
  if (!html && p.truncated_body_text) { html = `<p>${esc(p.truncated_body_text)}</p>`; paywalled = true }
  if (p.audience && p.audience !== 'everyone' && !p.body_html) paywalled = true
  if (!html) return null
  return {
    title: p.title || 'Substack post', subtitle: p.subtitle || '', author, site: pub.name || p.publication?.name || '',
    date: p.post_date || '', url: p.canonical_url || '', cover: p.cover_image || '', html, paywalled,
  }
}

function fromNote(c, url) {
  if (!c) return null
  const body = String(c.body || '').trim()
  const paras = body.split(/\n{2,}/).map(x => `<p>${esc(x).replace(/\n/g, '<br/>')}</p>`).join('')
  const imgs = (c.attachments || []).filter(a => a.imageUrl || a.type === 'image').map(a => `<figure><img src="${esc(a.imageUrl || a.url)}"/></figure>`).join('')
  if (!paras && !imgs) return null
  const first = body.split('\n')[0].slice(0, 80)
  return { title: first ? `Note — ${first}` : 'Substack note', subtitle: '', author: c.name || c.handle || '', site: 'Substack Notes', date: c.date || '', url, cover: '', html: paras + imgs, paywalled: false }
}

/** Resolve a Substack link to { title, subtitle, author, site, date, url, cover, html, paywalled }, or null if it isn't one. */
export async function resolveSubstack(url, depth = 0) {
  let u; try { u = new URL(url) } catch { return null }
  const host = u.hostname.toLowerCase()
  const isSub = /(^|\.)substack\.com$/.test(host)

  // email / tracking redirects → follow once, then resolve the real link
  if (isSub && /^\/(redirect|app-link|r)\//.test(u.pathname) && depth < 2 && !postId(u)) {
    const { url: finalUrl, text } = await fetchText(url).catch(() => ({}))
    const next = finalUrl && finalUrl !== url ? finalUrl : String(text || '').match(/https?:\/\/[^"'\s<>]+\/p\/[^"'\s<>?#]+/)?.[0]
    return next ? resolveSubstack(next, depth + 1) : null
  }

  // Notes
  const noteId = isSub && u.pathname.match(/\/note\/c-(\d+)/)?.[1]
  if (noteId) {
    const r = await getJSON(`https://substack.com/api/v1/reader/comment/${noteId}`)
    const c = r?.item?.comment || r?.comment || r
    // a note that shares a post → open the post itself
    const att = (c?.attachments || []).find(a => a.post || a.postId || a.post_id)
    const pid = att?.post?.id || att?.postId || att?.post_id
    if (pid) { const pr = await getJSON(`https://substack.com/api/v1/posts/by-id/${pid}`).catch(() => null); const res = fromPost(pr?.post, pr?.publication); if (res) return res }
    return fromNote(c, url)
  }

  // numeric post ids (app share links, substack.com/@x/p-123, inbox links)
  const id = isSub ? postId(u) : null
  if (id) {
    const r = await getJSON(`https://substack.com/api/v1/posts/by-id/${id}`)
    return fromPost(r?.post, r?.publication)
  }

  // slugs
  let apiHost = host, slug = u.pathname.match(/^\/p\/([^/?#]+)/)?.[1]
  const open = u.pathname.match(/^\/pub\/([^/]+)\/p\/([^/?#]+)/)
  if (open) { apiHost = `${open[1]}.substack.com`; slug = open[2] }
  if (slug) {
    const p = await getJSON(`https://${apiHost}/api/v1/posts/${slug}`).catch(() => null)
    return fromPost(p)
  }
  return null
}

/** Last resort for any Substack page: the post JSON Substack embeds in the HTML (window._preloads). */
export function preloadsPost(html) {
  const m = String(html || '').match(/window\._preloads\s*=\s*JSON\.parse\(("(?:[^"\\]|\\.)*")\)/)
  if (!m) return null
  try {
    const data = JSON.parse(JSON.parse(m[1]))
    return fromPost(data.post, data.pub) || null
  } catch { return null }
}
