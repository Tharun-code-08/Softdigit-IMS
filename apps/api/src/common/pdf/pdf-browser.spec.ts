import * as puppeteer from 'puppeteer';
import { windowsHeadlessShellPath } from './pdf-browser';

jest.mock('puppeteer', () => ({ executablePath: jest.fn() }));

const executablePath = puppeteer.executablePath as unknown as jest.Mock;
const SHELL = 'C:\\cache\\chrome-headless-shell\\chrome-headless-shell.exe';

describe('windowsHeadlessShellPath', () => {
  beforeEach(() => {
    executablePath.mockReset();
    executablePath.mockResolvedValue(SHELL);
  });

  it('returns the headless shell on Windows when it is installed', async () => {
    await expect(windowsHeadlessShellPath({ platform: 'win32', exists: () => true })).resolves.toBe(SHELL);
    expect(executablePath).toHaveBeenCalledWith({ headless: 'shell' });
  });

  it('leaves other platforms on their usual browser without asking Puppeteer', async () => {
    for (const platform of ['linux', 'darwin'] as const) {
      await expect(windowsHeadlessShellPath({ platform, exists: () => true })).resolves.toBeUndefined();
    }
    expect(executablePath).not.toHaveBeenCalled();
  });

  it('falls back when the shell is not installed', async () => {
    const exists = jest.fn().mockReturnValue(false);
    await expect(windowsHeadlessShellPath({ platform: 'win32', exists })).resolves.toBeUndefined();
    expect(exists).toHaveBeenCalledWith(SHELL);
  });

  it('falls back when Puppeteer cannot work out the path', async () => {
    executablePath.mockRejectedValue(new Error('no cache directory'));
    await expect(windowsHeadlessShellPath({ platform: 'win32', exists: () => true })).resolves.toBeUndefined();
  });
});
