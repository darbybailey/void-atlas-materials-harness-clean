# Architecture

Empty calculation harness. Not a hosted release.

This document describes the engine that ships in this copy: one shared TypeScript calculation core, a Preact page, empty catalog files, and a 118-row boot element table. A user can load their own open JSON tables in the schema in `docs/DATA_SCHEMA.md`.

## Components

```
 data/example/*.json ──▶ scripts/copy-data.mjs ──▶ apps/web/public/data
                                                      │
                                                      ▼
                 ┌──────────────── apps/web (the desk) ────────────────┐
                 │ data.ts ─▶ Store (packages/core) ─▶ views:          │
                 │   map, neighbourhood, system, matrix, results,      │
                 │   dossier, saved, account, about                    │
                 │ backend.ts: local (this copy). artifact | hosted    │
                 │   exist in source and stay unused on a static copy. │
                 └─────────────────────────────────────────────────────┘
                                      │
                                      │ optional, default off, not deployed
                                      ▼
                 ┌──────────── apps/worker (Cloudflare Worker) ─────────┐
                 │ present in the monorepo. Do not deploy from this repo.│
                 └─────────────────────────────────────────────────────┘
```

`packages/core` has no DOM or server dependencies. The page, the tests, and any later host use the same code.

| Package | Role |
|---|---|
| `packages/core` | formulas, chemistry, derived properties, store, hull solver, searches by need, ranking, dossier, hypergraph, quick answers |
| `apps/web` | Preact page. Static after `npm run build`. |
| `apps/worker` | optional hosted server from the original monorepo. Feature switches start off. Not deployed from this repository. |
| `data/example` | empty catalog files plus the boot element table |
| `standards` | designations, titles, and short scopes |
| `scripts/copy-data.mjs` | copies one data folder and `standards/standards.json` into the page, with a size and SHA-256 manifest |
| `pipeline` | no catalog builder in this copy. See `pipeline/README.md`. |

## Core modules

| File | Holds |
|---|---|
| `formula.ts` | parse a chemical formula; composition keys independent of order |
| `chemistry.ts` | classify a composition; charge balance; metal / intermetallic tests |
| `properties.ts` | derived elastic, acoustic, hardness, toughness, Debye, attenuation |
| `material.ts` | build a material record; USGS price from `src.pr`; low-melting flag |
| `table.ts` | columnar candidate storage, used only if a user loads candidate rows |
| `store.ts` | load tables; look up any formula; hull at a composition when near-hull rows exist |
| `lp.ts` | dense simplex hull solver (Bland's rule), starting from the elements |
| `stability.ts` | hull distance, evidence, flags |
| `needs.ts` | twelve searches by need, plus a custom search |
| `rank.ts` | filter and rank a pool of ids |
| `calibration.ts` | 90% ranges when a loaded `meta.json` carries calibration |
| `dossier.ts` | checks, verdict, Compute / Identify / Measure / Qualify steps |
| `hypergraph.ts` | Pettifor ring, neighbourhood, binary and ternary hull drawings |
| `ask.ts` | free `quickAnswer()` from the loaded data; seven read-only tools if a later host turns answers on |
| `export.ts` | markdown and table export of a dossier or result set |
| `version.ts` | `DESK_VERSION` written into exports |

## Page

Boot (`apps/web/src/main.ts`):

1. `loadDesk()` fetches `elements.json`, `meta.json`, `standards.json`, `known.json`, `phases.json`, `near.json`, and `reference_gaps.json`.
2. The store loads those tables. Candidate files `cands_1.json` and `cands_2.json` load in the background, in slices, into the columnar table.
3. `detectBackend()` uses the local backend on a static copy: saved sets stay in this browser; Claude answers are off; quick answers from the data still work.

Views (`apps/web/src/state.ts`): Map, Neighbourhood, System, Matrix, Results, Dossier, Saved, Account, About.

The map places elements on a ring in Pettifor order and draws each compound at the weighted average of its elements' positions. Points are drawn with WebGL, with a canvas fallback. The neighbourhood uses d3-force. System and matrix views are SVG.

A typed formula that is not in the loaded tables still becomes a user composition. Derived values are computed from whatever moduli, density, and composition the loaded tables (or the element table) provide. Missing values stay empty.

## Data in this copy

| File | This copy |
|---|---|
| `elements.json` | 118 rows so the page can boot. See `DATA_REMAINING.md`. |
| `known.json` | empty columns |
| `cands_1.json`, `cands_2.json` | empty columns |
| `near.json` | empty near-hull table |
| `phases.json` | empty |
| `reference_gaps.json` | `{}` |
| `meta.json` | `edition` empty-harness; `known_basis` open; stats 0 compounds, 0 candidates, 0 near-hull rows, 118 elements |
| `standards.json` | designations, titles, and short scopes for ASTM, IEC, MMPDS, CMH-17, and the DOE/NREL hydrogen guide |

`scripts/copy-data.mjs` defaults to `data/example`. `DESK_DATA` can point at another folder with the same schema. The copy writes `manifest.json` with sizes and SHA-256 hashes.

This copy ships no catalog builder and downloads no third-party compound tables.

### What the boot table still carries

The element table is not empty of all data. Remaining fields include identity, Pettifor scale, oxidation states, hazards, verified mechanical values where present, X-ray attenuation where present, USGS MCS 2026 prices on `src.pr` where USGS gives a usable value (70 elements), 2025 Federal Register critical-mineral flags, and `Z_L` / `V_L` on 61. Supply-risk scores and life-cycle greenhouse-gas and energy values were stripped because their compiled licences were unconfirmed. Every legacy `price` field is empty. Displayed prices come from USGS `src.pr`.

### Candidates as columns

If a user later loads candidate rows, `table.ts` keeps them as typed arrays, one per property, with NaN for a missing value. Candidate ids start at 2²⁰. Searches and the map read the arrays through a reused cursor (`store.view(id)`). `store.material(id)` builds a full object only when one is asked for. This empty harness ships zero candidate rows, so that path stays unused until tables are loaded.

### Any formula

`store.materialFor(formula)` returns the element, the known compound, the candidate, or a new composition. `store.competing(m)` and `store.hullAt()` return empty results while `nearCatalogLoaded` is false. With no near-hull table, the dossier reports `Reference data unavailable`.

## Calculation path

From bulk modulus \(K\), shear modulus \(G\), density \(\rho\), and mean atomic mass, `properties.ts` derives:

- longitudinal and shear sound speeds
- Young's modulus, Poisson's ratio, Pugh ratio \(K/G\)
- acoustic impedance \(Z_L = \rho V_L\)
- Debye temperature
- Chen, Tian, and Mazhnik–Oganov hardness
- Niu fracture toughness for non-metals
- X-ray mass attenuation from the element \(\mu/\rho\) table at 60, 100, 140, and 662 keV

Prices used in ranking and dossiers come from `elementPrice()`, which reads USGS `src.pr.usd` only.

Dossier stages in this copy are Compute, Identify, Measure, and Qualify. There is no Make stage and no synthesis-route UI.

## Searches by need

Need ids: `damping`, `target`, `light`, `hard`, `ductile`, `shield`, `solar`, `thermo`, `fast`, `insulator`, `hydrogen`, `spacerad`, `custom`.

Default filters hide radioactive compositions (Tc, Pm, Po, At, Rn, Fr, Ra, and the actinides), gases and liquids at room temperature, and molecular solids. The hardness search leaves out pure metals and intermetallics. A hardness-range flag is set when Poisson's ratio is above 0.3 for a non-element that has a Mazhnik–Oganov hardness. The ductile-metal search uses \(K/G \ge 1.75\).

With empty compound and candidate files, searches run on the 118 elements only.

## Asking a question

On this static copy, `quickAnswer()` answers from the loaded data: stability, novelty, tests, supply, price, properties, comparisons, and why a point is not in the current results. Claude answers stay off. The local backend reports that this copy has no Claude connection.

The seven read-only tools (`lookup_material`, `get_dossier`, `list_system`, `search_need`, `element_info`, `find_standard`, `compare`) remain in `packages/core` for a later host. They are not reachable from this static copy.

## Optional worker

`apps/worker` is in the tree because this harness came from the original monorepo. `wrangler.toml` starts with answers, payments, and the data interface off, and with the site gate on. Do not deploy it from this repository. See `docs/DEPLOY_CLOUDFLARE.md`, `docs/SECURITY.md`, and `docs/CREDITS_AND_PLANS.md`.

## Tests

In the desk root:

```bash
npm ci
npm test
npm run build
npm run typecheck
npm run test:server
```

`npm test` runs `packages/core` unit tests (formula, derived properties, hull geometry, hull solver) and empty-harness example tests (118 elements, empty catalogs, USGS prices only, stripped supply-risk and life-cycle fields, no Make stage, `Reference data unavailable`). `npm run build` copies `data/example` and builds the static page. Worker tests cover Access checks; the 16 integration tests need a started local worker.

## What this copy is not

- Not the closed full-catalog build.
- Not a filled open-data example with known compounds or a near-hull dump.
- Not a hosted site.
- Not a synthesis planner.

## Later scale-up

A later filled copy can load open known-compound, candidate, and near-hull tables in the same schema without changing the engine. Hosted accounts, credits, and a data interface belong to a later host. They are not part of this architecture's running path.
