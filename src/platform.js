// Platform bridges: Electron (desktop), Capacitor (Android), plain web
import { Capacitor, CapacitorHttp, registerPlugin } from '@capacitor/core'

export const isElectron = !!window.marginaliaDesktop
export const isNative = Capacitor.isNativePlatform?.() ?? false
export const isAndroid = isNative && Capacitor.getPlatform() === 'android'

const ShareIntent = isNative ? registerPlugin('ShareIntent') : null

const UA = 'Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130 Mobile Safari/537.36'

/** Fetch a web page as text, bypassing browser CORS where the platform allows. */
export async function fetchText(url) {
  if (isElectron) return window.marginaliaDesktop.fetchText(url)
  if (isNative) {
    const r = await CapacitorHttp.get({ url, headers: { 'User-Agent': UA, Accept: 'text/html,*/*' }, responseType: 'text' })
    if (r.status >= 400) throw new Error(`HTTP ${r.status}`)
    return { text: typeof r.data === 'string' ? r.data : JSON.stringify(r.data), url: r.url || url }
  }
  const r = await fetch(url)
  if (!r.ok) throw new Error(`HTTP ${r.status}`)
  return { text: await r.text(), url: r.url || url }
}

/** Fetch binary (images) as a data URL; returns null on failure. */
export async function fetchDataURL(url) {
  try {
    if (isElectron) return await window.marginaliaDesktop.fetchDataURL(url)
    if (isNative) {
      const r = await CapacitorHttp.get({ url, responseType: 'blob' })
      if (r.status >= 400 || typeof r.data !== 'string') return null
      const type = (r.headers['Content-Type'] || r.headers['content-type'] || 'image/jpeg').split(';')[0]
      return `data:${type};base64,${r.data}`
    }
    const r = await fetch(url)
    if (!r.ok) return null
    const b = await r.blob()
    return await new Promise(res => { const fr = new FileReader(); fr.onload = () => res(fr.result); fr.readAsDataURL(b) })
  } catch { return null }
}

const b64ToBlob = (b64, type) => {
  const bin = atob(b64)
  const arr = new Uint8Array(bin.length)
  for (let i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i)
  return new Blob([arr], { type })
}

/**
 * Incoming shares/opens from the OS.
 * handler({ text }) for shared text/links, handler({ file: File }) for shared/opened files.
 */
export function onIncoming(handler) {
  // 8.9.2: app links (Android: "Open in Marginalia" from a OneNote page)
  if (isNative) import('@capacitor/app').then(({ App }) => {
    App.addListener('appUrlOpen', e => { if (/^marginalia/i.test(e?.url || '')) handler({ link: e.url }) })
    App.getLaunchUrl?.().then(r => { if (/^marginalia/i.test(r?.url || '')) handler({ link: r.url }) }).catch(() => {})
  }).catch(() => {})
  const deliver = payload => {
    if (!payload) return
    if (payload.base64 && payload.name) {
      handler({ file: new File([b64ToBlob(payload.base64, payload.mime || '')], payload.name, { type: payload.mime || '' }) })
    } else if (payload.text) handler({ text: payload.text })
  }
  if (ShareIntent) {
    ShareIntent.getPending().then(deliver).catch(() => {})
    ShareIntent.addListener('shareReceived', deliver)
  }
  if (isElectron) {
    window.marginaliaDesktop.onOpenFile(async ({ name, data }) =>
      handler({ file: new File([data], name) }))
    window.marginaliaDesktop.onOpenLink?.(url => handler({ link: url })) // 8.9.2: marginalia-onenote:// links
    window.marginaliaDesktop.ready()
  }
}

/** Android share sheet for a picture (data URL) or text. Returns true when the sheet opened. */
export async function shareImage(dataURL, name = 'marginalia.png', text) {
  const [head, b64] = String(dataURL).split(',')
  const mime = (head.match(/data:([^;]+)/) || [])[1] || 'image/png'
  if (ShareIntent) { try { await ShareIntent.shareFile({ base64: b64, name, mime, text }); return true } catch (e) { console.warn(e) } }
  try {
    const file = new File([b64ToBlob(b64, mime)], name, { type: mime })
    if (navigator.canShare?.({ files: [file] })) { await navigator.share({ files: [file], text }); return true }
  } catch {}
  return false
}
export async function shareText(text, title = 'Marginalia') {
  if (ShareIntent) { try { await ShareIntent.shareText({ text, title }); return true } catch (e) { console.warn(e) } }
  if (navigator.share) { try { await navigator.share({ title, text }); return true } catch { return false } }
  try { await navigator.clipboard?.writeText(text) } catch {}
  return 'copied'
}

/** Save/share a text file (export). */
export async function saveTextFile(name, text, mime = 'text/markdown') {
  if (isElectron) return window.marginaliaDesktop.saveFile(name, text)
  const blob = new Blob([text], { type: mime })
  const file = new File([blob], name, { type: mime })
  if (isNative && navigator.canShare?.({ files: [file] })) {
    try { await navigator.share({ files: [file], title: name }); return true } catch {}
  }
  if (isNative && navigator.share && typeof text === 'string') {
    try { await navigator.share({ title: name, text }); return true } catch {}
  }
  const a = document.createElement('a')
  a.href = URL.createObjectURL(blob)
  a.download = name
  document.body.append(a); a.click(); a.remove()
  setTimeout(() => URL.revokeObjectURL(a.href), 5000)
  return true
}

/** 8.5: save a binary file (the Turkish PDF). Phone → Documents/Marginalia; desktop → Save dialog. Returns where it went. */
export async function saveBinaryFile(name, bytes, mime = 'application/pdf') {
  if (isElectron) return (await window.marginaliaDesktop.saveFile(name, bytes)) ? 'saved' : false
  if (isAndroid) {
    const { Filesystem, Directory } = await import('@capacitor/filesystem')
    let b64 = '', u = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes)
    for (let i = 0; i < u.length; i += 0x8000) b64 += String.fromCharCode.apply(null, u.subarray(i, i + 0x8000))
    b64 = btoa(b64)
    for (const directory of [Directory.Documents, Directory.External]) {
      try { await Filesystem.writeFile({ path: `Marginalia/${name}`, data: b64, directory, recursive: true }); return directory === Directory.Documents ? 'Documents/Marginalia' : 'Android/data/…/files/Marginalia' } catch (e) { console.warn('save', e) }
    }
    return false
  }
  return (await saveTextFile(name, bytes, mime)) && 'downloads'
}

export async function onBackButton(fn) {
  if (!isNative) return
  try {
    const { App } = await import('@capacitor/app')
    App.addListener('backButton', () => { if (!fn()) App.exitApp() })
  } catch {}
}
