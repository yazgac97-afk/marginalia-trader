import { describe, it, expect } from 'vitest'
import { gradeLocal, pendingIds, applyGrades, markError, selfGrade, summarize, scoreLine } from '../src/ui/examgrade.js'

const qs = [
  { type: 'mc', answer: 2 }, { type: 'tf', answer: 0 },
  { type: 'short', answer: 'F = S e^{(r-q)T}' }, { type: 'calc', answer: '103.05' },
]
const answers = [2, 0, 'S times e to the r T', '103.0']

describe('exam grading', () => {
  it('two local right, one half, one timed out → 2.5 / 3 · 1 pending, no final %', () => {
    const res = gradeLocal(qs, answers)
    expect(pendingIds(res)).toEqual([2, 3])
    applyGrades(res, '[{"i":2,"score":0.5,"feedback":"missing q"}]', [2, 3])
    // the timed-out one is still waiting, not zero
    expect(res[3].state).toBe('error')
    const s = summarize(res)
    expect(s.got).toBe(2.5); expect(s.gradedOf).toBe(3); expect(s.pending).toBe(1); expect(s.final).toBe(false); expect(s.pct).toBe(null)
    expect(scoreLine(s)).toBe('2.5 / 3 points · 1 awaiting grading')
    // retry only the pending one
    expect(pendingIds(res)).toEqual([3])
    applyGrades(res, '[{"i":3,"score":1}]', pendingIds(res))
    const f = summarize(res)
    expect(f.final).toBe(true); expect(f.got).toBe(3.5); expect(f.pct).toBe(87.5)
    expect(scoreLine(f)).toBe('3.5 / 4 points · 87.5%')
  })
  it('network failure never becomes 0', () => {
    const res = gradeLocal(qs, answers)
    markError(res, [2, 3])
    expect(res[2].state).toBe('error'); expect(res[2].score).toBe(null)
    expect(summarize(res).got).toBe(2)
  })
  it('broken JSON leaves answers pending', () => {
    const res = gradeLocal(qs, answers)
    applyGrades(res, 'sorry {not json', [2, 3])
    expect(pendingIds(res)).toEqual([2, 3])
  })
  it('ignores unknown, duplicate, already graded ids and bad scores', () => {
    const res = gradeLocal(qs, answers)
    const r = applyGrades(res, '[{"i":0,"score":0},{"i":9,"score":1},{"i":2,"score":1},{"i":2,"score":0},{"i":3,"score":0.7}]', [2, 3])
    expect(res[0].score).toBe(1)            // local MC grade kept
    expect(res[2].score).toBe(1)            // first copy of id 2 only
    expect(res[3].state).toBe('error')      // 0.7 not allowed
    expect(r.applied).toBe(1)
    expect(r.ignored.length).toBe(4)
  })
  it('same reply delivered twice creates one result', () => {
    const res = gradeLocal(qs, answers)
    applyGrades(res, '[{"i":2,"score":1}]', [2, 3])
    const again = applyGrades(res, '[{"i":2,"score":0}]', [2, 3])
    expect(again.applied).toBe(0); expect(res[2].score).toBe(1)
  })
  it('a late reply from an old attempt is ignored', () => {
    const res = gradeLocal(qs, answers)
    expect(applyGrades(res, '[{"i":2,"score":1}]', [2], 1, 2).applied).toBe(0)
    expect(res[2].state).toBe('pending')
  })
  it('self-grade is not overwritten by a late model reply', () => {
    const res = gradeLocal(qs, answers)
    selfGrade(res, 2, 0.5)
    applyGrades(res, '[{"i":2,"score":1}]', [2, 3])
    expect(res[2]).toMatchObject({ score: 0.5, by: 'self' })
  })
  it('blank answers are empty, 0 points, and not sent to the model', () => {
    const res = gradeLocal(qs, [null, '', '  ', undefined])
    expect(res.every(r => r.state === 'empty' && r.score === 0)).toBe(true)
    expect(pendingIds(res)).toEqual([])
    expect(summarize(res)).toMatchObject({ final: true, pct: 0 })
  })
  it('string option index from storage still compares', () => {
    expect(gradeLocal([{ type: 'mc', answer: '1' }], [1])[0].score).toBe(1)
  })
})
