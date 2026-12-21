/** Calibrated 90% ranges for the finder's property estimates, read from the model metadata in meta.json. */
import type { Calibration90 } from './rank.ts';
import type { Meta } from './types.ts';

const num = (x: unknown): number | undefined => (typeof x === 'number' && isFinite(x) ? x : undefined);

/** Factors for multiplicative ranges (value ÷ f to value × f) and half-widths for additive ones. */
export function calibration90(meta: Meta | null): Calibration90 {
  const m: any = meta?.models ?? {};
  const a = m.acoustic ?? {}, d = m.derived ?? {}, g = m.band_gap ?? {};
  const f = (o: any) => num(o?.conformal90_factor);
  const factors: Calibration90['factors'] = {};
  const put = (k: keyof Calibration90['factors'], v: number | undefined) => { if (v) factors[k] = v; };
  put('Z', f(a.Z)); put('rho', f(a.rho)); put('K', f(a.K)); put('G', f(a.G));
  put('VL', f(d.V_L)); put('VS', f(d.V_S)); put('E', f(d.E)); put('pugh', f(d.pugh));
  put('H', f(d.hardness_tian)); put('debye', f(d.debye_K)); put('Er', f(d.E_over_rho));
  return {
    factors,
    nuHalf: num(d.poisson?.conformal90_halfwidth) ?? 0.064,
    gapHalf: num(g.shipped_interval90_eV) ?? 1.24
  };
}

/** Half-width of the formation-energy model's 90% range, eV/atom. */
export function formationHalfWidth(meta: Meta | null): number {
  return num((meta?.models as any)?.formation?.conformal90_halfwidth) ?? 0.19;
}
