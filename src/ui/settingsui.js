// Settings modal
import { h, modal, toast, icon } from './dom.js'
import { settings, MODELS, LANGUAGES, THEMES } from '../settings.js'
import { keyCard } from './keysetup.js'
import { db } from '../db.js'
import { saveTextFile } from '../platform.js'
import { uiLang, setUiLang } from '../i18n.js'
import { TRANSLATE_PAIRS } from '../settings.js'
import { ONENOTE } from '../edition.js'

export function openSettings(tab = 'ai', shell) {
  const field = (label, ctrl, hint) => h('label', { class: 'field' }, h('span', { class: 'field-label' }, label), ctrl, hint ? h('span', { class: 'muted small' }, hint) : null)
  const input = (key, attrs = {}) => h('input', { class: 'input', value: settings[key] ?? '', oninput: e => { settings[key] = e.target.value.trim() }, ...attrs })
  const check = (key, label) => h('label', { class: 'check' }, h('input', { type: 'checkbox', checked: !!settings[key], onchange: e => { settings[key] = e.target.checked } }), h('span', {}, label))
  const select = (key, opts) => h('select', { class: 'input', onchange: e => { settings[key] = e.target.value } },
    opts.map(o => Array.isArray(o) ? h('option', { value: o[0], selected: settings[key] === o[0] }, o[1]) : h('option', { value: o, selected: settings[key] === o }, o)))
  const modelPick = key => {
    const list = MODELS[settings.provider] || []
    return h('div', {}, input(key, { list: 'dl-' + key, placeholder: list[0] }), h('datalist', { id: 'dl-' + key }, list.map(m => h('option', { value: m }))))
  }
  const body = h('div', { class: 'settings' })
  const tabs = h('div', { class: 'seg' })
  const content = h('div', { class: 'settings-content' })
  body.append(tabs, content)
  const draw = t => {
    tab = t
    tabs.replaceChildren(...[['lang', 'Languages'], ['ai', 'AI'], ...(ONENOTE ? [['onenote', 'OneNote']] : []), ['capture', 'Capture'], ['reading', 'Reading'], ['data', 'Backup & sync'], ['about', 'About']].map(([k, l]) => h('button', { class: 'seg-btn' + (k === t ? ' on' : ''), onclick: () => draw(k) }, l)))
    if (t === 'lang') {
      // 8.4: three different languages, each with its own name
      content.replaceChildren(
        h('div', { class: 'lang-card' },
          h('span', { class: 'field-label' }, 'App language'),
          h('div', { class: 'seg' }, [['en', 'English'], ['tr', 'Türkçe']].map(([k, l]) => h('button', { class: 'seg-btn' + (uiLang() === k ? ' on' : ''), onclick: () => setUiLang(k) }, l))),
          h('span', { class: 'muted small' }, 'Menus, buttons and messages.')),
        field('AI answer language', select('answerLanguage', ['Auto', ...LANGUAGES]), 'The language AI answers are written in. Auto = the language of the app.'),
        field('Translation target language', select('targetLanguage', LANGUAGES), 'Used by live page translation and the AI panel’s Translate tool. Translating an AI answer uses the TR button on the answer.'),
        field('Whole documents & Turkish PDF', select('docTarget', LANGUAGES.filter(l => ['Turkish', 'English', 'French', 'Italian', 'Spanish', 'German'].includes(l))), 'Translate menu in the reader: this page, the whole article or book, or a translated PDF with the same layout. Turkish keeps technical terms’ originals in parentheses.'),
        field('Quick translation (selection menu)', h('select', { class: 'input', onchange: e => { settings.translatePair = e.target.value } }, TRANSLATE_PAIRS.map(p => h('option', { value: p.join('>'), selected: settings.translatePair === p.join('>') }, `${p[0]} → ${p[1]}`))), 'The language pair offered first when you select text and tap Translate.'))
    } else if (t === 'onenote') {
      import('../onenote/graph.js').then(G => {
        const acc = G.account(), tg = settings.onenoteTarget
        content.replaceChildren(
          h('div', { class: 'lang-card' }, h('span', { class: 'field-label' }, 'Account'),
            h('span', {}, G.signedIn() ? `Connected${acc?.email ? ' — ' + acc.email : ''}` : 'Not connected'),
            G.signedIn() ? h('button', { class: 'btn small', onclick: async () => (await import('../onenote/view.js')).testDialog() }, 'Test connection') : null,
            G.signedIn() ? h('button', { class: 'btn small', onclick: () => { G.signOut(); draw('onenote') } }, 'Sign out')
              : h('button', { class: 'btn small primary', onclick: async () => { const { loginDialog } = await import('../onenote/send.js'); await loginDialog(); draw('onenote') } }, 'Sign in')),
          field('Application (client) ID', input('onenoteClientId', { placeholder: '00000000-0000-0000-0000-000000000000' }), 'From your Entra app registration (public client flows on; delegated Notes.ReadWrite, User.Read, offline_access).'),
          field('Tenant', input('onenoteTenant', { placeholder: 'common' }), '“common” works for personal and work accounts; or your organisation’s tenant ID.'),
          field('Pages go to', h('div', { class: 'row' }, h('span', {}, tg ? `${tg.notebookName} › ${tg.sectionName}` : 'not chosen'), h('button', { class: 'btn small', onclick: async () => { const { pickTarget } = await import('../onenote/send.js'); await pickTarget(); draw('onenote') } }, 'Choose'))),
          check('onenoteAuto', 'Every new highlight goes to OneNote automatically (to its chapter’s page when the book has a chapter notebook, otherwise one page per book)'),
          field('Notes kept in step with OneNote', select('onenoteNotesSync', [['linked', 'Only notes I link (the “Sync with OneNote” button)'], ['all', 'Every note of books that have a chapter notebook']]), 'Edits on either side reach the other; if both changed, both versions are kept.'),
          field('Equations in OneNote', select('onenoteMath', [['image', 'Sharp pictures (look exactly right)'], ['latex', 'LaTeX text ($…$)']]), 'Pages Marginalia writes directly carry equations as pictures — Microsoft’s OneNote connection does not document a way to create equations. For equations you can edit, use “Copy with editable equations” in the Insert window and paste with Ctrl+V.'))
      })
    } else if (t === 'capture') {
      content.replaceChildren(
        h('div', { class: 'field-label' }, 'Area grab'),
        check('snipHold', 'Press and hold on the page, then drag, to grab an area'),
        field('After grabbing an area', select('grabOpens', [['panel', 'Open the side AI panel (Topic) — nothing covers the page'], ['popup', 'Show the small menu on the page']]), 'On phones the small menu is always used.'),
        field('Long-press on a touch screen', select('touchHold', [['grab', 'Grab an area — hold, then stretch a box with your finger'], ['select', 'Select text (the phone’s usual selection)']]), 'With “Grab an area”, a long-press without moving still selects the word under your finger.'),
        field('Grab shape', select('snipShape', [['box', 'Box (best for formulas)'], ['free', 'Free-hand loop (like the lasso)']])),
        check('snipAutoCopy', 'Image → Text: copy the result for OneNote automatically'),
        field('Copy for OneNote / Word', h('div', { class: 'row' },
          h('span', { class: 'small muted' }, 'Equations'), select('oneNoteMode', [['mathml', 'Real equations'], ['latex', 'LaTeX text'], ['picture', 'As a picture']]),
          h('span', { class: 'small muted' }, 'Headings'), select('oneNoteHeadings', [['large', 'Large'], ['medium', 'Medium (one step smaller)'], ['small', 'Small'], ['text', 'Text size, bold']]),
          h('span', { class: 'small muted' }, 'Line spacing'), select('answerSpacing', [['airy', 'Airy (default)'], ['compact', 'Compact (single line)']]),
          h('span', { class: 'small muted' }, 'Heading font'), select('oneNoteHeadingFont', [['', 'OneNote default'], ['Calibri', 'Calibri'], ['Calibri Light', 'Calibri Light'], ['Aptos', 'Aptos'], ['Segoe UI', 'Segoe UI'], ['Segoe UI Semibold', 'Segoe UI Semibold'], ['Arial', 'Arial'], ['Cambria', 'Cambria'], ['Georgia', 'Georgia'], ['Times New Roman', 'Times New Roman'], ['Garamond', 'Garamond']])),
          'Tables are pasted with borders and a shaded header row. Also in the ▾ next to every “Copy for OneNote”.'),
        field('After a grab, automatically', select('snipAutoRun', [['none', 'Just show the tools'], ['img2text', 'Image → Text'], ['purpose', 'What is this?'], ['explain', 'Explain']])),
        window.marginaliaDesktop?.setSnipHotkey ? check('snipHotkey', 'Ctrl+Shift+Space grabs any area of the screen (other apps too)') : null)
    } else if (t === 'ai') {
      content.replaceChildren(
        keyCard({ onDone: () => {} }),
        settings.provider === 'openai' ? field('Base URL', input('baseUrl', { placeholder: 'https://api.openai.com/v1' })) : null,
        h('details', { class: 'adv' }, h('summary', {}, 'Models & behaviour'),
          field('Main model', modelPick('model'), 'Summaries, Q&A, arguments, graph analysis, OCR.'),
          field('Fast model', modelPick('fastModel'), 'Quick define / translate popups, live translation, whole-book pre-reading.')),
        check('cacheAI', 'Remember AI results (instant & free when you ask again)'),
        h('p', { class: 'muted small' }, 'Reading, highlights, notes, search inside books and Formula Lab work without an AI provider.'),
        settings.provider === 'anthropic' ? check('webSearch', 'Allow web search for “Research” (if enabled on your Anthropic account)') : null,
        h('button', { class: 'btn', onclick: async () => {
          const d = await (await import('idb')).openDB('marginalia', 2)
          const keys = await d.getAllKeys('aicache')
          const tx = d.transaction('aicache', 'readwrite')
          for (const k of keys) if (/:act:|:tr:|:digest|:chunks/.test(String(k))) tx.store.delete(k)
          await tx.done; toast('Saved AI results cleared')
        } }, 'Clear saved AI results'))
    } else if (t === 'reading') {
      content.replaceChildren(
        field('Theme', select('theme', Object.entries(THEMES).map(([k, v]) => [k, v.name]))),
        check('saveWords', 'Vocabulary: save every word I define automatically (off = a Save button appears)'),
        field('Around the page', select('backdrop', [['dark', 'Dark grey (page stands out like paper)'], ['white', 'White'], ['theme', 'Same as page']])),
        check('animated', 'Page-turn animation'),
        check('justify', 'Justify text'),
        check('hyphenate', 'Hyphenation'),
        h('p', { class: 'muted small' }, 'Font, size, spacing, margins, warm light and dimming are in the “Aa” menu while reading. Press Ctrl+K anywhere for the command palette, ? for shortcuts.'))
    } else if (t === 'data') {
      const fileIn = h('input', { type: 'file', accept: '.json,application/json', hidden: true, onchange: async e => {
        const f = e.target.files[0]; if (!f) return
        try {
          const data = JSON.parse(await f.text())
          let n = 0
          for (const q of data.quotes || []) { await db.putQuote(q); n++ }
          for (const x of data.notes || []) { await db.putNote(x); n++ }
          for (const x of data.bookmarks || []) { await db.putBookmark(x); n++ }
          for (const x of data.words || []) { await db.putWord(x); n++ }
          for (const b of data.books || []) { const ex = await db.book(b.id); if (ex) await db.patchBook(b.id, { progress: b.progress, location: b.location, status: b.status }) }
          toast(`Imported ${n} items`)
        } catch (err) { toast('Could not import: ' + err.message) }
      } })
      const syncBox = h('div', { class: 'sync-card' })
      const drawSync = async () => {
        const S = await import('../sync.js')
        const desk = !!window.marginaliaDesktop?.sync
        const syncIn = h('input', { type: 'file', accept: '.json,application/json', hidden: true, onchange: async e => {
          const f = e.target.files[0]; if (!f) return
          try { const r = await S.mergeSnapshot(JSON.parse(await f.text())); toast(`Synced: ${r.added} new, ${r.updated} updated, ${r.deleted} removed${r.books ? `, ${r.books} books` : ''}`) } catch (err) { toast(err.message) }
          e.target.value = ''
        } })
        const last = S.lastSync()
        syncBox.replaceChildren(
          h('h3', {}, icon('refresh', 16), ' Sync PC ↔ phone'),
          h('p', { class: 'muted small' }, 'Highlights, notes, bookmarks, flashcards, vocabulary, reading positions and stats travel in one file: Marginalia-sync.json. Books are matched by file name — add the same book file on each device.'),
          desk ? h('div', { class: 'col' },
            h('div', { class: 'row' },
              h('button', { class: 'btn', onclick: async () => { const f = await window.marginaliaDesktop.sync.pick(); if (f) { localStorage.setItem('marginalia.syncFolder', f); drawSync(); S.syncNow().then(r => r && toast('Synced ✓')).catch(e => toast(e.message)) } } }, icon('upload', 15), S.syncFolder() ? ' Change folder' : ' Choose sync folder…'),
              S.syncFolder() ? h('button', { class: 'btn primary', onclick: async () => { try { const r = await S.syncNow(); toast(r ? `Synced ✓ ${r.added} new, ${r.updated} updated` : 'Choose a folder first'); drawSync() } catch (e) { toast(e.message) } } }, icon('refresh', 15), ' Sync now') : null),
            S.syncFolder() ? h('div', { class: 'muted small no-i18n' }, `📁 ${S.syncFolder()}${last ? ` · last sync ${new Date(last).toLocaleString()}` : ''}`) : h('div', { class: 'muted small' }, 'Pick your Google Drive (or OneDrive / Dropbox) folder on this PC. Then it syncs automatically every few minutes.'))
            : null,
          h('div', { class: 'row' },
            h('button', { class: 'btn' + (desk ? '' : ' primary'), onclick: () => syncIn.click() }, icon('upload', 15), ' Import sync file'),
            h('button', { class: 'btn', onclick: async () => saveTextFile('Marginalia-sync.json', JSON.stringify(await S.buildSnapshot()), 'application/json') }, icon('download', 15), ' Export sync file'), syncIn),
          desk ? null : h('p', { class: 'muted small' }, 'On the phone: Import sync file → pick Marginalia-sync.json from Google Drive. After reading, Export sync file → Share → Drive (same folder). The PC picks up every Marginalia-sync file in that folder.'))
      }
      drawSync()
      const bkBox = h('div', { class: 'sync-card backup-card' })
      const drawBackups = async () => {
        const B = await import('../backup.js')
        const list = await B.listBackups()
        const last = +(localStorage.getItem('marginalia.lastBackup') || 0)
        const restore = async data => {
          const c = data.counts || {}
          const m = modal({ title: 'Restore backup', body: h('div', { class: 'col' },
            h('p', {}, `Backup from ${new Date(data.at).toLocaleString()} (Marginalia ${data.appVersion || '?'}) — ${c.books ?? data.books?.length ?? 0} books, ${c.quotes ?? 0} highlights, ${c.notes ?? 0} notes, ${c.cards ?? 0} cards${data.withFiles ? ', with book files' : ''}.`),
            h('p', { class: 'muted small' }, 'Merge (recommended) adds what is missing and only takes a record when the backup copy is newer — nothing on this device is deleted. Replace overwrites matching records with the backup copy (a safety backup of the current state is made first).')),
            actions: [{ label: 'Cancel' },
              { label: 'Replace', onclick: async () => { try { const r = await B.restoreBackup(data, { mode: 'replace' }); toast(`Restored: ${r.books} books, ${r.records} records, ${r.files} files`); setTimeout(() => location.reload(), 900) } catch (e) { toast(e.message) } } },
              { label: 'Merge', primary: true, onclick: async () => { try { const r = await B.restoreBackup(data, { mode: 'merge' }); toast(`Merged: ${r.books} books, ${r.records} records, ${r.files} files`); setTimeout(() => location.reload(), 900) } catch (e) { toast(e.message) } } }] })
          return m
        }
        const pick = h('input', { type: 'file', accept: '.json,application/json', hidden: true, onchange: async e => {
          const f = e.target.files[0]; e.target.value = ''; if (!f) return
          try { const data = JSON.parse(await f.text()); if (data.kind === 'backup') restore(data); else legacyImport(data) } catch (err) { toast('Could not read this file: ' + err.message) }
        } })
        bkBox.replaceChildren(
          h('h3', {}, icon('shield', 16), ' Backup & restore'),
          h('p', { class: 'muted small' }, h('span', {}, 'Everything you made — highlights, notes, flashcards, vocabulary, bookmarks, reading positions, AI summaries, exams, shelves and settings (not your API key).'), ' ', h('span', {}, 'A backup is made automatically when Marginalia is updated and once a day'), ' ', h('span', {}, window.marginaliaDesktop?.backup ? '(the last 14 are kept on this PC).' : '(the last 3 are kept in the app — export one to Drive to be safe).')),
          h('div', { class: 'muted small' }, last ? `Last backup: ${new Date(last).toLocaleString()}` : 'No backup yet'),
          h('div', { class: 'muted small' }, window.marginaliaDesktop?.backup ? 'Automatic backups: daily and after every update, the last 14 kept in the backup folder.' : 'Automatic backups: daily and after every update. On the phone, books and highlights are also mirrored to the app’s own storage and restored if the app’s data is ever lost.'),
          h('div', { class: 'row wrap' },
            h('button', { class: 'btn primary', onclick: async e => { e.currentTarget.disabled = true; try { await B.writeBackup('manual'); toast('Backup saved ✓'); drawBackups() } catch (err) { toast(err.message) } } }, icon('shield', 15), ' Back up now'),
            h('button', { class: 'btn', onclick: () => B.exportBackup() }, icon('download', 15), ' Save reading data (no book files)…'),
            h('button', { class: 'btn', title: 'Includes the book files themselves — can be large', onclick: async e => { const b = e.currentTarget; b.disabled = true; try { await B.exportBackup({ files: true, onProgress: f => { b.textContent = ` Packing books ${Math.round(f * 100)}%` } }) } finally { b.disabled = false; b.textContent = ' Full backup incl. book files…' } } }, ' Full backup incl. book files…'),
            h('button', { class: 'btn', onclick: () => pick.click() }, icon('upload', 15), ' Restore from file…'), pick,
            window.marginaliaDesktop?.backup ? h('button', { class: 'btn', onclick: () => window.marginaliaDesktop.backup.open() }, icon('folder', 15), ' Open backup folder') : null),
          list.length ? h('div', { class: 'backup-list' }, list.slice(0, 8).map(x => h('div', { class: 'backup-row' },
            h('span', {}, new Date(x.at).toLocaleString()), h('span', { class: 'tag' }, x.kind.startsWith('auto') ? 'auto' : x.kind), h('span', { class: 'muted small' }, x.size ? B.fmtSize(x.size) : ''),
            h('div', { class: 'spacer' }), h('button', { class: 'mini-btn', onclick: async () => { try { restore(await B.readBackup(x.id)) } catch (e) { toast(e.message) } } }, 'Restore…')))) : null)
      }
      const legacyImport = async data => {
        let n = 0
        for (const q of data.quotes || []) { await db.putQuote(q); n++ }
        for (const x of data.notes || []) { await db.putNote(x); n++ }
        for (const x of data.bookmarks || []) { await db.putBookmark(x); n++ }
        for (const x of data.words || []) { await db.putWord(x); n++ }
        for (const b of data.books || []) { const ex = await db.book(b.id); if (ex) await db.patchBook(b.id, { progress: b.progress, location: b.location, status: b.status }) }
        toast(`Imported ${n} items`)
      }
      drawBackups()
      content.replaceChildren(bkBox, syncBox, fileIn)
    } else {
      const usage = h('span', { class: 'muted small' }, '…')
      navigator.storage?.estimate?.().then(e => { usage.textContent = `${(e.usage / 1048576).toFixed(1)} MB used on this device` })
      content.replaceChildren(
        h('h3', {}, 'Marginalia 8.4'),
        h('p', {}, 'Your books, quotes, notes and vocabulary are stored locally on this device. Only the text or images you send to AI (a selection, page, section or book notes) go to the AI provider you configured.'),
        h('p', {}, 'Formats: PDF, EPUB, MOBI, AZW, AZW3 (KF8), FB2, FBZ, CBZ, DOCX, TXT, Markdown, HTML, and web articles (Substack and most blogs). DRM-protected Kindle/Adobe books cannot be opened by any third-party reader.'),
        usage)
    }
  }
  draw(tab)
  modal({ title: 'Settings', body, wide: true })
}
