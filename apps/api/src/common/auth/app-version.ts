type HeaderBag = Record<string, string | string[] | undefined>;

/** The app's version as it sent it (`X-App-Version`), or null when it is not one that can be kept. */
export function readAppVersion(headers: HeaderBag): string | null {
  const raw = headers['x-app-version'];
  const version = (Array.isArray(raw) ? raw[0] : raw)?.trim();
  return version && /^[A-Za-z0-9.+_-]{1,20}$/.test(version) ? version : null;
}

/** `1.2.3` as numbers, also with a build number behind it (`1.2.3+45`); null for anything else. */
function numbersOf(version: string | null | undefined): number[] | null {
  const match = /^(\d{1,6})\.(\d{1,6})\.(\d{1,6})(?:\+[A-Za-z0-9.-]+)?$/.exec((version ?? '').trim());
  return match ? match.slice(1).map(Number) : null;
}

/** True for a version that can be compared: `1.2.3`, also with a build number behind it. */
export function isReadableVersion(version: string | null | undefined): boolean {
  return numbersOf(version) !== null;
}

/** True only when both can be read and `version` is lower than `minimum`. */
export function isOlderVersion(version: string | null | undefined, minimum: string | null | undefined): boolean {
  const [own, least] = [numbersOf(version), numbersOf(minimum)];
  if (!own || !least) return false;
  const at = own.findIndex((part, i) => part !== least[i]);
  return at !== -1 && own[at] < least[at];
}

/** HR_APP_MIN_VERSION: the oldest HR app that is still served, or null when none is set. */
export function hrAppMinVersion(config: { get: (key: string) => unknown }): string | null {
  return String(config.get('HR_APP_MIN_VERSION') ?? '').trim() || null;
}

/** Which build of the phone app a request comes from: `X-App-Platform`, or else what its User-Agent says; Android otherwise. */
export function readPhonePlatform(headers: HeaderBag): 'android' | 'ios' {
  const first = (raw: string | string[] | undefined) => (Array.isArray(raw) ? raw[0] : raw)?.trim();
  const named = first(headers['x-app-platform'])?.toLowerCase();
  if (named === 'android' || named === 'ios') return named;
  return /CFNetwork|Darwin/.test(first(headers['user-agent']) ?? '') ? 'ios' : 'android';
}
