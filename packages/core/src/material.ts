/** Material records: one shape for elements, known compounds, finder candidates and formulas a user types. */
import type { Composition } from './formula.ts';
import { compKey, formatFormula, systemKey } from './formula.ts';
import type { Derived } from './properties.ts';
import { derive, gapFit, massAttenuationAll } from './properties.ts';
import type { ChargeBalance, CompoundClass } from './chemistry.ts';
import { chargeBalance, classify } from './chemistry.ts';
import type { ElementRow, MaterialKind } from './types.ts';

export interface Material extends Derived {
  kind: MaterialKind;
  id: number;
  /** formula as displayed (electropositive element first, reduced) */
  f: string;
  key: string;
  system: string;
  comp: [string, number][];
  nel: number;
  mbar: number;
  zbar: number;
  wH: number;
  wfrac: [string, number][];
  rho: number | null; K: number | null; G: number | null;
  /** chance of a band gap (percent); for known compounds 100 or 0 from the DFT gap */
  gp: number | null;
  /** PBE band gap (eV) */
  gap: number | null;
  /** AFLOW-fitted gap estimate (eV) */
  gapFit: number | null;
  /** measured band gap (eV), where one is on record */
  gapX: number | null;
  /** source key of the measured gap (meta.gap_sources) */
  gapXSrc: string | null;
  /** the finder's machine-learning impedance (MRayl), shown beside the value from density and moduli (review item E) */
  zML: number | null;
  /** mass attenuation coefficients (cm2/g) at the table energies (properties.ATTENUATION_KEV) */
  muRho4: number[] | null;
  /** why properties computed for a solid at 0 K may not hold at room temperature, or null */
  melt: string | null;
  /** state of an element at room temperature (solid, liquid, gas); null for compounds */
  roomState: string | null;
  /** hull distance in the finder's original reference (eV/atom) */
  ea: number | null;
  /** hull distance against the rebuilt reference (eV/atom), model formation energy */
  ea2: number | null;
  /** predicted formation energy (eV/atom) */
  ef: number | null;
  /** DFT formation energy in OQMD and DFT hull distance against the rebuilt reference (eV/atom) */
  oq: number | null; oqh: number | null;
  /** Materials Project formation energy and decomposition energy (eV/atom; negative means on the hull) */
  mp: number | null; mpd: number | null;
  dec: string; dec2: string;
  dd: number | null; ad: number | null; run: number | null; sp: string;
  kap: number | null; alpha: number | null;
  cls: CompoundClass;
  charge: ChargeBalance;
  // sourcing
  cost: number | null; us: number; risk: number | null; crit: string[]; haz: Record<string, boolean>;
  mj: number | null; co2: number | null; uslv: number | null; cnImp: string[];
  org: boolean; noble: boolean; alloy: boolean;
}

export interface ElementLookup {
  bySym: Map<string, ElementRow>;
}

/** Price per kg of the element: USGS MCS value on the row, if one is recorded. Legacy `price` is unused. */
export function elementPrice(e: ElementRow): number | null {
  if (e.src?.pr?.src === 'usgs' && e.src.pr.usd != null) return e.src.pr.usd;
  return null;
}

/** Elements that melt near room temperature (Hg is liquid; Ga, Cs and Rb melt below 40 °C). */
export const LOW_MELTING = new Set(['Hg', 'Ga', 'Cs', 'Rb']);
export const LOW_DEBYE_K = 120;

/** The low-melting and soft-lattice warning (review item C3 of the plan): a Debye temperature below 120 K, or more
 * than 25% by weight of mercury, gallium, caesium and rubidium together. Not applied to elements, whose values are
 * handbook values at room temperature. */
export function meltReason(kind: MaterialKind, debye: number | null, wfrac: [string, number][]): string | null {
  if (kind === 'element') return null;
  const w = wfrac.reduce((t, [s, x]) => t + (LOW_MELTING.has(s) ? x : 0), 0);
  const soft = debye != null && debye < LOW_DEBYE_K;
  const heavy = w > 0.25;
  if (!soft && !heavy) return null;
  const why: string[] = [];
  if (heavy) why.push(`${Math.round(w * 100)}% of its weight is mercury, gallium, caesium or rubidium, elements that melt near room temperature`);
  if (soft) why.push(`its Debye temperature is ${Math.round(debye!)} K, below ${LOW_DEBYE_K} K, which means a very soft lattice`);
  return `Probably soft or low-melting: ${why.join(', and ')}. The densities and elastic constants behind its properties describe a solid at 0 K and may not hold at room temperature.`;
}

export function buildMaterial(
  kind: MaterialKind, id: number, comp: Composition, L: ElementLookup,
  props: Partial<Material> & { rho?: number | null; K?: number | null; G?: number | null }
): Material {
  const el = (s: string) => L.bySym.get(s);
  const entries = [...comp];
  let atoms = 0, mass = 0;
  for (const [s, n] of entries) { atoms += n; mass += n * (el(s)?.mass ?? 0); }
  const mbar = mass / atoms;
  const wfrac: [string, number][] = entries.map(([s, n]) => [s, (n * (el(s)?.mass ?? 0)) / mass]);
  let cost = 0, zbar = 0, us = 0, rmax = 0, mj = 0, co2 = 0, lvMin = 3;
  let costAll = true, mjAll = true, co2All = true, lvAll = true;
  const crit: string[] = [], haz: Record<string, boolean> = {}, cnImp: string[] = [];
  let wH = 0;
  wfrac.forEach(([s, w]) => {
    const e = el(s);
    if (!e) return;
    const src = e.src, lv = src ? src.lv : null, p = elementPrice(e);
    if (p == null) costAll = false; else cost += w * p;
    zbar += w * e.Z;
    us += w * (lv == null ? 0.5 : lv / 3);
    if (lv == null) lvAll = false; else lvMin = Math.min(lvMin, lv);
    if (src?.en) mj += w * src.en.v; else mjAll = false;
    if (src?.g) co2 += w * src.g.v; else co2All = false;
    if (src && src.cn.st === 'control' && lv != null && lv <= 2) cnImp.push(s);
    if (e.risk != null) rmax = Math.max(rmax, e.risk);
    if (e.crit) crit.push(s);
    for (const h of e.haz) if (h.compound !== false) haz[h.cls] = true;
    if (s === 'H') wH = 100 * w;
  });
  const chem = (s: string) => {
    const e = el(s);
    return e ? { sym: e.sym, Z: e.Z, X: e.X, ox: e.ox } : undefined;
  };
  const cls = classify(comp, chem);
  const has = (s: string) => comp.has(s);
  const rho = props.rho ?? null, K = props.K ?? null, G = props.G ?? null;
  const d = derive(K, G, rho, mbar);
  const gap = props.gap ?? null;
  const muRho4 = massAttenuationAll(wfrac, s => el(s)?.mu);
  const m: Material = {
    ...d,
    kind, id,
    f: formatFormula(comp, s => el(s)),
    key: compKey(comp),
    system: systemKey(comp.keys()),
    comp: entries,
    nel: entries.length,
    mbar, zbar, wH, wfrac,
    rho, K, G,
    gp: props.gp ?? null,
    gap,
    gapFit: gapFit(gap),
    gapX: props.gapX ?? null,
    gapXSrc: props.gapXSrc ?? null,
    zML: props.zML ?? null,
    muRho4,
    melt: null,
    roomState: props.roomState ?? null,
    ea: props.ea ?? null, ea2: props.ea2 ?? null, ef: props.ef ?? null,
    oq: props.oq ?? null, oqh: props.oqh ?? null, mp: props.mp ?? null, mpd: props.mpd ?? null,
    dec: props.dec ?? '', dec2: props.dec2 ?? '',
    dd: props.dd ?? null, ad: props.ad ?? null, run: props.run ?? null, sp: props.sp ?? '',
    kap: props.kap ?? null, alpha: props.alpha ?? null,
    cls,
    charge: chargeBalance(comp, cls, chem),
    cost: costAll ? cost : null, us, risk: rmax || null, crit, haz,
    mj: mjAll ? mj : null, co2: co2All ? co2 : null, uslv: lvAll ? lvMin : null, cnImp,
    org: has('C') && has('H'),
    noble: (has('Kr') || has('Xe')) && !has('F') && !has('O'),
    alloy: props.ef != null ? props.ef > -0.05 : false
  };
  // values that are given directly (measured element data, AFLOW Debye temperatures) override the derived ones
  if (props.Z != null) m.Z = props.Z;
  if (props.VL != null) m.VL = props.VL;
  if (props.debye != null) m.debye = props.debye;
  m.melt = meltReason(kind, m.debye, wfrac);
  return m;
}

/** Relative difference between the finder's machine-learning impedance and the value from density and moduli. */
export function impedanceGap(m: Pick<Material, 'Z' | 'zML'>): number | null {
  if (m.Z == null || m.zML == null || !(m.Z > 0)) return null;
  return m.zML / m.Z - 1;
}
export const IMPEDANCE_LABEL_AT = 0.05;

/** Mass attenuation coefficient and linear attenuation at one of the table energies. */
export function attenuationOf(m: Material, _L: ElementLookup, energyIndex: number): { muRho: number | null; mu: number | null; hvlCm: number | null } {
  const muRho = m.muRho4?.[energyIndex] ?? null;
  const mu = muRho != null && m.rho ? muRho * m.rho : null;
  return { muRho, mu, hvlCm: mu ? Math.LN2 / mu : null };
}
