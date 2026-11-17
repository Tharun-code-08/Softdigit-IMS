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

const apps = (usable: ModuleKey[], isOrgAdmin: boolean) =>
  (['inventory', 'accounting', 'compliance', 'admin'] as const).filter((app) => appUsable(app, modulesWith(usable), isOrgAdmin));

describe('appUsable', () => {
  it('opens an app when one of its modules is usable, including modules it shares', () => {
    // Billing without the books: Accounting is open (its own modules), Compliance is not.
    expect(apps(['products', 'invoices', 'payments'], false)).toEqual(['inventory', 'accounting']);
    // The books on: Compliance opens through the accounting module's GST pages.
    expect(apps(['products', 'accounting'], false)).toEqual(['inventory', 'accounting', 'compliance']);
    // E-way bills alone open Compliance, without invoices.
    expect(apps(['eway-bills'], false)).toEqual(['compliance']);
    // Customers are shared with Accounting.
    expect(apps(['customers'], false)).toEqual(['inventory', 'accounting']);
  });

  it('keeps Admin for org admins even though settings is always usable', () => {
    expect(apps(['products', 'settings', 'companies', 'plants'], false)).toEqual(['inventory']);
    expect(apps(['products', 'settings'], true)).toEqual(['inventory', 'admin']);
  });

  it('opens nothing for modules that are only shared pages', () => {
    expect(apps(['approvals', 'notifications'], true)).toEqual([]);
  });
});
