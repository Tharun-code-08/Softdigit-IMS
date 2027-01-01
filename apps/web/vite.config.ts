/// <reference types="vitest/config" />
import react from '@vitejs/plugin-react';
import { createHash } from 'node:crypto';
import { fileURLToPath, URL } from 'node:url';
import { defineConfig, loadEnv, type Plugin, type ProxyOptions } from 'vite';
import { PHONE_MEDIA, splitPhoneCss } from './src/lib/phone-css.ts';
import { SEO_PAGES } from './src/lib/seo.ts';
import { injectSeoHead, landingPricingFromEnv, renderSitemap, type LandingPricing } from './src/lib/seo-render.ts';

const webHost = '127.0.0.1';
// WEB_PORT / API_DEV_TARGET let a second checkout run beside another on the default ports.
const webPort = Number(process.env.WEB_PORT ?? 5200);
const apiTarget = process.env.API_DEV_TARGET?.trim() || 'http://127.0.0.1:3000';

const apiProxy: Record<string, ProxyOptions> = {
  '/api': {
    target: apiTarget,
    changeOrigin: true,
    configure(proxy) {
      proxy.on('error', (err, _req, res) => {
        const r = res as { writeHead?: (c: number, h: Record<string, string>) => void; end?: (b: string) => void };
        if (typeof r?.writeHead === 'function') {
          r.writeHead(502, { 'Content-Type': 'application/json' });
          r.end?.(
            JSON.stringify({
              success: false,
              error: {
                code: 'API_UPSTREAM_UNAVAILABLE',
                message:
                  `Cannot reach the API at ${apiTarget}. Open retail-ims/README.md and follow “One-command setup” (Docker Desktop → Postgres & Redis → migrate & seed → npm run dev).`,
                details:
                  'npm run docker:deps (from retail-ims) · then: cd apps/api && npx prisma migrate deploy && npx prisma db seed · then: npm run dev from retail-ims',
              },
            }),
          );
        } else {
          console.error('[vite proxy]', err);
        }
      });
    },
  },
  // Uploaded assets (avatars, product images) are served by the API.
  '/uploads': {
    target: apiTarget,
    changeOrigin: true,
  },
};

// `vite build --mode desktop` produces the bundle the Tauri shell (apps/desktop)
// ships. It has no dev proxy, so it talks to the API by absolute URL.
const DEFAULT_DESKTOP_API_URL = 'https://api.softdigitconsulting.com';

/**
 * Search-engine files, built from src/lib/seo.ts so the tags, the sitemap and the pages cannot disagree.
 * The prices in the structured data follow the build var VITE_LANDING_PRICING ('legacy' by default, or '2027'); see
 * docs/pricing-go-live-checklist.md, "Stage 4: landing".
 *  - index.html gets the home page's title, description, canonical and share tags.
 *  - Every other public page (/privacy/, /contact/, ...) is written as its own <name>/index.html with its own tags,
 *    so a crawler that does not run JavaScript (and every link preview) sees that page, not the home page.
 *    The app inside is the same; the router shows the right page.
 *  - sitemap.xml lists those pages.
 * The desktop bundle is one app with no public pages, so it only gets the home tags.
 */
function seoPlugin(mode: string, pricing: LandingPricing): Plugin {
  const home = SEO_PAGES.find((page) => page.path === '/')!;
  return {
    name: 'softdigit-seo',
    enforce: 'post',
    transformIndexHtml: { order: 'post', handler: (html) => injectSeoHead(html, home, pricing) },
    generateBundle(_options, bundle) {
      if (mode === 'desktop') return;
      const shell = bundle['index.html'];
      if (!shell || shell.type !== 'asset') throw new Error('softdigit-seo: index.html is not in the bundle');
      const html = String(shell.source);
      for (const page of SEO_PAGES.filter((p) => p.path !== '/')) {
        // '/privacy/' -> 'privacy/index.html'
        this.emitFile({ type: 'asset', fileName: `${page.path.slice(1)}index.html`, source: injectSeoHead(html, page, pricing) });
      }
      this.emitFile({ type: 'asset', fileName: 'sitemap.xml', source: renderSitemap() });
    },
  };
}

/** Splits the phone-only rules of the main stylesheet into assets/phone-<hash>.css (see src/lib/phone-css.ts). */
function phoneCssPlugin(): Plugin {
  return {
    name: 'softdigit-phone-css',
    enforce: 'post',
    generateBundle(_options, bundle) {
      const shell = bundle['index.html'];
      if (!shell || shell.type !== 'asset') throw new Error('softdigit-phone-css: index.html is not in the bundle');
      const html = String(shell.source);
      const link = html.match(/<link rel="stylesheet"[^>]*href="[^"]*?(assets\/[^"]+\.css)"[^>]*>/);
      const sheet = link && bundle[link[1]];
      if (!link || !sheet || sheet.type !== 'asset') throw new Error('softdigit-phone-css: the main stylesheet was not found');
      const { main, phone } = splitPhoneCss(String(sheet.source));
      if (!phone) return;
      const fileName = `assets/phone-${createHash('sha256').update(phone).digest('hex').slice(0, 8)}.css`;
      this.emitFile({ type: 'asset', fileName, source: phone });
      sheet.source = main;
      shell.source = html.replace(link[0], () => `${link[0]}\n    ${link[0].replace(link[1], fileName).replace('<link ', `<link media="${PHONE_MEDIA}" `)}`);
    },
  };
}

export default defineConfig(({ mode }) => ({
  // The phone split runs first: seoPlugin copies the finished index.html.
  plugins: [react(), phoneCssPlugin(), seoPlugin(mode, landingPricingFromEnv(process.env.VITE_LANDING_PRICING ?? loadEnv(mode, process.cwd(), 'VITE_').VITE_LANDING_PRICING))],
  define: {
    ...(mode === 'desktop'
      ? {
          'import.meta.env.VITE_API_URL': JSON.stringify(
            process.env.DESKTOP_API_URL?.trim() || process.env.VITE_API_URL?.trim() || DEFAULT_DESKTOP_API_URL,
          ),
        }
      : {}),
    // Speed Insights fetches its script from /_vercel/, which only Vercel serves.
    // On the nginx VPS deploy that path falls back to index.html and breaks.
    'import.meta.env.VITE_ON_VERCEL': JSON.stringify(process.env.VERCEL === '1'),
  },
  server: {
    // 127.0.0.1 avoids IPv6 ::1 issues; 5200 avoids Windows reserved/excluded low ports (e.g. 5173)
    host: webHost,
    port: webPort,
    strictPort: false,
    allowedHosts: ['softdigitconsulting.com', 'www.softdigitconsulting.com', '127.0.0.1', 'localhost'],
    proxy: apiProxy,
  },
  preview: {
    host: webHost,
    port: webPort,
    strictPort: false,
    allowedHosts: ['softdigitconsulting.com', 'www.softdigitconsulting.com', '127.0.0.1', 'localhost'],
    // CI runs `vite preview` without the dev server; mirror the /api proxy so auth cookies work.
    proxy: apiProxy,
  },
  resolve: {
    alias: {
      '@': fileURLToPath(new URL('./src', import.meta.url)),
    },
  },
  build: {
    outDir: mode === 'desktop' ? 'dist-desktop' : 'dist',
    emptyOutDir: true,
    sourcemap: 'hidden', // maps are built for debugging but not linked from the shipped files
    rolldownOptions: {
      output: {
        // Vite 8 bundles with Rolldown, whose manualChunks shim no longer
        // splits these out; codeSplitting groups are the supported form.
        // Higher priority wins when a module matches several groups.
        codeSplitting: {
          groups: [
            // Stable vendor libs — split so browser can cache them across app deploys
            { name: 'vendor-react', test: /node_modules[\\/]react(-dom)?[\\/]/, priority: 20 },
            { name: 'vendor-router', test: /node_modules[\\/]react-router/, priority: 20 },
            { name: 'vendor-query', test: /node_modules[\\/]@tanstack[\\/]react-query/, priority: 20 },
            { name: 'vendor-radix', test: /node_modules[\\/]@radix-ui[\\/]/, priority: 20 },
            // Shared form runtime; keep react-hook-form and zod out of the products app chunk.
            { name: 'vendor-forms', test: /node_modules[\\/](react-hook-form|zod)[\\/]/, priority: 20 },
            // cn()'s helpers, above the heavy groups: recharts depends on clsx too, and its
            // group used to swallow it, so every page (and index.html's preloads) pulled the
            // 450KB charts chunk for a 400-byte helper.
            { name: 'vendor-ui-utils', test: /node_modules[\\/](clsx|tailwind-merge)[\\/]/, priority: 30 },
            // Heavy optional libs — lazy-loaded pages pull these in on demand
            { name: 'jspdf', test: /node_modules[\\/]jspdf/, priority: 20 },
            { name: 'xlsx', test: /node_modules[\\/]xlsx/, priority: 20 },
            { name: 'recharts', test: /node_modules[\\/]recharts/, priority: 20 },
            { name: 'page-products', test: /[\\/]src[\\/]pages[\\/]ProductsPage/, priority: 10 },
          ],
        },
      },
    },
  },
  test: {
    environment: 'jsdom',
    globals: true,
    setupFiles: './src/test/setup.ts',
    // Vitest reads stylesheets as empty; mobile-css.test.ts needs the real one.
    css: { include: [/mobile\.css/] },
    exclude: ['**/node_modules/**', '**/dist/**', '**/dist-desktop/**', 'e2e/**'],
  },
}));
