#!/usr/bin/env node
// The numbers behind the study kits, so that anyone can check or change them:  node kernel/kits/numbers.mjs
// Plain arithmetic and one seeded simulation. No dependencies.
const lf = [0]; const lfact = (n) => { while (lf.length <= n) lf.push(lf[lf.length - 1] + Math.log(lf.length)); return lf[n]; };
export const binom = (k, n, p) => p <= 0 ? +(k === 0) : p >= 1 ? +(k === n) : Math.exp(lfact(n) - lfact(k) - lfact(n - k) + k * Math.log(p) + (n - k) * Math.log(1 - p));
/** Chance of at most k hits in n tries. */
export const atMost = (k, n, p) => { let s = 0; for (let i = 0; i <= k; i++) s += binom(i, n, p); return s; };
/** Fisher's exact test, two sided. */
export function fisher(a, n1, b, n2) {
  const m = a + b, N = n1 + n2; const pr = (x) => Math.exp(lfact(n1) - lfact(x) - lfact(n1 - x) + lfact(n2) - lfact(m - x) - lfact(n2 - m + x) - lfact(N) + lfact(m) + lfact(N - m));
  const p0 = pr(a); let s = 0; for (let x = Math.max(0, m - n2); x <= Math.min(n1, m); x++) { const q = pr(x); if (q <= p0 * (1 + 1e-9)) s += q; } return Math.min(1, s);
}
/** Power of Fisher's test for two groups of n. */
export function powerTwoGroups(n, p1, p2, alpha = 0.05) { let s = 0; for (let a = 0; a <= n; a++) for (let b = 0; b <= n; b++) if (fisher(a, n, b, n) < alpha) s += binom(a, n, p1) * binom(b, n, p2); return s; }
/** Upper 95% limit (Clopper-Pearson, two sided) when none of n showed the thing. */
export const upperIfNone = (n, conf = 0.95) => 1 - ((1 - conf) / 2) ** (1 / n);
/** Wilson 95% interval for k of n. */
export function wilson(k, n) { const z = 1.959964, p = k / n, d = 1 + z * z / n, c = (p + z * z / (2 * n)) / d, h = z * Math.sqrt(p * (1 - p) / n + z * z / (4 * n * n)) / d; return [c - h, c + h]; }
export function rng(seed) { let a = seed >>> 0; return () => { a = (a + 0x6D2B79F5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
const gamma = (r, k) => { if (k < 1) return gamma(r, k + 1) * r() ** (1 / k); const d = k - 1 / 3, c = 1 / Math.sqrt(9 * d); for (;;) { let x, v; do { const u1 = r(), u2 = r(); x = Math.sqrt(-2 * Math.log(u1 || 1e-12)) * Math.cos(2 * Math.PI * u2); v = 1 + c * x; } while (v <= 0); v = v ** 3; if (Math.log(r() || 1e-12) < 0.5 * x * x + d - d * v + d * Math.log(v)) return d * v; } };
const beta = (r, a, b) => { const x = gamma(r, a), y = gamma(r, b); return x / (x + y); };
/** Chance that a lottery between boats shows the difference. Crews have habits: icc is how alike one boat's days are. Tested by reshuffling boats. */
export function powerBoats({ boats = 10, sightings = 24, p0 = 0.05, p1 = 0.4, icc = 0.5, runs = 600, shuffles = 400, seed = 7 }) {
  const r = rng(seed); const draw = (p) => { const k = (1 - icc) / icc, q = beta(r, p * k, (1 - p) * k); let s = 0; for (let i = 0; i < sightings; i++) if (r() < q) s++; return s / sightings; };
  let hit = 0; for (let t = 0; t < runs; t++) { const x = []; for (let i = 0; i < boats; i++) x.push(draw(p0)); for (let i = 0; i < boats; i++) x.push(draw(p1)); const sum = x.reduce((a, b) => a + b, 0), d0 = Math.abs(sum - 2 * x.slice(0, boats).reduce((a, b) => a + b, 0)); let ge = 0;
    for (let j = 0; j < shuffles; j++) { const y = x.slice(); let s = 0; for (let i = 0; i < boats; i++) { const m = i + Math.floor(r() * (y.length - i)); [y[i], y[m]] = [y[m], y[i]]; s += y[i]; } if (Math.abs(sum - 2 * s) >= d0 - 1e-12) ge++; } if ((ge + 1) / (shuffles + 1) < 0.05) hit++; }
  return hit / runs;
}
/** Smallest share by which one method must beat another to be seen, for n timed tries each and a given spread between tries. */
export const smallestGap = (n, spread) => 2.8 * spread * Math.sqrt(2 / n);

export function numbers() {
  const pc = (x) => Math.round(x * 100);
  return {
    throw_people: 60, throw_power_big: pc(powerTwoGroups(30, 0.3, 0.7)), throw_power_small: pc(powerTwoGroups(30, 0.3, 0.45)),
    jackets_power: pc(powerBoats({ p0: 0.05, p1: 0.4 })), jackets_power_small: pc(powerBoats({ p0: 0.05, p1: 0.2, seed: 11 })),
    lift_gap: pc(smallestGap(15, 0.3)),
    drift_false_fail: pc(atMost(7, 10, 0.9)), drift_catches_bad: pc(atMost(7, 10, 0.6)),
    classes_upper: pc(upperIfNone(10)), watch_low: pc(wilson(36, 40)[0]), watch_high: pc(wilson(36, 40)[1]),
  };
}
if (process.argv[1] && import.meta.url.endsWith(process.argv[1].split('/').pop())) console.log(numbers());
