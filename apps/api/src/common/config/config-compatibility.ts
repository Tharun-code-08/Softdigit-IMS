import { Prisma } from '@prisma/client';
import type { Contract } from '../workflow-engine/plugins/contract';
import { validateParams } from '../workflow-engine/plugins/contract';
import { templateIssues } from '../workflow-engine/plugins/payload-template';
import { mailParamIssues } from '../integrations/smtp/mail-params';
import { SMTP_SEND_ACTION } from '../integrations/smtp/smtp-client';
import { ConfigIssue, PublishedSnapshot, ShopModuleOverride, dependencyIssues } from './config-snapshot';
import { customFieldIssues } from './custom-fields';
import { MODULE_KEYS, MODULE_REGISTRY, ModuleKey, ModuleSettings, isModuleKey } from './module-registry';
import { SNAPSHOT_POLICY, SnapshotIncompatibleError, SnapshotPolicy, schemaProblem, upgradeSnapshot } from './snapshot-migrations';

/**
 * Configuration compatibility (E24 #202): whether what tenants have stored can be
 * used by this release, as-is or with changes, and what to do when it cannot.
 *
 * - compatible: current schema, every stored value valid here.
 * - migrated: an older schema, upgraded in memory with nothing lost.
 * - degraded: readable, but some stored values no longer fit this release (a
 *   field renamed, a setting removed, a module that can no longer be disabled);
 *   those values are replaced as listed and the rest is kept.
 * - incompatible: cannot be read at all (written by a newer release, older than
 *   this release supports, or malformed).
 */
export type CompatibilityStatus = 'compatible' | 'migrated' | 'degraded' | 'incompatible';

export type CompatibilityReport = {
  status: CompatibilityStatus;
  schemaVersion: number | null;
  /** Values that no longer fit and what replaced them; any issue makes the status degraded. */
  issues: ConfigIssue[];
  /** Expected differences that change nothing a tenant set (a module added since, one removed). */
  notes: string[];
  remediation: string | null;
};

const isPlainObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const SETTINGS_KEYS = new Set(['mandatoryFields', 'hiddenFields', 'label']);

/**
 * One module's stored settings, made valid for this release. Entries that no
 * longer fit are dropped one by one (a renamed field leaves the rest of the list
 * intact); a missing setting takes its default.
 */
export function reconcileModuleSettings(key: ModuleKey, stored: unknown, path: string): { config: ModuleSettings; issues: ConfigIssue[] } {
  const mod = MODULE_REGISTRY[key];
  const defaults = (): ModuleSettings => ({ mandatoryFields: [...mod.defaults.mandatoryFields], hiddenFields: [...mod.defaults.hiddenFields] });
  if (!isPlainObject(stored)) return { config: defaults(), issues: [{ path, message: 'Not a settings object; this release uses the defaults' }] };

  const issues: ConfigIssue[] = [];
  for (const k of Object.keys(stored)) {
    if (!SETTINGS_KEYS.has(k)) issues.push({ path: `${path}.${k}`, message: 'Not a setting in this release; ignored' });
  }
  const allowed = new Set(mod.customizableFields);
  const locked = new Set(mod.lockedMandatoryFields);
  const list = (name: 'mandatoryFields' | 'hiddenFields'): string[] => {
    const value = stored[name];
    if (value === undefined) return [...mod.defaults[name]];
    if (!Array.isArray(value)) {
      issues.push({ path: `${path}.${name}`, message: 'Not a list; this release uses the default' });
      return [...mod.defaults[name]];
    }
    const out: string[] = [];
    for (const item of value) {
      if (typeof item === 'string' && allowed.has(item)) {
        if (!out.includes(item)) out.push(item);
      } else if (typeof item === 'string' && locked.has(item)) {
        // Always mandatory in this release: listing it as mandatory changes nothing; hiding it is not allowed.
        if (name === 'hiddenFields') issues.push({ path: `${path}.hiddenFields`, message: `"${item}" is mandatory and cannot be hidden; it is shown` });
      } else {
        issues.push({ path: `${path}.${name}`, message: `"${String(item)}" is not a customizable field in this release; dropped` });
      }
    }
    return out;
  };
  const mandatoryFields = list('mandatoryFields');
  const hiddenFields = list('hiddenFields').filter((field) => {
    if (!mandatoryFields.includes(field)) return true;
    issues.push({ path: `${path}.hiddenFields`, message: `"${field}" is mandatory and cannot be hidden; it is shown` });
    return false;
  });
  const config: ModuleSettings = { mandatoryFields, hiddenFields };
  if (stored.label !== undefined) {
    const label = typeof stored.label === 'string' ? stored.label.trim() : '';
    if (label.length >= 1 && label.length <= 40) config.label = label;
    else issues.push({ path: `${path}.label`, message: 'Not a valid label in this release; the standard name is used' });
  }
  // Any rule the steps above do not know about still holds: fall back to the defaults.
  const parsed = mod.configSchema.safeParse(config);
  if (!parsed.success) {
    issues.push({ path, message: `${parsed.error.issues[0]?.message ?? 'Invalid settings'}; this release uses the defaults` });
    return { config: defaults(), issues };
  }
  return { config: parsed.data, issues };
}

/**
 * A snapshot (already at the current schema) made valid for this release's module
 * registry. A snapshot compiled by this release comes back unchanged.
 */
export function reconcileSnapshot(snapshot: PublishedSnapshot): { snapshot: PublishedSnapshot; issues: ConfigIssue[]; notes: string[] } {
  const issues: ConfigIssue[] = [];
  const notes: string[] = [];
  const stored = snapshot.company as Record<string, unknown>;

  const company = {} as PublishedSnapshot['company'];
  for (const key of MODULE_KEYS) {
    const mod = MODULE_REGISTRY[key];
    const path = `modules.${key}`;
    const entry = stored[key];
    if (entry === undefined) {
      notes.push(`${path}: not in this version (added by a later release); its defaults apply`);
      company[key] = { enabled: mod.defaultEnabled, config: { mandatoryFields: [...mod.defaults.mandatoryFields], hiddenFields: [...mod.defaults.hiddenFields] } };
      continue;
    }
    if (!isPlainObject(entry)) {
      issues.push({ path, message: 'Not a module setting; this release uses the defaults' });
      company[key] = { enabled: mod.defaultEnabled, config: reconcileModuleSettings(key, {}, `${path}.config`).config };
      continue;
    }
    let enabled = mod.defaultEnabled;
    if (typeof entry.enabled === 'boolean') enabled = entry.enabled;
    else issues.push({ path: `${path}.enabled`, message: 'Not true or false; this release uses the default' });
    if (mod.alwaysEnabled && !enabled) {
      issues.push({ path: `${path}.enabled`, message: `${mod.label} can no longer be disabled; it is on` });
      enabled = true;
    }
    const settings = reconcileModuleSettings(key, entry.config, `${path}.config`);
    issues.push(...settings.issues);
    company[key] = { enabled, config: settings.config };
  }
  for (const key of Object.keys(stored)) {
    if (!isModuleKey(key)) notes.push(`modules.${key}: not a module in this release; ignored`);
  }
  const companyDependencyIssues = dependencyIssues('modules', (key) => company[key].enabled);
  issues.push(...companyDependencyIssues.map((i) => ({ ...i, message: `${i.message}; it stays unavailable until that is enabled` })));
  // Shop-level dependency issues only for what a shop's own overrides cause, not the company's again.
  const companyBlocked = new Set(companyDependencyIssues.map((i) => i.path.split('.')[1]));

  const shops: PublishedSnapshot['shops'] = {};
  for (const [shopId, overrides] of Object.entries(isPlainObject(snapshot.shops) ? snapshot.shops : {})) {
    if (!isPlainObject(overrides)) {
      issues.push({ path: `shops.${shopId}`, message: 'Not a set of shop overrides; ignored' });
      continue;
    }
    const kept: Partial<Record<ModuleKey, ShopModuleOverride>> = {};
    for (const [key, override] of Object.entries(overrides)) {
      const path = `shops.${shopId}.${key}`;
      if (!isModuleKey(key)) {
        notes.push(`${path}: not a module in this release; ignored`);
        continue;
      }
      if (!isPlainObject(override)) {
        issues.push({ path, message: 'Not a shop override; ignored' });
        continue;
      }
      const mod = MODULE_REGISTRY[key];
      const allowed = new Set<string>(mod.shopOverridable);
      const fields: Record<string, unknown> = {};
      for (const [field, value] of Object.entries(isPlainObject(override.config) ? override.config : {})) {
        if (allowed.has(field)) fields[field] = value;
        else issues.push({ path: `${path}.config.${field}`, message: 'Cannot be set per shop in this release; ignored' });
      }
      if (Object.keys(fields).length) {
        // The override must still be valid on top of the company settings.
        const merged = reconcileModuleSettings(key, { ...company[key].config, ...fields }, `${path}.config`);
        if (merged.issues.length) {
          issues.push(...merged.issues);
          for (const field of Object.keys(fields)) {
            const value = (merged.config as Record<string, unknown>)[field];
            if (value === undefined) delete fields[field];
            else fields[field] = value;
          }
        }
      }
      let enabled: boolean | undefined;
      if (override.enabled !== undefined) {
        if (typeof override.enabled !== 'boolean') issues.push({ path: `${path}.enabled`, message: 'Not true or false; ignored' });
        else if (mod.alwaysEnabled && !override.enabled) issues.push({ path: `${path}.enabled`, message: `${mod.label} can no longer be disabled; it is on` });
        else enabled = override.enabled;
      }
      if (enabled !== undefined || Object.keys(fields).length) {
        kept[key] = { ...(enabled === undefined ? {} : { enabled }), config: fields as Partial<ModuleSettings> };
      }
    }
    if (Object.keys(kept).length) {
      shops[shopId] = kept;
      issues.push(
        ...dependencyIssues(`shops.${shopId}`, (key) => kept[key]?.enabled ?? company[key].enabled)
          .filter((i) => !companyBlocked.has(i.path.split('.')[2]))
          .map((i) => ({ ...i, message: `${i.message}; it stays unavailable in this shop until that is enabled` })),
      );
    }
  }

  let customFields: PublishedSnapshot['customFields'];
  if (snapshot.customFields !== undefined) {
    customFields = {};
    for (const [moduleKey, fields] of Object.entries(isPlainObject(snapshot.customFields) ? snapshot.customFields : {})) {
      if (!isModuleKey(moduleKey)) {
        notes.push(`customFields.${moduleKey}: not a module in this release; ignored`);
        continue;
      }
      const keptFields = [];
      for (const field of Array.isArray(fields) ? fields : []) {
        const problems = customFieldIssues({ ...field, moduleKey });
        if (problems.length) {
          issues.push({
            path: `customFields.${moduleKey}.${String(field?.fieldKey)}`,
            message: `${problems[0].message}; the field is hidden (stored values are kept)`,
          });
        } else {
          keptFields.push(field);
        }
      }
      if (keptFields.length || Array.isArray(fields)) customFields[moduleKey] = keptFields;
    }
  }

  return {
    snapshot: { ...snapshot, company, shops, ...(customFields === undefined ? {} : { customFields }) },
    issues,
    notes,
  };
}

const DEGRADED_REMEDIATION =
  'Some stored values no longer fit this release and were replaced as listed. Publish a new version with corrected settings to make this permanent.';

/** Upgrade (schema) and reconcile (registry) a stored snapshot. Throws SnapshotIncompatibleError if it cannot be read. */
export function readSnapshot(raw: unknown, policy: SnapshotPolicy = SNAPSHOT_POLICY): { snapshot: PublishedSnapshot; report: CompatibilityReport } {
  const { snapshot, fromSchema } = upgradeSnapshot(raw, policy);
  const reconciled = reconcileSnapshot(snapshot);
  const status: CompatibilityStatus = reconciled.issues.length ? 'degraded' : fromSchema < policy.current ? 'migrated' : 'compatible';
  return {
    snapshot: reconciled.snapshot,
    report: {
      status,
      schemaVersion: fromSchema,
      issues: reconciled.issues,
      notes: reconciled.notes,
      remediation: status === 'degraded' ? DEGRADED_REMEDIATION : null,
    },
  };
}

/** The compatibility of a stored snapshot with this release. Never throws. */
export function checkSnapshot(raw: unknown, policy: SnapshotPolicy = SNAPSHOT_POLICY): CompatibilityReport {
  try {
    return readSnapshot(raw, policy).report;
  } catch (err) {
    if (!(err instanceof SnapshotIncompatibleError)) throw err;
    return { status: 'incompatible', schemaVersion: err.schemaVersion, issues: [], notes: [], remediation: err.message };
  }
}

/** What a workflow document is checked against: the actions and conditions this release has. */
export type PluginCatalog = {
  actions: { has(type: string): boolean; isExecutable(type: string): boolean; contractOf(type: string): Contract | undefined };
  conditions: { has(type: string): boolean; contractOf(type: string): Contract | undefined };
  /** When given, the trigger a stored workflow names is checked too (#190). */
  triggers?: { get(type: string): { executable: boolean; contract: Contract } | undefined };
};

/**
 * Whether a stored workflow version can run as written on this release. Threads
 * keep the version they started on, so a published version that uses an action
 * this release no longer has would skip that step for every running thread.
 */
export function checkWorkflowDocument(doc: unknown, catalog: PluginCatalog): CompatibilityReport {
  const nodes = isPlainObject(doc) && Array.isArray(doc.nodes) ? doc.nodes : null;
  if (!nodes) {
    return { status: 'incompatible', schemaVersion: null, issues: [], notes: [], remediation: 'The stored workflow is not a graph document. Publish a new version.' };
  }
  const issues: ConfigIssue[] = [];
  const notes: string[] = [];
  let missing = false;
  const trigger = isPlainObject(doc) && isPlainObject(doc.trigger) && typeof doc.trigger.type === 'string' ? doc.trigger : null;
  if (trigger && catalog.triggers) {
    const known = catalog.triggers.get(trigger.type as string);
    if (!known) {
      missing = true;
      issues.push({ path: 'trigger', message: `Trigger "${String(trigger.type)}" does not exist in this release; nothing starts this workflow` });
    } else {
      if (!known.executable) notes.push(`trigger: "${String(trigger.type)}" is not wired yet; nothing starts this workflow`);
      if (trigger.version !== undefined && trigger.version !== known.contract.version) {
        issues.push({ path: 'trigger.version', message: `Trigger "${String(trigger.type)}" is version ${known.contract.version} in this release; this workflow was written for version ${String(trigger.version)}` });
      }
      const params = isPlainObject(trigger.params) ? trigger.params : undefined;
      issues.push(...validateParams(known.contract, params, `Trigger "${String(trigger.type)}"`).map((i) => ({ path: `trigger.params.${i.param}`, message: i.message })));
    }
  }
  for (const node of nodes) {
    if (!isPlainObject(node)) continue;
    const key = String(node.key ?? '?');
    const action = isPlainObject(node.action) ? node.action : null;
    if (action && typeof action.type === 'string') {
      const path = `nodes.${key}.action`;
      if (!catalog.actions.has(action.type)) {
        missing = true;
        issues.push({ path, message: `Action "${action.type}" does not exist in this release; the step does nothing` });
      } else {
        if (!catalog.actions.isExecutable(action.type)) notes.push(`${path}: "${action.type}" is not implemented yet and does nothing`);
        const params = isPlainObject(action.params) ? action.params : undefined;
        issues.push(...validateParams(catalog.actions.contractOf(action.type)!, params, `Action "${action.type}"`).map((i) => ({ path: `${path}.params.${i.param}`, message: i.message })));
        // A body template naming a field this release does not have sends null for it.
        if (action.type === 'webhook' && params?.body !== undefined) {
          issues.push(...templateIssues(params.body).map((i) => ({ path: `${path}.params.body`, message: i.message })));
        }
        // An email whose subject or text names a field this release does not have sends it empty.
        if (action.type === SMTP_SEND_ACTION) {
          issues.push(...mailParamIssues(params).map((i) => ({ path: `${path}.params`, message: i.message })));
        }
      }
    }
    const condition = isPlainObject(node.condition) ? node.condition : null;
    if (condition && typeof condition.type === 'string') {
      const path = `nodes.${key}.condition`;
      if (!catalog.conditions.has(condition.type)) {
        missing = true;
        issues.push({ path, message: `Condition "${condition.type}" does not exist in this release; it evaluates to false` });
      } else {
        const params = isPlainObject(condition.params) ? condition.params : undefined;
        issues.push(...validateParams(catalog.conditions.contractOf(condition.type)!, params, `Condition "${condition.type}"`).map((i) => ({ path: `${path}.params.${i.param}`, message: i.message })));
      }
    }
  }
  const status: CompatibilityStatus = missing ? 'incompatible' : issues.length ? 'degraded' : 'compatible';
  return {
    status,
    schemaVersion: null,
    issues,
    notes,
    remediation:
      status === 'incompatible'
        ? 'Publish a new version of this workflow without the missing steps or trigger. Threads already running on this version keep it and skip them.'
        : status === 'degraded'
          ? "Publish a new version whose trigger version and parameters match each trigger's, action's and condition's contract."
          : null,
  };
}

/**
 * This release, as compatibility reports and published versions record it:
 * APP_VERSION, plus the short commit (APP_COMMIT_SHA, set by deploy.sh) when known.
 */
export function currentRelease(env: NodeJS.ProcessEnv = process.env): string | null {
  const version = env.APP_VERSION?.trim();
  const sha = env.APP_COMMIT_SHA?.trim().slice(0, 7);
  if (version && sha) return `${version}+${sha}`;
  return version || (sha ? `+${sha}` : null);
}

export function releaseInfo(policy: SnapshotPolicy = SNAPSHOT_POLICY) {
  return {
    appVersion: currentRelease(),
    configSchema: { writes: policy.current, readsFrom: policy.minSupported, readsTo: policy.current },
  };
}

type RawDb = { $queryRaw<T = unknown>(query: Prisma.Sql): PromiseLike<T> };

export type CompanyCompatibility = CompatibilityReport & {
  companyId: string;
  companyCode: string;
  companyName: string;
  version: number;
  appVersion: string | null;
};

export type WorkflowCompatibility = CompatibilityReport & {
  companyId: string | null;
  key: string;
  version: number;
  versionStatus: string;
  activeThreads: number;
};

const emptyCounts = (): Record<CompatibilityStatus, number> => ({ compatible: 0, migrated: 0, degraded: 0, incompatible: 0 });

/** States in which a dunning thread will still execute its pinned workflow version. */
const RUNNING_THREAD_STATES = ['ACTIVE', 'WAITING_APPROVAL'];
const THREAD_WORKFLOW_KEY = 'invoice-dunning';

/**
 * Every tenant's active config and every workflow version that runs or will run,
 * checked against this release. Lists only what needs attention (degraded or
 * incompatible); the summary counts everything. Needs system access: it reads
 * every company.
 */
export async function scanCompatibility(db: RawDb, catalog: PluginCatalog, policy: SnapshotPolicy = SNAPSHOT_POLICY) {
  const active = await db.$queryRaw<
    { company_id: string; company_code: string; company_name: string; version: number; schema_version: number; app_version: string | null; snapshot: unknown }[]
  >(Prisma.sql`
    SELECT DISTINCT ON (cv.company_id) cv.company_id, c.company_code, c.company_name, cv.version, cv.schema_version, cv.app_version, cv.snapshot
    FROM config_versions cv JOIN companies c ON c.id = cv.company_id
    ORDER BY cv.company_id, cv.version DESC
  `);
  const companies: CompanyCompatibility[] = [];
  const companyCounts = emptyCounts();
  for (const row of active) {
    const report = checkSnapshot(row.snapshot, policy);
    companyCounts[report.status] += 1;
    if (report.status === 'degraded' || report.status === 'incompatible') {
      companies.push({ ...report, companyId: row.company_id, companyCode: row.company_code, companyName: row.company_name, version: row.version, appVersion: row.app_version });
    }
  }

  // Every published version can be rolled back to or exported: count those this release cannot read.
  const bySchema = await db.$queryRaw<{ schema_version: number; versions: number }[]>(Prisma.sql`
    SELECT schema_version, count(*)::int AS versions FROM config_versions GROUP BY schema_version ORDER BY schema_version
  `);
  const historicalVersionsBySchema = Object.fromEntries(bySchema.map((r) => [String(r.schema_version), r.versions]));
  const unreadableVersions = bySchema.filter((r) => schemaProblem(r.schema_version, policy)).reduce((sum, r) => sum + r.versions, 0);

  // Published versions start new threads; pinned versions keep running ones.
  const versions = await db.$queryRaw<{ company_id: string | null; key: string; version: number; status: string; document: unknown }[]>(Prisma.sql`
    SELECT g.company_id, g.key, v.version, v.status, v.document
    FROM workflow_versions v JOIN workflow_graphs g ON g.id = v.graph_id
    WHERE v.status = 'PUBLISHED'
       OR (g.key = ${THREAD_WORKFLOW_KEY} AND EXISTS (
             SELECT 1 FROM followup_threads t
             WHERE t.workflow_version = v.version
               AND t.state IN (${Prisma.join(RUNNING_THREAD_STATES)})
               AND (t.company_id = g.company_id
                    OR (g.company_id IS NULL AND NOT EXISTS (
                          SELECT 1 FROM workflow_graphs own WHERE own.company_id = t.company_id AND own.key = g.key)))))
  `);
  const threads = await db.$queryRaw<{ company_id: string; workflow_version: number; threads: number }[]>(Prisma.sql`
    SELECT company_id, workflow_version, count(*)::int AS threads FROM followup_threads
    WHERE state IN (${Prisma.join(RUNNING_THREAD_STATES)})
    GROUP BY company_id, workflow_version
  `);
  const ownGraphs = new Set(
    (await db.$queryRaw<{ company_id: string }[]>(Prisma.sql`SELECT company_id FROM workflow_graphs WHERE company_id IS NOT NULL AND key = ${THREAD_WORKFLOW_KEY}`)).map((r) => r.company_id),
  );
  const pinned = (companyId: string | null, key: string, version: number) =>
    key !== THREAD_WORKFLOW_KEY
      ? 0
      : threads
          .filter((t) => t.workflow_version === version && (companyId ? t.company_id === companyId : !ownGraphs.has(t.company_id)))
          .reduce((sum, t) => sum + t.threads, 0);

  const workflows: WorkflowCompatibility[] = [];
  const workflowCounts = emptyCounts();
  for (const row of versions) {
    const report = checkWorkflowDocument(row.document, catalog);
    workflowCounts[report.status] += 1;
    if (report.status === 'degraded' || report.status === 'incompatible') {
      workflows.push({ ...report, companyId: row.company_id, key: row.key, version: row.version, versionStatus: row.status, activeThreads: pinned(row.company_id, row.key, row.version) });
    }
  }

  return {
    release: releaseInfo(policy),
    checkedAt: new Date().toISOString(),
    summary: {
      companies: companyCounts,
      workflows: workflowCounts,
      historicalVersionsBySchema,
      unreadableHistoricalVersions: unreadableVersions,
    },
    companies,
    workflows,
  };
}

export type CompatibilityScan = Awaited<ReturnType<typeof scanCompatibility>>;

/** True when something cannot be read or run on this release, so a deploy should stop. */
export function scanBlocksDeploy(scan: CompatibilityScan, strict = false): boolean {
  const { companies, workflows } = scan.summary;
  return companies.incompatible + workflows.incompatible > 0 || (strict && companies.degraded + workflows.degraded > 0);
}
