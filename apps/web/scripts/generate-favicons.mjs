/**
 * Renders public/favicon.svg into PNG + ICO for browsers that cache /favicon.ico and for iOS (apple-touch-icon).
 * Run: node scripts/generate-favicons.mjs
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Resvg } from '@resvg/resvg-js';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const publicDir = join(root, 'public');
const svg = readFileSync(join(publicDir, 'favicon.svg'), 'utf8');

function renderPng(size) {
  const resvg = new Resvg(svg, {
    fitTo: { mode: 'width', value: size },
  });
  return resvg.render().asPng();
}

/**
 * An .ico that holds PNG images (every browser since IE9 reads them). Written by hand because png-to-ico
 * fails on the PNGs resvg produces.
 */
function pngsToIco(images) {
  const header = Buffer.alloc(6);
  header.writeUInt16LE(1, 2); // type: icon
  header.writeUInt16LE(images.length, 4);
  const entries = Buffer.alloc(16 * images.length);
  let offset = header.length + entries.length;
  images.forEach(({ size, png }, i) => {
    const at = i * 16;
    entries.writeUInt8(size, at); // width (0 would mean 256)
    entries.writeUInt8(size, at + 1); // height
    entries.writeUInt16LE(1, at + 4); // colour planes
    entries.writeUInt16LE(32, at + 6); // bits per pixel
    entries.writeUInt32LE(png.length, at + 8);
    entries.writeUInt32LE(offset, at + 12);
    offset += png.length;
  });
  return Buffer.concat([header, entries, ...images.map(({ png }) => png)]);
}

const png32 = renderPng(32);
const png48 = renderPng(48);
const png180 = renderPng(180);

writeFileSync(join(publicDir, 'favicon-32.png'), png32);
writeFileSync(join(publicDir, 'apple-touch-icon.png'), png180);

// 48px is the size Google asks for beside a result; 32px is what a browser tab uses.
writeFileSync(
  join(publicDir, 'favicon.ico'),
  pngsToIco([
    { size: 32, png: png32 },
    { size: 48, png: png48 },
  ]),
);

console.log('Wrote favicon-32.png, apple-touch-icon.png, favicon.ico');
