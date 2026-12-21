/** Account: who is signed in, credits, plans, API keys and administration on the hosted desk; what the preview uses. */
import { useEffect, useState } from 'preact/hooks';
import { html } from '../ui.ts';
import type { ApiKey, HostedBackend, Plan } from '../backend.ts';
import { backend, say, tick } from '../state.ts';

const PROVIDER: Record<string, string> = { github: 'GitHub', google: 'Google', orcid: 'ORCID', dev: 'local test account' };

function Keys({ hb }: { hb: HostedBackend }) {
  const [keys, setKeys] = useState<ApiKey[]>([]);
  const [fresh, setFresh] = useState<string | null>(null);
  const load = () => hb.keys().then(setKeys).catch(e => say(e.message));
  useEffect(() => { void load(); }, []);
  return html`<div class="card"><h3>Data API keys</h3>
    <p class="small muted" style="margin:0">Use a key as <code>Authorization: Bearer …</code> on <code>/api/v1/material</code>, <code>dossier</code>, <code>search</code>, <code>system</code>, <code>element</code> and <code>standards</code>. A key is shown once; only its hash is stored.</p>
    ${fresh ? html`<div class="notice"><b>New key:</b> <code>${fresh}</code> <button class="small" onClick=${async () => { try { await navigator.clipboard.writeText(fresh); say('Key copied'); } catch { say('Copy was refused; select the key and copy it.'); } }}>Copy</button></div>` : ''}
    ${keys.map(k => html`<div class="row"><code>${k.prefix}…</code><span class="small">${k.name ?? ''}</span><span class="faint small">made ${new Date(k.created_at).toLocaleDateString()}${k.last_used ? `, last used ${new Date(k.last_used).toLocaleDateString()}` : ''}</span><button class="small" onClick=${async () => { await hb.revokeKey(k.id); void load(); }}>Revoke</button></div>`)}
    <button class="small" style="width:fit-content" onClick=${async () => { try { const k = await hb.createKey('desk key'); setFresh(k.key); void load(); } catch (e: any) { say(e.message); } }}>Create a key</button></div>`;
}

function Admin({ hb }: { hb: HostedBackend }) {
  const [data, setData] = useState<any>(null);
  const [ident, setIdent] = useState('');
  const load = () => hb.adminOverview().then(setData).catch(e => say(e.message));
  useEffect(() => { void load(); }, []);
  if (!data) return html`<div class="card"><h3>Administration</h3><p class="muted small">Loading…</p></div>`;
  return html`<div class="card"><h3>Administration</h3>
    <p class="small" style="margin:0">Last 30 days: ${data.last30days?.asks ?? 0} Claude answers, ${data.last30days?.credits ?? 0} credits, ${(data.last30days?.input_tokens ?? 0).toLocaleString()} input and ${(data.last30days?.output_tokens ?? 0).toLocaleString()} output tokens.</p>
    <form class="row" onSubmit=${async (e: Event) => { e.preventDefault(); try { await hb.adminInvite(ident, 'added by an administrator'); setIdent(''); void load(); say('Invited'); } catch (er: any) { say(er.message); } }}>
      <label class="small" for="invite-ident">Invite</label><input id="invite-ident" placeholder="email, orcid:0000-…, or github:login" value=${ident} onInput=${(e: any) => setIdent(e.currentTarget.value)} style="flex:1"/><button class="small primary" type="submit">Add</button></form>
    <details><summary class="small">${data.invites.length} invitations</summary>${data.invites.map((i: any) => html`<div class="row small"><span>${i.identifier}</span><span class="faint">${i.note ?? ''}</span><button class="small ghost" onClick=${async () => { await hb.adminUninvite(i.identifier); void load(); }}>Remove</button></div>`)}</details>
    <details><summary class="small">${data.users.length} accounts</summary><div class="scroll"><table><thead><tr><th>Name</th><th>Email</th><th>Plan</th><th class="num">Credits</th><th></th></tr></thead><tbody>
      ${data.users.map((u: any) => html`<tr><td>${u.name ?? ''}</td><td>${u.email ?? u.provider}</td><td>${u.plan}</td><td class="num">${u.balance}</td><td><button class="small ghost" onClick=${async () => { await hb.adminCredits(u.id, 100, 'courtesy credits'); void load(); }}>+100</button></td></tr>`)}
    </tbody></table></div></details></div>`;
}

export function AccountView() {
  const b = backend.value;
  void tick.value;
  const [plans, setPlans] = useState<Plan[]>([]);
  useEffect(() => { if (b?.plans) void b.plans().then(setPlans); }, [b]);
  if (!b) return html`<div class="empty"><p>Starting…</p></div>`;
  const u = b.user(), c = b.credits();
  if (b.kind === 'artifact') return html`<div class="view scrolly" style="position:absolute;inset:0"><div class="sets">
    <h2>Account</h2>
    <div class="card"><p style="margin:0">${u ? html`You are viewing this desk inside Claude${u.name ? ` as ${u.name}` : ''}.` : 'This desk is running inside Claude.'}</p>
      <p class="small muted" style="margin:0">Questions to Claude use your own Claude plan, and the first one asks your permission. Saved combinations are stored with this page and are readable only by you.</p></div>
    <div class="card"><h3>The hosted desk</h3><p class="small" style="margin:0">The same desk also runs as its own website with sign-in (GitHub, Google or ORCID), free monthly credits for Claude answers, and paid plans with more credits, team spaces and a data API. The code is open source; see About.</p></div>
  </div></div>`;
  if (b.kind === 'local') return html`<div class="view scrolly" style="position:absolute;inset:0"><div class="sets"><h2>Account</h2>
    <div class="card"><p style="margin:0">This copy runs without a server. Saved combinations stay in this browser, and Claude answers are off; quick answers from the data still work.</p></div></div></div>`;
  const hb = b as HostedBackend;
  if (!u) return html`<div class="view scrolly" style="position:absolute;inset:0"><div class="sets"><h2>Sign in</h2>
    <div class="card"><p style="margin:0">Sign in to save combinations to your account and ask Claude with your free monthly credits.${hb.inviteOnly() ? ' Sign-up is by invitation for now; if your account is not on the list you will be told so, and nothing is stored.' : ''}</p>
      <div class="row">${hb.providers.length ? hb.providers.map((p, i) => html`<button class=${i === 0 ? 'primary' : ''} onClick=${() => hb.signIn(p)}>Sign in with ${PROVIDER[p] ?? p}</button>`) : html`<span class="muted">No sign-in method is set up on this desk yet.</span>`}</div>
      <p class="faint small" style="margin:0">The desk stores your name, a verified email address if the provider gives one, and the provider's account id, and nothing else from the provider.</p></div></div></div>`;
  return html`<div class="view scrolly" style="position:absolute;inset:0"><div class="sets">
    <div class="row" style="justify-content:space-between"><h2>${u.name || u.email || 'Your account'}</h2><span class="row">
      ${hb.features.billing ? html`<button class="small" onClick=${async () => { try { const url = await hb.portal(); if (url.startsWith('https://')) location.href = url; } catch (e: any) { say(e.message); } }}>Billing</button>` : ''}
      <button class="small" onClick=${async () => { await hb.signOut!(); say('Signed out'); }}>Sign out</button></span></div>
    <div class="card"><div class="row" style="align-items:baseline"><span style="font-size:40px;font-weight:800;background:var(--key);color:var(--keyink);padding:0 10px;border-radius:8px">${c?.balance ?? 0}</span><span>credits left</span></div>
      <p class="small muted" style="margin:0">Plan: ${c?.plan ?? 'Free'}${c?.renews ? `, renews ${new Date(c.renews).toLocaleDateString()}` : ''}. Each month the balance is topped up to ${c?.monthly ?? 0} free credits if it is lower. Maps, searches, dossiers and saving are free; only Claude answers use credits, by the amount of text read and written.</p></div>
    ${plans.length ? html`<h3>Upgrades</h3><div class="needs" style="grid-template-columns:repeat(auto-fit,minmax(200px,1fr))">${plans.map(p => html`<div class="card"><h3>${p.name}</h3><div style="font-size:22px;font-weight:800">${p.price}</div><div class="small">${p.credits.toLocaleString()} credits a month</div><ul class="small" style="margin:0;padding-left:1.1em">${p.features.map(x => html`<li>${x}</li>`)}</ul>
      <button class="primary" onClick=${async () => { const url = await hb.checkout!(p.id); if (url && url.startsWith('https://')) location.href = url; else say('Checkout is not available right now.'); }}>Choose ${p.name}</button></div>`)}</div>` : ''}
    ${hb.features.api ? html`<${Keys} hb=${hb}/>` : ''}
    ${hb.admin ? html`<${Admin} hb=${hb}/>` : ''}
    <${DeleteAccount} hb=${hb}/>
  </div></div>`;
}

function DeleteAccount({ hb }: { hb: HostedBackend }) {
  const [ask, setAsk] = useState(false);
  return html`<div class="card"><h3>Delete the account</h3>
    <p class="small muted" style="margin:0">Removes your account, saved sets, API keys, credits and question log from the desk. Teams you own are deleted with their shared sets. This cannot be undone.</p>
    ${ask ? html`<div class="row"><span class="small">Delete everything now?</span><button class="small" onClick=${async () => { try { await hb.deleteAccount(); say('Account deleted'); } catch (e: any) { say(e.message); } setAsk(false); }}>Delete my account</button><button class="small" onClick=${() => setAsk(false)}>Keep it</button></div>`
      : html`<button class="small" style="width:fit-content" onClick=${() => setAsk(true)}>Delete the account…</button>`}</div>`;
}
