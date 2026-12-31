/**
 * Which kind of build is running (the profiles of eas.json). Pure rules, tested in
 * build-variant.test.ts.
 */
export type BuildVariant = 'development' | 'test' | 'robot' | 'production' | 'unknown';

const KNOWN: readonly string[] = ['development', 'test', 'robot', 'production'];

/**
 * The update channel is part of the installed build, so an over-the-air update cannot change it;
 * without one (local runs) the value the settings file was built with counts.
 */
export function buildVariant(channel: string | null | undefined, configured: unknown, dev: boolean): BuildVariant {
  if (channel && KNOWN.includes(channel)) return channel as BuildVariant;
  if (typeof configured === 'string' && KNOWN.includes(configured)) return configured as BuildVariant;
  return dev ? 'development' : 'unknown';
}

/** Every build that is not known to be the store's carries the "TEST" label. */
export function showsTestLabel(variant: BuildVariant): boolean {
  return variant !== 'production';
}

/** softdigitconsulting.com and everything under it are the live service. */
function isLiveAddress(url: string): boolean {
  // Read by hand: React Native's own URL does not give the host everywhere.
  const host = /^(?:[a-z][a-z0-9+.-]*:\/\/)?(?:[^/?#]*@)?([^/?#:]+)/i.exec(url)?.[1]?.toLowerCase().replace(/\.+$/, '') ?? '';
  return host === 'softdigitconsulting.com' || host.endsWith('.softdigitconsulting.com');
}

/**
 * A test or robot build works against the practice server only. One whose code was made without the server or the
 * website address would use the live defaults; such a build (or an update published without them), or one given a live
 * address, must not start. app.config.ts holds builds to the same rule: keep the two in step.
 */
export function lacksPracticeServer(variant: BuildVariant, apiUrlFromBuild: string | undefined, webUrlFromBuild: string | undefined): boolean {
  if (variant !== 'test' && variant !== 'robot') return false;
  return [apiUrlFromBuild, webUrlFromBuild].some((url) => !url?.trim() || isLiveAddress(url.trim()));
}
