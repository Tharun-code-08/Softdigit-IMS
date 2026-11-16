/// <reference types="vitest/config" />
import react from '@vitejs/plugin-react';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath, URL } from 'node:url';
import { defineConfig } from 'vite';

const host = '127.0.0.1';
// Next to apps/web (5200), clear of Windows' reserved low ports.
const port = 5300;
const apiProxy = { '/api': { target: 'http://127.0.0.1:3000', changeOrigin: true } };

// React Router and Testing Library are hoisted to the repo root, next to the web
// app's React 19. Under Node's export conditions vitest loads their CommonJS builds,
// whose require('react') / require('react-dom') skip the aliases below and find
// React 19, so React 18 elements were rendered by React 19's renderer and every
// render failed ("A React Element from an older version of React was rendered").
// Point tests at the ES-module builds so Vite transforms them and the aliases apply.
// The production bundle resolves ES modules already (one React: this app's).
const pkgDir = (name: string) => dirname(createRequire(import.meta.url).resolve(`${name}/package.json`));
const testEsm = [
  { find: /^react-router-dom$/, replacement: join(pkgDir('react-router-dom'), 'dist/index.mjs') },
  { find: /^react-router\/dom$/, replacement: join(pkgDir('react-router'), 'dist/development/dom-export.mjs') },
  { find: /^react-router$/, replacement: join(pkgDir('react-router'), 'dist/development/index.mjs') },
  { find: /^@testing-library\/react$/, replacement: join(pkgDir('@testing-library/react'), 'dist/@testing-library/react.esm.js') },
];

export default defineConfig({
  plugins: [react()],
  server: { host, port, strictPort: true, proxy: apiProxy },
  preview: { host, port, strictPort: true, proxy: apiProxy },
  resolve: {
    alias: {
      '@': fileURLToPath(new URL('./src', import.meta.url)),
      'react-dom': fileURLToPath(new URL('./node_modules/react-dom', import.meta.url)),
      'react': fileURLToPath(new URL('./node_modules/react', import.meta.url)),
    },
    dedupe: ['react', 'react-dom'],
  },
  build: { outDir: 'dist', emptyOutDir: true, sourcemap: false },
  test: {
    alias: testEsm,
    environment: 'jsdom',
    globals: true,
    setupFiles: ['./src/test/setup.ts'],
    server: { deps: { inline: [/@testing-library/, /react-router/, /@tanstack/, /zustand/] } },
  },
});
