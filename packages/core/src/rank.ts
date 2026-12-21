/**
 * Filters and ranking for searches by need.
 *
 * Version 0.2.0 (review item C1): a search takes material ids and reads each one through the store's view(), which
 * for a candidate is a cursor over the columnar table, so no Material object is built per candidate. Results are
 * RankedRow objects that hold an id and a score; their Material is built only when `m` is read, which the pages do
 * for the rows they show.
 */
import type { Material } from './material.ts';
import type { Ctx, Filters, Need, PropKey, Rule } from './needs.ts';
import { LUNAR, PROPS, SCARCE } from './needs.ts';
import { isMetal } from './chemistry.ts';
import { certainty } from './stability.ts';
import { cornerRange, hardnessChen, hardnessMO, hardnessTian, toughnessNiu } from './properties.ts';
import type { Store } from './store.ts';

export interface Weights { fit: number; cost: number; supply: number; certainty: number; us: number; energy: number; carbon: number; fewer: number; }
export const DEFAULT_WEIGHTS = (): Weights => ({ fit: 3, cost: 1, supply: 1, certainty: 1, us: 0, energy: 0, carbon: 0, fewer: 0 });
export const WEIGHT_KEYS: (keyof Weights)[] = ['fit', 'cost', 'supply', 'certainty', 'us', 'energy', 'carbon', 'fewer'];

/** Calibrated 90% ranges for candidate estimates (factors) and half-widths, from the finder's model metadata. */
export interface Calibration90 { factors: Partial<Record<PropKey, number>>; nuHalf: number; gapHalf: number; }

/** Hardness and toughness models that depend on K and G in opposite directions: ranges come from the corners. */
const CORNER: Partial<Record<PropKey, (K: number, G: number, rho: number, mbar: number) => number | null>> = {
  Hmo: (K, G) => { const E = (9 * K * G) / (3 * K + G), nu = (3 * K - 2 * G) / (2 * (3 * K + G)); return hardnessMO(E, nu); },
  Hc: (K, G) => hardnessChen(K, G),
  kic: (K, G, rho, mbar) => toughnessNiu(K, G, rho, mbar),
  H: (K, G) => hardnessTian(K, G)
};

export function propRange(m: Material, p: PropKey, ctx: Ctx, cal?: Calibration90): [number, number] | null {
  const val = PROPS[p].get(m, ctx);
  if (val == null || !isFinite(val)) return null;
  if (m.kind !== 'candidate' || !cal) return [val, val];
  const f = cal.factors[p === 'zML' ? 'Z' : p];
  if (f) return [val / f, val * f];
  const corner = CORNER[p];
  if (corner && m.K != null && m.G != null && m.rho != null) {
    const fK = cal.factors.K ?? 1, fG = cal.factors.G ?? 1, fr = cal.factors.rho ?? 1;
    const r = cornerRange((K, G, rho) => corner(K, G, rho, m.mbar), [m.K / fK, m.K * fK], [m.G / fG, m.G * fG], [m.rho / fr, m.rho * fr]);
    if (r) return [Math.min(r[0], val), Math.max(r[1], val)];
  }
  if (p === 'nu') return [val - cal.nuHalf, val + cal.nuHalf];
  if (p === 'gap') return [Math.max(0, val - cal.gapHalf), val + cal.gapHalf];
  return [val, val];
}

function inRule(range: [number, number] | null, r: Rule): boolean {
  if (!range) return false;
  if (r.min != null && range[0] < r.min) return false;
  if (r.max != null && range[1] > r.max) return false;
  return true;
}

export function passRule(m: Material, r: Rule, ctx: Ctx, strict: boolean, cal?: Calibration90): boolean {
  const range = (p: PropKey) => strict ? propRange(m, p, ctx, cal) : (() => { const x = PROPS[p].get(m, ctx); return x == null || !isFinite(x) ? null : [x, x] as [number, number]; })();
  if (!inRule(range(r.p), r)) return false;
  // the impedance search asks the finder's machine-learning impedance to pass as well, where there is one
  if (r.p === 'Z' && m.zML != null && !inRule(range('zML'), r)) return false;
  return true;
}

export function passFilters(m: Material, F: Filters): boolean {
  if (F.fluids && m.roomState && m.roomState !== 'solid') return false;
  if (F.radioactive && m.haz.radioactive) return false;
  if (F.reactive && m.haz.reactive) return false;
  if (F.toxic && m.haz.toxic) return false;
  if (F.critical && m.crit.length) return false;
  if (m.nel > F.maxEl) return false;
  if (F.usmade && !(m.uslv != null && m.uslv >= 2)) return false;
  if (F.china && m.cnImp.length) return false;
  if (F.must && !m.comp.some(([s]) => s === F.must)) return false;
  if (F.avoid.length && m.comp.some(([s]) => F.avoid.includes(s))) return false;
  if (F.only === 'lunar' && !m.comp.every(([s]) => LUNAR.has(s))) return false;
  if (F.only === 'metals' && !m.comp.every(([s]) => isMetal(s))) return false;
  if (F.scarce && m.comp.some(([s]) => SCARCE.has(s))) return false;
  if (F.saltFail && m.charge.decisive && m.charge.pass === false) return false;
  if (F.molecular && m.cls === 'molecular') return false;
  if (m.kind === 'candidate') {
    if (F.compounds && m.alloy) return false;
    if (F.inrange && m.ad != null && m.ad > 1) return false;
    if (F.noble && m.noble) return false;
    if (F.mpKnown && m.mp != null) return false;
  }
  return true;
}

/** One ranked result. `m` builds (and the store caches) the full Material on first read. */
export class RankedRow {
  readonly id: number;
  readonly total: number;
  private readonly store: Store;
  private readonly parts: Float32Array;
  private readonly k: number;
  constructor(store: Store, id: number, total: number, parts: Float32Array, k: number) {
    this.store = store; this.id = id; this.total = total; this.parts = parts; this.k = k;
  }
  get m(): Material { return this.store.material(this.id); }
  get s(): Record<keyof Weights, number> {
    const o = {} as Record<keyof Weights, number>;
    WEIGHT_KEYS.forEach((key, i) => { o[key] = this.parts[this.k * WEIGHT_KEYS.length + i]; });
    return o;
  }
  get f(): string { return this.store.formulaOf(this.id); }
}
export type Ranked = RankedRow;

const clamp01 = (x: number) => Math.max(0, Math.min(1, x));

/**
 * Rank the materials with the given ids for a need. Two passes over the feasible rows: the first applies filters,
 * scope and rules and records the raw values; the second normalises them and adds up the weighted score.
 */
export function rankSet(ids: ArrayLike<number>, need: Need, ctx: Ctx, F: Filters, W: Weights, rulesOverride?: Rule[], cal?: Calibration90): RankedRow[] {
  const store = ctx.store;
  const rules = rulesOverride ?? need.rules(ctx.params);
  const n = ids.length;
  const feas = new Int32Array(n);
  const raw = new Float64Array(n), cost = new Float64Array(n), mj = new Float64Array(n), co2 = new Float64Array(n);
  const supply = new Float64Array(n), cert = new Float64Array(n), us = new Float64Array(n), fewer = new Float64Array(n);
  let nf = 0;
  for (let i = 0; i < n; i++) {
    const id = ids[i];
    const m = store.view(id);
    if (!passFilters(m, F)) continue;
    if (need.scope && need.scope(m, ctx)) continue;
    let ok = true;
    for (const r of rules) if (!passRule(m, r, ctx, F.strict, cal)) { ok = false; break; }
    if (!ok) continue;
    feas[nf] = id;
    raw[nf] = need.fitAbs ? clamp01(need.fitAbs(m, ctx)) : need.obj ? need.obj(m, ctx) : 1;
    cost[nf] = Math.log(m.cost ?? NaN); mj[nf] = Math.log(m.mj ?? NaN); co2[nf] = Math.log(m.co2 ?? NaN);
    supply[nf] = m.risk == null ? 0.5 : 1 - (m.risk - 1) / 9;
    cert[nf] = store.certaintyOf(id, m);
    us[nf] = m.us;
    fewer[nf] = m.nel <= 2 ? 1 : 0.4;
    nf++;
  }
  if (!nf) return [];
  const span = (a: Float64Array) => { let lo = Infinity, hi = -Infinity; for (let i = 0; i < nf; i++) { const x = a[i]; if (isFinite(x)) { if (x < lo) lo = x; if (x > hi) hi = x; } } return [lo, hi] as const; };
  const fitScore = (() => {
    if (need.fitAbs || !need.obj) return (i: number) => raw[i];
    const [lo, hi] = span(raw);
    return (i: number) => (isFinite(raw[i]) ? (hi > lo ? (raw[i] - lo) / (hi - lo) : 1) : 0);
  })();
  const lowIsGood = (a: Float64Array) => { const [lo, hi] = span(a); return (i: number) => (!isFinite(a[i]) ? 0.5 : hi > lo ? 1 - (a[i] - lo) / (hi - lo) : 1); };
  const scCost = lowIsGood(cost), scMJ = lowIsGood(mj), scCO2 = lowIsGood(co2);
  const K = WEIGHT_KEYS.length;
  const parts = new Float32Array(nf * K);
  const total = new Float64Array(nf);
  let den = 0;
  for (const key of WEIGHT_KEYS) den += W[key];
  for (let i = 0; i < nf; i++) {
    const s = [fitScore(i), scCost(i), supply[i], cert[i], us[i], scMJ(i), scCO2(i), fewer[i]];
    let num = 0;
    for (let k = 0; k < K; k++) { parts[i * K + k] = s[k]; num += W[WEIGHT_KEYS[k]] * s[k]; }
    total[i] = den ? num / den : s[0];
  }
  const order = Array.from({ length: nf }, (_, i) => i);
  order.sort((a, b) => total[b] - total[a] || store.formulaOf(feas[a]).localeCompare(store.formulaOf(feas[b])));
  return order.map(i => new RankedRow(store, feas[i], total[i], parts, i));
}

/** Why a material is not in a need's results: the first rule, filter or scope condition it fails. */
export function whyNot(m: Material, need: Need, ctx: Ctx, F: Filters, cal?: Calibration90): string | null {
  if (!passFilters(m, F)) {
    if (F.fluids && m.roomState && m.roomState !== 'solid') return `It is a ${m.roomState} at room temperature, and searches leave gases and liquids out (the "gases and liquids" filter).`;
    return 'A filter hides it (see the filter pills).';
  }
  const sc = need.scope?.(m, ctx);
  if (sc) return sc;
  for (const r of need.rules(ctx.params)) {
    if (!passRule(m, r, ctx, F.strict, cal)) {
      const val = PROPS[r.p].get(m, ctx);
      const lab = PROPS[r.p].label;
      const limits = `${r.min != null ? 'at least ' + +r.min.toPrecision(3) : ''}${r.min != null && r.max != null ? ' and ' : ''}${r.max != null ? 'at most ' + +r.max.toPrecision(3) : ''}`;
      if (val == null) return `${lab} is not known for it.`;
      if (r.p === 'Z' && m.zML != null) return `${lab} is ${+val.toPrecision(3)} MRayl and the machine-learning estimate is ${+m.zML.toPrecision(3)} MRayl; the rule asks both to be ${limits}.`;
      return `${lab} is ${+val.toPrecision(3)}${PROPS[r.p].unit ? ' ' + PROPS[r.p].unit : ''}; the rule asks for ${limits}.`;
    }
  }
  return null;
}

