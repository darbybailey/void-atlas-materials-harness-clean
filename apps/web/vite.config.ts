import { defineConfig } from 'vite';

// Relative asset paths so the same build runs inside a Claude artifact, on Cloudflare, or from any static host.
// DESK_EDITION=public builds the public copy, which shows no synthesis routes.
const edition = 'public';   // the public copy always builds the public edition (no synthesis routes)
export default defineConfig({
  base: './',
  define: { __DESK_EDITION__: JSON.stringify(edition) },
  build: { target: 'es2022', outDir: 'dist', assetsInlineLimit: 0, chunkSizeWarningLimit: 900, sourcemap: false },
  server: { port: 5173, proxy: { '/api': 'http://127.0.0.1:8787', '/auth': 'http://127.0.0.1:8787' } }
});
