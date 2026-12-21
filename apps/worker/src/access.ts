/**
 * Cloudflare Access check. When the desk sits behind Cloudflare Access, every request carries a
 * signed token in the Cf-Access-Jwt-Assertion header. Access already refuses people who are not on its policy; the
 * desk verifies the token again so that a route around Access (a workers.dev or preview address, or a direct call)
 * cannot reach the page or the data. The token is an RS256 JWT signed with keys published at
 * <team domain>/cdn-cgi/access/certs; its audience must include the application's AUD tag and its issuer must be the
 * team domain.
 */
export interface AccessConfig { teamDomain: string; aud: string; certsUrl?: string; }
export interface AccessIdentity { email: string | null; sub: string; }

interface Jwk { kid: string; kty: string; n: string; e: string; alg?: string; }

let certCache: { url: string; at: number; keys: Map<string, CryptoKey> } | null = null;
const CERT_TTL_MS = 10 * 60_000;

function b64urlBytes(s: string): Uint8Array {
  const b = s.replace(/-/g, '+').replace(/_/g, '/');
  const pad = b + '='.repeat((4 - (b.length % 4)) % 4);
  return Uint8Array.from(atob(pad), c => c.charCodeAt(0));
}

async function keys(url: string, fetcher: typeof fetch, force = false): Promise<Map<string, CryptoKey>> {
  if (!force && certCache && certCache.url === url && Date.now() - certCache.at < CERT_TTL_MS) return certCache.keys;
  const r = await fetcher(url, { headers: { accept: 'application/json' } });
  if (!r.ok) throw new Error(`Access certificates: HTTP ${r.status}`);
  const j = await r.json() as { keys?: Jwk[] };
  const out = new Map<string, CryptoKey>();
  for (const k of j.keys ?? []) {
    if (k.kty !== 'RSA' || !k.kid) continue;
    out.set(k.kid, await crypto.subtle.importKey('jwk', { kty: 'RSA', n: k.n, e: k.e, alg: 'RS256', ext: true }, { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['verify']));
  }
  certCache = { url, at: Date.now(), keys: out };
  return out;
}

/** The identity in a valid Access token, or null when the token is missing, malformed, expired or not for this app. */
export async function verifyAccessJwt(token: string | null, cfg: AccessConfig, fetcher: typeof fetch = fetch, nowMs = Date.now()): Promise<AccessIdentity | null> {
  if (!token || token.length > 8192) return null;
  const parts = token.split('.');
  if (parts.length !== 3) return null;
  let header: any, claims: any;
  try {
    header = JSON.parse(new TextDecoder().decode(b64urlBytes(parts[0])));
    claims = JSON.parse(new TextDecoder().decode(b64urlBytes(parts[1])));
  } catch { return null; }
  if (header?.alg !== 'RS256' || typeof header.kid !== 'string') return null;
  const team = cfg.teamDomain.replace(/\/$/, '');
  const url = cfg.certsUrl || `${team}/cdn-cgi/access/certs`;
  let ks = await keys(url, fetcher);
  if (!ks.has(header.kid)) ks = await keys(url, fetcher, true);      // keys rotate; fetch again once
  const key = ks.get(header.kid);
  if (!key) return null;
  const ok = await crypto.subtle.verify('RSASSA-PKCS1-v1_5', key, b64urlBytes(parts[2]), new TextEncoder().encode(`${parts[0]}.${parts[1]}`));
  if (!ok) return null;
  const aud = Array.isArray(claims.aud) ? claims.aud : [claims.aud];
  if (!aud.includes(cfg.aud)) return null;
  if (claims.iss !== team) return null;
  const now = nowMs / 1000;
  if (typeof claims.exp !== 'number' || claims.exp < now - 30) return null;
  if (typeof claims.nbf === 'number' && claims.nbf > now + 30) return null;
  if (typeof claims.sub !== 'string') return null;
  return { email: typeof claims.email === 'string' ? claims.email.toLowerCase() : null, sub: claims.sub };
}

/** For tests: forget the cached keys. */
export function resetAccessKeys() { certCache = null; }
