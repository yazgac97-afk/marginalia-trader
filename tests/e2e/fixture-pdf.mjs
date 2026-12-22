// Synthetic test book (no real or paid book is used): 96 pages with a text layer, roman front matter (i–v), printed
// page 4 = PDF page 9, an outline, one page without text (PDF 12) and a live simulator box (Basis convergence, PDF 20).
import { PDFDocument, StandardFonts, PDFName, PDFNumber, PDFString, PDFHexString, rgb } from 'pdf-lib'

const W = 595.28, H = 841.89
export const FORMULA = 'SE = sqrt( p x (1 - p) / n )'
export const token = n => `PDFTOKEN${String(n).padStart(3, '0')}`

export async function makeBook({ title = 'Fundamentals of Probability and Statistics for Trading Interviews — Test Workbook', pages = 96, labels = 'front', sims = true } = {}) {
  const doc = await PDFDocument.create()
  doc.setTitle(title); doc.setAuthor('Test Author')
  const font = await doc.embedFont(StandardFonts.Helvetica), bold = await doc.embedFont(StandardFonts.HelveticaBold)
  const CH = [[1, 'Front matter'], [6, 'Probability basics'], [9, 'Standard error and sample size'], [10, 'Conditional probability'], [20, 'Futures and basis'], [40, 'Options']].filter(c => c[0] <= pages)
  for (let n = 1; n <= pages; n++) {
    const p = doc.addPage([W, H])
    if (n === 12) { // a "scanned" page: only shapes, no text layer
      for (let i = 0; i < 12; i++) p.drawRectangle({ x: 60, y: 720 - i * 50, width: 420 - (i % 3) * 60, height: 14, color: rgb(.35, .35, .38) })
      continue
    }
    const chapter = [...CH].reverse().find(c => c[0] <= n)[1]
    p.drawText(chapter, { x: 60, y: 770, size: 20, font: bold })
    p.drawText(token(n), { x: 420, y: 800, size: 9, font })
    let y = 730
    const line = (t, size = 12, f = font) => { p.drawText(t, { x: 60, y, size, font: f }); y -= size * 1.7 }
    if (n === 9) {
      line('The standard error says how far an estimated probability usually sits'); line('from the true probability. It shrinks with the square root of the sample.')
      y -= 14; line(FORMULA, 15, bold); y -= 14
      line('With p = 0.5 and n = 10 the standard error is about 0.16, so six heads'); line('in ten flips is well within one standard error of a fair coin.')
      line('To reach one percent you need 0.25 / 0.01^2 = 2500 flips.')
    } else {
      for (let k = 0; k < 6; k++) line(`Paragraph ${k + 1} of page ${n}: ${chapter.toLowerCase()} explained with short`)
      line('sentences so that the text layer has something to select and to search.')
      if (n === 20) { y -= 10; line('Basis convergence', 14, bold); p.drawRectangle({ x: 60, y: 330, width: 450, height: 200, borderWidth: 1, borderColor: rgb(.5, .5, .5) }) }
    }
  }
  const ctx = doc.context
  // page labels
  const nums = []
  const lab = (i, o) => nums.push(PDFNumber.of(i), ctx.obj(o))
  if (labels === 'front') { lab(0, { S: PDFName.of('r') }); lab(5, { S: PDFName.of('D') }) }
  if (labels === 'messy') { // i, ii, 1, 2, 3, 1, 2, 3 (a second volume), then pages with no label at all
    lab(0, { S: PDFName.of('r') }); lab(2, { S: PDFName.of('D') }); lab(5, { S: PDFName.of('D') }); lab(8, {})
  }
  if (nums.length) doc.catalog.set(PDFName.of('PageLabels'), ctx.obj({ Nums: ctx.obj(nums) }))
  // outline
  const refs = doc.getPages().map(p => p.ref)
  const outRef = ctx.nextRef(), items = CH.map(() => ctx.nextRef())
  CH.forEach(([n, t], i) => {
    const d = ctx.obj({ Title: PDFHexString.fromText(t), Parent: outRef, Dest: [refs[n - 1], PDFName.of('Fit')] })
    if (i) d.set(PDFName.of('Prev'), items[i - 1])
    if (i < CH.length - 1) d.set(PDFName.of('Next'), items[i + 1])
    ctx.assign(items[i], d)
  })
  ctx.assign(outRef, ctx.obj({ Type: PDFName.of('Outlines'), First: items[0], Last: items.at(-1), Count: CH.length }))
  doc.catalog.set(PDFName.of('Outlines'), outRef)
  if (sims && pages >= 20) {
    const man = { version: 1, workbook: 'Test Trainers', sims: [{ id: 't-1', page: 20, pw: W, ph: H, xl: 60, xr: 510, yt: 320, lesson: '2.2', type: 'basis', title: 'Basis convergence', params: { S: 4000, carry: 4, tau: 1, mode: 'exp', sign: 'S-F' }, workbook: 'Asset Classes and Trading Products' }] }
    await doc.attach(new TextEncoder().encode(JSON.stringify(man)), 'tm-sims.json', { mimeType: 'application/json' })
  }
  return Buffer.from(await doc.save({ useObjectStreams: false }))
}
