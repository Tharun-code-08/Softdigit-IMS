import { CONFIG_SNAPSHOT_SCHEMA_VERSION } from '../../../common/config/config-snapshot';
import { MODULE_KEYS, MODULE_REGISTRY_VERSION } from '../../../common/config/module-registry';
import example from '../examples/pharma-cold-chain.extension.json';
import { ExtensionManifest } from './extension-manifest.schema';
import { ValidationContext, upgradeSafetyIssues, validateManifest } from './extension-manifest.validator';
import { manifestHash, menuSlot, registryEntries } from './extension-registry';

const clone = (): Record<string, any> => JSON.parse(JSON.stringify(example));

const allModules = () => Object.fromEntries(MODULE_KEYS.map((key) => [key, { enabled: true }]));

const ctx = (over: Partial<ValidationContext> = {}): ValidationContext => ({
  operation: 'install',
  release: { appVersion: '1.4.0', configSchemaVersion: CONFIG_SNAPSHOT_SCHEMA_VERSION, moduleRegistryVersion: MODULE_REGISTRY_VERSION },
  modules: allModules(),
  reserved: [],
  current: null,
  ...over,
});

const codes = (raw: unknown, c: ValidationContext = ctx()) => validateManifest(raw, c).errors.map((e) => e.code);

describe('validateManifest', () => {
  it('accepts the pharma cold chain example', () => {
    const report = validateManifest(clone(), ctx());
    expect(report.errors).toEqual([]);
    expect(report.valid).toBe(true);
    expect(report.summary).toMatchObject({ entities: 1, fields: 7, screens: 3, menus: 1, permissions: 3, workflows: 1 });
    expect(report.manifestHash).toMatch(/^[0-9a-f]{64}$/);
    expect(report.compatibility.every((c) => c.status === 'ok')).toBe(true);
  });

  it('rejects documents that are not objects', () => {
    expect(codes('nope')).toEqual(['INVALID_JSON']);
    expect(codes([])).toEqual(['INVALID_JSON']);
  });

  it('reports missing fields and unknown properties with their location', () => {
    const m = clone();
    delete m.name;
    m.entities[0].fields[0].colour = 'red';
    const report = validateManifest(m, ctx());
    expect(report.valid).toBe(false);
    expect(report.errors).toEqual(
      expect.arrayContaining([
        { code: 'REQUIRED_FIELD', path: 'name', message: 'Required' },
        expect.objectContaining({ code: 'UNKNOWN_PROPERTY', path: 'entities[0].fields[0].colour' }),
      ]),
    );
  });

  it('refuses unsupported manifest schema versions before reading the rest', () => {
    const m = clone();
    m.manifestSchemaVersion = 2;
    const report = validateManifest(m, ctx());
    expect(report.errors.map((e) => e.code)).toEqual(['UNSUPPORTED_SCHEMA_VERSION']);
    expect(report.compatibility).toEqual([expect.objectContaining({ check: 'manifestSchema', status: 'failed' })]);
  });

  it('refuses unsupported and undeclared capabilities', () => {
    const m = clone();
    m.capabilities = ['entities', 'fields', 'screens', 'menus', 'permissions', 'actions', 'reports'];
    expect(codes(m)).toEqual(['UNSUPPORTED_CAPABILITY', 'UNDECLARED_CAPABILITY']);
    expect(validateManifest(m, ctx()).compatibility.find((c) => c.check === 'capabilities')?.status).toBe('failed');
  });

  it('refuses executable content anywhere', () => {
    const m = clone();
    m.screens[0].script = 'fetch("/api")';
    m.workflows[0].transitions[0].condition = 'record.temperature_c > 8';
    m.entities[0].label = '<img src=x onerror=alert(1)>';
    m.menus[0].label = 'javascript:alert(1)';
    const report = validateManifest(m, ctx());
    expect(report.errors.filter((e) => e.code === 'EXECUTABLE_CONTENT').map((e) => e.path).sort()).toEqual(
      ['entities[0].label', 'menus[0].label', 'screens[0].script', 'workflows[0].transitions[0].condition'].sort(),
    );
    // The same keys are not reported twice as unknown properties.
    expect(report.errors.some((e) => e.code === 'UNKNOWN_PROPERTY')).toBe(false);
  });

  it('refuses actions that are not registered system actions', () => {
    const m = clone();
    m.screens[2].actions.push({ key: 'post-stock', label: 'Adjust stock', action: 'stock.adjust' });
    m.screens[2].actions.push({ key: 'post-ledger', label: 'Post journal', action: 'ledger.post' });
    const report = validateManifest(m, ctx());
    expect(report.errors.filter((e) => e.code === 'UNSUPPORTED_ACTION').map((e) => e.path)).toEqual([
      'screens[2].actions[4].action',
      'screens[2].actions[5].action',
    ]);
  });

  it('refuses actions on screens that cannot run them', () => {
    const m = clone();
    m.screens[0].actions.push({ key: 'save', label: 'Save', action: 'record.create' });
    expect(codes(m)).toEqual(['UNSUPPORTED_ACTION']);
  });

  it('refuses workflow constructs it cannot execute', () => {
    const m = clone();
    m.workflows[0].transitions.push({ key: 'reopen', label: 'Reopen', from: ['REVIEWED'], to: 'RECORDED' });
    m.workflows[0].transitions.push({ key: 'loop', label: 'Loop', from: ['RECORDED'], to: 'RECORDED' });
    expect(codes(m)).toEqual(['UNSUPPORTED_WORKFLOW', 'UNSUPPORTED_WORKFLOW']);
  });

  it('refuses permissions that are unknown, wildcards or administrative', () => {
    const m = clone();
    m.permissions[0].grantedBy = ['goods_receipt:read', 'stock:everything'];
    m.permissions[1].grantedBy = ['*'];
    m.permissions[2].grantedBy = ['user:manage'];
    expect(codes(m)).toEqual(['INVALID_PERMISSION', 'PRIVILEGED_PERMISSION', 'PRIVILEGED_PERMISSION']);
  });

  it('refuses references to undeclared permissions, screens and fields', () => {
    const m = clone();
    m.menus[0].permission = 'cold_chain.admin';
    m.menus[0].screen = 'missing-screen';
    m.screens[0].columns.push('batch_no');
    expect(codes(m).sort()).toEqual(['UNKNOWN_REFERENCE', 'UNKNOWN_REFERENCE', 'UNKNOWN_REFERENCE']);
  });

  it('detects identifier collisions inside the manifest', () => {
    const m = clone();
    m.entities[0].fields.push({ ...m.entities[0].fields[0] });
    m.screens.push({ ...m.screens[1] });
    m.menus.push({ ...m.menus[0], key: 'cold-chain-2' });
    m.permissions.push({ ...m.permissions[0] });
    expect(codes(m).sort()).toEqual(['DUPLICATE_IDENTIFIER', 'FIELD_COLLISION', 'MENU_COLLISION', 'SCREEN_COLLISION'].sort());
  });

  it('detects collisions with core menus and reserved entity keys', () => {
    const m = clone();
    m.menus[0].label = 'Reports';
    m.entities[0].key = 'stock_ledger';
    m.screens.forEach((s: { entity: string }) => (s.entity = 'stock_ledger'));
    m.workflows[0].entity = 'stock_ledger';
    expect(codes(m).sort()).toEqual(['MENU_COLLISION', 'RESERVED_IDENTIFIER']);
  });

  it("detects collisions with the tenant's other extensions", () => {
    const report = validateManifest(
      clone(),
      ctx({
        reserved: [
          { kind: 'ENTITY', key: 'temperature_log', extensionId: 'vaccine-store' },
          { kind: 'FIELD', key: 'temperature_log.shift', extensionId: 'vaccine-store' },
          { kind: 'PERMISSION', key: 'cold_chain.read', extensionId: 'vaccine-store' },
          { kind: 'MENU', key: menuSlot('operations', 'temperature log'), extensionId: 'vaccine-store' },
          { kind: 'WORKFLOW', key: 'temperature_review', extensionId: 'vaccine-store' },
        ],
      }),
    );
    expect(report.errors.map((e) => [e.code, e.path])).toEqual([
      ['ENTITY_COLLISION', 'entities[0].key'],
      ['FIELD_COLLISION', 'entities[0].fields[2].key'],
      ['MENU_COLLISION', 'menus[0].label'],
      ['PERMISSION_COLLISION', 'permissions[0].key'],
      ['WORKFLOW_COLLISION', 'workflows[0].key'],
    ]);
    expect(report.errors[0].message).toContain('vaccine-store');
  });

  it('ignores the slots the same extension already holds (upgrades)', () => {
    const reserved = registryEntries(clone() as ExtensionManifest).map((e) => ({ kind: e.kind, key: e.key, extensionId: 'pharma-cold-chain' }));
    expect(codes(clone(), ctx({ reserved }))).toEqual([]);
  });

  it('checks required modules against what the tenant has enabled', () => {
    const m = clone();
    m.requiredModules = ['goods-receipts', 'cold-rooms'];
    const report = validateManifest(m, ctx({ modules: { ...allModules(), 'goods-receipts': { enabled: false, reason: 'disabled in the published configuration' } } }));
    expect(report.errors.map((e) => e.code)).toEqual(['MODULE_DISABLED', 'UNKNOWN_MODULE']);
    expect(report.compatibility.find((c) => c.check === 'requiredModules')?.status).toBe('failed');
  });

  it('rejects incompatible configuration schema, registry and application versions', () => {
    const m = clone();
    m.compatibility = { minAppVersion: '2.0.0', configSchemaVersions: [CONFIG_SNAPSHOT_SCHEMA_VERSION + 1], moduleRegistryVersion: MODULE_REGISTRY_VERSION + 1 };
    expect(codes(m)).toEqual(['APP_VERSION_INCOMPATIBLE', 'CONFIG_SCHEMA_INCOMPATIBLE', 'REGISTRY_VERSION_INCOMPATIBLE']);
  });

  it('warns rather than fails when the deployment reports no application version', () => {
    const report = validateManifest(clone(), ctx({ release: { ...ctx().release, appVersion: null } }));
    expect(report.valid).toBe(true);
    expect(report.compatibility.find((c) => c.check === 'appVersion')?.status).toBe('unverified');
    expect(report.warnings).toHaveLength(1);
  });

  it('accepts build suffixes in the release version', () => {
    expect(codes(clone(), ctx({ release: { ...ctx().release, appVersion: '1.0.0+abc1234' } }))).toEqual([]);
  });

  describe('lifecycle checks', () => {
    const installed = (manifest = clone() as ExtensionManifest, status = 'ENABLED') => ({
      extensionId: manifest.id,
      status,
      version: manifest.version,
      manifest,
      storedVersions: [{ version: manifest.version, hash: manifestHash(manifest) }],
    });

    it('refuses a duplicate installation', () => {
      expect(codes(clone(), ctx({ current: installed() }))).toEqual(['ALREADY_INSTALLED']);
    });

    it('allows reinstalling after an uninstall', () => {
      expect(codes(clone(), ctx({ current: installed(undefined, 'UNINSTALLED') }))).toEqual([]);
    });

    it('requires upgrades to be newer and the same extension', () => {
      expect(codes(clone(), ctx({ operation: 'upgrade', current: installed() }))).toEqual(['VERSION_NOT_NEWER']);
      const other = clone();
      other.id = 'other-extension';
      other.version = '2.0.0';
      expect(codes(other, ctx({ operation: 'upgrade', current: installed() }))).toEqual(['EXTENSION_MISMATCH']);
    });

    it('refuses reusing a version number for different content', () => {
      const changed = clone();
      changed.description = 'Something else';
      expect(codes(changed, ctx({ operation: 'rollback', current: installed() }))).toEqual(['VERSION_CONTENT_MISMATCH']);
    });

    it('refuses upgrades that would orphan stored records', () => {
      const next = clone();
      next.version = '2.0.0';
      next.entities[0].fields = next.entities[0].fields.filter((f: { key: string }) => f.key !== 'humidity_pct');
      next.entities[0].fields.find((f: { key: string }) => f.key === 'shift').type = 'text';
      delete next.entities[0].fields.find((f: { key: string }) => f.key === 'shift').options;
      next.workflows[0].states = next.workflows[0].states.filter((s: { key: string }) => s.key !== 'EXCURSION');
      next.workflows[0].transitions = [{ key: 'review', label: 'Mark reviewed', from: ['RECORDED'], to: 'REVIEWED' }];
      next.screens[2].actions = next.screens[2].actions.filter((a: { key: string }) => a.key !== 'flag');
      for (const screen of next.screens.slice(1)) screen.fields = screen.fields.filter((f: string) => f !== 'humidity_pct');
      const report = validateManifest(next, ctx({
        operation: 'upgrade',
        current: installed(),
        usage: { temperature_log: { records: 3, fieldsInUse: ['humidity_pct', 'shift'], statesInUse: ['EXCURSION'] } },
      }));
      expect(report.errors.map((e) => e.code)).toEqual(['UNSAFE_UPGRADE', 'UNSAFE_UPGRADE', 'UNSAFE_UPGRADE']);
    });

    it('allows upgrades that only add', () => {
      const next = clone();
      next.version = '1.1.0';
      next.entities[0].fields.push({ key: 'probe_id', label: 'Probe', type: 'text' });
      expect(codes(next, ctx({ operation: 'upgrade', current: installed(), usage: { temperature_log: { records: 3, fieldsInUse: ['shift'], statesInUse: ['RECORDED'] } } }))).toEqual([]);
    });
  });
});

describe('upgradeSafetyIssues', () => {
  it('refuses removing an entity that holds records', () => {
    const from = clone() as ExtensionManifest;
    const to = { ...from, entities: [], screens: [], menus: [], workflows: [] } as ExtensionManifest;
    expect(upgradeSafetyIssues(from, to, { temperature_log: { records: 1, fieldsInUse: [], statesInUse: [] } })).toHaveLength(1);
    expect(upgradeSafetyIssues(from, to, { temperature_log: { records: 0, fieldsInUse: [], statesInUse: [] } })).toHaveLength(0);
  });
});

describe('registryEntries', () => {
  it('reserves every identifier the extension adds', () => {
    const entries = registryEntries(clone() as ExtensionManifest);
    expect(entries.filter((e) => e.kind === 'ENTITY').map((e) => e.key)).toEqual(['temperature_log']);
    expect(entries.filter((e) => e.kind === 'FIELD')).toHaveLength(7);
    expect(entries.filter((e) => e.kind === 'SCREEN').map((e) => e.key)).toContain('pharma-cold-chain/temperature-logs');
    expect(entries.find((e) => e.kind === 'MENU')?.key).toBe('operations:temperature log');
  });

  it('hashes manifests independently of key order', () => {
    const a = clone() as ExtensionManifest;
    const b = JSON.parse(JSON.stringify(a, Object.keys(a).reverse())) as ExtensionManifest;
    expect(manifestHash(a)).toBe(manifestHash({ ...b, ...a }));
  });
});
