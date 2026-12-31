import { hrAppMinVersion, isOlderVersion, isReadableVersion, readAppVersion, readPhonePlatform } from './app-version';

describe('app versions', () => {
  it.each([
    ['1.2.3', '1.2.4'], ['1.9.0', '1.10.0'], ['1.2.3', '2.0.0'], ['0.9.9', '1.0.0'], ['1.2.3+45', '1.2.4'],
  ])('%s is older than %s, compared as numbers', (version, minimum) => {
    expect(isOlderVersion(version, minimum)).toBe(true);
    expect(isOlderVersion(minimum, version)).toBe(false);
  });

  it('the same version is not older, whatever its build number', () => {
    expect(isOlderVersion('1.2.3', '1.2.3')).toBe(false);
    expect(isOlderVersion('1.2.3+1', '1.2.3')).toBe(false);
    expect(isOlderVersion('01.2.3', '1.2.3')).toBe(false);
  });

  it.each([[null], [undefined], [''], ['1.2'], ['1'], ['v1.2.3'], ['1.2.3-beta'], ['1.2.3.4'], ['abc'], ['1.2.99999999']])('%s cannot be read, so it is never too old', (version) => {
    expect(isOlderVersion(version, '9.0.0')).toBe(false);
    expect(isOlderVersion('0.0.1', version)).toBe(false);
  });

  it('keeps only a short plain version from the header', () => {
    expect(readAppVersion({ 'x-app-version': ' 1.4.0+12 ' })).toBe('1.4.0+12');
    expect(readAppVersion({ 'x-app-version': ['1.4.0', '9.9.9'] })).toBe('1.4.0');
    for (const bad of [undefined, '', '<b>1</b>', '1'.repeat(21)]) expect(readAppVersion({ 'x-app-version': bad })).toBeNull();
  });

  it('says whether a version can be compared', () => {
    expect(['1.2.3', '1.2.3+45'].map((v) => isReadableVersion(v))).toEqual([true, true]);
    expect([null, undefined, '', '1.2', 'dev'].map((v) => isReadableVersion(v))).toEqual([false, false, false, false, false]);
  });

  it('takes the phone platform from its header, else from the User-Agent, else Android', () => {
    expect(readPhonePlatform({ 'x-app-platform': ' iOS ' })).toBe('ios');
    expect(readPhonePlatform({ 'x-app-platform': 'android', 'user-agent': 'App CFNetwork Darwin' })).toBe('android');
    expect(readPhonePlatform({ 'user-agent': 'App/1 CFNetwork/1410.0.3 Darwin/22.4.0' })).toBe('ios');
    expect(readPhonePlatform({ 'user-agent': 'okhttp/4.12.0' })).toBe('android');
    expect(readPhonePlatform({ 'x-app-platform': 'windows' })).toBe('android');
  });

  it('has no minimum without the setting', () => {
    const config = (value: unknown) => ({ get: () => value });
    expect([hrAppMinVersion(config(undefined)), hrAppMinVersion(config(' ')), hrAppMinVersion(config('1.2.0'))]).toEqual([null, null, '1.2.0']);
  });
});
