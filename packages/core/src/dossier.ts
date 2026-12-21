/**
 * The validation dossier: everything the desk can say about one material in a few milliseconds, and the
 * industry-standard steps and requirements that would take it from a formula to a qualified material.
 *
 * Nothing here calls a server or a model. Every statement comes from the desk's data files or the standards
 * library (standards/standards.json), and every number carries its basis.
 */
import type { Material } from './material.ts';
import { attenuationOf, elementPrice, impedanceGap } from './material.ts';
import type { Competing, Standard, StepTemplate, Store, UseProfile } from './store.ts';
import { standardName } from './store.ts';
import { CLASS_TEXT } from './chemistry.ts';
import type { Evidence } from './stability.ts';
import { calibrationText, EVIDENCE_TEXT, evidenceOf, flagsOf, fmtMeV, fmtSigned, hullDistance, NEAR_HULL } from './stability.ts';
import type { Ctx, Need, PropKey } from './needs.ts';
import { needById, needCaveat, PROPS } from './needs.ts';
import { propRange } from './rank.ts';
import { calibration90, formationHalfWidth } from './calibration.ts';
import { reflectionRange } from './properties.ts';
import type { ElementRow } from './types.ts';
import { DESK_VERSION } from './version.ts';

export type CheckStatus = 'pass' | 'warn' | 'fail' | 'info' | 'unknown';
export type Stage = StepTemplate['stage'];

export interface Check { id: string; title: string; status: CheckStatus; text: string; }
export interface PropertyLine { key: PropKey; label: string; unit: string; value: number; low?: number; high?: number; basis: string; }
export interface StepLine { id: string; stage: Stage; title: string; text: string; standards: Standard[]; }
export interface RequirementLine { text: string; standards: Standard[]; limit?: string; }
export interface UseBlock { id: string; title: string; text: string; items: RequirementLine[]; }
export interface SupplyLine {
  sym: string; name: string; usLevel: number | null; usText: string; critical: boolean;
  controls: { st: string; ins: string; text: string; ends?: string; expired?: boolean }[]; price: number | null; priceText: string; imports: [string, number][];
}
export interface Verdict { level: 'go' | 'check' | 'stop'; title: string; text: string; }

export interface Dossier {
  formula: string;
  kind: Material['kind'];
  evidence: Evidence;
  evidenceText: string;
  classText: string;
  system: string;
  verdict: Verdict;
  checks: Check[];
  properties: PropertyLine[];
  competing: { f: string; pct: number; ef: number | null }[];
  competingNote: string;
  steps: StepLine[];
  uses: UseBlock[];
  supply: SupplyLine[];
  dataNote: string;
  provenance: string[];
  generated: string;
}

export interface DossierOptions { needId?: string; params?: Record<string, number>; uses?: string[]; date?: string; }

export const STAGE_TEXT: Record<Stage, string> = {
  compute: 'Compute',
  identify: 'Identify',
  measure: 'Measure',
  qualify: 'Qualify'
};

/** Shown when the near-hull / OQMD table is empty or was never loaded. */
export const REFERENCE_UNAVAILABLE = 'Reference data unavailable';

/** Which use profiles a search by need points to by default. */
export const NEED_USES: Record<string, string[]> = {
  shield: ['medical-shielding'],
  spacerad: ['spacecraft'],
  insulator: ['electrical-insulation'],
  solar: ['photovoltaic'],
  hydrogen: ['hydrogen-storage'],
  hard: ['wear-parts'],
  light: ['aircraft', 'spacecraft'],
  ductile: ['aircraft', 'spacecraft']
};

const DEFAULT_PROPS: PropKey[] = ['rho', 'K', 'G', 'E', 'nu', 'VL', 'Z', 'zML', 'H', 'Hmo', 'Hc', 'kic', 'debye', 'gap', 'gapFit', 'kap'];

// -------------------------------------------------------------------------------------------- helpers

const fmtNum = (v: number, sig = 3) => {
  if (!isFinite(v)) return '—';
  const a = Math.abs(v);
  if (a !== 0 && (a < 0.01 || a >= 1e5)) return v.toExponential(2);
  return String(+v.toPrecision(sig));
};

function standardsById(store: Store, ids: string[] | undefined): Standard[] {
  if (!ids?.length || !store.standards) return [];
  const map = new Map(store.standards.standards.map(s => [s.id, s]));
  return ids.map(id => map.get(id)).filter((s): s is Standard => !!s);
}

function el(store: Store, s: string): ElementRow | undefined { return store.bySym.get(s); }

// -------------------------------------------------------------------------------------------- supply

export function supplyLines(m: Material, store: Store, today = new Date().toISOString().slice(0, 10)): SupplyLine[] {
  const levels: Record<string, string> = (store.meta?.sourcing_meta as any)?.levels ?? {};
  return m.comp.map(([s]) => {
    const e = el(store, s);
    const src = e?.src;
    const price = e ? elementPrice(e) : null;
    const pr = src?.pr;
    return {
      sym: s,
      name: e?.name ?? s,
      usLevel: src?.lv ?? null,
      usText: levels[String(src?.lv ?? 'None')] ?? 'Not assessed',
      critical: !!e?.crit,
      // a suspension past its end date is marked so the reader checks it again (review item D6)
      controls: (src?.cn?.items ?? []).map(it => {
        const expired = !!it.ends && it.ends < today;
        return { st: it.st, ins: it.ins, text: expired ? `${it.state} [This end date, ${it.ends}, has passed; check the current status.]` : it.state, ends: it.ends, expired };
      }),
      price,
      priceText: price == null ? 'No price on record' : `$${fmtNum(price)}/kg (USGS ${pr?.yr ?? 2026}, ${pr?.form || pr?.basis || 'reference price'})`,
      imports: (src?.imp ?? []).slice(0, 4)
    };
  });
}

// -------------------------------------------------------------------------------------------- checks

function checksFor(m: Material, store: Store, competing?: Competing): Check[] {
  const out: Check[] = [];
  const half = formationHalfWidth(store.meta);
  const cal = store.meta?.calibration;

  // 1. new or known
  if (m.kind === 'element') out.push({ id: 'novelty', title: 'Known or new', status: 'info', text: 'An element.' });
  else if (m.kind === 'known') out.push({ id: 'novelty', title: 'Known or new', status: 'info', text: store.basis.list });
  else if (m.kind === 'candidate') {
    if (m.mp != null) out.push({ id: 'novelty', title: 'Known or new', status: 'warn', text: `The Materials Project already lists this composition (formation energy ${fmtSigned(m.mp)} eV/atom${m.mpd != null ? `, ${m.mpd <= 0 ? 'on its hull' : fmtSigned(m.mpd) + ' eV/atom above its hull'}` : ''}), so it is not a new composition.` });
    else if (m.oq != null) out.push({ id: 'novelty', title: 'Known or new', status: 'info', text: `OQMD has already computed this composition with DFT (formation energy ${fmtSigned(m.oq)} eV/atom). It may be a known or a hypothetical structure; check the experimental databases.` });
    else out.push({ id: 'novelty', title: 'Known or new', status: 'pass', text: `Not found in the open data the desk carries (${store.basis.carries}). Search the Crystallography Open Database and the ICSD before calling it new.` });
  } else if (m.oq != null) out.push({ id: 'novelty', title: 'Known or new', status: 'info', text: `Not in the desk's known or candidate lists, but OQMD has computed this composition and it lies ${m.oqh != null && m.oqh > 0.001 ? fmtMeV(m.oqh) + ' above' : 'on'} the DFT convex hull of its system. It is probably a known compound or a computed prediction; check the experimental databases.` });
  else out.push({ id: 'novelty', title: 'Known or new', status: 'unknown', text: 'Not in the desk\'s data. The checks below use composition rules only.' });

  // 2. charge balance
  const c = m.charge;
  if (!c.applies) out.push({ id: 'charge', title: 'Charge balance', status: 'info', text: `Not tested: ${c.note.replace(/^not applicable: |^not applicable to |^not tested: /, '')}.` });
  else if (c.pass) {
    const st = c.states ? Object.entries(c.states).map(([s, v]) => `${s} ${[...new Set(v)].map(x => (x > 0 ? '+' : '−') + Math.abs(x)).join('/')}`).join(', ') : '';
    out.push({ id: 'charge', title: 'Charge balance', status: 'pass', text: `Balances with common oxidation states${st ? ` (${st})` : ''}.` });
  } else out.push({ id: 'charge', title: 'Charge balance', status: c.decisive ? 'fail' : 'warn', text: c.decisive ? 'Cannot balance at ordinary pressure: the anions need more positive charge than these metals can give (each occurs in one oxidation state), even allowing peroxide, polychalcogenide, polyhalide or azide bonding. Such a composition is very unlikely to exist at ordinary pressure; some form only under high pressure.' : c.note.charAt(0).toUpperCase() + c.note.slice(1) + '.' });

  // 3. thermodynamic stability
  const h = hullDistance(m);
  if (h.basis === 'element') out.push({ id: 'hull', title: 'Thermodynamic stability', status: 'pass', text: 'Elements are on the hull by definition.' });
  else if (h.value == null) {
    if (!store.nearCatalogLoaded) {
      out.push({ id: 'hull', title: 'Thermodynamic stability', status: 'unknown', text: `${REFERENCE_UNAVAILABLE}. No near-hull or OQMD table is loaded, so the desk cannot say whether this composition is in OQMD.` });
    } else {
      const comp = competing;
      const where = comp && comp.hullEnergy != null && comp.phases.length
        ? ` At this composition the hull of the rebuilt OQMD reference lies at ${fmtSigned(comp.hullEnergy)} eV/atom, made of ${comp.phases.map(p => `${p.f} (${p.pct}%)`).join(', ')}; a compound here would need a formation energy below that to be stable.` : '';
      out.push({ id: 'hull', title: 'Thermodynamic stability', status: 'unknown', text: `No energy for this composition: the loaded near-hull table has no entry within 0.1 eV/atom of the hull, and it is not in the finder's candidates.${where} A DFT calculation is the first step.` });
    }
  }
  else if (h.basis === 'dft-oqmd' || h.basis === 'aflow') {
    const v = h.value, src = h.basis === 'dft-oqmd' ? 'DFT (OQMD, against the rebuilt reference)' : 'DFT (AFLOW, against the finder\'s original reference list)';
    if (v <= 0.001) out.push({ id: 'hull', title: 'Thermodynamic stability', status: 'pass', text: `On the convex hull by ${src}.${competing?.decompositionEnergy != null && competing.decompositionEnergy < 0 ? ` It is ${fmtMeV(competing.decompositionEnergy)} below the hull of the other phases.` : ''}` });
    else if (v <= NEAR_HULL) out.push({ id: 'hull', title: 'Thermodynamic stability', status: 'pass', text: `${fmtMeV(v)} above the hull by ${src}. Known inorganic compounds sit within about 70 meV/atom of the hull in nine cases out of ten (Sun et al., Science Advances, 2016), so this is in the usual range.` });
    else if (m.kind === 'known') out.push({ id: 'hull', title: 'Thermodynamic stability', status: 'warn', text: `${fmtMeV(v)} above the hull by ${src}. For a listed compound this means a metastable, high-pressure or calculated-only entry, or a DFT error (common for elements with partly filled f shells, such as cerium and ytterbium). It is not by itself a reason to drop the compound.` });
    else out.push({ id: 'hull', title: 'Thermodynamic stability', status: v > 0.2 ? 'fail' : 'warn', text: `${fmtMeV(v)} above the hull by ${src}: it would probably decompose into the phases listed under competing phases.` });
  } else {
    const v = h.value;
    const mp = cal?.materialsProject;
    const nearShare = cal ? `DFT put ${Math.round(cal.dftNearHullShare * 100)}%${cal.dftNearHullShare95 ? ` (95% range ${Math.round(cal.dftNearHullShare95[0] * 100)} to ${Math.round(cal.dftNearHullShare95[1] * 100)}%)` : ''} of them within 0.1 eV/atom of the hull` : 'DFT put about 3 in 10 of them within 0.1 eV/atom of the hull';
    const mpText = mp && mp.nearHullShare != null ? ` Of the ${mp.n} candidates the Materials Project lists, ${Math.round(mp.nearHullShare * 100)}%${mp.nearHullShare95 ? ` (${Math.round(mp.nearHullShare95[0] * 100)} to ${Math.round(mp.nearHullShare95[1] * 100)}%)` : ''} are within 0.1 eV/atom of its hull; that set leans toward compounds that have been made.` : '';
    const base = `Model estimate only: ${v <= 0 ? fmtMeV(v) + ' below' : fmtMeV(v) + ' above'} the hull, against the rebuilt reference. The model's 90% range on random test compounds is ±${half.toFixed(2)} eV/atom, but its errors on its own picks are larger. ${calibrationText(cal)} ${nearShare}.${mpText}`;
    out.push({ id: 'hull', title: 'Thermodynamic stability', status: v > 0.3 ? 'fail' : 'warn', text: v < -half ? `${base} Being far below the hull is a sign of model error here, not of extra stability.` : base });
  }

  // 4. other flags
  const titles: Partial<Record<string, string>> = { 'reference-fixed': 'Reference list', molecular: 'Solid at room temperature', 'noble-gas': 'Noble gas', mott: 'Electronic structure', radioactive: 'Radioactivity', 'impedance-differs': 'Impedance estimates', soft: 'Soft or low-melting', 'hardness-range': 'Hardness model range', 'shear-weak': 'Elastic data' };
  for (const f of flagsOf(m, store.meta?.calibration)) {
    if (['salt-fail', 'balance-warning', 'above-hull', 'mp-computed', 'dft-computed', 'below-error'].includes(f.id)) continue;   // covered above
    out.push({ id: f.id, title: titles[f.id] ?? 'Model range', status: f.level === 'block' ? 'fail' : f.level, text: f.text });
  }

  // 5. hazards (handling hazards of the elements; radioactivity has its own line, price is not a hazard)
  const hz: string[] = [];
  for (const [s] of m.comp) {
    const e = el(store, s);
    for (const hh of e?.haz ?? []) if (hh.compound !== false && ['toxic', 'reactive', 'combustible'].includes(hh.cls)) hz.push(`${s} is ${hh.text}`);
  }
  if (hz.length) out.push({ id: 'hazards', title: 'Handling hazards', status: 'warn', text: hz.slice(0, 4).join('; ') + (hz.length > 4 ? ` (${hz.length - 4} more)` : '') + '. These are hazards of the elements and their powders; a compound can be more or less hazardous than its elements.' });

  // 6. supply
  const crit = m.crit;
  const ctl = m.comp.filter(([s]) => { const st = el(store, s)?.src?.cn?.st; return st === 'control' || st === 'suspended'; }).map(([s]) => s);
  if (crit.length || ctl.length) {
    const parts: string[] = [];
    if (crit.length) parts.push(`${crit.join(', ')} ${crit.length === 1 ? 'is' : 'are'} on the 2025 US critical minerals list`);
    if (ctl.length) parts.push(`${ctl.join(', ')} ${ctl.length === 1 ? 'is' : 'are'} under a Chinese export control (in force or suspended; see supply)`);
    out.push({ id: 'supply', title: 'Supply', status: 'warn', text: parts.join('; ') + '.' });
  } else out.push({ id: 'supply', title: 'Supply', status: 'pass', text: 'No element here is on the 2025 US critical minerals list or under a Chinese export control.' });

  if (m.cost != null) out.push({ id: 'cost', title: 'Raw-material price', status: 'info', text: `About $${fmtNum(m.cost)}/kg, from element prices weighted by mass (USGS 2025 where available). Processing usually costs far more than the raw materials.` });
  return out;
}

/** The verdict (review item A4): known compounds never get a stop verdict from a DFT energy alone. */
function verdictFor(m: Material, checks: Check[], store: Store): Verdict {
  const h = hullDistance(m);
  const failed = checks.filter(c => c.status === 'fail');
  if (failed.length) return { level: 'stop', title: 'Do not spend lab time on this yet', text: failed.map(c => c.text).join(' ') };
  if (m.kind === 'element') return { level: 'go', title: 'Available', text: 'An element: the questions are purity, form and supply.' };
  if (h.basis === 'dft-oqmd' || h.basis === 'aflow') {
    if (h.value != null && h.value <= NEAR_HULL) {
      if (m.kind === 'user') return { level: 'go', title: h.value <= 0.001 ? 'On the DFT hull' : 'Near the DFT hull', text: `OQMD puts this composition ${h.value <= 0.001 ? 'on' : fmtMeV(h.value) + ' above'} the convex hull of its system, so it is probably a known compound or a strong prediction. Check the experimental databases, then measure what you need.` };
      const known = m.kind === 'known' || m.mp != null;
      return { level: 'go', title: known ? 'Worth measuring' : 'Worth a closer look', text: known ? 'DFT puts it on or near the hull and it is already listed, so the open question is its measured properties.' : 'DFT puts it on or near the hull. Check the experimental databases, then measure what you need.' };
    }
    if (m.kind === 'known') return { level: 'check', title: 'Listed, but above the DFT hull', text: `DFT puts it ${fmtMeV(h.value ?? 0)} above the hull. It may be metastable, a high-pressure phase or a calculated-only entry, or the DFT energy may be wrong. Check whether it has been made before relying on it.` };
    return { level: 'check', title: 'Marginal', text: 'DFT puts it between 0.1 and 0.2 eV/atom above the hull. Some such compounds exist as metastable phases; check for a known polymorph first.' };
  }
  if (h.value == null) {
    if (!store.nearCatalogLoaded) return { level: 'check', title: REFERENCE_UNAVAILABLE, text: 'No near-hull or OQMD table is loaded. The desk cannot say whether this composition is in OQMD.' };
    return { level: 'check', title: 'No energy on record', text: 'The loaded near-hull table has no energy for this composition. A DFT calculation is the first step.' };
  }
  return { level: 'check', title: 'Confirm with DFT before lab work', text: 'The energy is a machine-learning estimate. Run the compute steps first; a DFT hull distance within 0.1 eV/atom would justify a closer experimental check.' };
}

// -------------------------------------------------------------------------------------------- properties

function propertyLines(m: Material, store: Store, need: Need | undefined, params: Record<string, number>): PropertyLine[] {
  const ctx: Ctx = { store, params };
  const cal = calibration90(store.meta);
  const keys = [...new Set([...(need?.show ?? []), ...DEFAULT_PROPS])];
  const out: PropertyLine[] = [];
  for (const k of keys) {
    const def = PROPS[k];
    const v = def.get(m, ctx);
    if (v == null || !isFinite(v)) continue;
    const r = m.kind === 'candidate' ? propRange(m, k, ctx, cal) : null;
    let basis = '';
    const fit = store.meta?.gap_fit;
    const fitText = fit ? `PBE gap corrected with the AFLOW fit (off by ${fit.rmsEV} eV root mean square on ${fit.n} measured gaps)` : 'PBE gap corrected with the AFLOW fit';
    if (m.kind === 'element') basis = k === 'Z' && store.bySym.get(m.comp[0][0])?.mech?.mismatch ? 'handbook value; disagrees with the listed moduli (see the element notes)' : 'handbook value';
    else if (m.kind === 'known') basis = k === 'gap' ? store.basis.gap : k === 'kap' ? store.basis.kap : k === 'gapFit' ? fitText : k === 'rho' ? store.basis.density : store.basis.moduli;
    else if (m.kind === 'candidate') {
      const ranged = r && (r[0] !== v || r[1] !== v);
      basis = k === 'gapFit' ? 'model gap corrected with the AFLOW fit'
        : k === 'Z' ? `density × sound speed from the estimated moduli${ranged ? ', with its 90% range' : ''}`
          : k === 'zML' ? (() => { const dz = impedanceGap(m); return `the finder's machine-learning estimate${dz != null ? `, ${Math.round(Math.abs(dz) * 100)}% ${dz > 0 ? 'above' : 'below'} density × sound speed` : ''}`; })()
            : ['Hmo', 'Hc', 'kic', 'H'].includes(k) && ranged ? 'model applied to the estimated moduli; range from the corners of their 90% ranges'
              : ranged ? 'machine-learning estimate with its 90% range' : 'machine-learning estimate';
    } else basis = 'from composition';
    if (k === 'gapFit' && m.gapX != null) continue;
    out.push({ key: k, label: def.label, unit: def.unit, value: v, low: r && r[0] !== v ? r[0] : undefined, high: r && r[1] !== v ? r[1] : undefined, basis });
  }
  if (m.gapX != null) {
    const src = m.gapXSrc ? store.meta?.gap_sources?.[m.gapXSrc]?.text : null;
    out.push({ key: 'gapUse', label: 'Band gap, measured', unit: 'eV', value: m.gapX, basis: `measured (${src ?? 'Zhuo, Mansouri Tehrani and Brgoch 2018'})` });
  }
  if (need?.id === 'target' && m.Z != null) {
    const T = params.T ?? 20;
    const r = propRange(m, 'Z', ctx, cal) ?? [m.Z, m.Z];
    const [lo, hi] = reflectionRange(T, r);
    out.push({ key: 'Z', label: `Reflected sound energy against ${T} MRayl`, unit: '%', value: 100 * (lo + hi) / 2, low: 100 * lo, high: 100 * hi, basis: 'normal incidence, ((Z − T)/(Z + T))², over the impedance range shown' });
  }
  if (need?.id === 'shield') {
    const idx = (store.meta?.energies_keV ?? [60, 100, 140, 662]).indexOf(params.E ?? 100);
    const a = attenuationOf(m, store, idx < 0 ? 1 : idx);
    if (a.muRho != null) out.push({ key: 'muRho', label: `Mass attenuation at ${params.E ?? 100} keV`, unit: 'cm²/g', value: a.muRho, basis: 'Elam, Ravel and Sieber tables, mixture rule' });
  }
  return out;
}

// -------------------------------------------------------------------------------------------- steps and uses

function stepsFor(m: Material, store: Store, need: Need | undefined, uses: UseProfile[]): StepLine[] {
  const lib = store.standards;
  const out: StepLine[] = [];
  const add = (t: StepTemplate) => out.push({ id: t.id, stage: t.stage, title: t.title, text: t.text, standards: standardsById(store, t.standards) });
  const isNew = m.kind === 'candidate' || m.kind === 'user';
  for (const t of lib?.steps ?? []) {
    if (t.stage === 'compute' && !isNew && !(t.id === 'c-novelty' && m.kind !== 'element')) continue;
    if (m.kind === 'element' && t.stage !== 'measure') continue;
    if (t.when?.always || (t.when?.classes && t.when.classes.includes(m.cls)) || (t.when?.needs && need && t.when.needs.includes(need.id))) add(t);
  }
  // measure: what the search ranked on, or a default set by kind of compound
  if (need?.standards?.length) {
    out.push({ id: `measure-${need.id}`, stage: 'measure', title: `Measure what "${need.name}" depends on`, text: needCaveat(need, store), standards: standardsById(store, need.standards) });
  } else {
    const ids = m.cls === 'metallic' || m.kind === 'element' ? ['astm-e1876', 'astm-e8', 'astm-e92'] : ['astm-c1259', 'astm-e494', 'astm-c1327', 'astm-c1421'];
    out.push({ id: 'measure-default', stage: 'measure', title: 'Measure the elastic and mechanical properties', text: 'Small dense samples are enough for the resonance and ultrasonic methods; strength and toughness need machined specimens.', standards: standardsById(store, ids) });
  }
  if ((m.gp ?? 0) >= 50 || (m.gap ?? 0) > 0) {
    out.push({ id: 'measure-gap', stage: 'measure', title: 'Measure the band gap', text: 'UV-visible diffuse reflectance with a Tauc analysis, or photoluminescence, on phase-pure powder. There is no single ASTM method for a powder\'s band gap; report the method and the analysis.', standards: [] });
  }
  for (const u of uses) {
    const ids = [...new Set(u.requirements.flatMap(r => r.standards))];
    out.push({ id: `qualify-${u.id}`, stage: 'qualify', title: `Qualify for ${u.title.toLowerCase()}`, text: u.text, standards: standardsById(store, ids) });
  }
  const order: Stage[] = ['compute', 'identify', 'measure', 'qualify'];
  return out.sort((a, b) => order.indexOf(a.stage) - order.indexOf(b.stage));
}

function useBlocks(store: Store, ids: string[]): UseBlock[] {
  const lib = store.standards;
  if (!lib) return [];
  return ids.map(id => lib.uses.find(u => u.id === id)).filter((u): u is UseProfile => !!u).map(u => ({
    id: u.id, title: u.title, text: u.text,
    items: u.requirements.map(r => ({ text: r.text, standards: standardsById(store, r.standards), limit: r.limit }))
  }));
}

// -------------------------------------------------------------------------------------------- dossier

export function buildDossier(store: Store, m: Material, opts: DossierOptions = {}): Dossier {
  const need = opts.needId ? needById(opts.needId) : undefined;
  const params: Record<string, number> = { ...Object.fromEntries((need?.params ?? []).map(p => [p.id, p.value])), ...(opts.params ?? {}) };
  const useIds = opts.uses ?? (need ? NEED_USES[need.id] ?? [] : []);
  const uses = useBlocks(store, useIds);
  const competing = store.competing(m);
  const checks = checksFor(m, store, competing);
  const meta = store.meta;
  const ev = evidenceOf(m);
  const generated = opts.date ?? new Date().toISOString().slice(0, 10);
  const competingNote = competing.basis === 'finder-rebuilt' ? 'What the candidate would decompose into, against the rebuilt OQMD reference.'
    : competing.basis === 'known-rebuilt' ? 'What DFT says it would decompose into, against the rebuilt OQMD reference.'
      : competing.basis === 'hull-without-it' ? `The phases that make up the hull of the rebuilt OQMD reference at this composition, leaving the composition itself out${competing.decompositionEnergy != null ? `; its energy is ${fmtMeV(competing.decompositionEnergy)} ${competing.decompositionEnergy < 0 ? 'below' : 'above'} them` : ''}.`
        : '';
  return {
    formula: m.f,
    kind: m.kind,
    evidence: ev,
    evidenceText: EVIDENCE_TEXT[ev],
    classText: CLASS_TEXT[m.cls],
    system: m.system,
    verdict: verdictFor(m, checks, store),
    checks,
    properties: propertyLines(m, store, need, params),
    competing: competing.phases,
    competingNote,
    steps: stepsFor(m, store, need, store.standards?.uses.filter(u => useIds.includes(u.id)) ?? []),
    uses,
    supply: supplyLines(m, store, generated),
    dataNote: dataNoteFor(store),
    provenance: provenanceLines(store),
    generated
  };
}

/** One line naming every data source behind a dossier. */
export function dataNoteFor(store: Store): string {
  const meta: any = store.meta ?? {};
  const failures = meta.reference?.numerical_failures_removed?.length ?? 0;
  const outliers = meta.reference?.all_metal_screen?.checked?.filter((x: any) => x.decision === 'removed').length ?? 0;
  const controls = meta.sourcing_meta?.controls_checked ?? meta.sourcing_meta?.as_of ?? '?';
  const tail = `USGS Mineral Commodity Summaries 2026; export controls checked ${controls}; standards checked ${store.standards?.checked ?? '?'}.`;
  if (store.basis.id === 'open')
    return `Data: empty harness, with no candidates and no shipped compound catalog. Values come from the tables the user loads. ${tail}`;
  return `Data: atlas finder ${meta.finder?.version ?? '?'} (generated ${meta.finder?.generated ?? '?'}); OQMD formation energies (2018 snapshot, CrabNet copy) with ${failures} numerical failures and ${outliers} all-metal outliers removed; Materials Project CritExam set; AFLOW; ${tail}`;
}

/** Where an export came from: desk code version, data build, and the hashes of the data files (review item E). */
export function provenanceLines(store: Store): string[] {
  const meta: any = store.meta ?? {};
  const files: Record<string, { sha256: string }> = meta.files ?? {};
  const out = [`Desk code ${DESK_VERSION}${store.edition === 'public' ? ' (public copy)' : ''}; data built ${meta.built ?? '?'} (data version ${meta.version ?? '?'}).`];
  if (meta.reference?.crabnet_commit) out.push(`Reference data: CrabNet commit ${meta.reference.crabnet_commit}.`);
  const names = Object.keys(files).sort();
  if (names.length) out.push('Data files (SHA-256, first 12 characters): ' + names.map(n => `${n} ${files[n].sha256.slice(0, 12)}`).join(', ') + '.');
  return out;
}

/** The dossier as plain Markdown, for saving or sending. */
export function dossierMarkdown(d: Dossier): string {
  const L: string[] = [];
  L.push(`# ${d.formula}: validation dossier`, '', `${d.evidenceText} Kind of compound: ${d.classText}. System ${d.system}.`, '');
  L.push(`## Verdict: ${d.verdict.title}`, '', d.verdict.text, '');
  L.push('## Checks', '');
  for (const c of d.checks) L.push(`- **${c.title}** (${c.status}): ${c.text}`);
  if (d.properties.length) {
    L.push('', '## Properties', '', '| Property | Value | 90% range | Basis |', '|---|---|---|---|');
    for (const p of d.properties) L.push(`| ${p.label} | ${fmtNum(p.value)} ${p.unit} | ${p.low != null && p.high != null ? `${fmtNum(p.low)} to ${fmtNum(p.high)}` : ''} | ${p.basis} |`);
  }
  if (d.competing.length) {
    L.push('', '## Competing phases (rebuilt reference)', '', d.competingNote, '');
    for (const c of d.competing) L.push(`- ${c.f}: ${c.pct}%${c.ef != null ? ` (formation energy ${fmtSigned(c.ef)} eV/atom)` : ''}`);
  }
  L.push('', '## Steps', '');
  let stage = '';
  for (const s of d.steps) {
    if (s.stage !== stage) { stage = s.stage; L.push('', `### ${STAGE_TEXT[s.stage as Stage]}`, ''); }
    L.push(`- **${s.title}.** ${s.text}${s.standards.length ? ' Standards: ' + s.standards.map(x => standardName(x)).join('; ') + '.' : ''}`);
  }
  for (const u of d.uses) {
    L.push('', `## Requirements: ${u.title}`, '', u.text, '');
    for (const r of u.items) L.push(`- ${r.text}: ${r.standards.map(x => `${standardName(x)} (${x.title})`).join('; ')}${r.limit ? `. ${r.limit}` : ''}`);
  }
  L.push('', '## Supply', '');
  for (const s of d.supply) {
    L.push(`- **${s.name} (${s.sym})**: US production: ${s.usText}.${s.critical ? ' On the 2025 US critical minerals list.' : ''} ${s.priceText}.${s.imports.length ? ' Main US import sources: ' + s.imports.map(([c, v]) => `${c} ${Math.round(v)}%`).join(', ') + '.' : ''}`);
    for (const c of s.controls) L.push(`  - China (${c.ins}): ${c.text}`);
  }
  L.push('', '---', '', d.dataNote, '', ...d.provenance, '', `Generated ${d.generated} by the Void Atlas desk. Standards are cited by designation and title only; buy the documents from their publishers.`);
  return L.join('\n');
}
