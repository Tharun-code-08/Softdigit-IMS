import { MODULE_KEYS, MODULE_REGISTRY, type ModuleKey } from '../../common/config/module-registry';
import { appUsable, type MeConfigResponse } from './me-config.service';

/** Modules as /me/config reports them, usable only for the keys given. */
function modulesWith(usable: ModuleKey[]): MeConfigResponse['modules'] {
  const out = {} as MeConfigResponse['modules'];
  for (const key of MODULE_KEYS) {
    const mod = MODULE_REGISTRY[key];
    out[key] = {
      usable: usable.includes(key),
      blockedBy: usable.includes(key) ? null : 'config',
      label: mod.label,
      app: mod.app,
      alsoInApps: [...mod.alsoInApps],
      config: { mandatoryFields: [], hiddenFields: [] },
    };
  }
  return out;
}

/** `admin`: hold the Admin permissions an owner holds; otherwise only a sales user's. */
const apps = (usable: ModuleKey[], admin: boolean | string[]) =>
  (['inventory', 'accounting', 'compliance', 'hr', 'reports', 'admin'] as const).filter((app) =>
    appUsable(app, modulesWith(usable), Array.isArray(admin) ? admin : admin ? ['settings:read', 'user:manage', 'company:read'] : ['shop:read', 'company:read', 'audit_log:read']),
  );

describe('appUsable', () => {
  it('opens an app when one of its modules is usable, including modules it shares', () => {
    // Billing without the books: Accounting is open (its own modules), Compliance is not.
    expect(apps(['products', 'invoices', 'payments'], false)).toEqual(['inventory', 'accounting']);
    // The books alone no longer open Compliance: GST and TDS have their own module there (module partition).
    expect(apps(['products', 'accounting'], false)).toEqual(['inventory', 'accounting']);
    expect(apps(['products', 'compliance'], false)).toEqual(['inventory', 'compliance']);
    // E-way bills alone open Compliance, without invoices.
    expect(apps(['eway-bills'], false)).toEqual(['compliance']);
    // Customers and suppliers are Inventory pages only: they do not open Accounting.
    expect(apps(['customers', 'suppliers'], false)).toEqual(['inventory']);
    // Staff open HR, and nothing else.
    expect(apps(['employees'], false)).toEqual(['hr']);
    // Reports is an app of its own (statements also show under Accounting).
    expect(apps(['products', 'reports'], false)).toEqual(['inventory', 'accounting', 'reports']);
  });

  it('keeps Admin for holders of an Admin permission even though settings is always usable', () => {
    expect(apps(['products', 'settings', 'companies', 'plants'], false)).toEqual(['inventory']);
    expect(apps(['products', 'settings'], true)).toEqual(['inventory', 'admin']);
    // S8b: one narrow permission is enough; audit_log:read alone (accountants) is not.
    expect(apps(['products', 'settings'], ['security:manage'])).toEqual(['inventory', 'admin']);
    expect(apps(['products', 'settings'], ['audit_log:read'])).toEqual(['inventory']);
  });

  it('opens nothing for modules that are only shared pages', () => {
    expect(apps(['approvals', 'notifications'], true)).toEqual([]);
  });
});
