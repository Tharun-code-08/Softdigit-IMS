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

/**
 * A test or robot build whose code was made without a server address would use the live server's
 * default. Such a build (or an update published without the address) must not start.
 */
export function lacksPracticeServer(variant: BuildVariant, apiUrlFromBuild: string | undefined): boolean {
  return (variant === 'test' || variant === 'robot') && !apiUrlFromBuild?.trim();
}
