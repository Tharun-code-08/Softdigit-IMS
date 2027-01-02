import { appOrigins } from './app-certificates';

const pairs = (byte: string) => Array.from({ length: 32 }, () => byte).join(':');

describe('the certificates of the phone app', () => {
  it('become the names Android gives to the app', () => {
    // 32 times 0xFB in base64url, without padding.
    expect(appOrigins(pairs('FB'))).toEqual([`android:apk-key-hash:${'-_v7'.repeat(10)}-_s`]);
    expect(appOrigins(pairs('fb'))).toEqual(appOrigins(pairs('FB')));
  });

  it('may be several', () => {
    const origins = appOrigins(` ${pairs('01')} , ${pairs('02')} `);
    expect(origins).toHaveLength(2);
    expect(new Set(origins).size).toBe(2);
  });

  it('count for nothing when they are empty or no fingerprints, also when one of several is none', () => {
    for (const raw of ['', '   ', 'softdigit', pairs('01').replaceAll(':', ''), pairs('01').slice(3), `${pairs('01')},`, `${pairs('01')},abc`]) expect(appOrigins(raw)).toEqual([]);
  });

  it('are read from the settings each time', () => {
    const before = process.env.MOBILE_APP_CERTS;
    try {
      delete process.env.MOBILE_APP_CERTS;
      expect(appOrigins()).toEqual([]);
      process.env.MOBILE_APP_CERTS = pairs('0A');
      expect(appOrigins()).toHaveLength(1);
    } finally {
      if (before === undefined) delete process.env.MOBILE_APP_CERTS;
      else process.env.MOBILE_APP_CERTS = before;
    }
  });
});
