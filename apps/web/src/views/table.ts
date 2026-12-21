/** The ranked results of the current search, with each score part and the properties the search uses. */
import { useState } from 'preact/hooks';
import { evidenceOf, flagsOf, needBlurb, needCaveat, PROPS, propRange, resultsCsv, whyNot } from '@void-atlas/core';
import { Dot, evKey, fmt, html } from '../ui.ts';
import { addToShortlist, backend, cal, filters, focus, need, needParams, ranked, S, say, setFocus, shortlist } from '../state.ts';

export function TableView() {
  const [limit, setLimit] = useState(100);
  const [why, setWhy] = useState('');
  const [whyOut, setWhyOut] = useState('');
  const n = need.value;
  const rows = ranked.value;
  const ctx = { store: S, params: needParams.value };
  const f = focus.value;
  const onWhy = (e: Event) => {
    e.preventDefault();
    const m = S.materialFor(why.trim());
    if (!m) { setWhyOut('Could not read that formula.'); return; }
    const pos = rows.findIndex(r => S.keyOf(r.id) === m.key);
    if (pos >= 0) { setWhyOut(`${m.f} is result ${pos + 1} of ${rows.length}.`); return; }
    setWhyOut(`${m.f}: ${whyNot(m, n, ctx, filters.value, cal) ?? 'It passes every rule; it may be outside the result limit.'}`);
  };
  return html`<div class="view scrolly" style="position:absolute;inset:0;padding:12px 14px">
    <div class="row" style="justify-content:space-between;margin-bottom:8px">
      <div><h2>${n.name}: ${rows.length.toLocaleString()} matches</h2><p class="muted small" style="margin:4px 0 0">${needBlurb(n, S)}</p></div>
      <div class="row">${backend.value?.canDownload() ? html`<button class="small" onClick=${async () => { const ok = await backend.value!.download(`${n.id}-results.csv`, resultsCsv(S, rows, n, needParams.value, filters.value, cal)); say(ok ? 'Saved the results with their sources' : 'The download was not saved.'); }}>Download as CSV</button>` : ''}
      <form class="row" onSubmit=${onWhy}><label class="small" for="why-input">Why is this not here?</label>
        <input id="why-input" placeholder="Formula, e.g. WC" value=${why} onInput=${(e: any) => setWhy(e.currentTarget.value)} style="width:160px"/><button class="small" type="submit">Check</button></form></div>
    </div>
    ${whyOut ? html`<p class="notice">${whyOut}</p>` : ''}
    <p class="caveat">${needCaveat(n, S)}</p>
    <div class="scroll"><table>
      <thead><tr><th>#</th><th>Compound</th><th class="num">Score</th>${n.show.map(k => html`<th class="num">${PROPS[k].label}${PROPS[k].unit ? ` (${PROPS[k].unit})` : ''}</th>`)}<th class="num">Price ($/kg)</th><th>Flags</th><th></th></tr></thead>
      <tbody>${rows.slice(0, limit).map((r, i) => {
        const m = r.m, ev = evidenceOf(m), fl = flagsOf(m, S.meta?.calibration).filter(x => x.level !== 'info');
        const on = (f?.kind === 'material' && f.id === m.id);
        return html`<tr class=${'clickable' + (on ? ' on' : '')} onClick=${() => setFocus({ kind: 'material', id: m.id })} style=${on ? 'background:var(--panel)' : ''}>
          <td class="num">${i + 1}</td>
          <td><span class="row" style="gap:6px;flex-wrap:nowrap"><${Dot} ev=${evKey(ev)}/><b>${m.f}</b><span class="faint small">${ev}</span></span></td>
          <td class="num">${r.total.toFixed(2)}</td>
          ${n.show.map(k => { const v = PROPS[k].get(m, ctx); const rg = m.kind === 'candidate' ? propRange(m, k, ctx, cal) : null; return html`<td class="num" title=${rg && rg[0] !== rg[1] ? `90% range ${fmt(rg[0])} to ${fmt(rg[1])}` : ''}>${fmt(v)}</td>`; })}
          <td class="num">${fmt(m.cost)}</td>
          <td class="small">${fl.length ? fl.map(x => x.id.replace(/-/g, ' ')).join(', ') : ''}</td>
          <td><button class="small ghost" title="Add to the working set" aria-label=${`Add ${m.f} to the working set`} onClick=${(e: Event) => { e.stopPropagation(); addToShortlist(m.f); }}>${shortlist.value.includes(m.f) ? '✓' : '+'}</button></td>
        </tr>`;
      })}</tbody>
    </table></div>
    ${rows.length > limit ? html`<button style="margin-top:10px" onClick=${() => setLimit(limit + 200)}>Show 200 more</button>` : ''}
  </div>`;
}
