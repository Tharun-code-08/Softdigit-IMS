import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { PHONE_APPS } from './manifest';

type WebLink = { id: string; module?: string; permission?: string };
type WebApp = { id: string; sections: Array<{ links: WebLink[] }> };

// Loaded by a computed path: the website's file uses the website's own `@/` aliases, which the
// phone's typecheck cannot follow. Vitest only needs the plain data.
const WEB_MANIFEST = path.resolve(__dirname, '..', '..', '..', '..', 'web', 'src', 'lib', 'apps', 'manifest.ts');

/**
 * The phone's pages mirror the website's (mobile 2.1): a phone link that names a website page
 * (`webId`) sits in the same app and is gated by the same module as that page. When the website
 * moves a page or changes its module, this fails until the phone follows.
 */
describe('Phone pages match the website’s', () => {
  it('every mirrored page is in the same app with the same module', async () => {
    const { APP_MANIFEST } = (await import(/* @vite-ignore */ WEB_MANIFEST)) as { APP_MANIFEST: WebApp[] };
    const web = new Map(APP_MANIFEST.flatMap((app) => app.sections.flatMap((s) => s.links.map((l) => [`${app.id}:${l.id}`, l] as const))));
    const problems: string[] = [];
    let checked = 0;
    for (const app of PHONE_APPS) {
      expect(APP_MANIFEST.map((a) => a.id)).toContain(app.id);
      for (const link of app.sections.flatMap((s) => s.links).filter((l) => l.webId)) {
        checked += 1;
        const page = web.get(`${app.id}:${link.webId}`);
        if (!page) problems.push(`${app.id} › ${link.label}: the website has no "${link.webId}" page in ${app.id}`);
        else if (link.module !== page.module) problems.push(`${app.id} › ${link.label}: module ${link.module} on the phone, ${page.module} on the website`);
      }
    }
    expect(problems).toEqual([]);
    expect(checked).toBeGreaterThanOrEqual(12);
  });
});
