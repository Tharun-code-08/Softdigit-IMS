import {
  appSessionExpiry,
  appSessionLimits,
  cleanDeviceName,
  durationMs,
  MOBILE_APP_CLIENT,
  readNativeClient,
  secondsUntil,
} from './app-session';

const DAY = 24 * 3600_000;

describe('app-session rules', () => {
  describe('durationMs', () => {
    it('reads minutes, hours and days', () => {
      expect(durationMs('30m', 1)).toBe(30 * 60_000);
      expect(durationMs('12h', 1)).toBe(12 * 3600_000);
      expect(durationMs(' 60d ', 1)).toBe(60 * DAY);
    });
    it('falls back for anything else, including zero', () => {
      expect(durationMs(undefined, 5)).toBe(5);
      expect(durationMs('', 5)).toBe(5);
      expect(durationMs('0d', 5)).toBe(5);
      expect(durationMs('2w', 5)).toBe(5);
    });
  });

  describe('limits and expiry', () => {
    const limits = appSessionLimits({});
    const signedIn = new Date('2027-01-01T00:00:00Z');

    it('defaults to a 60-day slide inside a 180-day maximum', () => {
      expect(limits).toEqual({ slideMs: 60 * DAY, maxAgeMs: 180 * DAY });
    });

    it('slides to 60 days from each refresh', () => {
      const refreshed = new Date(signedIn.getTime() + 10 * DAY);
      expect(appSessionExpiry(signedIn, refreshed, limits).getTime()).toBe(refreshed.getTime() + 60 * DAY);
    });

    it('never passes 180 days from the sign-in', () => {
      const late = new Date(signedIn.getTime() + 150 * DAY);
      expect(appSessionExpiry(signedIn, late, limits).getTime()).toBe(signedIn.getTime() + 180 * DAY);
    });

    it('a maximum shorter than the slide wins', () => {
      expect(appSessionLimits({ refresh: '60d', maxAge: '30d' })).toEqual({ slideMs: 30 * DAY, maxAgeMs: 30 * DAY });
    });

    it('secondsUntil is whole seconds and at least one', () => {
      expect(secondsUntil(new Date(signedIn.getTime() + 90_500), signedIn)).toBe(90);
      expect(secondsUntil(signedIn, signedIn)).toBe(1);
    });
  });

  describe('readNativeClient', () => {
    const app = { 'x-client': 'mobile-app', 'x-device-id': 'dev-1234-abcd', 'x-client-capabilities': 'onboarding, other, onboarding' };

    it('reads the phone app headers', () => {
      expect(readNativeClient(app)).toEqual({ client: MOBILE_APP_CLIENT, deviceId: 'dev-1234-abcd', deviceName: null, capabilities: ['onboarding'], appLockOff: false });
    });

    it('reads X-App-Lock: off only from the phone app', () => {
      expect(readNativeClient({ ...app, 'x-app-lock': 'off' }).appLockOff).toBe(true);
      expect(readNativeClient({ ...app, 'x-app-lock': 'on' }).appLockOff).toBe(false);
      expect(readNativeClient({ 'x-app-lock': 'off' }).appLockOff).toBe(false);
      expect(readNativeClient({ ...app, 'x-app-lock': 'off', origin: 'https://x.example' }).appLockOff).toBe(false);
    });

    it('ignores them on browser requests', () => {
      expect(readNativeClient({ ...app, origin: 'https://evil.example' }).client).toBeNull();
      expect(readNativeClient({ ...app, referer: 'https://app.example/login' }).capabilities).toEqual([]);
    });

    it('the installed app and desktop (no X-Client) keep the old rules but may name the device', () => {
      expect(readNativeClient({}, 'Pixel 8')).toEqual({ client: null, deviceId: null, deviceName: 'Pixel 8', capabilities: [], appLockOff: false });
    });

    it('without a valid device id the request keeps the old rules', () => {
      for (const id of ['bad id!', 'short', undefined]) {
        expect(readNativeClient({ ...app, 'x-device-id': id })).toMatchObject({ client: null, deviceId: null, capabilities: [] });
      }
    });

    it('cleans device names', () => {
      expect(cleanDeviceName('Tharun%E2%80%99s%20phone')).toBe('Tharun’s phone');
      expect(cleanDeviceName('a\nb\t c')).toBe('a b c');
      expect(cleanDeviceName('x'.repeat(150))).toHaveLength(100);
      expect(cleanDeviceName('   ')).toBeNull();
      expect(cleanDeviceName('100%')).toBe('100%');
    });
  });
});
