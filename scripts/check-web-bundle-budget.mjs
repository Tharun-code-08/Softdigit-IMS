import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';

const root = process.cwd();
const distDir = join(root, 'apps/web/dist');
const assetsDir = join(distDir, 'assets');

// Budgets in KB (minified, not gzipped). Set from the sizes at the time with
// some headroom; raise one deliberately when a size increase is intended.
const limits = {
  // The entry chunk includes AppLayout (the app shell) and the router.
  // Raised from 90KB to 91KB when the account deletion page's route and search text took it to 90.5KB, and to 92KB when
  // the CRM of round 2 (#1170) passed 91.0KB: it names the files of every page, and there are more of them.
  entryJsKb: Number(process.env.BUNDLE_BUDGET_ENTRY_JS_KB ?? process.env.BUNDLE_BUDGET_APP_LAYOUT_KB ?? 92),
  // Tailwind writes the utilities of every page into this one stylesheet, and it scans every file
  // under apps/web but the tests, imported or not: components left behind by a removed page still cost CSS here.
  // Raised from 220KB to 235KB after the new landing page (#778), the assistant panel and the shared
  // field style (#638) took it to 239.8KB. Deleting the old landing page's components and the
  // hand-written rules nothing used brought it back to 220.3KB.
  // Raised from 235KB to 236KB when the price updates list's highlights (#1178) took it to 235.4KB.
  entryCssKb: Number(process.env.BUNDLE_BUDGET_ENTRY_CSS_KB ?? 236),
  // The rules that only apply below 768px. The build moves them out of the entry stylesheet
  // (apps/web/src/lib/phone-css.ts), so desktops do not wait for them; phones load both files.
  phoneCssKb: Number(process.env.BUNDLE_BUDGET_PHONE_CSS_KB ?? 60),
  vendorReactKb: Number(process.env.BUNDLE_BUDGET_VENDOR_REACT_KB ?? 260),
  // Despite its name, the page-products chunk holds the shared app code the products page reaches
  // (Rolldown pulls a group's dependencies into it: about 370 modules, loaded by nearly every page).
  // Raised from 550KB to 600KB after #563's simple navigation and product form took it to 553KB.
  productsPageKb: Number(process.env.BUNDLE_BUDGET_PRODUCTS_PAGE_KB ?? 600),
};

/** The entry script or stylesheet, as referenced by the built index.html. */
function entryAsset(pattern) {
  const html = readFileSync(join(distDir, 'index.html'), 'utf8');
  const match = html.match(pattern);
  return match ? join(distDir, match[1]) : null;
}

/** A named chunk from the vite.config.ts `codeSplitting` groups, e.g. `page-products-<hash>.js`. */
function namedChunk(prefix) {
  const match = readdirSync(assetsDir).find((name) => name.startsWith(`${prefix}-`) && name.endsWith('.js'));
  return match ? join(assetsDir, match) : null;
}

const checks = [
  {
    name: 'Entry JS (app shell)',
    path: entryAsset(/<script type="module"[^>]*src="\/(assets\/[^"]+\.js)"/),
    limitKb: limits.entryJsKb,
  },
  {
    name: 'Entry CSS',
    path: entryAsset(/<link rel="stylesheet"[^>]*href="\/(assets\/[^"]+\.css)"/),
    limitKb: limits.entryCssKb,
  },
  {
    name: 'Phone CSS',
    path: entryAsset(/<link media="[^"]*" rel="stylesheet"[^>]*href="\/(assets\/phone-[^"]+\.css)"/),
    limitKb: limits.phoneCssKb,
  },
  { name: 'vendor-react chunk', path: namedChunk('vendor-react'), limitKb: limits.vendorReactKb },
  { name: 'page-products chunk', path: namedChunk('page-products'), limitKb: limits.productsPageKb },
];

// A missing asset fails the check: otherwise a renamed chunk silently turns
// the budget off, which is what happened when the chunk names changed.
const failures = [];
for (const item of checks) {
  if (!item.path) {
    failures.push(`${item.name} not found in apps/web/dist (renamed? update this script)`);
    continue;
  }
  const kb = statSync(item.path).size / 1024;
  console.log(`${item.name}: ${kb.toFixed(1)}KB (budget ${item.limitKb}KB)`);
  if (kb > item.limitKb) {
    failures.push(`${item.name} ${kb.toFixed(1)}KB exceeds ${item.limitKb}KB`);
  }
}

// Heavy optional libraries load only with the pages that use them: never preloaded by
// index.html, never imported up front by the app shell or the shared chunk (page-products).
// A small dependency they share with the app (clsx did, through recharts) can drag a whole
// library onto every page without any page importing it.
const HEAVY = ['recharts', 'xlsx', 'jspdf'];
const indexHtml = readFileSync(join(distDir, 'index.html'), 'utf8');
const shared = [
  { name: 'Entry JS (app shell)', path: checks[0].path },
  { name: 'page-products chunk', path: namedChunk('page-products') },
].filter((item) => item.path);
for (const lib of HEAVY) {
  if (new RegExp(`assets/${lib}-[^"]+\\.js`).test(indexHtml)) {
    failures.push(`index.html preloads the ${lib} chunk: it would load on every page`);
  }
  // A static import of a sibling chunk, e.g. import{a as b}from"./recharts-XXXX.js" or import"./recharts-XXXX.js".
  const staticImport = new RegExp(`(?:from|import)\\s*"\\./${lib}-[^"]+\\.js"`);
  for (const item of shared) {
    if (staticImport.test(readFileSync(item.path, 'utf8'))) {
      failures.push(`${item.name} imports the ${lib} chunk up front: it would load on every page`);
    }
  }
}
console.log(`Heavy chunks (${HEAVY.join(', ')}) loaded only on demand: ${failures.some((f) => HEAVY.some((lib) => f.includes(lib))) ? 'no' : 'yes'}`);

if (failures.length > 0) {
  console.error('Bundle budget check failed:');
  for (const f of failures) console.error(`- ${f}`);
  process.exit(1);
}

console.log('Bundle budget check passed.');
