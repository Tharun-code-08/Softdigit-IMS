/** MAJOR.MINOR.PATCH only: manifests never carry pre-release or build tags. */
export type Semver = [number, number, number];

const PLAIN = /^(\d{1,6})\.(\d{1,6})\.(\d{1,6})$/;

export function parseSemver(value: string | null | undefined): Semver | null {
  if (!value) return null;
  // Release strings may carry a build suffix (APP_VERSION+sha, see currentRelease()).
  const core = value.trim().replace(/^v/, '').split('+')[0].split('-')[0];
  const match = PLAIN.exec(core);
  return match ? [Number(match[1]), Number(match[2]), Number(match[3])] : null;
}

/** Negative when a < b, zero when equal, positive when a > b. */
export function compareSemver(a: Semver, b: Semver): number {
  return a[0] - b[0] || a[1] - b[1] || a[2] - b[2];
}

export function compareVersions(a: string, b: string): number {
  const pa = parseSemver(a);
  const pb = parseSemver(b);
  if (!pa || !pb) throw new Error(`Not a version: ${pa ? b : a}`);
  return compareSemver(pa, pb);
}
