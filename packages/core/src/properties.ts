/**
 * Properties derived from density and the bulk and shear moduli, with the source of each formula.
 *
 * Units: K, G, E in GPa; density in g/cm3; sound speeds in km/s; impedance in MRayl; hardness in GPa;
 * fracture toughness in MPa·m^1/2; Debye temperature in K; mean atomic mass in g/mol.
 */

const HPL = 6.62607015e-34, KB = 1.380649e-23, NA = 6.02214076e23;

export interface Derived {
  VL: number | null; VS: number | null; E: number | null; nu: number | null; pugh: number | null;
  /** Tian, Xu and Zhao 2012: H = 0.92 k^1.137 G^0.708 with k = G/K. Fitted to covalent and ionic crystals. */
  H: number | null;
  /** Chen, Niu, Li and Li 2011: H = 2 (k^2 G)^0.585 - 3. Can go negative for soft solids. */
  Hc: number | null;
  /** Mazhnik and Oganov 2019: H = 0.096 chi(nu) E. Tested on covalent, ionic and metallic hard compounds. */
  Hmo: number | null;
  debye: number | null; Er: number | null; Z: number | null;
  /** Niu, Niu and Oganov 2019 fracture toughness for covalent and ionic crystals: V0^(1/6) G (K/G)^(1/2). */
  kic: number | null;
}

export const EMPTY_DERIVED: Derived = { VL: null, VS: null, E: null, nu: null, pugh: null, H: null, Hc: null, Hmo: null, debye: null, Er: null, Z: null, kic: null };

/** chi(nu) of Mazhnik and Oganov (J. Appl. Phys. 126, 125109, 2019), Eq. (11), with the plus sign on 19.6 nu^3.
 * Checked by reproducing their Table I: diamond (E 1114 GPa, nu 0.07) gives 98.9 GPa; WC (737, 0.22) gives 35.0 GPa. */
export function chiMO(nu: number): number {
  return (1 - 8.5 * nu + 19.5 * nu * nu) / (1 - 7.5 * nu + 12.2 * nu * nu + 19.6 * nu ** 3);
}

export function hardnessMO(E: number, nu: number): number {
  return 0.096 * chiMO(nu) * E;
}

export function hardnessChen(K: number, G: number): number {
  const k = G / K;
  return 2 * Math.pow(k * k * G, 0.585) - 3;
}

export function hardnessTian(K: number, G: number): number {
  return 0.92 * Math.pow(G / K, 1.137) * Math.pow(G, 0.708);
}

/** Niu, Niu and Oganov (J. Appl. Phys. 125, 065105, 2019), covalent and ionic crystals, in SI units:
 * K_IC = V0^(1/6) G (K/G)^(1/2) with V0 in m3 per atom and G in Pa gives Pa·m^1/2.
 * V0 = mbar / (rho NA) is in cm3 per atom when rho is in g/cm3, so it is multiplied by 1e-6 to give m3 per atom.
 * Checked: diamond (V0 5.67 A^3, G 520 GPa, K 442 GPa) gives 6.4 MPa·m^1/2 (paper 6.3; measured 5.3 to 6.7).
 * Not valid for metals, which need the density of states at the Fermi level. */
export function toughnessNiu(K: number, G: number, rho: number, mbar: number): number {
  const v0 = (mbar / (rho * NA)) * 1e-6;            // m3 per atom
  return (Math.pow(v0, 1 / 6) * G * 1e9 * Math.sqrt(K / G)) / 1e6;
}

export function derive(K: number | null, G: number | null, rho: number | null, mbar: number | null): Derived {
  if (!(K! > 0 && G! > 0 && rho! > 0 && mbar! > 0)) return { ...EMPTY_DERIVED };
  const k = K!, g = G!, r = rho!, m = mbar!;
  const VL = Math.sqrt((k + (4 * g) / 3) / r), VS = Math.sqrt(g / r);
  const E = (9 * k * g) / (3 * k + g), nu = (3 * k - 2 * g) / (2 * (3 * k + g)), pugh = k / g;
  const vm = Math.pow((2 / VS ** 3 + 1 / VL ** 3) / 3, -1 / 3) * 1e3;
  const n = ((r * 1e3) / (m * 1e-3)) * NA;
  const debye = (HPL / KB) * Math.cbrt((3 * n) / (4 * Math.PI)) * vm;
  return {
    VL, VS, E, nu, pugh,
    H: hardnessTian(k, g), Hc: hardnessChen(k, g), Hmo: hardnessMO(E, nu),
    debye, Er: E / r, Z: r * VL, kic: toughnessNiu(k, g, r, m)
  };
}

/** AFLOW's fitted gap, Eg_fit = 1.348 Eg_PBE + 0.913 eV for Eg_PBE > 0 (Setyawan et al., ACS Comb. Sci. 13, 382, 2011).
 * The desk measures its own error of this fit against measured gaps (meta.gap_fit): on 155 known compounds the
 * root-mean-square error is 1.32 eV, and the fit overestimates gaps below 1 eV by about 1.2 eV on average.
 * A zero PBE gap stays zero: the fit cannot repair compounds that PBE wrongly calls metals. */
export const GAP_FIT_SLOPE = 1.348, GAP_FIT_INTERCEPT = 0.913;
export function gapFit(pbe: number | null): number | null {
  if (pbe == null || !isFinite(pbe)) return null;
  return pbe > 0 ? GAP_FIT_SLOPE * pbe + GAP_FIT_INTERCEPT : 0;
}

/**
 * Range of a quantity computed from K, G and density when each input has its own range: the lowest and highest
 * values over the corners of the box of inputs. Used for hardness and toughness, whose models are not monotonic in
 * K and G separately (hardness rises with G but falls with K), so dividing and multiplying by one factor is wrong.
 */
export function cornerRange(fn: (K: number, G: number, rho: number) => number | null, K: [number, number], G: [number, number], rho: [number, number]): [number, number] | null {
  let lo = Infinity, hi = -Infinity;
  for (const k of K) for (const g of G) for (const r of rho) {
    const v = fn(k, g, r);
    if (v == null || !isFinite(v)) continue;
    lo = Math.min(lo, v); hi = Math.max(hi, v);
  }
  return isFinite(lo) ? [lo, hi] : null;
}

/** Photon energies (keV) of the attenuation table (Elam, Ravel and Sieber 2002, via xraydb). */
export const ATTENUATION_KEV = [60, 100, 140, 662] as const;
export const ATTENUATION_TEXT: Record<number, string> = {
  60: '60 keV (diagnostic X-ray range)',
  100: '100 keV (diagnostic X-ray range)',
  140: '140 keV (technetium-99m)',
  662: '662 keV (caesium-137)'
};

/** Mass attenuation coefficients at every table energy, or null when an element has no table. */
export function massAttenuationAll(wfrac: [string, number][], mu: (sym: string) => number[] | null | undefined): number[] | null {
  const out = ATTENUATION_KEV.map(() => 0);
  for (const [s, w] of wfrac) {
    const row = mu(s);
    if (!row) return null;
    for (let i = 0; i < out.length; i++) { if (row[i] == null) return null; out[i] += w * row[i]; }
  }
  return out;
}

/** Mass attenuation coefficient (cm2/g) of a compound from its mass fractions: an exact mixture rule. */
export function massAttenuation(wfrac: [string, number][], mu: (sym: string) => number[] | null | undefined, energyIndex: number): number | null {
  let total = 0;
  for (const [s, w] of wfrac) {
    const row = mu(s);
    if (!row || row[energyIndex] == null) return null;
    total += w * row[energyIndex];
  }
  return total;
}

/** Share of sound energy reflected at a flat interface between impedances z1 and z2 (normal incidence). */
export function reflection(z1: number, z2: number): number {
  const r = (z2 - z1) / (z2 + z1);
  return r * r;
}

/** Lowest and highest reflected share against a target impedance over a range of impedances. The reflection grows
 * with distance from the target on either side, so the extremes are at the ends of the range, or zero inside it. */
export function reflectionRange(target: number, z: [number, number]): [number, number] {
  const [lo, hi] = z[0] <= z[1] ? z : [z[1], z[0]];
  const a = reflection(target, lo), b = reflection(target, hi);
  const min = target >= lo && target <= hi ? 0 : Math.min(a, b);
  return [min, Math.max(a, b)];
}
