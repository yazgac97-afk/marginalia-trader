// Marginalia OneNote — Microsoft sign-in (device code, your own app registration) and the OneNote API in Microsoft Graph.
// Tokens stay on this device. Graph calls go straight to graph.microsoft.com with your token.
import { settings } from '../settings.js'
import { isElectron, isNative } from '../platform.js'

const KEY = 'marginalia.onenote.auth'
const SCOPES = 'Notes.ReadWrite User.Read offline_access'
const GRAPH = 'https://graph.microsoft.com/v1.0'

export class NeedLogin extends Error { name = 'NeedLogin' }

const load = () => { try { return JSON.parse(localStorage.getItem(KEY) || 'null') } catch { return null } }
const save = a => { if (a) localStorage.setItem(KEY, JSON.stringify(a)); else localStorage.removeItem(KEY); window.dispatchEvent(new Event('onenote:auth')) }
export const account = () => load()?.account || null
export const signedIn = () => !!load()?.refresh
export const clientId = () => (settings.onenoteClientId || '').trim()
const tenant = () => (settings.onenoteTenant || 'common').trim() || 'common'

/** POST a form to Microsoft's login host without a browser origin (Electron main process / Android native HTTP). */
async function loginPost(path, form) {
  const url = `https://login.microsoftonline.com/${tenant()}/oauth2/v2.0/${path}`
  if (window.__onenoteMock) return window.__onenoteMock.login(path, form)
  if (isElectron && window.marginaliaDesktop.msLoginPost) return window.marginaliaDesktop.msLoginPost(url, form)
  if (isNative) {
    const { CapacitorHttp } = await import('@capacitor/core')
    const r = await CapacitorHttp.post({ url, headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, data: new URLSearchParams(form).toString() })
    let json = r.data
    if (typeof json === 'string') { try { json = JSON.parse(json) } catch { json = null } }
    return { status: r.status, json }
  }
  const r = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams(form) })
  return { status: r.status, json: await r.json().catch(() => null) }
}

const loginError = j => {
  const d = j?.error_description || j?.error || 'unknown error'
  if (/AADSTS7000218/.test(d)) return 'Your app registration must allow public client flows (Entra → App registration → Authentication → Advanced settings → Allow public client flows = Yes).'
  if (/AADSTS700016/.test(d)) return 'Client ID not found — check the Application (client) ID and the tenant (use “common” for a personal account).'
  if (/AADSTS50059|AADSTS90002/.test(d)) return 'Tenant not found — use “common”, “consumers” (personal account) or your organisation’s tenant ID.'
  // 8.9.2: the other mistakes people hit when the app registration is set up for the first time
  if (/AADSTS50194/.test(d)) return 'Your app registration is single-tenant: put your organisation’s tenant ID in “Tenant” instead of “common” — or switch the registration to “any organizational directory and personal Microsoft accounts”.'
  if (/AADSTS9002346|AADSTS9002331/.test(d)) return 'Your app registration accepts personal Microsoft accounts only: set Tenant to “consumers”.'
  if (/AADSTS50020|AADSTS500200/.test(d)) return 'This account can’t sign in to that app registration. Use Tenant “common” and, in the registration, Supported account types = “any organizational directory and personal Microsoft accounts”.'
  if (/AADSTS65001|AADSTS65004|consent/i.test(d)) return 'The permissions were not accepted. Sign in again and press “Accept” — or, for a work account, ask your admin to grant Notes.ReadWrite.'
  if (/AADSTS70011|invalid_scope/.test(d)) return 'The permissions are not set on the app registration: API permissions → Microsoft Graph → Delegated → Notes.ReadWrite, User.Read, offline_access.'
  if (/AADSTS7000215|AADSTS7000222/.test(d)) return 'The app registration expects a client secret. Turn on “Allow public client flows” (Authentication → Advanced settings) — Marginalia never uses a secret.'
  return d.split('\n')[0].slice(0, 300)
}

/**
 * Sign in with a code: returns { userCode, url, message, done } — show the code, the user enters it at the url
 * in any browser (phone or PC), and `done` resolves when the sign-in finished (or rejects).
 */
export async function startLogin({ signal } = {}) {
  if (!clientId()) throw new Error('Add your Application (client) ID first.')
  const r = await loginPost('devicecode', { client_id: clientId(), scope: SCOPES })
  if (!r.json?.device_code) throw new Error(loginError(r.json) || `Sign-in failed (HTTP ${r.status})`)
  const d = r.json
  const done = (async () => {
    let wait = Math.max(2, d.interval || 5) * 1000
    const until = Date.now() + (d.expires_in || 900) * 1000
    while (Date.now() < until) {
      await new Promise((res, rej) => { const t = setTimeout(res, wait); signal?.addEventListener('abort', () => { clearTimeout(t); rej(Object.assign(new Error('cancelled'), { name: 'AbortError' })) }, { once: true }) })
      const t = await loginPost('token', { grant_type: 'urn:ietf:params:oauth:grant-type:device_code', client_id: clientId(), device_code: d.device_code })
      const j = t.json || {}
      if (j.access_token) { await gotTokens(j); return account() }
      if (j.error === 'authorization_pending') continue
      if (j.error === 'slow_down') { wait += 5000; continue }
      throw new Error(j.error === 'expired_token' ? 'The code expired — start again.' : j.error === 'authorization_declined' ? 'Sign-in was declined.' : loginError(j))
    }
    throw new Error('The code expired — start again.')
  })()
  return { userCode: d.user_code, url: d.verification_uri || 'https://microsoft.com/devicelogin', message: d.message, done }
}

async function gotTokens(j) {
  const a = { access: j.access_token, refresh: j.refresh_token || load()?.refresh, exp: Date.now() + (j.expires_in || 3600) * 1000 - 60000, account: load()?.account || null }
  save(a)
  if (!a.account) {
    try { const me = await graph('/me?$select=displayName,userPrincipalName,mail'); a.account = { name: me.displayName, email: me.mail || me.userPrincipalName }; save(a) } catch {}
  }
}

export function signOut() { save(null) }

/** 8.9.2: check that sign-in, your profile and your notebooks all answer — with a plain explanation of what failed. */
export async function testConnection() {
  const steps = []
  try { await token(); steps.push(['Sign-in token', true, '']) } catch (e) { steps.push(['Sign-in token', false, e.message]); return steps }
  try { const me = await graph('/me?$select=displayName,userPrincipalName,mail'); steps.push(['Your Microsoft account', true, me.mail || me.userPrincipalName || me.displayName || '']) } catch (e) { steps.push(['Your Microsoft account', false, e.message]) }
  try { const j = await graph('/me/onenote/notebooks?$select=id,displayName&$top=50'); steps.push(['OneNote notebooks', true, `${(j.value || []).length} found`]) } catch (e) {
    steps.push(['OneNote notebooks', false, /403|Forbidden|insufficient/i.test(e.message) ? 'No OneNote permission — add Notes.ReadWrite (Delegated) to the app registration and sign in again.' : /10008|personal site|OneDrive/i.test(e.message) ? 'Your OneDrive / OneNote is not set up yet — open OneNote once with this account, then try again.' : e.message]) }
  return steps
}

async function token() {
  const a = load()
  if (!a?.refresh && !a?.access) throw new NeedLogin('Sign in to OneNote first.')
  if (a.access && Date.now() < a.exp) return a.access
  if (!a.refresh) throw new NeedLogin('Sign in to OneNote again.')
  const r = await loginPost('token', { grant_type: 'refresh_token', client_id: clientId(), refresh_token: a.refresh, scope: SCOPES })
  if (!r.json?.access_token) {
    if (/invalid_grant|interaction_required/.test(r.json?.error || '')) { save(null); throw new NeedLogin('Your OneNote sign-in expired — sign in again.') }
    throw new Error(loginError(r.json))
  }
  await gotTokens(r.json)
  return load().access
}

/** Call Microsoft Graph. path: '/me/onenote/…'. Returns JSON, text (text: true), a Blob (blob: true) or null (204). */
export async function graph(path, { method = 'GET', body, headers = {}, text = false, blob = false, retry = true } = {}) {
  const url = path.startsWith('http') ? path : GRAPH + path
  const tk = await token()
  const doFetch = window.__onenoteMock?.graph || fetch
  const r = await doFetch(url, { method, body, headers: { Authorization: `Bearer ${tk}`, ...headers } })
  if (r.status === 401 && retry) { const a = load(); if (a) { a.exp = 0; save(a) } return graph(path, { method, body, headers, text, blob, retry: false }) }
  if (r.status === 429 && retry) { await new Promise(res => setTimeout(res, (+r.headers.get('Retry-After') || 3) * 1000)); return graph(path, { method, body, headers, text, blob, retry: false }) }
  if (r.status >= 500 && retry) { await new Promise(res => setTimeout(res, 1500)); return graph(path, { method, body, headers, text, blob, retry: false }) }
  if (!r.ok) {
    let msg = `OneNote error ${r.status}`
    try { const j = await r.json(); msg = j?.error?.message || msg; if (j?.error?.code) msg += ` (${j.error.code})` } catch {}
    throw Object.assign(new Error(msg), { status: r.status })
  }
  if (r.status === 204) return null
  if (blob) return r.blob()
  if (text) return r.text()
  return r.json()
}

// ---------------------------------------------------------------- OneNote
/** Notebooks with their sections (and sections inside section groups, flattened with a "Group › " prefix). */
export async function notebooks() {
  const j = await graph('/me/onenote/notebooks?$expand=sections,sectionGroups($expand=sections)&$orderby=lastModifiedDateTime desc')
  return (j.value || []).map(nb => ({
    id: nb.id, name: nb.displayName, url: nb.links?.oneNoteWebUrl?.href,
    sections: [...(nb.sections || []).map(s => ({ id: s.id, name: s.displayName })),
      ...(nb.sectionGroups || []).flatMap(g => (g.sections || []).map(s => ({ id: s.id, name: `${g.displayName} › ${s.displayName}` })))],
  }))
}

export async function pages(sectionId, { top = 100 } = {}) {
  let url = `/me/onenote/sections/${sectionId}/pages?$select=id,title,createdDateTime,lastModifiedDateTime,links&$orderby=lastModifiedDateTime desc&$top=${top}`
  const out = []
  while (url && out.length < 500) {
    const j = await graph(url)
    out.push(...(j.value || []))
    url = j['@odata.nextLink'] || null
  }
  return out.map(p => ({ id: p.id, title: p.title || '(untitled)', modified: p.lastModifiedDateTime, created: p.createdDateTime, webUrl: p.links?.oneNoteWebUrl?.href, clientUrl: p.links?.oneNoteClientUrl?.href }))
}

/** A page's HTML with its pictures fetched (they need the token) and inlined as data: URLs. */
export async function pageHTML(pageId) {
  const html = await graph(`/me/onenote/pages/${pageId}/content`, { text: true })
  const doc = new DOMParser().parseFromString(html, 'text/html')
  for (const img of doc.querySelectorAll('img')) {
    const src = img.getAttribute('data-fullres-src') || img.getAttribute('src')
    if (!src || src.startsWith('data:')) continue
    try {
      const b = await graph(src, { blob: true })
      img.setAttribute('src', await new Promise(res => { const fr = new FileReader(); fr.onload = () => res(fr.result); fr.readAsDataURL(b) }))
      img.removeAttribute('data-fullres-src'); img.removeAttribute('data-src-type'); img.removeAttribute('data-fullres-src-type')
    } catch (e) { console.warn('onenote image', e) }
  }
  // OneNote positions blocks absolutely — the reader shows them as normal flowing text
  for (const el of doc.querySelectorAll('[style]')) el.style.position = el.style.left = el.style.top = ''
  for (const el of doc.querySelectorAll('object')) el.replaceWith(Object.assign(doc.createElement('p'), { textContent: `📎 ${el.getAttribute('data-attachment') || 'Attachment'} (open it in OneNote)` }))
  return { title: doc.title || doc.querySelector('title')?.textContent || '', html: doc.body.innerHTML, doc }
}

export async function createSection(notebookId, name) {
  const j = await graph(`/me/onenote/notebooks/${notebookId}/sections`, { method: 'POST', body: JSON.stringify({ displayName: name }), headers: { 'Content-Type': 'application/json' } })
  return { id: j.id, name: j.displayName }
}

/** New page in a section. html: body HTML (images as data: URLs are allowed). → { id, webUrl, clientUrl } */
export async function createPage(sectionId, title, html) {
  const esc = s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;')
  const doc = `<!DOCTYPE html><html><head><title>${esc(title).slice(0, 200)}</title><meta name="created" content="${new Date().toISOString()}" /></head><body>${html}</body></html>`
  const j = await graph(`/me/onenote/sections/${sectionId}/pages`, { method: 'POST', body: doc, headers: { 'Content-Type': 'text/html' } })
  return { id: j.id, webUrl: j.links?.oneNoteWebUrl?.href, clientUrl: j.links?.oneNoteClientUrl?.href }
}

/** Add HTML at the end of a page. */
export async function appendToPage(pageId, html) {
  await graph(`/me/onenote/pages/${pageId}/content`, { method: 'PATCH', body: JSON.stringify([{ target: 'body', action: 'append', content: html }]), headers: { 'Content-Type': 'application/json' } })
}


// ---------------------------------------------------------------- 8.9.2 helpers for chapters, revision and two-way notes
/** OneNote section names may not contain ? * \ / : < > | & # " % ~ and are at most 50 characters. */
export const sectionName = name => String(name || 'Marginalia').replace(/[?*\\/:<>|&#"%~]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 50) || 'Marginalia'

export async function pageMeta(pageId) {
  const p = await graph(`/me/onenote/pages/${pageId}?$select=id,title,lastModifiedDateTime,links`)
  return { id: p.id, title: p.title, modified: p.lastModifiedDateTime, webUrl: p.links?.oneNoteWebUrl?.href, clientUrl: p.links?.oneNoteClientUrl?.href }
}

/** A page's raw output HTML (with our data-id attributes kept). */
export async function pageContent(pageId, { includeIDs = false } = {}) {
  return graph(`/me/onenote/pages/${pageId}/content${includeIDs ? '?includeIDs=true' : ''}`, { text: true })
}

/** PATCH a page: ops = [{ target: 'body' | '#data-id', action: 'append' | 'replace' | 'insert' | 'prepend', content, position }] */
export async function patchPage(pageId, ops) {
  await graph(`/me/onenote/pages/${pageId}/content`, { method: 'PATCH', body: JSON.stringify(ops), headers: { 'Content-Type': 'application/json' } })
}

export async function sections(notebookId) {
  const j = await graph(`/me/onenote/notebooks/${notebookId}/sections?$select=id,displayName`)
  return (j.value || []).map(s => ({ id: s.id, name: s.displayName }))
}
