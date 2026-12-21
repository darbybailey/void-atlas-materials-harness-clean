/** The desk's in-memory data: elements, known compounds, candidates, chemical systems and look-ups. */
import type { Composition } from './formula.ts';
import { parseFormula, compKey, systemKey } from './formula.ts';
import type { Material } from './material.ts';
import { buildMaterial } from './material.ts';
import type { CandidateColumns, ElementRow, KnownColumns, Meta, NearFile, PhasesFile } from './types.ts';
import { CANDIDATE_BASE, CandidateTable, MAX_ELEMENTS_PER_ROW } from './table.ts';
import { certainty, hullDistance } from './stability.ts';
import { hullEnergy } from './lp.ts';
import type { HullPhase } from './lp.ts';

export const MEASURED_GAP: Record<string, number> = { Si: 1.12, Ge: 0.66, Te: 0.33, C: 5.47 };
const NONMETAL_SOLIDS = new Set(['B', 'P', 'S', 'Se', 'I']);
const CACHE_LIMIT = 5000;

export interface SystemInfo {
  key: string;
  elements: string[];
  known: number[];        // material ids
  candidates: number[];   // material ids
  /** phases the finder's original reference list lacked in this binary system */
  missingPhases?: string[];
}

export interface StandardsFile {
  version: string;
  checked: string;
  standards: Standard[];
  steps: StepTemplate[];
  uses: UseProfile[];
}

export interface Standard {
  id: string; org: string; designation: string; title: string; scope: string;
  url: string; checked: string; status?: string; access: 'free' | 'paid' | 'free-registration';
  measures?: string[];
  /** short label where org plus designation would be long or repeat itself */
  short?: string;
}

/** Full name of a standard without repeating the organisation ("IEC 60904-1:2020", "ASTM E8/E8M-25"). */
export function standardName(s: Pick<Standard, 'org' | 'designation'>): string {
  return s.designation.startsWith(s.org) || s.org.length > 12 ? s.designation : `${s.org} ${s.designation}`;
}

/** Short label for a standard: the designation alone when it already carries the organisation's name. */
export function standardLabel(s: Standard): string {
  if (s.short) return s.short;
  const first = s.designation.split(' ')[0];
  if (s.designation.startsWith(s.org + ' ')) return s.designation.split(' ').slice(0, 2).join(' ');
  if (s.designation.startsWith(s.org) || s.org.length > 12) return first;
  return `${s.org} ${first}`;
}

export interface StepTemplate {
  id: string; stage: 'compute' | 'identify' | 'measure' | 'qualify';
  title: string; text: string; standards?: string[]; when?: { classes?: string[]; needs?: string[]; always?: boolean };
}

export interface UseProfile {
  id: string; title: string; text: string; requirements: { text: string; standards: string[]; limit?: string }[];
}

/** An OQMD composition near the hull of its own system (energies in eV/atom). */
export interface NearRow { f: string; ef: number; eh: number; comp: Composition; }

/** What a composition would decompose into, from the rebuilt OQMD reference. */
export interface Competing {
  phases: { f: string; pct: number; ef: number | null }[];
  /** energy of the hull at this composition, without the composition itself (eV/atom) */
  hullEnergy: number | null;
  /** formation energy minus that hull energy: negative means stable by that much (eV/atom) */
  decompositionEnergy: number | null;
  basis: 'finder-rebuilt' | 'known-rebuilt' | 'hull-without-it' | 'none';
}

/** Which copy of the desk is running: the private build, or the public empty-harness copy. */
export type Edition = 'private' | 'public';

/**
 * Where the values of known compounds come from. The full desk uses AFLOW entries with computed elastic constants;
 * the open example data (public copy) uses OQMD and Materials Project values only, and carries no candidates.
 * Every text that names the source of a known compound's values reads it from here, so the two never get mixed up.
 */
export interface KnownBasis {
  id: 'aflow' | 'open';
  /** what the known-compound list is, for the dossier's "known or new" check */
  list: string;
  /** source of a known compound's band gap */
  gap: string;
  /** source of a known compound's elastic constants and the values worked out from them */
  moduli: string;
  /** source of a known compound's density */
  density: string;
  /** source of a known compound's lattice thermal conductivity */
  kap: string;
  /** a few words for quick answers */
  short: string;
  /** the open data sets the desk carries, for "not found" texts */
  carries: string;
}

export const KNOWN_BASIS: Record<KnownBasis['id'], KnownBasis> = {
  aflow: {
    id: 'aflow',
    list: 'In the desk\'s known-compound list: AFLOW entries with computed elastic constants, which mix compounds that have been made with structures that have only been calculated. Known compositions can still have unmeasured properties.',
    gap: 'AFLOW, PBE',
    moduli: 'AFLOW, DFT elastic constants',
    density: 'worked back from the AFLOW Debye temperature',
    kap: 'AFLOW AGL model',
    short: 'AFLOW DFT data',
    carries: 'OQMD 2018 snapshot, Materials Project CritExam set, AFLOW'
  },
  open: {
    id: 'open',
    list: 'In the loaded known-compound table, if the user supplied one. This empty harness ships no compound rows. Known compositions can still have unmeasured properties.',
    gap: 'from the loaded table, where present',
    moduli: 'from the loaded table, where present',
    density: 'from the loaded table, where present',
    kap: 'not in the empty harness',
    short: 'values from the loaded open tables',
    carries: 'the open tables the user loads; this copy ships empty compound files'
  }
};

export class Store {
  elements: ElementRow[] = [];
  bySym = new Map<string, ElementRow>();
  /** elements and known compounds; candidates live in `table` */
  materials: Material[] = [];
  elementIds: number[] = [];
  knownIds: number[] = [];
  candidateIds: number[] = [];
  byKey = new Map<string, number[]>();
  systems = new Map<string, SystemInfo>();
  phases: PhasesFile = { original: [], rebuilt: [] };
  referenceGaps: Record<string, string[]> = {};
  meta: Meta | null = null;
  standards: StandardsFile | null = null;
  edition: Edition = 'private';
  table: CandidateTable | null = null;
  /** the source of known compounds' values, from meta.known_basis (absent means the full desk's AFLOW list) */
  get basis(): KnownBasis { return KNOWN_BASIS[(this.meta as any)?.known_basis === 'aflow' ? 'aflow' : 'open']; }
  candidatesLoaded = false;
  /** number of candidates containing each element */
  candidateCount = new Map<string, number>();
  knownCount = new Map<string, number>();
  private built = new Map<number, Material>();
  private nearFile: NearFile | null = null;
  private nearIndex: Map<string, NearRow> | null = null;
  private stableIndex: Map<string, NearRow[]> | null = null;

  /** True when a near-hull / OQMD table with at least one row is loaded. */
  get nearCatalogLoaded(): boolean {
    return (this.nearFile?.f?.length ?? 0) > 0;
  }

  isElement = (s: string) => this.bySym.has(s);

  parse(f: string): Composition | null {
    const r = parseFormula(f, this.isElement);
    return r.ok ? r.comp : null;
  }

  // ------------------------------------------------------------------------------------------ loading

  loadElements(rows: ElementRow[]): void {
    this.elements = rows;
    this.bySym = new Map(rows.map(e => [e.sym, e]));
    rows.forEach(e => {
      const comp: Composition = new Map([[e.sym, 1]]);
      const m = this.add('element', comp, { rho: e.rho, K: e.K, G: e.G, ea: 0, roomState: e.state });
      if (e.V_L != null) m.VL = e.V_L;
      if (e.Z_L != null) m.Z = e.Z_L;
      m.gp = e.state === 'gas' || e.state === 'unknown' ? null : (e.sym in MEASURED_GAP || NONMETAL_SOLIDS.has(e.sym)) ? 100 : 0;
      m.gap = e.sym in MEASURED_GAP ? MEASURED_GAP[e.sym] : m.gp === 0 ? 0 : null;
      m.gapX = e.sym in MEASURED_GAP ? MEASURED_GAP[e.sym] : null;
      this.elementIds.push(m.id);
    });
  }

  loadKnown(kn: KnownColumns): void {
    for (let k = 0; k < kn.f.length; k++) {
      const comp = this.parse(kn.f[k]);
      if (!comp) continue;
      const gap = kn.gap[k];
      const gapX = kn.gapx?.[k] ?? null;
      const m = this.add('known', comp, {
        rho: kn.rho[k], K: kn.K[k], G: kn.G[k], gap, ea: kn.above[k],
        oq: kn.oq?.[k] != null ? kn.oq[k]! / 1000 : null,
        oqh: kn.oqh?.[k] != null ? kn.oqh[k]! / 1000 : null,
        mpd: kn.mpd?.[k] != null ? kn.mpd[k]! / 1000 : null,
        gapX, gapXSrc: kn.gapxs?.[k] ?? (gapX != null ? 'Z18' : null),
        kap: kn.kap?.[k] ?? null, alpha: kn.alpha?.[k] ?? null,
        debye: kn.debye[k], dec2: kn.dec2?.[k] ?? ''
      });
      // a measured gap above zero means a gap, whatever plain DFT says (review item A2)
      m.gp = gapX != null ? (gapX > 0 ? 100 : 0) : gap == null ? null : gap > 0 ? 100 : 0;
      this.knownIds.push(m.id);
      for (const [s] of m.comp) this.knownCount.set(s, (this.knownCount.get(s) ?? 0) + 1);
    }
  }

  private ensureTable(): CandidateTable {
    if (!this.table) this.table = new CandidateTable(this);
    return this.table;
  }

  private register(row: number): void {
    const t = this.table!;
    const id = CANDIDATE_BASE + row;
    this.candidateIds.push(id);
    const ids = this.byKey.get(t.key[row]);
    if (ids) ids.push(id); else this.byKey.set(t.key[row], [id]);
    this.systemFor(t.system[row]).candidates.push(id);
    const o = row * MAX_ELEMENTS_PER_ROW;
    for (let j = 0; j < t.nel[row]; j++) { const s = t.sym(t.els[o + j]); this.candidateCount.set(s, (this.candidateCount.get(s) ?? 0) + 1); }
  }

  private appendRows(c: CandidateColumns, from: number, to: number): number {
    const t = this.ensureTable();
    const start = t.n;
    let added = 0;
    for (let k = from; k < to; k++) {
      const row = t.append(c, k);
      if (row >= 0) { this.register(row); added++; }
    }
    t.finish(start, t.n, certainty, m => hullDistance(m).value);
    return added;
  }

  /** Load one candidate file at once (tests and the server). */
  loadCandidates(c: CandidateColumns): number {
    this.ensureTable().reserve(c.f.length);
    const added = this.appendRows(c, 0, c.f.length);
    this.candidatesLoaded = true;
    return added;
  }

  /** Load one candidate file in slices of about `budgetMs` of work each, yielding between slices so the page never
   * freezes (version 0.1 froze for about 2.5 seconds). */
  async loadCandidatesSliced(c: CandidateColumns, onProgress?: (done: number, total: number) => void, budgetMs = 12): Promise<number> {
    this.ensureTable().reserve(c.f.length);
    let added = 0, from = 0;
    const now = () => (typeof performance !== 'undefined' ? performance.now() : Date.now());
    while (from < c.f.length) {
      const t0 = now();
      let to = from;
      // work in small steps until the time budget is spent
      while (to < c.f.length && now() - t0 < budgetMs) {
        const next = Math.min(c.f.length, to + 50);
        added += this.appendRows(c, to, next);
        to = next;
      }
      from = to;
      onProgress?.(from, c.f.length);
      await new Promise(r => setTimeout(r, 0));
    }
    this.candidatesLoaded = true;
    return added;
  }

  loadPhases(p: PhasesFile): void { this.phases = p; }

  loadReferenceGaps(g: Record<string, string[]>): void {
    this.referenceGaps = g;
    for (const [sysName, missing] of Object.entries(g)) {
      const key = systemKey(sysName.split('-'));
      const s = this.systemFor(key);
      s.missingPhases = missing;
    }
  }

  /** OQMD compositions near the hull (near.json). The look-up tables are built on first use. */
  loadNear(file: NearFile): void {
    this.nearFile = file;
    this.nearIndex = null;
    this.stableIndex = null;
  }

  private buildNear(): void {
    const idx = new Map<string, NearRow>();
    const st = new Map<string, NearRow[]>();
    const file = this.nearFile;
    if (file) {
      for (let i = 0; i < file.f.length; i++) {
        const comp = this.parse(file.f[i]);
        if (!comp) continue;
        const row: NearRow = { f: file.f[i], ef: file.ef[i] / 1000, eh: file.eh[i] / 1000, comp };
        idx.set(compKey(comp), row);
        if (file.eh[i] === 0) {
          const key = systemKey(comp.keys());
          const list = st.get(key);
          if (list) list.push(row); else st.set(key, [row]);
        }
      }
    }
    this.nearIndex = idx;
    this.stableIndex = st;
  }

  /** The OQMD entry within 0.1 eV/atom of the hull for a composition, if there is one. */
  nearRow(comp: Composition): NearRow | null {
    if (!this.nearIndex) this.buildNear();
    return this.nearIndex!.get(compKey(comp)) ?? null;
  }

  /** Number of OQMD compositions on the hull, over every system. */
  get stableCount(): number {
    if (!this.stableIndex) this.buildNear();
    let n = 0;
    for (const l of this.stableIndex!.values()) n += l.length;
    return n;
  }

  /** Compounds on the DFT hull in a system and all its subsystems (elements excluded). */
  stableIn(elements: string[]): { f: string; ef: number; system: string; comp: Composition }[] {
    if (!this.stableIndex) this.buildNear();
    const out: { f: string; ef: number; system: string; comp: Composition }[] = [];
    const els = [...new Set(elements)].sort();
    const n = els.length;
    for (let mask = 1; mask < 1 << n; mask++) {
      const sub = els.filter((_, i) => mask & (1 << i));
      if (sub.length < 2) continue;
      const key = systemKey(sub);
      for (const r of this.stableIndex!.get(key) ?? []) out.push({ f: r.f, ef: r.ef, system: key, comp: r.comp });
    }
    return out;
  }

  /**
   * The hull of the rebuilt OQMD reference at any composition: its energy and the phases that make it up, by linear
   * programming over the stable compounds of the system and its subsystems (review item D1). With `excludeKey`, the
   * composition with that key is left out, which gives the phases it competes with.
   */
  hullAt(comp: Composition, excludeKey?: string): { energy: number; phases: { f: string; x: number; e: number }[] } | null {
    if (!this.nearCatalogLoaded) return null;
    const els = [...comp.keys()].sort();
    if (els.length < 2 || els.length > 8) return null;
    let tot = 0;
    for (const v of comp.values()) tot += v;
    const b = els.map(e => comp.get(e)! / tot);
    const phases: HullPhase[] = els.map((e, i) => ({ f: e, frac: els.map((_, j) => (i === j ? 1 : 0)), e: 0 }));
    for (const r of this.stableIn(els)) {
      if (excludeKey && compKey(r.comp) === excludeKey) continue;
      let t = 0;
      for (const v of r.comp.values()) t += v;
      phases.push({ f: r.f, frac: els.map(e => (r.comp.get(e) ?? 0) / t), e: r.ef });
    }
    return hullEnergy(phases, b);
  }

  /** What a material competes with: the finder's rebuilt decomposition for candidates, else the hull without it. */
  competing(m: Material): Competing {
    if (m.kind === 'element') return { phases: [], hullEnergy: 0, decompositionEnergy: null, basis: 'none' };
    if (!this.nearCatalogLoaded) return { phases: [], hullEnergy: null, decompositionEnergy: null, basis: 'none' };
    if (m.kind === 'candidate' && m.dec2) {
      return { phases: this.decomposition(m, 'rebuilt'), hullEnergy: null, decompositionEnergy: null, basis: 'finder-rebuilt' };
    }
    if (m.kind === 'known' && m.dec2) {
      return { phases: this.decomposition(m, 'rebuilt'), hullEnergy: null, decompositionEnergy: m.oqh, basis: 'known-rebuilt' };
    }
    const comp: Composition = new Map(m.comp);
    const h = this.hullAt(comp, m.key);
    if (!h) return { phases: [], hullEnergy: null, decompositionEnergy: null, basis: 'none' };
    const e = m.oq ?? (m.kind === 'candidate' ? m.ef : null);
    return {
      phases: h.phases.map(p => ({ f: p.f, pct: Math.round(p.x * 100), ef: p.e })).filter(p => p.pct > 0),
      hullEnergy: h.energy,
      decompositionEnergy: e != null ? e - h.energy : null,
      basis: 'hull-without-it'
    };
  }

  loadMeta(m: Meta): void { this.meta = m; }
  loadStandards(s: StandardsFile): void { this.standards = s; }

  // ------------------------------------------------------------------------------------------ look-ups

  /** The full Material for an id; candidates are built on first request and cached. */
  material(id: number): Material {
    if (id < CANDIDATE_BASE) return this.materials[id];
    let m = this.built.get(id);
    if (!m) {
      m = this.table!.material(id - CANDIDATE_BASE, id, this);
      if (this.built.size >= CACHE_LIMIT) this.built.delete(this.built.keys().next().value!);
      this.built.set(id, m);
    }
    return m;
  }

  /** A Material-shaped view for reading one row at a time. For candidates this is one shared cursor: read what you
   * need before asking for the next view, and never keep the reference. */
  view(id: number): Material {
    return id < CANDIDATE_BASE ? this.materials[id] : this.table!.cursor.at(id - CANDIDATE_BASE);
  }

  isCandidate(id: number): boolean { return id >= CANDIDATE_BASE; }
  formulaOf(id: number): string { return id < CANDIDATE_BASE ? this.materials[id].f : this.table!.f[id - CANDIDATE_BASE]; }
  keyOf(id: number): string { return id < CANDIDATE_BASE ? this.materials[id].key : this.table!.key[id - CANDIDATE_BASE]; }
  systemOf(id: number): string { return id < CANDIDATE_BASE ? this.materials[id].system : this.table!.system[id - CANDIDATE_BASE]; }
  kindOf(id: number): Material['kind'] { return id < CANDIDATE_BASE ? this.materials[id].kind : 'candidate'; }
  certaintyOf(id: number, m?: Material): number {
    if (id >= CANDIDATE_BASE) return this.table!.cert[id - CANDIDATE_BASE];
    return certainty(m ?? this.materials[id]);
  }
  hullOf(id: number): number | null {
    if (id >= CANDIDATE_BASE) { const v = this.table!.hull[id - CANDIDATE_BASE]; return v !== v ? null : v; }
    return hullDistance(this.materials[id]).value;
  }
  /** Elements that occur in at least one known compound or candidate, for the map's ring (review item D3). */
  presentElements(): Set<string> {
    const out = new Set<string>();
    for (const e of this.elements) if ((this.knownCount.get(e.sym) ?? 0) + (this.candidateCount.get(e.sym) ?? 0) > 0) out.add(e.sym);
    return out;
  }

  /** Whether material id contains element s (no Material is built). */
  hasElement(id: number, s: string): boolean {
    if (id >= CANDIDATE_BASE) return this.table!.has(id - CANDIDATE_BASE, s);
    return this.materials[id].comp.some(([x]) => x === s);
  }

  /** A material for any formula, reusing a data record when the composition is in the data. */
  materialFor(formula: string): Material | null {
    const comp = this.parse(formula);
    if (!comp) return null;
    const ids = this.byKey.get(compKey(comp));
    if (ids?.length) {
      // prefer known, then candidate, then element records
      const order = { element: 0, known: 1, candidate: 2, user: 3 } as const;
      return ids.map(i => this.material(i)).sort((a, b) => order[a.kind] - order[b.kind])[0];
    }
    // a composition within 0.1 eV/atom of the DFT hull of its system (rebuilt OQMD reference) carries that energy
    const near = this.nearRow(comp);
    return buildMaterial('user', -1, comp, this, near ? { oq: near.ef, oqh: near.eh } : {});
  }

  lookup(key: string): Material[] {
    return (this.byKey.get(key) ?? []).map(i => this.material(i));
  }

  systemFor(key: string): SystemInfo {
    let s = this.systems.get(key);
    if (!s) {
      s = { key, elements: key.split('-'), known: [], candidates: [] };
      this.systems.set(key, s);
    }
    return s;
  }

  /** Phase names of a decomposition string ("idx:pct;idx:pct"), from the rebuilt or original phase table. */
  decomposition(m: Material, which: 'rebuilt' | 'original' = 'rebuilt'): { f: string; pct: number; ef: number | null }[] {
    const s = which === 'rebuilt' ? m.dec2 : m.dec;
    if (!s) return [];
    return s.split(';').filter(Boolean).map(part => {
      const [i, pct] = part.split(':');
      const idx = parseInt(i, 10);
      if (which === 'rebuilt') {
        const p = this.phases.rebuilt[idx];
        return { f: p?.f ?? '?', pct: parseInt(pct, 10), ef: p?.ef != null ? p.ef / 1000 : null };
      }
      return { f: this.phases.original[idx] ?? '?', pct: parseInt(pct, 10), ef: null };
    }).filter(p => p.pct > 0);
  }

  private add(kind: Material['kind'], comp: Composition, props: Partial<Material>): Material {
    const id = this.materials.length;
    if (id >= CANDIDATE_BASE) throw new Error('too many element and known records');
    const m = buildMaterial(kind, id, comp, this, props);
    this.materials.push(m);
    const ids = this.byKey.get(m.key);
    if (ids) ids.push(id); else this.byKey.set(m.key, [id]);
    if (kind !== 'element') {
      const s = this.systemFor(m.system);
      (kind === 'known' ? s.known : s.candidates).push(id);
    }
    return m;
  }
}
