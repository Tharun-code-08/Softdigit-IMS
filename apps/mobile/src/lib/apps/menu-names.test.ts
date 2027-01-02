import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { PHONE_APPS } from './manifest';

// Loaded by a computed path, as in manifest-parity.test.ts.
const WEB_MANIFEST = path.resolve(__dirname, '..', '..', '..', '..', 'web', 'src', 'lib', 'apps', 'manifest.ts');
type WebApp = { id: string; sections: { links: { id: string; label: string }[] }[] };

/** A page that has another name on the phone, by its id there. */
const KEPT: Record<string, string> = {
  payments: 'Payments received is clearer than Customer payments',
  'supplier-payments': 'Payments made is clearer than Pay suppliers',
  'supplier-quotes': 'The website asks for prices there, and the phone only shows what came back',
  warehouses: 'On the phone it shows the stock by shop, on the website all of it',
  'stock-transfers': 'The website calls the job Move stock, and the phone has the documents behind it',
};
/** These become the same name one day. None may be added. */
const STILL_DIFFERENT = ['goods-issues', 'goods-receipts', 'stock-count', 'supplier-returns', 'sales-orders', 'aging'];

describe('the names in the menus', () => {
  it('are those of the website, but for the listed ones', async () => {
    const { APP_MANIFEST } = (await import(/* @vite-ignore */ WEB_MANIFEST)) as { APP_MANIFEST: WebApp[] };
    const web = new Map(APP_MANIFEST.flatMap((app) => app.sections.flatMap(({ links }) => links.map(({ id, label }) => [`${app.id}:${id}`, label] as const))));
    const mirrored = PHONE_APPS.flatMap((app) => app.sections.flatMap(({ links }) => links.map((link) => ({ link, name: web.get(`${app.id}:${link.webId}`) })))).filter(({ name }) => name !== undefined);
    // Pages that stand in another app on the website are in manifest-parity.test.ts.
    expect(mirrored.length).toBeGreaterThan(20);
    const different = mirrored.filter(({ link, name }) => name !== link.label && !(link.id in KEPT) && !STILL_DIFFERENT.includes(link.id));
    expect(different.map(({ link, name }) => `${link.id}: "${link.label}" on the phone, "${name}" on the website`)).toEqual([]);
  });
});
