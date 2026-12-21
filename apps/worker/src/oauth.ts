/**
 * OAuth 2.0 sign-in with GitHub, Google and ORCID, written against the providers' own documents. Version 0.1 used
 * the Arctic library, which npm now marks "no longer supported"; this file replaces it with the few requests the
 * desk needs. State and a PKCE verifier (RFC 7636, S256) protect the round trip; Google's ID token comes straight
 * from Google's token endpoint over TLS, so its audience, issuer and expiry are checked and its signature is not
 * needed (OpenID Connect Core 1.0, section 3.1.3.7).
 */
import { b64url, HttpError } from './util.ts';

export interface Tokens { accessToken: string; idToken?: string; raw: Record<string, unknown>; }

export function generateState(): string { return b64url(crypto.getRandomValues(new Uint8Array(32))); }
export function generateCodeVerifier(): string { return b64url(crypto.getRandomValues(new Uint8Array(32))); }

export async function codeChallenge(verifier: string): Promise<string> {
  const d = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier));
  return b64url(new Uint8Array(d));
}

async function tokenRequest(url: string, form: Record<string, string>): Promise<Record<string, unknown>> {
  const r = await fetch(url, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded', accept: 'application/json', 'user-agent': 'void-atlas-desk' },
    body: new URLSearchParams(form).toString()
  });
  let j: Record<string, unknown> = {};
  try { j = await r.json() as Record<string, unknown>; } catch { j = {}; }
  if (!r.ok || typeof j.error === 'string') throw new HttpError(502, 'The sign-in provider did not accept the sign-in. Please try again.');
  return j;
}

// ---------------------------------------------------------------------------------------------- GitHub

export function githubAuthURL(clientId: string, redirect: string, state: string, challenge: string): URL {
  const u = new URL('https://github.com/login/oauth/authorize');
  u.searchParams.set('client_id', clientId);
  u.searchParams.set('redirect_uri', redirect);
  u.searchParams.set('scope', 'read:user user:email');
  u.searchParams.set('state', state);
  u.searchParams.set('code_challenge', challenge);
  u.searchParams.set('code_challenge_method', 'S256');
  u.searchParams.set('allow_signup', 'false');
  return u;
}

export async function githubTokens(clientId: string, secret: string, redirect: string, code: string, verifier: string): Promise<Tokens> {
  const j = await tokenRequest('https://github.com/login/oauth/access_token', { client_id: clientId, client_secret: secret, code, redirect_uri: redirect, code_verifier: verifier });
  if (typeof j.access_token !== 'string') throw new HttpError(502, 'GitHub did not return an access token.');
  return { accessToken: j.access_token, raw: j };
}

// ---------------------------------------------------------------------------------------------- Google

export function googleAuthURL(clientId: string, redirect: string, state: string, challenge: string): URL {
  const u = new URL('https://accounts.google.com/o/oauth2/v2/auth');
  u.searchParams.set('response_type', 'code');
  u.searchParams.set('client_id', clientId);
  u.searchParams.set('redirect_uri', redirect);
  u.searchParams.set('scope', 'openid email profile');
  u.searchParams.set('state', state);
  u.searchParams.set('code_challenge', challenge);
  u.searchParams.set('code_challenge_method', 'S256');
  u.searchParams.set('prompt', 'select_account');
  return u;
}

export async function googleTokens(clientId: string, secret: string, redirect: string, code: string, verifier: string): Promise<Tokens> {
  const j = await tokenRequest('https://oauth2.googleapis.com/token', { grant_type: 'authorization_code', code, redirect_uri: redirect, client_id: clientId, client_secret: secret, code_verifier: verifier });
  if (typeof j.access_token !== 'string' || typeof j.id_token !== 'string') throw new HttpError(502, 'Google did not return an ID token.');
  return { accessToken: j.access_token, idToken: j.id_token, raw: j };
}

/** Claims of a JWT, without checking its signature (only for tokens received directly from the issuer). */
export function jwtClaims(token: string): Record<string, unknown> {
  const parts = token.split('.');
  if (parts.length !== 3) throw new HttpError(502, 'The sign-in provider returned a malformed token.');
  const b = parts[1].replace(/-/g, '+').replace(/_/g, '/');
  const pad = b + '='.repeat((4 - (b.length % 4)) % 4);
  try { return JSON.parse(new TextDecoder().decode(Uint8Array.from(atob(pad), c => c.charCodeAt(0)))); }
  catch { throw new HttpError(502, 'The sign-in provider returned a malformed token.'); }
}

/** Checks the audience, issuer and expiry of a Google ID token from the token endpoint. */
export function googleIdentity(idToken: string, clientId: string, nowMs = Date.now()): { sub: string; email: string | null; emailVerified: boolean; name: string | null } {
  const c = jwtClaims(idToken) as any;
  const aud = Array.isArray(c.aud) ? c.aud : [c.aud];
  if (!aud.includes(clientId)) throw new HttpError(502, 'Google returned a token for another application.');
  if (c.iss !== 'https://accounts.google.com' && c.iss !== 'accounts.google.com') throw new HttpError(502, 'Unexpected token issuer.');
  if (typeof c.exp !== 'number' || c.exp * 1000 < nowMs - 60_000) throw new HttpError(502, 'The Google token has expired.');
  if (typeof c.sub !== 'string' || !c.sub) throw new HttpError(502, 'Google did not return an account id.');
  return { sub: c.sub, email: typeof c.email === 'string' ? c.email.toLowerCase() : null, emailVerified: c.email_verified === true, name: typeof c.name === 'string' ? c.name : null };
}

// ---------------------------------------------------------------------------------------------- ORCID

export function orcidAuthURL(base: string, clientId: string, redirect: string, state: string): URL {
  const u = new URL(`${base}/oauth/authorize`);
  u.searchParams.set('client_id', clientId);
  u.searchParams.set('response_type', 'code');
  u.searchParams.set('scope', '/authenticate');
  u.searchParams.set('redirect_uri', redirect);
  u.searchParams.set('state', state);
  return u;
}

export async function orcidTokens(base: string, clientId: string, secret: string, redirect: string, code: string): Promise<Tokens> {
  const j = await tokenRequest(`${base}/oauth/token`, { client_id: clientId, client_secret: secret, grant_type: 'authorization_code', code, redirect_uri: redirect });
  if (typeof j.access_token !== 'string') throw new HttpError(502, 'ORCID did not return an access token.');
  return { accessToken: j.access_token, raw: j };
}
