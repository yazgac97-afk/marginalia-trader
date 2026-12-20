// @vitest-environment happy-dom
import { describe, it, expect } from 'vitest'
import { evaluate } from 'mathjs'
const { texToExpr } = await import('../src/ui/formulalab.js')
const { parseNum } = await import('../src/numparse.js')

describe('acceptance formula F = S exp((r − q)T)', () => {
  const rhs = texToExpr('S\\exp((r - q)T)')
  const run = (vars) => evaluate(rhs, vars)
  it('S=100, r=5%, q=2%, T=1 → F ≈ 103.04545, F − S ≈ 3.04545', () => {
    const v = { S: parseNum('100').value, r: parseNum('%5').value, q: parseNum('2%').value, T: parseNum('1').value }
    const F = run(v)
    expect(Math.abs(F - 103.0454534)).toBeLessThan(1e-6)
    expect(Math.abs(F - v.S - 3.0454534)).toBeLessThan(1e-6)
  })
  it('q raised to 5% → F = 100', () => {
    expect(run({ S: 100, r: 0.05, q: parseNum('0,05').value, T: 1 })).toBeCloseTo(100, 12)
  })
  it('the e^{…} form converts the same way', () => {
    expect(evaluate(texToExpr('S e^{(r-q)T}'), { S: 100, r: 0.05, q: 0.02, T: 1 })).toBeCloseTo(103.0454534, 6)
  })
})
