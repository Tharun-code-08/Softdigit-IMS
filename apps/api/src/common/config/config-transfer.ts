import { z } from 'zod';
import {
  CONFIG_SNAPSHOT_SCHEMA_VERSION,
  ConfigIncompatibleException,
  ConfigIssue,
  ConfigValidationException,
  CustomFieldDraft,
  DraftRow,
  PublishedSnapshot,
  compileSnapshot,
} from './config-snapshot';
import { CustomFieldSnapshot, createCustomFieldSchema } from './custom-fields';
import { MODULE_KEYS, ModuleKey, ModuleSettings } from './module-registry';
import { schemaProblem, upgradeSnapshot } from './snapshot-migrations';
import electronics = require('./templates/electronics.json');
import fashion = require('./templates/fashion.json');
import grocery = require('./templates/grocery.json');
import manufacturing = require('./templates/manufacturing.json');
import pharmacy = require('./templates/pharmacy.json');
import guestHouse = require('./templates/guest-house.json');
import restaurant = require('./templates/restaurant.json');
import retail = require('./templates/retail.json');
import supermarket = require('./templates/supermarket.json');
import wholesale = require('./templates/wholesale.json');

export const CONFIG_EXPORT_FORMAT = 'softdigit-ims-config';

/**
 * A published config as a portable file. It holds module keys and field keys
 * only: no company data or ids. Shop overrides are keyed by shop id, which means
 * nothing in another environment, so they are counted rather than carried.
 */
export type ConfigExport = {
  format: typeof CONFIG_EXPORT_FORMAT;
  schemaVersion: typeof CONFIG_SNAPSHOT_SCHEMA_VERSION;
  sourceVersion: number;
  exportedAt: string;
  omittedShopOverrides: number;
  modules: Record<ModuleKey, { enabled: boolean; config: ModuleSettings }>;
  customFields: Partial<Record<ModuleKey, CustomFieldSnapshot[]>>;
};

/** What to load into a company's drafts, already validated. */
export type DraftImport =
  /** A file is the whole company-wide config: other drafts go and other custom fields are archived. */
  | { mode: 'replace'; modules: DraftRow[]; customFields: CustomFieldDraft[] }
  /** A template changes the modules it names and leaves the rest of the draft alone. */
  | { mode: 'merge'; modules: DraftRow[]; customFields: [] };

export function exportFromSnapshot(snapshot: PublishedSnapshot, exportedAt: Date): ConfigExport {
  const omittedShopOverrides = Object.values(snapshot.shops).reduce(
    (total, shop) => total + Object.keys(shop).length,
    0,
  );
  return {
    format: CONFIG_EXPORT_FORMAT,
    schemaVersion: CONFIG_SNAPSHOT_SCHEMA_VERSION,
    sourceVersion: snapshot.version,
    exportedAt: exportedAt.toISOString(),
    omittedShopOverrides,
    modules: snapshot.company,
    customFields: snapshot.customFields ?? {},
  };
}

const exportFileSchema = z.strictObject({
  format: z.literal(CONFIG_EXPORT_FORMAT),
  schemaVersion: z.number().int(),
  sourceVersion: z.number().int().nonnegative(),
  exportedAt: z.string(),
  omittedShopOverrides: z.number().int().nonnegative(),
  modules: z.record(z.string(), z.strictObject({ enabled: z.boolean(), config: z.record(z.string(), z.unknown()) })),
  customFields: z.record(z.string(), z.array(z.record(z.string(), z.unknown()))),
});

const issuesOf = (prefix: string, error: z.ZodError): ConfigIssue[] =>
  error.issues.map((issue) => ({
    path: [prefix, ...issue.path.map(String)].filter(Boolean).join('.'),
    message: issue.message,
  }));

/** Compiles what would be loaded on its own, so a bad file is refused before anything is written. */
function assertCompiles(modules: DraftRow[], customFields: CustomFieldDraft[]) {
  const { issues } = compileSnapshot(modules, new Set(), 0, customFields);
  if (issues.length) throw new ConfigValidationException(issues);
}

/** Validates an uploaded export. Every problem is reported at once, as HTTP 422. */
export function parseConfigExport(input: unknown): DraftImport {
  const parsed = exportFileSchema.safeParse(input);
  if (!parsed.success) throw new ConfigValidationException(issuesOf('', parsed.error));
  const file = parsed.data;
  // A file from an older release is upgraded like a stored snapshot; one from a
  // newer release, or older than this release supports, is refused with the reason (#202).
  const problem = schemaProblem(file.schemaVersion);
  if (problem) {
    throw new ConfigIncompatibleException(`This file cannot be imported on this release. ${problem.message}`, [
      { path: 'schemaVersion', message: problem.message },
    ]);
  }
  if (file.schemaVersion < CONFIG_SNAPSHOT_SCHEMA_VERSION) {
    const { snapshot } = upgradeSnapshot({
      schemaVersion: file.schemaVersion,
      version: file.sourceVersion,
      company: file.modules,
      shops: {},
      customFields: file.customFields,
    });
    file.modules = snapshot.company as typeof file.modules;
    file.customFields = (snapshot.customFields ?? {}) as typeof file.customFields;
  }

  const issues: ConfigIssue[] = [];
  const customFields: CustomFieldDraft[] = [];
  for (const [moduleKey, fields] of Object.entries(file.customFields)) {
    const seen = new Set<string>();
    fields.forEach((field, index) => {
      const result = createCustomFieldSchema.safeParse({ moduleKey, ...field });
      if (!result.success) {
        issues.push(...issuesOf(`customFields.${moduleKey}.${index}`, result.error));
        return;
      }
      const { fieldKey } = result.data;
      if (seen.has(fieldKey)) {
        issues.push({ path: `customFields.${moduleKey}.${index}.fieldKey`, message: `"${fieldKey}" appears twice` });
      }
      seen.add(fieldKey);
      customFields.push({
        required: false,
        searchable: false,
        readRoles: [],
        writeRoles: [],
        sortOrder: 0,
        ...result.data,
      });
    });
  }
  for (const key of MODULE_KEYS) {
    if (!file.modules[key]) issues.push({ path: `modules.${key}`, message: 'Missing from this file' });
  }
  if (issues.length) throw new ConfigValidationException(issues);

  const modules = Object.entries(file.modules).map(([moduleKey, mod]) => ({
    shopId: null,
    moduleKey,
    enabled: mod.enabled,
    config: mod.config,
  }));
  assertCompiles(modules, customFields);
  return { mode: 'replace', modules, customFields };
}

const templateSchema = z.strictObject({
  key: z.string().regex(/^[a-z][a-z-]{1,39}$/),
  version: z.number().int().positive(),
  schemaVersion: z.literal(1),
  metadata: z.strictObject({
    label: z.string().min(1),
    description: z.string().min(1),
    icon: z.string().min(1),
    industry: z.string().min(1),
    tags: z.array(z.string()),
  }),
  compatibility: z.strictObject({ minConfigSchemaVersion: z.number().int().positive() }),
  configuration: z.strictObject({
    modules: z.record(
      z.string(),
      z.strictObject({ enabled: z.boolean(), config: z.record(z.string(), z.unknown()).optional() }),
    ),
  }),
  /**
   * Onboarding catalogue (E21): what a tenant of this industry starts with. It is
   * reference data shown in the gallery and used by imports (units, categories,
   * tax rates); numbering defaults are applied only when the tenant opts in.
   */
  catalog: z
    .strictObject({
      businessTypes: z.array(z.string().min(1)).max(20),
      categories: z.array(z.string().min(1).max(100)).max(100),
      units: z.array(z.string().regex(/^[A-Z][A-Z0-9]{0,9}$/)).min(1).max(50),
      tax: z.strictObject({
        regime: z.enum(['GST', 'VAT', 'NONE']),
        defaultRate: z.number().min(0).max(100),
        rates: z.array(z.number().min(0).max(100)).min(1),
      }),
      numbering: z.record(
        z.string().regex(/^[A-Z]{2,5}$/),
        z.strictObject({
          prefix: z.string().regex(/^[A-Za-z0-9-]{1,12}$/),
          restartPeriod: z.enum(['NONE', 'MONTHLY', 'YEARLY']).optional(),
          padWidth: z.number().int().min(1).max(12).optional(),
        }),
      ),
      paymentMethods: z.array(z.string().min(1)).max(20),
      /** Import field keys this industry usually needs, per domain (sample files). */
      importFormats: z.record(z.enum(['PRODUCTS', 'SUPPLIERS', 'CUSTOMERS', 'OPENING_STOCK', 'OPENING_BALANCES']), z.array(z.string())),
      /** Modules that must be enabled for the template to work. */
      requiredModules: z.array(z.string()),
    })
    .optional(),
});

export type BusinessTemplate = z.infer<typeof templateSchema>;

/** Template files, reviewed like code. A release that changes one does not touch existing tenants. */
export const TEMPLATE_FILES: readonly unknown[] = [retail, supermarket, grocery, electronics, fashion, pharmacy, wholesale, restaurant, manufacturing, guestHouse];

const templateRows = (template: BusinessTemplate): DraftRow[] =>
  Object.entries(template.configuration.modules).map(([moduleKey, mod]) => ({
    shopId: null,
    moduleKey,
    enabled: mod.enabled,
    config: mod.config ?? {},
  }));

/** Checks one template file against the schema and the module registry. Returns its problems. */
export function templateIssues(input: unknown): ConfigIssue[] {
  const parsed = templateSchema.safeParse(input);
  if (!parsed.success) return issuesOf('', parsed.error);
  if (parsed.data.compatibility.minConfigSchemaVersion > CONFIG_SNAPSHOT_SCHEMA_VERSION) {
    return [{ path: 'compatibility.minConfigSchemaVersion', message: 'Needs a newer config schema than this release' }];
  }
  const catalog = parsed.data.catalog;
  if (catalog) {
    const problems: ConfigIssue[] = [];
    const modules = parsed.data.configuration.modules;
    for (const key of catalog.requiredModules) {
      if (!(MODULE_KEYS as readonly string[]).includes(key)) problems.push({ path: `catalog.requiredModules`, message: `Unknown module "${key}"` });
      else if (modules[key] && !modules[key].enabled) problems.push({ path: `catalog.requiredModules`, message: `"${key}" is required but the template disables it` });
    }
    if (!catalog.tax.rates.includes(catalog.tax.defaultRate)) problems.push({ path: 'catalog.tax.defaultRate', message: 'The default rate must be one of the rates' });
    if (problems.length) return problems;
  }
  return compileSnapshot(templateRows(parsed.data), new Set(), 0).issues;
}

export const BUSINESS_TEMPLATES: readonly BusinessTemplate[] = TEMPLATE_FILES.map((file) => templateSchema.parse(file));

export function templateImport(template: BusinessTemplate): DraftImport {
  const modules = templateRows(template);
  assertCompiles(modules, []);
  return { mode: 'merge', modules, customFields: [] };
}
