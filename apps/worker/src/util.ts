/** Small helpers: responses, hashing, ids, cookies, origin checks. */
export const json = (data: unknown, status = 200, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff', ...headers } });

export const text = (body: string, status = 200) => new Response(body, { status, headers: { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' } });

export class HttpError extends Error { status: number; constructor(status: number, message: string) { super(message); this.status = status; } }

export function b64url(bytes: Uint8Array): string {
  let s = '';
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export function randomToken(n = 32): string { return b64url(crypto.getRandomValues(new Uint8Array(n))); }

export async function sha256(s: string): Promise<string> {
  const d = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s));
  return [...new Uint8Array(d)].map(b => b.toString(16).padStart(2, '0')).join('');
}

export const now = () => Date.now();

export function cookies(req: Request): Record<string, string> {
  const out: Record<string, string> = {};
  for (const part of (req.headers.get('cookie') ?? '').split(';')) {
    const i = part.indexOf('=');
    if (i > 0) out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim());
  }
  return out;
}

export function setCookie(name: string, value: string, maxAge: number): string {
  return `${name}=${encodeURIComponent(value)}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${maxAge}`;
}

/** Unsafe methods must come from the desk's own pages (SameSite cookies plus an Origin check). */
export function checkOrigin(req: Request, site: string) {
  if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) return;
  const origin = req.headers.get('origin');
  const self = new URL(req.url).origin;
  if (!origin || (origin !== self && origin !== site)) throw new HttpError(403, 'Requests must come from the desk itself.');
}

export async function body<T>(req: Request, limit = 262144): Promise<T> {
  const len = Number(req.headers.get('content-length') ?? '0');
  if (len > limit) throw new HttpError(413, 'Request too large.');
  const t = await req.text();
  if (t.length > limit) throw new HttpError(413, 'Request too large.');
  try { return JSON.parse(t) as T; } catch { throw new HttpError(400, 'Request body is not JSON.'); }
}

export const safeReturn = (r: string | null) => (r && r.startsWith('/') && !r.startsWith('//') && !r.includes('\\') ? r.slice(0, 300) : '/');
