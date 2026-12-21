/**
 * The materials hypergraph: elements are vertices and every compound is a hyperedge joining its elements.
 * Three ways to look at it, used together by the desk:
 *
 *  1. The element ring (a barycentric map, as in RadViz). Elements sit on a circle in the order of a chemical
 *     scale (Pettifor's by default, which puts chemically similar elements next to each other), and each compound
 *     sits at the weighted average of its elements' positions. Binary compounds fall on chords, ternaries inside
 *     triangles, so a chemical system is a region of the map.
 *  2. The neighbourhood: a bipartite graph around one node (an element, compound, system, need, standard,
 *     export-control instrument or supplier country), drawn with a force layout. Hyperedges are nodes here, the
 *     usual way to draw a hypergraph without losing which elements belong together.
 *  3. Chemistry-native views of one system: the energy-composition diagram of a binary system and the composition
 *     triangle of a ternary system, with the DFT convex hull and its tie-lines.
 */
import type { Material } from './material.ts';
import type { Store } from './store.ts';
import { standardLabel } from './store.ts';
import { compKey, systemKey } from './formula.ts';
import { CANDIDATE_BASE, MAX_ELEMENTS_PER_ROW } from './table.ts';
import type { Ctx, Need } from './needs.ts';
import { DEFAULT_FILTERS, NEEDS } from './needs.ts';
import { passFilters, passRule } from './rank.ts';

// -------------------------------------------------------------------------------------------- ring

export type ScaleName = 'pettifor' | 'mendeleev' | 'glawe' | 'Z';

export interface Ring {
  scale: ScaleName;
  order: string[];
  index: Map<string, number>;
  xy: Map<string, [number, number]>;
}

export const SCALE_TEXT: Record<ScaleName, string> = {
  pettifor: 'Pettifor chemical scale (similar elements sit together)',
  mendeleev: 'Mendeleev number',
  glawe: 'Glawe et al. 2016 scale, from known structures',
  Z: 'Atomic number'
};

/** Elements around a unit circle, starting at the top and going clockwise. */
export function elementRing(store: Store, scale: ScaleName = 'pettifor', present?: Set<string>): Ring {
  const rows = store.elements.filter(e => !present || present.has(e.sym));
  const val = (e: typeof rows[number]): number | null => scale === 'Z' ? e.Z : (e.scale?.[scale] ?? null);
  const withVal = rows.filter(e => val(e) != null).sort((a, b) => (val(a)! - val(b)!) || a.Z - b.Z);
  const without = rows.filter(e => val(e) == null).sort((a, b) => a.Z - b.Z);
  const order = [...withVal, ...without].map(e => e.sym);
  const n = order.length;
  const index = new Map(order.map((s, i) => [s, i]));
  const xy = new Map<string, [number, number]>();
  order.forEach((s, i) => {
    const t = -Math.PI / 2 + (2 * Math.PI * i) / n;
    xy.set(s, [Math.cos(t), Math.sin(t)]);
  });
  return { scale, order, index, xy };
}

/**
 * Position of a compound: the average of its elements' ring positions, weighted by atom fraction raised to a power.
 * A power above 1 pulls compounds toward their majority element and spreads the crowded centre of the map;
 * sharpen = 1 is the plain barycentre.
 */
export function materialPoint(m: Material, ring: Ring, sharpen = 1.6): [number, number] {
  let tot = 0;
  for (const [, n] of m.comp) tot += n;
  let wsum = 0, x = 0, y = 0;
  for (const [s, n] of m.comp) {
    const p = ring.xy.get(s);
    if (!p) continue;
    const w = Math.pow(n / tot, sharpen);
    wsum += w; x += w * p[0]; y += w * p[1];
  }
  return wsum ? [x / wsum, y / wsum] : [0, 0];
}

/** Position of one material by id; candidates are read straight from the columnar table. */
export function pointOf(store: Store, id: number, ring: Ring, sharpen = 1.6): [number, number] {
  if (id < CANDIDATE_BASE) return materialPoint(store.materials[id], ring, sharpen);
  const t = store.table!, r = id - CANDIDATE_BASE, o = r * MAX_ELEMENTS_PER_ROW, n = t.nel[r];
  let tot = 0;
  for (let j = 0; j < n; j++) tot += t.cnt[o + j];
  let wsum = 0, x = 0, y = 0;
  for (let j = 0; j < n; j++) {
    const p = ring.xy.get(t.sym(t.els[o + j]));
    if (!p) continue;
    const w = Math.pow(t.cnt[o + j] / tot, sharpen);
    wsum += w; x += w * p[0]; y += w * p[1];
  }
  return wsum ? [x / wsum, y / wsum] : [0, 0];
}

/** Positions of many materials at once, as [x0, y0, x1, y1, ...]. */
export function layoutPoints(store: Store, ids: ArrayLike<number>, ring: Ring, sharpen = 1.6): Float32Array {
  const out = new Float32Array(ids.length * 2);
  for (let k = 0; k < ids.length; k++) {
    const [x, y] = pointOf(store, ids[k], ring, sharpen);
    out[2 * k] = x; out[2 * k + 1] = y;
  }
  return out;
}

/** A uniform grid over the map for fast nearest-point look-up (hover and click). */
export class PointGrid {
  private cells = new Map<number, number[]>();
  private xy: Float32Array;
  private cell: number;
  constructor(xy: Float32Array, cell = 0.02) {
    this.xy = xy;
    this.cell = cell;
    const n = xy.length / 2;
    for (let i = 0; i < n; i++) {
      const k = this.key(xy[2 * i], xy[2 * i + 1]);
      const c = this.cells.get(k);
      if (c) c.push(i); else this.cells.set(k, [i]);
    }
  }
  private key(x: number, y: number) { return (Math.floor((x + 2) / this.cell) * 4096) + Math.floor((y + 2) / this.cell); }
  /** Index of the nearest point within r of (x, y) for which keep() is true, or -1. */
  nearest(x: number, y: number, r: number, keep: (i: number) => boolean = () => true): number {
    const span = Math.ceil(r / this.cell);
    const cx = Math.floor((x + 2) / this.cell), cy = Math.floor((y + 2) / this.cell);
    let best = -1, bd = r * r;
    for (let dx = -span; dx <= span; dx++) for (let dy = -span; dy <= span; dy++) {
      const c = this.cells.get((cx + dx) * 4096 + (cy + dy));
      if (!c) continue;
      for (const i of c) {
        const ex = this.xy[2 * i] - x, ey = this.xy[2 * i + 1] - y;
        const d = ex * ex + ey * ey;
        if (d < bd && keep(i)) { bd = d; best = i; }
      }
    }
    return best;
  }
}

// -------------------------------------------------------------------------------------------- neighbourhood

export type NodeKind = 'element' | 'material' | 'phase' | 'system' | 'need' | 'standard' | 'use' | 'control' | 'country' | 'list';

export interface GNode { id: string; kind: NodeKind; label: string; ref?: string | number; size?: number; note?: string; }
export interface GLink { source: string; target: string; label?: string; weight?: number; }
export interface Graph { focus: string; nodes: GNode[]; links: GLink[]; }

export type Focus =
  | { kind: 'element'; sym: string }
  | { kind: 'material'; id: number }
  | { kind: 'formula'; f: string }
  | { kind: 'system'; key: string }
  | { kind: 'need'; id: string }
  | { kind: 'standard'; id: string }
  | { kind: 'country'; name: string }
  | { kind: 'control'; ins: string };

export function focusId(f: Focus): string {
  switch (f.kind) {
    case 'element': return `el:${f.sym}`;
    case 'material': return `m:${f.id}`;
    case 'formula': return `f:${f.f}`;
    case 'system': return `sys:${f.key}`;
    case 'need': return `need:${f.id}`;
    case 'standard': return `std:${f.id}`;
    case 'country': return `cty:${f.name}`;
    case 'control': return `ctl:${f.ins}`;
  }
}

/** Short instrument name of a control item ("Announcement No. 18 of 2025"). */
export function instrumentName(ins: string): string {
  const m = ins.match(/Announcement No\. \d+ of \d{4}/);
  return m ? m[0] : ins.slice(0, 48);
}

/** Order ids by certainty, then by closeness to the hull, using the table's columns for candidates. */
export const byCertainty = (store: Store) => (a: number, b: number) =>
  store.certaintyOf(b) - store.certaintyOf(a) || (Math.abs(store.hullOf(a) ?? 9) - Math.abs(store.hullOf(b) ?? 9)) || store.formulaOf(a).length - store.formulaOf(b).length;

/** Needs a single material meets with default parameters and filters (cheap for one material). */
export function needsMet(store: Store, m: Material): Need[] {
  const F = DEFAULT_FILTERS();
  if (!passFilters(m, F)) return [];
  return NEEDS.filter(n => {
    if (n.id === 'custom') return false;
    const params = Object.fromEntries((n.params ?? []).map(p => [p.id, p.value]));
    const ctx: Ctx = { store, params };
    if (n.scope?.(m, ctx)) return false;
    const rules = n.rules(params);
    return rules.length > 0 && rules.every(r => passRule(m, r, ctx, false));
  });
}

export interface NeighbourhoodOptions { limit?: number; ranked?: Material[]; }

export function neighbourhood(store: Store, focus: Focus, opts: NeighbourhoodOptions = {}): Graph {
  const limit = opts.limit ?? 40;
  const nodes = new Map<string, GNode>();
  const links: GLink[] = [];
  const add = (n: GNode) => { if (!nodes.has(n.id) && nodes.size < limit) nodes.set(n.id, n); return nodes.has(n.id); };
  const link = (a: string, b: string, label?: string, weight?: number) => { if (nodes.has(a) && nodes.has(b)) links.push({ source: a, target: b, label, weight }); };
  const matNode = (id: number): GNode => { const kind = store.kindOf(id); return { id: `m:${id}`, kind: kind === 'element' ? 'element' : 'material', label: store.formulaOf(id), ref: id, note: kind }; };
  const elNode = (s: string): GNode => ({ id: `el:${s}`, kind: 'element', label: s, ref: s });
  const sysNode = (key: string): GNode => { const s = store.systems.get(key); return { id: `sys:${key}`, kind: 'system', label: key, ref: key, size: s ? s.known.length + s.candidates.length : 0 }; };
  const stdNode = (id: string): GNode | null => { const s = store.standards?.standards.find(x => x.id === id); return s ? { id: `std:${id}`, kind: 'standard', label: standardLabel(s), ref: id, note: s.title } : null; };
  const needNode = (n: Need): GNode => ({ id: `need:${n.id}`, kind: 'need', label: n.name, ref: n.id });

  const fid = focusId(focus);

  if (focus.kind === 'element') {
    const s = focus.sym, e = store.bySym.get(s);
    add({ ...elNode(s), size: (store.knownCount.get(s) ?? 0) + (store.candidateCount.get(s) ?? 0) });
    const systems = [...store.systems.values()].filter(x => x.elements.includes(s) && x.elements.length <= 3)
      .sort((a, b) => (b.known.length * 3 + b.candidates.length) - (a.known.length * 3 + a.candidates.length)).slice(0, 10);
    for (const sy of systems) { if (add(sysNode(sy.key))) { link(fid, `sys:${sy.key}`); } }
    const kn = store.knownIds.filter(i => store.hasElement(i, s)).sort(byCertainty(store)).slice(0, 8);
    for (const i of kn) { if (add(matNode(i))) { link(fid, `m:${i}`); const sys = store.systemOf(i); if (nodes.has(`sys:${sys}`)) link(`m:${i}`, `sys:${sys}`); } }
    const ca = store.candidateIds.filter(i => store.hasElement(i, s)).sort(byCertainty(store)).slice(0, 6);
    for (const i of ca) { if (add(matNode(i))) { link(fid, `m:${i}`); const sys = store.systemOf(i); if (nodes.has(`sys:${sys}`)) link(`m:${i}`, `sys:${sys}`); } }
    for (const it of e?.src?.cn?.items ?? []) {
      if (it.st === 'licence') continue;
      const name = instrumentName(it.ins);
      if (add({ id: `ctl:${name}`, kind: 'control', label: name, ref: name, note: it.state })) {
        link(fid, `ctl:${name}`, it.st);
        for (const other of store.elements) {
          if (other.sym === s) continue;
          if ((other.src?.cn?.items ?? []).some(x => instrumentName(x.ins) === name) && add(elNode(other.sym))) link(`el:${other.sym}`, `ctl:${name}`);
        }
      }
    }
    for (const [c, share] of (e?.src?.imp ?? []).slice(0, 4)) if (add({ id: `cty:${c}`, kind: 'country', label: c, ref: c })) link(fid, `cty:${c}`, `${Math.round(share)}%`, share);
    if (e?.crit && add({ id: 'list:critical', kind: 'list', label: 'US critical minerals list (2025)', ref: 'critical' })) link(fid, 'list:critical');
  } else if (focus.kind === 'material' || focus.kind === 'formula') {
    const m = focus.kind === 'material' ? store.material(focus.id) : store.materialFor(focus.f);
    if (!m) return { focus: fid, nodes: [], links: [] };
    const id = m.id >= 0 ? `m:${m.id}` : `f:${m.f}`;
    add(m.id >= 0 ? matNode(m.id) : { id, kind: 'material', label: m.f, ref: m.f, note: 'user' });
    for (const [s, n] of m.comp) if (add(elNode(s))) link(id, `el:${s}`, n === 1 ? '' : `×${+n.toFixed(2)}`, n);
    if (m.nel > 1 && add(sysNode(m.system))) link(id, `sys:${m.system}`);
    if (m.kind !== 'element') {
      for (const p of store.competing(m).phases) {
        const pid = `ph:${p.f}`;
        if (add({ id: pid, kind: 'phase', label: p.f, ref: p.f, note: 'competing phase' })) link(id, pid, `${p.pct}%`, p.pct);
      }
    }
    const sys = store.systems.get(m.system);
    if (sys) {
      const near = [...sys.known.slice().sort(byCertainty(store)).slice(0, 5), ...sys.candidates.filter(i => i !== m.id).sort(byCertainty(store)).slice(0, 4)];
      for (const i of near) if (i !== m.id && add(matNode(i))) link(`sys:${m.system}`, `m:${i}`);
    }
    for (const n of needsMet(store, m).slice(0, 5)) {
      if (add(needNode(n))) {
        link(id, `need:${n.id}`);
        for (const sid of (n.standards ?? []).slice(0, 2)) { const sn = stdNode(sid); if (sn && add(sn)) link(`need:${n.id}`, sn.id); }
      }
    }
  } else if (focus.kind === 'system') {
    const key = systemKey(focus.key.split('-'));
    const els = key.split('-');
    add(sysNode(key));
    for (const s of els) if (add(elNode(s))) link(`sys:${key}`, `el:${s}`);
    const sys = store.systems.get(key);
    for (const i of (sys?.known ?? []).slice().sort(byCertainty(store)).slice(0, 12)) if (add(matNode(i))) link(`sys:${key}`, `m:${i}`);
    for (const i of (sys?.candidates ?? []).slice().sort(byCertainty(store)).slice(0, 12)) if (add(matNode(i))) link(`sys:${key}`, `m:${i}`);
    for (const p of store.stableIn(els).slice(0, 12)) {
      const comp = store.parse(p.f);
      const ids = comp ? store.byKey.get(compKey(comp)) : undefined;
      if (ids?.length) { if (add(matNode(ids[0]))) link(`sys:${key}`, `m:${ids[0]}`, 'on the DFT hull'); continue; }
      if (add({ id: `ph:${p.f}`, kind: 'phase', label: p.f, ref: p.f, note: 'on the DFT hull' })) link(`sys:${key}`, `ph:${p.f}`);
    }
    for (let a = 0; a < els.length; a++) for (let b = a + 1; b < els.length && els.length > 2; b++) {
      const sub = systemKey([els[a], els[b]]);
      if (add(sysNode(sub))) { link(`sys:${key}`, `sys:${sub}`, 'subsystem'); }
    }
  } else if (focus.kind === 'need') {
    const n = NEEDS.find(x => x.id === focus.id);
    if (!n) return { focus: fid, nodes: [], links: [] };
    add(needNode(n));
    for (const m of (opts.ranked ?? []).slice(0, 14)) {
      if (add(matNode(m.id))) {
        link(fid, `m:${m.id}`);
        for (const [s] of m.comp) if (add(elNode(s))) link(`m:${m.id}`, `el:${s}`); else link(`m:${m.id}`, `el:${s}`);
      }
    }
    for (const sid of n.standards ?? []) { const sn = stdNode(sid); if (sn && add(sn)) link(fid, sn.id); }
  } else if (focus.kind === 'standard') {
    const sn = stdNode(focus.id);
    if (!sn) return { focus: fid, nodes: [], links: [] };
    add(sn);
    for (const n of NEEDS.filter(x => x.standards?.includes(focus.id))) if (add(needNode(n))) link(fid, `need:${n.id}`);
    for (const u of store.standards?.uses ?? []) {
      if (u.requirements.some(r => r.standards.includes(focus.id)) && add({ id: `use:${u.id}`, kind: 'use', label: u.title, ref: u.id })) link(fid, `use:${u.id}`);
    }
  } else if (focus.kind === 'country') {
    add({ id: fid, kind: 'country', label: focus.name, ref: focus.name });
    const rows = store.elements.map(e => ({ e, share: (e.src?.imp ?? []).find(([c]) => c === focus.name)?.[1] })).filter(r => r.share != null).sort((a, b) => b.share! - a.share!);
    for (const r of rows.slice(0, 30)) if (add(elNode(r.e.sym))) link(fid, `el:${r.e.sym}`, `${Math.round(r.share!)}%`, r.share!);
  } else if (focus.kind === 'control') {
    add({ id: fid, kind: 'control', label: focus.ins, ref: focus.ins });
    for (const e of store.elements) {
      const it = (e.src?.cn?.items ?? []).find(x => instrumentName(x.ins) === focus.ins);
      if (it && add({ ...elNode(e.sym), note: it.st })) link(fid, `el:${e.sym}`, it.st);
    }
  }
  return { focus: fid, nodes: [...nodes.values()], links };
}

// -------------------------------------------------------------------------------------------- system diagrams

export type PointKind = 'element' | 'stable' | 'known' | 'candidate';
export interface DiagramPoint { f: string; kind: PointKind; id?: number; frac: number[]; e: number; basis: 'dft' | 'model' | 'zero'; hull?: number | null; }

/** Lowest and highest hull distance a list of points spans, for legends. */
export function hullSpan(points: DiagramPoint[]): [number, number] | null {
  const v = points.map(p => p.hull).filter((x): x is number => x != null);
  return v.length ? [Math.min(...v), Math.max(...v)] : null;
}

export interface SystemDiagram {
  key: string;
  elements: string[];
  points: DiagramPoint[];
  /** indices into points of the convex hull: a path for binaries, triangles (facets) for ternaries */
  hull: number[] | [number, number, number][];
  note: string;
}

function fractions(m: { comp: [string, number][] } | Map<string, number>, els: string[]): number[] {
  const entries = m instanceof Map ? [...m] : m.comp;
  let tot = 0;
  for (const [, n] of entries) tot += n;
  const map = new Map(entries);
  return els.map(s => (map.get(s) ?? 0) / tot);
}

/** Lower convex hull of points (x, e), as indices from left to right. */
export function lowerHull2(xs: number[], es: number[]): number[] {
  const idx = xs.map((_, i) => i).sort((a, b) => xs[a] - xs[b] || es[a] - es[b]);
  const hull: number[] = [];
  for (const j of idx) {
    if (hull.length && Math.abs(xs[hull[hull.length - 1]] - xs[j]) < 1e-9) continue;
    while (hull.length >= 2) {
      const a = hull[hull.length - 2], b = hull[hull.length - 1];
      const cross = (xs[b] - xs[a]) * (es[j] - es[a]) - (es[b] - es[a]) * (xs[j] - xs[a]);
      if (cross <= 1e-12) hull.pop(); else break;
    }
    hull.push(j);
  }
  return hull;
}

/** Downward facets of the convex hull of points (u, v, e) by brute force: fine for the few dozen points of one system. */
export function lowerHull3(u: number[], v: number[], e: number[]): [number, number, number][] {
  const n = u.length, out: [number, number, number][] = [];
  for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) for (let k = j + 1; k < n; k++) {
    const ax = u[j] - u[i], ay = v[j] - v[i], az = e[j] - e[i];
    const bx = u[k] - u[i], by = v[k] - v[i], bz = e[k] - e[i];
    let nx = ay * bz - az * by, ny = az * bx - ax * bz, nz = ax * by - ay * bx;
    if (Math.abs(nz) < 1e-12) continue;          // vertical or degenerate
    if (nz < 0) { nx = -nx; ny = -ny; nz = -nz; } // normal pointing up
    let ok = true;
    for (let t = 0; t < n && ok; t++) {
      if (t === i || t === j || t === k) continue;
      const d = nx * (u[t] - u[i]) + ny * (v[t] - v[i]) + nz * (e[t] - e[i]);
      if (d < -1e-9) ok = false;                 // a point lies below this plane
    }
    if (ok) out.push([i, j, k]);
  }
  return out;
}

/** Energy of the hull below a composition (binary: by interpolation; ternary: by the facet containing it). */
function hullEnergyAt(diag: { points: DiagramPoint[]; hull: number[] | [number, number, number][] }, frac: number[]): number | null {
  const P = diag.points;
  if (frac.length === 2) {
    const h = diag.hull as number[];
    const x = frac[1];
    for (let k = 0; k + 1 < h.length; k++) {
      const a = P[h[k]], b = P[h[k + 1]];
      if (x >= a.frac[1] - 1e-9 && x <= b.frac[1] + 1e-9) {
        const t = b.frac[1] === a.frac[1] ? 0 : (x - a.frac[1]) / (b.frac[1] - a.frac[1]);
        return a.e + t * (b.e - a.e);
      }
    }
    return null;
  }
  for (const [i, j, k] of diag.hull as [number, number, number][]) {
    const A = P[i].frac, B = P[j].frac, C = P[k].frac;
    const den = (B[1] - A[1]) * (C[2] - A[2]) - (C[1] - A[1]) * (B[2] - A[2]);
    if (Math.abs(den) < 1e-12) continue;
    const s = ((frac[1] - A[1]) * (C[2] - A[2]) - (C[1] - A[1]) * (frac[2] - A[2])) / den;
    const t = ((B[1] - A[1]) * (frac[2] - A[2]) - (frac[1] - A[1]) * (B[2] - A[2])) / den;
    const r = 1 - s - t;
    if (r >= -1e-9 && s >= -1e-9 && t >= -1e-9) return r * P[i].e + s * P[j].e + t * P[k].e;
  }
  return null;
}

/**
 * The phase diagram data of a binary or ternary system: the DFT hull from the stable compounds of the rebuilt OQMD
 * reference, plus the system's known compounds and candidates (DFT energy where OQMD has one, else the model's).
 */
export function systemDiagram(store: Store, key: string, focusId?: number): SystemDiagram | null {
  const els = key.split('-').sort();
  if (els.length < 2 || els.length > 3) return null;
  const pts: DiagramPoint[] = els.map((s, i) => ({ f: s, kind: 'element', frac: els.map((_, j) => (i === j ? 1 : 0)), e: 0, basis: 'zero' }));
  const seen = new Set<string>();
  for (const p of store.stableIn(els)) {
    const fr = fractions(p.comp, els);
    const k = fr.map(x => x.toFixed(4)).join(',');
    if (seen.has(k)) continue;
    seen.add(k);
    pts.push({ f: p.f, kind: 'stable', frac: fr, e: p.ef, basis: 'dft' });
  }
  const hullPts = pts.length;
  let hull: number[] | [number, number, number][];
  if (els.length === 2) hull = lowerHull2(pts.map(p => p.frac[1]), pts.map(p => p.e));
  else {
    const uv = pts.map(p => ternaryXY(p.frac));
    hull = lowerHull3(uv.map(q => q[0]), uv.map(q => q[1]), pts.map(p => p.e));
  }
  const diag = { points: pts, hull };
  const sys = store.systems.get(systemKey(els));
  const addMat = (id: number) => {
    const m = store.material(id);
    const fr = fractions(m, els);
    const dft = m.oq != null;
    const e = dft ? m.oq! : m.ef;
    if (e == null) return;
    const he = hullEnergyAt(diag, fr);
    pts.push({ f: m.f, kind: m.kind === 'known' ? 'known' : 'candidate', id, frac: fr, e, basis: dft ? 'dft' : 'model', hull: he == null ? null : e - he });
  };
  for (const id of sys?.known ?? []) addMat(id);
  const cands = (sys?.candidates ?? []).slice().sort(byCertainty(store)).slice(0, 150);
  if (focusId != null && !cands.includes(focusId) && store.isCandidate(focusId) && store.systemOf(focusId) === systemKey(els)) cands.push(focusId);
  for (const id of cands) addMat(id);
  const cal = store.meta?.calibration;
  return {
    key: systemKey(els), elements: els, points: pts, hull,
    note: `${hullPts - els.length} compounds on the DFT hull (OQMD, rebuilt reference). Known compounds use their OQMD energy; candidates use OQMD where it exists, otherwise the model's estimate${cal ? `, which on the ${cal.n} candidates DFT checked was on average ${(-cal.meanErrorMeV / 1000).toFixed(2)} eV/atom too low` : ''}.`
  };
}

/** Composition triangle coordinates: first element at the lower left, second at the lower right, third at the top. */
export function ternaryXY(frac: number[]): [number, number] {
  const [, b, c] = frac;
  return [b + c / 2, (Math.sqrt(3) / 2) * c];
}
