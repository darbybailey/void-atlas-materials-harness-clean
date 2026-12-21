/** About: what the desk is, where its data comes from, and what it cannot tell you. */
import { html } from '../ui.ts';
import { S } from '../state.ts';

export function AboutView() {
  const meta = S.meta;
  const cal = meta?.calibration;
  if (S.basis.id === 'open') return OpenAbout();
  return html`<div class="view scrolly" style="position:absolute;inset:0"><article class="dossier">
    <h2 style="font-size:30px">About the Void Atlas desk</h2>
    <p>The desk puts ${S.elementIds.length} elements, ${S.knownIds.length.toLocaleString()} known compounds and ${S.candidateIds.length.toLocaleString()} candidate compositions from the Void Atlas finder in one place. Every compound is a hyperedge joining its elements: the map draws each one at the weighted average of its elements' positions around a ring ordered by the Pettifor chemical scale, the neighbourhood view draws the same hypergraph as a network around any point, the matrix draws it as rows of elements and columns of compounds, and the system view draws the convex hull of a two- or three-element system.</p>
    <section><h3>What a candidate is, and how far to trust it</h3>
      <p style="margin:0">Candidates are compositions that machine-learning models predict to be near or below the convex hull of formation energy (the lowest-energy combination of competing compounds). The formation-energy model's 90% range is about ±${((meta?.models as any)?.formation?.conformal90_halfwidth ?? 0.19).toFixed(2)} eV/atom. On the ${cal?.n ?? 347} candidates that OQMD had already computed with DFT, the model's energies were on average ${Math.abs(cal?.meanErrorMeV ?? 342)} meV/atom too low, and DFT put ${Math.round((cal?.dftNearHullShare ?? 0.294) * 100)}% of them within 0.1 eV/atom of the hull. The desk therefore never ranks a candidate as more certain for being further below the hull, and every candidate's dossier starts with a DFT check.</p></section>
    <section><h3>Data</h3><ul class="small" style="margin:0;padding-left:1.1em">
      <li>Candidates and property models: the Void Atlas finder ${meta?.finder?.version ?? ''} (${meta?.finder?.generated ?? ''}).</li>
      <li>Reference energies: OQMD formation energies (2018 snapshot, as copied in the open CrabNet benchmark, MIT licence), lowest per composition, with ${meta?.reference?.numerical_failures_removed?.length ?? 0} numerical failures below −5 eV/atom removed. The finder's original reference list had dropped every binary compound below about −4.16 eV/atom; the desk rebuilds hull distances against the full list.</li>
      <li>Materials Project compositions and decomposition energies: the Bartel et al. 2020 benchmark set. Measured band gaps: Zhuo, Mansouri Tehrani and Brgoch 2018. Thermal data for known compounds: AFLOW AGL.</li>
      <li>Oxidation states: SMACT 4 (MIT licence), ICSD 2024 list. X-ray attenuation: Elam, Ravel and Sieber tables via xraydb (MIT licence).</li>
      <li>Prices and US production: USGS Mineral Commodity Summaries 2026. Critical minerals: the 2025 US list (Federal Register, 7 November 2025). Chinese export controls: MOFCOM announcements, checked ${(meta?.sourcing_meta as any)?.controls_checked ?? ''}.</li>
      <li>Standards: ${S.standards?.standards.length ?? 0} ASTM, IEC, MMPDS, CMH-17 and energy-department documents, each checked on its publisher's page on ${S.standards?.checked ?? ''}. Only designations, titles and short scopes in our own words are shown.</li></ul></section>
    <section><h3>What the desk cannot tell you</h3><p style="margin:0">It does not predict crystal structures, damping, strength, fatigue or corrosion. Export-control notes describe published rules and their dates; they are not legal advice. Claude's answers can be wrong; the desk gives Claude the same data through tools and shows what it looked up.</p></section>
    <section><h3>Status</h3><p style="margin:0">Empty calculation harness. The code is licensed under the Apache 2.0 licence.</p></section>
  </article></div>`;
}

/** About for the open example data: no candidates, and the sources listed in the data's own metadata. */
function OpenAbout() {
  const meta: any = S.meta ?? {};
  const sources: string[] = Array.isArray(meta.sources) ? meta.sources : [];
  return html`<div class="view scrolly" style="position:absolute;inset:0"><article class="dossier">
    <h2 style="font-size:30px">About the Void Atlas desk</h2>
    <p>This copy ships the calculation harness with empty data files: ${S.elementIds.length} elements so the page can boot, ${S.knownIds.length.toLocaleString()} known compounds, and ${(S.stableCount ?? 0).toLocaleString()} hull compositions. Load your own open tables. It carries no machine-learning candidates. Every compound is a hyperedge joining its elements: the map draws each one at the weighted average of its elements' positions around a ring ordered by the Pettifor chemical scale, the neighbourhood view draws the same hypergraph as a network around any point, the matrix draws it as rows of elements and columns of compounds, and the system view draws the convex hull of a two- or three-element system.</p>
    <section><h3>Data</h3><ul class="small" style="margin:0;padding-left:1.1em">
      ${sources.map(t => html`<li>${t}</li>`)}
      <li>Standards: ${S.standards?.standards.length ?? 0} ASTM, IEC, MMPDS, CMH-17 and energy-department documents, each checked on its publisher's page on ${S.standards?.checked ?? ''}. Only designations, titles and short scopes in our own words are shown.</li></ul></section>
    <section><h3>What the desk cannot tell you</h3><p style="margin:0">It does not predict crystal structures, damping, strength, fatigue, corrosion, durability or printability. Values are plain DFT calculations, not measurements, except where a measured value is shown with its source. Export-control notes describe published rules and their dates; they are not legal advice.</p></section>
    <section><h3>Licence</h3><p style="margin:0">The code is open source under the Apache 2.0 licence. This copy ships empty compound files. Remaining element-table sources are listed in NOTICE and DATA_REMAINING.md.</p></section>
  </article></div>`;
}
