/** Desk state as signals: what is in focus, the current search, the working set and the ask thread. */
import { computed, signal } from '@preact/signals';
import type { Backend } from './backend.ts';
import type { Calibration90, Filters, Focus, Material, Need, Ranked, Store, Weights } from '@void-atlas/core';
import { calibration90, DEFAULT_FILTERS, DEFAULT_WEIGHTS, needById, NEEDS, rankSet, standardName } from '@void-atlas/core';

export type View = 'map' | 'graph' | 'system' | 'matrix' | 'table' | 'dossier' | 'saved' | 'account' | 'about';
export const VIEWS: { id: View; label: string }[] = [
  { id: 'map', label: 'Map' }, { id: 'graph', label: 'Neighbourhood' }, { id: 'system', label: 'System' },
  { id: 'matrix', label: 'Matrix' }, { id: 'table', label: 'Results' }, { id: 'dossier', label: 'Dossier' },
  { id: 'saved', label: 'Saved' }, { id: 'account', label: 'Account' }, { id: 'about', label: 'About' }
];

export let S: Store;
export function setStore(s: Store) { S = s; cal = calibration90(s.meta); }
export let cal: Calibration90;

export const backend = signal<Backend | null>(null);
export const tick = signal(0);                 // bumped when data or the account changes
export const focus = signal<Focus | null>(null);
export const view = signal<View>('map');
export const needId = signal<string>('hard');
export const params = signal<Record<string, number>>({});
export const filters = signal<Filters>(DEFAULT_FILTERS());
export const weights = signal<Weights>(DEFAULT_WEIGHTS());
export const shortlist = signal<string[]>([]);
export const toast = signal('');
export const colorMode = signal<'evidence' | 'certainty' | 'search' | 'class' | 'supply'>('search');
export const sideOpen = signal(false);
export const inspOpen = signal(false);
export const askSeed = signal<{ q: string; n: number } | null>(null);
export const candidatesReady = signal(false);
export const hoverId = signal<number>(-1);

export const need = computed<Need>(() => needById(needId.value) ?? NEEDS[0]);
export const needParams = computed<Record<string, number>>(() => ({ ...Object.fromEntries((need.value.params ?? []).map(p => [p.id, p.value])), ...params.value }));

/** Ids of everything a search can return; candidates are read from the columnar table, not built. */
export function pool(): number[] {
  return [...S.elementIds, ...S.knownIds, ...S.candidateIds];
}

export const ranked = computed<Ranked[]>(() => {
  void tick.value; void candidatesReady.value;
  if (!S) return [];
  const n = need.value;
  const F = { ...filters.value };
  return rankSet(pool(), n, { store: S, params: needParams.value }, F, weights.value, undefined, cal);
});

export const rankIndex = computed(() => {
  const m = new Map<number, number>();
  ranked.value.forEach((r, i) => m.set(r.id, i));
  return m;
});

export function say(msg: string) {
  toast.value = msg;
  setTimeout(() => { if (toast.value === msg) toast.value = ''; }, 3200);
}

export function setFocus(f: Focus | null, openInspector = true) {
  focus.value = f;
  if (openInspector && f) inspOpen.value = true;
}

export function focusMaterial(): Material | null {
  const f = focus.value;
  if (!f) return null;
  if (f.kind === 'material') return S.material(f.id) ?? null;
  if (f.kind === 'formula') return S.materialFor(f.f);
  if (f.kind === 'element') return S.materialFor(f.sym);
  return null;
}

export function focusLabel(f: Focus | null): string {
  if (!f) return '';
  switch (f.kind) {
    case 'material': return S.formulaOf(f.id) ?? '';
    case 'formula': return S.materialFor(f.f)?.f ?? f.f;
    case 'element': return f.sym;
    case 'system': return f.key;
    case 'need': return needById(f.id)?.name ?? f.id;
    case 'standard': { const s = S.standards?.standards.find(x => x.id === f.id); return s ? standardName(s) : f.id; }
    case 'country': return f.name;
    case 'control': return f.ins;
  }
}

/** Focus a typed search: element symbol, formula, or system such as "Er-F". */
export function focusQuery(q: string): boolean {
  const t = q.trim();
  if (!t) return false;
  if (/^[A-Z][a-z]?(-[A-Z][a-z]?)+$/.test(t) && t.split('-').every(x => S.bySym.has(x))) { setFocus({ kind: 'system', key: t.split('-').sort().join('-') }); return true; }
  if (S.bySym.has(t)) { setFocus({ kind: 'element', sym: t }); return true; }
  const m = S.materialFor(t);
  if (!m) return false;
  setFocus(m.id >= 0 ? { kind: 'material', id: m.id } : { kind: 'formula', f: t });
  return true;
}

export function addToShortlist(f: string) {
  if (!shortlist.value.includes(f)) shortlist.value = [...shortlist.value, f];
  say(`${f} added to the working set`);
}

export function ask(q: string) {
  askSeed.value = { q, n: Date.now() };
  inspOpen.value = true;
}
