/**
 * The app's version and the server's lowest version still served. The server compares only x.y.z;
 * the build number behind the "+" tells builds of one version apart. Pure rules, tested in
 * app-version.test.ts.
 */

/** "1.0.0+123" (version, then the build number), or null when the version cannot be sent. */
export function appVersionValue(version: string | null | undefined, build: string | null | undefined): string | null {
  // The server keeps at most 20 of these characters and ignores the header otherwise.
  const safe = /^[A-Za-z0-9.+_-]{1,20}$/;
  const name = version?.trim();
  if (!name || !safe.test(name)) return null;
  const number = build?.trim();
  const full = number ? `${name}+${number}` : name;
  return safe.test(full) ? full : name;
}

function numbersOf(version: string | null | undefined): number[] | null {
  const match = /^(\d{1,6})\.(\d{1,6})\.(\d{1,6})(?:\+[A-Za-z0-9.-]+)?$/.exec((version ?? '').trim());
  return match ? match.slice(1).map(Number) : null;
}

/** True only when both can be read and `version` is lower than `minimum` (the server's own rule). */
export function isOlderVersion(version: string | null | undefined, minimum: string | null | undefined): boolean {
  const own = numbersOf(version);
  const least = numbersOf(minimum);
  if (!own || !least) return false;
  const at = own.findIndex((part, i) => part !== least[i]);
  return at !== -1 && own[at] < least[at];
}

/** What `GET /app/minimum-version` says for this phone. */
export type VersionAnswer = { minimumVersion: string | null; phoneOff: unknown };

/** Null when the answer is not that route's (a sign-in page of a public Wi-Fi, say): it then changes nothing. */
export function readVersionAnswer(data: unknown, platform: string): VersionAnswer | null {
  if (!data || typeof data !== 'object' || !('android' in data)) return null;
  const answer = data as { android?: unknown; ios?: unknown; phoneOff?: unknown };
  const minimum = platform === 'ios' ? answer.ios : answer.android;
  return { minimumVersion: typeof minimum === 'string' && minimum ? minimum : null, phoneOff: answer.phoneOff };
}

/** The minimum named by a refusal of this build (426 APP_TOO_OLD), or null when the error is something else. */
export function tooOldRefusal(status: number | undefined, body: unknown): { minimumVersion: string | null } | null {
  if (status !== 426 || !body || typeof body !== 'object') return null;
  const raw = body as { code?: unknown; details?: { minVersion?: unknown } | null; error?: { code?: unknown; details?: { minVersion?: unknown } | null } | null };
  const inner = raw.error && typeof raw.error === 'object' ? raw.error : raw;
  if (inner.code !== 'APP_TOO_OLD') return null;
  const minimum = inner.details?.minVersion;
  return { minimumVersion: typeof minimum === 'string' && minimum ? minimum : null };
}
