/**
 * Searches by need. Version 2 (desk 0.1) corrected five searches that put unsuitable materials first in the
 * 10 December 2026 user test. Version 3 (desk 0.1.0) corrects the searches the 20 December review found still
 * wrong (review item A2): gases and liquids are left out, diamond and other non-metal elements enter the hardness
 * search, a measured gap above zero counts as a gap, space shielding needs hydrogen again, the thermoelectric search
 * ranks by an estimate of lattice thermal conductivity, and the ductile search hides scarce metals. Each change and
 * its reason is in `changed`.
 */
import type { Material } from './material.ts';
import { attenuationOf } from './material.ts';
import type { Store } from './store.ts';
import { isMetal, PLATINUM_GROUP } from './chemistry.ts';
import { hullDistance } from './stability.ts';

export type PropKey =
  | 'rho' | 'Z' | 'VL' | 'VS' | 'E' | 'Er' | 'K' | 'G' | 'nu' | 'pugh' | 'H' | 'Hc' | 'Hmo' | 'kic' | 'debye'
  | 'gap' | 'gapFit' | 'gapUse' | 'gp' | 'zbar' | 'mbar' | 'wH' | 'cost' | 'risk' | 'hull' | 'kap' | 'kapEst'
  | 'muRho' | 'mu' | 'hvl' | 'leqT' | 'leqM' | 'zML';

export interface Ctx { store: Store; params: Record<string, number>; }

export interface PropDef { label: string; unit: string; log?: boolean; get: (m: Material, c: Ctx) => number | null; text?: string; }

const energyIndex = (c: Ctx) => {
  const list = c.store.meta?.energies_keV ?? [60, 100, 140, 662];
  const i = list.indexOf(c.params.E ?? 100);
  return i >= 0 ? i : 1;
};

const leadCache = new Map<string, { muRho: number | null; mu: number | null }>();
function lead(c: Ctx) {
  const k = String(energyIndex(c));
  if (!leadCache.has(k)) {
    const pb = c.store.materialFor('Pb');
    leadCache.set(k, pb ? attenuationOf(pb, c.store, energyIndex(c)) : { muRho: null, mu: null });
  }
  return leadCache.get(k)!;
}

const NA = 6.02214076e23;

/**
 * A rough lattice thermal conductivity: AFLOW's AGL value where it was computed, otherwise a Slack-type scaling
 * kappa ~ M θ_D^3 δ (mean atomic mass, Debye temperature, cube root of the volume per atom), scaled to AFLOW's values
 * by the median ratio over the known compounds that have both. The Grüneisen parameter and the number of atoms in the
 * cell, which Slack's formula also needs, are not known here, so this is a screen, not a prediction.
 */
export function slackProxy(m: Material): number | null {
  if (!(m.rho! > 0 && m.debye! > 0 && m.mbar > 0)) return null;
  const vAtom = (m.mbar / (m.rho! * NA)) * 1e24;   // cubic angstrom per atom
  return m.mbar * Math.pow(m.debye!, 3) * Math.cbrt(vAtom);
}
const slackScaleCache = new WeakMap<Store, number>();
export function slackScale(store: Store): number {
  let s = slackScaleCache.get(store);
  if (s == null) {
    const ratios: number[] = [];
    for (const id of store.knownIds) {
      const m = store.materials[id];
      const p = slackProxy(m);
      if (m.kap != null && m.kap > 0 && p) ratios.push(m.kap / p);
    }
    ratios.sort((a, b) => a - b);
    s = ratios.length ? ratios[Math.floor(ratios.length / 2)] : NaN;
    slackScaleCache.set(store, s);
  }
  return s;
}

export const PROPS: Record<PropKey, PropDef> = {
  rho: { label: 'Density', unit: 'g/cm³', log: true, get: m => m.rho },
  Z: { label: 'Acoustic impedance (density × sound speed)', unit: 'MRayl', log: true, get: m => m.Z },
  zML: { label: 'Acoustic impedance, machine-learning estimate', unit: 'MRayl', log: true, get: m => m.zML },
  VL: { label: 'Sound speed', unit: 'km/s', log: true, get: m => m.VL },
  VS: { label: 'Shear sound speed', unit: 'km/s', log: true, get: m => m.VS },
  E: { label: "Young's modulus", unit: 'GPa', log: true, get: m => m.E },
  Er: { label: 'Specific stiffness E/ρ', unit: 'GPa·cm³/g', log: true, get: m => m.Er },
  K: { label: 'Bulk modulus', unit: 'GPa', log: true, get: m => m.K },
  G: { label: 'Shear modulus', unit: 'GPa', log: true, get: m => m.G },
  nu: { label: "Poisson's ratio", unit: '', get: m => m.nu },
  pugh: { label: 'Pugh ratio K/G', unit: '', log: true, get: m => m.pugh },
  H: { label: 'Hardness (Tian model)', unit: 'GPa', log: true, get: m => m.H },
  Hc: { label: 'Hardness (Chen model)', unit: 'GPa', get: m => m.Hc },
  Hmo: { label: 'Hardness (Mazhnik–Oganov model)', unit: 'GPa', log: true, get: m => m.Hmo },
  kic: { label: 'Fracture toughness (Niu model, non-metals)', unit: 'MPa·m½', get: m => (m.cls === 'metallic' || m.kind === 'element' ? null : m.kic) },
  debye: { label: 'Debye temperature', unit: 'K', log: true, get: m => m.debye },
  gap: { label: 'Band gap (PBE)', unit: 'eV', get: m => m.gap },
  gapFit: { label: 'Band gap, AFLOW-fitted estimate', unit: 'eV', get: m => m.gapFit },
  gapUse: { label: 'Band gap used (measured, else fitted)', unit: 'eV', get: m => m.gapX ?? m.gapFit },
  gp: { label: 'Chance it has a band gap', unit: '%', get: m => (m.gapX != null && m.gapX > 0 ? 100 : m.gp) },
  zbar: { label: 'Mean atomic number (by mass)', unit: '', get: m => m.zbar },
  mbar: { label: 'Mean atomic mass', unit: 'g/mol', get: m => m.mbar },
  wH: { label: 'Hydrogen by weight', unit: '%', get: m => m.wH },
  cost: { label: 'Raw-material price', unit: '$/kg', log: true, get: m => m.cost },
  risk: { label: 'Supply risk (worst element)', unit: '1–10', get: m => m.risk },
  hull: { label: 'Distance from the hull', unit: 'eV/atom', get: m => hullDistance(m).value },
  kap: { label: 'Lattice thermal conductivity, 300 K (AFLOW AGL)', unit: 'W/m·K', log: true, get: m => m.kap },
  kapEst: { label: 'Lattice thermal conductivity, rough estimate', unit: 'W/m·K', log: true, get: (m, c) => { if (m.kap != null) return m.kap; const p = slackProxy(m), k = slackScale(c.store); return p != null && isFinite(k) ? p * k : null; } },
  muRho: { label: 'Mass attenuation μ/ρ', unit: 'cm²/g', log: true, get: (m, c) => attenuationOf(m, c.store, energyIndex(c)).muRho },
  mu: { label: 'Linear attenuation μ', unit: '1/cm', log: true, get: (m, c) => attenuationOf(m, c.store, energyIndex(c)).mu },
  hvl: { label: 'Half-value layer', unit: 'mm', log: true, get: (m, c) => { const h = attenuationOf(m, c.store, energyIndex(c)).hvlCm; return h == null ? null : h * 10; } },
  leqT: { label: 'Stopping per thickness, relative to lead', unit: '× lead', get: (m, c) => { const a = attenuationOf(m, c.store, energyIndex(c)).mu, b = lead(c).mu; return a != null && b ? a / b : null; } },
  leqM: { label: 'Stopping per mass, relative to lead', unit: '× lead', get: (m, c) => { const a = attenuationOf(m, c.store, energyIndex(c)).muRho, b = lead(c).muRho; return a != null && b ? a / b : null; } }
};

export interface Rule { p: PropKey; min?: number | null; max?: number | null; }
export interface Param { id: string; label: string; unit: string; min: number; max: number; step: number; value: number; choices?: { v: number; label: string }[]; }

export interface Need {
  id: string; name: string; short: string; blurb: string; uses: string;
  params?: Param[];
  rules: (p: Record<string, number>) => Rule[];
  /** a class or composition condition; returns a reason string when the material is out of scope */
  scope?: (m: Material, c: Ctx) => string | null;
  obj?: (m: Material, c: Ctx) => number;
  fitAbs?: (m: Material, c: Ctx) => number;
  show: PropKey[];
  caveat: string;
  /** blurb and caveat for the open example data (OQMD and Materials Project values, no candidates), where they differ */
  blurbOpen?: string;
  caveatOpen?: string;
  changed?: string;
  filters?: Partial<Filters>;
  standards?: string[];
  /** engineering domains the need serves (neutral names; no agency taxonomy codes in the product) */
  domains?: string[];
}

export interface Filters {
  radioactive: boolean; reactive: boolean; toxic: boolean; critical: boolean; usmade: boolean; china: boolean;
  compounds: boolean; inrange: boolean; noble: boolean; strict: boolean; maxEl: number;
  must: string; avoid: string[]; only: '' | 'lunar' | 'metals';
  saltFail: boolean; mpKnown: boolean; scarce: boolean; molecular: boolean;
  /** hide elements that are gases or liquids at room temperature */
  fluids: boolean;
}

/** The need's blurb and caveat for the data that is loaded (the open example data has its own wording where needed). */
export function needBlurb(n: Need, store: Store): string { return store.basis.id === 'open' && n.blurbOpen ? n.blurbOpen : n.blurb; }
export function needCaveat(n: Need, store: Store): string { return store.basis.id === 'open' && n.caveatOpen ? n.caveatOpen : n.caveat; }

export const DEFAULT_FILTERS = (): Filters => ({
  radioactive: true, reactive: false, toxic: false, critical: false, usmade: false, china: false,
  compounds: true, inrange: true, noble: true, strict: false, maxEl: 3, must: '', avoid: [], only: '',
  saltFail: true, mpKnown: false, scarce: false, molecular: true, fluids: true
});

export const LUNAR = new Set(['O', 'Si', 'Al', 'Ca', 'Fe', 'Mg', 'Ti']);
export const SCARCE = new Set([...PLATINUM_GROUP, 'Re', 'Au']);

const v = (m: Material, c: Ctx, p: PropKey) => PROPS[p].get(m, c);

export const NEEDS: Need[] = [
  {
    id: 'damping', name: 'Heavy and soft', short: 'Dense, slow-sound vibration mass',
    blurb: 'A dense material in which sound travels slowly, so it stores and sheds vibration.',
    uses: 'Vibration isolation mounts, acoustic dead masses, damping layers',
    rules: () => [{ p: 'rho', min: 5 }, { p: 'VL', max: 2.8 }, { p: 'Z', min: 8, max: 16 }],
    obj: (m) => Math.log(m.rho! / m.VL!), show: ['rho', 'VL', 'Z'],
    caveat: 'Damping itself (energy lost per cycle) cannot be predicted from composition, density and elastic constants. Density and sound speed only say the material is heavy and soft.',
    standards: ['astm-e494', 'astm-e1876', 'astm-e756'], domains: ['materials, structures and manufacturing']
  },
  {
    id: 'target', name: 'Match an impedance', short: 'Hit a target acoustic impedance',
    blurb: 'A single-phase material whose acoustic impedance sits close to a target, for example to join two materials in an ultrasound stack.',
    uses: 'Ultrasound transducer layers and backings, sonar windows, inspection probes',
    params: [{ id: 'T', label: 'Target impedance', unit: 'MRayl', min: 3, max: 100, step: 0.5, value: 20 }, { id: 'tol', label: 'Tolerance', unit: '%', min: 3, max: 40, step: 1, value: 15 }],
    rules: p => [{ p: 'Z', min: p.T / (1 + p.tol / 100), max: p.T * (1 + p.tol / 100) }],
    fitAbs: (m, c) => 1 - Math.abs(Math.log(m.Z! / c.params.T)) / Math.log(1 + c.params.tol / 100),
    show: ['Z', 'zML', 'rho', 'VL'],
    caveat: 'Below about 8 MRayl almost no dense single compound qualifies; medical matching layers are usually particles in a polymer. For candidates the desk shows the impedance from density × sound speed and asks the finder\'s own machine-learning impedance to pass the same limits.',
    changed: 'Version 0.1 showed and ranked the finder\'s machine-learning impedance, which can disagree with the candidate\'s own density and sound speed by 8% or more. The desk now shows the value from density and sound speed and requires both to pass.',
    standards: ['astm-e494'], domains: ['materials, structures and manufacturing']
  },
  {
    id: 'light', name: 'Light and stiff', short: 'High stiffness for its weight',
    blurb: 'Low density with a high Young’s modulus per unit weight. Steel, aluminium and titanium all sit near 25 GPa·cm³/g.',
    uses: 'Aerospace and drone structures, robot arms, precision instruments',
    rules: () => [{ p: 'rho', max: 5 }, { p: 'Er', min: 25 }],
    obj: m => Math.log(m.Er!), show: ['Er', 'rho', 'E'],
    caveat: 'Stiffness is not strength, and brittleness is not predicted. The densities of known compounds were worked back from AFLOW Debye temperatures and can be off by more than 10%, which moves E/ρ by the same share.',
    caveatOpen: 'Stiffness is not strength, and brittleness is not predicted. The densities come from plain DFT volumes per atom, which usually run a few percent large, so densities usually run a few percent low and E/ρ a few percent high.',
    standards: ['astm-e111', 'astm-e1876', 'astm-c1259', 'astm-b962', 'mmpds', 'cmh17'], domains: ['materials, structures and manufacturing']
  },
  {
    id: 'hard', name: 'Hard, wear-resistant', short: 'Hard compounds for tools and coatings',
    blurb: 'High hardness from the Mazhnik–Oganov model, with Chen and Tian shown beside it. Metallic hard compounds such as tungsten carbide and titanium nitride are included.',
    uses: 'Cutting tools, wear coatings, abrasives',
    rules: () => [{ p: 'Hmo', min: 10 }],
    scope: m => (m.kind === 'element' ? (isMetal(m.comp[0][0]) ? 'The hardness models are not tested on pure metals.' : null)
      : m.cls === 'molecular' ? 'Molecular compounds have no bulk hardness.'
        : m.cls === 'metallic' ? 'The hardness models are not tested on intermetallic compounds made only of metals.' : null),
    obj: m => m.Hmo!, show: ['Hmo', 'Hc', 'H', 'E'],
    caveat: 'On 46 covalent and ionic crystals the Mazhnik–Oganov model has a root-mean-square error of 4.1 GPa and Chen\'s 4.4 GPa. In the paper\'s own table the Mazhnik–Oganov value is 28% high for WC, 19% high for TiN, 27% low for TiC and 47% high for ReB2. Neither model is tested on pure metals or on intermetallics, and above a Poisson\'s ratio of about 0.3 the Mazhnik–Oganov factor is outside its tested range (flagged). Measured hardness also depends on grain size, porosity and load.',
    changed: 'Version 0.1 left out every element, which removed diamond, boron and silicon. Non-metal elements are now included (the element C carries diamond\'s constants); pure metals and intermetallics stay out.',
    standards: ['astm-e384', 'astm-e92', 'astm-c1327', 'astm-c1421', 'astm-g99', 'astm-g65'], domains: ['materials, structures and manufacturing']
  },
  {
    id: 'ductile', name: 'Tough, formable metal', short: 'Metals likely to bend before they break',
    blurb: 'Metals and intermetallics with Pugh ratio K/G of at least 1.75, a classic screen for ductility, and useful stiffness.',
    uses: 'Structural alloys, fasteners, formable parts',
    rules: () => [{ p: 'pugh', min: 1.75 }, { p: 'E', min: 40 }],
    scope: m => (m.kind === 'element' ? (isMetal(m.comp[0][0]) ? null : 'Not a metal.') : m.cls === 'metallic' ? null : 'Pugh\'s ratio was derived for metals; oxides, nitrides, carbides, halides and other ceramics can pass it and still be brittle.'),
    obj: m => Math.log(m.pugh!), show: ['pugh', 'E', 'rho'],
    filters: { scarce: true },
    caveat: 'On held-out compounds the ductile call was right 81% of the time, against 68% for always guessing "ductile". Some metals that pass are brittle at room temperature; tungsten is the best-known case. Fracture toughness of metals is not computed: the model for it needs electronic data the desk does not have.',
    caveatOpen: 'The Pugh ratio is a screen, not a test: some metals that pass are brittle at room temperature, tungsten being the best-known case. The moduli are DFT values from the Materials Project. Fracture toughness of metals is not computed: the model for it needs electronic data the desk does not have.',
    changed: 'Version 0.5 accepted any predicted metal, which put iron oxide (FeO, wrongly metallic in plain DFT) first; the search accepts only compositions made entirely of metals. Version 0.1 of the desk ranked by stiffness as well, which put rhenium first and aluminium 176th; it now ranks by Pugh\'s ratio alone, keeps the 40 GPa stiffness floor, and hides platinum-group metals, rhenium and gold by default.',
    standards: ['astm-e8', 'astm-e9', 'astm-e23', 'astm-e1820', 'astm-e399', 'mmpds'], domains: ['materials, structures and manufacturing']
  },
  {
    id: 'shield', name: 'X-ray and gamma shielding', short: 'Stops photons per thickness or per mass',
    blurb: 'Ranked by attenuation at a chosen photon energy, computed from the composition with an exact mixture rule, relative to lead.',
    uses: 'Medical and industrial shielding, lead-free aprons and containers',
    params: [
      { id: 'E', label: 'Photon energy', unit: 'keV', min: 60, max: 662, step: 1, value: 100, choices: [{ v: 60, label: '60 keV, diagnostic X-ray' }, { v: 100, label: '100 keV, diagnostic X-ray' }, { v: 140, label: '140 keV, technetium-99m' }, { v: 662, label: '662 keV, caesium-137' }] },
      { id: 'mode', label: 'Limit', unit: '', min: 0, max: 1, step: 1, value: 0, choices: [{ v: 0, label: 'Thickness (thinnest shield)' }, { v: 1, label: 'Mass (lightest shield)' }] }
    ],
    rules: p => (p.mode === 1 ? [{ p: 'leqM', min: 0.8 }] : [{ p: 'leqT', min: 0.5 }]),
    obj: (m, c) => Math.log((c.params.mode === 1 ? v(m, c, 'muRho') : v(m, c, 'mu')) ?? NaN),
    show: ['leqT', 'leqM', 'hvl'],
    filters: { scarce: true },
    caveat: 'Narrow-beam attenuation from the Elam, Ravel and Sieber (2002) tables, without build-up from scattered photons. The table ends at 800 keV, so cobalt-60 (1.17 and 1.33 MeV) is not offered; at those energies attenuation per gram barely depends on composition and density sets the thickness. Platinum-group metals, rhenium and gold are hidden by default because of price and scarcity, and mercury, a liquid, is left out with the other gases and liquids.',
    changed: 'Version 0.5 ranked by density times mean atomic number, which put rhenium, osmium and platinum compounds ahead of lead (23rd). Attenuation is now computed at the energy you choose, and scarce metals are hidden by default. Version 0.1 of the desk ranked liquid mercury sixth; gases and liquids are now left out.',
    standards: ['iec-61331-1', 'astm-f2547', 'astm-b962'], domains: ['radiation protection and habitation']
  },
  {
    id: 'solar', name: 'Solar absorber', short: 'Semiconductor with a sunlight-sized gap',
    blurb: 'A semiconductor whose band gap, measured where known and otherwise estimated with AFLOW\'s fitted correction, lies between 1.0 and 1.8 eV.',
    uses: 'Photovoltaic absorbers, photodetectors',
    rules: () => [{ p: 'gp', min: 50 }, { p: 'gapUse', min: 1.0, max: 1.8 }],
    fitAbs: m => 1 - Math.abs((m.gapX ?? m.gapFit ?? 0) - 1.34) / 0.5,
    show: ['gapUse', 'gap', 'gp'],
    caveat: 'AFLOW\'s fitted correction (1.348 × PBE gap + 0.913 eV) was checked against the measured gaps of 155 known compounds in the desk: it is off by 1.3 eV (root mean square) and too high by 0.45 eV on average, and by about 1.2 eV for measured gaps below 1 eV. A candidate\'s predicted PBE gap has its own ±1.24 eV range. So the fitted value alone cannot place a compound inside a 0.8 eV window: treat candidates here as leads for a measurement. Whether the gap is direct and how strongly the material absorbs are not predicted. A PBE gap of zero stays zero, so possible Mott insulators are flagged rather than ranked.',
    caveatOpen: 'The PBE gaps are OQMD values. AFLOW\'s fitted correction (1.348 × PBE gap + 0.913 eV; Setyawan and Curtarolo 2011) was checked against 155 measured gaps in the full desk: it is off by 1.3 eV (root mean square) and too high by 0.45 eV on average, and by about 1.2 eV for measured gaps below 1 eV. So the fitted value alone cannot place a compound inside a 0.8 eV window. Measured gaps are shown only for GaAs, InP, InAs, GaN, CdTe, ZnO and CdSe, each with its source. Whether the gap is direct and how strongly the material absorbs are not predicted. A PBE gap of zero stays zero, so possible Mott insulators are flagged rather than ranked.',
    changed: 'Version 0.5 applied the window to raw PBE gaps, which excluded gallium arsenide and cadmium telluride. Version 0.1 of the desk still removed every compound whose PBE gap is zero, cadmium telluride among them; a measured gap above zero now counts as a gap, and measured gaps for GaAs, InP, InAs, GaN, CdTe, ZnO and CdSe were added from the Ioffe Institute, HyperPhysics and PVEducation tables.',
    standards: ['iec-60904-1', 'astm-e948', 'astm-e1021'], domains: ['power and energy storage']
  },
  {
    id: 'thermo', name: 'Thermoelectric', short: 'Small gap, heavy, soft lattice',
    blurb: 'A small band gap, heavy atoms and a low lattice thermal conductivity, the usual screen for turning heat into electricity. Ranked by AFLOW\'s lattice thermal conductivity where it was computed and by a rough Slack-type estimate otherwise.',
    blurbOpen: 'A small band gap, heavy atoms and a low lattice thermal conductivity, the usual screen for turning heat into electricity. The example data has no computed thermal conductivities, so compounds are ranked by a relative Slack-type estimate from the mean atomic mass, the Debye temperature and the volume per atom.',
    uses: 'Waste-heat recovery, solid-state cooling, radioisotope power',
    rules: () => [{ p: 'gp', min: 50 }, { p: 'gap', min: 0.0, max: 1.0 }, { p: 'debye', max: 250 }, { p: 'mbar', min: 70 }],
    scope: m => (m.kind === 'known' && !((m.gap ?? 0) > 0 || (m.gapX ?? 0) > 0) ? 'A metal in DFT.' : null),
    // With no computed conductivities to scale against (open example data), the unscaled proxy gives the same order.
    obj: (m, c) => { const k = PROPS.kapEst.get(m, c); if (k != null && k > 0) return -Math.log(k); const p = isFinite(slackScale(c.store)) ? null : slackProxy(m); return p != null && p > 0 ? -Math.log(p) : NaN; },
    show: ['kapEst', 'gap', 'debye'],
    caveat: 'A rough screen, not a prediction of the figure of merit zT: band degeneracy, carrier mobility and doping are not predicted. The thermal-conductivity estimate leaves out the Grüneisen parameter and the size of the unit cell, both of which Slack\'s formula needs. PBE gaps of heavy-element compounds can be off in either direction, so the window is wide. Bi2Te3 and Sb2Te3 are not in the desk\'s data.',
    caveatOpen: 'A rough screen, not a prediction of the figure of merit zT: band degeneracy, carrier mobility and doping are not predicted. With no computed thermal conductivities to scale against, the estimate only orders compounds and has no units, so the thermal-conductivity column stays empty; it also leaves out the Grüneisen parameter and the size of the unit cell, both of which Slack\'s formula needs. PBE gaps of heavy-element compounds can be off in either direction, so the window is wide.',
    changed: 'Version 0.1 ranked by the lowest Debye temperature alone, which put Ag2O first and lead telluride 36th. It now ranks by an estimate of lattice thermal conductivity.',
    standards: ['astm-e1461', 'astm-e1269', 'astm-e1225'], domains: ['power and energy storage']
  },
  {
    id: 'fast', name: 'Fast sound, stiff lattice', short: 'High sound speed and Debye temperature',
    blurb: 'Sound travels fast and the lattice is stiff. Useful for high-frequency acoustic devices and, in non-metals, for spreading heat.',
    uses: 'Acoustic-wave device substrates, delay lines, heat spreaders',
    rules: () => [{ p: 'VL', min: 7 }, { p: 'debye', min: 450 }],
    obj: m => m.VL!, show: ['VL', 'debye', 'kap'],
    caveat: 'Thermal conductivity is not predicted for candidates; a high Debye temperature only makes it more likely in non-metals.',
    standards: ['astm-e494', 'astm-e1461'], domains: ['thermal management']
  },
  {
    id: 'insulator', name: 'Electrical insulator', short: 'Wide band gap, solid at room temperature',
    blurb: 'A solid non-metal whose band gap, measured where known and otherwise estimated, is at least 3 eV.',
    uses: 'Electrical insulation, capacitor dielectrics, transparent windows and coatings, substrates for power electronics',
    rules: () => [{ p: 'gp', min: 50 }, { p: 'gapUse', min: 3 }],
    scope: m => (m.cls === 'molecular' ? 'Probably a gas, liquid or molecular solid at room temperature.' : null),
    obj: m => m.gapX ?? m.gapFit ?? 0, show: ['gapUse', 'gap', 'rho'],
    caveat: 'Dielectric strength, leakage and loss are not predicted, and a candidate\'s gap carries its model\'s error.',
    changed: 'Version 0.5 ranked molecular gases such as SiF4 and CO2 first. Compositions that are probably molecular or volatile are now out of scope, and simple salts that cannot balance their charges are hidden.',
    standards: ['astm-d149', 'astm-d150', 'astm-d257'], domains: ['materials, structures and manufacturing', 'thermal management']
  },
  {
    id: 'hydrogen', name: 'Hydrogen storage', short: 'Hydrogen-rich material',
    blurb: 'A compound holding at least 5% hydrogen by weight, a common threshold in hydrogen-storage research.',
    uses: 'Hydrogen fuel storage, hydrogen purification',
    rules: () => [{ p: 'wH', min: 5 }],
    obj: m => m.wH, show: ['wH', 'rho', 'gp'],
    changed: 'Version 0.1 put hydrogen gas first. Elements that are gases or liquids at room temperature are now left out of every search (the "gases and liquids" filter).',
    caveat: 'The US Department of Energy targets apply to the whole storage system: 0.055 kg of hydrogen per kg of system for 2025 and 0.065 as the ultimate target. A system weighs more than its storage material, so the material must hold noticeably more. Release temperature, reversibility and air sensitivity are not predicted.',
    standards: ['doe-h2-best-practice'], domains: ['power and energy storage', 'thermal management']
  },
  {
    id: 'spacerad', name: 'Space radiation shielding', short: 'Hydrogen-rich and light',
    blurb: 'Ranks compounds that hold at least 4% hydrogen by weight and are lighter on average than aluminium by how much hydrogen they hold, the usual proxy for shielding against galactic cosmic rays.',
    uses: 'Habitat and spacecraft shielding against galactic cosmic rays and solar particle events',
    rules: () => [{ p: 'zbar', max: 13 }, { p: 'wH', min: 4 }],
    obj: m => m.wH, show: ['wH', 'zbar', 'rho'],
    changed: 'Version 0.1 dropped the 4% hydrogen minimum of site 0.5.1, so seven of the top twelve held no hydrogen. The minimum is back.',
    caveat: 'Hydrogen content is a proxy. Dose reduction needs a radiation transport calculation (for example the HZETRN code or the OLTARIS web tool). High-density polyethylene is the usual reference material, and the desk covers inorganic compounds only, so polymers are absent. Lithium hydride, which shielding studies single out among metal hydrides, has no entry here.',
    caveatOpen: 'Hydrogen content is a proxy. Dose reduction needs a radiation transport calculation (for example the HZETRN code or the OLTARIS web tool). High-density polyethylene is the usual reference material, and the desk covers inorganic compounds only, so polymers are absent.',
    standards: ['astm-e2089'], domains: ['radiation protection and habitation']
  },
  {
    id: 'custom', name: 'Custom', short: 'Set your own limits',
    blurb: 'Set your own lower and upper limits on up to four properties and choose what to maximise.', uses: 'Anything',
    rules: () => [], show: [], caveat: ''
  }
];

export const needById = (id: string) => NEEDS.find(n => n.id === id);
