// Tradermath Course: live simulators inside workbook PDFs.
// A workbook carries a small attachment, tm-sims.json, listing each simulator box: page, position, type and the
// settings shown in the course recording. When such a PDF opens, every box gets a "▶ Run live" button; the panel
// rebuilds the simulator with working controls. PDFs without the attachment are untouched.
import { SIMS } from './catalog.js'
import { EXPLAIN } from './explain.js'
import { renderMarkdown } from '../ui/dom.js'
import { chat } from '../ai/client.js'
import { uiLang, t as tr } from '../i18n.js'
import { parseNum } from '../numparse.js'
import { layer } from '../ui/layers.js'
import './sims.css'

export async function loadManifest(pdf) {
  try {
    const att = await pdf.getAttachments()
    if (!att) return null
    for (const [id, a] of Object.entries(att instanceof Map ? Object.fromEntries(att) : att)) {
      if ((a.filename || a.rawFilename || id) !== 'tm-sims.json') continue
      const bytes = a.content || (pdf.getAttachmentContent ? await pdf.getAttachmentContent(id) : null)
      if (!bytes) return null
      const m = JSON.parse(new TextDecoder().decode(bytes))
      return m && Array.isArray(m.sims) ? m : null
    }
  } catch (e) { console.warn('tm-sims', e) }
  return null
}

// pages: [{ el }] in page order (the PDF viewer's page boxes)
export function attachButtons(pages, manifest) {
  let n = 0
  for (const s of manifest.sims) {
    const page = pages[s.page - 1]
    if (!page || !SIMS[s.type]) continue
    const b = document.createElement('button')
    b.className = 'tm-run'
    b.type = 'button'
    b.title = s.title || 'Run the simulator'
    b.innerHTML = '<span class="tm-run-tri">▶</span> Run live'
    b.style.right = (100 * (s.pw - s.xr) / s.pw).toFixed(3) + '%'
    b.style.top = (100 * s.yt / s.ph).toFixed(3) + '%'
    b.addEventListener('pointerdown', e => e.stopPropagation())
    b.addEventListener('click', e => { e.stopPropagation(); e.preventDefault(); openSim(s, manifest) })
    page.el.append(b)
    n++
  }
  return n
}

let current = null
const h = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e }

export function openSim(s, manifest) {
  current?.close()
  const def = SIMS[s.type]
  const init = { ...s.params }
  let p = { ...init }
  const root = h('div', 'tm-sim')
  const panel = h('div', 'tm-sim-panel')
  const head = h('div', 'tm-sim-head')
  const title = h('div', 'tm-sim-title')
  title.append(h('div', 'tm-sim-kicker', [s.workbook || manifest.workbook, s.lesson ? 'Lesson ' + s.lesson : ''].filter(Boolean).join(' · ')), h('div', 'tm-sim-name', s.title || s.type))
  const reset = h('button', 'tm-sim-btn', 'Reset to the recording')
  const THEMES = [['', 'Tradermath'], ['tt-dark', 'TT Dark'], ['tt-oled', 'TT OLED'], ['tt-light', 'TT Light'], ['tt-hybrid', 'TT Hybrid']]
  const themeSel = h('select', 'tm-theme'); themeSel.title = 'Panel theme'
  for (const [k, t] of THEMES) { const o = h('option', null, t); o.value = k; themeSel.append(o) }
  let saved = ''; try { saved = localStorage.getItem('tm-sim-theme') || '' } catch {}
  if (!THEMES.some(([k]) => k === saved)) saved = ''
  themeSel.value = saved
  const applyTheme = () => { panel.className = 'tm-sim-panel' + (themeSel.value ? ' ' + themeSel.value : ''); try { localStorage.setItem('tm-sim-theme', themeSel.value) } catch {} }
  themeSel.onchange = applyTheme
  const close = h('button', 'tm-sim-btn tm-sim-x', '✕')
  close.title = 'Close (Esc)'
  // 8.14: the lesson name has the first row to itself; the choices sit on the second row
  const sel = lessonSelect(s, manifest)
  const row1 = h('div', 'tm-sim-row1'), row2 = h('div', 'tm-sim-row2')
  row1.append(title, close); row2.append(...[sel, themeSel, reset].filter(Boolean))
  head.append(row1, row2)
  applyTheme()
  const body = h('div', 'tm-sim-body')
  const controls = h('div', 'tm-sim-controls')
  const chart = h('div', 'tm-sim-chart')
  const readouts = h('div', 'tm-sim-readouts')
  const note = h('div', 'tm-sim-note')
  const explain = h('div', 'tm-exp')
  const foot = h('div', 'tm-sim-foot', s.foot || 'Opens at the settings shown in the course recording. Every number is recomputed live.')
  const tutor = buildTutor(() => describe(), s)
  body.append(controls, readouts, chart, note, explain, tutor.el, foot)
  panel.append(head, body)
  root.append(panel)

  const inputs = []
  const build = () => {
    controls.replaceChildren()
    inputs.length = 0
    for (const c of def.controls) {
      if (!(c.key in p)) continue
      const row = h('div', 'tm-ctl')
      const lab = h('label', 'tm-ctl-lab', (s.labels?.[c.key]) || c.label)
      row.append(lab)
      if (c.options) {
        const seg = h('div', 'tm-seg')
        for (const [v, t] of c.options) {
          const b = h('button', 'tm-seg-b' + (String(p[c.key]) === String(v) ? ' on' : ''), t)
          b.type = 'button'
          b.onclick = () => { p[c.key] = v; [...seg.children].forEach(x => x.classList.toggle('on', x === b)); update() }
          seg.append(b)
        }
        row.append(seg)
        inputs.push({ c, set: () => [...seg.children].forEach((x, i) => x.classList.toggle('on', String(c.options[i][0]) === String(p[c.key]))) })
      } else {
        const min = Math.min(c.min, p[c.key]), max = Math.max(c.max, p[c.key])
        // one number in memory (p[c.key]); the slider, the box, the chart and the formula all read it. Rounding is display only.
        const rng = h('input', 'tm-range'); Object.assign(rng, { type: 'range', min, max, step: c.step, value: p[c.key] }); rng.setAttribute('aria-label', (s.labels?.[c.key]) || c.label)
        const box = h('input', 'tm-num'); Object.assign(box, { type: 'text', inputMode: 'decimal', autocomplete: 'off' }); box.setAttribute('aria-label', (s.labels?.[c.key]) || c.label)
        const unit = h('span', 'tm-unit', c.unit || ''), err = h('div', 'tm-err'); err.hidden = true; err.setAttribute('role', 'alert')
        const shown = v => { const d = String(c.step).split('.')[1]?.length || 0; return String(+(+v).toFixed(Math.max(d, 4))) }
        const say = m => { err.textContent = m || ''; err.hidden = !m; box.classList.toggle('bad', !!m); box.setAttribute('aria-invalid', String(!!m)) }
        const paint = () => { const v = p[c.key]; if (v > +rng.max) rng.max = v; if (v < +rng.min) rng.min = v; rng.value = v; if (document.activeElement !== box) box.value = shown(v) }
        rng.oninput = () => { p[c.key] = +rng.value; say(''); box.value = shown(p[c.key]); update() }
        const take = () => { // 4000 · 4,5 · 0.25 · −1 — an empty or wrong entry keeps the last good number and says so
          const raw = box.value, r = parseNum(raw)
          if (r.value !== undefined && c.unit === '%' && /%|bp|baz/i.test(raw)) r.value = +(r.value * 100).toPrecision(12) // “4%” and “400 bp” typed in a % box both mean 4
          if (r.value === undefined) return say(r.error || tr('Type a number — the last value is still in use'))
          if (c.min >= 0 && r.value < 0) return say(tr('This cannot be negative — the last value is still in use'))
          if (c.key === 'S' && r.value <= 0) return say(tr('The price must be above zero — the last value is still in use'))
          say(''); p[c.key] = r.value; paint(); update()
        }
        box.oninput = take
        box.onblur = () => { if (!box.classList.contains('bad')) box.value = shown(p[c.key]) }
        box.onkeydown = e => { e.stopPropagation(); if (e.key === 'Enter') { take(); if (!box.classList.contains('bad')) box.value = shown(p[c.key]) } }
        const line = h('div', 'tm-ctl-line'); line.append(rng, box, unit)
        row.append(line, err); box.value = shown(p[c.key])
        inputs.push({ c, set: () => { say(''); paint(); box.value = shown(p[c.key]) } })
      }
      controls.append(row)
    }
  }
  let last = {}
  // what the AI tutor is told: the simulator, every control's current value, and every readout
  const describe = () => {
    const ctl = def.controls.filter(c => c.key in p).map(c => {
      const lab = (s.labels?.[c.key]) || c.label
      const v = c.options ? (c.options.find(o => String(o[0]) === String(p[c.key]))?.[1] ?? p[c.key]) : p[c.key]
      return `- ${lab}: ${v}${c.unit ? ' ' + c.unit : ''}`
    })
    const ro = (last.readouts || []).map(([k, v]) => `- ${k}: ${v}`)
    const ex = EXPLAIN[s.type]?.(p)
    return [`Simulator: ${s.title || s.type} (${s.workbook || manifest.workbook}${s.lesson ? ', lesson ' + s.lesson : ''})`,
      'Controls now:', ...ctl, 'Readouts now:', ...ro, last.note ? 'Panel note: ' + last.note : '',
      ex ? 'Idea: ' + ex.idea.replace(/\*\*/g, '') : '', p.mode === 'lin' ? 'Carry convention: linear, F = S(1 + cT).' : ''].filter(Boolean).join('\n')
  }
  const renderExplain = () => {
    const ex = EXPLAIN[s.type]?.(p)
    if (!ex) { explain.style.display = 'none'; return }
    explain.style.display = ''
    const sec = (t, html) => { const d = h('div', 'tm-exp-sec'); d.append(h('div', 'tm-exp-h', t)); const b = h('div', 'tm-exp-b md'); b.innerHTML = html; d.append(b); return d }
    const parts = [sec('The idea', renderMarkdown(ex.idea))]
    if (ex.formula) parts.push(sec('Formula', renderMarkdown(ex.formula)))
    if (ex.read?.length) parts.push(sec('What the numbers say now', renderMarkdown(ex.read.map(x => '- ' + x).join('\n'))))
    const tries = (ex.tries || []).map(([label, set]) => [label, Object.fromEntries(Object.entries(set).filter(([k]) => k in p))]).filter(([, set]) => Object.keys(set).length)
    if (tries.length) {
      const d = h('div', 'tm-exp-sec'); d.append(h('div', 'tm-exp-h', 'Try this'))
      const row = h('div', 'tm-try')
      for (const [label, set] of tries) {
        const b = h('button', 'tm-try-b', '▶ ' + label); b.type = 'button'
        b.onclick = () => {
          for (const [k, v] of Object.entries(set)) {
            const c = def.controls.find(x => x.key === k)
            if (c && !c.options) { const st = c.step || 0.01; const lo = Math.min(c.min, init[k] ?? c.min), hi = Math.max(c.max, init[k] ?? c.max); p[k] = Math.min(hi, Math.max(lo, Math.round(v / st) * st)); p[k] = +p[k].toFixed(6) } else p[k] = v
          }
          build(); update()
        }
        row.append(b)
      }
      d.append(row); parts.push(d)
    }
    if (ex.interview) parts.push(sec('In the interview', renderMarkdown(ex.interview)))
    explain.replaceChildren(...parts)
  }
  const update = () => {
    let out
    try { out = def.compute(p) } catch (e) { out = { readouts: [['Error', String(e.message || e)]] } }
    last = out
    readouts.replaceChildren(...(out.readouts || []).map(([k, v]) => { const d = h('div', 'tm-ro'); d.append(h('div', 'tm-ro-k', k), h('div', 'tm-ro-v', v)); return d }))
    chart.innerHTML = out.chart || ''
    chart.style.display = out.chart ? '' : 'none'
    note.textContent = out.note || ''
    renderExplain()
  }
  reset.onclick = () => { p = { ...init }; build(); update() }
  // 8.14: with enough room the simulator is a column beside the book (nothing covered, nothing dimmed, both scroll on
  // their own). On a phone it is a full-screen sheet.
  const place = () => {
    const body = document.querySelector('.reader-body'), dock = !!body && innerWidth >= 860
    root.classList.toggle('dock', dock); root.classList.toggle('tm-full', !dock)
    const host = dock ? body : document.body
    if (root.parentNode !== host) host.append(root)
    const r = window.marginalia?.reader
    if (dock && r?.el?.classList.contains('panel-open') && body.clientWidth - r.panel.offsetWidth - root.offsetWidth < 420) { r.closePanel(); reopen = true } // no room for three columns: the side panel comes back when you close this
    r?.applyPanel?.()
  }
  let reopen = false
  const onKey = e => { if (e.key === 'Escape' && !e.defaultPrevented && root.classList.contains('dock') && root.contains(document.activeElement)) { e.preventDefault(); api.close() } }
  const opener = document.activeElement
  const api = {
    root,
    close() {
      tutor.stop(); root.remove(); document.removeEventListener('keydown', onKey); removeEventListener('resize', place); if (current === api) current = null
      const r = window.marginalia?.reader
      r?.applyPanel?.(); if (reopen && r?.panelName) r.openPanel(r.panelName)
      if (opener?.isConnected && opener !== document.body) opener.focus?.({ preventScroll: true })
    },
  }
  close.onclick = () => api.close()
  root.addEventListener('pointerdown', e => { if (e.target === root && root.classList.contains('tm-full')) api.close() })
  document.addEventListener('keydown', onKey); addEventListener('resize', place)
  layer(root, () => api.close(), opener)
  build(); update()
  document.body.append(root)
  place()
  current = api
  return api
}

/** Every simulator of this workbook, by lesson — switch without going back to the page. */
function lessonSelect(s, manifest) {
  const all = (manifest?.sims || []).filter(x => SIMS[x.type] && (!s.workbook || !x.workbook || x.workbook === s.workbook))
  if (all.length < 2) return null
  const el = h('select', 'tm-theme tm-lesson'); el.title = 'Lesson'; el.setAttribute('aria-label', 'Lesson')
  all.forEach((x, i) => { const o = h('option', null, `${x.lesson ? x.lesson + ' · ' : ''}${x.title || x.type}`); o.value = i; if (x === s || (x.id && x.id === s.id)) o.selected = true; el.append(o) })
  el.onchange = () => openSim(all[+el.value], manifest)
  return el
}

// ───────────────────────── AI tutor in the simulator panel ─────────────────────────
// One-click prompts and a free chat. Every message carries the simulator's live state, so the tutor always talks
// about the numbers on screen. Uses the app's own AI key and provider (Settings → AI).
const PRESETS = [
  ['Explain this setup', 'Explain what this simulator shows at the current settings, step by step, the way a good tutor would. Use the actual numbers on screen.'],
  ['Walk through the numbers', 'Walk me through every readout at the current settings, showing each calculation with the actual numbers (LaTeX maths).'],
  ['What should I try?', 'Suggest three experiments on the controls, with exact values to set, and say what I should expect to see in each and why.'],
  ['Interview question', 'Ask me one realistic trading-interview question based on this simulator at its current settings. Do not give the answer until I reply; then grade my answer.'],
  ['Quiz me', 'Give me a short three-question numerical quiz on this simulator at its current settings. Wait for my answers before giving solutions.'],
  ['Intuition', 'Give me the intuition behind this simulator in plain words: why the numbers move the way they do when I change each control.'],
]

function buildTutor(getState, s) {
  const el = h('div', 'tm-ai')
  const top = h('div', 'tm-ai-top')
  top.append(h('div', 'tm-exp-h', 'AI tutor'))
  let lang = uiLang() === 'tr' ? 'tr' : 'en'
  const langSeg = h('div', 'tm-ai-lang')
  for (const [k, t] of [['en', 'EN'], ['tr', 'TR']]) {
    const b = h('button', 'tm-ai-lang-b' + (k === lang ? ' on' : ''), t); b.type = 'button'
    b.onclick = () => { lang = k; [...langSeg.children].forEach(x => x.classList.toggle('on', x === b)) }
    langSeg.append(b)
  }
  const clear = h('button', 'tm-ai-clear', 'Clear'); clear.type = 'button'
  top.append(langSeg, clear)
  const presets = h('div', 'tm-try')
  const log = h('div', 'tm-ai-log')
  const form = h('form', 'tm-ai-form')
  const input = h('textarea', 'tm-ai-in'); input.rows = 2; input.placeholder = 'Ask about this simulator… (Enter to send, Shift+Enter for a new line)'
  const send = h('button', 'tm-ai-send', 'Send'); send.type = 'submit'
  form.append(input, send)
  el.append(top, presets, log, form)

  const history = []
  let ctrl = null
  const stop = () => { ctrl?.abort(); ctrl = null }
  const bubble = (role, text) => {
    const b = h('div', 'tm-ai-msg ' + role)
    const body = h('div', 'md'); body.innerHTML = role === 'user' ? '' : renderMarkdown(text || '…')
    if (role === 'user') body.textContent = text
    b.append(body); log.append(b); b.scrollIntoView({ block: 'nearest' })
    return body
  }
  const ask = async (shown, prompt) => {
    if (ctrl) return
    const q = prompt || shown
    bubble('user', shown)
    const content = `[Current simulator state]\n${getState()}\n\n[Request]\n${q}`
    history.push({ role: 'user', content })
    const out = bubble('assistant', '')
    ctrl = new AbortController(); send.textContent = 'Stop'
    const system = 'You are a sharp, friendly trading-interview tutor inside the Marginalia Trader app. The user is working a live simulator from a Tradermath trainer; each message includes its exact current state. ' +
      'Base every answer on those numbers, be concrete and concise, show calculations with LaTeX maths in $...$ or $$...$$, and never invent controls the simulator does not have. ' +
      (lang === 'tr' ? 'Answer in natural, fluent Turkish; keep standard finance terms (basis, carry, delta, gamma…) in English where Turkish traders use them.' : 'Answer in English.')
    try {
      const text = await chat(history.slice(-12), { system, maxTokens: 1500, signal: ctrl.signal, onDelta: t => { out.innerHTML = renderMarkdown(t); log.scrollTop = log.scrollHeight } })
      out.innerHTML = renderMarkdown(text)
      history.push({ role: 'assistant', content: text })
    } catch (e) {
      history.pop()
      out.innerHTML = ''
      out.append(h('span', 'tm-ai-err', ctrl?.signal.aborted ? 'Stopped.' : String(e.message || e)))
    } finally { ctrl = null; send.textContent = 'Send' }
  }
  for (const [label, prompt] of PRESETS) {
    const b = h('button', 'tm-try-b tm-ai-p', label); b.type = 'button'
    b.onclick = () => ask(label, prompt)
    presets.append(b)
  }
  form.onsubmit = e => { e.preventDefault(); if (ctrl) return stop(); const t = input.value.trim(); if (!t) return; input.value = ''; ask(t) }
  input.addEventListener('keydown', e => { e.stopPropagation(); if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); form.requestSubmit() } })
  clear.onclick = () => { stop(); history.length = 0; log.replaceChildren() }
  return { el, stop }
}
