import { afterEach, describe, expect, it, vi } from 'vitest';
import { buildVariant, lacksPracticeServer, showsTestLabel } from './build-variant';

const LIVE_ADDRESSES = [
  'https://softdigitconsulting.com',
  'https://api.softdigitconsulting.com',
  'https://APP.SoftdigitConsulting.com./terms',
  'https://practice.softdigitconsulting.com:8443',
];
const NOT_LIVE_ADDRESSES = ['https://notsoftdigitconsulting.com', 'https://softdigitconsulting.com.example.test'];

describe('buildVariant', () => {
  it('trusts the installed build’s channel over the settings an update brought', () => {
    expect(buildVariant('test', 'production', false)).toBe('test');
    expect(buildVariant('production', undefined, false)).toBe('production');
  });

  it('falls back to the configured value, then to what kind of run this is', () => {
    expect(buildVariant(null, 'robot', false)).toBe('robot');
    expect(buildVariant('', '', true)).toBe('development');
    expect(buildVariant(undefined, 'something', false)).toBe('unknown');
  });

  it('labels every build that is not the store’s', () => {
    expect(showsTestLabel('production')).toBe(false);
    for (const variant of ['development', 'test', 'robot', 'unknown'] as const) expect(showsTestLabel(variant)).toBe(true);
  });

  const practice = 'https://practice.example.test';

  it('stops a test build made without the server or the website address', () => {
    for (const variant of ['test', 'robot'] as const) {
      expect(lacksPracticeServer(variant, undefined, practice)).toBe(true);
      expect(lacksPracticeServer(variant, practice, '  ')).toBe(true);
      expect(lacksPracticeServer(variant, practice, practice)).toBe(false);
    }
    expect(lacksPracticeServer('production', undefined, undefined)).toBe(false);
    expect(lacksPracticeServer('development', undefined, undefined)).toBe(false);
  });

  it('stops a test build given a live address', () => {
    for (const live of LIVE_ADDRESSES) {
      expect(lacksPracticeServer('test', live, practice)).toBe(true);
      expect(lacksPracticeServer('robot', practice, live)).toBe(true);
      expect(lacksPracticeServer('production', live, live)).toBe(false);
    }
    for (const other of NOT_LIVE_ADDRESSES) expect(lacksPracticeServer('test', other, other)).toBe(false);
  });
});

/** The settings file, loaded as a build would load it with these values. */
async function settingsFor(variant: string, apiUrl: string, webUrl: string) {
  vi.resetModules();
  vi.stubEnv('APP_VARIANT', variant);
  vi.stubEnv('EXPO_PUBLIC_API_URL', apiUrl);
  vi.stubEnv('EXPO_PUBLIC_WEB_URL', webUrl);
  return (await import('../../app.config')).default;
}

describe('the settings file', () => {
  const practice = 'https://practice.example.test';

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('builds a test or robot build only with both practice addresses', async () => {
    for (const variant of ['test', 'robot']) {
      await expect(settingsFor(variant, '', practice)).rejects.toThrow('EXPO_PUBLIC_API_URL');
      await expect(settingsFor(variant, practice, '')).rejects.toThrow('EXPO_PUBLIC_WEB_URL');
      expect((await settingsFor(variant, practice, practice)).extra).toMatchObject({ apiUrl: practice, webUrl: practice });
    }
  });

  it('refuses a live address in a test or robot build, and takes one in the store’s', async () => {
    for (const live of LIVE_ADDRESSES) {
      await expect(settingsFor('test', live, practice)).rejects.toThrow('EXPO_PUBLIC_API_URL');
      await expect(settingsFor('robot', practice, live)).rejects.toThrow('EXPO_PUBLIC_WEB_URL');
    }
    for (const other of NOT_LIVE_ADDRESSES) expect((await settingsFor('test', other, other)).extra).toMatchObject({ apiUrl: other });
    expect((await settingsFor('production', '', '')).extra).toMatchObject({ apiUrl: 'https://api.softdigitconsulting.com', webUrl: 'https://app.softdigitconsulting.com' });
  });
});
