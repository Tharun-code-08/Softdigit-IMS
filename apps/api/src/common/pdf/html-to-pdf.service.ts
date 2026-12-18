import { existsSync } from 'fs';
import * as puppeteer from 'puppeteer';
import type { Browser } from 'puppeteer';
import { windowsHeadlessShellPath } from './pdf-browser';
import { htmlForPaper, PAPER_PDF_OPTIONS, type PaperSize } from './paper-size';
import { injectPdfTamilFont } from './pdf-fonts';

let browserPromise: Promise<Browser> | null = null;

interface PdfBrowserChoice {
  executablePath?: string;
  headless: true | 'shell';
}

async function resolveBrowser(): Promise<PdfBrowserChoice> {
  const configured = process.env.PUPPETEER_EXECUTABLE_PATH?.trim();
  if (configured && existsSync(configured)) return { executablePath: configured, headless: true };

  const shell = await windowsHeadlessShellPath();
  if (shell) return { executablePath: shell, headless: 'shell' };

  try {
    // puppeteer 25 resolves the bundled browser path asynchronously.
    const bundled = await puppeteer.executablePath?.();
    if (bundled && existsSync(bundled)) return { executablePath: bundled, headless: true };
  } catch {
    // Fall through to OS-specific candidates.
  }

  const candidates = [
    '/usr/bin/chromium-browser',
    '/usr/bin/chromium',
    '/usr/bin/google-chrome-stable',
    '/usr/bin/google-chrome',
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
  ];
  return { executablePath: candidates.find((path) => existsSync(path)), headless: true };
}

async function launchBrowser(): Promise<Browser> {
  const { executablePath, headless } = await resolveBrowser();
  try {
    return await puppeteer.launch({
      headless,
      args: [
        '--no-sandbox',
        '--disable-setuid-sandbox',
        '--disable-dev-shm-usage',
        '--disable-gpu',
        '--font-render-hinting=none',
      ],
      ...(executablePath ? { executablePath } : {}),
    });
  } catch (err) {
    const message = (err as Error).message ?? 'Unknown error';
    throw new Error(
      `PDF engine failed to start Chromium${executablePath ? ` (${executablePath})` : ''}: ${message}. ` +
        'Install Chromium/Chrome on the server or set PUPPETEER_EXECUTABLE_PATH.',
      { cause: err },
    );
  }
}

async function getBrowser(): Promise<Browser> {
  if (browserPromise) {
    try {
      const existing = await browserPromise;
      if (existing.connected) return existing;
    } catch {
      browserPromise = null;
    }
  }

  browserPromise = launchBrowser();
  const browser = await browserPromise;
  browser.on('disconnected', () => {
    browserPromise = null;
  });
  return browser;
}

export async function closePdfBrowser(): Promise<void> {
  if (!browserPromise) return;
  try {
    const browser = await browserPromise;
    await browser.close();
  } catch {
    // Ignore shutdown errors.
  } finally {
    browserPromise = null;
  }
}

/**
 * `pageSize: 'css'` takes the page size from the HTML's `@page` rule (a cheque leaf); A4 otherwise.
 * `paper: 'HALF_A4'` lays the HTML out for half an A4 sheet (invoices, see paper-size.ts).
 * `rollWidthMm` makes one page that wide and as long as its content (a till bill).
 */
export async function renderHtmlToPdfBuffer(html: string, options: { pageSize?: 'A4' | 'css'; paper?: PaperSize; rollWidthMm?: number } = {}): Promise<Buffer> {
  const paper = options.paper ? PAPER_PDF_OPTIONS[options.paper] : null;
  if (options.paper) html = htmlForPaper(html, options.paper);
  // Every document draws Tamil names (products, parties, addresses) with a face it carries itself.
  html = injectPdfTamilFont(html);
  const browser = await getBrowser();
  const page = await browser.newPage();
  try {
    await page.setContent(html, { waitUntil: 'load', timeout: 45_000 });
    // The web font arrives inline, but Chromium must have applied it before printing.
    await page.evaluate('document.fonts.ready.then(() => true)').catch(() => undefined);
    let roll: { width: string; height: string } | null = null;
    if (options.rollWidthMm) {
      await page.setViewport({ width: Math.round((options.rollWidthMm * 96) / 25.4), height: 100 });
      await page.emulateMediaType('print');
      const height = await page.evaluate('Math.ceil(document.body.getBoundingClientRect().height)');
      roll = { width: `${options.rollWidthMm}mm`, height: `${Number(height) + 2}px` };
    }
    const pdf = await page.pdf({
      ...(roll ? roll : paper ? { width: paper.width, height: paper.height } : options.pageSize === 'css' ? { preferCSSPageSize: true } : { format: 'A4' as const }),
      printBackground: true,
      margin: paper?.margin ?? { top: '0', right: '0', bottom: '0', left: '0' },
      timeout: 45_000,
    });
    const buffer = Buffer.from(pdf);
    if (buffer.length < 100 || buffer.subarray(0, 4).toString('ascii') !== '%PDF') {
      throw new Error('PDF render produced an empty or invalid file');
    }
    return buffer;
  } catch (err) {
    const message = (err as Error).message ?? 'PDF render failed';
    throw new Error(`Could not render PDF: ${message}`, { cause: err });
  } finally {
    await page.close().catch(() => undefined);
  }
}

process.once('beforeExit', () => {
  void closePdfBrowser();
});
