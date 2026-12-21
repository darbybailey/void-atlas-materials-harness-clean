import { describe, expect, it } from 'vitest';
import { parseFormula, compKey, integerCounts } from '../src/formula.ts';
import { chiMO, cornerRange, derive, hardnessMO, hardnessTian, reflection, reflectionRange, toughnessNiu, gapFit } from '../src/properties.ts';
import { lowerHull2, lowerHull3, ternaryXY } from '../src/hypergraph.ts';
import { hullEnergy } from '../src/lp.ts';

describe('formula parsing', () => {
  it('reads plain, nested and hydrate formulas', () => {
    const a = parseFormula('Ca(OH)2');
    expect(a.ok && Object.fromEntries(a.comp)).toEqual({ Ca: 1, O: 2, H: 2 });
    const b = parseFormula('CuSO4·5H2O');
    expect(b.ok && Object.fromEntries(b.comp)).toEqual({ Cu: 1, S: 1, O: 9, H: 10 });
    const c = parseFormula('Mg[Al2O4]');
    expect(c.ok && Object.fromEntries(c.comp)).toEqual({ Mg: 1, Al: 2, O: 4 });
  });
  it('rejects nonsense with a position', () => {
    const r = parseFormula('Xx2', s => ['H', 'O'].includes(s));
    expect(r.ok).toBe(false);
  });
  it('makes composition keys independent of order and scale', () => {
    const a = parseFormula('Fe2O3'), b = parseFormula('O6Fe4');
    expect(a.ok && b.ok && compKey(a.comp)).toBe(b.ok && compKey(b.comp));
  });
  it('finds small whole-number ratios', () => {
    const r = parseFormula('Li0.5Mn0.5O');
    expect(r.ok && Object.fromEntries(integerCounts(r.comp)!)).toEqual({ Li: 1, Mn: 1, O: 2 });
  });
});

describe('property formulas', () => {
  it('Mazhnik-Oganov chi is 1 at nu = 0 and falls with nu', () => {
    expect(chiMO(0)).toBeCloseTo(1, 6);
    expect(chiMO(0.3)).toBeLessThan(chiMO(0.1));
  });
  it('diamond comes out near 100 GPa hard and about 6.4 MPa m^1/2 tough', () => {
    const d = derive(443, 535, 3.515, 12.011);
    expect(d.Hmo!).toBeGreaterThan(90);
    expect(d.Hmo!).toBeLessThan(110);
    expect(toughnessNiu(443, 535, 3.515, 12.011)).toBeCloseTo(6.4, 0);
  });
  it('tungsten carbide comes out near 30 to 40 GPa (Mazhnik-Oganov) and about 5 MPa m^1/2', () => {
    // WC: K about 439 GPa, G about 282 GPa, density 15.63 g/cm3, mean atomic mass (183.84 + 12.011) / 2
    const d = derive(439, 282, 15.63, (183.84 + 12.011) / 2);
    expect(d.Hmo!).toBeGreaterThan(28);
    expect(d.Hmo!).toBeLessThan(42);
    expect(d.kic!).toBeGreaterThan(4);
    expect(d.kic!).toBeLessThan(7);
    expect(hardnessMO(d.E!, d.nu!)).toBeCloseTo(d.Hmo!, 6);
  });
  it('applies the AFLOW band-gap fit (slope 1.348) only to positive gaps', () => {
    expect(gapFit(1)).toBeCloseTo(2.261, 3);
    expect(gapFit(0)).toBe(0);
    expect(gapFit(null)).toBeNull();
  });
});

describe('hull geometry', () => {
  it('finds the lower hull of a binary', () => {
    const xs = [0, 0.25, 0.5, 0.75, 1], es = [0, -0.5, -0.4, -0.6, 0];
    expect(lowerHull2(xs, es)).toEqual([0, 1, 3, 4]);
  });
  it('finds downward facets of a ternary', () => {
    const fr = [[1, 0, 0], [0, 1, 0], [0, 0, 1], [1 / 3, 1 / 3, 1 / 3]];
    const uv = fr.map(ternaryXY);
    const facets = lowerHull3(uv.map(p => p[0]), uv.map(p => p[1]), [0, 0, 0, -1]);
    expect(facets.length).toBe(3);
    expect(facets.every(f => f.includes(3))).toBe(true);
  });
});

describe('hull solver', () => {
  const el = (f: string, i: number, n: number) => ({ f, frac: Array.from({ length: n }, (_, j) => (i === j ? 1 : 0)), e: 0 });
  it('finds the tie-line of a binary', () => {
    const phases = [el('A', 0, 2), el('B', 1, 2), { f: 'AB', frac: [0.5, 0.5], e: -1 }, { f: 'AB3', frac: [0.25, 0.75], e: -0.4 }];
    const h = hullEnergy(phases, [0.4, 0.6])!;
    // between AB (x = 0.5) and B: 0.6 = 0.8 AB + 0.2 B, energy 0.8 × -1
    expect(h.energy).toBeCloseTo(-0.8, 9);
    expect(h.phases.map(p => p.f).sort()).toEqual(['AB', 'B']);
  });
  it('finds the facet of a ternary', () => {
    const phases = [el('A', 0, 3), el('B', 1, 3), el('C', 2, 3), { f: 'ABC', frac: [1 / 3, 1 / 3, 1 / 3], e: -0.9 }];
    expect(hullEnergy(phases, [1 / 3, 1 / 3, 1 / 3])!.energy).toBeCloseTo(-0.9, 9);
    expect(hullEnergy(phases, [0.5, 0.25, 0.25])!.energy).toBeCloseTo(-0.675, 9);
  });
  it('refuses a phase list that does not start with the elements', () => {
    expect(() => hullEnergy([{ f: 'AB', frac: [0.5, 0.5], e: -1 }, el('A', 0, 2)], [0.5, 0.5])).toThrow();
  });
});

describe('ranges and reflection', () => {
  it('takes hardness ranges from the corners of the moduli ranges', () => {
    const r = cornerRange((K, G) => hardnessTian(K, G), [100, 200], [50, 100], [5, 5])!;
    expect(r[0]).toBeCloseTo(hardnessTian(200, 50), 9);
    expect(r[1]).toBeCloseTo(hardnessTian(100, 100), 9);
  });
  it('computes reflected energy and its range', () => {
    expect(reflection(20, 20)).toBe(0);
    expect(reflection(1.5, 45)).toBeCloseTo(((45 - 1.5) / 46.5) ** 2, 12);
    expect(reflectionRange(20, [18, 22])[0]).toBe(0);
    const [lo, hi] = reflectionRange(20, [25, 30]);
    expect(lo).toBeCloseTo(reflection(20, 25), 12);
    expect(hi).toBeCloseTo(reflection(20, 30), 12);
  });
  it('shows that the Mazhnik-Oganov factor turns upward above a Poisson ratio of about 0.3', () => {
    expect(chiMO(0.4)).toBeGreaterThan(chiMO(0.3));
    expect(chiMO(0.3)).toBeGreaterThan(chiMO(0.25));
  });
});
