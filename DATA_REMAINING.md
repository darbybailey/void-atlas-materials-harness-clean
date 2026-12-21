# What remains in the empty harness data files

This copy boots with empty catalog files. The engine cannot boot without `elements.json`, so a 118-row element table remains.

## Empty files

- `known.json`: empty columns. No compound catalog.
- `cands_1.json`, `cands_2.json`: empty columns. No candidates.
- `near.json`: empty. No near-hull dump.
- `phases.json`: empty.
- `reference_gaps.json`: `{}`.

## Element table that remains

`elements.json` has 118 rows with:

- identity: symbol, name, atomic number, block, period, group, mass
- state, electronegativity, hazards
- Pettifor, Mendeleev, and Glawe scale numbers, where the source table had them
- oxidation-state statistics
- density, where present
- mechanical values only where they were not marked unverified, including remaining `V_L` and `Z_L` on 61 elements
- X-ray mass attenuation, where present
- USGS MCS 2026 prices and import-reliance fields, where USGS gives a usable value
- 2025 Federal Register critical-mineral flags
- Chinese export-control notes cited by announcement
- DFARS specialty-metal notes, where present

The boot table is empty of catalogs. It is not empty of all data.

| Field | Non-null / true count |
|---|---|
| rows | 118 |
| `K` | 50 |
| `G` | 50 |
| `V_L` | 61 |
| `Z_L` | 61 |
| USGS `src.pr` | 70 |
| critical-mineral flag true | 59 |
| supply-risk `risk` | 0 |
| life-cycle `src.g` | 0 |
| life-cycle `src.en` | 0 |
| legacy `price` | 0 |

## What is omitted from the element table

- Wikipedia / December 2024 compilation fallback prices (CC BY-SA 4.0), 23 elements:
  H, B, O, Ne, P, Ar, Fe, Kr, Tc, Xe, Pm, Tm, Os, Po, Ac, Th, U, Np, Pu, Am, Cm, Bk, Cf.
- Legacy `price` values. Remaining prices are USGS MCS values on `src.pr` where USGS gives a usable value (70 elements). Displayed and used prices come from those USGS values.
- Unverified mechanical values (`K`, `G`, `V_L`, `Z_L`) on:
  Li, Be, Na, Ga, Se, Mo, Cd, Cs, Yb, Ir, Pt, U, Pu.
  Density remains. Te keeps measured single-crystal constants; its 2.2% impedance mismatch note remains.
- Supply-risk scores `risk`, with related `conc`, `top3`, `recyc`, and `subst`.
- Life-cycle greenhouse-gas values `src.g` and life-cycle energy values `src.en`.
- Life-cycle alternate readings in `src.alts`.
- Binding-energy fields `BE_A`, `BE_iso`, `BE_basis`.
- Element `uses` text.
- AFLOW cross-check text.
- Compound `cij` or `vrh` records.

`V_L` and `Z_L` remain on 61 elements as verified mechanical / acoustic values with sources named on the row. They are listed in NOTICE. Eleven gases keep measured or ideal-gas `V_L` / `Z_L` without `K` / `G`: H, He, N, O, F, Ne, Cl, Ar, Kr, Xe, Rn.

## Standards library

The standards library lists ASTM, IEC, MMPDS, CMH-17, and the DOE/NREL hydrogen best-practice guide. Designations, titles, and short scopes are included. Standard text is not reproduced.

## What this copy does not contain

No AFLOW data. No candidate catalog. No filled compound example. No near-hull dump. No synthesis routes. No Make stage.
