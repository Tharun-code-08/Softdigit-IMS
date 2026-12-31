import { describe, expect, it } from 'vitest';
import { appVersionValue, isOlderVersion, readVersionAnswer, tooOldRefusal } from './app-version';

describe('appVersionValue', () => {
  it('puts the build number behind the version', () => {
    expect(appVersionValue('1.0.0', '123')).toBe('1.0.0+123');
    expect(appVersionValue('1.0.0', null)).toBe('1.0.0');
    expect(appVersionValue(' 1.2.3 ', ' 7 ')).toBe('1.2.3+7');
  });

  it('drops a build number that would not fit, and a version the server would not keep', () => {
    expect(appVersionValue('1.0.0', '123456789012345678')).toBe('1.0.0');
    expect(appVersionValue(null, '1')).toBeNull();
    expect(appVersionValue('one point two', '1')).toBeNull();
  });
});

describe('isOlderVersion', () => {
  it('compares x.y.z as numbers and ignores the build number', () => {
    expect(isOlderVersion('1.0.0+9', '1.0.1')).toBe(true);
    expect(isOlderVersion('1.9.0', '1.10.0')).toBe(true);
    expect(isOlderVersion('2.0.0', '1.9.9')).toBe(false);
    expect(isOlderVersion('1.0.1+1', '1.0.1')).toBe(false);
  });

  it('never calls a build old when either side cannot be read', () => {
    expect(isOlderVersion(null, '1.0.0')).toBe(false);
    expect(isOlderVersion('1.0.0', null)).toBe(false);
    expect(isOlderVersion('1.0', '2.0.0')).toBe(false);
  });
});

describe('readVersionAnswer', () => {
  const answer = { android: '1.2.0', ios: null, desktop: '3.0.0', phoneOff: ['pos'] };

  it('takes the minimum of this kind of phone', () => {
    expect(readVersionAnswer(answer, 'android')).toEqual({ minimumVersion: '1.2.0', phoneOff: ['pos'] });
    expect(readVersionAnswer(answer, 'ios')).toEqual({ minimumVersion: null, phoneOff: ['pos'] });
  });

  it('is null for anything that is not the route’s answer', () => {
    expect(readVersionAnswer('<html></html>', 'android')).toBeNull();
    expect(readVersionAnswer(undefined, 'android')).toBeNull();
    expect(readVersionAnswer({ status: 'ok' }, 'android')).toBeNull();
  });
});

describe('tooOldRefusal', () => {
  it('reads the refusal in the server’s envelope and without it', () => {
    expect(tooOldRefusal(426, { success: false, error: { code: 'APP_TOO_OLD', details: { minVersion: '1.2.0' } } })).toEqual({ minimumVersion: '1.2.0' });
    expect(tooOldRefusal(426, { code: 'APP_TOO_OLD' })).toEqual({ minimumVersion: null });
  });

  it('leaves every other answer alone', () => {
    expect(tooOldRefusal(403, { code: 'APP_TOO_OLD' })).toBeNull();
    expect(tooOldRefusal(426, { code: 'SOMETHING_ELSE' })).toBeNull();
    expect(tooOldRefusal(426, null)).toBeNull();
  });
});
