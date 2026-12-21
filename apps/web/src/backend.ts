/**
 * Where accounts, saved sets, Claude answers and downloads come from. One interface, three implementations:
 *  - artifact: inside Claude, through the artifact runtime (the viewer's own Claude plan; private saved sets);
 *  - hosted:   on the desk's own server (sign-in with GitHub, Google or ORCID; free credits; paid plans);
 *  - local:    any static copy (saved sets stay in this browser; no Claude answers).
 */
import { ASK_SYSTEM } from '@void-atlas/core';

export interface DeskUser { id: string; name: string; email?: string; provider?: string; }
export interface Credits { balance: number; monthly: number; plan: string; renews?: string; }
export interface Plan { id: string; name: string; credits: number; price: string; features: string[]; }
export interface SavedItem { kind: 'material' | 'element' | 'system' | 'search'; ref: string; note?: string; }
export interface SavedSet {
  id: string; name: string; notes?: string; items: SavedItem[];
  context?: { needId?: string; params?: Record<string, number> };
  created: number; updated: number;
}
export interface PageTool { name: string; description: string; inputSchema: Record<string, unknown>; execute(input: any): unknown; }
export interface Turn { role: 'user' | 'assistant'; text: string; }
export interface AskOutcome { text: string; tools: string[]; credits?: number; balance?: number; }

export class AskError extends Error {
  code: string;
  partial?: string;
  constructor(code: string, message: string, partial?: string) { super(message); this.code = code; this.partial = partial; }
}

export interface Backend {
  kind: 'artifact' | 'hosted' | 'local';
  ready: Promise<void>;
  user(): DeskUser | null;
  credits(): Credits | null;
  canAsk(): boolean;
  askNote(): string;
  ask(question: string, context: string, history: Turn[], tools: PageTool[], onText: (t: string) => void, signal: AbortSignal): Promise<AskOutcome>;
  listSets(): Promise<SavedSet[]>;
  saveSet(s: SavedSet): Promise<void>;
  deleteSet(id: string): Promise<void>;
  canDownload(): boolean;
  download(filename: string, data: string): Promise<boolean>;
  signIn?(provider: string): void;
  signOut?(): Promise<void>;
  plans?(): Promise<Plan[]>;
  checkout?(plan: string): Promise<string | null>;
  refresh?(): Promise<void>;
}

const newId = () => Math.random().toString(36).slice(2, 10) + Date.now().toString(36);
export { newId };

/** The first user turn of every Claude call: the desk's rules and the context of the point asked from. */
function framing(context: string) {
  return `${ASK_SYSTEM}\n\nContext from the desk:\n${context}\n\nUse the tools for any number you give.`;
}

// -------------------------------------------------------------------------------------------- artifact

export class ArtifactBackend implements Backend {
  kind = 'artifact' as const;
  ready: Promise<void>;
  private u: any = null; private db: any = null; private sample: any = null; private dl: any = null;
  private me: DeskUser | null = null;
  private toolsOk = false;
  private onChange: () => void;
  constructor(onChange: () => void) {
    this.onChange = onChange;
    const c = (window as any).claude;
    this.ready = (async () => {
      const [u, db, sample, dl] = await Promise.all(['user', 'db', 'sample', 'downloads'].map(n => c.use(n).catch(() => null)));
      this.u = u; this.db = db; this.sample = sample; this.dl = dl;
      if (u) {
        try {
          const id = await u.id();
          const me = await u.me();
          this.me = { id: String(id ?? me?.id ?? ''), name: (me?.name || '') as string };
        } catch { this.me = null; }
      }
      if (sample) { try { const lim = await sample.limits(); this.toolsOk = !!lim?.tools; } catch { this.toolsOk = false; } }
      onChange();
    })();
  }
  user() { return this.me; }
  credits() { return null; }
  canAsk() { return !!this.sample; }
  askNote() { return 'Answers use your own Claude plan. The first question asks your permission.'; }
  async ask(question: string, context: string, history: Turn[], tools: PageTool[], onText: (t: string) => void, signal: AbortSignal): Promise<AskOutcome> {
    if (!this.sample) throw new AskError('unavailable', 'Claude is not available in this view.');
    const used: string[] = [];
    const turns = [{ role: 'user', content: framing(context) }, ...history.slice(-8).map(t => ({ role: t.role, content: t.text })), { role: 'user', content: question }];
    const opts: any = { signal, cache: false, modelTier: 'default', onText: ({ text }: { text: string }) => onText(text) };
    if (this.toolsOk) {
      opts.tools = tools.map(t => ({ name: t.name, description: t.description, inputSchema: t.inputSchema, execute: async (input: any) => { used.push(t.name); return t.execute(input); } }));
      delete opts.cache;
    }
    try {
      const r = await this.sample(turns, opts);
      return { text: r.text, tools: used };
    } catch (e: any) {
      throw new AskError(e?.code ?? 'upstream_error', e?.message ?? 'Claude could not answer.', e?.text);
    }
  }
  private col() { return this.db && this.me?.id ? this.db.collection(`data/users/${this.me.id}`) : null; }
  async listSets(): Promise<SavedSet[]> {
    const col = this.col();
    if (!col) return localSets.list();
    const snap = await col.get();
    return snap.docs.map((d: any) => ({ ...d.data() })).filter((x: any) => x && x.id).sort((a: SavedSet, b: SavedSet) => b.updated - a.updated);
  }
  async saveSet(s: SavedSet) {
    const col = this.col();
    if (!col) return localSets.save(s);
    await this.db.doc(`data/users/${this.me!.id}/${s.id}`).set(JSON.parse(JSON.stringify(s)));
  }
  async deleteSet(id: string) {
    const col = this.col();
    if (!col) return localSets.remove(id);
    await this.db.doc(`data/users/${this.me!.id}/${id}`).delete();
  }
  canDownload() { return !!this.dl; }
  async download(filename: string, data: string) {
    if (!this.dl) return false;
    try { await this.dl.save({ filename, data }); return true; } catch { return false; }
  }
}

// -------------------------------------------------------------------------------------------- hosted

export interface Team { id: string; name: string; role: string; members: number; }
export interface ApiKey { id: string; prefix: string; name: string | null; created_at: number; last_used: number | null; }

export class HostedBackend implements Backend {
  kind = 'hosted' as const;
  ready: Promise<void>;
  private me: DeskUser | null = null;
  private cr: Credits | null = null;
  private invite = false;
  providers: string[] = [];
  features = { api: false, teams: false, billing: false, answers: false };
  admin = false;
  private onChange: () => void;
  constructor(onChange: () => void) { this.onChange = onChange; this.ready = this.refresh(); }
  async refresh() {
    try {
      const h = await fetch('/api/health', { cache: 'no-store' });
      if (h.ok) { const j = await h.json(); this.providers = Array.isArray(j.signIn) ? j.signIn : []; this.invite = !!j.inviteOnly; }
      const r = await fetch('/api/me', { credentials: 'same-origin', cache: 'no-store' });
      const j = await r.json().catch(() => ({}));
      if (r.ok && j.user) { this.me = j.user; this.cr = j.credits; this.features = j.features ?? this.features; this.admin = !!j.admin; }
      else { this.me = null; this.cr = null; this.admin = false; }
    } catch { this.me = null; }
    this.onChange();
  }
  private async call<T = any>(method: string, path: string, data?: unknown): Promise<T> {
    const r = await fetch(path, { method, credentials: 'same-origin', headers: data === undefined ? {} : { 'content-type': 'application/json' }, body: data === undefined ? undefined : JSON.stringify(data) });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(j.error ?? `Request failed (${r.status}).`);
    return j as T;
  }
  teams() { return this.call<{ teams: Team[] }>('GET', '/api/teams').then(j => j.teams); }
  createTeam(name: string) { return this.call('POST', '/api/teams', { name }); }
  inviteTeam(teamId: string, identifier: string) { return this.call('POST', `/api/teams/${encodeURIComponent(teamId)}/invite`, { identifier }); }
  teamSets(teamId: string) { return this.call<{ sets: SavedSet[] }>('GET', `/api/teams/${encodeURIComponent(teamId)}/sets`).then(j => j.sets); }
  saveTeamSet(teamId: string, s: SavedSet) { return this.call('PUT', `/api/teams/${encodeURIComponent(teamId)}/sets/${encodeURIComponent(s.id)}`, s); }
  deleteTeamSet(teamId: string, id: string) { return this.call('DELETE', `/api/teams/${encodeURIComponent(teamId)}/sets/${encodeURIComponent(id)}`); }
  keys() { return this.call<{ keys: ApiKey[] }>('GET', '/api/keys').then(j => j.keys); }
  createKey(name: string) { return this.call<{ id: string; key: string }>('POST', '/api/keys', { name }); }
  revokeKey(id: string) { return this.call('DELETE', `/api/keys/${encodeURIComponent(id)}`); }
  async portal() { const j = await this.call<{ url: string }>('POST', '/api/billing/portal', {}); return j.url; }
  async deleteAccount() { await this.call('DELETE', '/api/me'); await this.refresh(); }
  adminOverview() { return this.call<any>('GET', '/api/admin'); }
  adminInvite(identifier: string, note: string) { return this.call('POST', '/api/admin/invites', { identifier, note }); }
  adminUninvite(identifier: string) { return this.call('DELETE', `/api/admin/invites/${encodeURIComponent(identifier)}`); }
  adminCredits(userId: string, delta: number, note: string) { return this.call('POST', '/api/admin/credits', { userId, delta, note }); }
  user() { return this.me; }
  credits() { return this.cr; }
  inviteOnly() { return this.invite; }
  canAsk() { return !!this.me && !!this.features.answers; }
  askNote() {
    if (!this.me) return 'Sign in to use the desk.';
    if (!this.features.answers) return 'Claude answers are turned off on this desk. The quick answers from the data still work.';
    return `Each answer uses credits by the amount of text read and written. Balance: ${this.cr?.balance ?? 0} credits.`;
  }
  async ask(question: string, context: string, history: Turn[], tools: PageTool[], onText: (t: string) => void, signal: AbortSignal): Promise<AskOutcome> {
    // the conversation is kept in the page; the server runs one Claude turn at a time and meters it
    // the server adds the desk's rules as the system prompt and offers the desk's tools
    const messages: any[] = [{ role: 'user', content: `Context from the desk:\n${context}` }, ...history.slice(-8).map(t => ({ role: t.role, content: t.text })), { role: 'user', content: question }];
    // merge consecutive same-role turns (the API requires alternation)
    const merged: any[] = [];
    for (const m of messages) {
      const last = merged[merged.length - 1];
      if (last && last.role === m.role && typeof last.content === 'string' && typeof m.content === 'string') last.content += '\n\n' + m.content;
      else merged.push({ ...m });
    }
    const used: string[] = [];
    let text = '', credits = 0, balance: number | undefined;
    for (let round = 0; round < 6; round++) {
      const r = await fetch('/api/ask', { method: 'POST', credentials: 'same-origin', signal, headers: { 'content-type': 'application/json' }, body: JSON.stringify({ messages: merged, final: round === 5 }) });
      if (r.status === 401) throw new AskError('session_expired', 'Please sign in again.');
      if (r.status === 402) throw new AskError('no_credits', 'Not enough credits for this question.', text);
      if (!r.ok) throw new AskError('upstream_error', (await r.text()).slice(0, 300) || 'The server could not answer.', text);
      const j = await r.json();
      credits += j.credits ?? 0; balance = j.balance;
      const blocks: any[] = j.content ?? [];
      const said = blocks.filter(b => b.type === 'text').map(b => b.text).join('');
      if (said) { text += (text ? '\n\n' : '') + said; onText(text); }
      const calls = blocks.filter(b => b.type === 'tool_use');
      if (!calls.length || j.stop_reason !== 'tool_use') break;
      merged.push({ role: 'assistant', content: blocks });
      const results = await Promise.all(calls.map(async (c: any) => {
        const t = tools.find(x => x.name === c.name);
        used.push(c.name);
        let out: string;
        try { const v = t ? await t.execute(c.input) : { error: 'unknown tool' }; out = typeof v === 'string' ? v : JSON.stringify(v); }
        catch (e) { out = JSON.stringify({ error: e instanceof Error ? e.message : String(e) }); }
        return { type: 'tool_result', tool_use_id: c.id, content: out.slice(0, 24000) };
      }));
      merged.push({ role: 'user', content: results });
    }
    if (this.cr && balance != null) { this.cr = { ...this.cr, balance }; this.onChange(); }
    return { text, tools: used, credits, balance };
  }
  async listSets() { const r = await fetch('/api/sets', { credentials: 'same-origin' }); if (!r.ok) throw new Error('Could not load saved sets.'); return (await r.json()).sets as SavedSet[]; }
  async saveSet(s: SavedSet) { const r = await fetch(`/api/sets/${encodeURIComponent(s.id)}`, { method: 'PUT', credentials: 'same-origin', headers: { 'content-type': 'application/json' }, body: JSON.stringify(s) }); if (!r.ok) throw new Error('Could not save.'); }
  async deleteSet(id: string) { const r = await fetch(`/api/sets/${encodeURIComponent(id)}`, { method: 'DELETE', credentials: 'same-origin' }); if (!r.ok) throw new Error('Could not delete.'); }
  canDownload() { return true; }
  async download(filename: string, data: string) { return blobDownload(filename, data); }
  signIn(provider: string) { location.href = `/auth/${encodeURIComponent(provider)}/start?return=${encodeURIComponent(location.pathname + location.hash)}`; }
  async signOut() { await fetch('/auth/logout', { method: 'POST', credentials: 'same-origin' }); await this.refresh(); }
  async plans(): Promise<Plan[]> { try { const r = await fetch('/api/plans'); return r.ok ? (await r.json()).plans : []; } catch { return []; } }
  async checkout(plan: string) {
    const r = await fetch('/api/billing/checkout', { method: 'POST', credentials: 'same-origin', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ plan }) });
    if (!r.ok) return null;
    return (await r.json()).url as string;
  }
}

// -------------------------------------------------------------------------------------------- local

const KEY = 'void-atlas-desk:sets:v1';
const localSets = {
  read(): SavedSet[] { try { return JSON.parse(localStorage.getItem(KEY) ?? '[]'); } catch { return []; } },
  write(v: SavedSet[]) { try { localStorage.setItem(KEY, JSON.stringify(v)); } catch { /* storage refused: sets last for this visit only */ } },
  async list() { return this.read().sort((a, b) => b.updated - a.updated); },
  async save(s: SavedSet) { const v = this.read().filter(x => x.id !== s.id); v.push(s); this.write(v); },
  async remove(id: string) { this.write(this.read().filter(x => x.id !== id)); }
};

function blobDownload(filename: string, data: string): boolean {
  try {
    const url = URL.createObjectURL(new Blob([data], { type: filename.endsWith('.json') ? 'application/json' : 'text/markdown' }));
    const a = document.createElement('a');
    a.href = url; a.download = filename; document.body.append(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 2000);
    return true;
  } catch { return false; }
}

export class LocalBackend implements Backend {
  kind = 'local' as const;
  ready = Promise.resolve();
  user() { return null; }
  credits() { return null; }
  canAsk() { return false; }
  askNote() { return 'This copy has no Claude connection. Quick answers from the data still work.'; }
  async ask(): Promise<AskOutcome> { throw new AskError('unavailable', 'Claude is not connected in this copy.'); }
  listSets() { return localSets.list(); }
  saveSet(s: SavedSet) { return localSets.save(s); }
  deleteSet(id: string) { return localSets.remove(id); }
  canDownload() { return true; }
  async download(filename: string, data: string) { return blobDownload(filename, data); }
}

/** Pick the backend for where the page is running. */
export async function detectBackend(onChange: () => void): Promise<Backend> {
  if ((window as any).claude?.use) return new ArtifactBackend(onChange);
  try {
    const r = await fetch('/api/health', { cache: 'no-store' });
    if (r.ok && (await r.json()).desk === true) return new HostedBackend(onChange);
  } catch { /* no server */ }
  return new LocalBackend();
}
