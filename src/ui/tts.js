// Read aloud: sentence-by-sentence speech with auto page turning.
// Desktop: Web Speech API (Windows voices). Android: native TTS plugin when present.
import { h, icon, toast } from './dom.js'
import { settings } from '../settings.js'
import { isNative } from '../platform.js'
import { registerPlugin } from '@capacitor/core'

const NativeTTS = isNative ? registerPlugin('TextToSpeech') : null
const hasWebSpeech = () => typeof window.speechSynthesis !== 'undefined' && typeof SpeechSynthesisUtterance !== 'undefined'

const splitSentences = text => {
  const clean = text.replace(/\[(p\.|§)\s?\d+\]\s*/g, '').replace(/\s+/g, ' ').trim()
  if (!clean) return []
  try {
    const seg = new Intl.Segmenter(undefined, { granularity: 'sentence' })
    return [...seg.segment(clean)].map(s => s.segment.trim()).filter(Boolean)
  } catch { return clean.match(/[^.!?…]+[.!?…]+["”’)]*|\S[^.!?…]*$/g) || [clean] }
}

export class ReadAloud {
  playing = false
  #queue = []; #i = 0; #token = 0
  constructor(reader) {
    this.reader = reader
    this.caption = h('div', { class: 'tts-caption' })
    this.playBtn = h('button', { class: 'icon-btn tts-play', title: 'Play / pause', onclick: () => this.playing ? this.pause() : this.play() }, icon('play'))
    this.voiceSel = h('select', { class: 'mini-select tts-voice', title: 'Voice', onchange: e => { settings.ttsVoice = e.target.value; this.#restartSentence() } })
    this.rate = h('select', { class: 'mini-select', title: 'Speed', onchange: e => { settings.ttsRate = +e.target.value; this.#restartSentence() } },
      [0.75, 0.9, 1, 1.15, 1.3, 1.5, 1.75, 2].map(r => h('option', { value: r, selected: +settings.ttsRate === r }, r + '×')))
    this.el = h('div', { class: 'tts-bar', hidden: true },
      h('span', { class: 'tts-icon' }, icon('headphones', 18)),
      h('button', { class: 'icon-btn', title: 'Previous sentence', onclick: () => this.skip(-1) }, icon('skipB', 16)),
      this.playBtn,
      h('button', { class: 'icon-btn', title: 'Next sentence', onclick: () => this.skip(1) }, icon('skipF', 16)),
      this.caption, this.rate, this.voiceSel,
      h('button', { class: 'icon-btn', title: 'Close', onclick: () => this.close() }, icon('x', 16)))
    if (hasWebSpeech()) {
      const fill = () => {
        const voices = speechSynthesis.getVoices()
        this.voiceSel.replaceChildren(h('option', { value: '' }, 'Auto voice'), ...voices.map(v => h('option', { value: v.name, selected: v.name === settings.ttsVoice }, `${v.name} (${v.lang})`)))
      }
      fill(); speechSynthesis.addEventListener?.('voiceschanged', fill)
    } else this.voiceSel.hidden = true
  }
  get supported() { return hasWebSpeech() || !!NativeTTS }

  async open() {
    if (!this.supported) return toast('Read aloud needs a text-to-speech engine on this device')
    this.el.hidden = false
    await this.#loadPage()
    this.play()
  }
  close() { this.stop(); this.el.hidden = true }

  async #loadPage() {
    const { text } = await this.reader.viewer.getPageText()
    this.#queue = splitSentences(text)
    this.#i = 0
  }
  play() {
    this.playing = true
    this.playBtn.replaceChildren(icon('pause'))
    if (hasWebSpeech() && speechSynthesis.paused) { speechSynthesis.resume(); return }
    this.#speakNext()
  }
  pause() {
    this.playing = false
    this.playBtn.replaceChildren(icon('play'))
    if (hasWebSpeech()) speechSynthesis.pause()
    else { this.#token++; NativeTTS?.stop() }
  }
  stop() {
    this.playing = false; this.#token++
    this.playBtn.replaceChildren(icon('play'))
    if (hasWebSpeech()) speechSynthesis.cancel()
    NativeTTS?.stop().catch(() => {})
  }
  skip(d) { this.#token++; if (hasWebSpeech()) speechSynthesis.cancel(); this.#i = Math.max(0, this.#i + d - 1); if (this.playing) this.#speakNext() }
  #restartSentence() { if (this.playing) this.skip(0) }

  async #speakNext() {
    if (!this.playing) return
    if (this.#i >= this.#queue.length) {
      // end of page → turn and continue
      const moved = this.reader.viewer.ttsNext?.()
      if (moved === false) { this.stop(); this.caption.textContent = 'End of book'; return }
      await new Promise(r => setTimeout(r, 700))
      await this.#loadPage()
      if (!this.#queue.length) { this.stop(); return }
    }
    const sentence = this.#queue[this.#i++]
    this.caption.textContent = sentence
    const token = ++this.#token
    const lang = this.reader.book?.language || document.documentElement.lang || undefined
    if (hasWebSpeech()) {
      const u = new SpeechSynthesisUtterance(sentence)
      u.rate = +settings.ttsRate || 1
      const v = speechSynthesis.getVoices().find(v => v.name === settings.ttsVoice)
      if (v) u.voice = v; else if (lang) u.lang = lang
      u.onend = () => { if (token === this.#token) this.#speakNext() }
      u.onerror = () => { if (token === this.#token) this.#speakNext() }
      speechSynthesis.speak(u)
    } else if (NativeTTS) {
      try { await NativeTTS.speak({ text: sentence, rate: +settings.ttsRate || 1, lang: lang || 'en-US' }) } catch {}
      if (token === this.#token) this.#speakNext()
    }
  }
}
