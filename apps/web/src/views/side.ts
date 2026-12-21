/** The left panel: searches by need, their settings and filters, the top results, and the working set. */
import { useState } from 'preact/hooks';
import { DEFAULT_FILTERS, DEFAULT_WEIGHTS, evidenceOf, needBlurb, NEEDS } from '@void-atlas/core';
import type { Filters, Weights } from '@void-atlas/core';
import { Dot, evKey, fmt, html } from '../ui.ts';
import { addToShortlist, backend, candidatesReady, filters, focus, need, needId, needParams, params, ranked, S, say, setFocus, shortlist, sideOpen, view, weights } from '../state.ts';
import { newId } from '../backend.ts';

/** `candidates`: the filter only matters for candidates, so it is hidden when the data has none (the open example). */
const FILTERS: { k: keyof Filters; label: string; title: string; candidates?: boolean }[] = [
  { k: 'fluids', label: 'No gases or liquids', title: 'Hide elements that are gases or liquids at room temperature, such as hydrogen and mercury' },
  { k: 'radioactive', label: 'No radioactive', title: 'Hide compounds with a radioactive element' },
  { k: 'toxic', label: 'No very toxic', title: 'Hide compounds with a toxic element' },
  { k: 'reactive', label: 'No reactive', title: 'Hide compounds with a reactive or pyrophoric element' },
  { k: 'critical', label: 'No critical minerals', title: 'Hide compounds with an element on the 2025 US critical minerals list' },
  { k: 'china', label: 'No China-controlled', title: 'Hide compounds whose elements are under a Chinese export control and made mostly abroad' },
  { k: 'usmade', label: 'US-made elements', title: 'Only elements processed in the US' },
  { k: 'scarce', label: 'No precious metals', title: 'Hide platinum-group metals, rhenium and gold' },
  { k: 'saltFail', label: 'Hide impossible salts', title: 'Hide compositions that cannot balance charges with fixed-valence metals' },
  { k: 'mpKnown', label: 'New only', title: 'Hide candidates the Materials Project already lists', candidates: true },
  { k: 'strict', label: 'Whole 90% range', title: 'Require the whole 90% range of an estimate to meet each rule', candidates: true }
];
const WEIGHTS: { k: keyof Weights; label: string }[] = [
  { k: 'fit', label: 'Fit to the need' }, { k: 'certainty', label: 'Certainty' }, { k: 'cost', label: 'Low price' },
  { k: 'supply', label: 'Low supply risk' }, { k: 'us', label: 'US production' }, { k: 'fewer', label: 'Fewer elements' }
];

export function Side() {
  const [more, setMore] = useState(false);
  const n = need.value;
  const res = ranked.value;
  const F = filters.value, W = weights.value;
  const f = focus.value;
  const pickNeed = (id: string) => { needId.value = id; params.value = {}; const nn = NEEDS.find(x => x.id === id); filters.value = { ...DEFAULT_FILTERS(), ...(nn?.filters ?? {}) }; setFocus({ kind: 'need', id }, false); };
  const saveSet = async () => {
    const b = backend.value;
    if (!b || !shortlist.value.length) return;
    const name = `${n.name}, ${new Date().toLocaleDateString()}`;
    try {
      await b.saveSet({ id: newId(), name, items: shortlist.value.map(x => ({ kind: 'material', ref: x })), context: { needId: n.id, params: needParams.value }, created: Date.now(), updated: Date.now() });
      say('Saved. Open Saved to rename it or add notes.');
    } catch (e) { say(e instanceof Error ? e.message : 'Could not save.'); }
  };
  return html`
    <div class="row" style="justify-content:space-between"><h3>Search by need</h3><button class="small ghost mobile-nav" onClick=${() => { sideOpen.value = false; }}>Close</button></div>
    <div class="needs" role="group" aria-label="Searches by need">${NEEDS.filter(x => x.id !== 'custom').map(x => html`<button class=${x.id === n.id ? 'on' : ''} aria-pressed=${x.id === n.id} onClick=${() => pickNeed(x.id)} title=${needBlurb(x, S)}>${x.name}</button>`)}</div>
    <p class="small muted" style="margin:0">${n.uses}</p>
    ${(n.params ?? []).map(p => html`<div class="field"><label for=${'p-' + p.id}>${p.label}${p.unit ? ` (${p.unit})` : ''}</label>
      ${p.choices ? html`<select id=${'p-' + p.id} value=${needParams.value[p.id]} onChange=${(e: any) => { params.value = { ...params.value, [p.id]: Number(e.currentTarget.value) }; }}>${p.choices.map(c => html`<option value=${c.v}>${c.label}</option>`)}</select>`
        : html`<div class="row"><input id=${'p-' + p.id} type="range" min=${p.min} max=${p.max} step=${p.step} value=${needParams.value[p.id]} style="flex:1;padding:0" onChange=${(e: any) => { params.value = { ...params.value, [p.id]: Number(e.currentTarget.value) }; }}/><span class="chip">${needParams.value[p.id]}</span></div>`}</div>`)}
    <div class="field"><label>Filters</label><div class="pills">${FILTERS.filter(x => !x.candidates || (S.meta?.stats?.candidates ?? 0) > 0).map(x => html`<button class=${'pill' + (F[x.k] ? ' on' : '')} aria-pressed=${!!F[x.k]} title=${x.title} onClick=${() => { filters.value = { ...F, [x.k]: !F[x.k] }; }}>${x.label}</button>`)}</div></div>
    <div class="field"><label for="max-el">Most elements per compound</label><select id="max-el" value=${F.maxEl} onChange=${(e: any) => { filters.value = { ...F, maxEl: Number(e.currentTarget.value) }; }}>${[1, 2, 3, 4, 5].map(k => html`<option value=${k}>${k}</option>`)}</select></div>
    <button class="small ghost" style="width:fit-content" onClick=${() => setMore(!more)} aria-expanded=${more}>${more ? 'Hide' : 'Show'} ranking weights</button>
    ${more ? html`<div class="field">${WEIGHTS.map(x => html`<label class="small" for=${'w-' + x.k}>${x.label}: ${W[x.k]}</label><input id=${'w-' + x.k} type="range" min="0" max="5" step="1" value=${W[x.k]} onChange=${(e: any) => { weights.value = { ...W, [x.k]: Number(e.currentTarget.value) }; }}/>`)}
      <button class="small" onClick=${() => { weights.value = DEFAULT_WEIGHTS(); }}>Reset weights</button></div>` : ''}
    <div class="row" style="justify-content:space-between"><h3>${res.length.toLocaleString()} matches${candidatesReady.value ? '' : ' so far'}</h3><button class="small" onClick=${() => { view.value = 'table'; sideOpen.value = false; }}>See all</button></div>
    <div class="results">${res.slice(0, 30).map((r, i) => { const m = r.m, ev = evidenceOf(m), on = f?.kind === 'material' && f.id === m.id; return html`<button class=${'res' + (on ? ' on' : '')} onClick=${() => { setFocus({ kind: 'material', id: m.id }); sideOpen.value = false; }}>
      <span class="faint small">${i + 1}</span><span><span class="f">${m.f}</span> <${Dot} ev=${evKey(ev)}/><span class="s"> ${ev}${m.cost != null ? ` · $${fmt(m.cost)}/kg` : ''}</span></span><span class="small">${r.total.toFixed(2)}</span></button>`; })}</div>
    <div class="card"><div class="row" style="justify-content:space-between"><h3>Working set (${shortlist.value.length})</h3>${shortlist.value.length ? html`<button class="small ghost" onClick=${() => { shortlist.value = []; }}>Clear</button>` : ''}</div>
      ${shortlist.value.length ? html`<div class="pills">${shortlist.value.map(x => html`<span class="chip"><button class="ghost small" style="min-height:24px;padding:0 4px" onClick=${() => { const m = S.materialFor(x); if (m) setFocus(m.id >= 0 ? { kind: 'material', id: m.id } : { kind: 'formula', f: x }); }}>${x}</button><button class="ghost small" style="min-height:24px;padding:0 4px" aria-label=${`Remove ${x}`} onClick=${() => { shortlist.value = shortlist.value.filter(y => y !== x); }}>×</button></span>`)}</div>
        <div class="row"><button class="small primary" onClick=${saveSet}>Save this set</button><button class="small" onClick=${() => { view.value = 'matrix'; }}>Compare in the matrix</button></div>`
        : html`<p class="small muted" style="margin:0">Add compounds with the + buttons or the map's menu, then save the combination.</p>`}
      ${f && (f.kind === 'material' || f.kind === 'formula') ? html`<button class="small" onClick=${() => { const m = f.kind === 'material' ? S.material(f.id) : S.materialFor(f.f); if (m) addToShortlist(m.f); }}>Add the focus</button>` : ''}
    </div>`;
}
