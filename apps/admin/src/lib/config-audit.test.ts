import { describe, expect, it } from 'vitest';
import { actionLabel, auditBeforeAfter, structuralDiff, versionRange, type ConfigAuditEntry } from './config-audit';

const entry = (oldValues: unknown, newValues: unknown): ConfigAuditEntry => ({
  id: 'a1',
  action: 'EXPORT_AUDIT',
  entityType: 'TenantModuleConfig',
  entityId: 'e1',
  userId: 'u1',
  oldValues,
  newValues,
  ipAddress: '203.0.113.7',
  createdAt: '2026-11-17T10:00:00.000Z',
});

const meta = { adminEmail: 'ops@example.com', recordCode: null };

describe('auditBeforeAfter', () => {
  it('reads a draft change stored as { value } and { after }', () => {
    const e = entry(
      { value: { enabled: true, config: { label: 'Plants' } } },
      { platformAction: 'platform_config_draft_set', ...meta, after: { enabled: true, config: { label: 'Branches' } } },
    );
    expect(auditBeforeAfter(e)).toEqual({
      before: { enabled: true, config: { label: 'Plants' } },
      after: { enabled: true, config: { label: 'Branches' } },
    });
  });

  it('reads services that store their own keys, leaving out the audit metadata', () => {
    const e = entry(
      { policy: { name: 'Old' } },
      { platformAction: 'platform_policy_set', ...meta, change: 'updated', policy: { name: 'New' } },
    );
    expect(auditBeforeAfter(e)).toEqual({ before: { policy: { name: 'Old' } }, after: { change: 'updated', policy: { name: 'New' } } });
  });

  it('treats a missing before as nothing', () => {
    expect(auditBeforeAfter(entry(null, { platformAction: 'platform_config_import', ...meta, after: { mode: 'merge' } })).before).toBeNull();
  });
});

describe('structuralDiff', () => {
  it('lists only the settings that changed, by path', () => {
    expect(
      structuralDiff(
        { enabled: true, config: { label: 'Plants', hiddenFields: ['remarks'] } },
        { enabled: true, config: { label: 'Branches', hiddenFields: ['remarks'] } },
      ),
    ).toEqual([{ path: 'config.label', before: 'Plants', after: 'Branches' }]);
  });

  it('shows added and removed settings with an empty side', () => {
    expect(structuralDiff(null, { mode: 'merge', modules: 3 })).toEqual([
      { path: 'mode', before: undefined, after: 'merge' },
      { path: 'modules', before: undefined, after: 3 },
    ]);
    expect(structuralDiff({ policy: { name: 'Old' } }, { policy: null })).toEqual([
      { path: 'policy', before: undefined, after: null },
      { path: 'policy.name', before: 'Old', after: undefined },
    ]);
  });

  it('compares arrays as whole values', () => {
    expect(structuralDiff({ order: ['a', 'b'] }, { order: ['b', 'a'] })).toEqual([{ path: 'order', before: ['a', 'b'], after: ['b', 'a'] }]);
  });

  it('diffs two plain values at the top level', () => {
    expect(structuralDiff(true, false)).toEqual([{ path: '(value)', before: true, after: false }]);
    expect(structuralDiff('same', 'same')).toEqual([]);
  });

  it('stops descending at a fixed depth and compares the rest whole', () => {
    let deep: unknown = 'x';
    for (let i = 0; i < 50; i += 1) deep = { n: deep };
    const changes = structuralDiff(deep, {});
    expect(changes).toHaveLength(1);
    expect(changes[0].path.split('.').length).toBeLessThanOrEqual(8);
  });
});

describe('versionRange', () => {
  it('gives the versions a publish or rollback moved between', () => {
    const publish = entry({ value: { version: 3 } }, { platformAction: 'platform_config_publish', ...meta, after: { version: 4, changeCount: 2 } });
    expect(versionRange(publish)).toEqual({ from: 3, to: 4 });
    const rollback = entry(
      { value: { version: 4 } },
      { platformAction: 'platform_config_rollback', ...meta, after: { version: 5, sourceVersion: 2, changeCount: 1 } },
    );
    expect(versionRange(rollback)).toEqual({ from: 4, to: 5 });
  });

  it('is null for other actions or when the versions are missing', () => {
    expect(versionRange(entry({ value: null }, { platformAction: 'platform_config_draft_set', ...meta, after: {} }))).toBeNull();
    expect(versionRange(entry({ value: {} }, { platformAction: 'platform_config_publish', ...meta, after: { version: 1 } }))).toBeNull();
  });
});

describe('actionLabel', () => {
  it('names known actions and falls back to the raw one', () => {
    expect(actionLabel('platform_config_publish')).toBe('Published');
    expect(actionLabel('platform_custom_field_set')).toBe('Custom field changed');
    expect(actionLabel('something_new')).toBe('something_new');
    expect(actionLabel(null)).toBe('Change');
  });
});
