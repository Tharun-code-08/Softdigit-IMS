import { CONFIG_SNAPSHOT_SCHEMA_VERSION, type PublishedSnapshot } from './config-snapshot';

/**
 * Config snapshot schema migrations (E24 #202, spec §4.6).
 *
 * Published snapshots are immutable: a stored row is never rewritten. When a
 * release changes the snapshot format it bumps CONFIG_SNAPSHOT_SCHEMA_VERSION and
 * adds a migration from the previous version here. Readers upgrade older
 * snapshots in memory on every read; the next publish writes the new format.
 *
 * Deprecation policy: a release reads every schema from
 * MIN_SUPPORTED_SNAPSHOT_SCHEMA_VERSION to CONFIG_SNAPSHOT_SCHEMA_VERSION. The
 * minimum may only be raised in a release whose preflight (`npm run
 * config:preflight`) shows no active config below the new minimum; historical
 * versions below it can then no longer be rolled back to or exported, and the
 * preflight lists how many there are.
 *
 * A snapshot newer than this release (written by a later release, then the app
 * was rolled back) is not readable here: readers fall back to the newest version
 * they can read and report it (see ConfigResolverService).
 */
export const MIN_SUPPORTED_SNAPSHOT_SCHEMA_VERSION = 1;

/** Upgrades a snapshot of schema `from` to `from + 1`. Must not mutate its input. */
export type SnapshotMigration = {
  readonly from: number;
  readonly description: string;
  up(snapshot: Readonly<Record<string, unknown>>): Record<string, unknown>;
};

/** One entry per schema bump, in order. Empty while schema 1 is the only format. */
export const SNAPSHOT_MIGRATIONS: readonly SnapshotMigration[] = [];

export type SnapshotPolicy = {
  /** The schema this release writes, and the newest it reads. */
  readonly current: number;
  /** The oldest schema this release still reads. */
  readonly minSupported: number;
  readonly migrations: readonly SnapshotMigration[];
};

export const SNAPSHOT_POLICY: SnapshotPolicy = {
  current: CONFIG_SNAPSHOT_SCHEMA_VERSION,
  minSupported: MIN_SUPPORTED_SNAPSHOT_SCHEMA_VERSION,
  migrations: SNAPSHOT_MIGRATIONS,
};

export type IncompatibleReason = 'TOO_NEW' | 'TOO_OLD' | 'MALFORMED';

/** A stored snapshot this release cannot read. `message` says what to do about it. */
export class SnapshotIncompatibleError extends Error {
  constructor(
    readonly reason: IncompatibleReason,
    readonly schemaVersion: number | null,
    message: string,
  ) {
    super(message);
    this.name = 'SnapshotIncompatibleError';
  }
}

const isPlainObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** "1" or "1–3": the schemas a policy reads, for messages. */
export function readableRange(policy: SnapshotPolicy = SNAPSHOT_POLICY): string {
  return policy.minSupported === policy.current ? `${policy.current}` : `${policy.minSupported}–${policy.current}`;
}

/** Why a schema version cannot be read under `policy`, or null when it can. */
export function schemaProblem(schemaVersion: number, policy: SnapshotPolicy = SNAPSHOT_POLICY): SnapshotIncompatibleError | null {
  if (schemaVersion > policy.current) {
    return new SnapshotIncompatibleError(
      'TOO_NEW',
      schemaVersion,
      `Written by a newer release (config schema ${schemaVersion}); this release reads schema ${readableRange(policy)}. ` +
        'Run a release that reads it, or publish a new version from this release.',
    );
  }
  if (schemaVersion < policy.minSupported) {
    return new SnapshotIncompatibleError(
      'TOO_OLD',
      schemaVersion,
      `Uses config schema ${schemaVersion}, older than this release supports (${readableRange(policy)}). ` +
        'Publish a new version, or roll back to a newer one, on a release that still reads it.',
    );
  }
  return null;
}

/**
 * Upgrades a stored snapshot to `policy.current` in memory. The input is never
 * changed. Throws SnapshotIncompatibleError when the snapshot cannot be read.
 */
export function upgradeSnapshot(raw: unknown, policy: SnapshotPolicy = SNAPSHOT_POLICY): { snapshot: PublishedSnapshot; fromSchema: number } {
  if (!isPlainObject(raw) || !Number.isInteger(raw.schemaVersion)) {
    throw new SnapshotIncompatibleError('MALFORMED', null, 'The stored snapshot is not a config document. Publish a new version.');
  }
  const fromSchema = raw.schemaVersion as number;
  const problem = schemaProblem(fromSchema, policy);
  if (problem) throw problem;

  let snapshot: Record<string, unknown> = structuredClone(raw);
  for (let schema = fromSchema; schema < policy.current; schema += 1) {
    const step = policy.migrations.find((m) => m.from === schema);
    if (!step) throw new Error(`No config snapshot migration from schema ${schema} to ${schema + 1}`);
    snapshot = step.up(snapshot);
    if (snapshot.schemaVersion !== schema + 1) {
      throw new Error(`Config snapshot migration from schema ${schema} must produce schema ${schema + 1}`);
    }
  }
  if (!isPlainObject(snapshot.company) || !isPlainObject(snapshot.shops) || !Number.isInteger(snapshot.version)) {
    throw new SnapshotIncompatibleError('MALFORMED', fromSchema, 'The stored snapshot is missing company or shop settings. Publish a new version.');
  }
  return { snapshot: snapshot as PublishedSnapshot, fromSchema };
}
