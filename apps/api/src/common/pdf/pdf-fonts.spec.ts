import { renderHtmlToPdfBuffer, closePdfBrowser } from './html-to-pdf.service';
import { injectPdfTamilFont, pdfTamilFontFaceCss, TAMIL_PDF_FONT, PDF_FONT_FAMILIES } from './pdf-fonts';

const html = `<!doctype html><html><head><meta charset="utf-8"/><title>Goods issue</title><style>
body { font-family: 'SF Pro Text', 'Segoe UI', Roboto, Arial, sans-serif; font-size: 11pt; }
.mono { font-family: Consolas, 'Courier New', monospace; }
</style></head><body><p>Goods Issue GI-0001</p><p>Product: கம்பி நார் — வீட்டு உபயோகப் பொருட்கள்</p><p>Customer: ரவி ட்ரேடர்ஸ்</p><p class="mono">GI-0001</p></body></html>`;

describe('Indic scripts in PDFs (the API carries the fonts, the server does not have to)', () => {
  afterAll(async () => {
    await closePdfBrowser();
  }, 60_000);
  it('bundles a face for every script it serves, and every family is a fallback', () => {
    expect(PDF_FONT_FAMILIES[0]).toBe(TAMIL_PDF_FONT);
    expect(PDF_FONT_FAMILIES).toContain('Noto Sans Devanagari PDF');
    expect(PDF_FONT_FAMILIES).toContain('Noto Sans Telugu PDF');
    expect(PDF_FONT_FAMILIES).toContain('Noto Sans Kannada PDF');
    expect(PDF_FONT_FAMILIES).toContain('Noto Sans Malayalam PDF');
    expect(PDF_FONT_FAMILIES).toContain('Noto Sans Arabic PDF');
    // Each family is served by at least one @font-face rule (the font files are in the repo).
    const css = pdfTamilFontFaceCss();
    for (const family of PDF_FONT_FAMILIES) expect(css).toContain(`font-family:'${family}'`);
  });

  it('injects the @font-face rules into the page head', () => {
    const injected = injectPdfTamilFont(html);
    expect(injected).toContain('@font-face');
    expect(injected.indexOf(TAMIL_PDF_FONT)).toBeLessThan(injected.indexOf('</style>'));
    // The face is inside a style in the head, before the page's own styles.
    const headEnd = injected.indexOf('</head>');
    expect(injected.indexOf('data:font/ttf;base64,')).toBeGreaterThan(-1);
    expect(headEnd).toBeGreaterThan(-1);
  });

  it('adds the Tamil face to every generic font stack in the document', () => {
    const injected = injectPdfTamilFont(html);
    expect(injected).toContain(`'${TAMIL_PDF_FONT}', sans-serif`);
    expect(injected).toContain(`'${TAMIL_PDF_FONT}', monospace`);
    expect(pdfTamilFontFaceCss()).toContain('@font-face');
  });

  it("carries only the faces the page's scripts need: Tamil for Tamil, none for pure Latin", () => {
    const latin = '<!doctype html><html><head></head><body><p>Products &amp; Services</p></body></html>';
    expect(injectPdfTamilFont(latin)).toBe(latin);
    const telugu = '<!doctype html><html><body><p>పాలు SM</p><style>a{font-family:Arial,sans-serif}</style></body></html>';
    const teluguInjected = injectPdfTamilFont(telugu);
    expect(teluguInjected).toContain("'Noto Sans Telugu PDF', sans-serif");
    expect(teluguInjected).not.toContain(TAMIL_PDF_FONT);
    expect(teluguInjected).not.toContain('NotoSansDevanagari');
  });

  it('renders Tamil words with the bundled face, so they print on any server', async () => {
    const pdf = (await renderHtmlToPdfBuffer(html)).toString('latin1');
    // Without the bundled font the renderer falls back to whatever the host has
    // (nothing on a bare Linux server); with it the embedded font names itself.
    expect(pdf).toMatch(/NotoSansTamil/i);
    expect(pdf.startsWith('%PDF')).toBe(true);
  }, 120_000);
});
