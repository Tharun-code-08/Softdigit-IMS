import { readFileSync } from 'fs';
import { resolve } from 'path';
import {
  APP_ACCESS,
  APPS,
  MODULE_KEYS,
  MODULE_REGISTRY,
  ModuleDefinition,
  ModuleKey,
  SidebarEntry,
  deriveSidebar,
  isModuleKey,
} from './module-registry';

const modules = MODULE_KEYS.map((key) => MODULE_REGISTRY[key]);
const WEB_SRC = resolve(__dirname, '../../../../web/src');

describe('MODULE_REGISTRY', () => {
  it('puts every module in an app: billing in Accounting; e-way bills, GST and TDS in Compliance', () => {
    const appIds = APPS.map((app) => app.id) as string[];
    for (const mod of modules) {
      expect([...appIds, 'shared']).toContain(mod.app);
      for (const other of mod.alsoInApps) {
        expect(appIds).toContain(other);
        expect(other).not.toBe(mod.app);
      }
    }
    for (const key of ['invoices', 'payments', 'supplier-bills', 'supplier-payments', 'accounting'] as const) expect(MODULE_REGISTRY[key].app).toBe('accounting');
    // GST and TDS have their own module (module partition): accounting shows nothing in Compliance any more.
    expect(MODULE_REGISTRY.accounting.alsoInApps).toEqual([]);
    expect(MODULE_REGISTRY.compliance).toMatchObject({ app: 'compliance', alsoInApps: [], label: 'GST & TDS', defaultEnabled: true, alwaysEnabled: false, planGate: null, requiredPermission: 'compliance:read', inSidebar: false, dependsOn: [] });
    expect(MODULE_REGISTRY['eway-bills'].app).toBe('compliance');
    // One app per page (module partition): customers and suppliers are Inventory pages, no longer listed under Accounting too.
    for (const key of ['customers', 'suppliers'] as const) expect(MODULE_REGISTRY[key]).toMatchObject({ app: 'inventory', alsoInApps: [] });
    expect(modules.filter((mod) => mod.alsoInApps.length).map((mod) => mod.key)).toEqual(['reports']);
    for (const key of ['settings', 'companies', 'plants', 'upgrade'] as const) expect(MODULE_REGISTRY[key].app).toBe('admin');
    expect(MODULE_REGISTRY.approvals.app).toBe('shared');
  });

  it("matches the web's hand mirror of each module's app (MODULE_APP / MODULE_ALSO_IN)", () => {
    const routes = readFileSync(resolve(WEB_SRC, 'lib/module-routes.ts'), 'utf8');
    const literal = (name: string) => {
      const body = routes.slice(routes.indexOf(`export const ${name}`)).split('};')[0];
      return Object.fromEntries([...body.matchAll(/'?([a-z-]+)'?:\s*(\[[^\]]*\]|'[a-z]+')/g)].map((m) => [m[1], m[2].replace(/'/g, '"')]).map(([k, v]) => [k, JSON.parse(v)]));
    };
    const webApp = literal('MODULE_APP');
    const webAlso = literal('MODULE_ALSO_IN');
    for (const mod of modules) {
      expect({ key: mod.key, app: webApp[mod.key] ?? 'inventory' }).toEqual({ key: mod.key, app: mod.app });
      expect({ key: mod.key, also: webAlso[mod.key] ?? [] }).toEqual({ key: mod.key, also: mod.alsoInApps });
    }
  });

  it('keeps Admin for org admins, and e-way bills free of invoices', () => {
    expect(APP_ACCESS.admin.anyPermission).toContain('settings:read');
    expect(APP_ACCESS.admin.anyPermission).not.toContain('audit_log:read');
    expect(APPS.filter((app) => APP_ACCESS[app.id].anyPermission).map((app) => app.id)).toEqual(['admin']);
    expect(MODULE_REGISTRY['eway-bills'].dependsOn).toEqual([]);
  });

  it('has exactly one entry per module key, keyed by its own key', () => {
    expect(Object.keys(MODULE_REGISTRY).sort()).toEqual([...MODULE_KEYS].sort());
    for (const [key, mod] of Object.entries(MODULE_REGISTRY)) expect(mod.key).toBe(key);
  });

  it.each(modules.map((m) => [m.key, m] as const))('%s: defaults parse against configSchema', (_k: string, mod: ModuleDefinition) => {
    expect(mod.configSchema.safeParse(mod.defaults).success).toBe(true);
  });

  it.each(modules.map((m) => [m.key, m] as const))('%s: configSchema rejects unknown keys', (_k: string, mod: ModuleDefinition) => {
    expect(mod.configSchema.safeParse({ ...mod.defaults, approvalLevels: 2 }).success).toBe(false);
  });

  it('every dependsOn key exists and no module depends on itself', () => {
    for (const mod of modules) {
      for (const dep of mod.dependsOn) {
        expect(isModuleKey(dep)).toBe(true);
        expect(dep).not.toBe(mod.key);
      }
    }
  });

  it('the dependency graph has no cycles', () => {
    const state = new Map<ModuleKey, 'visiting' | 'done'>();
    const visit = (key: ModuleKey, trail: ModuleKey[]) => {
      if (state.get(key) === 'done') return;
      if (state.get(key) === 'visiting') throw new Error(`cycle: ${[...trail, key].join(' -> ')}`);
      state.set(key, 'visiting');
      for (const dep of MODULE_REGISTRY[key].dependsOn) visit(dep, [...trail, key]);
      state.set(key, 'done');
    };
    expect(() => MODULE_KEYS.forEach((key) => visit(key, []))).not.toThrow();
  });

  it('no default-enabled module depends on a default-disabled one', () => {
    for (const mod of modules.filter((m) => m.defaultEnabled)) {
      for (const dep of mod.dependsOn) expect(MODULE_REGISTRY[dep].defaultEnabled).toBe(true);
    }
  });

  it('always-enabled modules are enabled by default and depend on nothing', () => {
    for (const mod of modules.filter((m) => m.alwaysEnabled)) {
      expect(mod.defaultEnabled).toBe(true);
      expect(mod.dependsOn).toEqual([]);
    }
  });

  it('keeps the app shell modules always enabled', () => {
    for (const key of ['companies', 'plants', 'settings', 'upgrade', 'notifications'] as const) {
      expect(MODULE_REGISTRY[key].alwaysEnabled).toBe(true);
    }
  });

  it('customizable and locked mandatory fields never overlap', () => {
    for (const mod of modules) {
      const locked = new Set(mod.lockedMandatoryFields);
      expect(mod.customizableFields.filter((f) => locked.has(f))).toEqual([]);
    }
  });

  it('shopOverridable keys are settings keys', () => {
    const settingsKeys = ['mandatoryFields', 'hiddenFields', 'label'];
    for (const mod of modules) {
      for (const key of mod.shopOverridable) expect(settingsKeys).toContain(key);
    }
  });

  it('sidebar paths are unique', () => {
    const paths = modules.map((m) => m.sidebarPath);
    expect(new Set(paths).size).toBe(paths.length);
  });
});

describe('module settings schema', () => {
  const po = MODULE_REGISTRY['purchase-orders'];

  it('accepts customizable fields as mandatory or hidden', () => {
    expect(
      po.configSchema.safeParse({ mandatoryFields: ['remarks'], hiddenFields: ['lineCategory'], label: 'POs' })
        .success,
    ).toBe(true);
  });

  it('rejects hiding a locked mandatory field', () => {
    expect(po.configSchema.safeParse({ mandatoryFields: [], hiddenFields: ['supplier'] }).success).toBe(false);
  });

  it('rejects hiding a field that is also made mandatory', () => {
    const result = po.configSchema.safeParse({ mandatoryFields: ['remarks'], hiddenFields: ['remarks'] });
    expect(result.success).toBe(false);
    expect(JSON.stringify(result.error?.issues)).toMatch(/cannot be hidden/);
  });

  it('rejects fields that are not customizable', () => {
    expect(po.configSchema.safeParse({ mandatoryFields: ['madeUp'], hiddenFields: [] }).success).toBe(false);
  });

  it('allows no field names for a module without customizable fields', () => {
    const settings = MODULE_REGISTRY.settings.configSchema;
    expect(settings.safeParse({ mandatoryFields: [], hiddenFields: [] }).success).toBe(true);
    expect(settings.safeParse({ mandatoryFields: ['anything'], hiddenFields: [] }).success).toBe(false);
  });

  it('rejects a blank or overlong label', () => {
    expect(po.configSchema.safeParse({ ...po.defaults, label: '   ' }).success).toBe(false);
    expect(po.configSchema.safeParse({ ...po.defaults, label: 'x'.repeat(41) }).success).toBe(false);
  });
});

/**
 * The default sidebar the registry must keep deriving: the web app's hand-written SIDEBAR_SECTIONS as they were when
 * that file was removed (S18; the apps launcher and manifest replaced it), platform admin excluded.
 */
function defaultSidebar(): { id: string; title: string; children: SidebarEntry[] }[] {
  return JSON.parse(readFileSync(resolve(__dirname, 'default-sidebar.fixture.json'), 'utf8'));
}

describe('deriveSidebar', () => {
  it('derives the default sidebar from registry defaults (platform admin excluded)', () => {
    const web = defaultSidebar();
    expect(web.length).toBeGreaterThan(0);
    expect(web.flatMap((s) => s.children).length).toBeGreaterThan(20);
    // The web's static sidebar is the fallback for modules every tenant has
    // unless switched off. Accounting is left out: it has been on by default only
    // since 2026-12-12, after that sidebar was removed, and the CRM since 2027-01-01.
    expect(deriveSidebar(modules.filter((mod) => mod.defaultEnabled && !['accounting', 'crm'].includes(mod.key)))).toEqual(web);
  });

  it('has the CRM and HRMS on by default', () => {
    expect([MODULE_REGISTRY.crm.defaultEnabled, MODULE_REGISTRY.employees.defaultEnabled]).toEqual([true, true]);
  });

  it('has accounting on by default and derives its own section', () => {
    expect(MODULE_REGISTRY.accounting.defaultEnabled).toBe(true);
    const sections = deriveSidebar([MODULE_REGISTRY.accounting]);
    expect(sections).toEqual([
      {
        id: 'accounting',
        title: 'Accounting',
        children: [{ label: 'Accounting', path: '/accounting', icon: 'accounting', permission: 'accounting:read', requireOrgAdmin: false }],
      },
    ]);
  });

  it('uses icon keys that exist in the web menuIcons map', () => {
    const iconMap = readFileSync(resolve(WEB_SRC, 'config/iconMap.ts'), 'utf8');
    const menuIcons = iconMap.slice(iconMap.indexOf('menuIcons'));
    for (const mod of modules) expect(menuIcons).toMatch(new RegExp(`\\b${mod.sidebarIcon}:`));
  });

  it('drops modules that are not passed in, and empty sections', () => {
    const derived = deriveSidebar([MODULE_REGISTRY.products, MODULE_REGISTRY.reports]);
    expect(derived.map((s) => s.id)).toEqual(['master-data', 'operations']);
    expect(derived.flatMap((s) => s.children.map((c) => c.path))).toEqual(['/products', '/reports']);
  });
});
