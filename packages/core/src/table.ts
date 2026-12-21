/**
 * Columnar storage for candidate rows, when a user loads a candidate table.
 *
 * Candidate rows live in typed arrays, one array per property. Searches and the map read the arrays through a
 * single reusable cursor that looks like a Material; a full Material is built only for a candidate someone opens
 * (`material()`), and the store caches the ones built. This empty harness ships no candidate rows.
 *
 * Every value is computed by the same functions that build Material objects (derive, classify, chargeBalance,
 * meltReason), so a cursor and the Material built for the same row agree; a test checks this.
 */
import type { Composition } from './formula.ts';
import { compKey, formatFormula, parseFormula, systemKey } from './formula.ts';
import type { ChargeBalance, CompoundClass, ElementChem } from './chemistry.ts';
import { chargeBalance, classify } from './chemistry.ts';
import type { Material } from './material.ts';
import { buildMaterial, elementPrice, LOW_DEBYE_K, LOW_MELTING, meltReason } from './material.ts';
import { ATTENUATION_KEV, derive, gapFit } from './properties.ts';
import type { CandidateColumns, ElementRow } from './types.ts';

/** Candidate ids start here, so they never collide with the ids of elements, known compounds and typed formulas. */
export const CANDIDATE_BASE = 1 << 20;
export const MAX_ELEMENTS_PER_ROW = 8;
const NE = ATTENUATION_KEV.length;

export const CLASS_CODES: CompoundClass[] = ['element', 'metallic', 'molecular', 'network', 'ionic-fixed', 'ionic-variable', 'ammonium', 'other'];
const CLASS_INDEX = new Map(CLASS_CODES.map((c, i) => [c, i]));

const CH_APPLIES = 1, CH_DECISIVE = 2, CH_TESTED = 4, CH_PASS = 8;
const FL_ALLOY = 1, FL_NOBLE = 2, FL_ORG = 4, FL_SOFT = 8, FL_HEAVY = 16, FL_CNIMP = 32, FL_CRIT = 64;

/** Per-element values the rows need, worked out once. */
interface ElementInfo {
  row: ElementRow; price: number | null; lv: number | null; mj: number | null; co2: number | null;
  risk: number | null; crit: boolean; cnImp: boolean; haz: number; mass: number; Z: number; mu: number[] | null;
}

const nan = (v: number | null | undefined) => (v == null || !isFinite(v) ? NaN : v);
const val = (v: number) => (v !== v ? null : v);

export interface TableLookup {
  elements: ElementRow[];
  bySym: Map<string, ElementRow>;
  isElement: (s: string) => boolean;
}

export class CandidateTable {
  n = 0;
  private cap = 0;
  skipped = 0;
  readonly hazClasses: string[];
  private elIndex = new Map<string, number>();
  private info: ElementInfo[] = [];

  // strings
  f: string[] = [];
  key: string[] = [];
  system: string[] = [];
  dec: string[] = [];
  dec2: string[] = [];
  sp: string[] = [];
  // composition: element indices and counts, MAX_ELEMENTS_PER_ROW slots per row
  els = new Uint8Array(0);
  cnt = new Float32Array(0);
  nel = new Uint8Array(0);
  // numbers from the files (NaN means missing); energies in eV/atom
  rho = new Float32Array(0); K = new Float32Array(0); G = new Float32Array(0);
  gp = new Float32Array(0); gap = new Float32Array(0);
  ea = new Float32Array(0); ef = new Float32Array(0); ea2 = new Float32Array(0);
  oq = new Float32Array(0); oqh = new Float32Array(0); mp = new Float32Array(0); mpd = new Float32Array(0);
  zML = new Float32Array(0); dd = new Float32Array(0); ad = new Float32Array(0); run = new Float32Array(0);
  // derived numbers
  VL = new Float32Array(0); VS = new Float32Array(0); E = new Float32Array(0); nu = new Float32Array(0);
  pugh = new Float32Array(0); H = new Float32Array(0); Hc = new Float32Array(0); Hmo = new Float32Array(0);
  debye = new Float32Array(0); Er = new Float32Array(0); Z = new Float32Array(0); kic = new Float32Array(0);
  gapFit = new Float32Array(0); mbar = new Float32Array(0); zbar = new Float32Array(0); wH = new Float32Array(0);
  cost = new Float32Array(0); us = new Float32Array(0); risk = new Float32Array(0); mj = new Float32Array(0);
  co2 = new Float32Array(0); uslv = new Float32Array(0);
  mu = new Float32Array(0);                 // NE values per row
  cert = new Float32Array(0);               // certainty used in ranking (stability.certainty)
  hull = new Float32Array(0);               // hull distance the desk uses (oqh, else ea2)
  // codes
  cls = new Uint8Array(0); charge = new Uint8Array(0); flags = new Uint8Array(0); haz = new Uint16Array(0);

  readonly cursor: CandidateCursor;
  private L: TableLookup;

  constructor(L: TableLookup) {
    this.L = L;
    const classes = new Set<string>();
    for (const e of L.elements) for (const h of e.haz) if (h.compound !== false) classes.add(h.cls);
    this.hazClasses = [...classes].sort();
    if (this.hazClasses.length > 16) throw new Error('too many hazard classes for the table');
    L.elements.forEach((e, i) => {
      this.elIndex.set(e.sym, i);
      const src = e.src, lv = src ? src.lv : null;
      let haz = 0;
      for (const h of e.haz) if (h.compound !== false) haz |= 1 << this.hazClasses.indexOf(h.cls);
      this.info.push({
        row: e, price: elementPrice(e), lv, mj: src?.en?.v ?? null, co2: src?.g?.v ?? null, risk: e.risk ?? null,
        crit: !!e.crit, cnImp: !!(src && src.cn.st === 'control' && lv != null && lv <= 2), haz, mass: e.mass, Z: e.Z, mu: e.mu ?? null
      });
    });
    this.cursor = new CandidateCursor(this);
  }

  sym(index: number): string { return this.L.elements[index].sym; }
  massOf(s: string): number { return this.info[this.elIndex.get(s)!]?.mass ?? 0; }
  isCritical(s: string): boolean { return !!this.info[this.elIndex.get(s)!]?.crit; }
  isChinaImport(s: string): boolean { return !!this.info[this.elIndex.get(s)!]?.cnImp; }

  /** Mass fractions of row r. */
  wfrac(r: number): [string, number][] {
    const comp = this.comp(r);
    const masses = comp.map(([s, n]) => n * this.massOf(s));
    const tot = masses.reduce((a, b) => a + b, 0);
    return comp.map(([s], i) => [s, masses[i] / tot]);
  }

  private grow(need: number): void {
    if (need <= this.cap) return;
    const cap = Math.max(need, Math.ceil(this.cap * 1.5), 1024);
    const f32 = (a: Float32Array, width = 1) => { const b = new Float32Array(cap * width).fill(NaN); b.set(a); return b; };
    const u8 = (a: Uint8Array, width = 1) => { const b = new Uint8Array(cap * width); b.set(a); return b; };
    this.els = u8(this.els, MAX_ELEMENTS_PER_ROW);
    this.cnt = f32(this.cnt, MAX_ELEMENTS_PER_ROW);
    this.nel = u8(this.nel);
    for (const k of ['rho', 'K', 'G', 'gp', 'gap', 'ea', 'ef', 'ea2', 'oq', 'oqh', 'mp', 'mpd', 'zML', 'dd', 'ad', 'run',
      'VL', 'VS', 'E', 'nu', 'pugh', 'H', 'Hc', 'Hmo', 'debye', 'Er', 'Z', 'kic', 'gapFit', 'mbar', 'zbar', 'wH',
      'cost', 'us', 'risk', 'mj', 'co2', 'uslv', 'cert', 'hull'] as const) {
      (this as any)[k] = f32((this as any)[k]);
    }
    this.mu = f32(this.mu, NE);
    this.cls = u8(this.cls); this.charge = u8(this.charge); this.flags = u8(this.flags);
    const hz = new Uint16Array(cap); hz.set(this.haz); this.haz = hz;
    this.cap = cap;
  }

  /** Room for `extra` more rows (call once per file, before appending its rows). */
  reserve(extra: number): void { this.grow(this.n + extra); }

  private chem = (s: string): ElementChem | undefined => {
    const e = this.L.bySym.get(s);
    return e ? { sym: e.sym, Z: e.Z, X: e.X, ox: e.ox } : undefined;
  };

  /** Append row k of a candidate file; returns the new row index, or -1 when the formula cannot be read. */
  append(c: CandidateColumns, k: number): number {
    const parsed = parseFormula(c.f[k], this.L.isElement);
    if (!parsed.ok || parsed.comp.size > MAX_ELEMENTS_PER_ROW) { this.skipped++; return -1; }
    const comp: Composition = parsed.comp;
    this.grow(this.n + 1);
    const r = this.n;
    const entries = [...comp];
    let atoms = 0, mass = 0;
    entries.forEach(([s, n], j) => {
      const i = this.elIndex.get(s)!;
      this.els[r * MAX_ELEMENTS_PER_ROW + j] = i;
      this.cnt[r * MAX_ELEMENTS_PER_ROW + j] = n;
      atoms += n; mass += n * this.info[i].mass;
    });
    this.nel[r] = entries.length;
    const mbar = mass / atoms;
    let cost = 0, zbar = 0, us = 0, rmax = 0, mj = 0, co2 = 0, lvMin = 3, wH = 0, haz = 0;
    let costAll = true, mjAll = true, co2All = true, lvAll = true, cnImp = false, crit = false;
    const mu = new Array(NE).fill(0);
    let muAll = true;
    const wfrac: [string, number][] = [];
    for (const [s, n] of entries) {
      const ei = this.info[this.elIndex.get(s)!];
      const w = (n * ei.mass) / mass;
      wfrac.push([s, w]);
      if (ei.price == null) costAll = false; else cost += w * ei.price;
      zbar += w * ei.Z;
      us += w * (ei.lv == null ? 0.5 : ei.lv / 3);
      if (ei.lv == null) lvAll = false; else lvMin = Math.min(lvMin, ei.lv);
      if (ei.mj != null) mj += w * ei.mj; else mjAll = false;
      if (ei.co2 != null) co2 += w * ei.co2; else co2All = false;
      if (ei.cnImp) cnImp = true;
      if (ei.risk != null) rmax = Math.max(rmax, ei.risk);
      if (ei.crit) crit = true;
      haz |= ei.haz;
      if (s === 'H') wH = 100 * w;
      if (!ei.mu) muAll = false; else for (let t = 0; t < NE; t++) mu[t] += w * ei.mu[t];
    }
    const cls = classify(comp, this.chem);
    const ch: ChargeBalance = chargeBalance(comp, cls, this.chem);
    const rho = nan(c.rho[k]), K = nan(c.K[k]), G = nan(c.G[k]);
    const d = derive(val(K), val(G), val(rho), mbar);
    const ef = c.ef[k] == null ? NaN : c.ef[k] / 1000;
    const ev = (x: number | null | undefined) => (x == null ? NaN : x / 1000);

    this.f[r] = formatFormula(comp, s => this.L.bySym.get(s));
    this.key[r] = compKey(comp);
    this.system[r] = systemKey(comp.keys());
    this.dec[r] = c.dec[k] ?? '';
    this.dec2[r] = c.dec2?.[k] ?? '';
    this.sp[r] = c.sp[k] ?? '';
    this.rho[r] = rho; this.K[r] = K; this.G[r] = G;
    this.gp[r] = nan(c.gp[k]); this.gap[r] = nan(c.gap[k]);
    this.ea[r] = ev(c.ea[k]); this.ef[r] = ef; this.ea2[r] = ev(c.ea2?.[k]);
    this.oq[r] = ev(c.oq?.[k]); this.oqh[r] = ev(c.oqh?.[k]); this.mp[r] = ev(c.mp?.[k]); this.mpd[r] = ev(c.mpd?.[k]);
    this.zML[r] = nan(c.z[k]); this.dd[r] = nan(c.dd[k]); this.ad[r] = nan(c.ad[k]); this.run[r] = nan(c.run[k]);
    this.VL[r] = nan(d.VL); this.VS[r] = nan(d.VS); this.E[r] = nan(d.E); this.nu[r] = nan(d.nu); this.pugh[r] = nan(d.pugh);
    this.H[r] = nan(d.H); this.Hc[r] = nan(d.Hc); this.Hmo[r] = nan(d.Hmo); this.debye[r] = nan(d.debye); this.Er[r] = nan(d.Er);
    this.Z[r] = nan(d.Z); this.kic[r] = nan(d.kic); this.gapFit[r] = nan(gapFit(val(this.gap[r])));
    this.mbar[r] = mbar; this.zbar[r] = zbar; this.wH[r] = wH;
    this.cost[r] = costAll ? cost : NaN; this.us[r] = us; this.risk[r] = rmax || NaN;
    this.mj[r] = mjAll ? mj : NaN; this.co2[r] = co2All ? co2 : NaN; this.uslv[r] = lvAll ? lvMin : NaN;
    for (let t = 0; t < NE; t++) this.mu[r * NE + t] = muAll ? mu[t] : NaN;
    this.cls[r] = CLASS_INDEX.get(cls)!;
    this.charge[r] = (ch.applies ? CH_APPLIES : 0) | (ch.decisive ? CH_DECISIVE : 0) | (ch.pass != null ? CH_TESTED : 0) | (ch.pass ? CH_PASS : 0);
    const hasLow = wfrac.reduce((t, [s, w]) => t + (LOW_MELTING.has(s) ? w : 0), 0) > 0.25;
    const deb = this.debye[r];
    this.flags[r] = (ef > -0.05 ? FL_ALLOY : 0) | ((comp.has('Kr') || comp.has('Xe')) && !comp.has('F') && !comp.has('O') ? FL_NOBLE : 0)
      | (comp.has('C') && comp.has('H') ? FL_ORG : 0) | (deb === deb && deb < LOW_DEBYE_K ? FL_SOFT : 0) | (hasLow ? FL_HEAVY : 0)
      | (cnImp ? FL_CNIMP : 0) | (crit ? FL_CRIT : 0);
    this.haz[r] = haz;
    this.n = r + 1;
    return r;
  }

  /** Fill the certainty and hull columns of rows from..to with the given functions (from stability.ts). */
  finish(from: number, to: number, certainty: (m: Material) => number, hull: (m: Material) => number | null): void {
    const cur = this.cursor;
    for (let r = from; r < to; r++) {
      cur.at(r);
      this.cert[r] = certainty(cur);
      this.hull[r] = nan(hull(cur));
    }
  }

  comp(r: number): [string, number][] {
    const out: [string, number][] = [];
    const n = this.nel[r], o = r * MAX_ELEMENTS_PER_ROW;
    for (let j = 0; j < n; j++) out.push([this.sym(this.els[o + j]), this.cnt[o + j]]);
    return out;
  }

  /** Whether row r contains element s (no allocation). */
  has(r: number, s: string): boolean {
    const i = this.elIndex.get(s);
    if (i == null) return false;
    const n = this.nel[r], o = r * MAX_ELEMENTS_PER_ROW;
    for (let j = 0; j < n; j++) if (this.els[o + j] === i) return true;
    return false;
  }

  /** A full Material for row r, built exactly as version 0.1 built every candidate. */
  material(r: number, id: number, L: { bySym: Map<string, ElementRow> }): Material {
    const comp: Composition = new Map(this.comp(r));
    const n = (a: Float32Array) => val(a[r]);
    return buildMaterial('candidate', id, comp, L, {
      rho: n(this.rho), K: n(this.K), G: n(this.G), gp: n(this.gp), gap: n(this.gap),
      ea: n(this.ea), ef: n(this.ef), ea2: n(this.ea2), oq: n(this.oq), oqh: n(this.oqh), mp: n(this.mp), mpd: n(this.mpd),
      zML: n(this.zML), dec: this.dec[r], dec2: this.dec2[r], dd: n(this.dd), ad: n(this.ad), run: n(this.run), sp: this.sp[r]
    });
  }

  chargeOf(r: number): ChargeBalance { return chargeFromCode(this.charge[r]); }
  hazOf(r: number): Record<string, boolean> { return hazFromMask(this.haz[r], this.hazClasses); }
  /** The same sentence meltReason gives the built Material (computed only for flagged rows). */
  meltOf(r: number): string | null {
    if (!(this.flags[r] & (FL_SOFT | FL_HEAVY))) return null;
    return meltReason('candidate', val(this.debye[r]), this.wfrac(r));
  }
}

const CHARGE_CACHE = new Map<number, ChargeBalance>();
function chargeFromCode(code: number): ChargeBalance {
  let c = CHARGE_CACHE.get(code);
  if (!c) {
    const applies = !!(code & CH_APPLIES), decisive = !!(code & CH_DECISIVE), pass = code & CH_TESTED ? !!(code & CH_PASS) : null;
    const note = !applies ? 'not applicable' : pass === true ? 'balances' : pass === null ? 'not tested'
      : decisive ? 'cannot balance at ordinary pressure' : 'does not balance with common oxidation states';
    c = Object.freeze({ applies, decisive, pass, note }) as ChargeBalance;
    CHARGE_CACHE.set(code, c);
  }
  return c;
}

const HAZ_CACHE = new Map<string, Record<string, boolean>>();
function hazFromMask(mask: number, classes: string[]): Record<string, boolean> {
  const k = classes.join(',') + ':' + mask;
  let h = HAZ_CACHE.get(k);
  if (!h) {
    const o: Record<string, boolean> = {};
    classes.forEach((c, i) => { if (mask & (1 << i)) o[c] = true; });
    h = Object.freeze(o);
    HAZ_CACHE.set(k, h);
  }
  return h;
}

const NONE: string[] = Object.freeze([]) as unknown as string[];

/**
 * One reusable view of a table row with the shape of a Material. Move it with at(row). Never keep a reference to it
 * across calls that may move it: the store's view() returns this same object for every candidate.
 */
export class CandidateCursor implements Material {
  r = 0;
  private t: CandidateTable;
  constructor(t: CandidateTable) { this.t = t; }
  at(r: number): this { this.r = r; return this; }
  private v(a: Float32Array): number | null { const x = a[this.r]; return x !== x ? null : x; }

  get kind(): 'candidate' { return 'candidate'; }
  get id(): number { return CANDIDATE_BASE + this.r; }
  get f(): string { return this.t.f[this.r]; }
  get key(): string { return this.t.key[this.r]; }
  get system(): string { return this.t.system[this.r]; }
  get comp(): [string, number][] { return this.t.comp(this.r); }
  get nel(): number { return this.t.nel[this.r]; }
  get mbar(): number { return this.t.mbar[this.r]; }
  get zbar(): number { return this.t.zbar[this.r]; }
  get wH(): number { return this.t.wH[this.r]; }
  get wfrac(): [string, number][] { return this.t.wfrac(this.r); }
  get rho() { return this.v(this.t.rho); }
  get K() { return this.v(this.t.K); }
  get G() { return this.v(this.t.G); }
  get gp() { return this.v(this.t.gp); }
  get gap() { return this.v(this.t.gap); }
  get gapFit() { return this.v(this.t.gapFit); }
  get gapX(): number | null { return null; }
  get gapXSrc(): string | null { return null; }
  get ea() { return this.v(this.t.ea); }
  get ea2() { return this.v(this.t.ea2); }
  get ef() { return this.v(this.t.ef); }
  get oq() { return this.v(this.t.oq); }
  get oqh() { return this.v(this.t.oqh); }
  get mp() { return this.v(this.t.mp); }
  get mpd() { return this.v(this.t.mpd); }
  get dec() { return this.t.dec[this.r]; }
  get dec2() { return this.t.dec2[this.r]; }
  get dd() { return this.v(this.t.dd); }
  get ad() { return this.v(this.t.ad); }
  get run() { return this.v(this.t.run); }
  get sp() { return this.t.sp[this.r]; }
  get kap(): number | null { return null; }
  get alpha(): number | null { return null; }
  get cls(): CompoundClass { return CLASS_CODES[this.t.cls[this.r]]; }
  get charge(): ChargeBalance { return this.t.chargeOf(this.r); }
  get cost() { return this.v(this.t.cost); }
  get us(): number { return this.t.us[this.r]; }
  get risk() { return this.v(this.t.risk); }
  get crit(): string[] { return this.t.flags[this.r] & FL_CRIT ? this.t.comp(this.r).map(([s]) => s).filter(s => this.t.isCritical(s)) : NONE; }
  get haz(): Record<string, boolean> { return this.t.hazOf(this.r); }
  get mj() { return this.v(this.t.mj); }
  get co2() { return this.v(this.t.co2); }
  get uslv() { return this.v(this.t.uslv); }
  get cnImp(): string[] { return this.t.flags[this.r] & FL_CNIMP ? this.t.comp(this.r).map(([s]) => s).filter(s => this.t.isChinaImport(s)) : NONE; }
  get org(): boolean { return !!(this.t.flags[this.r] & FL_ORG); }
  get noble(): boolean { return !!(this.t.flags[this.r] & FL_NOBLE); }
  get alloy(): boolean { return !!(this.t.flags[this.r] & FL_ALLOY); }
  get zML() { return this.v(this.t.zML); }
  get muRho4(): number[] | null {
    const o = this.r * NE, a = this.t.mu;
    if (a[o] !== a[o]) return null;
    return Array.from(a.subarray(o, o + NE));
  }
  get melt(): string | null { return this.t.meltOf(this.r); }
  get roomState(): string | null { return null; }
  get VL() { return this.v(this.t.VL); }
  get VS() { return this.v(this.t.VS); }
  get E() { return this.v(this.t.E); }
  get nu() { return this.v(this.t.nu); }
  get pugh() { return this.v(this.t.pugh); }
  get H() { return this.v(this.t.H); }
  get Hc() { return this.v(this.t.Hc); }
  get Hmo() { return this.v(this.t.Hmo); }
  get debye() { return this.v(this.t.debye); }
  get Er() { return this.v(this.t.Er); }
  get Z() { return this.v(this.t.Z); }
  get kic() { return this.v(this.t.kic); }
}
