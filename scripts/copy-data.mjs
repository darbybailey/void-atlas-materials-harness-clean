// Copies the built data files and the standards library into the web app, with a manifest of sizes and hashes.
// DESK_DATA chooses the data folder (default data/build; the public copy uses its small example set).
import { createHash } from 'node:crypto';
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const dataDir = process.env.DESK_DATA ?? 'data/example';
const out = resolve(root, 'apps/web/public/data');
mkdirSync(out, { recursive: true });
const files = [
  ['elements.json'], ['meta.json'], ['known.json'], ['phases.json'], ['near.json'], ['reference_gaps.json'],
  ['standards/standards.json', 'standards.json'], ['cands_1.json'], ['cands_2.json']
].map(([src, name]) => (name ? [src, name] : [`${dataDir}/${src}`, src]));
// files from an earlier data version (stable.json until 0.2.0) are removed so they are never served
for (const f of readdirSync(out)) if (!files.some(([, n]) => n === f) && f !== 'manifest.json') rmSync(resolve(out, f));
const manifest = { built: new Date().toISOString().slice(0, 10), files: {} };
for (const [src, name] of files) {
  const from = resolve(root, src);
  if (!existsSync(from)) throw new Error(`missing data file: ${src} (run npm run data first)`);
  copyFileSync(from, resolve(out, name));
  manifest.files[name] = { bytes: statSync(from).size, sha256: createHash('sha256').update(readFileSync(from)).digest('hex') };
}
writeFileSync(resolve(out, 'manifest.json'), JSON.stringify(manifest, null, 1));
console.log(`copied ${files.length} files from ${dataDir} to ${out}`);
