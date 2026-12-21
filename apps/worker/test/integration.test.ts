/**
 * End-to-end tests against `wrangler dev --local` with the local-only dev sign-in, the mock Claude and the test
 * values from .dev.vars (copied from .dev.vars.example). Run the server first:
 *   npm run db:migrate:local -w apps/worker && npm run dev -w apps/worker
 * The tests skip themselves when no server answers.
 */
import { createHmac } from 'node:crypto';
import { describe, expect, it } from 'vitest';

const BASE = process.env.DESK_URL ?? 'http://localhost:8787';
const ORIGIN = { origin: BASE };
const WHSEC = 'whsec_local_test_only_0123456789abcdef';

async function up(): Promise<boolean> { try { return (await fetch(`${BASE}/api/health`)).ok; } catch { return false; } }
const live = await up();
const d = live ? describe : describe.skip;

async function signIn(email: string): Promise<{ status: number; cookie: string | null }> {
  const r = await fetch(`${BASE}/auth/dev/start?email=${encodeURIComponent(email)}`, { redirect: 'manual' });
  const set = r.headers.getSetCookie?.() ?? [];
  const c = set.map(s => s.split(';')[0]).find(s => s.startsWith('__Host-desk_session=') && s.length > 25) ?? null;
  return { status: r.status, cookie: c };
}
const as = (cookie: string, extra: Record<string, string> = {}) => ({ cookie, ...ORIGIN, 'content-type': 'application/json', ...extra });
const post = (path: string, cookie: string, body: unknown) => fetch(`${BASE}${path}`, { method: 'POST', headers: as(cookie), body: JSON.stringify(body) });

function stripeHeader(payload: string) {
  const t = Math.floor(Date.now() / 1000);
  return `t=${t},v1=${createHmac('sha256', WHSEC).update(`${t}.${payload}`).digest('hex')}`;
}

d('hosted desk', () => {
  let admin = '', tester = '', testerId = '', adminId = '';
  const stamp = Date.now().toString(36);
  const testerEmail = `tester-${stamp}@example.test`;

  it('reports health with every switch off by default except the test settings', async () => {
    const h = await (await fetch(`${BASE}/api/health`)).json();
    expect(h.desk).toBe(true);
    expect(h.version).toBe('0.1.0');
    expect(h.gate).toBe(true);
    expect(h.features).toEqual({ answers: 'admin', payments: false, dataApi: false });
  });

  it('refuses the page, the scripts and every data file to a signed-out visitor (review item C5)', async () => {
    const page = await fetch(`${BASE}/`);
    expect(page.status).toBe(401);
    expect(await page.text()).toContain('Sign in');
    for (const f of ['cands_1.json', 'cands_2.json', 'known.json', 'near.json', 'elements.json', 'meta.json', 'manifest.json']) {
      const r = await fetch(`${BASE}/data/${f}`);
      expect(r.status, f).toBe(401);
      expect(r.headers.get('x-content-type-options')).toBe('nosniff');
    }
    expect((await fetch(`${BASE}/assets/index.js`)).status).toBe(401);
    expect((await fetch(`${BASE}/index.html`)).status).toBe(401);
    expect((await fetch(`${BASE}/api/me`)).status).toBe(401);
    expect((await fetch(`${BASE}/api/sets`)).status).toBe(401);
    expect((await fetch(`${BASE}/signin`)).status).toBe(200);
  });

  it('answers a badly encoded address with 400, not 500', async () => {
    expect((await fetch(`${BASE}/api/sets/%E0%A4%A`)).status).toBe(400);
  });

  it('keeps people who are not invited out, and creates nothing for them', async () => {
    const r = await signIn(`stranger-${stamp}@example.test`);
    expect(r.status).toBe(403);
    expect(r.cookie).toBeNull();
  });

  it('lets an administrator in and invite someone', async () => {
    const a = await signIn('admin@example.test');
    expect(a.status).toBe(302);
    admin = a.cookie!;
    adminId = (await (await fetch(`${BASE}/api/me`, { headers: { cookie: admin } })).json()).user.id;
    const no = await fetch(`${BASE}/api/admin/invites`, { method: 'POST', headers: { cookie: admin, 'content-type': 'application/json' }, body: JSON.stringify({ identifier: testerEmail }) });
    expect(no.status).toBe(403);   // no Origin header
    expect((await post('/api/admin/invites', admin, { identifier: testerEmail })).status).toBe(200);
  });

  it('gives an invited person free monthly credits, once', async () => {
    const t = await signIn(testerEmail);
    expect(t.status).toBe(302);
    tester = t.cookie!;
    const me = await (await fetch(`${BASE}/api/me`, { headers: { cookie: tester } })).json();
    testerId = me.user.id;
    expect(me.credits.balance).toBe(200);
    const again = await (await fetch(`${BASE}/api/me`, { headers: { cookie: tester } })).json();
    expect(again.credits.balance).toBe(200);
  });

  it('gives the page and the data to a signed-in person, never for shared caches', async () => {
    const page = await fetch(`${BASE}/`, { headers: { cookie: tester } });
    expect(page.status).toBe(200);
    expect(await page.text()).toContain('<div id="app"');
    const data = await fetch(`${BASE}/data/near.json`, { headers: { cookie: tester } });
    expect(data.status).toBe(200);
    expect(data.headers.get('cache-control')).toBe('private, no-store');
    expect(data.headers.get('x-content-type-options')).toBe('nosniff');
    expect((await data.json()).f.length).toBe(0);
  });

  it('saves, lists and deletes a combination, and rejects bad shapes', async () => {
    const set = { id: 'set_abcd1234', name: 'Fluorides', items: [{ kind: 'material', ref: 'KMgF3' }, { kind: 'system', ref: 'F-K-Mg' }], created: 1, updated: 2 };
    expect((await fetch(`${BASE}/api/sets/${set.id}`, { method: 'PUT', headers: as(tester), body: JSON.stringify(set) })).status).toBe(200);
    expect((await fetch(`${BASE}/api/sets/${set.id}`, { method: 'PUT', headers: as(tester), body: JSON.stringify({ ...set, items: 'x' }) })).status).toBe(400);
    expect((await fetch(`${BASE}/api/sets/other_id`, { method: 'PUT', headers: as(tester), body: JSON.stringify(set) })).status).toBe(400);
    const list = await (await fetch(`${BASE}/api/sets`, { headers: { cookie: tester } })).json();
    expect(list.sets.map((s: any) => s.name)).toContain('Fluorides');
    expect((await fetch(`${BASE}/api/sets/${set.id}`, { method: 'DELETE', headers: as(tester) })).status).toBe(200);
  });

  it('keeps Claude answers for administrators only', async () => {
    const r = await post('/api/ask', tester, { messages: [{ role: 'user', content: 'Is ErF3 stable?' }] });
    expect(r.status).toBe(403);
  });

  it('runs a two-round Claude answer for an administrator and charges credits for it', async () => {
    const start = (await (await fetch(`${BASE}/api/me`, { headers: { cookie: admin } })).json()).credits.balance;
    const r1 = await (await post('/api/ask', admin, { messages: [{ role: 'user', content: 'Is ErF3 stable?' }] })).json();
    expect(r1.stop_reason).toBe('tool_use');
    expect(r1.credits).toBeGreaterThan(0);
    const call = r1.content.find((c: any) => c.type === 'tool_use');
    const r2 = await (await post('/api/ask', admin, { messages: [{ role: 'user', content: 'Is ErF3 stable?' }, { role: 'assistant', content: r1.content }, { role: 'user', content: [{ type: 'tool_result', tool_use_id: call.id, content: '{"formula":"ErF3"}' }] }] })).json();
    expect(r2.stop_reason).toBe('end_turn');
    expect(r2.balance).toBe(start - r1.credits - r2.credits);
  });

  it('refuses tools the desk does not offer', async () => {
    const r = await post('/api/ask', admin, { messages: [{ role: 'user', content: 'hi' }, { role: 'assistant', content: [{ type: 'tool_use', id: 'x', name: 'run_shell', input: {} }] }, { role: 'user', content: 'go' }] });
    expect(r.status).toBe(400);
  });

  it('never lets simultaneous questions overdraw the credits (review item C2)', async () => {
    const question = { messages: [{ role: 'user', content: 'Is KMgF3 stable?' }] };
    const bal = async () => (await (await fetch(`${BASE}/api/me`, { headers: { cookie: admin } })).json()).credits.balance;
    expect((await post('/api/admin/credits', admin, { userId: adminId, delta: -(await bal()), note: 'test: empty' })).status).toBe(200);
    const probe = await post('/api/ask', admin, question);
    expect(probe.status).toBe(402);
    const needed = (await probe.json()).needed;
    expect((await post('/api/admin/credits', admin, { userId: adminId, delta: needed, note: 'test: one hold' })).status).toBe(200);
    for (let trial = 0; trial < 3; trial++) {
      if (trial) expect((await post('/api/admin/credits', admin, { userId: adminId, delta: needed - (await bal()), note: 'test: refill' })).status).toBe(200);
      const res = await Promise.all(Array.from({ length: 8 }, () => post('/api/ask', admin, question)));
      expect(res.filter(r => r.status === 200).length, `trial ${trial}`).toBe(1);
      expect(res.filter(r => r.status === 402).length).toBe(7);
      expect(await bal()).toBeGreaterThanOrEqual(0);
    }
  });

  it('keeps payments and the data API off (Step 2)', async () => {
    const payload = JSON.stringify({ id: `evt_${stamp}`, type: 'invoice.paid', data: { object: {} } });
    expect((await fetch(`${BASE}/api/stripe/webhook`, { method: 'POST', headers: { 'stripe-signature': stripeHeader(payload), 'content-type': 'application/json' }, body: payload })).status).toBe(404);
    expect((await post('/api/billing/checkout', tester, { plan: 'premium' })).status).toBe(404);
    expect((await post('/api/keys', tester, { name: 'x' })).status).toBe(404);
    expect((await fetch(`${BASE}/api/v1/material?formula=KMgF3`, { headers: { authorization: 'Bearer vad_wrongwrongwrongwrongwrong' } })).status).toBe(404);
  });

  it('holds team invitations for an administrator while the desk is invitation-only (review item C3)', async () => {
    expect((await post('/api/admin/plan', tester, { userId: testerId, plan: 'premium' })).status).toBe(403);
    expect((await post('/api/admin/plan', admin, { userId: testerId, plan: 'premium' })).status).toBe(200);
    const team = await (await post('/api/teams', tester, { name: 'Shielding group' })).json();
    expect(team.id).toBeTruthy();
    const friendEmail = `friend-${stamp}@example.test`;
    const inv = await (await post(`/api/teams/${team.id}/invite`, tester, { identifier: friendEmail })).json();
    expect(inv.needsApproval).toBe(true);
    expect((await signIn(friendEmail)).status).toBe(403);
    const overview = await (await fetch(`${BASE}/api/admin`, { headers: { cookie: admin } })).json();
    expect(overview.pendingTeamInvites.map((x: any) => x.identifier)).toContain(friendEmail);
    expect((await post('/api/admin/invites', admin, { identifier: friendEmail })).status).toBe(200);
    const f = await signIn(friendEmail);
    expect(f.status).toBe(302);
    const set = { id: 'team_set_1', name: 'Shared shields', items: [{ kind: 'material', ref: 'W' }], created: 1, updated: 1 };
    expect((await fetch(`${BASE}/api/teams/${team.id}/sets/${set.id}`, { method: 'PUT', headers: as(f.cookie!), body: JSON.stringify(set) })).status).toBe(200);
    const list = await (await fetch(`${BASE}/api/teams/${team.id}/sets`, { headers: { cookie: tester } })).json();
    expect(list.sets[0].name).toBe('Shared shields');
    expect((await fetch(`${BASE}/api/teams/${team.id}/sets`, { headers: { cookie: admin } })).status).toBe(403);
  });

  it('deletes an account on request, after which its old session gets nothing', async () => {
    expect((await signIn(`gone-${stamp}@example.test`)).status).toBe(403);   // not invited
    await post('/api/admin/invites', admin, { identifier: `gone-${stamp}@example.test` });
    const h = await signIn(`gone-${stamp}@example.test`);
    const set = { id: 'set_gone_1', name: 'x', items: [], created: 1, updated: 1 };
    await fetch(`${BASE}/api/sets/${set.id}`, { method: 'PUT', headers: as(h.cookie!), body: JSON.stringify(set) });
    expect((await fetch(`${BASE}/data/cands_1.json`, { headers: { cookie: h.cookie! } })).status).toBe(200);
    expect((await fetch(`${BASE}/api/me`, { method: 'DELETE', headers: as(h.cookie!) })).status).toBe(200);
    expect((await fetch(`${BASE}/api/me`, { headers: { cookie: h.cookie! } })).status).toBe(401);
    expect((await fetch(`${BASE}/data/cands_1.json`, { headers: { cookie: h.cookie! } })).status).toBe(401);
    expect((await fetch(`${BASE}/`, { headers: { cookie: h.cookie! } })).status).toBe(401);
  });

  it('signs out, after which the data is refused', async () => {
    expect((await fetch(`${BASE}/auth/logout`, { method: 'POST', headers: as(tester) })).status).toBe(200);
    expect((await fetch(`${BASE}/api/me`, { headers: { cookie: tester } })).status).toBe(401);
    expect((await fetch(`${BASE}/data/known.json`, { headers: { cookie: tester } })).status).toBe(401);
  });
});
