/**
 * Renders the app's PNG icons from assets/favicon.svg (the SD monogram).
 *
 * Run from the repo root after changing the artwork:
 *   node apps/mobile/scripts/render-icons.mjs
 *
 * Uses the Playwright Chromium that the web end-to-end tests already install
 * (`npx playwright install chromium` if it is missing). The PNGs are committed
 * so builds do not need a browser.
 */
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const assets = path.resolve(here, '..', 'assets');
const require = createRequire(path.resolve(here, '..', '..', 'web', 'package.json'));
const { chromium } = require('@playwright/test');

const svg = readFileSync(path.join(assets, 'favicon.svg'), 'utf8').replace(/<\?xml[^>]*\?>/, '');
const BRAND = '#2D2BB8';

/** `scale` is the share of the canvas the monogram's width takes. */
const page = (size, { background, scale, color }) => `<!doctype html>
<html><body style="margin:0;width:${size}px;height:${size}px;background:${background};display:flex;align-items:center;justify-content:center">
<div style="width:${Math.round(size * scale)}px;color:${color}">${svg
  .replace(/fill="#2D2BB8"/g, `fill="${color}"`)
  .replace('<svg ', '<svg style="display:block;width:100%;height:auto" ')}</div>
</body></html>`;

const targets = [
  // Launcher icon for stores and legacy Android: brand background, white mark.
  { file: 'icon.png', size: 1024, background: BRAND, scale: 0.62, color: '#ffffff', transparent: false },
  // Adaptive icon foreground: Android masks to ~66% of the canvas, so keep the mark inside it.
  { file: 'adaptive-icon.png', size: 1024, background: 'transparent', scale: 0.46, color: '#ffffff', transparent: true },
  // Splash mark on a white screen.
  { file: 'splash-icon.png', size: 1024, background: 'transparent', scale: 0.7, color: BRAND, transparent: true },
  // Status-bar notification icon: Android uses only the alpha channel.
  { file: 'notification-icon.png', size: 96, background: 'transparent', scale: 0.86, color: '#ffffff', transparent: true },
];

/**
 * Playwright wants the exact Chromium build of its own version. If that one is
 * not downloaded, fall back to the newest Chromium already on this machine
 * rather than failing; any recent build renders an SVG the same way.
 */
function installedChromium() {
  const root = path.join(process.env.LOCALAPPDATA ?? '', 'ms-playwright');
  if (!existsSync(root)) return undefined;
  const builds = readdirSync(root)
    .filter((name) => /^chromium-\d+$/.test(name))
    .sort((a, b) => Number(b.split('-')[1]) - Number(a.split('-')[1]));
  for (const build of builds) {
    for (const dir of ['chrome-win64', 'chrome-win']) {
      const exe = path.join(root, build, dir, 'chrome.exe');
      if (existsSync(exe)) return exe;
    }
  }
  return undefined;
}

const browser = await chromium.launch().catch(() => {
  const executablePath = process.env.CHROMIUM_PATH ?? installedChromium();
  if (!executablePath) throw new Error('No Chromium found. Run: npx playwright install chromium');
  return chromium.launch({ executablePath });
});
try {
  for (const target of targets) {
    const context = await browser.newContext({ viewport: { width: target.size, height: target.size }, deviceScaleFactor: 1 });
    const tab = await context.newPage();
    await tab.setContent(page(target.size, target));
    await tab.screenshot({ path: path.join(assets, target.file), omitBackground: target.transparent });
    await context.close();
    console.log('wrote', target.file);
  }
} finally {
  await browser.close();
}
