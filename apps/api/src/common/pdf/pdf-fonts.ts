import { existsSync, readFileSync } from 'fs';
import * as path from 'path';

/**
 * The PDF engine is Chromium: it can only draw Tamil (and other Indic scripts) with a font that has them.
 * Servers rarely ship one, so the API bundles Noto Sans Tamil (SIL Open Font License) and every rendered
 * document gets it injected here — GI and PO documents, invoices till the ledger, whatever prints Tamil
 * product names, parties or addresses.
 */

/** The family name the bundled face is served under. It sits last in every font stack, so Latin keeps the brand face and Tamil falls through to this one. */
export const TAMIL_PDF_FONT = 'Noto Sans Tamil PDF';

const FONT_DIRECTORIES = [
  path.join(__dirname, 'fonts'), // compiled dist (and jest, where src mirrors the layout)
  path.join(__dirname, '..', 'fonts'),
  path.join(process.cwd(), 'apps', 'api', 'dist', 'common', 'pdf', 'fonts'),
  path.join(process.cwd(), 'apps', 'api', 'src', 'common', 'pdf', 'fonts'),
  path.join(process.cwd(), 'dist', 'common', 'pdf', 'fonts'),
];

function readBundledFont(name: string): Buffer | null {
  for (const dir of FONT_DIRECTORIES) {
    const file = path.join(dir, name);
    if (existsSync(file)) return readFileSync(file);
  }
  return null;
}

function faceCss(weight: number, buffer: Buffer): string {
  // Inlined as a data URI: the page is built with setContent, so no request can fetch a font file.
  return `@font-face{font-family:'${TAMIL_PDF_FONT}';font-style:normal;font-weight:${weight};src:url(data:font/ttf;base64,${buffer.toString('base64')}) format('truetype');}`;
}

let facesCache: string | null = null;

/** The @font-face rules for the bundled Tamil faces (regular and bold), or '' when the font files are missing. */
export function pdfTamilFontFaceCss(): string {
  if (facesCache === null) {
    const regular = readBundledFont('NotoSansTamil-Regular.ttf');
    const bold = readBundledFont('NotoSansTamil-Bold.ttf');
    facesCache = [regular ? faceCss(400, regular) : '', bold ? faceCss(700, bold) : ''].join('');
  }
  return facesCache;
}

/**
 * Puts the bundled Tamil face into the page, and into every font stack: any
 * `sans-serif` or `monospace` generic gets the Tamil face prepended, so its
 * glyphs are found per character whatever stack the document styles use.
 */
export function injectPdfTamilFont(html: string): string {
  const faces = pdfTamilFontFaceCss();
  if (!faces) return html;
  const style = `<style data-pdf-font>${faces}</style>`;
  const withFaces = /<head[^>]*>/i.test(html) ? html.replace(/<head[^>]*>/i, (head) => head + style) : style + html;
  const family = `'${TAMIL_PDF_FONT}', `;
  return withFaces
    .replace(/(?!')sans-serif(?!')/g, `${family}sans-serif`)
    .replace(/(?!')monospace(?!')/g, `${family}monospace`);
}
