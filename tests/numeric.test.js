import { describe, it, expect } from 'vitest'
import { bs, bsCheck } from '../src/sims/math.js'
import { parseNum } from '../src/numparse.js'

const close = (a, b, tol = 1e-6) => expect(Math.abs(a - b)).toBeLessThan(tol)

describe('Black–Scholes engine', () => {
  it('σ = 0, T = 1: discounted forward intrinsic (call ≈ 4.87705755, put = 0)', () => {
    close(bs('call', 100, 100, 0, 1, 0.05, 0).price, 4.87705755, 1e-8)
    expect(bs('put', 100, 100, 0, 1, 0.05, 0).price).toBe(0)
  })
  it('T = 0: payoff', () => {
    expect(bs('call', 110, 100, 0.2, 0).price).toBe(10)
    expect(bs('put', 110, 100, 0.2, 0).price).toBe(0)
    expect(bs('call', 100, 100, 0.2, 0).undefinedAt).toContain('delta')
  })
  it('invalid inputs are refused with a reason', () => {
    expect(bs('call', 100, 100, 0.2, -1).error).toMatch(/negative/)
    expect(bs('call', 100, 100, -0.1, 1).error).toMatch(/negative/)
    expect(bs('call', 0, 100, 0.2, 1).error).toMatch(/S/)
    expect(bs('call', 100, 0, 0.2, 1).error).toMatch(/K/)
    expect(Number.isNaN(bs('call', NaN, 100, 0.2, 1).price)).toBe(true)
    expect(bsCheck(100, 100, 0.2, 1, 0.05, 0)).toBe(null)
  })
  it('put–call parity holds for many inputs', () => {
    for (const [S, K, s, T, r, q] of [[100, 100, 0.2, 1, 0.05, 0], [80, 100, 0.5, 0.3, 0.1, 0.02], [120, 90, 0.05, 2, 0, 0.03], [100, 100, 0, 1, 0.05, 0.05], [100, 95, 0.3, 0, 0.05, 0]]) {
      const c = bs('call', S, K, s, T, r, q).price, p = bs('put', S, K, s, T, r, q).price
      close(c - p, S * Math.exp(-q * T) - K * Math.exp(-r * T), 1e-9)
    }
  })
  it('σ → 0 converges to the σ = 0 value', () => {
    for (const [S, K, r, q] of [[100, 100, 0.05, 0], [100, 104, 0.05, 0], [100, 98, 0.02, 0.04]]) {
      close(bs('call', S, K, 1e-7, 1, r, q).price, bs('call', S, K, 0, 1, r, q).price, 1e-5)
      close(bs('put', S, K, 1e-7, 1, r, q).price, bs('put', S, K, 0, 1, r, q).price, 1e-5)
    }
  })
  it('r = q: forward equals spot', () => {
    close(bs('call', 100, 100, 0, 1, 0.04, 0.04).price, 0, 1e-12)
    expect(bs('call', 100, 100, 0, 1, 0.04, 0.04).undefinedAt.length).toBeGreaterThan(0)
  })
  it('Greeks match finite differences and their units (vega per vol pt, rho per rate pt, theta per day)', () => {
    const [S, K, s, T, r, q] = [100, 105, 0.25, 0.75, 0.04, 0.01], P = (a = {}) => bs('call', a.S ?? S, K, a.s ?? s, a.T ?? T, a.r ?? r, q).price
    const g = bs('call', S, K, s, T, r, q)
    close(g.delta, (P({ S: S + 0.01 }) - P({ S: S - 0.01 })) / 0.02, 1e-4)
    close(g.gamma, (P({ S: S + 0.5 }) - 2 * P() + P({ S: S - 0.5 })) / 0.25, 1e-4)
    close(g.vega, (P({ s: s + 0.0005 }) - P({ s: s - 0.0005 })) / 0.001 * 0.01, 1e-4)
    close(g.rho, (P({ r: r + 0.0005 }) - P({ r: r - 0.0005 })) / 0.001 * 0.01, 1e-4)
    close(g.theta, -(P({ T: T + 0.0005 }) - P({ T: T - 0.0005 })) / 0.001 / 365, 1e-5)
  })
})

describe('number input', () => {
  it('0,05 and 0.05 are the same', () => { expect(parseNum('0,05').value).toBe(0.05); expect(parseNum('0.05').value).toBe(0.05) })
  it('%5, 5% and 500 bp are 0.05 with a preview', () => {
    for (const t of ['%5', '5%', '5 %', '500 bp', '500bp']) { const r = parseNum(t); expect(r.value).toBe(0.05); expect(r.shown).toMatch(/= 0\.05/) }
  })
  it('empty is no value, not zero', () => { expect(parseNum('').value).toBe(undefined); expect(parseNum('  ').error).toBe(null) })
  it('ambiguous thousands are refused, not guessed', () => {
    expect(parseNum('1,234').error).toBeTruthy(); expect(parseNum('1.234,5').error).toBeTruthy(); expect(parseNum('1.234.567').error).toBeTruthy()
    expect(parseNum('1,5').value).toBe(1.5); expect(parseNum('0,125').value).toBe(0.125)
  })
  it('signs, exponents and junk', () => {
    expect(parseNum('−0,5').value).toBe(-0.5); expect(parseNum('1e-3').value).toBe(0.001); expect(parseNum('abc').error).toBeTruthy(); expect(parseNum('%').error).toBeTruthy()
  })
})
