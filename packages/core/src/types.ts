/** Shapes of the desk's data files (written by pipeline/build_desk_data.py). */

export interface Hazard { text: string; exclude: boolean; cls: string; compound: boolean; }

export interface ChinaItem { st: 'control' | 'suspended' | 'licence'; ins: string; scope: string; state: string; src: string[]; /** end date of a suspension or temporary measure (YYYY-MM-DD) */ ends?: string; }

export interface Sourcing {
  lv: number | null; sum: string; ev: string | null;
  nir: { text: string; value: number | null; qual: string } | null; nirf: string | null;
  imp: [string, number][]; impo: number | null; impf: string | null; q: number | null;
  pr: { usd: number; src: string; basis: string; lb: boolean; form: string; market: string; yr: number; conv: string; note: string | null } | null;
  cn: { st: string; note: string | null; items: ChinaItem[]; noteSrc?: string[] };
  df: string | null; crit: boolean; critas: string | null; note: string | null; url: string | null; ch: string | null;
  g: { v: number; prod: string; src: string; yr: string; q: string; note: string | null; url?: string } | null;
  en: { v: number; prod: string; src: string; yr: string; q: string; note: string | null; url?: string } | null;
  alts: unknown[];
}

export interface ElementRow {
  sym: string; name: string; Z: number; block: string; period: number; group: number | null; mass: number;
  BE_A: number | null; X: number | null; state: string; rho: number | null; rho_basis: string | null;
  K: number | null; G: number | null; V_L: number | null; Z_L: number | null; tier: string; basis: string;
  price: number | null; risk: number | null; conc: number | null; top3: string | null; recyc: string | null; subst: string | null;
  crit: boolean; crit_note: string | null; imp: string | null; imp_note: string | null; haz: Hazard[]; uses: string | null;
  src: Sourcing;
  ox: { ox: number[]; dom: number | null; domShare: number | null; posReports: number; counts?: Record<string, number> } | null;
  scale: { mendeleev: number | null; pettifor: number | null; glawe: number | null } | null;
  /** mass attenuation coefficient, cm2/g, at the energies in meta.energies_keV */
  mu: number[] | null;
  /** where the mechanical values come from, and any second value that disagrees (pipeline/element_sources.json) */
  mech?: ElementMech;
}

export interface ElementMech {
  source: string | null; method: string; temperature: string; phase: string; doi: string | null; status: string;
  note: string | null; alt: { Z_L: number; about?: string; source: string } | null; range: [number, number] | null;
  mismatch?: { Z_moduli: number; Z_L: number };
}

export interface CandidateColumns {
  f: string[]; ea: number[]; ef: number[]; z: number[]; rho: number[]; K: number[]; G: number[];
  gp: number[]; gap: number[]; dec: string[]; dd: number[]; ad: number[]; cb: (number | null)[]; sp: string[]; run: number[];
  ea2: (number | null)[]; dec2: string[]; oq: (number | null)[]; oqh: (number | null)[]; mp: (number | null)[]; mpd: (number | null)[];
}

export interface KnownColumns {
  f: string[]; K: number[]; G: number[]; rho: number[]; debye: number[]; gap: (number | null)[]; above: (number | null)[];
  oq: (number | null)[]; oqh: (number | null)[]; mpd: (number | null)[]; gapx: (number | null)[]; kap: (number | null)[]; alpha: (number | null)[];
  /** source key of each measured gap (meta.gap_sources) */
  gapxs?: (string | null)[];
  /** decomposition of known compounds above the hull, "phaseIndex:percent;..." into phases.rebuilt */
  dec2?: string[];
}

/** OQMD compositions within 0.1 eV/atom of the hull of their own system (eh 0 means on the hull); meV/atom. */
export interface NearFile { note?: string; f: string[]; ef: number[]; eh: number[]; }

export interface PhasesFile { original: string[]; rebuilt: { f: string; ef: number | null }[]; }

export interface Meta {
  built: string;
  finder: { version: string; generated: string };
  models: any;
  runs: any;
  extended: any;
  sourcing_meta: any;
  energies_keV: number[];
  reference: { source: string; rows: number; compositions_used: number; numerical_failures_removed: { f: string; ef: number }[]; training_cutoff_bracket_eV: [number, number] };
  materials_project: { source: string; compositions: number };
  experimental_gaps: { source: string; compositions: number };
  stats: any;
  calibration?: Calibration;
  supply_updates?: SupplyUpdate[];
  gap_sources?: Record<string, { text: string; url: string }>;
  gap_fit?: { slope: number; intercept: number; source: string; n: number; rmsEV: number; biasEV: number; nBelow1EV: number; biasBelow1EV: number | null };
  [k: string]: unknown;
}

/** How often DFT agreed with the model, measured on candidates that OQMD had computed. */
export interface Calibration {
  n: number;
  meanErrorMeV: number;
  medianErrorMeV: number;
  dftNearHullShare: number;
  bins: { from: number | null; to: number | null; n: number; dftNearHullShare: number; dftMedianMeV: number }[];
  meanAbsErrorMeV?: number;
  errorP05MeV?: number;
  errorP95MeV?: number;
  withinHalfWidthShare?: number;
  dftNearHullShare95?: [number, number] | null;
  dftOnHull?: number;
  materialsProject?: { n: number; onHull: number; nearHull: number; nearHullShare: number | null; nearHullShare95: [number, number] | null };
}

export interface SupplyUpdate { date: string; text: string; source: string; verified: string; ends?: string; }

export type MaterialKind = 'element' | 'known' | 'candidate' | 'user';
