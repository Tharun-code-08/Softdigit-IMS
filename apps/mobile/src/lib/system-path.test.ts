import { existsSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { isPageOpen, linkStep, SHORTCUT_PAGES } from './system-path';

describe('something shared with the app', () => {
  it.each(['retailims://expo-sharing', 'retailims://expo-sharing/', 'retailims:///expo-sharing?x=1', '/expo-sharing', 'expo-sharing'])('%s is looked at, and leads to no page', (link) => {
    expect(linkStep(link, false)).toEqual({ path: null, isShare: true });
    // The app starts as always, so an invitation or the set-up comes first.
    expect(linkStep(link, true)).toEqual({ path: '/', isShare: true });
  });
});

describe('every other link', () => {
  const LINKS = [
    'retailims:///',
    '/',
    '',
    'retailims://auth/google?code=abc123&state=expo-sharing',
    'retailims://auth/google?linked=1',
    'retailims://invite?token=retailims://expo-sharing',
    '/invite?token=abc',
    'retailims://assistant?chat=chat-1',
    'retailims://search?scan=1',
    'retailims://pos/sales',
    'retailims://expo-sharing-more',
    'retailims://expo-sharing/other',
    'https://softdigitconsulting.com/expo-sharing',
    'retailims://expo-development-client/?url=http%3A%2F%2F10.0.2.2%3A8081',
  ];
  it.each(LINKS)('%s goes on as it came', (link) => {
    expect(linkStep(link, false)).toEqual({ path: link });
    expect(linkStep(link, true)).toEqual({ path: link });
  });
});

describe('whether a page is open', () => {
  const TILL = { name: 'pos', state: { index: 1, routes: [{ name: 'index' }, { name: 'sales' }] } };
  const app = (...routes: { name: string }[]) => ({ index: 0, routes: [{ name: '(app)', state: { index: routes.length - 1, routes } }] });

  it('finds the till in front and below other pages', () => {
    expect(isPageOpen(app({ name: '(tabs)' }, TILL), 'pos')).toBe(true);
    expect(isPageOpen(app({ name: '(tabs)' }, TILL, { name: 'products' }), 'pos')).toBe(true);
  });

  it('finds none where there is none', () => {
    expect(isPageOpen(app({ name: '(tabs)' }, { name: 'products' }), 'pos')).toBe(false);
    expect(isPageOpen({ routes: [{ name: '(auth)' }] }, 'pos')).toBe(false);
    expect(isPageOpen(undefined, 'pos')).toBe(false);
  });
});

describe('a shortcut of the icon', () => {
  it.each([...SHORTCUT_PAGES])('%s waits for the lock while the app is open, and starts a closed one like any link', (page) => {
    const link = `retailims:/${page}`;
    expect(linkStep(link, false)).toEqual({ path: null, page });
    expect(linkStep(link, true)).toEqual({ path: link });
  });

  it('leads to a page that there is', () => {
    const folder = path.resolve(__dirname, '../../app/(app)');
    const missing = SHORTCUT_PAGES.map((page) => page.slice(1).split('?')[0]).filter((name) => !existsSync(path.join(folder, `${name}.tsx`)) && !existsSync(path.join(folder, name, 'index.tsx')));
    expect(missing).toEqual([]);
  });
});
