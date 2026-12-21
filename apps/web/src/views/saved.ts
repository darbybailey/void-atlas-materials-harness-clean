/** Saved combinations: named sets of compounds, elements, systems and searches, private to the person. */
import { useEffect, useState } from 'preact/hooks';
import { html } from '../ui.ts';
import type { HostedBackend, SavedSet, Team } from '../backend.ts';
import { newId } from '../backend.ts';
import { backend, needId, params, S, say, setFocus, shortlist, tick, view } from '../state.ts';

export function SavedView() {
  const b = backend.value;
  void tick.value;
  const [sets, setSets] = useState<SavedSet[] | null>(null);
  const [err, setErr] = useState('');
  const [confirm, setConfirm] = useState<string | null>(null);
  const hb = b?.kind === 'hosted' && b.user() ? (b as HostedBackend) : null;
  const [teams, setTeams] = useState<Team[]>([]);
  const [space, setSpace] = useState<string>('');            // '' = personal, else a team id
  const [teamName, setTeamName] = useState('');
  const [invitee, setInvitee] = useState('');
  useEffect(() => { if (hb) hb.teams().then(setTeams).catch(() => setTeams([])); }, [hb, tick.value]);
  const ops = {
    list: () => (space && hb ? hb.teamSets(space) : b!.listSets()),
    save: (s: SavedSet) => (space && hb ? hb.saveTeamSet(space, s).then(() => {}) : b!.saveSet(s)),
    del: (id: string) => (space && hb ? hb.deleteTeamSet(space, id).then(() => {}) : b!.deleteSet(id))
  };
  const load = async () => { if (!b) return; try { setSets(await ops.list()); setErr(''); } catch (e) { setErr(e instanceof Error ? e.message : 'Could not load saved sets.'); setSets([]); } };
  useEffect(() => { void load(); }, [b, tick.value, space]);
  const update = async (s: SavedSet, patch: Partial<SavedSet>) => {
    const next = { ...s, ...patch, updated: Date.now() };
    setSets(prev => (prev ?? []).map(x => (x.id === s.id ? next : x)));
    try { await ops.save(next); } catch { say('Could not save that change.'); }
  };
  const remove = async (id: string) => { try { await ops.del(id); setSets(prev => (prev ?? []).filter(x => x.id !== id)); say('Deleted.'); } catch { say('Could not delete.'); } setConfirm(null); };
  const fromWorking = async () => {
    if (!shortlist.value.length) { say('The working set is empty.'); return; }
    const s: SavedSet = { id: newId(), name: `Set of ${shortlist.value.length}, ${new Date().toLocaleDateString()}`, items: shortlist.value.map(x => ({ kind: 'material', ref: x })), created: Date.now(), updated: Date.now() };
    try { await ops.save(s); setSets(prev => [s, ...(prev ?? [])]); } catch { say('Could not save.'); }
  };
  const copyTo = async (s: SavedSet, teamId: string) => { try { await hb!.saveTeamSet(teamId, { ...s, id: newId(), updated: Date.now() }); say('Shared with the team'); } catch (e: any) { say(e.message); } };
  const team = teams.find(t => t.id === space);
  const where = space ? 'Shared with everyone in this team.' : b?.kind === 'artifact' ? (b.user() ? 'Stored with this page and readable only by you.' : 'Kept in this browser until the page can tell who you are.') : b?.kind === 'hosted' ? (b.user() ? 'Stored in your account.' : 'Sign in to keep saved sets in your account.') : 'Kept in this browser only.';
  return html`<div class="view scrolly" style="position:absolute;inset:0"><div class="sets">
    <div class="row" style="justify-content:space-between"><div><h2>Saved combinations</h2><p class="muted small" style="margin:4px 0 0">${where}</p></div>
      <button class="primary" onClick=${fromWorking} disabled=${!shortlist.value.length}>Save the working set (${shortlist.value.length})</button></div>
    ${hb ? html`<div class="row"><label class="small" for="space">Space</label><select id="space" value=${space} onChange=${(e: any) => setSpace(e.currentTarget.value)}><option value="">Personal</option>${teams.map(t => html`<option value=${t.id}>${t.name} (team of ${t.members})</option>`)}</select>
      ${hb.features.teams ? html`<form class="row" onSubmit=${async (e: Event) => { e.preventDefault(); try { await hb.createTeam(teamName); setTeamName(''); setTeams(await hb.teams()); say('Team created'); } catch (er: any) { say(er.message); } }}><input aria-label="New team name" placeholder="New team name" value=${teamName} onInput=${(e: any) => setTeamName(e.currentTarget.value)}/><button class="small" type="submit">Create a team</button></form>` : ''}</div>` : ''}
    ${team?.role === 'owner' ? html`<form class="row" onSubmit=${async (e: Event) => { e.preventDefault(); try { const r: any = await hb!.inviteTeam(team.id, invitee); setInvitee(''); say(r.joined ? 'Added to the team' : 'Invited; they join at their first sign-in'); } catch (er: any) { say(er.message); } }}>
      <label class="small" for="team-invite">Invite to ${team.name}</label><input id="team-invite" placeholder="email, orcid:0000-…, or github:login" value=${invitee} onInput=${(e: any) => setInvitee(e.currentTarget.value)}/><button class="small" type="submit">Invite</button></form>` : ''}
    ${err ? html`<p class="notice">${err}</p>` : ''}
    ${sets == null ? html`<p class="muted">Loading…</p>` : !sets.length ? html`<div class="notice">No saved combinations yet. Add compounds to the working set with the + buttons, from the map's menu or from a dossier, then save them here. A set keeps the search and its settings with it.</div>` : ''}
    ${(sets ?? []).map(s => html`<div class="set">
      <input aria-label="Set name" value=${s.name} onChange=${(e: any) => update(s, { name: e.currentTarget.value.slice(0, 120) })} style="font-weight:800"/>
      <div class="pills">${s.items.map(it => html`<button class="pill" onClick=${() => { if (it.kind === 'element') setFocus({ kind: 'element', sym: it.ref }); else if (it.kind === 'system') setFocus({ kind: 'system', key: it.ref }); else { const m = S.materialFor(it.ref); if (m) setFocus(m.id >= 0 ? { kind: 'material', id: m.id } : { kind: 'formula', f: it.ref }); } }}>${it.ref}</button>`)}</div>
      <textarea aria-label="Notes" rows="2" placeholder="Notes" value=${s.notes ?? ''} onChange=${(e: any) => update(s, { notes: e.currentTarget.value.slice(0, 4000) })}></textarea>
      <div class="row">
        <button class="small" onClick=${() => { shortlist.value = s.items.filter(i => i.kind === 'material').map(i => i.ref); say('Loaded into the working set'); }}>Load into the working set</button>
        ${s.context?.needId ? html`<button class="small" onClick=${() => { needId.value = s.context!.needId!; params.value = s.context!.params ?? {}; view.value = 'table'; }}>Reopen its search</button>` : ''}
        <button class="small" onClick=${() => { shortlist.value = s.items.filter(i => i.kind === 'material').map(i => i.ref); view.value = 'matrix'; }}>Compare in the matrix</button>
        ${b?.canDownload() ? html`<button class="small" onClick=${async () => { const ok = await b!.download(`${s.name.replace(/[^\w .-]+/g, '').slice(0, 60) || 'set'}.json`, JSON.stringify(s, null, 1)); say(ok ? 'Saved the file' : 'The download was not saved.'); }}>Download</button>` : ''}
        ${hb && !space && teams.length ? html`<select aria-label="Share with a team" onChange=${(e: any) => { if (e.currentTarget.value) { void copyTo(s, e.currentTarget.value); e.currentTarget.value = ''; } }}><option value="">Share with a team…</option>${teams.map(t => html`<option value=${t.id}>${t.name}</option>`)}</select>` : ''}
        ${confirm === s.id ? html`<span class="row"><span class="small">Delete this set?</span><button class="small" onClick=${() => remove(s.id)}>Delete</button><button class="small" onClick=${() => setConfirm(null)}>Keep</button></span>` : html`<button class="small ghost" onClick=${() => setConfirm(s.id)}>Delete…</button>`}
      </div>
      <span class="faint small">Updated ${new Date(s.updated).toLocaleString()}</span>
    </div>`)}
  </div></div>`;
}
