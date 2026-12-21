/**
 * Tests on the empty harness tables in data/example.
 * The catalog files are empty. The element table remains so the store can boot.
 */
import { beforeAll, describe, expect, it } from 'vitest';
import { examplePresent, loadStore } from './load.ts';
import { NEEDS, DEFAULT_FILTERS, needById } from '../src/needs.ts';
import { rankSet, DEFAULT_WEIGHTS } from '../src/rank.ts';
import { calibration90 } from '../src/calibration.ts';
import { buildDossier, dossierMarkdown, STAGE_TEXT } from '../src/dossier.ts';
import { elementPrice } from '../src/material.ts';
import { quickAnswer, suggestedQuestions } from '../src/ask.ts';
import type { Store } from '../src/store.ts';

const d = examplePresent ? describe : describe.skip;

d('the empty harness tables', () => {
  let store!: Store;
  beforeAll(() => {
    store = loadStore('data/example');
    store.edition = 'public';
  });

  it('boots on 118 elements with empty compound and candidate tables', () => {
    expect(store.elements.length).toBe(118);
    expect(store.elementIds.length).toBe(118);
    expect(store.knownIds.length).toBe(0);
    expect(store.candidateIds.length).toBe(0);
    expect(store.basis.id).toBe('open');
    expect(store.meta?.stats.known).toBe(0);
    expect(store.meta?.stats.candidates).toBe(0);
  });

  it('ships no AFLOW values on the element table', () => {
    const text = JSON.stringify(store.elements);
    expect(text).not.toMatch(/AFLOW/);
    expect(text).not.toMatch(/Wikipedia|December 2024 compilation/);
    expect(store.elements.every(e => !e.mech?.alt)).toBe(true);
  });

  it('omits uncleared supply-risk and life-cycle fields from the boot table', () => {
    expect(store.elements.every(e => e.risk == null && e.conc == null && e.top3 == null && e.recyc == null && e.subst == null)).toBe(true);
    expect(store.elements.every(e => e.src?.g == null && e.src?.en == null)).toBe(true);
    expect(store.elements.every(e => e.uses == null && e.BE_A == null)).toBe(true);
    expect([...new Set((store.standards?.standards ?? []).map(s => s.org))].sort()).toEqual(['ASTM', 'Battelle / FAA (sold by SAE)', 'CMH-17 (Wichita State University; sold by SAE)', 'IEC', 'US Department of Energy / NREL']);
  });

  it('omits unverified mechanical values and compilation fallback prices', () => {
    for (const s of ['Li', 'Be', 'Na', 'Ga', 'Se', 'Mo', 'Cd', 'Cs', 'Yb', 'Ir', 'Pt', 'U', 'Pu']) {
      const e = store.bySym.get(s)!;
      expect(e.K, s).toBeNull();
      expect(e.G, s).toBeNull();
    }
    for (const s of ['H', 'Fe', 'U', 'Pu']) {
      expect(store.bySym.get(s)!.price, s).toBeNull();
    }
    expect(store.bySym.get('C')!.K).toBeGreaterThan(400);
    expect(store.bySym.get('Si')!.price).toBeNull();
  });

  it('keeps every legacy price field empty and uses only documented USGS prices', () => {
    expect(store.elements.every(e => e.price == null)).toBe(true);
    let usgs = 0;
    for (const e of store.elements) {
      const pr = e.src?.pr;
      if (pr?.src === 'usgs' && pr.usd != null) {
        usgs++;
        expect(elementPrice(e), e.sym).toBe(pr.usd);
      } else {
        expect(elementPrice(e), e.sym).toBeNull();
      }
    }
    expect(usgs).toBe(70);
    expect(elementPrice(store.bySym.get('Si')!)).toBe(2.866);
    expect(elementPrice(store.bySym.get('He')!)).toBe(70.89);
  });

  it('does not show Make or synthesis guidance on a typed SiO2 dossier', () => {
    const m = store.materialFor('SiO2');
    expect(m).not.toBeNull();
    const d = buildDossier(store, m!);
    const md = dossierMarkdown(d);
    const blob = JSON.stringify(d) + md + JSON.stringify(STAGE_TEXT);
    expect(d.steps.every(s => (s.stage as string) !== 'make')).toBe(true);
    expect(Object.values(STAGE_TEXT)).not.toContain('Make');
    expect(blob).not.toMatch(/Make it by|synthesisPlan|Route:|Not shown in this copy|reacting the elements|sealed silica ampoules|fluoride of the central element/i);
    expect(md).not.toMatch(/### Make/);
    const asked = quickAnswer(store, 'How could SiO2 be made?', { kind: 'formula', f: 'SiO2' });
    expect(JSON.stringify(asked ?? {})).not.toMatch(/Make it by|synthesis|reacting the elements|sealed/i);
    expect(suggestedQuestions(store, { kind: 'formula', f: 'SiO2' }).join(' ')).not.toMatch(/made|synthesis/i);
  });

  it('reports reference data unavailable when no near-hull catalog is loaded', () => {
    expect(store.nearCatalogLoaded).toBe(false);
    const m = store.materialFor('SiO2')!;
    const d = buildDossier(store, m);
    const hull = d.checks.find(c => c.id === 'hull');
    expect(d.verdict.title).toBe('Reference data unavailable');
    expect(hull?.text).toMatch(/Reference data unavailable/);
    expect(JSON.stringify(d)).not.toMatch(/OQMD has no entry/);
    expect(JSON.stringify(d)).not.toMatch(/Neither OQMD nor the finder/);
    expect(d.competing).toEqual([]);
    expect(store.competing(m).hullEnergy).toBeNull();
    expect(store.hullAt(new Map(m.comp))).toBeNull();
  });

  it('runs searches on elements only', () => {
    const pool = [...store.elementIds, ...store.knownIds, ...store.candidateIds];
    const need = needById('hard')!;
    const params = Object.fromEntries((need.params ?? []).map(p => [p.id, p.value]));
    const rows = rankSet(pool, need, { store, params }, { ...DEFAULT_FILTERS(), ...(need.filters ?? {}) }, DEFAULT_WEIGHTS(), undefined, calibration90(store.meta));
    expect(rows.every(r => store.material(r.id).kind === 'element')).toBe(true);
    for (const n of NEEDS.filter(x => x.id !== 'custom')) {
      const pms = Object.fromEntries((n.params ?? []).map(p => [p.id, p.value]));
      const got = rankSet(pool, n, { store, params: pms }, { ...DEFAULT_FILTERS(), ...(n.filters ?? {}) }, DEFAULT_WEIGHTS(), undefined, calibration90(store.meta));
      expect(got.every(r => store.material(r.id).kind !== 'candidate'), n.id).toBe(true);
    }
  });
});
