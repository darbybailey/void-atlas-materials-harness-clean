/** The Cloudflare Access token check, with keys made in the test (no network). */
import { beforeEach, describe, expect, it } from 'vitest';
import { resetAccessKeys, verifyAccessJwt } from '../src/access.ts';
import { googleIdentity } from '../src/oauth.ts';

const TEAM = 'https://example-team.cloudflareaccess.com';
const AUD = 'aud-tag-0123456789';

const b64url = (b: Uint8Array) => Buffer.from(b).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const enc = (o: unknown) => b64url(new TextEncoder().encode(JSON.stringify(o)));

async function keyPair() {
  return crypto.subtle.generateKey({ name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' }, true, ['sign', 'verify']);
}

async function sign(priv: CryptoKey, kid: string, claims: Record<string, unknown>, alg = 'RS256') {
  const head = enc({ alg, kid, typ: 'JWT' }), body = enc(claims);
  const sig = new Uint8Array(await crypto.subtle.sign('RSASSA-PKCS1-v1_5', priv, new TextEncoder().encode(`${head}.${body}`)));
  return `${head}.${body}.${b64url(sig)}`;
}

describe('Cloudflare Access token check', () => {
  let kp: CryptoKeyPair, jwks: { keys: unknown[] }, calls = 0;
  const fetcher = (async () => { calls++; return new Response(JSON.stringify(jwks), { headers: { 'content-type': 'application/json' } }); }) as unknown as typeof fetch;
  const now = Math.floor(Date.now() / 1000);
  const good = () => ({ aud: [AUD], iss: TEAM, sub: 'user-123', email: 'Person@Example.org', iat: now, nbf: now - 5, exp: now + 600, type: 'app' });
  const cfg = { teamDomain: TEAM, aud: AUD };

  beforeEach(async () => {
    resetAccessKeys();
    calls = 0;
    kp = await keyPair();
    const jwk = await crypto.subtle.exportKey('jwk', kp.publicKey);
    jwks = { keys: [{ kid: 'k1', kty: 'RSA', alg: 'RS256', use: 'sig', n: jwk.n, e: jwk.e }] };
  });

  it('accepts a valid token and returns the identity', async () => {
    const id = await verifyAccessJwt(await sign(kp.privateKey, 'k1', good()), cfg, fetcher);
    expect(id).toEqual({ email: 'person@example.org', sub: 'user-123' });
  });

  it('refuses a missing, malformed or unsigned token', async () => {
    expect(await verifyAccessJwt(null, cfg, fetcher)).toBeNull();
    expect(await verifyAccessJwt('abc', cfg, fetcher)).toBeNull();
    const t = await sign(kp.privateKey, 'k1', good());
    expect(await verifyAccessJwt(t.split('.').slice(0, 2).join('.') + '.', cfg, fetcher)).toBeNull();
    expect(await verifyAccessJwt(`${enc({ alg: 'none', kid: 'k1' })}.${enc(good())}.`, cfg, fetcher)).toBeNull();
  });

  it('refuses a token for another application, another team, or past its expiry', async () => {
    expect(await verifyAccessJwt(await sign(kp.privateKey, 'k1', { ...good(), aud: ['other'] }), cfg, fetcher)).toBeNull();
    expect(await verifyAccessJwt(await sign(kp.privateKey, 'k1', { ...good(), iss: 'https://evil.cloudflareaccess.com' }), cfg, fetcher)).toBeNull();
    expect(await verifyAccessJwt(await sign(kp.privateKey, 'k1', { ...good(), exp: now - 120 }), cfg, fetcher)).toBeNull();
    expect(await verifyAccessJwt(await sign(kp.privateKey, 'k1', { ...good(), nbf: now + 600 }), cfg, fetcher)).toBeNull();
  });

  it('refuses a token signed with a key Access did not publish', async () => {
    const other = await keyPair();
    expect(await verifyAccessJwt(await sign(other.privateKey, 'k1', good()), cfg, fetcher)).toBeNull();
  });

  it('fetches the keys again once when the key id is new (key rotation)', async () => {
    await verifyAccessJwt(await sign(kp.privateKey, 'k1', good()), cfg, fetcher);
    expect(calls).toBe(1);
    const next = await keyPair();
    const jwk = await crypto.subtle.exportKey('jwk', next.publicKey);
    jwks = { keys: [...jwks.keys, { kid: 'k2', kty: 'RSA', alg: 'RS256', n: jwk.n, e: jwk.e }] };
    expect(await verifyAccessJwt(await sign(next.privateKey, 'k2', good()), cfg, fetcher)).not.toBeNull();
    expect(calls).toBe(2);
  });
});

describe('Google ID token claims', () => {
  const tok = (c: Record<string, unknown>) => `${enc({ alg: 'RS256' })}.${enc(c)}.sig`;
  const now = Date.now();
  it('checks audience, issuer and expiry', () => {
    const c = { aud: 'client', iss: 'https://accounts.google.com', sub: '42', email: 'A@Example.net', email_verified: true, exp: now / 1000 + 300, name: 'A' };
    expect(googleIdentity(tok(c), 'client', now)).toEqual({ sub: '42', email: 'a@example.net', emailVerified: true, name: 'A' });
    expect(() => googleIdentity(tok({ ...c, aud: 'other' }), 'client', now)).toThrow();
    expect(() => googleIdentity(tok({ ...c, iss: 'https://evil.example' }), 'client', now)).toThrow();
    expect(() => googleIdentity(tok({ ...c, exp: now / 1000 - 600 }), 'client', now)).toThrow();
  });
});
