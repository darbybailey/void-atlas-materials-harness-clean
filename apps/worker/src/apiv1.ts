/**
 * The desk's data API for plans that include it: the same functions the page uses, over HTTPS with an API key.
 * Off unless FEATURE_DATA_API is "on". The data files are read from the site's own static assets once per worker
 * instance; candidates are kept as columns (about 50 MB instead of 0.1's 250 MB, which was over Cloudflare's
 * 128 MB limit), and the AFLOW terms must be settled before this is offered to paying customers (docs/LICENSES.md).
 */
import { buildDossier, runTool, Store, type AskState } from '@void-atlas/core';
import type { Env } from './env.ts';
import type { User } from './auth.ts';
import { limit } from './credits.ts';
import { HttpError, json } from './util.ts';

let cached: Promise<Store> | null = null;

async function store(env: Env): Promise<Store> {
  if (!cached) {
    cached = (async () => {
      const get = async (name: string) => {
        const r = await env.ASSETS.fetch(new Request(`https://assets.local/data/${name}`));
        if (!r.ok) throw new Error(`${name}: ${r.status}`);
        return r.json() as Promise<any>;
      };
      const s = new Store();
      const [elements, meta, standards, known, phases, near, gaps, c1, c2] = await Promise.all(
        ['elements.json', 'meta.json', 'standards.json', 'known.json', 'phases.json', 'near.json', 'reference_gaps.json', 'cands_1.json', 'cands_2.json'].map(get));
      s.loadElements(elements); s.loadMeta(meta); s.loadStandards(standards); s.loadKnown(known); s.loadPhases(phases); s.loadNear(near);
      s.loadCandidates(c1); s.loadCandidates(c2); s.loadReferenceGaps(gaps);
      return s;
    })();
    cached.catch(() => { cached = null; });
  }
  return cached;
}

export async function apiV1(req: Request, env: Env, user: User, path: string): Promise<Response> {
  if (!(await limit(env, `api:${user.id}`, 60))) throw new HttpError(429, 'At most 60 requests a minute.');
  const q = new URL(req.url).searchParams;
  const s = await store(env);
  const state: AskState = {};
  const out = (tool: string, input: unknown) => new Response(runTool(s, tool, input, state), { headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' } });
  switch (path) {
    case 'material': return out('lookup_material', { formula: q.get('formula') ?? '' });
    case 'dossier': {
      const m = s.materialFor(q.get('formula') ?? '');
      if (!m) throw new HttpError(400, 'Could not read that formula.');
      return json(buildDossier(s, m, { needId: q.get('need') ?? undefined, uses: q.get('uses')?.split(',').filter(Boolean) }));
    }
    case 'search': return out('search_need', { need: q.get('need') ?? '', limit: Number(q.get('limit') ?? 10), must_contain: q.get('must') ?? undefined, avoid: q.get('avoid')?.split(',').filter(Boolean), max_elements: q.get('max_elements') ? Number(q.get('max_elements')) : undefined });
    case 'system': return out('list_system', { system: q.get('system') ?? '' });
    case 'element': return out('element_info', { symbol: q.get('symbol') ?? '' });
    case 'standards': return out('find_standard', { query: q.get('q') ?? '' });
    default: throw new HttpError(404, 'Unknown API path. Try material, dossier, search, system, element or standards.');
  }
}
