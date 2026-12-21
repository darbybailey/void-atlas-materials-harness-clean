/** The right-hand inspector: what is in focus, quick facts, actions, and the ask panel. */
import { useEffect, useRef, useState } from 'preact/hooks';
import type { Focus } from '@void-atlas/core';
import { askContext, ASK_TOOLS, buildDossier, evidenceOf, flagsOf, hullDistance, instrumentName, needBlurb, needById, needCaveat, quickAnswer, runTool, standardName, suggestedQuestions, supplyLines } from '@void-atlas/core';
import { AskError, type Turn } from '../backend.ts';
import { Dot, evKey, fmt, fmtSigned, html, Prose, Status } from '../ui.ts';
import { addToShortlist, askSeed, backend, filters, focus, focusLabel, focusMaterial, inspOpen, needId, needParams, S, setFocus, tick, view } from '../state.ts';

interface Msg { role: 'user' | 'desk' | 'claude' | 'error'; text: string; title?: string; bullets?: string[]; tools?: string[]; at: string; pending?: boolean; credits?: number; }

function FocusCard() {
  const f = focus.value;
  if (!f) return html`<div class="card"><h2>Nothing in focus</h2><p class="muted small" style="margin:0">Click a point on the map, a result, or search for an element, a formula or a system such as Er-F. Then ask about it below.</p></div>`;
  const m = focusMaterial();
  if (m && f.kind !== 'element') {
    const d = buildDossier(S, m, { needId: needId.value, params: needParams.value });
    const h = hullDistance(m);
    const ev = evidenceOf(m);
    const fl = flagsOf(m, S.meta?.calibration).filter(x => x.level !== 'info').slice(0, 3);
    return html`<div class="card">
      <div class="focus-title"><h2>${m.f}</h2><span class="chip"><${Dot} ev=${evKey(ev)}/>${ev}</span></div>
      <div class=${'verdict ' + d.verdict.level}>${d.verdict.title}</div>
      <dl class="kv">
        <dt>Hull distance</dt><dd>${h.value == null ? 'unknown' : `${fmtSigned(h.value)} eV/atom (${h.basis === 'dft-oqmd' ? 'DFT, OQMD' : h.basis === 'aflow' ? 'DFT, AFLOW' : h.basis === 'model-rebuilt' ? 'model estimate' : h.basis})`}</dd>
        ${m.rho != null ? html`<dt>Density</dt><dd>${fmt(m.rho)} g/cm³</dd>` : ''}
        ${m.E != null ? html`<dt>Young's modulus</dt><dd>${fmt(m.E)} GPa</dd>` : ''}
        ${m.gapX != null ? html`<dt>Band gap</dt><dd>${fmt(m.gapX)} eV, measured</dd>` : m.gap != null ? html`<dt>Band gap (PBE)</dt><dd>${fmt(m.gap)} eV</dd>` : ''}
        ${m.cost != null ? html`<dt>Raw materials</dt><dd>$${fmt(m.cost)}/kg</dd>` : ''}
      </dl>
      ${fl.length ? html`<ul class="checks">${fl.map(x => html`<li><${Status} s=${x.level === 'block' ? 'fail' : 'warn'}/><span class="small">${x.text}</span></li>`)}</ul>` : ''}
      <div class="row">
        <button class="small primary" onClick=${() => { view.value = 'dossier'; inspOpen.value = false; }}>Open the dossier</button>
        <button class="small" onClick=${() => { view.value = 'graph'; }}>Neighbourhood</button>
        ${m.nel > 1 ? html`<button class="small" onClick=${() => { if (m.nel <= 3) setFocus({ kind: 'system', key: m.system }); view.value = 'system'; }}>System</button>` : ''}
        <button class="small" onClick=${() => addToShortlist(m.f)}>Add to set</button>
      </div></div>`;
  }
  if (f.kind === 'element') {
    const e = S.bySym.get(f.sym)!;
    const sup = supplyLines(S.materialFor(f.sym)!, S)[0];
    return html`<div class="card">
      <div class="focus-title"><h2>${e.name}</h2><span class="chip">${e.sym} · Z ${e.Z}</span></div>
      <dl class="kv"><dt>US production</dt><dd>${sup.usText}</dd><dt>Price</dt><dd>${sup.priceText}</dd>
        <dt>Compounds here</dt><dd>${(S.knownCount.get(e.sym) ?? 0).toLocaleString()} known, ${(S.candidateCount.get(e.sym) ?? 0).toLocaleString()} candidates</dd>
        ${e.ox ? html`<dt>Oxidation states</dt><dd>${e.ox.ox.map(x => (x > 0 ? '+' : '') + x).join(', ')}${e.ox.dom != null ? ` (mostly ${e.ox.dom > 0 ? '+' : ''}${e.ox.dom})` : ''}</dd>` : ''}</dl>
      ${sup.critical ? html`<div class="small"><span class="st warn">US critical mineral</span> on the 2025 list.</div>` : ''}
      ${sup.controls.filter(c => c.st !== 'licence').map(c => html`<div class="small"><button class="pill" onClick=${() => setFocus({ kind: 'control', ins: instrumentName(c.ins) })}>${instrumentName(c.ins)}</button> ${c.text}</div>`)}
      <div class="row"><button class="small" onClick=${() => { view.value = 'graph'; }}>Neighbourhood</button><button class="small" onClick=${() => { view.value = 'system'; }}>Its binary systems</button></div></div>`;
  }
  if (f.kind === 'system') {
    const s = S.systems.get(f.key);
    return html`<div class="card"><div class="focus-title"><h2>${f.key}</h2><span class="chip">chemical system</span></div>
      <dl class="kv"><dt>Known compounds</dt><dd>${s?.known.length ?? 0}</dd><dt>Candidates</dt><dd>${s?.candidates.length ?? 0}</dd><dt>On the DFT hull</dt><dd>${S.stableIn(f.key.split('-')).length}</dd></dl>
      ${s?.missingPhases?.length ? html`<p class="small muted" style="margin:0">The finder's original reference list lacked ${s.missingPhases.join(', ')} here; hull distances use the rebuilt list.</p>` : ''}
      <div class="row"><button class="small primary" onClick=${() => { view.value = 'system'; }}>Phase diagram</button><button class="small" onClick=${() => { view.value = 'matrix'; }}>Matrix</button><button class="small" onClick=${() => { view.value = 'graph'; }}>Neighbourhood</button></div></div>`;
  }
  if (f.kind === 'need') { const n = needById(f.id); return n ? html`<div class="card"><h2>${n.name}</h2><p class="small" style="margin:0">${needBlurb(n, S)}</p><p class="caveat">${needCaveat(n, S)}</p></div>` : ''; }
  if (f.kind === 'standard') {
    const s = S.standards?.standards.find(x => x.id === f.id);
    return s ? html`<div class="card"><h2>${standardName(s)}</h2><p style="margin:0;font-weight:700">${s.title}</p><p class="small" style="margin:0">${s.scope}</p><p class="small faint" style="margin:0">Checked ${s.checked} · ${s.access === 'free' ? 'free' : 'sold by the publisher'} · <a href=${s.url} target="_blank" rel="noopener noreferrer">publisher page</a></p></div>` : '';
  }
  if (f.kind === 'control') {
    const els = S.elements.filter(e => (e.src?.cn?.items ?? []).some(it => instrumentName(it.ins) === f.ins));
    const it = els[0]?.src.cn.items.find(x => instrumentName(x.ins) === f.ins);
    return html`<div class="card"><h2>${f.ins}</h2><p class="small" style="margin:0">${it?.scope}</p><p class="small" style="margin:0">${it?.state}</p>
      <div class="pills">${els.map(e => html`<button class="pill" onClick=${() => setFocus({ kind: 'element', sym: e.sym })}>${e.sym}</button>`)}</div></div>`;
  }
  if (f.kind === 'country') {
    const els = S.elements.filter(e => (e.src?.imp ?? []).some(([c]) => c === f.name));
    return html`<div class="card"><h2>${f.name}</h2><p class="small" style="margin:0">A main US import source for ${els.length} elements (USGS import shares).</p>
      <div class="pills">${els.map(e => html`<button class="pill" onClick=${() => setFocus({ kind: 'element', sym: e.sym })}>${e.sym} ${Math.round((e.src.imp.find(([c]) => c === f.name)?.[1]) ?? 0)}%</button>`)}</div></div>`;
  }
  return '';
}

export function AskPanel() {
  const [msgs, setMsgs] = useState<Msg[]>([]);
  const [q, setQ] = useState('');
  const [busy, setBusy] = useState(false);
  const ctl = useRef<AbortController | null>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const b = backend.value;
  void tick.value;
  const f = focus.value;
  const state = { needId: needId.value, params: needParams.value, filters: filters.value };
  const now = () => new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  const push = (m: Msg) => setMsgs(prev => [...prev, m]);

  useEffect(() => { listRef.current?.lastElementChild?.scrollIntoView({ block: 'nearest' }); }, [msgs.length]);
  useEffect(() => { const s = askSeed.value; if (s) { void submit(s.q); askSeed.value = null; } }, [askSeed.value]);

  async function askClaude(question: string, where: Focus | null) {
    if (!b?.canAsk()) { push({ role: 'error', text: b?.askNote() ?? 'Claude is not connected.', at: now() }); return; }
    const history: Turn[] = msgs.filter(m => m.role === 'user' || m.role === 'claude').map(m => ({ role: m.role === 'user' ? 'user' : 'assistant', text: m.text }));
    const tools = ASK_TOOLS.map(t => ({ name: t.name, description: t.description, inputSchema: t.inputSchema, execute: (input: any) => runTool(S, t.name, input, state) }));
    const ac = new AbortController();
    ctl.current = ac;
    setBusy(true);
    const idx = { v: -1 };
    setMsgs(prev => { idx.v = prev.length; return [...prev, { role: 'claude', text: 'Thinking…', at: now(), pending: true }]; });
    const update = (patch: Partial<Msg>) => setMsgs(prev => prev.map((m, i) => (i === idx.v ? { ...m, ...patch } : m)));
    try {
      const out = await b.ask(question, askContext(S, where, state), history, tools, t => update({ text: t, pending: true }), ac.signal);
      update({ text: out.text, tools: out.tools, pending: false, credits: out.credits });
    } catch (e) {
      const err = e as AskError;
      const copy: Record<string, string> = {
        not_granted: 'Claude was not allowed for this page. You can allow it from the artifact menu and ask again.',
        rate_limited: 'Too many questions for now, or your usage limit was reached. Try again later.',
        cancelled: 'Stopped.', no_credits: 'Not enough credits. Open Account to add more.', session_expired: 'Please sign in again.',
        refused: 'Claude declined this question. Try asking it differently.'
      };
      update({ role: err.code === 'cancelled' && err.partial ? 'claude' : 'error', text: err.partial ? `${err.partial}\n\n(${copy[err.code] ?? err.message})` : copy[err.code] ?? err.message, pending: false });
    } finally { setBusy(false); ctl.current = null; }
  }

  async function submit(text: string) {
    const question = text.trim();
    if (!question || busy) return;
    setQ('');
    push({ role: 'user', text: question, at: now() });
    const qa = quickAnswer(S, question, f, state);
    if (qa) push({ role: 'desk', title: qa.title, text: qa.text, bullets: qa.bullets, at: now() });
    else await askClaude(question, f);
  }

  const sugg = suggestedQuestions(S, f);
  return html`<div class="ask card">
    <div class="row" style="justify-content:space-between"><h3>Ask${f ? ` about ${focusLabel(f)}` : ''}</h3>${msgs.length ? html`<button class="small ghost" onClick=${() => setMsgs([])}>Clear</button>` : ''}</div>
    <div class="sugg">${sugg.map(s => html`<button onClick=${() => submit(s)}>${s}</button>`)}</div>
    <div class="msgs" ref=${listRef} aria-live="polite">${msgs.map((m, i) => html`<div class=${'msg ' + (m.role === 'user' ? 'q' : '')}>
      <span class="who">${m.role === 'user' ? 'You' : m.role === 'desk' ? 'From the desk’s data (free, instant)' : m.role === 'claude' ? 'Claude' : 'Note'} · ${m.at}${m.credits ? ` · ${m.credits} credits` : ''}</span>
      ${m.title ? html`<b>${m.title}</b>` : ''}
      ${m.role === 'user' ? m.text : html`<${Prose} text=${m.text}/>`}
      ${m.bullets?.length ? html`<ul>${m.bullets.map(x => html`<li>${x}</li>`)}</ul>` : ''}
      ${m.tools?.length ? html`<div class="tool-trace">Looked up: ${[...new Set(m.tools)].join(', ')}</div>` : ''}
      ${m.role === 'desk' && i === msgs.length - 1 && b?.canAsk() ? html`<button class="small" style="margin-top:4px" onClick=${() => askClaude(msgs[i - 1]?.text ?? '', f)}>Ask Claude for a fuller answer</button>` : ''}
    </div>`)}</div>
    <form onSubmit=${(e: Event) => { e.preventDefault(); void submit(q); }}>
      <label for="ask-input" class="small" style="position:absolute;left:-9999px">Your question</label>
      <input id="ask-input" placeholder=${f ? `Ask about ${focusLabel(f)}…` : 'Ask anything about the data…'} value=${q} onInput=${(e: any) => setQ(e.currentTarget.value)} />
      ${busy ? html`<button type="button" onClick=${() => ctl.current?.abort()}>Stop</button>` : html`<button type="submit" class="primary">Ask</button>`}
    </form>
    <p class="faint small" style="margin:0">${b?.askNote() ?? ''} Claude can be wrong; numbers come from the desk's tools, and each answer says what it looked up.</p>
  </div>`;
}

export function Inspector() {
  return html`<${FocusCard}/><${AskPanel}/>`;
}
