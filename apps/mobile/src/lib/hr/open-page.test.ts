import { beforeEach, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({ push: vi.fn(), replace: vi.fn(), dismissTo: vi.fn(), openURL: vi.fn(async () => undefined) }));
vi.mock('expo-router', () => ({ router: { push: h.push, replace: h.replace, dismissTo: h.dismissTo } }));
vi.mock('react-native', () => ({ Linking: { openURL: h.openURL } }));
vi.mock('@/api/client', () => ({ getWebOrigin: () => 'https://web.example.test' }));

import { openHrAddress, replaceHrAddress, returnToHrAddress } from './open-page';

beforeEach(() => vi.clearAllMocks());

it('an address opens its page over the one in front, in its place, or goes back to it', () => {
  openHrAddress('/hr/statutory');
  replaceHrAddress('/hr/advances?show=all');
  returnToHrAddress('/hr/payroll');
  expect([h.push.mock.calls, h.replace.mock.calls, h.dismissTo.mock.calls]).toEqual([[['/hr/pay-dues']], [['/hr/pay-advances?show=all']], [['/hr/payroll']]]);
  expect(h.openURL).not.toHaveBeenCalled();
});

it('one that this app does not know opens on the website, whichever way was asked for', () => {
  for (const open of [openHrAddress, replaceHrAddress, returnToHrAddress]) open('/hr/something-new');
  expect(h.openURL.mock.calls).toEqual(Array(3).fill(['https://web.example.test/hr/something-new']));
  expect([h.push, h.replace, h.dismissTo].every((one) => one.mock.calls.length === 0)).toBe(true);
});
