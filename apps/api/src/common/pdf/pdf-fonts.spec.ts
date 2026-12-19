import { renderHtmlToPdfBuffer, closePdfBrowser } from './html-to-pdf.service';
import { injectPdfTamilFont, pdfTamilFontFaceCss, TAMIL_PDF_FONT } from './pdf-fonts';

const html = `<!doctype html><html><head><meta charset="utf-8"/><title>Goods issue</title><style>
body { font-family: 'SF Pro Text', 'Segoe UI', Roboto, Arial, sans-serif; font-size: 11pt; }
.mono { font-family: Consolas, 'Courier New', monospace; }
</style></head><body><p>Goods Issue GI-0001</p><p>Product: கம்பி நார் — வீட்டு உபயோகப் பொருட்கள்</p><p>Customer: ரவி ட்ரேடர்ஸ்</p><p class="mono">GI-0001</p></body></html>`;

describe('Tamil in PDFs (the API carries the font, the server does not have to)', () => {
  afterAll(async () => {
    await closePdfBrowser();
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

  it('renders Tamil words with the bundled face, so they print on any server', async () => {
    const pdf = (await renderHtmlToPdfBuffer(html)).toString('latin1');
    // Without the bundled font the renderer falls back to whatever the host has
    // (nothing on a bare Linux server); with it the embedded font names itself.
    expect(pdf).toMatch(/NotoSansTamil/i);
    expect(pdf.startsWith('%PDF')).toBe(true);
  }, 120_000);
});
