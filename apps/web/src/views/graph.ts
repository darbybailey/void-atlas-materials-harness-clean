/** The neighbourhood: a bipartite graph around the point in focus, laid out with a force simulation. */
import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { forceCenter, forceCollide, forceLink, forceManyBody, forceSimulation, type SimulationNodeDatum } from 'd3-force';
import type { Focus, GNode } from '@void-atlas/core';
import { neighbourhood } from '@void-atlas/core';
import { html } from '../ui.ts';
import { ask, focus, focusLabel, need, ranked, S, setFocus, view } from '../state.ts';

const KIND: Record<string, { color: string; label: string; r: number }> = {
  element: { color: 'var(--el)', label: 'Element', r: 15 },
  material: { color: 'var(--comp)', label: 'Compound', r: 12 },
  phase: { color: 'var(--meas)', label: 'Competing or stable phase', r: 10 },
  system: { color: 'var(--hypo)', label: 'Chemical system', r: 13 },
  need: { color: 'var(--focus)', label: 'Search by need', r: 13 },
  standard: { color: 'var(--soft)', label: 'Standard', r: 11 },
  use: { color: 'var(--soft)', label: 'Use profile', r: 11 },
  control: { color: 'var(--stop)', label: 'Chinese export control', r: 12 },
  country: { color: 'var(--warn)', label: 'Supplier country', r: 11 },
  list: { color: 'var(--warn)', label: 'List', r: 11 }
};

function toFocus(n: GNode): Focus | null {
  switch (n.kind) {
    case 'element': return n.id.startsWith('m:') ? { kind: 'material', id: Number(n.ref) } : { kind: 'element', sym: String(n.ref) };
    case 'material': return typeof n.ref === 'number' ? { kind: 'material', id: n.ref } : { kind: 'formula', f: String(n.ref) };
    case 'phase': return { kind: 'formula', f: String(n.ref) };
    case 'system': return { kind: 'system', key: String(n.ref) };
    case 'need': return { kind: 'need', id: String(n.ref) };
    case 'standard': return { kind: 'standard', id: String(n.ref) };
    case 'country': return { kind: 'country', name: String(n.ref) };
    case 'control': return { kind: 'control', ins: String(n.ref) };
    default: return null;
  }
}

type SimNode = GNode & SimulationNodeDatum;

export function GraphView() {
  const f = focus.value;
  const svgRef = useRef<SVGSVGElement>(null);
  const [size, setSize] = useState({ w: 600, h: 500 });
  const [, setFrame] = useState(0);
  const g = useMemo(() => (f ? neighbourhood(S, f, { limit: 42, ranked: f.kind === 'need' ? ranked.value.slice(0, 14).map(r => r.m) : undefined }) : null), [f, f?.kind === 'need' ? ranked.value : null]);
  const sim = useRef<{ nodes: SimNode[]; links: any[] } | null>(null);

  useEffect(() => {
    const el = svgRef.current?.parentElement;
    if (!el) return;
    const ro = new ResizeObserver(() => setSize({ w: el.clientWidth, h: el.clientHeight }));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  useEffect(() => {
    if (!g || !g.nodes.length) { sim.current = null; return; }
    const nodes: SimNode[] = g.nodes.map(n => ({ ...n }));
    const focusNode = nodes.find(n => n.id === g.focus) ?? nodes[0];
    focusNode.fx = 0; focusNode.fy = 0;
    const links = g.links.map(l => ({ ...l }));
    const s = forceSimulation(nodes)
      .force('link', forceLink(links).id((d: any) => d.id).distance((l: any) => (l.source.id === g.focus || l.target.id === g.focus ? 120 : 70)).strength(0.6))
      .force('charge', forceManyBody().strength(-260))
      .force('collide', forceCollide(28))
      .force('center', forceCenter(0, 0).strength(0.02))
      .alpha(1).alphaDecay(0.04);
    sim.current = { nodes, links };
    let frames = 0;
    s.on('tick', () => { frames++; if (frames % 2 === 0) setFrame(frames); });
    s.on('end', () => setFrame(-1));
    return () => { s.stop(); };
  }, [g]);

  if (!f) return html`<div class="empty"><h2>Pick something to see its neighbourhood</h2><p>Click a point on the map, search for a formula, element or system (such as Er-F), or choose a result.</p></div>`;
  if (!g || !g.nodes.length || !sim.current) return html`<div class="empty"><p>No neighbourhood for ${focusLabel(f)}.</p></div>`;
  const { nodes, links } = sim.current;
  const xs = nodes.map(n => n.x ?? 0), ys = nodes.map(n => n.y ?? 0);
  const pad = 60;
  const minX = Math.min(...xs) - pad, maxX = Math.max(...xs) + pad, minY = Math.min(...ys) - pad, maxY = Math.max(...ys) + pad;
  const vb = `${minX} ${minY} ${Math.max(200, maxX - minX)} ${Math.max(200, maxY - minY)}`;
  const kinds = [...new Set(nodes.map(n => (n.id.startsWith('el:') ? 'element' : n.kind)))];
  return html`<div class="svgview">
    <svg ref=${svgRef} viewBox=${vb} preserveAspectRatio="xMidYMid meet" role="img" aria-label=${`Neighbourhood of ${focusLabel(f)}`} width=${size.w} height=${size.h}>
      ${links.map((l: any) => html`<g>
        <line x1=${l.source.x} y1=${l.source.y} x2=${l.target.x} y2=${l.target.y} stroke="var(--line)" stroke-width=${1.5}/>
        ${l.label ? html`<text x=${(l.source.x + l.target.x) / 2} y=${(l.source.y + l.target.y) / 2} font-size="10" text-anchor="middle" style="fill:var(--faint)">${l.label}</text>` : ''}
      </g>`)}
      ${nodes.map(n => {
        const k = KIND[n.id.startsWith('el:') ? 'element' : n.kind] ?? KIND.material;
        const isF = n.id === g.focus;
        const r = isF ? k.r + 6 : k.r;
        const fc = toFocus(n);
        return html`<g class="node" transform=${`translate(${n.x ?? 0},${n.y ?? 0})`} tabindex="0" role="button" aria-label=${`${k.label}: ${n.label}`}
          onClick=${() => fc && setFocus(fc)} onKeyDown=${(e: KeyboardEvent) => { if (e.key === 'Enter' && fc) setFocus(fc); }}>
          <title>${k.label}: ${n.label}${n.note ? ` (${n.note})` : ''}</title>
          <circle r=${r} fill=${k.color} fill-opacity=${isF ? 1 : 0.85} stroke="var(--bg)" stroke-width="2"/>
          <text y=${r + 13} text-anchor="middle" font-size=${isF ? 14 : 11} font-weight=${isF ? 800 : 600}>${n.label.length > 26 ? n.label.slice(0, 25) + '…' : n.label}</text>
        </g>`;
      })}
    </svg>
    <div class="legend">${kinds.map(k => html`<span><i class="dot" style=${`background:${KIND[k]?.color}`}></i>${KIND[k]?.label}</span>`)}
      <span class="faint">Click any node to move the focus there.</span></div>
    <div class="maptools"><button class="small" onClick=${() => ask(`What connects the things around ${focusLabel(f)}?`)}>Ask about this neighbourhood</button>
      ${f.kind === 'need' ? html`<span class="chip">Top results of “${need.value.name}”</span>` : ''}
      ${f.kind === 'material' || f.kind === 'formula' ? html`<button class="small" onClick=${() => { view.value = 'dossier'; }}>Open the dossier</button>` : ''}</div>
  </div>`;
}
