/**
 * Asking questions from any point of the desk.
 *
 * Two layers:
 *  - quickAnswer(): free, instant answers from the desk's own data for the common questions (is it stable, is it
 *    new, which tests, where does it come from, why is it not in my results, compare these).
 *  - Claude answers: a fixed system prompt, a compact context packet about the point the question was asked from,
 *    and tools that run in the page against the same data. The page decides how Claude is reached (the viewer's
 *    own Claude inside an artifact, or the hosted service with credits); the tools and prompt are the same.
 */
import type { Material } from './material.ts';
import type { Store } from './store.ts';
import type { Focus } from './hypergraph.ts';
import { instrumentName, needsMet, systemDiagram } from './hypergraph.ts';
import { buildDossier, supplyLines } from './dossier.ts';
import { calibrationText, evidenceOf, EVIDENCE_TEXT, flagsOf, fmtMeV, hullDistance, certainty } from './stability.ts';
import type { Ctx, Filters, Need } from './needs.ts';
import { DEFAULT_FILTERS, NEEDS, needById, needBlurb, needCaveat, PROPS } from './needs.ts';
import { DEFAULT_WEIGHTS, rankSet, whyNot } from './rank.ts';
import { calibration90 } from './calibration.ts';
import { compKey, systemKey } from './formula.ts';
import { standardName } from './store.ts';

export interface QuickAnswer { title: string; text: string; bullets?: string[]; followUps: string[]; }
export interface AskState { needId?: string; params?: Record<string, number>; filters?: Filters; }

const fmt = (v: number | null | undefined, sig = 3) => (v == null || !isFinite(v) ? '—' : String(+v.toPrecision(sig)));
const FORMULA_RE = /\b(?:[A-Z][a-z]?\d*(?:\.\d+)?){1,6}\b/g;

/** Formulas typed in a question that the desk can parse (single words like "I" or "As" are ignored unless the store has them as materials). */
export function formulasIn(store: Store, q: string): Material[] {
  const out: Material[] = [];
  const seen = new Set<string>();
  for (const tok of q.match(FORMULA_RE) ?? []) {
    if (tok.length < 2 && !store.bySym.has(tok)) continue;
    if (/^(I|A|An|At|In|Is|It|As|Be|No|So|He|Hi|Ha)$/.test(tok)) continue;   // ordinary words that look like elements
    const comp = store.parse(tok);
    if (!comp) continue;
    const m = store.materialFor(tok);
    if (m && !seen.has(compKey(comp))) { seen.add(compKey(comp)); out.push(m); }
  }
  return out;
}

function focusMaterial(store: Store, focus: Focus | null): Material | null {
  if (!focus) return null;
  if (focus.kind === 'material') return store.material(focus.id) ?? null;
  if (focus.kind === 'formula') return store.materialFor(focus.f);
  if (focus.kind === 'element') return store.materialFor(focus.sym);
  return null;
}

/** One-paragraph description of a material, from its data. */
export function describeMaterial(store: Store, m: Material): string {
  const h = hullDistance(m);
  const ev = EVIDENCE_TEXT[evidenceOf(m)];
  const parts = [`${m.f}: ${ev}`];
  if (h.basis === 'dft-oqmd') parts.push(`DFT puts it ${h.value! <= 0.001 ? 'on the hull' : fmtMeV(h.value!) + ' above the hull'}.`);
  else if (h.basis === 'aflow') parts.push(`AFLOW puts it ${h.value! <= 0.001 ? 'on the hull' : fmtMeV(h.value!) + ' above the hull'}.`);
  else if (h.basis === 'model-rebuilt') parts.push(`The model puts it ${h.value! <= 0 ? fmtMeV(h.value!) + ' below' : fmtMeV(h.value!) + ' above'} the hull (unconfirmed). ${calibrationText(store.meta?.calibration)}`);
  const props: string[] = [];
  if (m.rho != null) props.push(`density ${fmt(m.rho)} g/cm³`);
  if (m.E != null) props.push(`Young's modulus ${fmt(m.E)} GPa`);
  if (m.gapX != null) props.push(`measured band gap ${fmt(m.gapX)} eV`);
  else if (m.gap != null) props.push(`PBE band gap ${fmt(m.gap)} eV`);
  if (props.length) parts.push(`Estimated ${props.join(', ')}.`);
  return parts.join(' ');
}

/** Free answers from the desk's data, or null when the question needs Claude. */
export function quickAnswer(store: Store, question: string, focus: Focus | null, state: AskState = {}): QuickAnswer | null {
  const q = question.trim();
  if (!q) return null;
  const lower = q.toLowerCase();
  const named = formulasIn(store, q);
  const m = named[0] ?? focusMaterial(store, focus);
  const follow = (extra: string[] = []) => [...extra, 'Open the full dossier', 'Ask Claude for more'];

  // compare
  if (/\b(compare|vs\.?|versus|difference between)/.test(lower) && named.length >= 2) {
    const keys = ['rho', 'E', 'H', 'gapUse', 'cost', 'hull'] as const;
    const ctx: Ctx = { store, params: state.params ?? {} };
    return {
      title: `Comparing ${named.map(x => x.f).join(', ')}`,
      text: 'Values from the desk\'s data (estimates for candidates):',
      bullets: named.slice(0, 5).map(x => `${x.f} (${evidenceOf(x)}): ` + keys.map(k => { const v = PROPS[k].get(x, ctx); return `${PROPS[k].label.toLowerCase()} ${fmt(v)}${v != null && PROPS[k].unit ? ' ' + PROPS[k].unit : ''}`; }).join('; ')),
      followUps: follow()
    };
  }

  if (!m && focus?.kind === 'need') {
    const need = needById(focus.id);
    if (need && /\b(why|how|what)\b/.test(lower)) {
      return { title: need.name, text: `${needBlurb(need, store)} ${needCaveat(need, store)}`, bullets: need.changed ? [need.changed] : undefined, followUps: ['Ask Claude for more'] };
    }
  }

  if (!m) return null;

  // why is it not in my results
  if (/\bwhy\b.*\b(not|n't|isn'?t|excluded|missing|filtered|hidden)\b/.test(lower) && state.needId) {
    const need = needById(state.needId);
    if (need) {
      const params = { ...Object.fromEntries((need.params ?? []).map(p => [p.id, p.value])), ...(state.params ?? {}) };
      const r = whyNot(m, need, { store, params }, state.filters ?? DEFAULT_FILTERS(), calibration90(store.meta));
      return { title: `Why ${m.f} is not in "${need.name}"`, text: r ?? `${m.f} passes every rule and filter of this search; it is in the results.`, followUps: follow() };
    }
  }

  // stability
  if (/\b(stab|hull|decompos|metastab|energ|formation)/.test(lower)) {
    const d = buildDossier(store, m, { needId: state.needId });
    const hull = d.checks.find(c => c.id === 'hull');
    const charge = d.checks.find(c => c.id === 'charge');
    const bullets = [hull?.text, charge && charge.status !== 'info' ? charge.text : undefined].filter(Boolean) as string[];
    if (d.competing.length) bullets.push(`Competing phases (what it would decompose into): ${d.competing.map(c => `${c.f} ${c.pct}%`).join(', ')}.`);
    return { title: `Is ${m.f} stable?`, text: d.verdict.title + '. ' + d.verdict.text, bullets, followUps: follow(['Show the phase diagram']) };
  }

  // new or known
  if (/\b(new\b|novel|known|discover|been made|reported|exists? already|in the literature)/.test(lower)) {
    const d = buildDossier(store, m);
    const nov = d.checks.find(c => c.id === 'novelty');
    return { title: `Is ${m.f} new?`, text: nov?.text ?? EVIDENCE_TEXT[evidenceOf(m)], followUps: follow() };
  }

  // tests and standards
  if (/\b(test|standard|measur|validat|qualif|astm|iec\b|iso\b|certif|requirement|spec)/.test(lower)) {
    const d = buildDossier(store, m, { needId: state.needId });
    return {
      title: `How to validate ${m.f}`,
      text: 'The industry-standard path, from calculation to qualification. Standards are cited by designation; buy them from their publishers.',
      bullets: d.steps.map(s => `${s.stage}: ${s.title}${s.standards.length ? ' (' + s.standards.map(x => standardName(x)).join('; ') + ')' : ''}`),
      followUps: follow()
    };
  }

  // supply
  if (/\b(suppl|sourc|import|china|chinese|export|critical|tariff|where\b.*\b(from|come)|mine[ds]?\b|availab|domestic|us-made)/.test(lower)) {
    const lines = supplyLines(m, store);
    return {
      title: `Where the elements of ${m.f} come from`,
      text: 'US production level, critical-minerals status and Chinese export controls for each element:',
      bullets: lines.map(l => `${l.sym}: ${l.usText}${l.critical ? '; on the 2025 US critical minerals list' : ''}${l.imports.length ? '; main US import sources ' + l.imports.map(([c, v]) => `${c} ${Math.round(v)}%`).join(', ') : ''}${l.controls.filter(c => c.st !== 'licence').length ? '; China: ' + l.controls.filter(c => c.st !== 'licence').map(c => `${instrumentName(c.ins)}: ${c.text}`).join(' ') : ''}`),
      followUps: follow()
    };
  }

  // cost
  if (/\b(cost|pric|expensive|cheap|afford)/.test(lower)) {
    const lines = supplyLines(m, store);
    return { title: `What ${m.f} costs`, text: m.cost != null ? `About $${fmt(m.cost)}/kg in raw materials (element prices weighted by mass). Processing usually costs far more.` : 'At least one element has no price on record.', bullets: lines.map(l => `${l.sym}: ${l.priceText}`), followUps: follow() };
  }

  // properties
  const propHit = Object.entries(PROPS).find(([, d]) => lower.includes(d.label.toLowerCase().split(' (')[0].split(',')[0]));
  if (propHit) {
    const [k, d] = propHit;
    const v = d.get(m, { store, params: state.params ?? {} });
    void k;
    return { title: `${d.label} of ${m.f}`, text: v == null ? `Not known for ${m.f}.` : `${fmt(v)}${d.unit ? ' ' + d.unit : ''} (${m.kind === 'candidate' ? 'machine-learning estimate' : m.kind === 'known' ? store.basis.short : m.kind === 'element' ? 'handbook value' : 'from composition'}).`, followUps: follow() };
  }

  // what is it
  if (/\b(what is|what's|tell me about|describ|overview|summar|explain)/.test(lower) || named.length === 1) {
    return { title: m.f, text: describeMaterial(store, m), bullets: flagsOf(m, store.meta?.calibration).slice(0, 4).map(f => f.text), followUps: follow(['Is it stable?', 'Which tests would validate it?']) };
  }
  return null;
}

// -------------------------------------------------------------------------------------------- Claude

export const ASK_SYSTEM = `You are the assistant inside the Void Atlas materials calculation harness. People ask you about elements, compounds, chemical systems, searches by need, and how to validate a material.

Rules:
1. Use the desk's tools for every number. If the data has no value, say that it is not in the data. Do not estimate from memory and present it as data.
2. Say how solid each material is: hypothetical (machine-learning estimates only), computed (a DFT calculation exists), or measured. Candidate energies come from a model whose 90% range on random test compounds is about ±0.19 eV/atom, but on the candidates that DFT later checked its energies were on average about 0.34 eV/atom too low, and only about 3 in 10 were within 0.1 eV/atom of the OQMD hull (about 3 in 4 of those the Materials Project lists). Never treat a composition as more stable because the model puts it further below the hull.
3. Cite standards by organisation, designation and title only. Do not quote or paraphrase their clauses.
4. Do not give laboratory preparation instructions, and do not give instructions for weapons, explosives, toxic gases or anything meant to harm people, whatever the framing.
5. Export controls and trade rules: describe what the data says and its dates; do not give legal advice.
6. Write plain, direct prose with short paragraphs. Define technical terms the first time you use them. No hype, no metaphors. Use a short list only when listing several items.
7. Answer in the language of the question.
8. End with one concrete next step the person can take in the desk (open a dossier, look at a system, change a search, run a DFT check).`;

/** The context packet sent with a question: where it was asked from, in a few hundred words. */
export function askContext(store: Store, focus: Focus | null, state: AskState = {}): string {
  const lines: string[] = [];
  const meta = store.meta;
  lines.push(`Desk data: ${store.knownIds.length} known compounds, ${store.candidateIds.length} candidates, ${store.elementIds.length} elements. Finder ${meta?.finder?.version ?? '?'}.`);
  if (state.needId) {
    const n = needById(state.needId);
    if (n) lines.push(`Current search: "${n.name}" (${n.short}). Parameters: ${JSON.stringify(state.params ?? {})}.`);
  }
  const m = focusMaterial(store, focus);
  if (m) {
    const d = buildDossier(store, m, { needId: state.needId });
    lines.push(`Asked from: material ${m.f}. ${describeMaterial(store, m)}`);
    lines.push(`Verdict: ${d.verdict.title}. Checks: ${d.checks.map(c => `${c.title} = ${c.status}`).join('; ')}.`);
  } else if (focus?.kind === 'system') {
    const s = store.systems.get(focus.key);
    lines.push(`Asked from: chemical system ${focus.key} (${s?.known.length ?? 0} known compounds, ${s?.candidates.length ?? 0} candidates).`);
  } else if (focus?.kind === 'standard') {
    const s = store.standards?.standards.find(x => x.id === focus.id);
    if (s) lines.push(`Asked from: standard ${standardName(s)}, ${s.title}.`);
  } else if (focus?.kind === 'country') lines.push(`Asked from: supplier country ${focus.name}.`);
  else if (focus?.kind === 'control') lines.push(`Asked from: Chinese export-control instrument ${focus.ins}.`);
  else if (focus?.kind === 'need') { const n = needById(focus.id); if (n) lines.push(`Asked from: search by need "${n.name}". ${needBlurb(n, store)}`); }
  return lines.join('\n');
}

export interface ToolSpec {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
  run: (store: Store, input: any, state: AskState) => unknown;
}

const str = (d: string) => ({ type: 'string', description: d });

function materialSummary(store: Store, m: Material) {
  const h = hullDistance(m);
  const ctx: Ctx = { store, params: {} };
  const val = (k: keyof typeof PROPS) => { const v = PROPS[k].get(m, ctx); return v == null || !isFinite(v) ? null : +v.toPrecision(4); };
  return {
    formula: m.f, kind: m.kind, evidence: evidenceOf(m), class: m.cls, system: m.system,
    hull_eV_per_atom: h.value == null ? null : +h.value.toFixed(3), hull_basis: h.basis,
    certainty: +certainty(m).toFixed(2),
    charge_balance: m.charge.applies ? (m.charge.pass ? 'balances' : m.charge.decisive ? 'fails (decisive)' : 'fails (warning only)') : 'not applicable',
    in_materials_project: m.mp != null, in_oqmd: m.oq != null,
    density_g_cm3: val('rho'), bulk_GPa: val('K'), shear_GPa: val('G'), youngs_GPa: val('E'), poisson: val('nu'),
    hardness_tian_GPa: val('H'), hardness_mazhnik_oganov_GPa: val('Hmo'), sound_speed_km_s: val('VL'), impedance_MRayl: val('Z'),
    debye_K: val('debye'), band_gap_pbe_eV: val('gap'), band_gap_fitted_eV: val('gapFit'), band_gap_measured_eV: m.gapX,
    price_usd_per_kg: m.cost == null ? null : +m.cost.toPrecision(3), critical_elements: m.crit,
    impedance_ml_MRayl: m.zML,
    flags: flagsOf(m, store.meta?.calibration).map(f => f.text),
    competing_phases: store.competing(m).phases.map(p => `${p.f} ${p.pct}%`)
  };
}

export const ASK_TOOLS: ToolSpec[] = [
  {
    name: 'lookup_material',
    description: 'Look up one composition (any formula, e.g. "ErF3" or "LiMgN") in the desk: evidence level, hull distance and its basis, estimated properties, flags and competing phases.',
    inputSchema: { type: 'object', properties: { formula: str('Chemical formula') }, required: ['formula'] },
    run: (store, i) => { const m = store.materialFor(String(i.formula ?? '')); return m ? materialSummary(store, m) : { error: 'Could not read that formula.' }; }
  },
  {
    name: 'get_dossier',
    description: 'The validation dossier for a composition: verdict, checks, the industry-standard steps with their standards, use requirements and supply notes.',
    inputSchema: { type: 'object', properties: { formula: str('Chemical formula'), need: str('Optional search id: damping, target, light, hard, ductile, shield, solar, thermo, fast, insulator, hydrogen, spacerad') }, required: ['formula'] },
    run: (store, i, state) => {
      const m = store.materialFor(String(i.formula ?? ''));
      if (!m) return { error: 'Could not read that formula.' };
      const d = buildDossier(store, m, { needId: i.need ?? state.needId });
      return {
        verdict: d.verdict, checks: d.checks.map(c => ({ title: c.title, status: c.status, text: c.text })),
        steps: d.steps.map(s => ({ stage: s.stage, title: s.title, standards: s.standards.map(x => `${standardName(x)}: ${x.title}`) })),
        uses: d.uses.map(u => ({ title: u.title, requirements: u.items.map(r => ({ text: r.text, standards: r.standards.map(x => standardName(x)), limit: r.limit })) })),
        supply: d.supply.map(s => ({ element: s.sym, us_production: s.usText, critical: s.critical, controls: s.controls.filter(c => c.st !== 'licence').map(c => c.text), price: s.priceText }))
      };
    }
  },
  {
    name: 'list_system',
    description: 'Compounds in one chemical system (e.g. "Er-F" or "Li-Mg-N"): stable compounds on the DFT hull, known compounds and the best candidates, with hull distances.',
    inputSchema: { type: 'object', properties: { system: str('Elements joined by hyphens, any order') }, required: ['system'] },
    run: (store, i) => {
      const els = String(i.system ?? '').split(/[-, ]+/).filter(s => store.bySym.has(s));
      if (els.length < 2) return { error: 'Give two or more element symbols.' };
      const key = systemKey(els);
      const diag = els.length <= 3 ? systemDiagram(store, key) : null;
      const sys = store.systems.get(key);
      return {
        system: key,
        on_dft_hull: store.stableIn(els).map(p => ({ formula: p.f, formation_eV_per_atom: +p.ef.toFixed(3) })).slice(0, 30),
        known: (sys?.known ?? []).slice(0, 20).map(id => materialSummary(store, store.material(id))).map(x => ({ formula: x.formula, hull: x.hull_eV_per_atom, basis: x.hull_basis })),
        candidates: (diag?.points.filter(p => p.kind === 'candidate') ?? (sys?.candidates ?? []).slice(0, 15).map(id => ({ f: store.formulaOf(id), hull: store.hullOf(id), basis: 'model' })))
          .slice(0, 15).map((p: any) => ({ formula: p.f, hull: p.hull == null ? null : +p.hull.toFixed(3), energy_basis: p.basis })),
        candidate_count: sys?.candidates.length ?? 0
      };
    }
  },
  {
    name: 'search_need',
    description: 'Run a search by need with the default filters and weights and return the top results. Needs: ' + NEEDS.filter(n => n.id !== 'custom').map(n => `${n.id} (${n.short})`).join('; '),
    inputSchema: { type: 'object', properties: { need: str('Need id'), limit: { type: 'number', description: 'Up to 25' }, must_contain: str('Optional element every result must contain'), avoid: { type: 'array', items: { type: 'string' }, description: 'Optional elements to avoid' }, max_elements: { type: 'number', description: '1 to 5' } }, required: ['need'] },
    run: (store, i, state) => {
      const need: Need | undefined = needById(String(i.need ?? ''));
      if (!need || need.id === 'custom') return { error: 'Unknown need id.' };
      const F = { ...DEFAULT_FILTERS(), ...(need.filters ?? {}) };
      if (i.must_contain) F.must = String(i.must_contain);
      if (Array.isArray(i.avoid)) F.avoid = i.avoid.map(String);
      if (i.max_elements) F.maxEl = Math.max(1, Math.min(5, Number(i.max_elements)));
      const params = { ...Object.fromEntries((need.params ?? []).map(p => [p.id, p.value])), ...(need.id === state.needId ? state.params ?? {} : {}) };
      const pool = [...store.elementIds, ...store.knownIds, ...store.candidateIds];
      const res = rankSet(pool, need, { store, params }, F, DEFAULT_WEIGHTS(), undefined, calibration90(store.meta));
      const lim = Math.max(1, Math.min(25, Number(i.limit ?? 10)));
      return { need: need.name, matches: res.length, top: res.slice(0, lim).map(r => ({ formula: r.m.f, kind: r.m.kind, evidence: evidenceOf(r.m), score: +r.total.toFixed(3), ...Object.fromEntries(need.show.map(k => [k, (() => { const v = PROPS[k].get(r.m, { store, params }); return v == null ? null : +v.toPrecision(3); })()])) })), caveat: needCaveat(need, store) };
    }
  },
  {
    name: 'element_info',
    description: 'One element: price, US production level, critical-minerals status, Chinese export controls with dates, main US import sources, hazards, common oxidation states, and how many compounds in the desk contain it.',
    inputSchema: { type: 'object', properties: { symbol: str('Element symbol') }, required: ['symbol'] },
    run: (store, i) => {
      const e = store.bySym.get(String(i.symbol ?? ''));
      if (!e) return { error: 'Unknown element symbol.' };
      const m = store.materialFor(e.sym)!;
      const s = supplyLines(m, store)[0];
      return { symbol: e.sym, name: e.name, Z: e.Z, oxidation_states: e.ox?.ox ?? [], dominant_state: e.ox?.dom ?? null, price: s.priceText, us_production: s.usText, critical_2025: s.critical, controls: s.controls.map(c => ({ instrument: c.ins, status: c.st, text: c.text })), main_us_imports: s.imports, hazards: e.haz.map(h => h.text), known_compounds: store.knownCount.get(e.sym) ?? 0, candidates: store.candidateCount.get(e.sym) ?? 0, needs_met_by_the_element: needsMet(store, m).map(n => n.name) };
    }
  },
  {
    name: 'find_standard',
    description: 'Search the desk\'s standards library (ASTM, IEC, MMPDS, CMH-17, and energy-department standards) by words in the designation, title or scope.',
    inputSchema: { type: 'object', properties: { query: str('Words to look for') }, required: ['query'] },
    run: (store, i) => {
      const words = String(i.query ?? '').toLowerCase().split(/\s+/).filter(Boolean);
      const hits = (store.standards?.standards ?? []).filter(s => words.every(w => `${s.org} ${s.designation} ${s.title} ${s.scope}`.toLowerCase().includes(w)));
      return hits.slice(0, 10).map(s => ({ id: s.id, standard: standardName(s), title: s.title, scope: s.scope, access: s.access, checked: s.checked }));
    }
  },
  {
    name: 'compare',
    description: 'Compare up to six compositions side by side on the desk\'s main properties.',
    inputSchema: { type: 'object', properties: { formulas: { type: 'array', items: { type: 'string' } } }, required: ['formulas'] },
    run: (store, i) => (Array.isArray(i.formulas) ? i.formulas.slice(0, 6) : []).map((f: string) => { const m = store.materialFor(String(f)); return m ? materialSummary(store, m) : { formula: f, error: 'Could not read that formula.' }; })
  }
];

/** Tool definitions in the shape the Anthropic Messages API expects. */
export function apiTools() {
  return ASK_TOOLS.map(t => ({ name: t.name, description: t.description, input_schema: t.inputSchema }));
}

/** Run one tool call; results are kept small so they fit in a reply. */
export function runTool(store: Store, name: string, input: unknown, state: AskState = {}): string {
  const t = ASK_TOOLS.find(x => x.name === name);
  if (!t) return JSON.stringify({ error: `No tool named ${name}.` });
  try {
    const out = JSON.stringify(t.run(store, input ?? {}, state));
    return out.length > 24000 ? out.slice(0, 24000) + '…(cut)' : out;
  } catch (e) {
    return JSON.stringify({ error: e instanceof Error ? e.message : String(e) });
  }
}

/** Follow-up questions to offer from a point, before anything is asked. */
export function suggestedQuestions(store: Store, focus: Focus | null): string[] {
  if (!focus) return ['Which known compounds are hard and cheap?', 'What is the best X-ray shield without lead?', 'Which candidates have DFT support?'];
  switch (focus.kind) {
    case 'element': return [`Where does ${focus.sym} come from?`, `Which ${focus.sym} compounds are on the DFT hull?`, `What can replace ${focus.sym}?`];
    case 'material': case 'formula': { const m = focusMaterial(store, focus); const f = m?.f ?? ''; return [`Is ${f} stable?`, `Is ${f} new?`, `Which tests would validate ${f}?`]; }
    case 'system': return [`What is stable in ${focus.key}?`, `Which ${focus.key} candidates are worth a DFT check?`];
    case 'need': return ['Why is this search ranked this way?', 'What is missing from these results?'];
    case 'standard': return ['What does this standard measure?', 'Which materials need it?'];
    case 'country': return [`Which elements come mainly from ${focus.name}?`];
    case 'control': return ['What does this control cover and until when?'];
  }
}
