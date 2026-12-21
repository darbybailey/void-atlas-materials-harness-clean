/**
 * The element ring map. Elements sit on a circle in Pettifor order; every compound is drawn at the weighted
 * average of its elements' positions, so each compound is a hyperedge made visible as a point. Bulk points are
 * drawn with WebGL (with a canvas fallback); labels, hyperedge spokes and highlights on a 2D overlay.
 */
import { useEffect, useRef, useState } from 'preact/hooks';
import { effect } from '@preact/signals';
import type { Material, Ring } from '@void-atlas/core';
import { elementRing, evidenceOf, layoutPoints, materialPoint, pointOf, PointGrid, SCALE_TEXT } from '@void-atlas/core';
import { html } from '../ui.ts';
import { addToShortlist, ask, candidatesReady, colorMode, focus, hoverId, rankIndex, ranked, S, setFocus, tick, view } from '../state.ts';
import { candidateProgress } from '../data.ts';

type RGBA = [number, number, number, number];

function resolveColors(host: HTMLElement): Record<string, RGBA> {
  const names = ['ink', 'soft', 'faint', 'line', 'el', 'meas', 'comp', 'hypo', 'stop', 'warn', 'focus', 'bg', 'key', 'pass'];
  const out: Record<string, RGBA> = {};
  const probe = document.createElement('span');
  probe.style.display = 'none';
  host.append(probe);
  for (const n of names) {
    probe.style.color = `var(--${n})`;
    const c = getComputedStyle(probe).color;
    const m = c.match(/[\d.]+/g)?.map(Number) ?? [128, 128, 128, 1];
    out[n] = [m[0], m[1], m[2], Math.round((m[3] ?? 1) * 255)];
  }
  probe.remove();
  return out;
}

const VS = `attribute vec2 p; attribute vec4 c; attribute float s;
uniform vec2 uCenter; uniform float uR; uniform vec2 uView; uniform float uScale; uniform vec2 uOff; uniform float uDpr;
varying vec4 vc;
void main(){ vec2 px = uCenter + p * uR * uScale + uOff; vec2 clip = px / uView * 2.0 - 1.0; gl_Position = vec4(clip.x, -clip.y, 0.0, 1.0); gl_PointSize = s * uDpr; vc = c; }`;
const FS = `precision mediump float; varying vec4 vc;
void main(){ vec2 d = gl_PointCoord - 0.5; float r = length(d); if (r > 0.5) discard; float a = smoothstep(0.5, 0.38, r); gl_FragColor = vec4(vc.rgb, vc.a * a); }`;

class Renderer {
  gl: WebGLRenderingContext | null = null;
  ctx2: CanvasRenderingContext2D;
  overlay: HTMLCanvasElement;
  base: HTMLCanvasElement;
  prog: WebGLProgram | null = null;
  buf: { p: WebGLBuffer; c: WebGLBuffer; s: WebGLBuffer; n: number } | null = null;
  top: { p: WebGLBuffer; c: WebGLBuffer; s: WebGLBuffer; n: number } | null = null;
  ids: number[] = [];
  xy: Float32Array = new Float32Array(0);
  col: Uint8Array = new Uint8Array(0);
  size: Float32Array = new Float32Array(0);
  topIds: number[] = [];
  grid: PointGrid | null = null;
  ring: Ring;
  scale = 1; off = [0, 0]; dpr = 1; w = 1; h = 1;
  colors: Record<string, RGBA> = {};
  raf = 0;
  sharpen = 1.6;
  host: HTMLElement;
  constructor(host: HTMLElement) {
    this.host = host;
    this.base = document.createElement('canvas');
    this.overlay = document.createElement('canvas');
    host.append(this.base, this.overlay);
    this.ctx2 = this.overlay.getContext('2d')!;
    try {
      const gl = this.base.getContext('webgl', { antialias: true, premultipliedAlpha: false, alpha: true });
      if (gl) { this.gl = gl; this.initGL(); }
    } catch { this.gl = null; }
    // only the elements that occur in a compound sit on the ring (review item D3: 34 of 118 never do)
    this.ring = elementRing(S, 'pettifor', S.presentElements());
    this.colors = resolveColors(host);
  }
  get webgl() { return !!this.gl && !!this.prog; }
  initGL() {
    const gl = this.gl!;
    const sh = (type: number, src: string) => { const s = gl.createShader(type)!; gl.shaderSource(s, src); gl.compileShader(s); if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s) ?? 'shader'); return s; };
    const p = gl.createProgram()!;
    gl.attachShader(p, sh(gl.VERTEX_SHADER, VS)); gl.attachShader(p, sh(gl.FRAGMENT_SHADER, FS));
    gl.linkProgram(p);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error('link');
    this.prog = p;
  }
  setData() {
    this.ring = elementRing(S, 'pettifor', S.presentElements());
    this.ids = [...S.candidateIds, ...S.knownIds];
    this.xy = layoutPoints(S, this.ids, this.ring, this.sharpen);
    this.grid = new PointGrid(this.xy, 0.02);
    this.col = new Uint8Array(this.ids.length * 4);
    this.size = new Float32Array(this.ids.length);
  }
  recolor(mode: string, rank: Map<number, number>) {
    const C = this.colors;
    const n = this.ids.length;
    const total = Math.max(1, rank.size);
    for (let k = 0; k < n; k++) {
      const id = this.ids[k];
      const m = S.view(id);                 // a cursor for candidates: read, do not keep
      let c: RGBA, s = m.kind === 'known' ? 3.2 : 2.2;
      if (mode === 'evidence') {
        const ev = evidenceOf(m);
        c = ev === 'measured' ? C.meas : ev === 'computed' ? C.comp : C.hypo;
        c = [c[0], c[1], c[2], ev === 'hypothetical' ? 90 : 210];
      } else if (mode === 'certainty') {
        const t = S.certaintyOf(id, m);
        c = [C.faint[0] + (C.comp[0] - C.faint[0]) * t, C.faint[1] + (C.comp[1] - C.faint[1]) * t, C.faint[2] + (C.comp[2] - C.faint[2]) * t, 60 + 180 * t];
      } else if (mode === 'class') {
        const map: Record<string, RGBA> = { metallic: C.soft, 'ionic-fixed': C.comp, 'ionic-variable': C.meas, ammonium: C.meas, other: C.hypo, molecular: C.stop, network: C.warn, element: C.el };
        const b = map[m.cls] ?? C.faint; c = [b[0], b[1], b[2], 150];
      } else if (mode === 'supply') {
        const b = m.cnImp.length ? C.stop : m.crit.length ? C.warn : C.faint; c = [b[0], b[1], b[2], m.cnImp.length || m.crit.length ? 170 : 70];
      } else {
        const r = rank.get(id);
        if (r == null) { c = [C.faint[0], C.faint[1], C.faint[2], 40]; s = 1.8; }
        else { const t = 1 - r / total; c = [C.comp[0], C.comp[1], C.comp[2], 120 + 120 * t]; s = 3.4; }
      }
      this.col.set(c.map(Math.round), k * 4);
      this.size[k] = s;
    }
    // the top results get their own pass, drawn last
    this.topIds = mode === 'search' ? ranked.value.slice(0, 300).map(r => r.id).filter(id => S.kindOf(id) !== 'element') : [];
    this.upload();
  }
  upload() {
    const gl = this.gl;
    if (!gl || !this.prog) return;
    const mk = (data: ArrayBufferView) => { const b = gl.createBuffer()!; gl.bindBuffer(gl.ARRAY_BUFFER, b); gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW); return b; };
    if (this.buf) { gl.deleteBuffer(this.buf.p); gl.deleteBuffer(this.buf.c); gl.deleteBuffer(this.buf.s); }
    this.buf = { p: mk(this.xy), c: mk(this.col), s: mk(this.size), n: this.ids.length };
    if (this.top) { gl.deleteBuffer(this.top.p); gl.deleteBuffer(this.top.c); gl.deleteBuffer(this.top.s); this.top = null; }
    if (this.topIds.length) {
      const C = this.colors;
      const p = new Float32Array(this.topIds.length * 2), c = new Uint8Array(this.topIds.length * 4), s = new Float32Array(this.topIds.length);
      this.topIds.forEach((id, k) => {
        const q = pointOf(S, id, this.ring, this.sharpen);
        p[2 * k] = q[0]; p[2 * k + 1] = q[1];
        const b = k < 10 ? C.ink : C.comp;
        c.set([b[0], b[1], b[2], 235], k * 4);
        s[k] = k < 10 ? 7 : 4.5;
      });
      this.top = { p: mk(p), c: mk(c), s: mk(s), n: this.topIds.length };
    }
  }
  resize() {
    const r = this.host.getBoundingClientRect();
    this.dpr = Math.min(2, window.devicePixelRatio || 1);
    this.w = Math.max(1, r.width); this.h = Math.max(1, r.height);
    for (const c of [this.base, this.overlay]) { c.width = Math.round(this.w * this.dpr); c.height = Math.round(this.h * this.dpr); }
    this.draw();
  }
  get R() { return Math.min(this.w, this.h) * 0.43; }
  get center(): [number, number] { return [this.w / 2, this.h / 2]; }
  toPx(x: number, y: number): [number, number] { const [cx, cy] = this.center; return [cx + x * this.R * this.scale + this.off[0], cy + y * this.R * this.scale + this.off[1]]; }
  toMap(px: number, py: number): [number, number] { const [cx, cy] = this.center; return [(px - cx - this.off[0]) / (this.R * this.scale), (py - cy - this.off[1]) / (this.R * this.scale)]; }
  draw() {
    cancelAnimationFrame(this.raf);
    this.raf = requestAnimationFrame(() => this.paint());
  }
  paintPoints() {
    const gl = this.gl;
    if (gl && this.prog && this.buf) {
      gl.viewport(0, 0, this.base.width, this.base.height);
      gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT);
      gl.enable(gl.BLEND); gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
      gl.useProgram(this.prog);
      const u = (n: string) => gl.getUniformLocation(this.prog!, n);
      gl.uniform2f(u('uCenter'), ...this.center); gl.uniform1f(u('uR'), this.R); gl.uniform2f(u('uView'), this.w, this.h);
      gl.uniform1f(u('uScale'), this.scale); gl.uniform2f(u('uOff'), this.off[0], this.off[1]); gl.uniform1f(u('uDpr'), this.dpr * Math.min(2.2, Math.max(1, Math.sqrt(this.scale))));
      const bind = (b: { p: WebGLBuffer; c: WebGLBuffer; s: WebGLBuffer; n: number }) => {
        const ap = gl.getAttribLocation(this.prog!, 'p'), ac = gl.getAttribLocation(this.prog!, 'c'), as = gl.getAttribLocation(this.prog!, 's');
        gl.bindBuffer(gl.ARRAY_BUFFER, b.p); gl.enableVertexAttribArray(ap); gl.vertexAttribPointer(ap, 2, gl.FLOAT, false, 0, 0);
        gl.bindBuffer(gl.ARRAY_BUFFER, b.c); gl.enableVertexAttribArray(ac); gl.vertexAttribPointer(ac, 4, gl.UNSIGNED_BYTE, true, 0, 0);
        gl.bindBuffer(gl.ARRAY_BUFFER, b.s); gl.enableVertexAttribArray(as); gl.vertexAttribPointer(as, 1, gl.FLOAT, false, 0, 0);
        gl.drawArrays(gl.POINTS, 0, b.n);
      };
      bind(this.buf);
      if (this.top) bind(this.top);
      return;
    }
    // canvas fallback: small squares, batched by colour
    const c = this.base.getContext('2d');
    if (!c) return;
    c.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    c.clearRect(0, 0, this.w, this.h);
    const n = this.ids.length;
    for (let k = 0; k < n; k++) {
      const a = this.col[4 * k + 3];
      if (a < 50) continue;   // the canvas fallback skips faint points to stay quick
      const [x, y] = this.toPx(this.xy[2 * k], this.xy[2 * k + 1]);
      if (x < -5 || y < -5 || x > this.w + 5 || y > this.h + 5) continue;
      c.fillStyle = `rgba(${this.col[4 * k]},${this.col[4 * k + 1]},${this.col[4 * k + 2]},${a / 255})`;
      const s = this.size[k];
      c.fillRect(x - s / 2, y - s / 2, s, s);
    }
  }
  paint() {
    this.paintPoints();
    const g = this.ctx2, C = this.colors;
    const rgba = (c: RGBA, a = c[3] / 255) => `rgba(${c[0]},${c[1]},${c[2]},${a})`;
    g.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    g.clearRect(0, 0, this.w, this.h);
    // ring
    const [cx, cy] = this.toPx(0, 0);
    g.strokeStyle = rgba(C.line, 1); g.lineWidth = 1;
    g.beginPath(); g.arc(cx, cy, this.R * this.scale, 0, Math.PI * 2); g.stroke();
    // focus and hover hyperedges
    const f = focus.value;
    const spokes = (m: Material, color: RGBA, width: number) => {
      const [px, py] = this.toPx(...materialPoint(m, this.ring, this.sharpen));
      g.strokeStyle = rgba(color, 0.9); g.lineWidth = width;
      for (const [s, n] of m.comp) {
        const e = this.ring.xy.get(s); if (!e) continue;
        const [ex, ey] = this.toPx(e[0], e[1]);
        g.globalAlpha = 0.35 + 0.65 * Math.min(1, n / Math.max(...m.comp.map(x => x[1])));
        g.beginPath(); g.moveTo(px, py); g.lineTo(ex, ey); g.stroke();
      }
      g.globalAlpha = 1;
      g.fillStyle = rgba(color, 1); g.beginPath(); g.arc(px, py, 5, 0, Math.PI * 2); g.fill();
      g.strokeStyle = rgba(C.bg, 1); g.lineWidth = 2; g.stroke();
      return [px, py] as const;
    };
    if (f?.kind === 'system') {
      const els = f.key.split('-').map(s => this.ring.xy.get(s)).filter(Boolean) as [number, number][];
      if (els.length >= 2) {
        g.fillStyle = rgba(C.focus, 0.08); g.strokeStyle = rgba(C.focus, 0.8); g.lineWidth = 1.5;
        g.beginPath(); els.forEach((p, i) => { const [x, y] = this.toPx(p[0], p[1]); i ? g.lineTo(x, y) : g.moveTo(x, y); }); g.closePath(); g.fill(); g.stroke();
      }
    }
    let label: { x: number; y: number; t: string } | null = null;
    const fm = f?.kind === 'material' ? S.material(f.id) : f?.kind === 'formula' ? S.materialFor(f.f) : null;
    if (fm && fm.kind !== 'element') { const [x, y] = spokes(fm, C.focus, 2); label = { x, y, t: fm.f }; }
    const hv = hoverId.value >= 0 ? S.material(hoverId.value) : null;
    if (hv && hv.id !== fm?.id && hv.kind !== 'element') spokes(hv, C.ink, 1);
    // elements around the ring
    const fs = Math.max(10, Math.min(13, this.R * this.scale / 40));
    g.font = `700 ${fs}px Manrope, system-ui, sans-serif`;
    g.textAlign = 'center'; g.textBaseline = 'middle';
    const hl = new Set<string>();
    if (fm) fm.comp.forEach(([s]) => hl.add(s));
    if (hv) hv.comp.forEach(([s]) => hl.add(s));
    if (f?.kind === 'element') hl.add(f.sym);
    if (f?.kind === 'system') f.key.split('-').forEach(s => hl.add(s));
    const spacing = (2 * Math.PI * this.R * this.scale) / Math.max(1, this.ring.order.length);
    const every = spacing >= 14 ? 1 : Math.ceil(14 / spacing);
    const dotR = Math.max(2, Math.min(4.5, spacing / 3));
    let i = 0;
    for (const [s, p] of this.ring.xy) {
      const k = i++;
      const [x, y] = this.toPx(p[0], p[1]);
      if (x < -20 || y < -20 || x > this.w + 20 || y > this.h + 20) continue;
      const on = hl.has(s);
      g.fillStyle = on ? rgba(C.focus, 1) : rgba(C.soft, 0.9);
      g.beginPath(); g.arc(x, y, on ? dotR + 4 : dotR, 0, Math.PI * 2); g.fill();
      if (!on && k % every) continue;
      const lx = cx + (x - cx) * (1 + 16 / Math.max(1, this.R * this.scale)), ly = cy + (y - cy) * (1 + 16 / Math.max(1, this.R * this.scale));
      g.fillStyle = on ? rgba(C.focus, 1) : rgba(C.soft, 1);
      g.fillText(s, lx, ly);
    }
    if (label) {
      g.font = `800 14px Manrope, system-ui, sans-serif`;
      const tw = g.measureText(label.t).width;
      g.fillStyle = rgba(C.bg, 0.92); g.fillRect(label.x + 8, label.y - 22, tw + 12, 20);
      g.fillStyle = rgba(C.ink, 1); g.textAlign = 'left'; g.fillText(label.t, label.x + 14, label.y - 12);
    }
  }
  pick(px: number, py: number): { kind: 'element'; sym: string } | { kind: 'material'; id: number } | null {
    for (const [s, p] of this.ring.xy) {
      const [x, y] = this.toPx(p[0], p[1]);
      if ((x - px) ** 2 + (y - py) ** 2 < 100) return { kind: 'element', sym: s };
    }
    if (!this.grid) return null;
    const [mx, my] = this.toMap(px, py);
    const r = 7 / (this.R * this.scale);
    const mode = colorMode.value, rank = rankIndex.value;
    // prefer results in search mode, then known compounds, then anything
    const tries: ((k: number) => boolean)[] = mode === 'search' ? [k => rank.has(this.ids[k]), () => true] : [k => S.kindOf(this.ids[k]) === 'known', () => true];
    for (const t of tries) { const k = this.grid.nearest(mx, my, r, t); if (k >= 0) return { kind: 'material', id: this.ids[k] }; }
    return null;
  }
  destroy() { cancelAnimationFrame(this.raf); this.base.remove(); this.overlay.remove(); }
}

export function MapView() {
  const ref = useRef<HTMLDivElement>(null);
  const rr = useRef<Renderer | null>(null);
  const [tip, setTip] = useState<{ x: number; y: number; t: string } | null>(null);
  const [menu, setMenu] = useState<{ x: number; y: number; target: { kind: 'element'; sym: string } | { kind: 'material'; id: number } } | null>(null);
  const [mode, setMode] = useState(colorMode.value);
  const [loading, setLoading] = useState(!candidatesReady.value);
  const [pct, setPct] = useState(0);
  const [noGL, setNoGL] = useState(false);

  useEffect(() => {
    const host = ref.current!;
    const r = new Renderer(host);
    rr.current = r;
    setNoGL(!r.webgl);
    r.setData();
    r.recolor(colorMode.value, rankIndex.value);
    r.resize();
    const ro = new ResizeObserver(() => r.resize());
    ro.observe(host);
    const stopData = effect(() => { void tick.value; if (candidatesReady.value) { r.setData(); r.recolor(colorMode.value, rankIndex.value); r.draw(); setLoading(false); } });
    const stopColor = effect(() => { r.recolor(colorMode.value, rankIndex.value); r.draw(); setMode(colorMode.value); });
    const stopFocus = effect(() => { void focus.value; void hoverId.value; r.draw(); });
    const theme = new MutationObserver(() => { r.colors = resolveColors(host); r.recolor(colorMode.value, rankIndex.value); r.draw(); });
    theme.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
    const mq = matchMedia('(prefers-color-scheme: dark)');
    const onMq = () => { r.colors = resolveColors(host); r.recolor(colorMode.value, rankIndex.value); r.draw(); };
    mq.addEventListener('change', onMq);
    const prog = setInterval(() => { if (!candidatesReady.value) setPct(Math.round(candidateProgress.value * 100)); }, 400);
    // interactions
    let drag: { x: number; y: number; ox: number; oy: number; moved: boolean } | null = null;
    const pos = (e: PointerEvent | WheelEvent | MouseEvent) => { const b = r.overlay.getBoundingClientRect(); return [e.clientX - b.left, e.clientY - b.top] as const; };
    const onDown = (e: PointerEvent) => { const [x, y] = pos(e); drag = { x, y, ox: r.off[0], oy: r.off[1], moved: false }; r.overlay.setPointerCapture(e.pointerId); setMenu(null); };
    const onMove = (e: PointerEvent) => {
      const [x, y] = pos(e);
      if (drag) {
        if (Math.abs(x - drag.x) + Math.abs(y - drag.y) > 4) drag.moved = true;
        if (drag.moved) { r.off = [drag.ox + x - drag.x, drag.oy + y - drag.y]; r.draw(); setTip(null); return; }
      }
      const hit = r.pick(x, y);
      if (hit?.kind === 'material') {
        hoverId.value = hit.id;
        const m = S.view(hit.id);
        const rk = rankIndex.value.get(hit.id);
        setTip({ x, y, t: `${m.f} · ${evidenceOf(m)}${rk != null ? ` · result ${rk + 1}` : ''}` });
      } else if (hit?.kind === 'element') { hoverId.value = -1; const e2 = S.bySym.get(hit.sym); setTip({ x, y, t: `${e2?.name ?? hit.sym} (${hit.sym})` }); }
      else { hoverId.value = -1; setTip(null); }
    };
    const onUp = (e: PointerEvent) => {
      const [x, y] = pos(e);
      const wasDrag = drag?.moved;
      drag = null;
      if (wasDrag) return;
      const hit = r.pick(x, y);
      if (hit) setFocus(hit.kind === 'element' ? { kind: 'element', sym: hit.sym } : { kind: 'material', id: hit.id });
    };
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const [x, y] = pos(e);
      const k = Math.exp(-e.deltaY * 0.0015);
      const ns = Math.max(0.6, Math.min(60, r.scale * k));
      const [mx, my] = r.toMap(x, y);
      r.scale = ns;
      const [nx, ny] = r.toPx(mx, my);
      r.off = [r.off[0] + x - nx, r.off[1] + y - ny];
      r.draw();
    };
    const onDbl = () => { r.scale = 1; r.off = [0, 0]; r.draw(); };
    const onCtx = (e: MouseEvent) => { e.preventDefault(); const [x, y] = pos(e); const hit = r.pick(x, y); if (hit) setMenu({ x, y, target: hit }); };
    const onLeave = () => { hoverId.value = -1; setTip(null); };
    const el = r.overlay;
    el.addEventListener('pointerdown', onDown); el.addEventListener('pointermove', onMove); el.addEventListener('pointerup', onUp);
    el.addEventListener('wheel', onWheel, { passive: false }); el.addEventListener('dblclick', onDbl); el.addEventListener('contextmenu', onCtx); el.addEventListener('pointerleave', onLeave);
    el.tabIndex = 0;
    el.setAttribute('role', 'img');
    el.setAttribute('aria-label', 'Map of elements and compounds. Use the search box or the results list to choose a compound.');
    const onKey = (e: KeyboardEvent) => {
      if (e.key === '+' || e.key === '=') { r.scale = Math.min(60, r.scale * 1.25); r.draw(); }
      else if (e.key === '-') { r.scale = Math.max(0.6, r.scale / 1.25); r.draw(); }
      else if (e.key === '0') onDbl();
      else if (e.key.startsWith('Arrow')) { const d = 40; r.off = [r.off[0] + (e.key === 'ArrowLeft' ? d : e.key === 'ArrowRight' ? -d : 0), r.off[1] + (e.key === 'ArrowUp' ? d : e.key === 'ArrowDown' ? -d : 0)]; r.draw(); }
    };
    el.addEventListener('keydown', onKey);
    return () => { ro.disconnect(); theme.disconnect(); mq.removeEventListener('change', onMq); stopData(); stopColor(); stopFocus(); clearInterval(prog); r.destroy(); };
  }, []);

  const legend: Record<string, [string, string][]> = {
    search: [['var(--ink)', 'Top 10 results'], ['var(--comp)', 'Results of the current search'], ['var(--faint)', 'Not in the results']],
    evidence: [['var(--meas)', 'Measured property on record'], ['var(--comp)', 'Computed by DFT'], ['var(--hypo)', 'Hypothetical (model only)']],
    certainty: [['var(--comp)', 'Close to the hull, by DFT'], ['var(--faint)', 'Unconfirmed or above the hull']],
    class: [['var(--comp)', 'Salt of fixed-valence metals'], ['var(--meas)', 'Ionic, variable valence'], ['var(--soft)', 'Metallic'], ['var(--hypo)', 'Boride, carbide, pnictide…'], ['var(--stop)', 'Molecular']],
    supply: [['var(--stop)', 'Contains a China-controlled element'], ['var(--warn)', 'Contains a US critical mineral'], ['var(--faint)', 'Neither']]
  };
  const t = menu?.target;
  const menuLabel = t ? (t.kind === 'element' ? t.sym : S.formulaOf(t.id)) : '';
  return html`<div class="mapwrap">
    <div class="mapcanvas" ref=${ref}></div>
    <div class="maptools">
      <label class="chip"><span>Colour by</span>
        <select id="map-colour" value=${mode} onChange=${(e: any) => { colorMode.value = e.currentTarget.value; }}>
          <option value="search">current search</option><option value="evidence">evidence</option><option value="certainty">certainty</option>
          <option value="class">kind of compound</option><option value="supply">supply risk</option>
        </select></label>
      <span class="chip" title=${SCALE_TEXT.pettifor}>Elements in Pettifor order</span>
    </div>
    ${loading ? html`<div class="loading-note">${S.meta?.stats?.candidates ? `Loading ${S.meta.stats.candidates.toLocaleString()} candidates… ${pct}%` : `Loading the data… ${pct}%`}</div>` : ''}
    ${noGL ? html`<div class="loading-note" style="top:44px">WebGL is off; drawing with the slower canvas.</div>` : ''}
    <div class="legend">${(legend[mode] ?? []).map(([c, l]) => html`<span><i class="dot" style=${`background:${c}`}></i>${l}</span>`)}<span class="faint">Scroll to zoom, drag to pan, double-click to reset. At full view about one compound in five shares a pixel with another; zoom in to separate them.</span></div>
    ${tip ? html`<div class="tip" style=${`left:${tip.x}px;top:${tip.y + 44}px`}>${tip.t}</div>` : ''}
    ${menu && t ? html`<div class="menu" style=${`left:${Math.min(menu.x, (ref.current?.clientWidth ?? 400) - 220)}px;top:${menu.y + 44}px`} onMouseLeave=${() => setMenu(null)}>
      <button onClick=${() => { setFocus(t.kind === 'element' ? { kind: 'element', sym: t.sym } : { kind: 'material', id: t.id }); setMenu(null); }}>Inspect ${menuLabel}</button>
      <button onClick=${() => { setFocus(t.kind === 'element' ? { kind: 'element', sym: t.sym } : { kind: 'material', id: t.id }); ask(`Tell me about ${menuLabel}`); setMenu(null); }}>Ask about ${menuLabel}</button>
      ${t.kind === 'material' ? html`<button onClick=${() => { setFocus({ kind: 'material', id: t.id }); view.value = 'dossier'; setMenu(null); }}>Open the dossier</button>
      <button onClick=${() => { setFocus({ kind: 'system', key: S.systemOf(t.id) }); view.value = 'system'; setMenu(null); }}>Show its system</button>
      <button onClick=${() => { addToShortlist(S.formulaOf(t.id)); setMenu(null); }}>Add to the working set</button>` : ''}
      <button onClick=${() => { setFocus(t.kind === 'element' ? { kind: 'element', sym: t.sym } : { kind: 'material', id: t.id }); view.value = 'graph'; setMenu(null); }}>Show its neighbourhood</button>
    </div>` : ''}
  </div>`;
}
