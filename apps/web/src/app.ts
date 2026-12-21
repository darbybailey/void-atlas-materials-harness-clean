/** The desk's layout: top bar with search, the need panel, the views, and the inspector. */
import { useEffect, useMemo, useState } from 'preact/hooks';
import { NEEDS, standardName } from '@void-atlas/core';
import { html } from './ui.ts';
import { backend, focus, focusLabel, focusQuery, inspOpen, need, S, setFocus, sideOpen, tick, toast, view, VIEWS, type View } from './state.ts';
import { Side } from './views/side.ts';
import { Inspector } from './views/inspector.ts';
import { MapView } from './views/map.ts';
import { GraphView } from './views/graph.ts';
import { SystemView } from './views/system.ts';
import { MatrixView } from './views/matrix.ts';
import { TableView } from './views/table.ts';
import { DossierView } from './views/dossier.ts';
import { SavedView } from './views/saved.ts';
import { AccountView } from './views/account.ts';
import { AboutView } from './views/about.ts';

interface Sug { label: string; sub: string; go: () => void; }

function suggestions(q: string): Sug[] {
  const t = q.trim();
  if (!t) return [];
  const out: Sug[] = [];
  const lower = t.toLowerCase();
  for (const e of S.elements) if (e.sym.toLowerCase() === lower || e.name.toLowerCase().startsWith(lower)) out.push({ label: `${e.name} (${e.sym})`, sub: 'element', go: () => setFocus({ kind: 'element', sym: e.sym }) });
  if (/^[A-Z][a-z]?(-[A-Z][a-z]?)+$/.test(t) && t.split('-').every(x => S.bySym.has(x))) { const key = t.split('-').sort().join('-'); out.push({ label: key, sub: 'chemical system', go: () => setFocus({ kind: 'system', key }) }); }
  const m = /^[A-Z]/.test(t) ? S.materialFor(t) : null;
  if (m && m.nel > 1) out.push({ label: m.f, sub: m.kind === 'user' ? 'typed formula: validate it' : m.kind, go: () => setFocus(m.id >= 0 ? { kind: 'material', id: m.id } : { kind: 'formula', f: t }) });
  if (/^[A-Z]/.test(t)) {
    let n = 0;
    for (const id of [...S.knownIds, ...S.candidateIds]) {
      const f = S.formulaOf(id);
      if (f.startsWith(t) && f !== m?.f) { out.push({ label: f, sub: S.kindOf(id), go: () => setFocus({ kind: 'material', id }) }); if (++n >= 8) break; }
    }
  }
  for (const nd of NEEDS) if (nd.id !== 'custom' && (nd.name.toLowerCase().includes(lower) || nd.short.toLowerCase().includes(lower))) out.push({ label: nd.name, sub: 'search by need', go: () => setFocus({ kind: 'need', id: nd.id }) });
  for (const s of S.standards?.standards ?? []) if (`${s.org} ${s.designation} ${s.title}`.toLowerCase().includes(lower)) out.push({ label: standardName(s), sub: s.title, go: () => setFocus({ kind: 'standard', id: s.id }) });
  return out.slice(0, 14);
}

function Search() {
  const [q, setQ] = useState('');
  const [open, setOpen] = useState(false);
  const [sel, setSel] = useState(0);
  const sugs = useMemo(() => suggestions(q), [q]);
  const go = (s?: Sug) => { if (s) s.go(); else if (!focusQuery(q)) return; setQ(''); setOpen(false); };
  return html`<div class="search">
    <label for="desk-search" style="position:absolute;left:-9999px">Search elements, formulas, systems, needs and standards</label>
    <input id="desk-search" role="combobox" aria-expanded=${open && sugs.length > 0} aria-controls="desk-sugg" autocomplete="off" placeholder="Element, formula (any, e.g. LiMgN), system (Er-F), need or standard"
      value=${q} onInput=${(e: any) => { setQ(e.currentTarget.value); setOpen(true); setSel(0); }}
      onKeyDown=${(e: KeyboardEvent) => { if (e.key === 'ArrowDown') { setSel(Math.min(sel + 1, sugs.length - 1)); e.preventDefault(); } else if (e.key === 'ArrowUp') { setSel(Math.max(sel - 1, 0)); e.preventDefault(); } else if (e.key === 'Enter') { go(sugs[sel]); } else if (e.key === 'Escape') setOpen(false); }}
      onBlur=${() => setTimeout(() => setOpen(false), 150)} onFocus=${() => setOpen(true)}/>
    ${open && sugs.length ? html`<div class="suggest" id="desk-sugg" role="listbox">${sugs.map((s, i) => html`<button role="option" aria-selected=${i === sel} class=${i === sel ? 'on' : ''} onMouseDown=${(e: Event) => { e.preventDefault(); go(s); }}><b>${s.label}</b><span class="faint small">${s.sub}</span></button>`)}</div>` : ''}
  </div>`;
}

function Current() {
  switch (view.value) {
    case 'map': return html`<${MapView}/>`;
    case 'graph': return html`<${GraphView}/>`;
    case 'system': return html`<${SystemView}/>`;
    case 'matrix': return html`<${MatrixView}/>`;
    case 'table': return html`<${TableView}/>`;
    case 'dossier': return html`<${DossierView}/>`;
    case 'saved': return html`<${SavedView}/>`;
    case 'account': return html`<${AccountView}/>`;
    case 'about': return html`<${AboutView}/>`;
  }
}

export function App() {
  void tick.value;
  useEffect(() => {
    const fromHash = () => { const h = location.hash.slice(1) as View; if (VIEWS.some(v => v.id === h)) view.value = h; };
    fromHash();
    addEventListener('hashchange', fromHash);
    return () => removeEventListener('hashchange', fromHash);
  }, []);
  useEffect(() => { const h = '#' + view.value; if (location.hash !== h) history.replaceState(null, '', h); }, [view.value]);
  const b = backend.value;
  const u = b?.user();
  const f = focus.value;
  useEffect(() => { document.querySelector('.insp')?.scrollTo({ top: 0 }); }, [f]);
  return html`<div class="app">
    <header class="top">
      <button class="small mobile-nav" onClick=${() => { sideOpen.value = true; }} aria-label="Open the search panel">Search by need</button>
      <h1>Void Atlas desk</h1>
      <${Search}/>
      <span class="chip" title="Current search">${need.value.name}</span>
      ${f ? html`<button class="chip" onClick=${() => { inspOpen.value = true; }} title="Open the inspector">Focus: ${focusLabel(f)}</button>` : ''}
      <button class="chip" onClick=${() => { view.value = 'account'; }}>${b?.kind === 'hosted' ? (u ? `${u.name || u.email} · ${b.credits()?.balance ?? 0} credits` : 'Sign in') : b?.kind === 'artifact' ? 'In Claude' : 'Local copy'}</button>
    </header>
    <div class="main">
      <aside class=${'side' + (sideOpen.value ? ' open' : '')} aria-label="Search by need">${html`<${Side}/>`}</aside>
      <main class="center">
        <nav class="tabs" aria-label="Views">${VIEWS.map(v => html`<button class=${view.value === v.id ? 'on' : ''} aria-current=${view.value === v.id ? 'page' : undefined} onClick=${() => { view.value = v.id; }}>${v.label}</button>`)}</nav>
        <div class="view"><${Current}/></div>
      </main>
      <aside class=${'insp' + (inspOpen.value ? ' open' : '')} aria-label="Inspector and questions">
        <div class="row close" style="justify-content:flex-end"><button class="small ghost" onClick=${() => { inspOpen.value = false; }}>Close</button></div>
        <${Inspector}/>
      </aside>
    </div>
    ${sideOpen.value || inspOpen.value ? html`<div class="scrim" onClick=${() => { sideOpen.value = false; inspOpen.value = false; }}></div>` : ''}
    ${toast.value ? html`<div class="toast" role="status">${toast.value}</div>` : ''}
  </div>`;
}
