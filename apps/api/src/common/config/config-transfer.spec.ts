import { readdirSync } from 'fs';
import { join } from 'path';
import { ConfigIncompatibleException, ConfigValidationException, compileSnapshot } from './config-snapshot';
import {
  BUSINESS_TEMPLATES,
  CONFIG_EXPORT_FORMAT,
  TEMPLATE_FILES,
  exportFromSnapshot,
  parseConfigExport,
  templateImport,
  templateIssues,
} from './config-transfer';

const NOW = new Date('2026-11-05T00:00:00.000Z');
const SHOP = '11111111-1111-4111-8111-111111111111';

const publishedSnapshot = () =>
  compileSnapshot(
    [
      { shopId: null, moduleKey: 'contracts', enabled: false, config: {} },
      { shopId: null, moduleKey: 'invoices', enabled: null, config: { label: 'Billing Desk' } },
      { shopId: SHOP, moduleKey: 'sales', enabled: false, config: {} },
    ],
    new Set([SHOP]),
    4,
    [
      {
        moduleKey: 'products',
        fieldKey: 'grade',
        label: 'Grade',
        fieldType: 'select',
        options: [{ value: 'a', label: 'A' }],
        required: false,
        searchable: true,
        readRoles: ['OWNER'],
        writeRoles: [],
        sortOrder: 2,
      },
    ],
  ).snapshot;

const exported = () => JSON.parse(JSON.stringify(exportFromSnapshot(publishedSnapshot(), NOW)));

const issuesFrom = (run: () => unknown) => {
  try {
    run();
  } catch (err) {
    if (err instanceof ConfigValidationException || err instanceof ConfigIncompatibleException) return err.details.map((d) => d.path);
    throw err;
  }
  throw new Error('Expected the file to be refused');
};

describe('config export', () => {
  it('holds module and field keys, and counts the shop overrides it leaves out', () => {
    const file = exported();
    expect(file).toMatchObject({ format: CONFIG_EXPORT_FORMAT, schemaVersion: 1, sourceVersion: 4, omittedShopOverrides: 1 });
    expect(file.modules.invoices.config.label).toBe('Billing Desk');
    expect(file.customFields.products[0].fieldKey).toBe('grade');
    expect(JSON.stringify(file)).not.toContain(SHOP);
    expect(file.shops).toBeUndefined();
  });
});

describe('config import', () => {
  it('reproduces the exported config', () => {
    const draft = parseConfigExport(exported());
    expect(draft.mode).toBe('replace');
    const again = compileSnapshot(draft.modules, new Set(), 4, draft.customFields);
    expect(again.issues).toEqual([]);
    expect(again.snapshot.company).toEqual(publishedSnapshot().company);
    expect(again.snapshot.customFields).toEqual(publishedSnapshot().customFields);
  });

  it('refuses a file from a newer schema', () => {
    expect(issuesFrom(() => parseConfigExport({ ...exported(), schemaVersion: 2 }))).toEqual(['schemaVersion']);
  });

  it('refuses something that is not an export', () => {
    expect(issuesFrom(() => parseConfigExport({ hello: 'world' }))).toEqual(expect.arrayContaining(['format', 'modules']));
  });

  it('refuses keys an export never has, so ids cannot come in', () => {
    expect(issuesFrom(() => parseConfigExport({ ...exported(), companyId: SHOP }))).toEqual(['']);
    const withFieldId = exported();
    withFieldId.customFields.products[0].id = SHOP;
    expect(issuesFrom(() => parseConfigExport(withFieldId))).toEqual(['customFields.products.0']);
  });

  it('refuses an unknown module, a missing module and invalid settings', () => {
    const unknown = exported();
    unknown.modules.teleport = { enabled: true, config: {} };
    expect(issuesFrom(() => parseConfigExport(unknown))).toEqual(['modules.teleport']);

    const missing = exported();
    delete missing.modules.sales;
    expect(issuesFrom(() => parseConfigExport(missing))).toEqual(['modules.sales']);

    const hiddenLocked = exported();
    hiddenLocked.modules.products.config.hiddenFields = ['productCode'];
    expect(issuesFrom(() => parseConfigExport(hiddenLocked))).toEqual(['modules.products.config.hiddenFields.0']);
  });

  it('refuses the same field twice in a module', () => {
    const file = exported();
    file.customFields.products.push(file.customFields.products[0]);
    expect(issuesFrom(() => parseConfigExport(file))).toEqual(['customFields.products.1.fieldKey']);
  });

  it('reports every problem at once', () => {
    const file = exported();
    delete file.modules.sales;
    delete file.modules.invoices;
    expect(issuesFrom(() => parseConfigExport(file))).toEqual(expect.arrayContaining(['modules.sales', 'modules.invoices']));
  });
});

describe('business templates', () => {
  it('registers every file in the templates folder', () => {
    const files = readdirSync(join(__dirname, 'templates')).map((name) => name.replace(/\.json$/, ''));
    expect(BUSINESS_TEMPLATES.map((t) => t.key).sort()).toEqual(files.sort());
    expect(TEMPLATE_FILES).toHaveLength(files.length);
  });

  it('has no two templates with the same key', () => {
    const keys = BUSINESS_TEMPLATES.map((t) => t.key);
    expect(new Set(keys).size).toBe(keys.length);
  });

  for (const template of BUSINESS_TEMPLATES) {
    it(`${template.key} produces a valid draft`, () => {
      expect(templateIssues(template)).toEqual([]);
      const draft = templateImport(template);
      expect(draft.mode).toBe('merge');
      expect(compileSnapshot(draft.modules, new Set(), 1).issues).toEqual([]);
    });
  }

  it('catches a template that breaks the module rules', () => {
    const base = BUSINESS_TEMPLATES[0];
    const withModules = (modules: object) => ({ ...base, configuration: { modules } });
    expect(templateIssues(withModules({ teleport: { enabled: true } })).map((i) => i.path)).toEqual(['modules.teleport']);
    expect(templateIssues(withModules({ settings: { enabled: false } })).map((i) => i.path)).toEqual(['modules.settings.enabled']);
    expect(templateIssues(withModules({ products: { enabled: false } })).length).toBeGreaterThan(0);
    expect(templateIssues(withModules({ products: { enabled: true, config: { hiddenFields: ['productCode'] } } })).length).toBeGreaterThan(0);
    expect(templateIssues({ ...base, categories: [] }).map((i) => i.path)).toEqual(['']);
  });
});
