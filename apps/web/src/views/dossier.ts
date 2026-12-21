/** The validation dossier for the compound in focus: checks, properties, steps with standards, requirements, supply. */
import { useMemo, useState } from 'preact/hooks';
import type { Dossier } from '@void-atlas/core';
import { buildDossier, dossierMarkdown, NEED_USES, STAGE_TEXT, standardName } from '@void-atlas/core';
import { fmt, fmtSigned, html, Status } from '../ui.ts';
import { addToShortlist, ask, backend, focusMaterial, need, needParams, S, say, setFocus, view } from '../state.ts';

function Std({ s }: { s: Dossier['steps'][number]['standards'][number] }) {
  return html`<div class="std"><b>${standardName(s)}</b> ${s.title}${s.access === 'free' ? html` <span class="chip">free</span>` : ''}
    <div class="faint small">${s.scope} Checked ${s.checked}. <a href=${s.url} target="_blank" rel="noopener noreferrer">Publisher page</a></div></div>`;
}

export function DossierView() {
  const m = focusMaterial();
  const allUses = S.standards?.uses ?? [];
  const [uses, setUses] = useState<string[] | null>(null);
  const useIds = uses ?? NEED_USES[need.value.id] ?? [];
  const d = useMemo(() => (m ? buildDossier(S, m, { needId: need.value.id, params: needParams.value, uses: useIds, date: new Date().toLocaleDateString('en-CA') }) : null), [m, need.value.id, needParams.value, useIds.join(',')]);
  if (!m || !d) return html`<div class="empty"><h2>Pick a compound to validate</h2><p>Type any formula in the search box (it does not have to be in the data), or click a point or a result.</p></div>`;
  const b = backend.value;
  const md = () => dossierMarkdown(d);
  const save = async (kind: 'md' | 'json') => {
    const name = `${d.formula}-dossier.${kind}`;
    const ok = await b?.download(name, kind === 'md' ? md() : JSON.stringify(d, null, 1));
    say(ok ? `Saved ${name}` : 'The download was not saved.');
  };
  const copy = async () => { try { await navigator.clipboard.writeText(md()); say('Dossier copied as Markdown'); } catch { say('Copy was refused by the browser.'); } };
  const stages = ['compute', 'identify', 'measure', 'qualify'] as const;
  return html`<div class="view scrolly" style="position:absolute;inset:0"><article class="dossier">
    <header class="row" style="justify-content:space-between;align-items:flex-start">
      <div><h2 style="font-size:34px">${d.formula}</h2><p class="muted" style="margin:6px 0 0">${d.evidenceText} ${d.classText.charAt(0).toUpperCase() + d.classText.slice(1)}. System ${d.system}.</p></div>
      <div class="row">
        <button class="small" onClick=${copy}>Copy as Markdown</button>
        ${b?.canDownload() ? html`<button class="small" onClick=${() => save('md')}>Download .md</button><button class="small" onClick=${() => save('json')}>Download .json</button>` : ''}
        <button class="small" onClick=${() => addToShortlist(d.formula)}>Add to the working set</button>
      </div>
    </header>

    <div class=${'verdict ' + d.verdict.level}><div style="font-size:20px">${d.verdict.title}</div><div style="font-weight:500">${d.verdict.text}</div></div>

    <section><div class="row" style="justify-content:space-between"><h3>Instant checks</h3><button class="small ghost" onClick=${() => ask(`Explain the checks for ${d.formula} and what would change the verdict.`)}>Ask about these</button></div>
      <ul class="checks">${d.checks.map(c => html`<li><${Status} s=${c.status}/><span><b>${c.title}.</b> ${c.text}</span></li>`)}</ul></section>

    ${d.properties.length ? html`<section><h3>Properties</h3><div class="scroll"><table>
      <thead><tr><th>Property</th><th class="num">Value</th><th class="num">90% range</th><th>Basis</th></tr></thead>
      <tbody>${d.properties.map(p => html`<tr><td>${p.label}</td><td class="num">${fmt(p.value)} ${p.unit}</td><td class="num">${p.low != null && p.high != null ? `${fmt(p.low)} to ${fmt(p.high)}` : ''}</td><td class="small muted">${p.basis}</td></tr>`)}</tbody>
    </table></div></section>` : ''}

    ${d.competing.length ? html`<section><h3>Competing phases</h3><p class="muted small" style="margin:0">${d.competingNote} Look for these in the X-ray pattern of any sample.</p>
      <div class="pills">${d.competing.map(c => html`<button class="pill" onClick=${() => setFocus({ kind: 'formula', f: c.f })}>${c.f} ${c.pct}%${c.ef != null ? ` · ${fmtSigned(c.ef)} eV/atom` : ''}</button>`)}</div>
      <button class="small" style="width:fit-content" onClick=${() => { setFocus({ kind: 'system', key: d.system }); view.value = 'system'; }}>Show the phase diagram</button></section>` : ''}

    <section><div class="row" style="justify-content:space-between"><h3>Steps from formula to qualified material</h3><button class="small ghost" onClick=${() => ask(`Which of these validation steps for ${d.formula} matter most, and in what order?`)}>Ask about the steps</button></div>
      <div class="steps">${stages.map(st => { const ss = d.steps.filter(s => s.stage === st); return ss.length ? html`<div class="stage"><h3>${STAGE_TEXT[st]}</h3><div class="steps">${ss.map(s => html`<div class="step"><b>${s.title}</b><span class="small">${s.text}</span>${s.standards.map(x => html`<${Std} s=${x}/>`)}</div>`)}</div></div>` : ''; })}</div></section>

    <section><h3>Requirements for a use</h3>
      <div class="pills">${allUses.map(u => html`<button class=${'pill' + (useIds.includes(u.id) ? ' on' : '')} aria-pressed=${useIds.includes(u.id)} onClick=${() => setUses(useIds.includes(u.id) ? useIds.filter(x => x !== u.id) : [...useIds, u.id])}>${u.title}</button>`)}</div>
      ${d.uses.map(u => html`<div class="card"><h3>${u.title}</h3><p class="small muted" style="margin:0">${u.text}</p>
        ${u.items.map(r => html`<div class="step"><b>${r.text}</b>${r.limit ? html`<span class="small">${r.limit}</span>` : ''}${r.standards.map(x => html`<${Std} s=${x}/>`)}</div>`)}</div>`)}
      ${!d.uses.length ? html`<p class="muted small" style="margin:0">Choose a use above to list its industry-standard requirements.</p>` : ''}</section>

    <section><div class="row" style="justify-content:space-between"><h3>Supply</h3><button class="small ghost" onClick=${() => ask(`What are the supply risks for ${d.formula}, and what could substitute for the riskiest element?`)}>Ask about supply</button></div>
      ${d.supply.map(s => html`<div class="card" style="padding:8px 10px">
        <div class="row"><b>${s.name} (${s.sym})</b>${s.critical ? html`<span class="st warn">US critical mineral</span>` : ''}${s.controls.some(c => c.st !== 'licence') ? html`<span class="st fail">Chinese export control</span>` : ''}</div>
        <div class="small">US production: ${s.usText}. ${s.priceText}.${s.imports.length ? ` Main US import sources: ${s.imports.map(([c, v]) => `${c} ${Math.round(v)}%`).join(', ')}.` : ''}</div>
        ${s.controls.map(c => html`<div class=${'small ' + (c.expired ? 'warn' : 'muted')}>${c.ins}: ${c.text}</div>`)}</div>`)}</section>

    <p class="faint small">${d.dataNote} ${d.provenance.join(' ')} Generated ${d.generated}. Standards are cited by designation and title only; their texts are sold by the publishers.</p>
  </article></div>`;
}
