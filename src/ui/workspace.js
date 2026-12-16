// Workspaces: save the current layout — the open book and its page, the side panel, and the floating
// windows (notes, AI conversations, formula lab, comparison, exam, podcast) with their positions — and
// restore it in one click. AI conversations come back as text you can keep asking about.
import { h, icon, toast, modal, prompt, confirmBox } from './dom.js'
import { openWindows } from './floatwin.js'
import { db, uid } from '../db.js'

const KEY = 'marginalia.workspaces'
export const workspaces = () => { try { return JSON.parse(localStorage.getItem(KEY) || '[]') } catch { return [] } }
const store = list => localStorage.setItem(KEY, JSON.stringify(list.slice(0, 40)))

/** Snapshot of the current state. */
export function captureWorkspace(shell, name) {
  const r = shell.reader?.book ? shell.reader : null
  const wins = openWindows().filter(w => w.isOpen() && !w.detached()).map(w => {
    const info = w.ws?.()
    return info ? { ...info, rect: w.rect(), pinned: w.pinned() } : null
  }).filter(Boolean)
  return {
    id: uid(), name, at: Date.now(),
    book: r ? { id: r.book.id, title: r.book.title, location: r.viewer?.location?.() || r.book.location || null } : null,
    panel: r && r.el?.classList.contains('panel-open') ? r.panelName : null,
    windows: wins,
  }
}

export async function saveWorkspace(shell) {
  const n = (await prompt('Save workspace as…', { placeholder: 'e.g. Derivatives research, Philosophy reading' }))?.trim()
  if (!n) return
  const list = workspaces().filter(w => w.name !== n)
  const ws = captureWorkspace(shell, n)
  list.unshift(ws); store(list)
  toast(`Workspace “${n}” saved — ${ws.book ? '1 book, ' : ''}${ws.windows.length} window${ws.windows.length === 1 ? '' : 's'}`)
}

export async function restoreWorkspace(shell, ws) {
  if (ws.book) {
    const b = await db.book(ws.book.id)
    if (!b) toast(`“${ws.book.title}” is not in the library on this device`)
    else {
      if (ws.book.location) await db.patchBook(b.id, { location: ws.book.location })
      await shell.openBook(b.id)
      if (ws.panel) shell.reader?.openPanel(ws.panel)
    }
  }
  const r = shell.reader?.book ? shell.reader : null
  for (const w of ws.windows || []) {
    try {
      let win = null
      if (w.type === 'note' && r) win = await r.floatNote(w.noteId)
      else if (w.type === 'chat') {
        const { openChatWindow } = await import('./chatwin.js')
        win = openChatWindow({ book: r?.book || null, text: w.text || '', source: w.source || '', meta: () => r?.aiMeta() || {}, onNote: r ? (md, l) => r.floatNote(null, { body: md, label: l }) : null,
          seed: w.transcript ? { title: w.title || 'Conversation', answer: w.transcript, question: 'Our conversation so far' } : null, tutor: w.tutor ? { level: w.tutor } : null }).win
      }
      else if (w.type === 'flab') win = await (await import('./formulalab.js')).openFormulaLab(w.opts || {})
      else if (w.type === 'compare') win = await (await import('./compare.js')).openCompare(shell, { ids: w.ids || [], question: '' })
      else if (w.type === 'exam' && r) win = (await import('./exam.js')).openExam(r)
      else if (w.type === 'podcast' && r) win = (await import('./podcast.js')).openPodcast(r)
      else if (w.type === 'reading' && r) win = r.openReadingWindow()?.win
      if (win?.moveTo && w.rect) win.moveTo(w.rect)
      if (win?.setPinned && w.pinned) win.setPinned(true)
    } catch (e) { console.warn('workspace window', w.type, e) }
  }
  toast(`Workspace “${ws.name}” restored`)
}

export function workspacesMenu(shell) {
  const list = workspaces()
  const m = modal({ title: 'Workspaces', body: h('div', { class: 'menu-list ws-list' },
    h('button', { class: 'menu-item', onclick: () => { m.close(); saveWorkspace(shell) } }, icon('plus', 16), 'Save the current layout as a workspace…'),
    list.length ? list.map(ws => h('div', { class: 'ws-row' },
      h('button', { class: 'menu-item rich', onclick: () => { m.close(); restoreWorkspace(shell, ws) } }, icon('layout', 17),
        h('span', { class: 'mi-text' }, h('span', { class: 'mi-label' }, ws.name), h('span', { class: 'mi-hint' }, `${ws.book ? ws.book.title + ' · ' : ''}${ws.windows.length} window${ws.windows.length === 1 ? '' : 's'} · ${new Date(ws.at).toLocaleDateString()}`))),
      h('button', { class: 'icon-btn small', title: 'Update with the current layout', onclick: () => { const all = workspaces(); const i = all.findIndex(x => x.id === ws.id); if (i >= 0) { all[i] = { ...captureWorkspace(shell, ws.name), id: ws.id }; store(all); toast('Workspace updated'); m.close() } } }, icon('refresh', 14)),
      h('button', { class: 'icon-btn small', title: 'Delete', onclick: async () => { if (await confirmBox(`Delete workspace “${ws.name}”?`, 'Books, notes and conversations are not deleted — only the saved layout.')) { store(workspaces().filter(x => x.id !== ws.id)); m.close(); workspacesMenu(shell) } } }, icon('trash', 14))))
      : h('p', { class: 'muted small' }, 'No workspace yet. Open a book, arrange your notes, AI windows and calculators, then save the layout — e.g. “Derivatives research”.')) })
}
