/** Loads the desk's data files with real progress (bytes received) and fills the store. */
import { Store } from '@void-atlas/core';

export type Progress = (msg: string, fraction: number) => void;

interface Manifest { built: string; files: Record<string, { bytes: number; sha256: string }>; }

const BASE = new URL('./data/', document.baseURI).href;

async function fetchJSON<T>(name: string, onBytes: (n: number) => void): Promise<T> {
  const res = await fetch(BASE + name);
  if (!res.ok) throw new Error(`${name}: HTTP ${res.status}`);
  if (!res.body) { const t = await res.text(); onBytes(t.length); return JSON.parse(t) as T; }
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let got = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    got += value.length;
    onBytes(value.length);
  }
  const all = new Uint8Array(got);
  let o = 0;
  for (const c of chunks) { all.set(c, o); o += c.length; }
  return JSON.parse(new TextDecoder().decode(all)) as T;
}

export interface Loaded { store: Store; manifest: Manifest | null; candidates: Promise<number>; }

const MB = (n: number) => (n / 1048576).toFixed(1);

export async function loadDesk(progress: Progress): Promise<Loaded> {
  let manifest: Manifest | null = null;
  try { manifest = await fetchJSON<Manifest>('manifest.json', () => {}); } catch { manifest = null; }
  const size = (n: string) => manifest?.files[n]?.bytes ?? 0;
  const first = ['elements.json', 'meta.json', 'standards.json', 'known.json', 'phases.json', 'near.json', 'reference_gaps.json'];
  const total = first.reduce((t, n) => t + size(n), 0) || 1;
  let got = 0;
  const bump = (n: number) => { got += n; progress(`Loading the element and compound data… ${MB(got)} of ${MB(total)} MB`, Math.min(1, got / total)); };
  const [elements, meta, standards, known, phases, near, gaps] = await Promise.all(first.map(n => fetchJSON<any>(n, bump)));
  const store = new Store();
  store.edition = __DESK_EDITION__;
  store.loadElements(elements);
  store.loadMeta(meta);
  store.loadStandards(standards);
  store.loadKnown(known);
  store.loadPhases(phases);
  store.loadNear(near);
  // candidates load in the background, in short slices, into the columnar table; the desk works with known
  // compounds meanwhile (version 0.1 froze the page for about 2.5 seconds here)
  const candidates = (async () => {
    const names = ['cands_1.json', 'cands_2.json'];
    const ctotal = names.reduce((t, n) => t + size(n), 0) || 1;
    let cgot = 0;
    const cb = (n: number) => { cgot += n; candidateProgress.value = 0.5 * Math.min(1, cgot / ctotal); };
    const parts = await Promise.all(names.map(n => fetchJSON<any>(n, cb)));
    const rows = parts.reduce((t, p) => t + p.f.length, 0) || 1;
    let added = 0, done = 0;
    for (const p of parts) {
      const before = done;
      added += await store.loadCandidatesSliced(p, k => { done = before + k; candidateProgress.value = 0.5 + 0.5 * (done / rows); });
      done = before + p.f.length;
    }
    store.loadReferenceGaps(gaps);
    return added;
  })();
  return { store, manifest, candidates };
}

/** Fraction of the candidate files received (0 to 1), for the map's loading note. */
export const candidateProgress = { value: 0 };
