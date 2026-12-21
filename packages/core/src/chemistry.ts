/**
 * Kinds of compound and charge balance applied by kind.
 *
 * Why by kind: only 37% of known inorganic compounds pass a charge-balance test with common oxidation
 * states (Antoniuk et al., npj Computational Materials 9, 155, 2023), so the test is weak as a global rule.
 * For compounds built only from metals that occur in one oxidation state and simple anions (fluoride,
 * chloride, bromide, iodide, oxide, nitride, hydride) a failure means the composition cannot be an ordinary
 * salt, so there the test is decisive. For variable-valence metals and chalcogenides it is a hint only.
 * For metals, intermetallics, borides, carbides, silicides, pnictides and molecular compounds it does not apply.
 *
 * Oxidation states: SMACT 4 (MIT licence), ICSD 2024 list filtered to states with more than 5 reports.
 * A metal counts as fixed-valence when at least 95% of its ICSD 2024 reports with a positive state use one
 * state (our threshold, computed from SMACT's report counts).
 *
 * Version 0.1.0 (review item A3): a lighter, less electronegative halogen may be the positive centre when a more
 * electronegative halogen is present (I in ICl2− and ICl4−, Br in BrF4−, Cl in ClF4−); iodine- and bromine-rich
 * compositions are never decisive failures (polyiodides such as Cs2I8 exist); complex fluoride salts (LiPF6,
 * LiBF4, KSbF6) are ionic with a positive centre; ammonium salts get their own class; the electronegativity test
 * allows 0.3 of overlap (lead telluride and the tellurides of molybdenum, tungsten and the platinum metals); and the
 * example states are chosen by how often each state is reported in the ICSD.
 */
import type { Composition } from './formula.ts';
import { integerCounts } from './formula.ts';

export const NONMETALS = new Set(['H', 'He', 'C', 'N', 'O', 'F', 'Ne', 'P', 'S', 'Cl', 'Ar', 'Se', 'Br', 'Kr', 'I', 'Xe', 'Rn', 'Og']);
export const METALLOIDS = new Set(['B', 'Si', 'Ge', 'As', 'Sb', 'Te']);
export const HALOGENS = new Set(['F', 'Cl', 'Br', 'I']);
export const NOBLE_GASES = new Set(['He', 'Ne', 'Ar', 'Kr', 'Xe', 'Rn', 'Og']);
export const CHALCOGENS = new Set(['S', 'Se', 'Te']);
export const SIMPLE_ANIONS = new Set(['F', 'Cl', 'Br', 'I', 'O', 'N', 'H']);
export const PLATINUM_GROUP = new Set(['Ru', 'Rh', 'Pd', 'Os', 'Ir', 'Pt']);
export const ALKALI = new Set(['Li', 'Na', 'K', 'Rb', 'Cs', 'Fr']);
export const ALKALINE_EARTH = new Set(['Be', 'Mg', 'Ca', 'Sr', 'Ba', 'Ra']);
export const RARE_EARTHS = new Set(['Sc', 'Y', 'La', 'Ce', 'Pr', 'Nd', 'Pm', 'Sm', 'Eu', 'Gd', 'Tb', 'Dy', 'Ho', 'Er', 'Tm', 'Yb', 'Lu']);
export const ACTINIDES = new Set(['Ac', 'Th', 'Pa', 'U', 'Np', 'Pu', 'Am', 'Cm', 'Bk', 'Cf', 'Es', 'Fm', 'Md', 'No', 'Lr']);
/** Transition metals that are often wrongly metallic in plain PBE when bonded to O, S, Se or F (Mott insulators). */
export const MOTT_PRONE = new Set(['V', 'Cr', 'Mn', 'Fe', 'Co', 'Ni', 'Cu']);
/** SMACT's mixed-valence elements (smact.screening). */
export const MIXED_VALENCE = new Set(['Fe', 'Mn', 'Co', 'Cu', 'Ni', 'V', 'Ti', 'Cr', 'Nb', 'Mo', 'W', 'Re', 'Ru', 'Os', 'Pd', 'Ag', 'Au', 'Sn', 'Sb', 'Bi', 'Ce', 'Eu', 'Yb', 'U', 'Pb', 'Tl', 'Hg', 'Sm', 'Tm']);
export const FIXED_SHARE = 0.95;
/** Electronegativity overlap allowed between the most electronegative cation and the least electronegative anion
 * (Pauling scale). Pb (2.33) against Te (2.1) needs 0.23; W (2.36) needs 0.26. */
export const PAULING_TOLERANCE = 0.3;
/** Centres of complex fluoride anions: BF4−, SiF6 2−, GeF6 2−, PF6−, AsF6−, SbF6−. */
export const FLUORO_CENTRES = new Set(['B', 'Si', 'Ge', 'P', 'As', 'Sb']);

/** Compositions that are gases, liquids or molecular solids at room temperature (a curated list, reduced formulas). */
export const MOLECULAR = new Set([
  'CO', 'CO2', 'C3O2', 'CS2', 'COS', 'CN', 'HCN', 'SiF4', 'SiCl4', 'SiH4', 'SiHCl3', 'GeH4', 'GeCl4', 'SF6', 'SF4', 'S2Cl2', 'SCl2',
  'SO2', 'SO3', 'SOCl2', 'SO2Cl2', 'BF3', 'BCl3', 'BBr3', 'BH3', 'NF3', 'NCl3', 'NH3', 'N2H4', 'NO', 'NO2', 'N2O', 'CF4', 'CCl4',
  'PF3', 'PF5', 'PCl3', 'PCl5', 'POCl3', 'PH3', 'P2O5', 'P4S3', 'AsH3', 'AsF5', 'AsF3', 'SbF5', 'HF', 'HCl', 'HBr', 'HI', 'H2S',
  'H2Se', 'H2O', 'H2O2', 'OF2', 'O2F2', 'ClF', 'ClF3', 'ClF5', 'BrF3', 'BrF5', 'IF5', 'IF7', 'Cl2O', 'ClO2', 'Cl2O7', 'XeF2',
  'XeF4', 'XeF6', 'KrF2', 'SeF6', 'TeF6', 'WF6', 'MoF6', 'UF6', 'ReF6', 'ReF7', 'OsF6', 'IrF6', 'PtF6', 'OsO4', 'RuO4', 'Mn2O7',
  'TiCl4', 'SnCl4', 'VCl4', 'CrO2Cl2', 'COCl2', 'CH4'
]);
/** All-nonmetal compositions that are extended solids rather than molecules. */
export const NETWORK_SOLIDS = new Set(['C3N4', 'P3N5', 'PN', 'SeO2']);

export type CompoundClass =
  | 'element' | 'metallic' | 'molecular' | 'network' | 'ionic-fixed' | 'ionic-variable' | 'ammonium' | 'other';

export interface ElementChem {
  sym: string;
  Z: number;
  X: number | null;
  ox: { ox: number[]; dom: number | null; domShare: number | null; counts?: Record<string, number> } | null;
}

export const isMetal = (s: string) => !NONMETALS.has(s) && !METALLOIDS.has(s);

export function isFixedValence(e: ElementChem | undefined): boolean {
  return !!e && isMetal(e.sym) && !MIXED_VALENCE.has(e.sym) && !!e.ox && e.ox.dom != null && (e.ox.domShare ?? 0) >= FIXED_SHARE;
}

export const CLASS_TEXT: Record<CompoundClass, string> = {
  element: 'a single element',
  metallic: 'metals only (a metal or an intermetallic compound)',
  molecular: 'probably molecular or volatile at room temperature',
  network: 'nonmetals only, as an extended covalent solid',
  'ionic-fixed': 'a salt, oxide or oxysalt of metals that occur in one oxidation state',
  'ionic-variable': 'an ionic compound (salt, oxide, oxysalt or chalcogenide) with a variable-valence metal',
  ammonium: 'an ammonium salt (NH4+ with an anion such as chloride, nitrate or sulfate)',
  other: 'a boride, carbide, silicide, germanide, pnictide or similar compound with metals'
};

/** Whole number of ammonium groups when the composition is an ammonium salt (NH4Cl, NH4NO3, (NH4)2SO4), else 0. */
export function ammoniumGroups(comp: Composition): number {
  if (!comp.has('N') || !comp.has('H')) return 0;
  const ints = integerCounts(comp);
  if (!ints) return 0;
  const h = ints.get('H')!, n = ints.get('N')!;
  if (h % 4 !== 0 || h / 4 > n) return 0;
  const k = h / 4;
  const rest = new Map(ints);
  rest.delete('H');
  if (n === k) rest.delete('N'); else rest.set('N', n - k);
  const syms = [...rest.keys()];
  if (!syms.length || syms.some(isMetal)) return 0;
  // the rest must be a simple anion (halide, sulfide) or an oxyanion (nitrate, sulfate, phosphate, perchlorate)
  if (syms.every(x => HALOGENS.has(x) || x === 'S' || x === 'Se')) return k;
  const o = rest.get('O') ?? 0, formers = syms.filter(x => x !== 'O');
  const nf = formers.reduce((t, x) => t + rest.get(x)!, 0);
  if (o && formers.every(x => OXYANION_FORMERS.has(x)) && o >= 2 * nf) return k;
  return 0;
}

/** Metals with fluorine and a complex-fluoride centre, at least four F per centre (LiPF6, LiBF4, KSbF6, Na2SiF6). */
export function isFluoroSalt(comp: Composition): boolean {
  const syms = [...comp.keys()];
  if (!comp.has('F') || !syms.some(isMetal)) return false;
  const others = syms.filter(x => !isMetal(x) && x !== 'F');
  if (!others.length || !others.every(x => FLUORO_CENTRES.has(x))) return false;
  const nc = others.reduce((t, x) => t + comp.get(x)!, 0);
  return comp.get('F')! >= 4 * nc - 1e-9;
}

function reducedFormulaAlpha(ints: Map<string, number>): string {
  // for the molecular list: reduced formula in conventional order is not needed, compare by element multiset
  return [...ints].sort(([a], [b]) => (a < b ? -1 : 1)).map(([e, n]) => e + n).join('');
}

const MOLECULAR_KEYS: Set<string> = (() => {
  const out = new Set<string>();
  const re = /([A-Z][a-z]?)(\d*)/g;
  for (const f of MOLECULAR) {
    const m = new Map<string, number>();
    for (const g of f.matchAll(re)) m.set(g[1], (m.get(g[1]) ?? 0) + (g[2] ? parseInt(g[2], 10) : 1));
    const ints = integerCounts(m)!;
    out.add(reducedFormulaAlpha(ints));
  }
  return out;
})();
const NETWORK_KEYS: Set<string> = (() => {
  const out = new Set<string>();
  const re = /([A-Z][a-z]?)(\d*)/g;
  for (const f of NETWORK_SOLIDS) {
    const m = new Map<string, number>();
    for (const g of f.matchAll(re)) m.set(g[1], (m.get(g[1]) ?? 0) + (g[2] ? parseInt(g[2], 10) : 1));
    const ints = integerCounts(m);
    if (ints) out.add(reducedFormulaAlpha(ints));
  }
  return out;
})();

export function isMolecular(comp: Composition): { molecular: boolean; why: string } {
  const ints = integerCounts(comp);
  const syms = [...comp.keys()];
  if (ints && MOLECULAR_KEYS.has(reducedFormulaAlpha(ints))) return { molecular: true, why: 'listed as a gas, liquid or molecular solid at room temperature' };
  const allNonmetal = syms.every(s => NONMETALS.has(s) || METALLOIDS.has(s));
  if (allNonmetal && syms.length > 1) {
    if (ints && NETWORK_KEYS.has(reducedFormulaAlpha(ints))) return { molecular: false, why: '' };
    const ammonium = comp.has('N') && comp.has('H') && Math.abs((comp.get('H')! / comp.get('N')!) - 4) < 1e-9;
    if (!ammonium && syms.some(s => HALOGENS.has(s) || s === 'H')) {
      return { molecular: true, why: 'nonmetals only, with hydrogen or a halogen: compounds like this are almost all molecular' };
    }
    if (!syms.some(s => s === 'B' || s === 'Si' || s === 'Ge') && syms.every(s => ['C', 'N', 'O', 'S', 'Se', 'P', 'He', 'Ne', 'Ar', 'Kr', 'Xe', 'Rn'].includes(s))) {
      return { molecular: true, why: 'nonmetals only, without boron, silicon or germanium to build a network: most such compounds are molecular' };
    }
  }
  // binary metal halides with many halogens per metal (TiCl4, WF6 and similar)
  if (syms.length === 2) {
    const metal = syms.find(isMetal);
    const hal = syms.find(s => HALOGENS.has(s));
    if (metal && hal && !ALKALI.has(metal) && !ALKALINE_EARTH.has(metal) && !RARE_EARTHS.has(metal)) {
      const ratio = comp.get(hal)! / comp.get(metal)!;
      if ((hal === 'F' && ratio >= 5) || (hal !== 'F' && ratio >= 4)) {
        return { molecular: true, why: `a ${ratio}-to-1 halide of ${metal}: halides this rich in halogen are usually volatile molecular compounds` };
      }
    }
  }
  return { molecular: false, why: '' };
}

export function classify(comp: Composition, el: (s: string) => ElementChem | undefined): CompoundClass {
  const syms = [...comp.keys()];
  if (syms.length === 1) return 'element';
  if (syms.every(isMetal)) return 'metallic';
  if (ammoniumGroups(comp) > 0) return 'ammonium';
  if (isMolecular(comp).molecular) return 'molecular';
  const metals = syms.filter(isMetal);
  if (!metals.length) return 'network';
  const nonmetals = syms.filter(s => !isMetal(s));
  if (nonmetals.some(s => NOBLE_GASES.has(s))) return 'other';
  if (nonmetals.every(s => SIMPLE_ANIONS.has(s))) {
    return metals.every(m => isFixedValence(el(m))) ? 'ionic-fixed' : 'ionic-variable';
  }
  if (isOxysalt(comp) || isFluoroSalt(comp)) return metals.every(m => isFixedValence(el(m))) ? 'ionic-fixed' : 'ionic-variable';
  if (nonmetals.every(s => SIMPLE_ANIONS.has(s) || CHALCOGENS.has(s))) return 'ionic-variable';
  return 'other';
}

/** Elements that form oxyanions (phosphate, silicate, borate, carbonate, nitrate, sulfate and so on). */
export const OXYANION_FORMERS = new Set(['B', 'C', 'N', 'Si', 'P', 'S', 'Se', 'Te', 'As', 'Sb', 'Ge', 'Cl', 'Br', 'I']);

/**
 * Metals with oxygen (or sulfur or selenium) and oxyanion formers, with at least two anion atoms per former:
 * a salt of oxyanions (phosphate, silicate, borate, sulfate...) or thio- and seleno-anions (thiophosphate...).
 */
export function isOxysalt(comp: Composition): boolean {
  const syms = [...comp.keys()];
  if (!syms.some(isMetal)) return false;
  const A = comp.has('O') ? 'O' : comp.has('S') ? 'S' : comp.has('Se') ? 'Se' : null;
  if (!A) return false;
  const formers = syms.filter(s => !isMetal(s) && s !== A && s !== 'F' && s !== 'H');
  if (!formers.length || !formers.every(s => OXYANION_FORMERS.has(s) && s !== A)) return false;
  const nf = formers.reduce((t, s) => t + comp.get(s)!, 0);
  return comp.get(A)! >= 2 * nf - 1e-9;
}

export interface ChargeBalance {
  /** whether the test applies to this kind of compound */
  applies: boolean;
  /** whether a failure rules the composition out (simple salts of fixed-valence metals) */
  decisive: boolean;
  /** true balances, false does not, null not tested */
  pass: boolean | null;
  /** the most ordinary assignment that balances, as element to oxidation states (several for mixed valence) */
  states?: Record<string, number[]>;
  note: string;
}

interface Total { used: number[]; cost: number; }

/** Cost of using oxidation state st for an element: minus the log of its share of ICSD reports (with one added to
 * every count so unreported states are possible but expensive), or the distance from the usual state when the
 * element has no report counts. */
export type StateCost = (st: number) => number;
function stateCostFor(e: ElementChem | undefined, usual: number): StateCost {
  const counts = e?.ox?.counts;
  if (!counts) return st => Math.abs(st - usual);
  const states = Object.keys(counts).map(Number);
  const pos = states.filter(x => x > 0), neg = states.filter(x => x < 0);
  const tot = (list: number[]) => list.reduce((t, x) => t + (counts[String(x)] ?? 0), 0);
  const tp = tot(pos), tn = tot(neg);
  return st => {
    const sameSign = st > 0 ? pos : neg;
    const total = st > 0 ? tp : tn;
    const c = counts[String(st)] ?? 0;
    return -Math.log((c + 1) / (total + sameSign.length + 1));
  };
}
interface ElementOption { sym: string; sign: 1 | -1; totals: Map<number, Total>; }

/**
 * Achievable total charges for n atoms taking states from `states`, keeping for each total the combination
 * closest to the element's usual state (cost = sum of distances from it).
 */
function totalsFor(n: number, states: number[], mixed: boolean, cost: StateCost): Map<number, Total> {
  const out = new Map<number, Total>();
  const better = (map: Map<number, Total>, sum: number, t: Total) => { const o = map.get(sum); if (!o || t.cost < o.cost - 1e-12) map.set(sum, t); };
  if (!mixed || n === 1) {
    for (const st of states) better(out, n * st, { used: Array(n).fill(st), cost: n * cost(st) });
    return out;
  }
  let layer = new Map<number, Total>([[0, { used: [], cost: 0 }]]);
  for (let k = 0; k < n; k++) {
    const next = new Map<number, Total>();
    for (const [sum, t] of layer) for (const st of states) better(next, sum + st, { used: [...t.used, st], cost: t.cost + cost(st) });
    layer = next;
  }
  return layer;
}

const ANION_STATES: Record<string, number[]> = { F: [-1], Cl: [-1], Br: [-1], I: [-1], O: [-2], N: [-3], H: [-1, 1], S: [-2], Se: [-2], Te: [-2] };
const SUPEROXIDE = new Set(['Na', 'K', 'Rb', 'Cs']);

/** Charge balance with the Pauling electronegativity test, following SMACT's logic, applied by kind of compound. */
export function chargeBalance(comp: Composition, cls: CompoundClass, el: (s: string) => ElementChem | undefined): ChargeBalance {
  if (cls !== 'ionic-fixed' && cls !== 'ionic-variable') {
    const why: Record<string, string> = {
      element: 'not applicable to a single element',
      ammonium: 'not tested: ammonium salts carry the NH4+ ion, which the oxidation-state test does not model',
      metallic: 'not applicable: metals and intermetallics are not held together by ionic charges',
      molecular: 'not applicable: covalent molecules',
      network: 'not applicable: covalent network solid',
      other: 'not applicable: borides, carbides, silicides, pnictides and Zintl phases often do not balance with common oxidation states'
    };
    return { applies: false, decisive: false, pass: null, note: why[cls] ?? 'not applicable' };
  }
  const ints = integerCounts(comp, 12);
  if (!ints) return { applies: false, decisive: false, pass: null, note: 'not tested: the counts are not a ratio of small whole numbers' };
  const fixed = cls === 'ionic-fixed';
  const syms = [...ints.keys()];
  const X = (s: string) => el(s)?.X ?? null;

  // superoxides and ozonides of the heavy alkali metals (KO2, RbO2, CsO3) carry O2- and O3- ions
  if (syms.length === 2 && ints.has('O') && SUPEROXIDE.has(syms.find(x => x !== 'O')!)) {
    const ratio = ints.get('O')! / ints.get(syms.find(x => x !== 'O')!)!;
    if (ratio === 2 || ratio === 3) return { applies: true, decisive: fixed, pass: true, note: `balances as a ${ratio === 2 ? 'superoxide (O2−)' : 'ozonide (O3−)'}` };
  }

  const hasOxyAnion = syms.some(t => t === 'O' || t === 'S' || t === 'Se');
  const fluoro = isFluoroSalt(ints);
  /** a lighter halogen may be positive beside a more electronegative halogen (I in ICl4−, Br in BrF4−) */
  const halogenCentre = (s: string) => HALOGENS.has(s) && s !== 'F' && syms.some(t => t !== s && HALOGENS.has(t) && (X(t) ?? 0) > (X(s) ?? 9));
  const usualOf = (s: string, sign: 1 | -1): number => {
    const e = el(s);
    if (isMetal(s)) return e?.ox?.dom ?? (e?.ox?.ox ?? []).find(x => x > 0) ?? 0;
    if (sign > 0) return Math.max(0, ...(e?.ox?.ox ?? []));          // oxyanion centres usually take their highest state
    return (ANION_STATES[s] ?? [e?.ox?.ox?.find(x => x < 0) ?? 0])[0];
  };

  const attempt = (relaxed: boolean, azide = false): { found: Record<string, number[]> | null; missing: string[] } => {
    const statesOf = (s: string): number[] => {
      const e = el(s);
      const all = e?.ox?.ox ?? [];
      if (azide && s === 'N') return [-1];
      if (isMetal(s)) {
        if (fixed) return e?.ox?.dom != null ? [e.ox.dom] : [];
        return all.filter(x => x > 0);
      }
      let base = ANION_STATES[s] ?? all.filter(x => x < 0);
      // peroxide oxygen and polychalcogenide anions (-1) only in the second pass, never beside an oxyanion former
      if (relaxed && (s === 'O' || CHALCOGENS.has(s)) && !syms.some(t => t !== s && t !== 'O' && OXYANION_FORMERS.has(t) && (X(t) ?? 9) < (X(s) ?? 0))) base = [...base, -1];
      // a nonmetal can be the positive centre of an oxyanion (P in phosphate), of a thio-anion (Te in TeS3), of a
      // complex fluoride (P in PF6−) or of an interhalogen anion (I in ICl2−)
      const lessThanAnAnion = syms.some(t => t !== s && (t === 'O' || t === 'S' || t === 'Se') && (X(t) ?? 0) > (X(s) ?? 9));
      const canBePositive = s !== 'O' && s !== 'F' && (
        (hasOxyAnion && lessThanAnAnion && (ints.has('O') || !HALOGENS.has(s))) ||
        (fluoro && FLUORO_CENTRES.has(s)) ||
        halogenCentre(s));
      return canBePositive ? [...new Set([...base, ...all.filter(x => x > 0)])] : base;
    };
    const elems = syms.map(s => ({ sym: s, n: azide && s === 'N' ? ints.get(s)! / 3 : ints.get(s)!, states: statesOf(s) }));
    const missing = elems.filter(e => !e.states.length).map(e => e.sym);
    if (missing.length) return { found: null, missing };

    let best: { rec: Record<string, number[]>; cost: number } | null = null;
    const k = elems.length;
    for (let mask = 1; mask < (1 << k) - 1; mask++) {
      const opts: ElementOption[] = [];
      let ok = true;
      for (let j = 0; j < k; j++) {
        const sign: 1 | -1 = (mask >> j) & 1 ? 1 : -1;
        const st = elems[j].states.filter(x => Math.sign(x) === sign);
        if (!st.length) { ok = false; break; }
        const mixed = !fixed && MIXED_VALENCE.has(elems[j].sym) && elems[j].n <= 12;
        opts.push({ sym: elems[j].sym, sign, totals: totalsFor(elems[j].n, st, mixed, stateCostFor(el(elems[j].sym), usualOf(elems[j].sym, sign))) });
      }
      if (!ok) continue;
      // Pauling test: every cation less electronegative than every anion, within the tolerance
      const cat = opts.filter(o => o.sign > 0).map(o => X(o.sym));
      const an = opts.filter(o => o.sign < 0).map(o => X(o.sym));
      if (cat.some(x => x == null) || an.some(x => x == null)) continue;
      if (Math.max(...(cat as number[])) >= Math.min(...(an as number[])) + PAULING_TOLERANCE) continue;
      // sumset search for a total of zero, keeping the least unusual assignment
      let reach = new Map<number, { rec: Record<string, number[]>; cost: number }>([[0, { rec: {}, cost: 0 }]]);
      for (const o of opts) {
        const next = new Map<number, { rec: Record<string, number[]>; cost: number }>();
        for (const [sum, r] of reach) {
          for (const [t, tot] of o.totals) {
            const key = sum + t, cost = r.cost + tot.cost, prev = next.get(key);
            if (!prev || cost < prev.cost) next.set(key, { rec: { ...r.rec, [o.sym]: tot.used }, cost });
          }
        }
        reach = next;
      }
      const z = reach.get(0);
      if (z && (!best || z.cost < best.cost)) best = z;
    }
    return { found: best?.rec ?? null, missing: [] };
  };

  const first = attempt(false);
  if (first.missing.length) return { applies: true, decisive: false, pass: null, note: 'not tested: no oxidation states are listed for ' + first.missing.join(', ') };
  const azideOk = ints.has('N') && ints.get('N')! % 3 === 0 && !ints.has('O');
  const found = first.found ?? attempt(true).found ?? (azideOk ? attempt(false, true).found : null);

  if (found) {
    const parts = Object.entries(found).map(([s, used]) => {
      const uniq = [...new Set(used)].sort((a, b) => a - b);
      return `${s} ${uniq.map(v => (v > 0 ? '+' : '') + v).join('/')}`;
    });
    if (azideOk && found.N?.every(v => v === -1) && !first.found) parts.push('N as azide ions, N3−');
    return {
      applies: true, decisive: fixed, pass: true, states: found,
      note: `balances, for example with ${parts.join(', ')}${fixed ? '' : ' (common oxidation states; a hint, not a proof)'}`
    };
  }
  if (!fixed) return { applies: true, decisive: false, pass: false, note: 'does not balance with common oxidation states; for a compound of this kind that is a warning sign, not a proof' };

  // Fixed-valence metals: decide which side has the excess. Too much negative charge cannot be fixed (the metals
  // have no higher state), even when anions are allowed to bond to each other as in peroxides (O -1), superoxides
  // (O -1/2), polychalcogenides (S, Se, Te down to 0), polybromides and polyiodides (-1/3) and azides (N -1/3).
  // Too much positive charge can be absorbed by free electrons, as in YH2, GdO or ZrN, so that is a warning.
  // Iodine and bromine may go to 0 (polyiodides such as Cs2I8 hold I2 units), so iodine- or bromine-rich
  // compositions are never decisive failures.
  const formerHere = syms.some(t => t !== 'O' && OXYANION_FORMERS.has(t) && (X(t) ?? 9) < (X('O') ?? 0)) && ints.has('O');
  const leastNegative: Record<string, number> = { F: -1, Cl: -1, Br: 0, I: 0, O: formerHere ? -2 : -0.5, S: 0, Se: 0, Te: 0, N: -1 / 3, H: ints.has('O') ? 1 : -1 };
  let cationMax = 0, anionLeast = 0, anionMost = 0, anionUsual = 0;
  for (const s of syms) {
    const n = ints.get(s)!, e = el(s);
    if (isMetal(s)) { cationMax += n * (e?.ox?.dom ?? 0); continue; }
    const lessThanAnAnion = syms.some(t => t !== s && (t === 'O' || t === 'S' || t === 'Se') && (X(t) ?? 0) > (X(s) ?? 9));
    const pos = Math.max(0, ...(e?.ox?.ox ?? []));
    if ((lessThanAnAnion || halogenCentre(s) || (fluoro && FLUORO_CENTRES.has(s))) && pos > 0 && s !== 'F') { cationMax += n * pos; continue; }
    anionLeast += n * (leastNegative[s] ?? Math.max(...(e?.ox?.ox ?? [0]).filter(x => x < 0), -1));
    anionMost += n * Math.min(...(ANION_STATES[s] ?? (e?.ox?.ox ?? [-1]).filter(x => x < 0)), -1);
    anionUsual += n * (ANION_STATES[s] ?? [Math.max(...(e?.ox?.ox ?? [-1]).filter(x => x < 0), -1)])[0];
  }
  if (cationMax + anionLeast < -1e-9) {
    return { applies: true, decisive: true, pass: false, note: 'cannot balance at ordinary pressure: the anions need more positive charge than these metals can give (each occurs in one oxidation state), even allowing peroxide, polychalcogenide, polyhalide or azide bonding. Some such compositions form only under high pressure' };
  }
  if (cationMax + anionUsual > 1e-9) {
    return { applies: true, decisive: false, pass: false, note: 'does not balance with the usual oxidation states: there is more positive charge than the anions take. It needs a less common, lower oxidation state of a metal (GaCl2 holds Ga+ and Ga3+) or free electrons (YH2, GdO and ZrN are electron-rich phases), so this is a warning, not a proof' };
  }
  if (cationMax + anionUsual < -1e-9) {
    return { applies: true, decisive: false, pass: false, note: 'does not balance with the usual oxidation states: there is more negative charge than these metals can balance. It is possible only with bonds between anions (peroxide, azide or polysulfide groups), so this is a warning, not a proof' };
  }
  return { applies: true, decisive: false, pass: false, note: 'does not balance with whole-number oxidation states; this is a warning, not a proof' };
}
