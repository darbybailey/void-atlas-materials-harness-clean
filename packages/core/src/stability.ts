/**
 * Stability: which hull distance to trust, how certain the ranking may treat it, and the flags a reader sees.
 *
 * Scale of the problem (docs/METHODS.md):
 *  - Known inorganic compounds sit close to the hull: median 15 meV/atom above, 90th percentile 67 meV/atom
 *    (Sun et al., Science Advances 2, e1600225, 2016).
 *  - The finder's formation-energy model has a held-out mean absolute error of 0.087 eV/atom and a 90% range of
 *    +/-0.19 eV/atom, larger than that whole range.
 *  - On the 347 candidates that OQMD had computed with DFT, the model's energies were on average 0.34 eV/atom too low,
 *    and DFT placed only 29% of them within 0.1 eV/atom of the hull (meta.calibration).
 * So a candidate is never ranked as more certain for being further below the hull.
 */
import type { Material } from './material.ts';
import { IMPEDANCE_LABEL_AT, impedanceGap } from './material.ts';
import type { Calibration } from './types.ts';

export const MODEL_HALF_WIDTH = 0.19;   // 90% range of the formation-energy model, eV/atom
export const NEAR_HULL = 0.1;           // eV/atom
export const TRAINING_FLOOR = -4.155;   // lowest binary formation energy kept in the model's training data (bracket -4.184 to -4.155)

export type Evidence = 'hypothetical' | 'computed' | 'measured' | 'in use';

export const EVIDENCE_TEXT: Record<Evidence, string> = {
  hypothetical: 'Hypothetical composition: energies and properties come from machine-learning models.',
  computed: 'Computed: a DFT calculation exists for this composition in the open data the desk carries.',
  measured: 'Measured: at least one measured property is on record here.',
  'in use': 'An element in industrial use, with handbook values.'
};

export function evidenceOf(m: Material): Evidence {
  if (m.kind === 'element') return 'in use';
  if (m.gapX != null) return 'measured';
  if (m.kind === 'known' || m.oq != null || m.mp != null) return 'computed';
  return 'hypothetical';
}

/** The hull distance the desk uses, with where it came from. */
export function hullDistance(m: Material): { value: number | null; basis: 'dft-oqmd' | 'model-rebuilt' | 'aflow' | 'element' | 'none' } {
  if (m.kind === 'element') return { value: 0, basis: 'element' };
  if (m.kind === 'known') {
    if (m.oqh != null) return { value: m.oqh, basis: 'dft-oqmd' };
    return { value: m.ea, basis: m.ea == null ? 'none' : 'aflow' };
  }
  if (m.oqh != null) return { value: m.oqh, basis: 'dft-oqmd' };
  if (m.ea2 != null) return { value: m.ea2, basis: 'model-rebuilt' };
  return { value: null, basis: 'none' };
}

export type FlagId =
  | 'salt-fail' | 'balance-warning' | 'below-error' | 'reference-fixed' | 'above-hull' | 'dft-computed'
  | 'mp-computed' | 'training-edge' | 'molecular' | 'mott' | 'outside-domain' | 'radioactive' | 'noble-gas'
  | 'impedance-differs' | 'soft' | 'hardness-range' | 'shear-weak';

/** The model's measured error on the candidates DFT checked, for flag and dossier text (meta.calibration). */
export function calibrationText(cal?: Calibration | null): string {
  if (!cal) return 'On the candidates that DFT has checked, the model\'s energies were mostly too low.';
  const mean = (-cal.meanErrorMeV / 1000).toFixed(2), med = (-cal.medianErrorMeV / 1000).toFixed(2);
  const range = cal.errorP05MeV != null && cal.errorP95MeV != null
    ? ` (90% of the errors lay between ${fmtSigned(cal.errorP05MeV / 1000, 2)} and ${fmtSigned(cal.errorP95MeV / 1000, 2)} eV/atom)` : '';
  return `On the ${cal.n} candidates that OQMD has computed with DFT, the model's formation energies were on average ${mean} eV/atom too low (median ${med})${range}.`;
}

export interface Flag { id: FlagId; level: 'block' | 'warn' | 'info'; text: string; }

export function flagsOf(m: Material, cal?: Calibration | null): Flag[] {
  const out: Flag[] = [];
  const h = hullDistance(m);
  if (m.charge.applies && m.charge.pass === false) {
    out.push(m.charge.decisive
      ? { id: 'salt-fail', level: 'block', text: 'Cannot balance at ordinary pressure: the anions need more positive charge than these metals can give, since each occurs in one oxidation state. Some such compositions form only under high pressure.' }
      : { id: 'balance-warning', level: 'warn', text: m.charge.note.charAt(0).toUpperCase() + m.charge.note.slice(1) + '.' });
  }
  if (m.kind === 'candidate') {
    if (h.basis === 'model-rebuilt' && h.value != null && h.value < -MODEL_HALF_WIDTH) {
      out.push({ id: 'below-error', level: 'warn', text: `Predicted ${fmtMeV(-h.value)} below the hull, beyond the model's 90% range on random test compounds (±${MODEL_HALF_WIDTH.toFixed(2)} eV/atom). ${calibrationText(cal)} Treat it as a model error until DFT says otherwise.` });
    }
    if (m.ea != null && m.ea2 != null && m.ea2 - m.ea > NEAR_HULL) {
      out.push({ id: 'reference-fixed', level: 'info', text: `The finder's original reference list lacked phases in this system; against the rebuilt list the hull distance changes from ${fmtSigned(m.ea)} to ${fmtSigned(m.ea2)} eV/atom.` });
    }
    if (m.oq != null) out.push({ id: 'dft-computed', level: 'info', text: `OQMD computed this composition with DFT: formation energy ${fmtSigned(m.oq)} eV/atom${m.oqh != null ? `, ${fmtSigned(m.oqh)} eV/atom from the hull` : ''}.` });
    if (m.mp != null) out.push({ id: 'mp-computed', level: 'warn', text: `The Materials Project already lists this composition${m.mpd != null ? ` (${m.mpd <= 0 ? 'on its hull' : fmtSigned(m.mpd) + ' eV/atom above its hull'})` : ''}, so it is not new.` });
    if (m.ef != null && m.ef < TRAINING_FLOOR) out.push({ id: 'training-edge', level: 'warn', text: 'Predicted formation energy is below the lowest value left in the model\'s training data (about -4.16 eV/atom), so it is an extrapolation.' });
    if (m.ad != null && m.ad > 1) out.push({ id: 'outside-domain', level: 'warn', text: 'Outside the property models\' training range (distance above 1), so density and elastic estimates are less reliable.' });
  }
  if (h.value != null && h.value > NEAR_HULL && m.kind !== 'element') {
    out.push(m.kind === 'known'
      ? { id: 'above-hull', level: 'warn', text: `DFT puts it ${fmtMeV(h.value)} above the hull. For a listed compound this means a metastable, high-pressure or calculated-only entry, or a DFT error, which is common for compounds of cerium, ytterbium and other elements with partly filled f shells.` }
      : { id: 'above-hull', level: 'warn', text: `${fmtMeV(h.value)} above the hull (${h.basis === 'dft-oqmd' ? 'DFT' : 'estimate'}): probably decomposes into the competing phases listed.` });
  }
  const dz = impedanceGap(m);
  if (dz != null && Math.abs(dz) > IMPEDANCE_LABEL_AT) {
    out.push({ id: 'impedance-differs', level: 'info', text: `The finder's machine-learning impedance (${m.zML!.toFixed(1)} MRayl) differs by ${Math.round(Math.abs(dz) * 100)}% from the value given by its own density and sound speed (${m.Z!.toFixed(1)} MRayl). The desk shows the second; the impedance search asks both to pass.` });
  }
  if (m.melt) out.push({ id: 'soft', level: 'warn', text: m.melt });
  if (m.kind !== 'element' && m.pugh != null && m.pugh > 15) {
    out.push({ id: 'shear-weak', level: 'warn', text: `Its shear modulus (${m.G!.toPrecision(3)} GPa) is less than a fifteenth of its bulk modulus (${m.K!.toPrecision(3)} GPa), a sign of a nearly unstable lattice or a weak calculation. Sound speeds, hardness, the Debye temperature and the thermal-conductivity values all depend on it.` });
  }
  if (m.nu != null && m.nu > 0.3 && m.Hmo != null && m.kind !== 'element') {
    out.push({ id: 'hardness-range', level: 'info', text: `Poisson's ratio is ${m.nu.toFixed(2)}. Above about 0.3 the Mazhnik–Oganov correction factor stops falling and rises again, outside the range of the hard compounds the model was tested on, so its hardness value is not reliable here.` });
  }
  if (m.cls === 'molecular') out.push({ id: 'molecular', level: 'warn', text: 'Probably molecular or volatile at room temperature, so bulk solid properties do not apply.' });
  if (m.gap === 0 && m.comp.some(([s]) => ['V', 'Cr', 'Mn', 'Fe', 'Co', 'Ni', 'Cu'].includes(s)) && m.comp.some(([s]) => ['O', 'S', 'Se', 'F'].includes(s))) {
    out.push({ id: 'mott', level: 'info', text: 'Metallic in plain PBE, but compounds of these transition metals with O, S, Se or F are often Mott insulators (FeO, CoO and CuO are examples). Check with DFT+U or hybrid data.' });
  }
  if (m.haz.radioactive) out.push({ id: 'radioactive', level: 'info', text: 'Contains a radioactive element.' });
  if (m.noble) out.push({ id: 'noble-gas', level: 'warn', text: 'Krypton or xenon without fluorine or oxygen: almost certainly not a real compound at ordinary pressure.' });
  return out;
}

/**
 * Certainty used in ranking, 0 to 1. Rewards closeness to the hull, never depth below it.
 * Version 0.1.0 (review items A4 and B2): a model-only candidate near the hull gets 0.3, the share of checked
 * candidates that DFT put near the hull; a known compound with no energy on record gets 0.5, above any model-only
 * candidate; a typed formula with no energy gets 0.2.
 */
export function certainty(m: Material): number {
  if (m.kind === 'element') return 1;
  if (m.charge.decisive && m.charge.pass === false) return 0;
  const h = hullDistance(m);
  if (h.value == null) return m.kind === 'known' ? 0.5 : 0.2;
  const v = h.value;
  const dft = h.basis === 'dft-oqmd' || h.basis === 'aflow';
  if (dft) {
    if (v <= 0.001) return 1;
    if (v <= 0.05) return 0.85;
    if (v <= 0.1) return 0.65;
    return Math.max(0.05, 0.65 - (v - 0.1) * 2.5);
  }
  // model estimate: DFT put about 3 in 10 checked candidates within 0.1 eV/atom of the hull
  if (v < -MODEL_HALF_WIDTH) return 0.2;
  if (v <= NEAR_HULL) return 0.3;
  if (v <= 0.3) return 0.3 - ((v - NEAR_HULL) / 0.2) * 0.25;
  return 0.05;
}

export function fmtSigned(v: number, digits = 3): string {
  if (Math.abs(v) < 0.5 * Math.pow(10, -digits)) v = 0;
  return (v > 0 ? '+' : v < 0 ? '−' : '') + Math.abs(v).toFixed(digits);
}

export function fmtMeV(ev: number): string {
  return `${Math.round(Math.abs(ev) * 1000)} meV/atom`;
}
