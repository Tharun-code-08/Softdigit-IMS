import { existsSync, readFileSync } from 'fs';
import * as path from 'path';

/**
 * The PDF engine is Chromium: it can only draw Indic text with a font that has those glyphs. Servers rarely ship
 * one, so the API bundles the Noto Sans faces for the scripts Indian users type (Tamil, Telugu, Kannada,
 * Malayalam, Devanagari, Bengali, Gujarati, Odia, Gurmukhi and Arabic for Urdu; SIL Open Font License) and every
 * rendered document gets the ones it needs injected here — PO and GI documents, invoices till the ledger, whatever
 * prints a product name, party or address in any of them.
 */

/** The first face of the fallback: Tamil is the script this started with. */
export const TAMIL_PDF_FONT = 'Noto Sans Tamil PDF';

/** Every bundled face in fallback order: each is tried per character until one has the glyph. */
export const PDF_FONT_FAMILIES: readonly string[] = [
  TAMIL_PDF_FONT,
  'Noto Sans Devanagari PDF',
  'Noto Sans Telugu PDF',
  'Noto Sans Kannada PDF',
  'Noto Sans Malayalam PDF',
  'Noto Sans Bengali PDF',
  'Noto Sans Gujarati PDF',
  'Noto Sans Oriya PDF',
  'Noto Sans Gurmukhi PDF',
  'Noto Sans Arabic PDF',
];

const FONTS: ReadonlyArray<{
  family: string;
  file: string;
  /** The code points the face exists for; a page that shows none of them does not carry the face. */
  used: RegExp;
}> = [
  { family: 'Noto Sans Tamil PDF', file: 'NotoSansTamil', used: /[\u0B80-\u0BFF]/ },
  { family: 'Noto Sans Devanagari PDF', file: 'NotoSansDevanagari', used: /[\u0900-\u097F]/ },
  { family: 'Noto Sans Telugu PDF', file: 'NotoSansTelugu', used: /[\u0C00-\u0C7F]/ },
  { family: 'Noto Sans Kannada PDF', file: 'NotoSansKannada', used: /[\u0C80-\u0CFF]/ },
  { family: 'Noto Sans Malayalam PDF', file: 'NotoSansMalayalam', used: /[\u0D00-\u0D7F]/ },
  { family: 'Noto Sans Bengali PDF', file: 'NotoSansBengali', used: /[\u0980-\u09FF]/ },
  { family: 'Noto Sans Gujarati PDF', file: 'NotoSansGujarati', used: /[\u0A80-\u0AFF]/ },
  { family: 'Noto Sans Oriya PDF', file: 'NotoSansOriya', used: /[\u0B00-\u0B7F]/ },
  { family: 'Noto Sans Gurmukhi PDF', file: 'NotoSansGurmukhi', used: /[\u0A00-\u0A7F]/ },
  { family: 'Noto Sans Arabic PDF', file: 'NotoSansArabic', used: /[\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF\uFB50-\uFDFF\uFE70-\uFEFF]/ },
];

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

function faceCss(family: string, weight: number, buffer: Buffer): string {
  // Inlined as a data URI: the page is built with setContent, so no request can fetch a font file.
  return `@font-face{font-family:'${family}';font-style:normal;font-weight:${weight};src:url(data:font/ttf;base64,${buffer.toString('base64')}) format('truetype');}`;
}

/**
 * The faces a page needs: every script its text names, whether in the data or in the frame's own words.
 * Faces are heavy (data URIs in the page), so a Latin-only document carries none at all.
 */
function neededFonts(html: string) {
  return FONTS.filter((font) => font.used.test(html));
}

let facesCache: Map<string, string> | null = null;

function faceFor(font: { family: string; file: string }): string {
  const cache = (facesCache ??= new Map());
  const hit = cache.get(font.family);
  if (hit !== undefined) return hit;
  const regular = readBundledFont(`${font.file}-Regular.ttf`);
  const bold = readBundledFont(`${font.file}-Bold.ttf`);
  const css = [regular ? faceCss(font.family, 400, regular) : '', bold ? faceCss(font.family, 700, bold) : ''].join('');
  cache.set(font.family, css);
  return css;
}

/** The @font-face rules for every bundled face, and every family, whether or not a given page uses it. */
export function pdfTamilFontFaceCss(): string {
  return FONTS.map((font) => faceFor(font)).join('');
}

/**
 * Puts the page's faces into it, and into every font stack: each needed face is
 * appended where a `sans-serif` or `monospace` generic ends the stack, so its
 * glyphs are found per character whatever the document styles use. Latin keeps
 * the brand face; each script falls through the faces until one has the glyph.
 */
export function injectPdfTamilFont(html: string): string {
  const needed = neededFonts(html);
  const faces = needed.map((font) => faceFor(font)).join('');
  if (!faces) return html;
  const style = `<style data-pdf-font>${faces}</style>`;
  const withFaces = /<head[^>]*>/i.test(html) ? html.replace(/<head[^>]*>/i, (head) => head + style) : style + html;
  const family = needed.map((font) => `'${font.family}', `).join('');
  return withFaces
    .replace(/(?!')sans-serif(?!')/g, `${family}sans-serif`)
    .replace(/(?!')monospace(?!')/g, `${family}monospace`);
}
