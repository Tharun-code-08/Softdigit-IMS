import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { PHONE_APPS } from './manifest';

type WebLink = { id: string; module?: string; permission?: string };
type WebApp = { id: string; sections: Array<{ links: WebLink[] }> };

// Loaded by a computed path: the website's file uses the website's own `@/` aliases, which the
// phone's typecheck cannot follow. Vitest only needs the plain data.
const WEB_MANIFEST = path.resolve(__dirname, '..', '..', '..', '..', 'web', 'src', 'lib', 'apps', 'manifest.ts');

/**
 * Pages the website has moved and the phone has not followed yet. The module partition of December
 * 2026 put every website page in one app; the phone's screens change later, with their own approved
 * brief. Keyed by the phone's `app:link id`; each entry names the website page the phone link still
 * mirrors, and that page's module is still compared. Remove an entry when the phone moves the page:
 * the test fails on an entry that is no longer needed.
 */
const WAITING_FOR_PHONE: Record<string, { webApp: string; webId: string; why: string }> = {
  'inventory:store-closing': { webApp: 'accounting', webId: 'store-closing', why: 'Store closing is an Accounting page on the website (Receivables)' },
  'accounting:acc-customers': { webApp: 'inventory', webId: 'customers', why: 'Customers are an Inventory page only on the website' },
  'accounting:acc-suppliers': { webApp: 'inventory', webId: 'suppliers', why: 'Suppliers are an Inventory page only on the website' },
};

/**
 * The phone's pages mirror the website's (mobile 2.1): a phone link that names a website page
 * (`webId`) sits in the same app and is gated by the same module as that page. When the website
 * moves a page or changes its module, this fails until the phone follows or the move is listed in
 * WAITING_FOR_PHONE.
 */
describe('Phone pages match the website’s', () => {
  it('every mirrored page is in the same app with the same module, but for the listed moves', async () => {
    const { APP_MANIFEST } = (await import(/* @vite-ignore */ WEB_MANIFEST)) as { APP_MANIFEST: WebApp[] };
    const web = new Map(APP_MANIFEST.flatMap((app) => app.sections.flatMap((s) => s.links.map((l) => [`${app.id}:${l.id}`, l] as const))));
    const problems: string[] = [];
    const waitingUsed = new Set<string>();
    let checked = 0;
    for (const app of PHONE_APPS) {
      expect(APP_MANIFEST.map((a) => a.id)).toContain(app.id);
      for (const link of app.sections.flatMap((s) => s.links).filter((l) => l.webId)) {
        checked += 1;
        const key = `${app.id}:${link.id}`;
        const waiting = WAITING_FOR_PHONE[key];
        const direct = web.get(`${app.id}:${link.webId}`);
        if (waiting) {
          waitingUsed.add(key);
          if (direct) problems.push(`${app.id} › ${link.label}: the website has this page in ${app.id} again; remove it from WAITING_FOR_PHONE`);
        }
        const page = waiting ? web.get(`${waiting.webApp}:${waiting.webId}`) : direct;
        const where = waiting ? `"${waiting.webId}" page in ${waiting.webApp}` : `"${link.webId}" page in ${app.id}`;
        if (!page) problems.push(`${app.id} › ${link.label}: the website has no ${where}`);
        else if (link.module !== page.module) problems.push(`${app.id} › ${link.label}: module ${link.module} on the phone, ${page.module} on the website`);
      }
    }
    // An entry for a phone link that is gone, or no longer mirrors a website page, is out of date.
    for (const key of Object.keys(WAITING_FOR_PHONE)) if (!waitingUsed.has(key)) problems.push(`WAITING_FOR_PHONE names "${key}", which is not a mirrored phone page`);
    expect(problems).toEqual([]);
    expect(checked).toBeGreaterThanOrEqual(12);
  });
});
