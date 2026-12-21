// Writes security headers for the hosted site into apps/web/dist/_headers (Cloudflare static assets read this file).
// Run after `npm run build` and before `wrangler deploy`. Not used for the Claude artifact preview.
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
// The page has one small inline script (it adds a missing trailing slash to the address). Allow exactly that script
// by its hash rather than allowing inline scripts in general.
const html = readFileSync(resolve(root, 'apps/web/dist/index.html'), 'utf8');
const inline = [...html.matchAll(/<script(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/g)].map(m => m[1]).filter(t => t.trim());
const hashes = inline.map(t => `'sha256-${createHash('sha256').update(t, 'utf8').digest('base64')}'`);
const csp = [
  "default-src 'self'", ["script-src 'self'", ...hashes].join(' '), "style-src 'self' https://fonts.googleapis.com", "font-src https://fonts.gstatic.com",
  "img-src 'self' data: blob:", "connect-src 'self'", "frame-ancestors 'none'", "base-uri 'self'", "form-action 'self'", "object-src 'none'"
].join('; ');
const headers = `/*
  Content-Security-Policy: ${csp}
  X-Content-Type-Options: nosniff
  Referrer-Policy: strict-origin-when-cross-origin
  Permissions-Policy: camera=(), microphone=(), geolocation=(), payment=()
  Strict-Transport-Security: max-age=31536000; includeSubDomains
/data/*
  Cache-Control: public, max-age=3600
/assets/*
  Cache-Control: public, max-age=31536000, immutable
`;
writeFileSync(resolve(root, 'apps/web/dist/_headers'), headers);
console.log(`wrote apps/web/dist/_headers (${hashes.length} inline script hash${hashes.length === 1 ? '' : 'es'})`);
