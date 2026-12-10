/**
 * Renders public/og-image.png (1200x630), the picture WhatsApp, LinkedIn, X and Slack show when the site's link
 * is shared, and the large image a search result can carry. The PNG is committed; run this only to change it.
 * Run: node scripts/generate-og-image.mjs
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Resvg } from '@resvg/resvg-js';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const publicDir = join(root, 'public');
const logo = readFileSync(join(publicDir, 'LandingPageLogo.svg')).toString('base64');

const NAVY = '#173e73';
const FONT = "'Segoe UI', 'Helvetica Neue', Arial, sans-serif";

const card = (x, y, label, value) => `
  <g transform="translate(${x} ${y})">
    <rect width="250" height="96" rx="16" fill="#ffffff" stroke="#e2e8f0" stroke-width="2"/>
    <text x="24" y="38" font-family="${FONT}" font-size="20" fill="#64748b">${label}</text>
    <text x="24" y="76" font-family="${FONT}" font-size="34" font-weight="700" fill="${NAVY}">${value}</text>
  </g>`;

const svg = `
<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="1200" height="630" viewBox="0 0 1200 630">
  <rect width="1200" height="630" fill="#ffffff"/>
  <rect width="1200" height="430" fill="#eef3fa"/>
  <image x="72" y="64" width="360" height="66" xlink:href="data:image/svg+xml;base64,${logo}"/>
  <text x="72" y="236" font-family="${FONT}" font-size="76" font-weight="700" fill="${NAVY}">Stock, billing and GST.</text>
  <text x="72" y="326" font-family="${FONT}" font-size="76" font-weight="700" fill="#2d2bb8">One simple app.</text>
  <text x="72" y="392" font-family="${FONT}" font-size="30" fill="#475569">GST billing and inventory software for shops in India</text>
  ${card(72, 470, 'Point of sale', 'GST invoices')}
  ${card(346, 470, 'Stock', 'Every store')}
  ${card(620, 470, 'Buying', 'Quotes &amp; POs')}
  <g transform="translate(906 470)">
    <rect width="222" height="96" rx="16" fill="${NAVY}"/>
    <text x="111" y="60" text-anchor="middle" font-family="${FONT}" font-size="32" font-weight="700" fill="#ffffff">Start free</text>
  </g>
  <text x="1128" y="604" text-anchor="end" font-family="${FONT}" font-size="22" fill="#64748b">softdigitconsulting.com</text>
</svg>`;

const png = new Resvg(svg, {
  font: { loadSystemFonts: true, defaultFontFamily: 'Segoe UI' },
  fitTo: { mode: 'width', value: 1200 },
}).render().asPng();

writeFileSync(join(publicDir, 'og-image.png'), png);
console.log(`Wrote public/og-image.png (${png.length} bytes)`);
