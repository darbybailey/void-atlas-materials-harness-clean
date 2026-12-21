# Data schema

Empty harness copy. Field names match `packages/core/src/types.ts`. A missing value is `null`. Empty catalog files keep the column keys with zero rows.

Load a filled desk by replacing files in `data/example/` with open tables of the same shape, then run `npm run build`. Keep catalog files empty if you only need the calculation core and the boot element table.

## elements.json

An array of element rows. This copy ships 118 rows so the page can boot. See `DATA_REMAINING.md` for what was kept and stripped.

Each row carries:

| Field | Meaning |
|---|---|
| `sym`, `name`, `Z`, `block`, `period`, `group`, `mass` | identity |
| `state`, `X`, `haz`, `uses` | room-temperature state, electronegativity, hazards, uses |
| `rho`, `rho_basis` | density, where present |
| `K`, `G`, `V_L`, `Z_L`, `tier`, `basis` | mechanical values that remain after unverified rows were omitted |
| `mech` | source, method, temperature, phase, and any remaining note |
| `ox` | oxidation-state statistics |
| `scale` | Mendeleev, Pettifor, and Glawe numbers, where present |
| `mu` | mass attenuation, cm²/g, at `meta.energies_keV` |
| `price` | unused legacy field; empty on every row in this copy |
| `src.pr` | USGS MCS price object, where USGS gives a usable value. `elementPrice()` reads this field only. |
| `src.lv`, `src.nir`, `src.crit`, `src.cn` | US production level, import reliance, critical-mineral flag, export-control notes |
| `src.g`, `src.en` | empty in this copy; life-cycle values were stripped |
| `risk`, `conc`, `top3`, `recyc`, `subst` | empty in this copy; supply-risk scores were stripped |
| `crit`, `crit_note`, `imp`, `imp_note` | critical-mineral and import notes |
| `uses` | empty in this copy |
| `BE_A` | empty in this copy |

## known.json

Columns, one array per field, equal length:

`f`, `K`, `G`, `rho`, `debye`, `gap`, `above`, `oq`, `oqh`, `mpd`, `gapx`, `gapxs`, `kap`, `alpha`, `dec2`.

This copy ships empty arrays.

## cands_1.json, cands_2.json

Candidate columns:

`f`, `ea`, `ef`, `z`, `rho`, `K`, `G`, `gp`, `gap`, `dec`, `dd`, `ad`, `cb`, `sp`, `run`, `ea2`, `dec2`, `oq`, `oqh`, `mp`, `mpd`.

This copy ships empty arrays. The page concatenates the two files.

## near.json

`note` (optional), `f`, `ef`, `eh`. Energies in the file are meV/atom. `eh` 0 means on the hull of that composition's own system.

This copy ships empty arrays. Hull checks then report `Reference data unavailable`.

## phases.json

`original`: string array. `rebuilt`: `{ f, ef }` rows. This copy ships both empty.

## reference_gaps.json

Object keyed by chemical system. This copy ships `{}`.

## meta.json

Build metadata. This copy sets `version` `0.1.0`, `edition` `empty-harness`, `known_basis` `open`. `stats` records zero compounds, zero candidates, zero near-hull rows, and 118 elements. `energies_keV` is `[60, 100, 140, 662]`. `sources` lists the remaining boot-table sources.

## standards.json

`version`, `checked`, `standards`, `steps`, `uses`. Each standard has organisation, designation, title, short scope, URL, and access. Step stages in this copy are `compute`, `identify`, `measure`, and `qualify`. This library lists ASTM, IEC, MMPDS, CMH-17, and DOE/NREL entries.

## manifest.json

Written by `scripts/copy-data.mjs` into `apps/web/public/data`. Records `built` and, for each copied file, `bytes` and `sha256`.
