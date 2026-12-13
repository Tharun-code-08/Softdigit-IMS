import { expect, test as base, type APIRequestContext, type Locator, type Page, type Request, type Response } from '@playwright/test';
import { adminCredentials, gotoAuthed } from '../helpers';

/**
 * Shared pieces of the Accounting browser suite. Every test fails on a JavaScript error or a failed API call,
 * unless it says it expects one (`problems.allow`).
 */

export type Problems = {
  list: string[];
  /** A failure this test causes on purpose, e.g. /409 .*accounts/. */
  allow: (pattern: RegExp) => void;
};

export const test = base.extend<{ problems: Problems }>({
  problems: [
    async ({ page }, use) => {
      const list: string[] = [];
      const allowed: RegExp[] = [];
      page.on('pageerror', (error) => list.push(`page error: ${error.message}`));
      page.on('response', (response) => {
        const url = new URL(response.url());
        if (response.status() < 400 || !url.pathname.startsWith('/api/')) return;
        // The notice banner has its own limit of 30 a minute, which a suite opening page after page passes.
        if (response.status() === 429 && url.pathname === '/api/v1/status/notices') return;
        list.push(`${response.status()} ${response.request().method()} ${url.pathname}`);
      });
      await use({ list, allow: (pattern) => allowed.push(pattern) });
      expect(list.filter((p) => !allowed.some((a) => a.test(p))), 'errors seen in the browser').toEqual([]);
    },
    { auto: true },
  ],
});

export { expect };

export async function open(page: Page, path: string) {
  await gotoAuthed(page, path);
  await page.waitForLoadState('networkidle');
}

let ownerToken: string | null = null;

/** The seeded owner's API, for arranging records and reading the figures the screens are checked against. */
export async function ownerApi(request: APIRequestContext) {
  // One sign-in per worker: signing in is limited per minute.
  if (!ownerToken) {
    const login = await request.post('/api/v1/auth/login', { data: adminCredentials() });
    expect(login.ok(), await login.text()).toBeTruthy();
    ownerToken = ((await login.json()) as { data: { accessToken: string } }).data.accessToken;
  }
  const token = ownerToken;
  const headers = { Authorization: `Bearer ${token}` };
  const read = async <T>(response: import('@playwright/test').APIResponse): Promise<T> => {
    expect(response.ok(), `${response.url()} → ${response.status()}: ${await response.text()}`).toBeTruthy();
    return ((await response.json()) as { data: T }).data;
  };
  return {
    get: async <T>(path: string) => read<T>(await request.get(`/api/v1${path}`, { headers })),
    post: async <T>(path: string, data: unknown = {}) => read<T>(await request.post(`/api/v1${path}`, { headers, data })),
    patch: async <T>(path: string, data: unknown) => read<T>(await request.patch(`/api/v1${path}`, { headers, data })),
    /** For calls that are meant to be refused: the status and the server's words. */
    refusal: async (method: 'POST' | 'PUT' | 'PATCH' | 'DELETE' | 'GET', path: string, data?: unknown) => {
      const response = await request.fetch(`/api/v1${path}`, { method, headers, data });
      return { status: response.status(), text: await response.text() };
    },
  };
}

export type OwnerApi = Awaited<ReturnType<typeof ownerApi>>;

export type Account = { id: string; code: string; name: string; isGroup: boolean; templateKey: string | null; rootType: string };

/** The bank account the setup adds. */
export const BANK_CODE = '1121';

/** Which option: its place among the real choices (1 is the first) or words in its label. */
export type Choice = number | RegExp;

/**
 * Chooses from a dropdown by its label, whether it is a browser `<select>` or the app's own select (a button that
 * opens a list, with a search box on the long ones), so the tests hold while the dropdowns are being replaced.
 */
export async function pick(page: Page, label: string, choice: Choice, scope: Locator | Page = page) {
  const control = scope.getByLabel(label, { exact: true }).first();
  await control.waitFor();
  if ((await control.evaluate((el) => el.tagName)) === 'SELECT') {
    const real = control.locator('option[value]:not([value=""])');
    await real.first().waitFor({ state: 'attached' });
    const options = await real.evaluateAll((els) => els.map((el) => ({ value: (el as HTMLOptionElement).value, text: el.textContent ?? '' })));
    const wanted = typeof choice === 'number' ? options[Math.min(choice, options.length) - 1] : options.find((o) => choice.test(o.text));
    expect(wanted, `no option ${String(choice)} under "${label}"`).toBeTruthy();
    await control.selectOption(wanted!.value);
    return;
  }
  await control.click();
  // The "Choose…" and "No shop" entries are not counted, as an empty <option> is not above.
  const options = page.getByRole('option').and(page.locator(':not([data-empty-choice])'));
  const wanted = typeof choice === 'number' ? options.nth(choice - 1) : options.filter({ hasText: choice }).first();
  await wanted.click();
}

export async function confirmIfAsked(page: Page) {
  const dialog = page.getByRole('alertdialog');
  if (await dialog.waitFor({ timeout: 1_500 }).then(() => true, () => false)) await dialog.getByRole('button').last().click();
}

/** Runs a form's last step and checks the server took everything it sent. */
export async function saves(page: Page, act: () => Promise<void>) {
  const writes: Response[] = [];
  // Only requests sent from here on are counted; one already on its way (a file preview) is not waited for.
  const waiting = new Set<Request>();
  let quietSince = Date.now();
  const isWrite = (method: string, url: string) => method !== 'GET' && url.includes('/api/v1/') && !url.includes('/auth/');
  const sent = (request: Request) => {
    if (isWrite(request.method(), request.url())) waiting.add(request);
  };
  const done = (request: Request) => {
    if (!waiting.delete(request)) return;
    quietSince = Date.now();
  };
  const seen = (response: Response) => {
    if (isWrite(response.request().method(), response.url())) writes.push(response);
  };
  page.on('request', sent).on('requestfinished', done).on('requestfailed', done).on('response', seen);
  try {
    await act();
    await confirmIfAsked(page);
    await expect.poll(() => writes.length, { message: 'nothing was sent to the server' }).toBeGreaterThan(0);
    // A form may send one thing after another (save, then post): wait until none is out and none follows.
    await expect.poll(() => waiting.size === 0 && Date.now() - quietSince > 700, { message: 'the save did not finish' }).toBe(true);
    await page.waitForLoadState('networkidle');
  } finally {
    page.off('request', sent).off('requestfinished', done).off('requestfailed', done).off('response', seen);
  }
  for (const write of writes) {
    expect(write.status(), `${write.request().method()} ${write.url()}: ${await write.text().catch(() => '')}`).toBeLessThan(400);
  }
}

export const today = () => new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
