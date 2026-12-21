/**
 * A small dense simplex solver for convex-hull energies (review item D1).
 *
 * Problem: minimise c·x subject to A x = b and x >= 0, where each column of A is the composition of one phase
 * (atom fractions over the system's elements, summing to 1), c holds the phases' formation energies, and b is the
 * target composition. The pure elements are always columns with energy zero, so the elemental mixture x = b is a
 * feasible starting basis and no first phase is needed. Bland's rule prevents cycling. Systems have at most a few
 * hundred phases and seven elements, so a full tableau is fast enough.
 */

export interface HullPhase { f: string; frac: number[]; e: number; }
export interface HullResult { energy: number; phases: { f: string; x: number; e: number }[]; }

const EPS = 1e-10;

/** Lowest energy at composition b (fractions over the same elements as each phase's frac, summing to 1).
 * The first b.length phases must be the pure elements in the same order. */
export function hullEnergy(phases: HullPhase[], b: number[]): HullResult | null {
  const m = b.length, n = phases.length;
  if (n < m || m === 0) return null;
  for (let i = 0; i < m; i++) {
    const p = phases[i];
    if (p.e !== 0 || p.frac.some((v, j) => Math.abs(v - (i === j ? 1 : 0)) > 1e-12)) throw new Error('hullEnergy: the first phases must be the pure elements');
  }
  // tableau rows: m constraint rows, each [a_0..a_{n-1}, rhs]
  const T: Float64Array[] = [];
  for (let i = 0; i < m; i++) {
    const row = new Float64Array(n + 1);
    for (let j = 0; j < n; j++) row[j] = phases[j].frac[i] ?? 0;
    row[n] = b[i];
    T.push(row);
  }
  const basis = Array.from({ length: m }, (_, i) => i);
  const cost = phases.map(p => p.e);
  // reduced costs r_j = c_j - c_B · B^-1 A_j; the starting basis has zero costs and B = I
  const r = new Float64Array(n);
  for (let j = 0; j < n; j++) r[j] = cost[j];
  for (let iter = 0; iter < 10_000; iter++) {
    let enter = -1;
    for (let j = 0; j < n; j++) if (r[j] < -EPS) { enter = j; break; }      // Bland: smallest index
    if (enter < 0) break;
    let leave = -1, best = Infinity;
    for (let i = 0; i < m; i++) {
      const a = T[i][enter];
      if (a > EPS) {
        const ratio = T[i][n] / a;
        if (ratio < best - 1e-14 || (Math.abs(ratio - best) <= 1e-14 && basis[i] < basis[leave])) { best = ratio; leave = i; }
      }
    }
    if (leave < 0) return null;                                              // unbounded: cannot happen for this problem
    const piv = T[leave][enter];
    const pr = T[leave];
    for (let j = 0; j <= n; j++) pr[j] /= piv;
    for (let i = 0; i < m; i++) {
      if (i === leave) continue;
      const f = T[i][enter];
      if (f === 0) continue;
      const row = T[i];
      for (let j = 0; j <= n; j++) row[j] -= f * pr[j];
    }
    const f = r[enter];
    for (let j = 0; j < n; j++) r[j] -= f * pr[j];
    basis[leave] = enter;
  }
  let energy = 0;
  const out: { f: string; x: number; e: number }[] = [];
  for (let i = 0; i < m; i++) {
    const x = T[i][n];
    const p = phases[basis[i]];
    energy += x * p.e;
    if (x > 1e-9) out.push({ f: p.f, x, e: p.e });
  }
  out.sort((a, c) => c.x - a.x);
  return { energy, phases: out };
}
