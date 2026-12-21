/** Loads the built data files into a Store once for all tests. */
import { readFileSync, existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { Store } from '../src/store.ts';

const root = resolve(import.meta.dirname, '../../..');
const json = (p: string) => JSON.parse(readFileSync(resolve(root, p), 'utf8'));

const cached = new Map<string, Store>();
/** the empty harness tables shipped in this copy */
export const examplePresent = existsSync(resolve(root, 'data/example/elements.json'));

export function loadStore(dir = 'data/example'): Store {
  const hit = cached.get(dir);
  if (hit) return hit;
  const s = new Store();
  s.loadElements(json(`${dir}/elements.json`));
  s.loadMeta(json(`${dir}/meta.json`));
  s.loadKnown(json(`${dir}/known.json`));
  s.loadPhases(json(`${dir}/phases.json`));
  s.loadCandidates(json(`${dir}/cands_1.json`));
  s.loadCandidates(json(`${dir}/cands_2.json`));
  s.loadReferenceGaps(json(`${dir}/reference_gaps.json`));
  s.loadNear(json(`${dir}/near.json`));
  s.loadStandards(json('standards/standards.json'));
  cached.set(dir, s);
  return s;
}
