/**
 * The hypergraph as a matrix (a parallel aggregated ordered hypergraph, PAOH): one row per element, one column
 * per compound, a dot where the compound contains the element (dot area by atom fraction) and a line joining a
 * compound's elements. Columns are grouped by chemical system, so shared element sets read as blocks.
 */
import { useEffect, useRef, useState } from 'preact/hooks';
import type { Material } from '@void-atlas/core';
import { elementRing, evidenceOf } from '@void-atlas/core';
import { html } from '../ui.ts';
import { focus, focusMaterial, need, ranked, S, setFocus, shortlist } from '../state.ts';

function chooseSet(): { title: string; items: Material[] } {
  if (shortlist.value.length >= 2) return { title: 'Your working set', items: shortlist.value.map(f => S.materialFor(f)).filter((m): m is Material => !!m) };
  const f = focus.value;
  const key = f?.kind === 'system' ? f.key : (() => { const m = focusMaterial(); return m && m.nel > 1 ? m.system : null; })();
  if (key) {
    const s = S.systems.get(key);
    if (s && s.known.length + s.candidates.length >= 2) {
      const ids = [...s.known, ...s.candidates.slice().sort((a, b) => (S.hullOf(a) ?? 9) - (S.hullOf(b) ?? 9)).slice(0, 40)];
      return { title: `Compounds in ${key}`, items: ids.map(i => S.material(i)) };
    }
  }
  return { title: `Top 40 results of “${need.value.name}”`, items: ranked.value.slice(0, 40).map(r => r.m).filter(m => m.nel > 1) };
}

export function MatrixView() {
  const wrap = useRef<HTMLDivElement>(null);
  const [w, setW] = useState(800);
  useEffect(() => { const el = wrap.current; if (!el) return; const ro = new ResizeObserver(() => setW(el.clientWidth)); ro.observe(el); return () => ro.disconnect(); }, []);
  const { title, items } = chooseSet();
  if (!items.length) return html`<div class="empty"><p>Nothing to draw yet. Add compounds to the working set, pick a system, or run a search.</p></div>`;
  const ring = elementRing(S);
  const rows = [...new Set(items.flatMap(m => m.comp.map(([s]) => s)))].sort((a, b) => (ring.index.get(a) ?? 0) - (ring.index.get(b) ?? 0));
  const cols = items.slice().sort((a, b) => a.system.localeCompare(b.system) || a.f.localeCompare(b.f));
  const left = 56, top = 96, rowH = 26;
  const colW = Math.max(18, Math.min(34, (w - left - 20) / cols.length));
  const H = top + rows.length * rowH + 20, W = Math.max(w, left + cols.length * colW + 20);
  const fm = focusMaterial();
  let lastSys = '', band = 0;
  return html`<div ref=${wrap} style="position:absolute;inset:0;overflow:auto">
    <div class="row" style="padding:10px 14px"><h2>${title}</h2><span class="muted small">Rows are elements in Pettifor order; each column is one compound, grouped by system.</span></div>
    <svg width=${W} height=${H} role="img" aria-label=${`Matrix of ${cols.length} compounds against ${rows.length} elements`}>
      ${cols.map((m, i) => { if (m.system !== lastSys) { lastSys = m.system; band++; } return band % 2 ? html`<rect x=${left + i * colW} y=${top - 6} width=${colW} height=${rows.length * rowH + 6} fill="var(--panel)"/>` : ''; })}
      ${rows.map((s, r) => html`<g><text x=${left - 10} y=${top + r * rowH + rowH / 2 + 4} text-anchor="end" font-size="13" font-weight="800">${s}</text>
        <line x1=${left} x2=${left + cols.length * colW} y1=${top + r * rowH + rowH / 2} y2=${top + r * rowH + rowH / 2} stroke="var(--line)" stroke-width="0.6"/></g>`)}
      ${cols.map((m, i) => {
        const x = left + i * colW + colW / 2;
        const ys = m.comp.map(([s]) => top + rows.indexOf(s) * rowH + rowH / 2);
        let tot = 0; for (const [, n] of m.comp) tot += n;
        const ev = evidenceOf(m);
        const color = ev === 'measured' ? 'var(--meas)' : ev === 'computed' ? 'var(--comp)' : ev === 'in use' ? 'var(--el)' : 'var(--hypo)';
        const isF = fm?.id === m.id;
        return html`<g class="node" onClick=${() => setFocus(m.id >= 0 ? { kind: 'material', id: m.id } : { kind: 'formula', f: m.f })}>
          <title>${m.f} (${ev})</title>
          <rect x=${x - colW / 2} y=${top - 90} width=${colW} height=${rows.length * rowH + 96} fill="transparent"/>
          <text transform=${`translate(${x + 4},${top - 12}) rotate(-60)`} font-size="11" font-weight=${isF ? 800 : 600} style=${isF ? 'fill:var(--focus)' : ''}>${m.f}</text>
          <line x1=${x} x2=${x} y1=${Math.min(...ys)} y2=${Math.max(...ys)} stroke=${isF ? 'var(--focus)' : color} stroke-width=${isF ? 3 : 2}/>
          ${m.comp.map(([s, n]) => html`<circle cx=${x} cy=${top + rows.indexOf(s) * rowH + rowH / 2} r=${3 + 6 * Math.sqrt(n / tot)} fill=${isF ? 'var(--focus)' : color}/>`)}
        </g>`;
      })}
    </svg>
    <div class="legend" style="position:sticky;left:10px;bottom:10px;width:max-content;margin:10px">
      <span><i class="dot" style="background:var(--meas)"></i>Measured</span><span><i class="dot" style="background:var(--comp)"></i>Computed by DFT</span>
      <span><i class="dot" style="background:var(--hypo)"></i>Hypothetical</span><span class="faint">Dot area shows the share of atoms</span>
    </div>
  </div>`;
}
