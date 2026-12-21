/**
 * The desk's server: sign-in, accounts and credits, saved sets, teams, Claude answers, payments and the data API.
 *
 * Version 0.2.0 (review items C3 and C5): every request reaches this code first
 * (run_worker_first = true in wrangler.toml), and with GATE_SITE on (the default) the page, its scripts and every
 * data file are refused to anyone who is not signed in. Payments, the data API and Claude answers are off unless
 * switched on in wrangler.toml.
 */
import type { Env } from './env.ts';
import { answersMode, dataApiOn, gateOn, isLocal, paymentsOn, planById, accessConfig } from './env.ts';
import { currentUser, finishCallback, isAdmin, providersAvailable, requireUser, signOut, startSignIn } from './auth.ts';
import { balance, monthlyTopUp, sweep } from './credits.ts';
import { handleAsk } from './ask.ts';
import { checkout, portal, publicPlans, webhook } from './billing.ts';
import { adminCredits, adminInvite, adminOverview, adminPlan, adminUninvite, createKey, createTeam, deleteSet, deleteTeamSet, inviteToTeam, listKeys, listSets, listTeams, putSet, putTeamSet, revokeKey, teamSets, userForKey } from './sets.ts';
import { apiV1 } from './apiv1.ts';
import { checkOrigin, HttpError, json } from './util.ts';

const VERSION = '0.2.0';

/** Paths anyone may reach: health, the sign-in flow and its page, and (when payments are on) the Stripe webhook. */
function isPublic(p: string, env: Env): boolean {
  if (p === '/api/health' || p === '/signin' || p.startsWith('/auth/')) return true;
  if (p === '/api/stripe/webhook' && paymentsOn(env)) return true;
  return false;
}

function signInPage(env: Env, req: Request, status = 401): Response {
  const providers = providersAvailable(env).concat(env.DEV_LOGIN === 'true' && isLocal(req) ? ['dev'] : []);
  const names: Record<string, string> = { github: 'GitHub', google: 'Google', orcid: 'ORCID', dev: 'local test account' };
  const ret = encodeURIComponent(new URL(req.url).pathname === '/signin' ? '/' : new URL(req.url).pathname);
  const access = accessConfig(env);
  const body = access
    ? '<p>This desk is reached through Cloudflare Access. Open it from the address you were given and sign in there.</p>'
    : providers.length
      ? `<p>The desk is open to invited people. Sign in with:</p><ul>${providers.map(p => `<li><a href="/auth/${p}/start?return=${ret}">${names[p] ?? p}</a></li>`).join('')}</ul>`
      : '<p>No sign-in method is set up on this desk yet.</p>';
  const page = `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Sign in · Void Atlas materials desk</title>
<style>body{font:16px/1.5 system-ui,sans-serif;max-width:560px;margin:15vh auto;padding:0 20px}a{color:#0a58ca}</style></head>
<body><h1>Sign in</h1>${body}</body></html>`;
  return new Response(page, { status, headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' } });
}

/** A static file for a signed-in person, never stored in a shared cache. */
async function gatedAsset(req: Request, env: Env): Promise<Response> {
  const r = await env.ASSETS.fetch(req);
  const h = new Headers(r.headers);
  h.set('x-content-type-options', 'nosniff');
  const p = new URL(req.url).pathname;
  h.set('cache-control', p.startsWith('/assets/') ? 'private, max-age=86400' : 'private, no-store');
  h.set('vary', 'cookie');
  return new Response(r.body, { status: r.status, statusText: r.statusText, headers: h });
}

async function route(req: Request, env: Env): Promise<Response> {
  const url = new URL(req.url);
  const p = url.pathname;
  const m = req.method;
  let seg: string[];
  try { seg = p.split('/').filter(Boolean).map(decodeURIComponent); }
  catch { throw new HttpError(400, 'The address is not properly encoded.'); }

  if (p === '/api/health') {
    return json({
      desk: true, version: VERSION, signIn: providersAvailable(env).concat(env.DEV_LOGIN === 'true' && isLocal(req) ? ['dev'] : []),
      inviteOnly: env.INVITE_ONLY === 'true', gate: gateOn(env), access: !!accessConfig(env),
      features: { answers: answersMode(env), payments: paymentsOn(env), dataApi: dataApiOn(env) }
    });
  }
  if (p === '/api/stripe/webhook' && m === 'POST') {
    if (!paymentsOn(env)) throw new HttpError(404, 'Payments are turned off on this desk.');
    return webhook(req, env);
  }
  if (seg[0] === 'api' && seg[1] === 'v1') {
    if (!dataApiOn(env)) throw new HttpError(404, 'The data API is turned off on this desk.');
    const u = await userForKey(req, env);
    if (!u) throw new HttpError(401, 'A valid API key is needed (Authorization: Bearer vad_...).');
    return apiV1(req, env, u, seg[2] ?? '');
  }

  checkOrigin(req, env.SITE_URL);

  if (seg[0] === 'auth') {
    if (accessConfig(env)) throw new HttpError(404, 'Sign-in goes through Cloudflare Access on this desk.');
    if (seg[2] === 'start' && m === 'GET') return startSignIn(req, env, seg[1]);
    if (seg[2] === 'callback' && m === 'GET') return finishCallback(req, env, seg[1]);
    if (seg[1] === 'logout' && m === 'POST') return signOut(req, env);
    throw new HttpError(404, 'Not found.');
  }
  if (p === '/signin') return signInPage(env, req, 200);

  if (p === '/api/plans' && m === 'GET') return json({ plans: publicPlans(env) });
  if (p === '/api/me' && m === 'GET') {
    const u = await currentUser(req, env);
    if (!u) return json({ user: null, inviteOnly: env.INVITE_ONLY === 'true', signIn: providersAvailable(env) }, 401);
    await monthlyTopUp(env, u.id);
    const plan = planById(env, u.plan);
    return json({
      user: { id: u.id, name: u.name ?? '', email: u.email ?? undefined, provider: u.provider },
      credits: { balance: await balance(env, u.id), monthly: Number(env.FREE_CREDITS_MONTHLY || 0), plan: plan?.name ?? 'Free', renews: u.plan_renews ? new Date(u.plan_renews).toISOString() : undefined },
      features: { api: dataApiOn(env) && !!plan?.api, teams: !!plan?.teams, billing: paymentsOn(env) && !!u.stripe_customer, answers: answersMode(env) === 'admin' && isAdmin(env, u) },
      admin: isAdmin(env, u), inviteOnly: env.INVITE_ONLY === 'true'
    });
  }

  // the page, its scripts and the data files: signed-in people only while the gate is on
  if (seg[0] !== 'api') {
    if (!gateOn(env)) {
      const r = await env.ASSETS.fetch(req);
      const h = new Headers(r.headers);
      h.set('x-content-type-options', 'nosniff');
      return new Response(r.body, { status: r.status, statusText: r.statusText, headers: h });
    }
    const u = await currentUser(req, env);
    if (!u) {
      if (p.startsWith('/data/') || p.startsWith('/assets/') || m !== 'GET') return json({ error: 'Please sign in.' }, 401);
      return signInPage(env, req);
    }
    return gatedAsset(req, env);
  }

  const u = await requireUser(req, env);

  if (p === '/api/ask' && m === 'POST') return handleAsk(req, env, u);
  if (p === '/api/me' && m === 'DELETE') {
    if (u.stripe_subscription) throw new HttpError(409, 'Cancel the paid plan under Billing first, then delete the account.');
    const db = env.DB;
    await db.batch([
      db.prepare('DELETE FROM sessions WHERE user_id = ?').bind(u.id),
      db.prepare('DELETE FROM saved_sets WHERE user_id = ?').bind(u.id),
      db.prepare('DELETE FROM api_keys WHERE user_id = ?').bind(u.id),
      db.prepare('DELETE FROM team_members WHERE user_id = ?').bind(u.id),
      db.prepare('DELETE FROM team_sets WHERE team_id IN (SELECT id FROM teams WHERE owner_id = ?)').bind(u.id),
      db.prepare('DELETE FROM team_members WHERE team_id IN (SELECT id FROM teams WHERE owner_id = ?)').bind(u.id),
      db.prepare('DELETE FROM team_invites WHERE team_id IN (SELECT id FROM teams WHERE owner_id = ?)').bind(u.id),
      db.prepare('DELETE FROM teams WHERE owner_id = ?').bind(u.id),
      db.prepare('DELETE FROM monthly_grants WHERE user_id = ?').bind(u.id),
      db.prepare('DELETE FROM credit_ledger WHERE user_id = ?').bind(u.id),
      db.prepare('DELETE FROM ask_log WHERE user_id = ?').bind(u.id),
      db.prepare('DELETE FROM users WHERE id = ?').bind(u.id)
    ]);
    return json({ ok: true }, 200, { 'set-cookie': '__Host-desk_session=; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=0' });
  }
  if (p === '/api/sets' && m === 'GET') return listSets(env, u);
  if (seg[1] === 'sets' && seg[2] && m === 'PUT') return putSet(req, env, u, seg[2]);
  if (seg[1] === 'sets' && seg[2] && m === 'DELETE') return deleteSet(env, u, seg[2]);
  if (p === '/api/teams' && m === 'GET') return listTeams(env, u);
  if (p === '/api/teams' && m === 'POST') return createTeam(req, env, u);
  if (seg[1] === 'teams' && seg[2] && seg[3] === 'invite' && m === 'POST') return inviteToTeam(req, env, u, seg[2]);
  if (seg[1] === 'teams' && seg[2] && seg[3] === 'sets' && !seg[4] && m === 'GET') return teamSets(env, u, seg[2]);
  if (seg[1] === 'teams' && seg[2] && seg[3] === 'sets' && seg[4] && m === 'PUT') return putTeamSet(req, env, u, seg[2], seg[4]);
  if (seg[1] === 'teams' && seg[2] && seg[3] === 'sets' && seg[4] && m === 'DELETE') return deleteTeamSet(env, u, seg[2], seg[4]);
  if (p === '/api/keys' && m === 'GET') return listKeys(env, u);
  if (p === '/api/keys' && m === 'POST') {
    if (!dataApiOn(env)) throw new HttpError(404, 'The data API is turned off on this desk.');
    return createKey(req, env, u);
  }
  if (seg[1] === 'keys' && seg[2] && m === 'DELETE') return revokeKey(env, u, seg[2]);
  if ((p === '/api/billing/checkout' || p === '/api/billing/portal') && m === 'POST') {
    if (!paymentsOn(env)) throw new HttpError(404, 'Payments are turned off on this desk.');
    return p.endsWith('checkout') ? checkout(req, env, u) : portal(req, env, u);
  }
  if (p === '/api/admin' && m === 'GET') return adminOverview(env, u);
  if (p === '/api/admin/invites' && m === 'POST') return adminInvite(req, env, u);
  if (seg[1] === 'admin' && seg[2] === 'invites' && seg[3] && m === 'DELETE') return adminUninvite(env, u, seg[3]);
  if (p === '/api/admin/credits' && m === 'POST') return adminCredits(req, env, u);
  if (p === '/api/admin/plan' && m === 'POST') return adminPlan(req, env, u);
  throw new HttpError(404, 'Not found.');
}

export default {
  async fetch(req: Request, env: Env): Promise<Response> {
    try {
      const p = new URL(req.url).pathname;
      if (!isPublic(p, env) && accessConfig(env) && !(await currentUser(req, env))) {
        // behind Cloudflare Access, nothing but the public paths answers without a valid Access token
        return json({ error: 'A valid Cloudflare Access sign-in is needed.' }, 403);
      }
      return await route(req, env);
    } catch (e) {
      if (e instanceof HttpError) return json({ error: e.message }, e.status, { 'x-content-type-options': 'nosniff' });
      console.error(e);
      return json({ error: 'Something went wrong on the server.' }, 500, { 'x-content-type-options': 'nosniff' });
    }
  },
  async scheduled(_event: ScheduledController, env: Env): Promise<void> {
    await sweep(env);
  }
} satisfies ExportedHandler<Env>;
