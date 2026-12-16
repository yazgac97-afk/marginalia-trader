// Tradermath Course — the numbers behind the live simulators. Pure functions, no DOM.
export const N = x => { // standard normal CDF (Abramowitz–Stegun 7.1.26, |err| < 7.5e-8)
  const s = x < 0 ? -1 : 1, z = Math.abs(x) / Math.SQRT2, t = 1 / (1 + 0.3275911 * z)
  const y = 1 - (((((1.061405429 * t - 1.453152027) * t) + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * Math.exp(-z * z)
  return 0.5 * (1 + s * y)
}
export const npdf = x => Math.exp(-x * x / 2) / Math.sqrt(2 * Math.PI)

// Black–Scholes with continuous dividend yield q. sigma, r, q as decimals, T in years.
export function bs(type, S, K, sigma, T, r = 0, q = 0) {
  if (T <= 0 || sigma <= 0) {
    const iv = type === 'call' ? Math.max(S - K, 0) : Math.max(K - S, 0)
    return { price: iv, delta: type === 'call' ? (S > K ? 1 : 0) : (S < K ? -1 : 0), gamma: 0, vega: 0, theta: 0, rho: 0 }
  }
  const sq = Math.sqrt(T)
  const d1 = (Math.log(S / K) + (r - q + sigma * sigma / 2) * T) / (sigma * sq), d2 = d1 - sigma * sq
  const dq = Math.exp(-q * T), dr = Math.exp(-r * T)
  const call = type === 'call'
  const price = call ? S * dq * N(d1) - K * dr * N(d2) : K * dr * N(-d2) - S * dq * N(-d1)
  const delta = call ? dq * N(d1) : -dq * N(-d1)
  const gamma = dq * npdf(d1) / (S * sigma * sq)
  const vega = S * dq * npdf(d1) * sq / 100 // per vol point
  const thetaY = call
    ? -S * dq * npdf(d1) * sigma / (2 * sq) - r * K * dr * N(d2) + q * S * dq * N(d1)
    : -S * dq * npdf(d1) * sigma / (2 * sq) + r * K * dr * N(-d2) - q * S * dq * N(-d1)
  const rho = (call ? K * T * dr * N(d2) : -K * T * dr * N(-d2)) / 100 // per rate point
  return { price, delta, gamma, vega, theta: thetaY / 365, rho }
}

// cost of carry: 'exp' = S·e^{cT} (Asset Classes), 'lin' = S·(1 + cT) (Futures & Basis trainer)
export const carryF = (S, c, T, mode) => mode === 'lin' ? S * (1 + c * T) : S * Math.exp(c * T)

export const fmt = (x, d = 2) => {
  if (x == null || !isFinite(x)) return '—'
  const v = Math.abs(x) < 1e-12 ? 0 : x
  return v.toLocaleString('en-US', { minimumFractionDigits: d, maximumFractionDigits: d })
}
// "nice" rounding the way the course screens show numbers: drop trailing zeros
export const nice = (x, d = 2) => {
  if (x == null || !isFinite(x)) return '—'
  const r = Math.round(x * 10 ** d) / 10 ** d
  return (Object.is(r, -0) ? 0 : r).toLocaleString('en-US', { maximumFractionDigits: d })
}
