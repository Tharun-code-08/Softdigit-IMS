import { compileSnapshot } from './config-snapshot';
import { readSnapshot } from './config-compatibility';
import { SNAPSHOT_POLICY, SnapshotIncompatibleError, SnapshotPolicy, upgradeSnapshot } from './snapshot-migrations';

const current = () => compileSnapshot([{ shopId: null, moduleKey: 'contracts', enabled: false, config: {} }], new Set(), 3).snapshot;

const reason = (run: () => unknown) => {
  try {
    run();
  } catch (err) {
    if (err instanceof SnapshotIncompatibleError) return { reason: err.reason, message: err.message };
    throw err;
  }
  throw new Error('expected the snapshot to be refused');
};

describe('config snapshot migrations', () => {
  it('reads a current snapshot as is, without changing the stored object', () => {
    const stored = current();
    const before = JSON.stringify(stored);
    const { snapshot, fromSchema } = upgradeSnapshot(stored);
    expect(fromSchema).toBe(SNAPSHOT_POLICY.current);
    expect(snapshot).toEqual(stored);
    expect(snapshot).not.toBe(stored);
    expect(JSON.stringify(stored)).toBe(before);
  });

  it('refuses a snapshot written by a newer release, saying what to do', () => {
    const r = reason(() => upgradeSnapshot({ ...current(), schemaVersion: SNAPSHOT_POLICY.current + 1 }));
    expect(r.reason).toBe('TOO_NEW');
    expect(r.message).toMatch(/newer release .*Run a release that reads it, or publish a new version/);
  });

  it('refuses a snapshot older than the support window, and malformed ones', () => {
    const policy: SnapshotPolicy = { current: 3, minSupported: 2, migrations: [{ from: 2, description: 'x', up: (s) => ({ ...s, schemaVersion: 3 }) }] };
    expect(reason(() => upgradeSnapshot({ ...current(), schemaVersion: 1 }, policy))).toMatchObject({ reason: 'TOO_OLD', message: expect.stringMatching(/older than this release supports \(2–3\)/) });
    expect(reason(() => upgradeSnapshot('nope')).reason).toBe('MALFORMED');
    expect(reason(() => upgradeSnapshot({ schemaVersion: 1 })).reason).toBe('MALFORMED');
    expect(reason(() => upgradeSnapshot({ ...current(), schemaVersion: '1' })).reason).toBe('MALFORMED');
  });

  // #181 acceptance: a schemaVersion 1 snapshot still resolves once a v2 migration exists.
  it('upgrades a schema 1 snapshot through a v2 migration, in memory', () => {
    const v2: SnapshotPolicy = {
      current: 2,
      minSupported: 1,
      migrations: [
        {
          from: 1,
          description: 'shop overrides move under "overrides"',
          up: (s) => ({ ...s, schemaVersion: 2, overrides: s.shops, shops: s.shops }),
        },
      ],
    };
    const stored = current();
    const { snapshot, fromSchema } = upgradeSnapshot(stored, v2);
    expect(fromSchema).toBe(1);
    expect(snapshot).toMatchObject({ schemaVersion: 2, version: 3, overrides: {} });
    expect(stored.schemaVersion).toBe(1);
    // And it reads as "migrated", with every setting kept.
    const read = readSnapshot(stored, v2);
    expect(read.report).toMatchObject({ status: 'migrated', schemaVersion: 1, issues: [] });
    expect(read.snapshot.company.contracts.enabled).toBe(false);
  });

  it('fails loudly on a broken migration chain (a programming error, caught by CI)', () => {
    const gap: SnapshotPolicy = { current: 3, minSupported: 1, migrations: [{ from: 1, description: 'x', up: (s) => ({ ...s, schemaVersion: 2 }) }] };
    expect(() => upgradeSnapshot(current(), gap)).toThrow('No config snapshot migration from schema 2 to 3');
    const wrong: SnapshotPolicy = { current: 2, minSupported: 1, migrations: [{ from: 1, description: 'x', up: (s) => ({ ...s }) }] };
    expect(() => upgradeSnapshot(current(), wrong)).toThrow('must produce schema 2');
  });

  it("this release's policy has a migration for every step it reads", () => {
    for (let schema = SNAPSHOT_POLICY.minSupported; schema < SNAPSHOT_POLICY.current; schema += 1) {
      expect(SNAPSHOT_POLICY.migrations.some((m) => m.from === schema)).toBe(true);
    }
    expect(SNAPSHOT_POLICY.minSupported).toBeLessThanOrEqual(SNAPSHOT_POLICY.current);
  });
});
