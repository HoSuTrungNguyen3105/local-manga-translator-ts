import fs from 'node:fs';
import path from 'node:path';
import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

const USERSCRIPT = path.resolve(__dirname, '../userscript/manga-translator.user.js');

/** Serve ../userscript/manga-translator.user.js at /manga-translator.user.js (one-click Tampermonkey install). */
function userscript(): Plugin {
  return {
    name: 'serve-userscript',
    configureServer(server) {
      server.middlewares.use('/manga-translator.user.js', (_req, res) => {
        res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
        res.end(fs.readFileSync(USERSCRIPT));
      });
    },
    configurePreviewServer(server) {
      server.middlewares.use('/manga-translator.user.js', (_req, res) => {
        res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
        res.end(fs.readFileSync(USERSCRIPT));
      });
    },
    generateBundle() {
      this.emitFile({ type: 'asset', fileName: 'manga-translator.user.js', source: fs.readFileSync(USERSCRIPT, 'utf8') });
    },
  };
}

export default defineConfig({
  // Local dev stays at '/'. The GitHub Pages workflow sets
  // VITE_BASE=/local-manga-translator-ts/ so assets resolve under the
  // project sub-path (see DEPLOY.md).
  base: process.env.VITE_BASE ?? '/',
  plugins: [react(), tailwindcss(), userscript()],
  server: { port: 5173, strictPort: true },
  preview: { port: 5173, strictPort: true },
});
