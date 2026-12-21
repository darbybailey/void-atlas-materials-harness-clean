/**
 * Sign-in with GitHub, Google or ORCID (OAuth 2.0, src/oauth.ts), or through Cloudflare Access (src/access.ts);
 * sessions stored as SHA-256 hashes of random tokens; and the invitation gate. No password is ever handled by the desk.
 */
import type { Env } from './env.ts';
import { accessConfig, isLocal } from './env.ts';
import { codeChallenge, generateCodeVerifier, generateState, githubAuthURL, githubTokens, googleAuthURL, googleIdentity, googleTokens, orcidAuthURL, orcidTokens } from './oauth.ts';
import { verifyAccessJwt } from './access.ts';
import { cookies, HttpError, now, randomToken, safeReturn, setCookie, sha256 } from './util.ts';

export interface User { id: string; provider: string; provider_id: string; email: string | null; name: string | null; plan: string; stripe_customer: string | null; stripe_subscription: string | null; plan_renews: number | null; disabled: number; created_at: number; }

const SESSION_COOKIE = '__Host-desk_session';
const OAUTH_COOKIE = '__Host-desk_oauth';
const SESSION_DAYS = 30;

interface Identity { provider: string; providerId: string; email: string | null; emailVerified: boolean; name: string | null; extraIds: string[]; }

function redirectURI(env: Env, provider: string) { return `${env.SITE_URL}/auth/${provider}/callback`; }
const orcidBase = (env: Env) => (env.ORCID_BASE || 'https://orcid.org').replace(/\/$/, '');

export function providersAvailable(env: Env): string[] {
  const out: string[] = [];
  if (env.GITHUB_CLIENT_ID && env.GITHUB_CLIENT_SECRET) out.push('github');
  if (env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET) out.push('google');
  if (env.ORCID_CLIENT_ID && env.ORCID_CLIENT_SECRET) out.push('orcid');
  return out;
}

export async function startSignIn(req: Request, env: Env, provider: string): Promise<Response> {
  const url = new URL(req.url);
  const ret = safeReturn(url.searchParams.get('return'));
  const state = generateState();
  const verifier = generateCodeVerifier();
  const challenge = await codeChallenge(verifier);
  let target: URL;
  if (provider === 'github' && env.GITHUB_CLIENT_ID && env.GITHUB_CLIENT_SECRET) {
    target = githubAuthURL(env.GITHUB_CLIENT_ID, redirectURI(env, 'github'), state, challenge);
  } else if (provider === 'google' && env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET) {
    target = googleAuthURL(env.GOOGLE_CLIENT_ID, redirectURI(env, 'google'), state, challenge);
  } else if (provider === 'orcid' && env.ORCID_CLIENT_ID && env.ORCID_CLIENT_SECRET) {
    target = orcidAuthURL(orcidBase(env), env.ORCID_CLIENT_ID, redirectURI(env, 'orcid'), state);
  } else if (provider === 'dev' && env.DEV_LOGIN === 'true' && isLocal(req)) {
    // local tests only: signs in as the email given, still subject to the invitation gate
    const email = (url.searchParams.get('email') ?? 'tester@example.test').toLowerCase().slice(0, 200);
    return finishSignIn(req, env, { provider: 'dev', providerId: email, email, emailVerified: true, name: 'Local tester', extraIds: [] }, ret);
  } else {
    throw new HttpError(404, 'That sign-in method is not set up on this desk.');
  }
  const cookie = setCookie(OAUTH_COOKIE, JSON.stringify({ state, verifier, provider, ret }), 600);
  return new Response(null, { status: 302, headers: { location: target.toString(), 'set-cookie': cookie, 'cache-control': 'no-store' } });
}

export async function finishCallback(req: Request, env: Env, provider: string): Promise<Response> {
  const url = new URL(req.url);
  const raw = cookies(req)[OAUTH_COOKIE];
  let saved: { state: string; verifier: string; provider: string; ret: string } | null = null;
  try { saved = raw ? JSON.parse(raw) : null; } catch { saved = null; }
  const code = url.searchParams.get('code');
  if (!saved || !code || saved.provider !== provider || url.searchParams.get('state') !== saved.state) throw new HttpError(400, 'The sign-in could not be verified. Please try again.');
  const id = await identify(env, provider, code, saved.verifier);
  return finishSignIn(req, env, id, saved.ret);
}

async function identify(env: Env, provider: string, code: string, verifier: string): Promise<Identity> {
  if (provider === 'github' && env.GITHUB_CLIENT_ID && env.GITHUB_CLIENT_SECRET) {
    const tokens = await githubTokens(env.GITHUB_CLIENT_ID, env.GITHUB_CLIENT_SECRET, redirectURI(env, 'github'), code, verifier);
    const h = { authorization: `Bearer ${tokens.accessToken}`, 'user-agent': 'void-atlas-desk', accept: 'application/vnd.github+json' };
    const u = await (await fetch('https://api.github.com/user', { headers: h })).json() as any;
    const emails = await (await fetch('https://api.github.com/user/emails', { headers: h })).json() as any[];
    const primary = Array.isArray(emails) ? emails.find(e => e.primary && e.verified) : null;
    return { provider, providerId: String(u.id), email: primary?.email?.toLowerCase() ?? null, emailVerified: !!primary, name: u.name || u.login || null, extraIds: u.login ? [`github:${String(u.login).toLowerCase()}`] : [] };
  }
  if (provider === 'google' && env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET) {
    const tokens = await googleTokens(env.GOOGLE_CLIENT_ID, env.GOOGLE_CLIENT_SECRET, redirectURI(env, 'google'), code, verifier);
    const c = googleIdentity(tokens.idToken!, env.GOOGLE_CLIENT_ID);
    return { provider, providerId: c.sub, email: c.email, emailVerified: c.emailVerified, name: c.name, extraIds: [] };
  }
  if (provider === 'orcid' && env.ORCID_CLIENT_ID && env.ORCID_CLIENT_SECRET) {
    const tokens = await orcidTokens(orcidBase(env), env.ORCID_CLIENT_ID, env.ORCID_CLIENT_SECRET, redirectURI(env, 'orcid'), code);
    const d = tokens.raw as any;
    if (!d?.orcid) throw new HttpError(502, 'ORCID did not return an iD.');
    return { provider, providerId: String(d.orcid), email: null, emailVerified: false, name: d.name ?? null, extraIds: [`orcid:${String(d.orcid)}`] };
  }
  throw new HttpError(404, 'Unknown sign-in method.');
}

/** Identifiers that the invitation list and team invitations can name. */
function identifiers(id: Identity): string[] {
  const out = [...id.extraIds];
  if (id.email && id.emailVerified) out.push(id.email);
  return out;
}

async function finishSignIn(req: Request, env: Env, id: Identity, ret: string): Promise<Response> {
  const db = env.DB;
  let user = await db.prepare('SELECT * FROM users WHERE provider = ? AND provider_id = ?').bind(id.provider, id.providerId).first<User>();
  const ids = identifiers(id);
  if (!user) {
    if (env.INVITE_ONLY === 'true') {
      const admins = (env.ADMIN_EMAILS || '').toLowerCase().split(',').map(s => s.trim()).filter(Boolean);
      const isAdmin = id.email && id.emailVerified && admins.includes(id.email);
      const q = ids.length ? await db.prepare(`SELECT identifier FROM invites WHERE identifier IN (${ids.map(() => '?').join(',')})`).bind(...ids).first() : null;
      if (!q && !isAdmin) return notInvited(env);
    }
    const uid = randomToken(12);
    // only a verified email address is stored
    await db.prepare('INSERT INTO users (id, provider, provider_id, email, name, created_at) VALUES (?, ?, ?, ?, ?, ?)').bind(uid, id.provider, id.providerId, id.emailVerified ? id.email : null, id.name, now()).run();
    user = await db.prepare('SELECT * FROM users WHERE id = ?').bind(uid).first<User>();
  } else {
    await db.prepare('UPDATE users SET email = COALESCE(?, email), name = COALESCE(?, name) WHERE id = ?').bind(id.emailVerified ? id.email : null, id.name, user.id).run();
  }
  if (!user || user.disabled) throw new HttpError(403, 'This account is disabled.');
  // accept any team invitations waiting for this person
  if (ids.length) {
    const inv = await db.prepare(`SELECT team_id FROM team_invites WHERE identifier IN (${ids.map(() => '?').join(',')})`).bind(...ids).all<{ team_id: string }>();
    for (const r of inv.results ?? []) {
      await db.batch([
        db.prepare('INSERT OR IGNORE INTO team_members (team_id, user_id, role) VALUES (?, ?, ?)').bind(r.team_id, user.id, 'member'),
        db.prepare(`DELETE FROM team_invites WHERE team_id = ? AND identifier IN (${ids.map(() => '?').join(',')})`).bind(r.team_id, ...ids)
      ]);
    }
  }
  const token = randomToken(32);
  await db.prepare('INSERT INTO sessions (token_hash, user_id, created_at, expires_at) VALUES (?, ?, ?, ?)').bind(await sha256(token), user.id, now(), now() + SESSION_DAYS * 864e5).run();
  const h = new Headers({ location: ret || '/', 'cache-control': 'no-store' });
  h.append('set-cookie', setCookie(SESSION_COOKIE, token, SESSION_DAYS * 86400));
  h.append('set-cookie', setCookie(OAUTH_COOKIE, '', 0));
  return new Response(null, { status: 302, headers: h });
}

function notInvited(env: Env): Response {
  const page = `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Not invited yet</title>
<style>body{font:16px/1.5 system-ui,sans-serif;max-width:560px;margin:15vh auto;padding:0 20px}a{color:#0a58ca}</style></head>
<body><h1>Not invited yet</h1><p>The desk is open by invitation for now, and this account is not on the list. No account was created and nothing was stored.</p><p><a href="${env.SITE_URL}/">Back to the desk</a></p></body></html>`;
  return new Response(page, { status: 403, headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' } });
}

export async function currentUser(req: Request, env: Env): Promise<User | null> {
  // behind Cloudflare Access, the verified Access identity is the user (Access holds the list of who may enter)
  const access = accessConfig(env);
  if (access) {
    const id = await verifyAccessJwt(req.headers.get('cf-access-jwt-assertion'), access);
    if (!id) return null;
    return accessUser(env, id.sub, id.email);
  }
  const token = cookies(req)[SESSION_COOKIE];
  if (!token || token.length > 100) return null;
  const row = await env.DB.prepare('SELECT u.* FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.token_hash = ? AND s.expires_at > ?').bind(await sha256(token), now()).first<User>();
  return row && !row.disabled ? row : null;
}

/** The desk account for a Cloudflare Access identity, created on first sight. */
async function accessUser(env: Env, sub: string, email: string | null): Promise<User | null> {
  const db = env.DB;
  const key = sub || `email:${email ?? ''}`;
  let u = await db.prepare('SELECT * FROM users WHERE provider = ? AND provider_id = ?').bind('access', key).first<User>();
  if (!u) {
    await db.prepare('INSERT OR IGNORE INTO users (id, provider, provider_id, email, name, created_at) VALUES (?, ?, ?, ?, ?, ?)').bind(randomToken(12), 'access', key, email, email, now()).run();
    u = await db.prepare('SELECT * FROM users WHERE provider = ? AND provider_id = ?').bind('access', key).first<User>();
  }
  return u && !u.disabled ? u : null;
}

export async function requireUser(req: Request, env: Env): Promise<User> {
  const u = await currentUser(req, env);
  if (!u) throw new HttpError(401, 'Please sign in.');
  return u;
}

export async function signOut(req: Request, env: Env): Promise<Response> {
  const token = cookies(req)[SESSION_COOKIE];
  if (token) await env.DB.prepare('DELETE FROM sessions WHERE token_hash = ?').bind(await sha256(token)).run();
  return new Response(JSON.stringify({ ok: true }), { headers: { 'content-type': 'application/json', 'set-cookie': setCookie(SESSION_COOKIE, '', 0), 'cache-control': 'no-store' } });
}

export function isAdmin(env: Env, u: User): boolean {
  const admins = (env.ADMIN_EMAILS || '').toLowerCase().split(',').map(s => s.trim()).filter(Boolean);
  return !!u.email && admins.includes(u.email.toLowerCase()) && (u.provider === 'google' || u.provider === 'github' || u.provider === 'dev' || u.provider === 'access');
}
