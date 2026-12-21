/** Saved combinations (personal and team), team spaces, API keys and administration. */
import { z } from 'zod';
import type { Env } from './env.ts';
import { planById } from './env.ts';
import type { User } from './auth.ts';
import { isAdmin } from './auth.ts';
import { add } from './credits.ts';
import { body, HttpError, json, now, randomToken, sha256 } from './util.ts';

const Item = z.object({ kind: z.enum(['material', 'element', 'system', 'search']), ref: z.string().min(1).max(80), note: z.string().max(500).optional() });
const SetBody = z.object({
  id: z.string().min(4).max(40).regex(/^[A-Za-z0-9_-]+$/),
  name: z.string().min(1).max(120),
  notes: z.string().max(4000).optional(),
  items: z.array(Item).max(300),
  context: z.object({ needId: z.string().max(40).optional(), params: z.record(z.string().max(20), z.number()).optional() }).optional(),
  created: z.number(), updated: z.number()
});

const MAX_SETS = 500;

function parseSet(raw: unknown, id: string) {
  const r = SetBody.safeParse(raw);
  if (!r.success) throw new HttpError(400, 'That saved set is not in the expected shape.');
  if (r.data.id !== id) throw new HttpError(400, 'The set id does not match the address.');
  return r.data;
}

export async function listSets(env: Env, user: User) {
  const r = await env.DB.prepare('SELECT body FROM saved_sets WHERE user_id = ? ORDER BY updated_at DESC LIMIT ?').bind(user.id, MAX_SETS).all<{ body: string }>();
  return json({ sets: (r.results ?? []).map(x => JSON.parse(x.body)) });
}

export async function putSet(req: Request, env: Env, user: User, id: string) {
  const s = parseSet(await body(req, 120000), id);
  const n = await env.DB.prepare('SELECT COUNT(*) AS n FROM saved_sets WHERE user_id = ?').bind(user.id).first<{ n: number }>();
  const exists = await env.DB.prepare('SELECT 1 FROM saved_sets WHERE user_id = ? AND id = ?').bind(user.id, id).first();
  if (!exists && (n?.n ?? 0) >= MAX_SETS) throw new HttpError(400, `At most ${MAX_SETS} saved sets.`);
  await env.DB.prepare('INSERT INTO saved_sets (user_id, id, body, updated_at) VALUES (?, ?, ?, ?) ON CONFLICT(user_id, id) DO UPDATE SET body = excluded.body, updated_at = excluded.updated_at').bind(user.id, id, JSON.stringify(s), now()).run();
  return json({ ok: true });
}

export async function deleteSet(env: Env, user: User, id: string) {
  await env.DB.prepare('DELETE FROM saved_sets WHERE user_id = ? AND id = ?').bind(user.id, id).run();
  return json({ ok: true });
}

// ------------------------------------------------------------------------------------------ teams

async function membership(env: Env, user: User, teamId: string) {
  return env.DB.prepare('SELECT role FROM team_members WHERE team_id = ? AND user_id = ?').bind(teamId, user.id).first<{ role: string }>();
}

export async function listTeams(env: Env, user: User) {
  const r = await env.DB.prepare('SELECT t.id, t.name, m.role, (SELECT COUNT(*) FROM team_members WHERE team_id = t.id) AS members FROM teams t JOIN team_members m ON m.team_id = t.id WHERE m.user_id = ? ORDER BY t.name').bind(user.id).all();
  return json({ teams: r.results ?? [] });
}

export async function createTeam(req: Request, env: Env, user: User) {
  const p = planById(env, user.plan);
  if (!p?.teams) throw new HttpError(402, 'Team spaces come with a team plan.');
  const { name } = await body<{ name: string }>(req, 2000);
  const nm = String(name ?? '').trim().slice(0, 80);
  if (!nm) throw new HttpError(400, 'Give the team a name.');
  const owned = await env.DB.prepare('SELECT COUNT(*) AS n FROM teams WHERE owner_id = ?').bind(user.id).first<{ n: number }>();
  if ((owned?.n ?? 0) >= 10) throw new HttpError(400, 'At most 10 teams per account.');
  const id = randomToken(9);
  await env.DB.batch([
    env.DB.prepare('INSERT INTO teams (id, name, owner_id, created_at) VALUES (?, ?, ?, ?)').bind(id, nm, user.id, now()),
    env.DB.prepare('INSERT INTO team_members (team_id, user_id, role) VALUES (?, ?, ?)').bind(id, user.id, 'owner')
  ]);
  return json({ id, name: nm });
}

export async function inviteToTeam(req: Request, env: Env, user: User, teamId: string) {
  const m = await membership(env, user, teamId);
  if (m?.role !== 'owner') throw new HttpError(403, 'Only the team owner can invite.');
  const { identifier } = await body<{ identifier: string }>(req, 2000);
  const ident = String(identifier ?? '').trim().toLowerCase().slice(0, 200);
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(ident) && !/^(orcid|github):[a-z0-9-]+$/.test(ident)) throw new HttpError(400, 'Give an email address, orcid:iD or github:login.');
  const count = await env.DB.prepare('SELECT (SELECT COUNT(*) FROM team_members WHERE team_id = ?) + (SELECT COUNT(*) FROM team_invites WHERE team_id = ?) AS n').bind(teamId, teamId).first<{ n: number }>();
  if ((count?.n ?? 0) >= 50) throw new HttpError(400, 'At most 50 people per team.');
  // an existing account with that verified email joins at once; anyone else joins at their first sign-in
  const existing = ident.includes('@') ? await env.DB.prepare('SELECT id FROM users WHERE email = ?').bind(ident).first<{ id: string }>() : null;
  if (existing) await env.DB.prepare('INSERT OR IGNORE INTO team_members (team_id, user_id, role) VALUES (?, ?, ?)').bind(teamId, existing.id, 'member').run();
  else await env.DB.prepare('INSERT OR IGNORE INTO team_invites (team_id, identifier, created_at) VALUES (?, ?, ?)').bind(teamId, ident, now()).run();
  // Version 0.1.0 (review item C3): while the desk is invitation-only, a team invitation does not let a new person
  // through the desk's own gate; an administrator approves it (it appears under pending team invitations).
  const gated = env.INVITE_ONLY === 'true' && !isAdmin(env, user);
  if (!existing && !gated) await env.DB.prepare('INSERT OR IGNORE INTO invites (identifier, note, created_at) VALUES (?, ?, ?)').bind(ident, `team ${teamId}`, now()).run();
  const approved = !existing && gated ? !!(await env.DB.prepare('SELECT 1 FROM invites WHERE identifier = ?').bind(ident).first()) : true;
  return json({ ok: true, joined: !!existing, needsApproval: !approved });
}

export async function teamSets(env: Env, user: User, teamId: string) {
  if (!(await membership(env, user, teamId))) throw new HttpError(403, 'Not a member of that team.');
  const r = await env.DB.prepare('SELECT body FROM team_sets WHERE team_id = ? ORDER BY updated_at DESC LIMIT ?').bind(teamId, MAX_SETS).all<{ body: string }>();
  return json({ sets: (r.results ?? []).map(x => JSON.parse(x.body)) });
}

export async function putTeamSet(req: Request, env: Env, user: User, teamId: string, id: string) {
  if (!(await membership(env, user, teamId))) throw new HttpError(403, 'Not a member of that team.');
  const s = parseSet(await body(req, 120000), id);
  // team spaces have the same limit as personal ones (review item C4)
  const exists = await env.DB.prepare('SELECT 1 FROM team_sets WHERE team_id = ? AND id = ?').bind(teamId, id).first();
  if (!exists) {
    const n = await env.DB.prepare('SELECT COUNT(*) AS n FROM team_sets WHERE team_id = ?').bind(teamId).first<{ n: number }>();
    if ((n?.n ?? 0) >= MAX_SETS) throw new HttpError(400, `At most ${MAX_SETS} saved sets per team.`);
  }
  await env.DB.prepare('INSERT INTO team_sets (team_id, id, body, updated_at, updated_by) VALUES (?, ?, ?, ?, ?) ON CONFLICT(team_id, id) DO UPDATE SET body = excluded.body, updated_at = excluded.updated_at, updated_by = excluded.updated_by').bind(teamId, id, JSON.stringify(s), now(), user.id).run();
  return json({ ok: true });
}

export async function deleteTeamSet(env: Env, user: User, teamId: string, id: string) {
  if (!(await membership(env, user, teamId))) throw new HttpError(403, 'Not a member of that team.');
  await env.DB.prepare('DELETE FROM team_sets WHERE team_id = ? AND id = ?').bind(teamId, id).run();
  return json({ ok: true });
}

// ------------------------------------------------------------------------------------------ API keys

export async function listKeys(env: Env, user: User) {
  const r = await env.DB.prepare('SELECT id, prefix, name, created_at, last_used FROM api_keys WHERE user_id = ? AND revoked = 0 ORDER BY created_at DESC').bind(user.id).all();
  return json({ keys: r.results ?? [] });
}

export async function createKey(req: Request, env: Env, user: User) {
  if (!planById(env, user.plan)?.api) throw new HttpError(402, 'API access comes with a plan that includes it.');
  const { name } = await body<{ name?: string }>(req, 2000);
  const n = await env.DB.prepare('SELECT COUNT(*) AS n FROM api_keys WHERE user_id = ? AND revoked = 0').bind(user.id).first<{ n: number }>();
  if ((n?.n ?? 0) >= 5) throw new HttpError(400, 'At most 5 keys at a time.');
  const key = `vad_${randomToken(32)}`;
  const id = randomToken(8);
  await env.DB.prepare('INSERT INTO api_keys (id, user_id, key_hash, prefix, name, created_at) VALUES (?, ?, ?, ?, ?, ?)').bind(id, user.id, await sha256(key), key.slice(0, 10), String(name ?? '').slice(0, 60) || null, now()).run();
  // the key is shown once; only its hash is kept
  return json({ id, key });
}

export async function revokeKey(env: Env, user: User, id: string) {
  await env.DB.prepare('UPDATE api_keys SET revoked = 1 WHERE id = ? AND user_id = ?').bind(id, user.id).run();
  return json({ ok: true });
}

export async function userForKey(req: Request, env: Env): Promise<User | null> {
  const h = req.headers.get('authorization') ?? '';
  const m = h.match(/^Bearer (vad_[A-Za-z0-9_-]{20,})$/);
  if (!m) return null;
  const row = await env.DB.prepare('SELECT u.*, k.id AS key_id FROM api_keys k JOIN users u ON u.id = k.user_id WHERE k.key_hash = ? AND k.revoked = 0').bind(await sha256(m[1])).first<User & { key_id: string }>();
  if (!row || row.disabled || !planById(env, row.plan)?.api) return null;
  await env.DB.prepare('UPDATE api_keys SET last_used = ? WHERE id = ?').bind(now(), row.key_id).run();
  return row;
}

// ------------------------------------------------------------------------------------------ administration

function requireAdmin(env: Env, user: User) { if (!isAdmin(env, user)) throw new HttpError(403, 'Administrators only.'); }

export async function adminOverview(env: Env, user: User) {
  requireAdmin(env, user);
  const users = await env.DB.prepare('SELECT u.id, u.provider, u.email, u.name, u.plan, u.created_at, u.disabled, (SELECT COALESCE(SUM(delta),0) FROM credit_ledger WHERE user_id = u.id) AS balance FROM users u ORDER BY u.created_at DESC LIMIT 500').all();
  const invites = await env.DB.prepare('SELECT identifier, note, created_at FROM invites ORDER BY created_at DESC LIMIT 1000').all();
  // team invitations waiting for an administrator: approve one by adding the identifier to the invitation list
  const pending = await env.DB.prepare('SELECT ti.team_id, t.name AS team, ti.identifier, ti.created_at FROM team_invites ti JOIN teams t ON t.id = ti.team_id WHERE ti.identifier NOT IN (SELECT identifier FROM invites) ORDER BY ti.created_at DESC LIMIT 500').all();
  const usage = await env.DB.prepare('SELECT COUNT(*) AS asks, COALESCE(SUM(credits),0) AS credits, COALESCE(SUM(input_tokens),0) AS input_tokens, COALESCE(SUM(output_tokens),0) AS output_tokens FROM ask_log WHERE created_at > ?').bind(now() - 30 * 864e5).first();
  return json({ users: users.results ?? [], invites: invites.results ?? [], pendingTeamInvites: pending.results ?? [], last30days: usage });
}

export async function adminInvite(req: Request, env: Env, user: User) {
  requireAdmin(env, user);
  const { identifier, note } = await body<{ identifier: string; note?: string }>(req, 4000);
  const ident = String(identifier ?? '').trim().toLowerCase().slice(0, 200);
  if (!ident) throw new HttpError(400, 'Give an email address, orcid:iD or github:login.');
  await env.DB.prepare('INSERT OR REPLACE INTO invites (identifier, note, created_at) VALUES (?, ?, ?)').bind(ident, String(note ?? '').slice(0, 200) || null, now()).run();
  return json({ ok: true });
}

export async function adminUninvite(env: Env, user: User, identifier: string) {
  requireAdmin(env, user);
  await env.DB.prepare('DELETE FROM invites WHERE identifier = ?').bind(identifier.toLowerCase()).run();
  return json({ ok: true });
}

/** Set a person's plan by hand (for colleagues on a demonstration desk, where payments are off). */
export async function adminPlan(req: Request, env: Env, user: User) {
  requireAdmin(env, user);
  const { userId, plan } = await body<{ userId: string; plan: string }>(req, 2000);
  const id = String(plan ?? '');
  if (!userId || (id !== 'free' && !planById(env, id))) throw new HttpError(400, 'Give a user id and a plan id from PLANS, or free.');
  const r = await env.DB.prepare('UPDATE users SET plan = ? WHERE id = ?').bind(id, String(userId)).run();
  if (!r.meta.changes) throw new HttpError(404, 'No such user.');
  return json({ ok: true });
}

export async function adminCredits(req: Request, env: Env, user: User) {
  requireAdmin(env, user);
  const { userId, delta, note } = await body<{ userId: string; delta: number; note?: string }>(req, 4000);
  const d = Math.round(Number(delta));
  if (!userId || !Number.isFinite(d) || Math.abs(d) > 1e6) throw new HttpError(400, 'Give a user id and a whole number of credits.');
  await add(env, String(userId), d, 'admin', `admin:${randomToken(8)}`, String(note ?? 'Adjusted by an administrator').slice(0, 200));
  return json({ ok: true });
}
