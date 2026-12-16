// Chapter podcast: the AI writes a short spoken episode about a chapter (one narrator, or two hosts in
// conversation) and the device reads it aloud — with a transcript that follows along. Scripts are cached.
import { h, icon, toast, renderMarkdown } from './dom.js'
import { floatWin } from './floatwin.js'
import { chat } from '../ai/client.js'
import { settings, hasKey } from '../settings.js'
import { db } from '../db.js'
import { sourceSelect, sourceText, fitText } from './sources.js'
import { speak, stopSpeaking, pickVoice, langTag, canSpeak, speakable } from './voice.js'
import { copyText } from './clip.js'

const WPM = 150

export function openPodcast(reader) {
  const body = h('div', { class: 'podcast' })
  let stopFlag = false
  const win = floatWin({ title: `Podcast — ${reader.book.title}`, iconName: 'podcast', body, cls: 'podcast-win', key: 'podcast', width: 620, height: 720, onClose: () => { stopFlag = true; stopSpeaking() } })
  win.ws = () => ({ type: 'podcast' })
  if (!canSpeak()) toast('This device has no text-to-speech voice — you can still read the script', 5000)
  const src = sourceSelect(reader, 'section')
  const mins = h('select', { class: 'mini-select' }, [3, 5, 10, 15].map(m => h('option', { value: m, selected: m === 5 }, `${m} minutes`)))
  const style = h('select', { class: 'mini-select' }, [['duo', 'Two hosts talking'], ['solo', 'One narrator'], ['lecture', 'Professor lecture'], ['story', 'Story-telling']].map(([v, l]) => h('option', { value: v }, l)))
  const focus = h('input', { class: 'input', placeholder: 'Focus (optional) — e.g. "the formulas", "for an exam", "the main argument"' })
  const out = h('div', { class: 'pod-out' })
  body.replaceChildren(
    h('div', { class: 'exam-hero' }, icon('podcast', 28), h('div', {}, h('h2', {}, 'Chapter podcast'), h('div', { class: 'muted' }, 'Listen to a chapter as a short episode — while walking, driving or resting your eyes.'))),
    h('div', { class: 'exam-form' },
      h('label', { class: 'pop-row' }, h('span', {}, 'On'), src),
      h('label', { class: 'pop-row' }, h('span', {}, 'Length'), mins),
      h('label', { class: 'pop-row' }, h('span', {}, 'Style'), style), focus),
    h('div', { class: 'row' }, h('div', { class: 'spacer' }), h('button', { class: 'btn primary big', onclick: () => make(false) }, icon('sparkles', 16), ' Make episode')),
    out)

  async function make(fresh) {
    if (!hasKey()) return toast('Add your API key first (the key button in the top bar)')
    stopSpeaking()
    const status = h('div', { class: 'snip-status' }, h('span', { class: 'dots' }), 'Reading…')
    out.replaceChildren(status)
    const say = t => status.replaceChildren(h('span', { class: 'dots' }), t)
    try {
      const key = `${reader.book.id}:pod:${src.value}:${mins.value}:${style.value}:${focus.value.trim().slice(0, 40)}:${settings.answerLanguage}`
      let script = !fresh && (await db.cacheGet(key).catch(() => null))?.script
      let title = src.selectedOptions[0]?.textContent || ''
      if (!script) {
        const s = await sourceText(reader, src.value, say)
        title = s.title || title
        const text = await fitText(s.text, { key: `${reader.book.id}:podsrc:${src.value}`, status: say })
        const words = +mins.value * WPM
        say(`Writing a ${mins.value}-minute episode…`)
        const lang = settings.answerLanguage === 'Auto' ? 'the language of the text' : settings.answerLanguage
        const styles = {
          duo: 'two hosts, A (curious, asks the questions a smart listener would ask) and B (knows the book well). Natural conversation, short turns, they build on each other, occasional light humour.',
          solo: 'one warm narrator talking directly to the listener.',
          lecture: 'one professor giving a clear, lively lecture with signposting ("first…, the key point is…").',
          story: 'one narrator who tells it like a story, with scenes and examples.' }
        script = await chat([{ role: 'user', content: `<text title="${(title || '').replace(/"/g, '')}" book="${reader.book.title.replace(/"/g, '')}">\n${text}\n</text>\n\nWrite a podcast episode script (about ${words} words ≈ ${mins.value} minutes spoken) about this text, for listening only. Format: ${styles[style.value]}${focus.value.trim() ? `\nFocus: ${focus.value.trim()}.` : ''}
Rules:
- Cover every key idea of the text faithfully; concrete examples; recap the 3 most important points at the end.
- Written for the ear: short sentences, no bullet lists, no markdown, no tables. Say formulas in words ("the price equals spot times e to the r t"), never LaTeX.
- ${style.value === 'duo' ? 'Every line starts with "A:" or "B:".' : 'Paragraphs only.'}
- Start with a one-line hook and the episode title. Language: ${lang}.` }], { model: settings.model, maxTokens: Math.min(12000, words * 3), system: 'You write engaging, accurate educational podcast scripts.' })
        db.cacheSet(key, { script, title, at: Date.now() }).catch(() => {})
      }
      player(script, title)
    } catch (e) { out.replaceChildren(h('div', { class: 'empty' }, `Could not make the episode: ${e.message}`)) }
  }

  function player(script, title) {
    const lines = script.split(/\n+/).map(l => l.trim()).filter(Boolean).map(l => { const m = /^\*{0,2}([AB])\*{0,2}\s*[:：]\s*(.*)$/.exec(l); return m ? { who: m[1], text: m[2] } : { who: '', text: l } })
    const lang = langTag(script)
    const vA = pickVoice(lang), vB = pickVoice(lang, true)
    const rate = h('select', { class: 'mini-select', title: 'Speed' }, [0.8, 0.9, 1, 1.1, 1.25, 1.5, 1.75, 2].map(r => h('option', { value: r, selected: r === (+settings.ttsRate || 1) }, r + '×')))
    const tr = h('div', { class: 'pod-transcript' }, lines.map((l, i) => h('p', { class: 'pod-line' + (l.who ? ' who-' + l.who : ''), 'data-i': i, onclick: () => playFrom(i) }, l.who ? h('b', {}, l.who === 'A' ? 'A  ' : 'B  ') : null, l.text)))
    const playBtn = h('button', { class: 'btn primary pod-play', onclick: () => playing ? pause() : playFrom(cur) }, icon('play', 18), ' Play')
    const mins = Math.max(1, Math.round(speakable(script).split(/\s+/).length / WPM))
    let cur = 0, playing = false, session = 0
    const mark = i => tr.querySelectorAll('.pod-line').forEach((p, j) => { p.classList.toggle('now', j === i); if (j === i) p.scrollIntoView({ block: 'center', behavior: 'smooth' }) })
    async function playFrom(i) {
      const me = ++session
      stopSpeaking(); stopFlag = false; playing = true; playBtn.replaceChildren(icon('pause', 18), ' Pause')
      for (cur = i; cur < lines.length; cur++) {
        if (stopFlag || !playing || me !== session) return
        mark(cur)
        await speak(lines[cur].text, { lang, rate: +rate.value, voice: lines[cur].who === 'B' ? vB : vA })
        if (me !== session || !playing) return
      }
      playing = false; playBtn.replaceChildren(icon('play', 18), ' Play again'); cur = 0
    }
    function pause() { playing = false; session++; stopSpeaking(); playBtn.replaceChildren(icon('play', 18), ' Resume') }
    out.replaceChildren(
      h('div', { class: 'pod-player' },
        h('div', { class: 'pod-meta' }, h('b', {}, title), h('span', { class: 'muted small' }, `≈ ${mins} min${vA && vB && vA !== vB ? ' · two voices' : ''}`)),
        h('div', { class: 'row' },
          h('button', { class: 'icon-btn', title: 'Previous line', onclick: () => playFrom(Math.max(0, cur - 1)) }, icon('skipB', 18)), playBtn,
          h('button', { class: 'icon-btn', title: 'Next line', onclick: () => playFrom(Math.min(lines.length - 1, cur + 1)) }, icon('skipF', 18)), rate,
          h('div', { class: 'spacer' }),
          h('button', { class: 'mini-btn', title: 'Write a new version', onclick: () => make(true) }, icon('refresh', 13), ' New'),
          h('button', { class: 'mini-btn', onclick: () => copyText(script, 'Script copied') }, 'Copy'),
          h('button', { class: 'mini-btn', onclick: () => reader.floatNote(null, { body: `# 🎧 ${title}\n\n${script}`, label: `Podcast — ${title}` }) }, 'Save note'))),
      tr)
  }
  return win
}
