/** Exports that carry their provenance: the code version, the data build and the search that produced them. */
import type { Store } from './store.ts';
import type { Filters, Need } from './needs.ts';
import { needCaveat, PROPS } from './needs.ts';
import type { RankedRow, Calibration90 } from './rank.ts';
import { propRange } from './rank.ts';
import { evidenceOf, flagsOf } from './stability.ts';
import { provenanceLines } from './dossier.ts';

const cell = (v: unknown): string => {
  if (v == null) return '';
  const s = typeof v === 'number' ? (isFinite(v) ? String(+v.toPrecision(6)) : '') : String(v);
  return /[",\n#]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

/** The top rows of a search as CSV, with comment lines (starting with #) that say where they came from. */
export function resultsCsv(store: Store, rows: RankedRow[], need: Need, params: Record<string, number>, filters: Filters, cal: Calibration90, limit = 1000, date = new Date().toISOString().slice(0, 10)): string {
  const ctx = { store, params };
  const on = (Object.keys(filters) as (keyof Filters)[]).filter(k => filters[k] === true).join(' ');
  const head = [
    `# Void Atlas materials desk: search "${need.name}", ${rows.length} matches, top ${Math.min(limit, rows.length)} exported ${date}.`,
    `# Parameters: ${JSON.stringify(params)}. Filters on: ${on || 'none'}; most elements ${filters.maxEl}.`,
    ...provenanceLines(store).map(l => `# ${l}`),
    `# Candidate values are machine-learning estimates; low and high give their 90% ranges. ${needCaveat(need, store)}`.replace(/\n/g, ' ')
  ];
  const cols = ['rank', 'formula', 'kind', 'evidence', 'score', ...need.show.flatMap(k => [`${k} (${PROPS[k].unit || '-'})`, `${k} low`, `${k} high`]), 'price_usd_per_kg', 'flags'];
  const out = [...head, cols.map(cell).join(',')];
  rows.slice(0, limit).forEach((r, i) => {
    const m = r.m;
    const props = need.show.flatMap(k => {
      const v = PROPS[k].get(m, ctx);
      const rg = m.kind === 'candidate' ? propRange(m, k, ctx, cal) : null;
      return [v, rg && rg[0] !== rg[1] ? rg[0] : null, rg && rg[0] !== rg[1] ? rg[1] : null];
    });
    const fl = flagsOf(m, store.meta?.calibration).filter(f => f.level !== 'info').map(f => f.id).join(' ');
    out.push([i + 1, m.f, m.kind, evidenceOf(m), r.total, ...props, m.cost, fl].map(cell).join(','));
  });
  return out.join('\n') + '\n';
}
