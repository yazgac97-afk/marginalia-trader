// 8.5: whole-document translation — articles, e-books and PDFs.
// Text goes to the AI in numbered segments; tags, pictures, formulas and links never leave their place.
import { chat, pool } from './client.js'
import { settings, termRule } from '../settings.js'
import { db } from '../db.js'

const hash = s => { let x = 5381; for (let i = 0; i < s.length; i++) x = ((x << 5) + x + s.charCodeAt(i)) | 0; return (x >>> 0).toString(36) + s.length.toString(36) }

export class Cancelled extends Error { name = 'AbortError' }

/**
 * Translate a list of strings. Returns an array of the same length (an untranslatable or lost
 * segment comes back unchanged). opts: { target, html, signal, onProgress(done, total) }
 */
export async function translateSegments(segs, { target = 'Turkish', html = false, signal, onProgress, budget = 4500 } = {}) {
  const out = segs.slice()
  const todo = segs.map((s, i) => ({ s, i })).filter(x => /\p{L}{2}/u.test(x.s))
  // batches of roughly `budget` characters
  const batches = []
  let cur = [], size = 0
  for (const x of todo) {
    if (cur.length && size + x.s.length > budget) { batches.push(cur); cur = []; size = 0 }
    cur.push(x); size += x.s.length
  }
  if (cur.length) batches.push(cur)
  let done = 0
  const total = todo.reduce((a, x) => a + x.s.length, 0) || 1
  onProgress?.(0, total)
  await pool(batches, 3, async batch => {
    if (signal?.aborted) throw new Cancelled()
    const res = await translateBatch(batch.map(x => x.s), { target, html, signal })
    batch.forEach((x, k) => { if (res[k] != null && res[k].trim()) out[x.i] = res[k] })
    done += batch.reduce((a, x) => a + x.s.length, 0)
    onProgress?.(done, total)
  })
  return out
}

async function translateBatch(list, { target, html, signal }, retry = true) {
  const src = list.map((s, k) => `@@${k + 1}@@\n${s}`).join('\n')
  const key = `dtr:${target}:${html ? 'h' : 't'}:${hash(src)}`
  const hit = await db.cacheGet(key).catch(() => null)
  if (hit?.list?.length === list.length) return hit.list
  const prompt = `Translate every numbered segment below into ${target}.
Each segment starts with a marker line like @@3@@. Output ALL segments, each with its own marker line, in the same order — nothing else: no commentary, no code fences, no notes.
Translate the English (or other foreign-language) text faithfully and completely: never summarise, shorten or skip. Text already in ${target}, numbers, URLs, code, formulas, symbols and proper names stay as they are; a segment with nothing to translate is copied unchanged.${html ? `
Segments contain markup: tags like <g4>…</g4> (keep each pair, unchanged, around the words it belongs to — move it if the word order changes) and placeholders like ⟦7⟧ (pictures, formulas, line breaks: keep every one exactly once). Never invent new tags.` : `
Placeholders like ⟦7⟧ are formulas or symbols: keep every one exactly once, where it belongs.`}${termRule(target)}
Write natural, fluent ${target} in the register of the original.

${src}`
  const text = await chat([{ role: 'user', content: prompt }], {
    model: settings.model, signal, maxTokens: Math.min(16000, 600 + Math.ceil(src.length / 1.6)),
    system: `You are a meticulous professional translator into ${target}. You translate documents segment by segment and never drop a segment.`,
  })
  const got = new Array(list.length).fill(null)
  for (const m of text.matchAll(/@@(\d+)@@[ \t]*\n?([\s\S]*?)(?=\n?@@\d+@@|$)/g)) {
    const k = +m[1] - 1
    if (k >= 0 && k < list.length && got[k] == null) got[k] = m[2].trim()
  }
  const missing = got.map((g, k) => g == null ? k : -1).filter(k => k >= 0)
  if (missing.length && retry && missing.length < list.length) {
    const again = await translateBatch(missing.map(k => list[k]), { target, html, signal }, false)
    missing.forEach((k, j) => { got[k] = again[j] })
  }
  const final = got.map((g, k) => g ?? list[k])
  if (!missing.length || !retry) db.cacheSet(key, { list: final, at: Date.now() }).catch(() => {})
  return final
}

// ----------------------------------------------------------------- HTML (articles, e-books)
const BLOCK = 'p,h1,h2,h3,h4,h5,h6,li,blockquote,figcaption,td,th,dt,dd,caption,summary,div,pre'
const ATOM = 'img,svg,br,hr,math,code,kbd,samp,var,picture,video,audio,iframe,canvas,input,wbr,.katex,.math,.MathJax,mjx-container,[class*="latex"],sup.footnote,a.footnote-anchor'

/** Turn an element's content into a segment: inline tags → <gN>…</gN>, atoms → ⟦N⟧. */
function encode(el) {
  const map = []
  const esc = s => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
  const walk = n => [...n.childNodes].map(c => {
    if (c.nodeType === 3) return esc(c.data.replace(/⟦|⟧/g, ''))
    if (c.nodeType !== 1) return ''
    map.push(c)
    const k = map.length
    if (c.matches(ATOM)) return `⟦${k}⟧`
    return `<g${k}>${walk(c)}</g${k}>`
  }).join('')
  return { src: walk(el).replace(/\s+/g, ' ').trim(), map }
}
/** Put a translated segment back: real tags and atoms come back from the map. */
function decode(el, text, map) {
  const tpl = el.ownerDocument.createElement('template')
  tpl.innerHTML = text
  const used = new Set()
  const fix = node => {
    for (const c of [...node.childNodes]) {
      if (c.nodeType === 3) {
        if (!/⟦\d+⟧/.test(c.data)) continue
        const frag = el.ownerDocument.createDocumentFragment()
        for (const part of c.data.split(/(⟦\d+⟧)/)) {
          const m = /^⟦(\d+)⟧$/.exec(part)
          const orig = m && map[+m[1] - 1]
          if (orig && !used.has(+m[1])) { used.add(+m[1]); frag.append(orig.cloneNode(true)) }
          else if (!m) frag.append(part)
        }
        c.replaceWith(frag)
      } else if (c.nodeType === 1) {
        const m = /^g(\d+)$/i.exec(c.tagName)
        const orig = m && map[+m[1] - 1]
        if (orig) {
          used.add(+m[1])
          const n = orig.cloneNode(false)
          n.append(...c.childNodes)
          c.replaceWith(n)
          fix(n)
        } else { fix(c); if (/^g\d+$/i.test(c.tagName)) c.replaceWith(...c.childNodes) }
      }
    }
  }
  fix(tpl.content)
  // never lose a picture or a formula, even if the translation dropped its placeholder
  map.forEach((orig, i) => { if (!used.has(i + 1) && orig.matches(ATOM) && !orig.matches('br,wbr')) tpl.content.append(' ', orig.cloneNode(true)) })
  el.replaceChildren(tpl.content)
}

/** Translate the text of a DOM tree in place (structure, pictures, links and formulas unchanged). */
export async function translateDOM(root, { target = 'Turkish', signal, onProgress } = {}) {
  const blocks = [...root.querySelectorAll(BLOCK)].filter(el =>
    !el.closest('pre, code, .katex, math, script, style, svg, .article-meta, nav, figure > svg') &&
    !el.querySelector(BLOCK) && /\p{L}{2}/u.test(el.textContent)) // leaf blocks only (a div counts when it holds its own text)
  const segs = blocks.map(el => ({ el, ...encode(el) })).filter(s => s.src.length)
  const out = await translateSegments(segs.map(s => s.src), { target, html: true, signal, onProgress })
  segs.forEach((s, i) => { if (out[i] !== s.src) { try { decode(s.el, out[i], s.map) } catch (e) { console.warn('decode', e) } } })
  return segs.length
}

export const CODE = { Turkish: 'tr', English: 'en', French: 'fr', Italian: 'it', Spanish: 'es', German: 'de' }
export const SUFFIX = { Turkish: 'Türkçe', English: 'English', French: 'Français', Italian: 'Italiano', Spanish: 'Español', German: 'Deutsch' }

/** A stored article (HTML file) → a new library article in the target language. */
export async function translateArticleBook(book, { target = 'Turkish', signal, onProgress } = {}) {
  const file = await db.file(book.id)
  if (!file) throw new Error('The article file is missing on this device.')
  const doc = new DOMParser().parseFromString(await file.text(), 'text/html')
  const n = await translateDOM(doc.body, { target, signal, onProgress })
  if (!n) throw new Error('No text to translate in this article.')
  const h1 = doc.body.querySelector('h1')?.textContent?.trim()
  const title = `${h1 || book.title} (${SUFFIX[target] || target})`
  doc.documentElement.lang = CODE[target] || ''
  doc.title = title
  return saveTranslatedHTML(book, doc, title, target)
}

export async function saveTranslatedHTML(book, doc, title, target, format) {
  const { uid } = await import('../db.js')
  const html = '<!DOCTYPE html>\n' + doc.documentElement.outerHTML
  const file = new File([html], title.replace(/[\\/:*?"<>|]+/g, '_').slice(0, 90) + '.html', { type: 'text/html' })
  const id = uid()
  const nb = {
    ...book, id, title, fileName: file.name, size: file.size, format: format || book.format,
    addedAt: Date.now(), lastOpenedAt: 0, progress: 0, location: null, status: undefined,
    translatedFrom: book.id, language: target, stub: undefined, posLabel: undefined, posAt: undefined,
  }
  await db.putFile(id, file)
  await db.putBook(nb)
  return nb
}
