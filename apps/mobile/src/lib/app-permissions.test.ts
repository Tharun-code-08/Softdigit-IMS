import { afterEach, describe, expect, it, vi } from 'vitest';

/** The permissions kept out of the app, as a build of this variant reads them. */
async function blockedFor(variant: string): Promise<string[]> {
  vi.resetModules();
  vi.stubEnv('APP_VARIANT', variant);
  // Test and robot builds take practice addresses only.
  vi.stubEnv('EXPO_PUBLIC_API_URL', 'https://practice.example.test');
  vi.stubEnv('EXPO_PUBLIC_WEB_URL', 'https://practice.example.test');
  return (await import('../../app.config')).default.android?.blockedPermissions ?? [];
}

describe('blocked permissions', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('lets only the development client draw over other apps', async () => {
    const store = await blockedFor('production');
    expect(store).toContain('android.permission.READ_MEDIA_IMAGES');
    expect(store).toContain('android.permission.SYSTEM_ALERT_WINDOW');
    // '' is how an update is published: the same list keeps its runtime version that of the builds.
    for (const variant of ['', 'test', 'robot']) expect(await blockedFor(variant)).toEqual(store);
    expect(await blockedFor('development')).toEqual(store.filter((permission) => permission !== 'android.permission.SYSTEM_ALERT_WINDOW'));
  });
});
