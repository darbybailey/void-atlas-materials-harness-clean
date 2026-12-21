/** Preact with htm templates (no build step for markup), and small shared pieces. */
import { h, type ComponentChildren } from 'preact';
import htm from 'htm';

export const html = htm.bind(h);

export const fmt = (v: number | null | undefined, sig = 3): string => {
  if (v == null || !isFinite(v)) return '—';
  const a = Math.abs(v);
  if (a !== 0 && (a < 0.01 || a >= 1e5)) return v.toExponential(2);
  return String(+v.toPrecision(sig));
};

export const fmtSigned = (v: number | null | undefined, digits = 3) => (v == null ? '—' : (v > 0 ? '+' : v < 0 ? '−' : '') + Math.abs(v).toFixed(digits));

export function Status({ s }: { s: string }) {
  const label: Record<string, string> = { pass: 'pass', warn: 'check', fail: 'fail', info: 'note', unknown: 'unknown' };
  return html`<span class=${'st ' + s}>${label[s] ?? s}</span>`;
}

export function Dot({ ev }: { ev: string }) { return html`<span class=${'dot ev-' + ev.replace(' ', '')} aria-hidden="true"></span>`; }

export const EV_LABEL: Record<string, string> = { 'in use': 'element', measured: 'measured', computed: 'computed', hypothetical: 'hypothetical' };
export const evKey = (ev: string) => (ev === 'in use' ? 'element' : ev);

export function Section({ title, children, right }: { title: string; children: ComponentChildren; right?: ComponentChildren }) {
  return html`<section class="card"><div class="row" style="justify-content:space-between"><h3>${title}</h3>${right}</div>${children}</section>`;
}

/** Plain text with paragraphs and simple "- " or "• " lists, rendered as elements (never as HTML). */
export function Prose({ text }: { text: string }) {
  const blocks = text.replace(/\r/g, '').split(/\n{2,}/);
  return html`${blocks.map(b => {
    const lines = b.split('\n');
    if (lines.every(l => /^\s*([-•*]|\d+\.)\s+/.test(l) || !l.trim())) {
      return html`<ul>${lines.filter(l => l.trim()).map(l => html`<li>${inline(l.replace(/^\s*([-•*]|\d+\.)\s+/, ''))}</li>`)}</ul>`;
    }
    return html`<p>${lines.map((l, i) => html`${i ? html`<br/>` : ''}${inline(l.replace(/^#+\s*/, ''))}`)}</p>`;
  })}`;
}

/** **bold** spans only; everything else stays plain text. */
function inline(s: string) {
  const parts = s.split(/(\*\*[^*]+\*\*)/g);
  return parts.map(p => (p.startsWith('**') && p.endsWith('**') ? html`<b>${p.slice(2, -2)}</b>` : p));
}
