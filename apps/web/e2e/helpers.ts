import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, type APIRequestContext, type Page } from '@playwright/test';

const e2eDir = path.dirname(fileURLToPath(import.meta.url));
const sessionFile = path.join(e2eDir, '.auth', 'session.json');

export type E2eSession = {
  accessToken: string;
  user: Record<string, unknown>;
};

/** The seeded owner every spec signs in as; the environment overrides it for a database seeded with other credentials. */
export function adminCredentials() {
  return {
    email: process.env.PLAYWRIGHT_ADMIN_EMAIL ?? 'admin@retailims.com',
    password: process.env.PLAYWRIGHT_ADMIN_PASSWORD ?? 'Admin@123',
  };
}

/** Signs that owner in to the API, for a spec that arranges its data through the API; returns the request headers. */
export async function apiAuthHeaders(request: APIRequestContext) {
  const response = await request.post('/api/v1/auth/login', { data: adminCredentials() });
  expect(response.ok()).toBeTruthy();
  const body = (await response.json()) as { data: { accessToken: string } };
  return { Authorization: `Bearer ${body.data.accessToken}` };
}

export function writeE2eSession(session: E2eSession) {
  fs.mkdirSync(path.dirname(sessionFile), { recursive: true });
  fs.writeFileSync(sessionFile, JSON.stringify(session), 'utf8');
}

function readE2eSession(): E2eSession | null {
  try {
    const parsed = JSON.parse(fs.readFileSync(sessionFile, 'utf8')) as E2eSession;
    if (parsed?.accessToken && parsed?.user) return parsed;
  } catch {
    // setup has not run yet
  }
  return null;
}

function authEnvelope(session: E2eSession) {
  return JSON.stringify({ success: true, data: { accessToken: session.accessToken, user: session.user } });
}

/**
 * Reuse the session from the real login setup for module-layout tests. Startup
 * validates cached tokens via /auth/me; expired tokens can still use refresh.
 */
export async function installAuthRefreshStub(page: Page) {
  const session = readE2eSession();

  await page.route('**/api/v1/auth/refresh', async (route) => {
    if (!session) {
      await route.continue();
      return;
    }
    await route.fulfill({
      status: 201,
      contentType: 'application/json',
      body: authEnvelope(session),
    });
  });

  await page.route('**/api/v1/auth/me', async (route) => {
    if (!session) {
      await route.continue();
      return;
    }
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ success: true, data: session.user }),
    });
  });
}

/**
 * Marks the first-run tour as seen for the signed-in e2e user, before the app loads, so its welcome dialog never
 * covers the page in a fresh test browser (the key is the one lib/walkthrough.ts reads).
 */
export async function skipFirstRunTour(page: Page) {
  const userId = readE2eSession()?.user?.id;
  if (typeof userId !== 'string') return;
  await page.addInitScript((id) => {
    try {
      window.localStorage.setItem(`softdigit:walkthrough:v1:${id}`, 'done');
    } catch {
      // storage blocked: the tour stays closed anyway
    }
  }, userId);
}

/** Wait until auth bootstrap finished and the app shell top bar is visible. */
export async function waitForAppShell(page: Page) {
  await expect(page).not.toHaveURL(/\/login(?:\?|$)/, { timeout: 30_000 });
  await expect(page.getByRole('banner').getByRole('button', { name: 'Open application launcher' })).toBeVisible({ timeout: 30_000 });
  await expect(page.getByRole('main').getByRole('heading', { level: 1 }).first()).toBeVisible({ timeout: 30_000 });
}

export async function gotoAuthed(page: Page, path: string) {
  await installAuthRefreshStub(page);
  // The first-run tour opens for anyone this browser has not seen, and covers the page.
  await skipFirstRunTour(page);
  await page.goto(path, { waitUntil: 'domcontentloaded' });
  await waitForAppShell(page);
}
