/** Phase diagrams of one chemical system: energy against composition for binaries, the composition triangle for ternaries. */
import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import type { DiagramPoint, SystemDiagram } from '@void-atlas/core';
import { systemDiagram, systemKey, ternaryXY } from '@void-atlas/core';
import { fmtSigned, html } from '../ui.ts';
import { ask, focus, focusMaterial, S, setFocus } from '../state.ts';

function systemOfFocus(): { key: string | null; choices: string[] } {
  const f = focus.value;
  if (!f) return { key: null, choices: [] };
  if (f.kind === 'system') {
    const els = f.key.split('-');
    if (els.length <= 3) return { key: f.key, choices: [] };
    return { key: null, choices: subsystems(els) };
  }
  if (f.kind === 'element') {
    const top = [...S.systems.values()].filter(s => s.elements.length === 2 && s.elements.includes(f.sym)).sort((a, b) => (b.known.length * 3 + b.candidates.length) - (a.known.length * 3 + a.candidates.length)).slice(0, 18).map(s => s.key);
    return { key: null, choices: top };
  }
  const m = focusMaterial();
  if (!m || m.nel < 2) return { key: null, choices: [] };
  if (m.nel <= 3) return { key: m.system, choices: [] };
  return { key: null, choices: subsystems(m.comp.map(([s]) => s)) };
}

function subsystems(els: string[]): string[] {
  const out: string[] = [];
  for (let a = 0; a < els.length; a++) for (let b = a + 1; b < els.length; b++) for (let c = b + 1; c < els.length; c++) out.push(systemKey([els[a], els[b], els[c]]));
  return out;
}

const colorFor = (p: DiagramPoint) => {
  if (p.kind === 'element') return 'var(--el)';
  if (p.kind === 'stable') return 'var(--meas)';
  const h = p.hull ?? 9;
  if (p.basis === 'model') return 'var(--hypo)';
  return h <= 0.025 ? 'var(--focus)' : h <= 0.1 ? 'var(--comp)' : 'var(--faint)';
};

function useSize(ref: { current: HTMLElement | null }) {
  const [s, set] = useState({ w: 700, h: 500 });
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const ro = new ResizeObserver(() => set({ w: el.clientWidth, h: el.clientHeight }));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return s;
}

function pickPoint(p: DiagramPoint) {
  if (p.id != null) setFocus({ kind: 'material', id: p.id });
  else if (p.kind === 'element') setFocus({ kind: 'element', sym: p.f });
  else setFocus({ kind: 'formula', f: p.f });
}

function tipOf(p: DiagramPoint) {
  if (p.kind === 'element') return p.f;
  const src = p.kind === 'stable' ? 'on the DFT hull (OQMD)' : `${p.kind}, ${p.basis === 'dft' ? 'DFT energy' : 'model energy'}${p.hull != null ? `, ${fmtSigned(p.hull)} eV/atom from the hull` : ''}`;
  return `${p.f}: formation energy ${fmtSigned(p.e)} eV/atom, ${src}`;
}

function Binary({ d, w, h, focusId }: { d: SystemDiagram; w: number; h: number; focusId: number | null }) {
  const m = { l: 64, r: 20, t: 30, b: 50 };
  const es = d.points.map(p => p.e);
  const lo = Math.min(-0.1, ...es) * 1.08, hi = Math.max(0.05, ...es.filter(e => e < 1.5));
  const X = (x: number) => m.l + x * (w - m.l - m.r), Y = (e: number) => m.t + ((hi - e) / (hi - lo)) * (h - m.t - m.b);
  const hull = (d.hull as number[]).map(i => d.points[i]);
  const ticks = Array.from({ length: 6 }, (_, i) => lo + (i * (hi - lo)) / 5);
  return html`<svg width=${w} height=${h} role="img" aria-label=${`Formation energy against composition in the ${d.key} system`}>
    <line x1=${m.l} x2=${w - m.r} y1=${Y(0)} y2=${Y(0)} stroke="var(--line)"/>
    ${ticks.map(t => html`<g><line x1=${m.l - 4} x2=${m.l} y1=${Y(t)} y2=${Y(t)} stroke="var(--line)"/><text x=${m.l - 8} y=${Y(t) + 4} font-size="11" text-anchor="end" style="fill:var(--soft)">${t.toFixed(2)}</text></g>`)}
    <text x=${14} y=${m.t + (h - m.t - m.b) / 2} font-size="12" transform=${`rotate(-90 14 ${m.t + (h - m.t - m.b) / 2})`} text-anchor="middle" style="fill:var(--soft)">Formation energy (eV/atom)</text>
    <text x=${m.l} y=${h - 14} font-size="13" font-weight="800">${d.elements[0]}</text>
    <text x=${w - m.r} y=${h - 14} font-size="13" font-weight="800" text-anchor="end">${d.elements[1]}</text>
    <text x=${(m.l + w - m.r) / 2} y=${h - 14} font-size="12" text-anchor="middle" style="fill:var(--soft)">Fraction of ${d.elements[1]}</text>
    <polyline points=${hull.map(p => `${X(p.frac[1])},${Y(p.e)}`).join(' ')} fill="none" stroke="var(--meas)" stroke-width="2"/>
    ${d.points.filter(p => p.e < 1.5).map(p => {
      const isF = p.id != null && p.id === focusId;
      const hollow = p.basis === 'model';
      return html`<g class="node" onClick=${() => pickPoint(p)}><title>${tipOf(p)}</title>
        <circle cx=${X(p.frac[1])} cy=${Y(p.e)} r=${isF ? 8 : p.kind === 'candidate' ? 4 : 5.5} fill=${hollow ? 'var(--bg)' : colorFor(p)} stroke=${isF ? 'var(--ink)' : colorFor(p)} stroke-width=${isF ? 3 : 1.6}/>
        ${p.kind === 'stable' || isF ? html`<text x=${X(p.frac[1])} y=${Y(p.e) - 10} font-size="11" font-weight="700" text-anchor="middle">${p.f}</text>` : ''}
      </g>`;
    })}
  </svg>`;
}

function Ternary({ d, w, h, focusId }: { d: SystemDiagram; w: number; h: number; focusId: number | null }) {
  const pad = 46;
  const side = Math.min(w - 2 * pad, (h - 2 * pad) / (Math.sqrt(3) / 2));
  const ox = (w - side) / 2, oy = (h + side * Math.sqrt(3) / 2) / 2;
  const P = (frac: number[]) => { const [x, y] = ternaryXY(frac); return [ox + x * side, oy - y * side] as const; };
  const edges = new Set<string>();
  for (const [a, b, c] of d.hull as [number, number, number][]) for (const [i, j] of [[a, b], [b, c], [a, c]]) edges.add(i < j ? `${i}-${j}` : `${j}-${i}`);
  const corners = [[1, 0, 0], [0, 1, 0], [0, 0, 1]].map(P);
  return html`<svg width=${w} height=${h} role="img" aria-label=${`Composition triangle of the ${d.key} system with the DFT convex hull`}>
    <polygon points=${corners.map(c => c.join(',')).join(' ')} fill="none" stroke="var(--line)" stroke-width="1.5"/>
    ${[...edges].map(e => { const [i, j] = e.split('-').map(Number); const a = P(d.points[i].frac), b = P(d.points[j].frac); return html`<line x1=${a[0]} y1=${a[1]} x2=${b[0]} y2=${b[1]} stroke="var(--meas)" stroke-width="1.2" stroke-opacity="0.7"/>`; })}
    ${d.points.map(p => {
      const [x, y] = P(p.frac);
      const isF = p.id != null && p.id === focusId;
      const hollow = p.basis === 'model';
      return html`<g class="node" onClick=${() => pickPoint(p)}><title>${tipOf(p)}</title>
        <circle cx=${x} cy=${y} r=${isF ? 8 : p.kind === 'element' ? 7 : p.kind === 'candidate' ? 3.5 : 5} fill=${hollow ? 'var(--bg)' : colorFor(p)} stroke=${isF ? 'var(--ink)' : colorFor(p)} stroke-width=${isF ? 3 : 1.5}/>
        ${p.kind === 'element' ? html`<text x=${x} y=${y + (p.frac[2] === 1 ? -14 : 22)} text-anchor="middle" font-size="15" font-weight="800">${p.f}</text>` : ''}
        ${p.kind === 'stable' || isF ? html`<text x=${x + 8} y=${y - 6} font-size="11" font-weight="700">${p.f}</text>` : ''}
      </g>`;
    })}
  </svg>`;
}

export function SystemView() {
  const wrap = useRef<HTMLDivElement>(null);
  const size = useSize(wrap);
  const { key, choices } = systemOfFocus();
  const fm = focusMaterial();
  const d = useMemo(() => (key ? systemDiagram(S, key, fm?.id != null && fm.id >= 0 ? fm.id : undefined) : null), [key, fm?.id]);
  const focusId = fm && fm.id >= 0 ? fm.id : null;
  const cands = d?.points.filter(p => p.kind === 'candidate') ?? [];
  const below = cands.filter(p => p.basis === 'model' && (p.hull ?? 1) < 0).length;
  return html`<div style="position:absolute;inset:0;display:grid;grid-template-rows:auto minmax(0,1fr)">
    <div class="row" style="padding:10px 14px;gap:10px">
      ${d ? html`<h2>${d.key}</h2><span class="muted small">${d.note}</span>` : html`<h2>Phase diagram</h2>`}
      ${d ? html`<button class="small" onClick=${() => ask(`What is stable in the ${d.key} system, and which candidates there deserve a DFT check?`)}>Ask about this system</button>` : ''}
      ${d ? html`<div class="pills small" style="width:100%">
        <span class="chip"><i class="dot" style="background:var(--meas)"></i>On the DFT hull (OQMD), joined by tie-lines</span>
        <span class="chip"><i class="dot" style="background:var(--focus)"></i>Within 25 meV/atom of the hull (DFT)</span>
        <span class="chip"><i class="dot" style="background:var(--comp)"></i>Within 0.1 eV/atom (DFT)</span>
        <span class="chip"><i class="dot" style="background:var(--bg);border:2px solid var(--hypo)"></i>Model energy only${below ? `; ${below} drawn below the DFT hull, treat as model error until DFT says otherwise` : ''}</span>
      </div>` : ''}
    </div>
    <div ref=${wrap} style="position:relative;min-height:0">
      ${d ? (d.elements.length === 2 ? html`<${Binary} d=${d} w=${size.w} h=${size.h} focusId=${focusId}/>` : html`<${Ternary} d=${d} w=${size.w} h=${size.h} focusId=${focusId}/>`)
        : html`<div class="empty">${choices.length ? html`<p>Choose a system to draw:</p><div class="pills" style="justify-content:center">${choices.map(c => html`<button class="pill" onClick=${() => setFocus({ kind: 'system', key: c })}>${c}</button>`)}</div>` : html`<p>Pick a compound with two or three elements, an element, or type a system such as Er-F or Li-Mg-N in the search box.</p>`}</div>`}
    </div>
  </div>`;
}

