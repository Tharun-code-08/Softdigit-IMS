import { existsSync } from 'fs';
import * as puppeteer from 'puppeteer';

interface HeadlessShellEnv {
  platform: NodeJS.Platform;
  exists: (path: string) => boolean;
}

/**
 * Path to Puppeteer's `chrome-headless-shell` on Windows, or undefined when the PDF engine
 * should launch the browser it always has (any other platform, or the shell is not installed).
 *
 * Every time Puppeteer starts full Chrome on Windows, Windows records a failed sign-in for
 * the current user (Security event 4625, raised by chrome.exe), and ten of those within ten
 * minutes lock the account. A test run that renders PDFs starts a browser per suite and gets
 * there quickly. The headless shell is the same rendering engine without the rest of the
 * browser and does not touch the Windows account, so Windows prefers it. Puppeteer installs
 * it next to Chrome by default.
 */
export async function windowsHeadlessShellPath(env: Partial<HeadlessShellEnv> = {}): Promise<string | undefined> {
  const { platform, exists } = { platform: process.platform, exists: existsSync, ...env };
  if (platform !== 'win32') return undefined;
  try {
    // Only computes where this Puppeteer version keeps the binary; nothing is downloaded.
    const path = await puppeteer.executablePath({ headless: 'shell' });
    return path && exists(path) ? path : undefined;
  } catch {
    return undefined;
  }
}
