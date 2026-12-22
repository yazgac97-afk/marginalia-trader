// Marginalia desktop shell (Electron)
const { app, BrowserWindow, protocol, net, ipcMain, dialog, shell, session, Menu, safeStorage, clipboard, globalShortcut, desktopCapturer, screen } = require('electron')
const path = require('path')
const fs = require('fs')
const { pathToFileURL } = require('url')

const DIST = path.join(__dirname, '..', 'dist')
// 8.5: the same shell builds two apps — Marginalia, and Marginalia OneNote (edition set at build time)
let EDITION = 'classic'
try { EDITION = require('../package.json').edition || 'classic' } catch {}
const APP_NAME = EDITION === 'onenote' ? 'Marginalia OneNote' : EDITION === 'tradermath' ? 'Marginalia Trader' : 'Marginalia'
// Marginalia Trader (formerly Tradermath Course) keeps its existing data folder, so books and notes stay where they are
if (EDITION === 'tradermath') { try { app.setPath('userData', path.join(app.getPath('appData'), 'Tradermath Course')) } catch {} }
// automated tests run in their own empty folder, never in the user's data
if (process.env.MARGINALIA_TEST_DATA) { try { app.setPath('userData', path.resolve(process.env.MARGINALIA_TEST_DATA)) } catch {} }
const ICON = path.join(__dirname, EDITION === 'onenote' ? 'icon-onenote.png' : EDITION === 'tradermath' ? 'icon-tradermath.png' : 'icon.png')
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140 Safari/537.36'
const BOOK_EXT = /\.(pdf|epub|mobi|azw3?|kf8|prc|fb2|fbz|cbz|txt|md|markdown|html?|xhtml|docx)$/i

protocol.registerSchemesAsPrivileged([{ scheme: 'app', privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true, stream: true } }])

let win = null
let rendererReady = false
const pendingFiles = []

const sendFile = file => {
  if (!file || !BOOK_EXT.test(file) || !fs.existsSync(file)) return
  if (!rendererReady) { pendingFiles.push(file); return }
  try { win.webContents.send('open-file', { name: path.basename(file), data: fs.readFileSync(file) }) } catch (e) { console.error(e) }
}

// 8.9.2: "Open in Marginalia" links in OneNote pages (marginalia-onenote://open?book=…&at=…)
const LINK_SCHEME = EDITION === 'onenote' ? 'marginalia-onenote' : EDITION === 'tradermath' ? 'tradermath-course' : 'marginalia'
const pendingLinks = []
const isLink = a => typeof a === 'string' && a.toLowerCase().startsWith(LINK_SCHEME + '://')
const sendLink = url => {
  if (!rendererReady || !win) { pendingLinks.push(url); return }
  try { win.webContents.send('open-link', url) } catch (e) { console.error(e) }
}
try {
  if (process.defaultApp && process.argv.length >= 2) app.setAsDefaultProtocolClient(LINK_SCHEME, process.execPath, [path.resolve(process.argv[1])])
  else app.setAsDefaultProtocolClient(LINK_SCHEME)
} catch (e) { console.warn('protocol', e) }
process.argv.filter(isLink).forEach(u => pendingLinks.push(u))

if (!app.requestSingleInstanceLock()) app.quit()
app.on('second-instance', (_e, argv) => {
  if (win) { if (win.isMinimized()) win.restore(); win.focus() }
  argv.slice(1).filter(a => !isLink(a)).forEach(sendFile)
  argv.filter(isLink).forEach(sendLink)
})
app.on('open-url', (e, url) => { e.preventDefault(); if (isLink(url)) sendLink(url) })
app.on('open-file', (e, file) => { e.preventDefault(); sendFile(file) })

const popWins = new Map()
ipcMain.handle('set-on-top', (_e, name, on) => { const w = popWins.get(name); if (w && !w.isDestroyed()) w.setAlwaysOnTop(!!on, 'floating'); return !!w })

function createWindow() {
  rendererReady = false
  win = new BrowserWindow({
    width: 1360, height: 900, minWidth: 420, minHeight: 500,
    backgroundColor: '#0d0d10', title: APP_NAME,
    icon: ICON,
    autoHideMenuBar: false,
    webPreferences: { preload: path.join(__dirname, 'preload.cjs'), contextIsolation: true, sandbox: true, spellcheck: false },
  })
  win.setMenuBarVisibility(false)
  win.loadURL('app://local/index.html')
  win.webContents.setWindowOpenHandler(({ url, frameName }) => {
    // Marginalia's own pop-out windows (reading window, floating notes): an about:blank child the app fills itself.
    if (url === 'about:blank' && /^mg-/.test(frameName || '')) return { action: 'allow', overrideBrowserWindowOptions: { backgroundColor: '#0d0d10', autoHideMenuBar: true, minWidth: 320, minHeight: 220, icon: ICON } }
    if (/^https?:/.test(url)) shell.openExternal(url)
    return { action: 'deny' }
  })
  win.webContents.on('did-create-window', (child, { frameName }) => {
    if (!/^mg-/.test(frameName || '')) return
    child.setMenuBarVisibility(false)
    popWins.set(frameName, child)
    child.on('closed', () => popWins.delete(frameName))
    child.webContents.on('will-navigate', e => e.preventDefault())
  })
  win.webContents.on('will-navigate', (e, url) => { if (!url.startsWith('app://')) { e.preventDefault(); if (/^https?:/.test(url)) shell.openExternal(url) } })
}

app.whenReady().then(() => {
  protocol.handle('app', req => {
    let p = decodeURIComponent(new URL(req.url).pathname)
    if (p === '/' || !p) p = '/index.html'
    const file = path.normalize(path.join(DIST, p))
    if (!file.startsWith(DIST)) return new Response('Forbidden', { status: 403 })
    return net.fetch(pathToFileURL(file).toString())
  })
  // Allow the AI APIs (Anthropic / OpenAI-compatible) to be called from the app:// origin
  session.defaultSession.webRequest.onHeadersReceived((details, cb) => {
    const h = details.responseHeaders || {}
    if (/^https?:/.test(details.url) && (details.resourceType === 'xhr' || details.resourceType === 'other')) {
      for (const k of Object.keys(h)) if (/^access-control-allow-(origin|headers|methods)$/i.test(k)) delete h[k]
      h['Access-Control-Allow-Origin'] = ['*']
      h['Access-Control-Allow-Headers'] = ['*, authorization, content-type, x-api-key, anthropic-version, anthropic-dangerous-direct-browser-access']
      h['Access-Control-Allow-Methods'] = ['GET, POST, OPTIONS']
    }
    cb({ responseHeaders: h })
  })
  // Hidden menu: keeps Ctrl+C / Ctrl+V / Ctrl+X / Ctrl+A / Ctrl+Z working everywhere without showing a menu bar
  Menu.setApplicationMenu(Menu.buildFromTemplate([{ label: 'Edit', submenu: [{ role: 'undo' }, { role: 'redo' }, { type: 'separator' }, { role: 'cut' }, { role: 'copy' }, { role: 'paste' }, { role: 'selectAll' }] },
    { label: 'View', submenu: [{ role: 'reload', accelerator: 'F5' }, { role: 'toggleDevTools', accelerator: 'Ctrl+Shift+I' }] }]))
  createWindow()
  process.argv.slice(1).forEach(sendFile)
  app.on('activate', () => { if (!BrowserWindow.getAllWindows().length) createWindow() })
})
app.on('will-quit', () => globalShortcut.unregisterAll())
app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit() })

ipcMain.on('renderer-ready', () => { rendererReady = true; pendingFiles.splice(0).forEach(sendFile); pendingLinks.splice(0).forEach(sendLink); if (pendingSnip) { const p = pendingSnip; pendingSnip = null; deliverSnip(p) } })

ipcMain.handle('fetch-text', async (_e, url) => {
  if (!/^https?:\/\//.test(url)) throw new Error('Invalid URL')
  const r = await net.fetch(url, { headers: { 'User-Agent': UA, Accept: 'text/html,application/xhtml+xml,*/*' }, redirect: 'follow' })
  if (!r.ok) throw new Error(`HTTP ${r.status}`)
  return { text: await r.text(), url: r.url || url }
})

// 8.5 OneNote: Microsoft sign-in (device code) must be called without a browser origin — only Microsoft's login host is allowed
ipcMain.handle('ms-login-post', async (_e, url, form) => {
  if (!/^https:\/\/login\.microsoftonline\.com\/[\w.-]+\/oauth2\/v2\.0\/(devicecode|token)$/.test(url)) throw new Error('Invalid URL')
  const r = await net.fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams(form).toString() })
  const text = await r.text()
  let json = null
  try { json = JSON.parse(text) } catch {}
  return { status: r.status, json, text: json ? '' : text.slice(0, 500) }
})

ipcMain.handle('fetch-data-url', async (_e, url) => {
  try {
    if (!/^https?:\/\//.test(url)) return null
    const r = await net.fetch(url, { headers: { 'User-Agent': UA } })
    if (!r.ok) return null
    const buf = Buffer.from(await r.arrayBuffer())
    if (buf.length > 15 * 1024 * 1024) return null
    const type = (r.headers.get('content-type') || 'image/jpeg').split(';')[0]
    return `data:${type};base64,${buf.toString('base64')}`
  } catch { return null }
})

ipcMain.handle('save-file', async (_e, name, text) => {
  const ext = path.extname(name).slice(1) || 'md'
  const { canceled, filePath } = await dialog.showSaveDialog(win, { defaultPath: path.join(app.getPath('documents'), name), filters: [{ name: ext.toUpperCase(), extensions: [ext] }, { name: 'All files', extensions: ['*'] }] })
  if (canceled || !filePath) return false
  if (typeof text === 'string') fs.writeFileSync(filePath, text, 'utf8')
  else fs.writeFileSync(filePath, Buffer.from(text)) // 8.5: binary files (Turkish PDF)
  return true
})

// ---- 8.0: backups (userData/Backups, newest 14 kept), Windows voice typing (Win+H)
const backupDir = () => { const d = path.join(app.getPath('userData'), 'Backups'); fs.mkdirSync(d, { recursive: true }); return d }
ipcMain.handle('backup-write', async (_e, name, text) => {
  try {
    const d = backupDir(), safe = String(name).replace(/[^\w.\-]/g, '_')
    fs.writeFileSync(path.join(d, safe + '.tmp'), text, 'utf8'); fs.renameSync(path.join(d, safe + '.tmp'), path.join(d, safe))
    const all = fs.readdirSync(d).filter(f => /^Marginalia-backup.*\.json$/.test(f)).map(f => ({ f, t: fs.statSync(path.join(d, f)).mtimeMs })).sort((a, b) => b.t - a.t)
    for (const x of all.slice(14)) if (!/manual/.test(x.f)) fs.unlinkSync(path.join(d, x.f))
    return path.join(d, safe)
  } catch (e) { return { error: String(e.message || e) } }
})
ipcMain.handle('backup-list', async () => { try { const d = backupDir(); return fs.readdirSync(d).filter(f => /\.json$/.test(f)).map(f => { const st = fs.statSync(path.join(d, f)); return { name: f, size: st.size, at: st.mtimeMs } }).sort((a, b) => b.at - a.at) } catch { return [] } })
ipcMain.handle('backup-read', async (_e, name) => { try { return fs.readFileSync(path.join(backupDir(), path.basename(name)), 'utf8') } catch { return null } })
ipcMain.handle('backup-open', async () => shell.openPath(backupDir()))
ipcMain.handle('voice-typing', async () => {
  if (process.platform !== 'win32') return false
  win?.focus()
  const ps = 'Add-Type -Namespace W -Name K -MemberDefinition \'[DllImport("user32.dll")] public static extern void keybd_event(byte b, byte s, uint f, System.UIntPtr e);\'; [W.K]::keybd_event(0x5B,0,0,[UIntPtr]::Zero); [W.K]::keybd_event(0x48,0,0,[UIntPtr]::Zero); [W.K]::keybd_event(0x48,0,2,[UIntPtr]::Zero); [W.K]::keybd_event(0x5B,0,2,[UIntPtr]::Zero)'
  return await new Promise(res => require('child_process').execFile('powershell.exe', ['-NoProfile', '-WindowStyle', 'Hidden', '-Command', ps], { windowsHide: true }, err => res(!err)))
})

// Sync folder (e.g. Google Drive / OneDrive folder on this PC): read every Marginalia-sync*.json, write ours
ipcMain.handle('sync-pick', async () => {
  const { canceled, filePaths } = await dialog.showOpenDialog(win, { title: 'Choose your sync folder (Google Drive, OneDrive, Dropbox…)', properties: ['openDirectory', 'createDirectory'] })
  return canceled ? null : filePaths[0]
})
ipcMain.handle('sync-read-all', async (_e, folder) => {
  try {
    return fs.readdirSync(folder).filter(f => /^Marginalia-sync.*\.json$/i.test(f)).map(f => { try { return fs.readFileSync(path.join(folder, f), 'utf8') } catch { return null } }).filter(Boolean)
  } catch { return null }
})
ipcMain.handle('sync-write', async (_e, folder, text) => {
  try { const tmp = path.join(folder, '.Marginalia-sync.tmp'); fs.writeFileSync(tmp, text, 'utf8'); fs.renameSync(tmp, path.join(folder, 'Marginalia-sync.json')); return true } catch (e) { return String(e.message || e) }
})

// Encrypted secrets (API key) using the OS keychain / DPAPI
const secretsFile = () => path.join(app.getPath('userData'), 'secrets.json')
const readSecrets = () => { try { return JSON.parse(fs.readFileSync(secretsFile(), 'utf8')) } catch { return {} } }
ipcMain.handle('secret-get', (_e, name) => {
  const v = readSecrets()[name]
  if (!v) return ''
  try { return safeStorage.isEncryptionAvailable() ? safeStorage.decryptString(Buffer.from(v, 'base64')) : Buffer.from(v, 'base64').toString('utf8') } catch { return '' }
})
ipcMain.handle('secret-set', (_e, name, value) => {
  const all = readSecrets()
  if (!value) delete all[name]
  else all[name] = (safeStorage.isEncryptionAvailable() ? safeStorage.encryptString(value) : Buffer.from(value, 'utf8')).toString('base64')
  fs.writeFileSync(secretsFile(), JSON.stringify(all))
  return true
})

// ---- clipboard (Electron 45+: async write([ClipboardItem]); older: write({ text, html, image }))
const NEW_CLIP = typeof clipboard.writeImage !== 'function'
async function clipWrite({ text, html, png, raw }) {
  if (NEW_CLIP) {
    const { ClipboardItem } = require('electron')
    const rec = {}
    if (text != null) rec['text/plain'] = String(text)
    if (html != null) rec['text/html'] = String(html)
    if (png) rec['image/png'] = new Blob([png], { type: 'image/png' })
    if (raw) for (const [fmt, buf] of Object.entries(raw)) rec[`electron application/osclipboard;format="${fmt}"`] = new Blob([buf])
    try { await clipboard.write([new ClipboardItem(rec)]) }
    catch (e) {
      if (!raw) throw e
      console.warn('raw clipboard format refused, writing without it', e.message)
      const { raw: _r, ...rest } = arguments[0]; return clipWrite(rest)
    }
  } else {
    const { nativeImage } = require('electron')
    if (raw && process.platform === 'win32') { const [fmt, buf] = Object.entries(raw)[0]; clipboard.writeBuffer(fmt, buf); return }
    const data = {}
    if (text != null) data.text = String(text)
    if (html != null) data.html = String(html)
    if (png) data.image = nativeImage.createFromBuffer(png)
    clipboard.write(data)
  }
}
const pngFromDataURL = d => Buffer.from(String(d).split(',')[1] || '', 'base64')
ipcMain.handle('copy-rich', async (_e, html, text) => { await clipWrite({ html, text }); return true })
// Render an answer (HTML with KaTeX) to a PNG in a hidden window — exactly what you see, as a picture.
async function htmlToPNG(html) {
  const w = new BrowserWindow({ show: false, width: 800, height: 600, webPreferences: { sandbox: true, contextIsolation: true, offscreen: false } })
  try {
    await w.loadURL('app://local/render.html')
    const size = await w.webContents.executeJavaScript(`(async () => { const o = document.getElementById('out'); o.innerHTML = ${JSON.stringify(html)}; await document.fonts.ready; await new Promise(r => setTimeout(r, 120)); return [o.offsetWidth, o.offsetHeight] })()`)
    const height = Math.min(16000, Math.max(40, Math.ceil(size[1])))
    w.setContentSize(Math.ceil(size[0]), height)
    await new Promise(r => setTimeout(r, 150))
    const img = await w.webContents.capturePage({ x: 0, y: 0, width: Math.ceil(size[0]), height })
    return img
  } finally { w.destroy() }
}
ipcMain.handle('copy-html-picture', async (_e, html) => { const img = await htmlToPNG(html); await clipWrite({ png: img.toPNG() }); return true })
ipcMain.handle('copy-text', async (_e, text) => { await clipboard.writeText(String(text ?? '')); return true })
ipcMain.handle('read-text', async () => await clipboard.readText())
ipcMain.handle('copy-image', async (_e, dataURL) => {
  let png = pngFromDataURL(dataURL)
  if (!/^data:image\/png/.test(dataURL)) { const { nativeImage } = require('electron'); png = nativeImage.createFromDataURL(dataURL).toPNG() }
  await clipWrite({ png }); return true
})
// One equation in the registered Windows "MathML Presentation" clipboard format (UTF-8, NUL-terminated),
// which Word / OneNote / PowerPoint paste as native equations.
ipcMain.handle('copy-mathml', async (_e, mathml, tex) => {
  const xml = '<?xml version="1.0" encoding="UTF-8"?>' + mathml
  // the registered Office format first; HTML (MathML) and LaTeX text go along as fallbacks
  const raw = process.platform === 'win32' ? { 'MathML Presentation': Buffer.concat([Buffer.from(xml, 'utf8'), Buffer.from([0])]) } : null
  await clipWrite({ html: `<p>${mathml}</p>`, text: tex ? `$$${tex}$$` : mathml, raw })
  return true
})

// ------------------------------------------------------------------ area grab
// In-app: an exact picture of a rectangle of the window (reflowable books).
ipcMain.handle('capture-rect', async (e, r) => {
  const rect = { x: Math.max(0, Math.round(r.x)), y: Math.max(0, Math.round(r.y)), width: Math.max(1, Math.round(r.width)), height: Math.max(1, Math.round(r.height)) }
  const img = await e.sender.capturePage(rect)
  return img.isEmpty() ? null : img.toDataURL()
})

// Anywhere on the PC: Ctrl+Shift+Space (or the Screen button) freezes the screen under the mouse,
// you drag a box, and the area lands in Marginalia's Grab panel.
const SNIP_HOTKEY = 'CommandOrControl+Shift+Space'
let snipWin = null, snipShot = null, snipHidSelf = false, pendingSnip = null
const sleep = ms => new Promise(r => setTimeout(r, ms))

async function startScreenSnip({ hideSelf = false } = {}) {
  if (snipWin) { snipWin.focus(); return }
  snipHidSelf = false
  if (hideSelf && win && win.isVisible() && !win.isMinimized()) { win.minimize(); snipHidSelf = true; await sleep(380) }
  const display = screen.getDisplayNearestPoint(screen.getCursorScreenPoint())
  const sf = display.scaleFactor || 1
  let sources = []
  try {
    sources = await desktopCapturer.getSources({ types: ['screen'], thumbnailSize: { width: Math.round(display.size.width * sf), height: Math.round(display.size.height * sf) } })
  } catch (e) { console.error('desktopCapturer', e) }
  const src = sources.find(s => s.display_id === String(display.id)) || sources[0]
  if (!src || src.thumbnail.isEmpty()) { if (snipHidSelf) win?.restore(); dialog.showErrorBox('Marginalia', 'Could not capture the screen.'); return }
  snipShot = src.thumbnail
  const b = display.bounds
  snipWin = new BrowserWindow({
    x: b.x, y: b.y, width: b.width, height: b.height, frame: false, show: false, transparent: false,
    resizable: false, movable: false, minimizable: false, maximizable: false, fullscreenable: false,
    skipTaskbar: true, alwaysOnTop: true, hasShadow: false, enableLargerThanScreen: true, backgroundColor: '#000000',
    webPreferences: { preload: path.join(__dirname, 'snip-preload.cjs'), contextIsolation: true, sandbox: true },
  })
  snipWin.setAlwaysOnTop(true, 'screen-saver')
  snipWin.setMenu(null)
  snipWin.loadFile(path.join(__dirname, 'snip.html'))
  snipWin.once('ready-to-show', () => { snipWin.setBounds(b); snipWin.show(); snipWin.focus() })
  snipWin.on('blur', () => { /* keep it simple: stay until Esc / a grab */ })
  snipWin.on('closed', () => { snipWin = null; snipShot = null })
}

function deliverSnip(payload) {
  if (!win || win.isDestroyed()) { pendingSnip = payload; createWindow(); return }
  if (win.isMinimized()) win.restore()
  win.show(); win.focus()
  if (!rendererReady) { pendingSnip = payload; return }
  win.webContents.send('screen-snip', payload)
}

ipcMain.handle('snip-get-shot', () => snipShot ? 'data:image/jpeg;base64,' + snipShot.toJPEG(88).toString('base64') : null)
ipcMain.on('snip-done', (_e, r) => {
  if (!snipShot || !r) return
  const size = snipShot.getSize()
  const kx = size.width / r.vw, ky = size.height / r.vh
  const rect = { x: Math.max(0, Math.round(r.x * kx)), y: Math.max(0, Math.round(r.y * ky)), width: Math.max(1, Math.round(r.w * kx)), height: Math.max(1, Math.round(r.h * ky)) }
  rect.width = Math.min(rect.width, size.width - rect.x); rect.height = Math.min(rect.height, size.height - rect.y)
  const crop = snipShot.crop(rect)
  snipWin?.close()
  deliverSnip({ image: crop.toDataURL() })
})
ipcMain.on('snip-cancel', () => { snipWin?.close(); if (snipHidSelf) win?.restore() })
ipcMain.handle('screen-snip', () => startScreenSnip({ hideSelf: true }))
ipcMain.handle('set-snip-hotkey', (_e, on) => {
  try {
    if (globalShortcut.isRegistered(SNIP_HOTKEY)) globalShortcut.unregister(SNIP_HOTKEY)
    if (!on) return true
    return globalShortcut.register(SNIP_HOTKEY, () => startScreenSnip({ hideSelf: false }))
  } catch (e) { console.error(e); return false }
})
