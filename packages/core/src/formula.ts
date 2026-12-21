/**
 * Chemical formulas: parsing, canonical keys, display order, masses and fractions.
 *
 * Supported input: element symbols with integer or decimal counts, nested groups in (), [] or {},
 * and hydrate parts joined with "·", "•" or "*" (for example "CuSO4·5H2O" or "Ca(OH)2").
 * A full stop is read only as a decimal point, so "Fe0.5Ni0.5" works and "CuSO4.5H2O" does not.
 */

export type Composition = Map<string, number>;

export interface ParseOk { ok: true; comp: Composition; }
export interface ParseErr { ok: false; error: string; at: number; }
export type ParseResult = ParseOk | ParseErr;

const OPEN: Record<string, string> = { '(': ')', '[': ']', '{': '}' };

export function parseFormula(input: string, isElement?: (sym: string) => boolean): ParseResult {
  const src = input.replace(/\s+/g, '');
  if (!src) return { ok: false, error: 'Type a formula, for example CaF2 or Ti3AlC2.', at: 0 };
  // hydrate parts: "A·5B" means A plus 5 times B
  const total: Composition = new Map();
  let offset = 0;
  for (const raw of src.split(/[·•*]/)) {
    const lead = /^\d+(\.\d+)?/.exec(raw);
    const mult = lead ? parseFloat(lead[0]) : 1;
    const body = lead ? raw.slice(lead[0].length) : raw;
    const sub = parseSimple(body, isElement);
    if (!sub.ok) return { ok: false, error: sub.error, at: offset + (lead ? lead[0].length : 0) + sub.at };
    for (const [e, n] of sub.comp) total.set(e, (total.get(e) ?? 0) + n * mult);
    offset += raw.length + 1;
  }
  if (!total.size) return { ok: false, error: 'No elements were found.', at: 0 };
  return { ok: true, comp: total };
}

/** Parse a formula without hydrate separators. */
function parseSimple(src: string, isElement?: (sym: string) => boolean): ParseResult {
  let i = 0;
  const number = (): number | null => {
    const m = /^\d+(\.\d+)?/.exec(src.slice(i));
    if (!m) return null;
    i += m[0].length;
    return parseFloat(m[0]);
  };
  const group = (close: string | null): Composition | ParseErr => {
    const out: Composition = new Map();
    while (i < src.length) {
      const ch = src[i];
      if (close && ch === close) return out;
      if (ch in OPEN) {
        const at = i;
        i++;
        const inner = group(OPEN[ch]);
        if (!(inner instanceof Map)) return inner;
        if (src[i] !== OPEN[ch]) return { ok: false, error: `A "${ch}" is not closed.`, at };
        i++;
        const mult = number() ?? 1;
        for (const [e, n] of inner) out.set(e, (out.get(e) ?? 0) + n * mult);
        continue;
      }
      if (ch === ')' || ch === ']' || ch === '}') return { ok: false, error: `An unexpected "${ch}".`, at: i };
      const m = /^[A-Z][a-z]?/.exec(src.slice(i));
      if (!m) return { ok: false, error: `"${ch}" is not part of a formula. Element symbols start with a capital letter.`, at: i };
      const at = i;
      i += m[0].length;
      let sym = m[0];
      if (isElement && !isElement(sym)) {
        if (sym.length === 2 && isElement(sym[0])) { i -= 1; sym = sym[0]; }
        else return { ok: false, error: `"${sym}" is not an element symbol.`, at };
      }
      const n = number() ?? 1;
      if (n <= 0) return { ok: false, error: `The count for ${sym} must be above zero.`, at };
      out.set(sym, (out.get(sym) ?? 0) + n);
    }
    if (close) return { ok: false, error: 'A bracket is not closed.', at: i };
    return out;
  };
  if (!src) return { ok: false, error: 'An empty part.', at: 0 };
  const res = group(null);
  if (!(res instanceof Map)) return res;
  if (i !== src.length) return { ok: false, error: 'Unexpected characters at the end.', at: i };
  return { ok: true, comp: res };
}

const gcd = (a: number, b: number): number => (b ? gcd(b, a % b) : a);

/** Whole-number counts reduced by their greatest common divisor, or null when a count is not close to a ratio of small integers. */
export function integerCounts(comp: Composition, maxDenominator = 12): Map<string, number> | null {
  const entries = [...comp];
  for (let d = 1; d <= maxDenominator; d++) {
    const scaled = entries.map(([e, n]) => [e, n * d] as const);
    if (scaled.every(([, v]) => Math.abs(v - Math.round(v)) < 1e-6)) {
      const ints = scaled.map(([e, v]) => [e, Math.round(v)] as const);
      const g = ints.reduce((acc, [, v]) => gcd(acc, v), 0) || 1;
      return new Map(ints.map(([e, v]) => [e, v / g]));
    }
  }
  return null;
}

/** Canonical key: elements in alphabetical order with reduced integer counts, for example "Ca1F2". */
export function compKey(comp: Composition): string {
  const ints = integerCounts(comp);
  const entries = [...(ints ?? comp)].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  if (ints) return entries.map(([e, n]) => e + n).join('');
  const tot = entries.reduce((s, [, n]) => s + n, 0);
  return entries.map(([e, n]) => e + (n / tot).toFixed(4)).join('');
}

/** Chemical system key: sorted symbols joined by "-", for example "Ca-F" or "Er-F-N". */
export function systemKey(syms: Iterable<string>): string {
  return [...syms].sort().join('-');
}

export interface ElementInfo { sym: string; Z: number; mass: number; X: number | null; }

/** Display order: lower electronegativity first (cation first), then atomic number. */
export function formatFormula(comp: Composition, el: (sym: string) => ElementInfo | undefined, reduce = true): string {
  const counts = reduce ? integerCounts(comp) ?? comp : comp;
  const key = (s: string) => {
    const e = el(s);
    return [e?.X ?? 9.9, e?.Z ?? 999] as const;
  };
  const order = [...counts.keys()].sort((a, b) => {
    const [xa, za] = key(a), [xb, zb] = key(b);
    return xa - xb || za - zb;
  });
  return order.map(s => {
    const n = counts.get(s)!;
    if (Math.abs(n - 1) < 1e-9) return s;
    const txt = Math.abs(n - Math.round(n)) < 1e-9 ? String(Math.round(n)) : String(+n.toPrecision(4));
    return s + txt;
  }).join('');
}

export function atomFractions(comp: Composition): Map<string, number> {
  const tot = [...comp.values()].reduce((a, b) => a + b, 0);
  return new Map([...comp].map(([e, n]) => [e, n / tot]));
}

export function massFractions(comp: Composition, mass: (sym: string) => number): Map<string, number> {
  let tot = 0;
  for (const [e, n] of comp) tot += n * mass(e);
  return new Map([...comp].map(([e, n]) => [e, (n * mass(e)) / tot]));
}

/** Mean atomic mass in g/mol per atom. */
export function meanAtomicMass(comp: Composition, mass: (sym: string) => number): number {
  let atoms = 0, m = 0;
  for (const [e, n] of comp) { atoms += n; m += n * mass(e); }
  return m / atoms;
}

/** Formula mass in g/mol of the formula as written. */
export function formulaMass(comp: Composition, mass: (sym: string) => number): number {
  let m = 0;
  for (const [e, n] of comp) m += n * mass(e);
  return m;
}
