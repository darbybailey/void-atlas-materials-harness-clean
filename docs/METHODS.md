# Methods

This empty copy uses the same calculation core as the desk. Derived elastic, acoustic, hardness, toughness, and attenuation values are computed from the moduli, density, and composition in the loaded tables.

The map is a Pettifor composition ring, not a property-space plot.

## Derived values

From bulk modulus \(K\), shear modulus \(G\), and density \(\rho\):

- \(V_L = \sqrt{(K + 4G/3)/\rho}\), \(V_S = \sqrt{G/\rho}\)
- \(Z_L = \rho V_L\)
- Young's modulus \(E = 9KG/(3K+G)\), Poisson's ratio \(\nu = (3K-2G)/(2(3K+G))\), Pugh ratio \(K/G\)
- Debye temperature from the Anderson mean sound speed
- Chen, Tian, and Mazhnik–Oganov hardness
- Niu fracture toughness for non-metals, with the \(10^{-6}\) conversion from cm³ to m³ on atomic volume

Voigt–Reuss–Hill averaging is the intended route where single-crystal elastic constants are recorded. This empty harness ships no compound `cij` records, and the boot element table has no `cij` records, so this copy does not compute VRH moduli for compounds.

X-ray mass attenuation is the mass-weighted sum of the element tables at 60, 100, 140, and 662 keV.

Prices used by the desk come from USGS MCS values on `src.pr`. The legacy `price` field is unused and empty.

## Hull checks

`store.hullAt()` solves the convex hull of competing phases with a dense simplex, starting from the elements. That solver runs only when a near-hull table with at least one row is loaded. This copy ships an empty `near.json`, so hull checks stay empty and the dossier reports `Reference data unavailable`.

## Guardrails

Hardness search leaves out pure metals and intermetallics. A hardness-range flag is set when Poisson's ratio is above 0.3 for a non-element that has a Mazhnik–Oganov hardness.

The default radioactive filter hides compositions that contain Tc, Pm, Po, At, Rn, Fr, Ra, or an actinide.

Compositions with estimated Debye temperature below 120 K, or combined mass fraction of Hg + Ga + Cs + Rb above 25 wt%, are flagged as soft or low-melting. The flag is not applied to elements.

The ductile-metal search uses \(K/G \ge 1.75\).

## Limits

Zero-kelvin DFT inputs, where a user loads them, neglect finite-temperature effects. Empirical hardness and toughness values are screening estimates only. The desk does not predict crystal structures, damping, strength, fatigue, corrosion, durability, or printability. It does not give synthesis routes.
