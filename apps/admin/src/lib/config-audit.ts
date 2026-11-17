import type { ConfigChange } from './platform-api';

/** One row of a tenant's config audit trail, as `GET /platform/tenants/:id/audit?type=config` returns it. */
export type ConfigAuditEntry = {
  id: string;
  action: string;
  entityType: string;
  entityId: string;
  userId: string | null;
  oldValues: unknown;
  newValues: unknown;
  ipAddress: string | null;
  createdAt: string;
};

export type ConfigAuditPage = {
  items: ConfigAuditEntry[];
  meta: { nextCursor: string | null; limit: number; hasMore: boolean };
};

/** Keys every platform audit row adds to `newValues`; they describe the row, not the change. */
const AUDIT_METADATA = new Set(['platformAction', 'adminEmail', 'recordCode']);

/** Deeper than any config value nests; anything below is compared as one value. */
const MAX_DEPTH = 8;

const ACTION_LABELS: Record<string, string> = {
  platform_config_draft_set: 'Draft changed',
  platform_config_draft_reset: 'Draft reset',
  platform_config_publish: 'Published',
  platform_config_rollback: 'Rolled back',
  platform_config_export: 'Exported',
  platform_config_import: 'Imported into drafts',
  platform_feature_flag_set: 'Feature flag changed',
  platform_custom_field_set: 'Custom field changed',
  platform_workflow_set: 'Workflow changed',
  platform_policy_set: 'Policy changed',
};

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const record = (value: unknown): Record<string, unknown> => (isRecord(value) ? value : {});

export function platformAction(entry: ConfigAuditEntry): string | null {
  const action = record(entry.newValues).platformAction;
  return typeof action === 'string' ? action : null;
}

export function actionLabel(action: string | null): string {
  if (!action) return 'Change';
  return ACTION_LABELS[action] ?? action;
}

export function adminEmail(entry: ConfigAuditEntry): string | null {
  const email = record(entry.newValues).adminEmail;
  return typeof email === 'string' ? email : null;
}

export function recordCode(entry: ConfigAuditEntry): string | null {
  const code = record(entry.newValues).recordCode;
  return typeof code === 'string' ? code : null;
}

/**
 * The state before and after the change. Services store these in two shapes:
 * `{ value }` in oldValues with `after` in newValues (drafts, publish, custom
 * fields, workflows), or their own keys on both sides (feature flags, policies).
 */
export function auditBeforeAfter(entry: ConfigAuditEntry): { before: unknown; after: unknown } {
  const old = entry.oldValues;
  const before = isRecord(old) && Object.keys(old).length === 1 && 'value' in old ? old.value : (old ?? null);
  const next = record(entry.newValues);
  const after =
    'after' in next ? next.after : Object.fromEntries(Object.entries(next).filter(([key]) => !AUDIT_METADATA.has(key)));
  return { before, after };
}

/** For a publish or rollback, the versions it moved between, so the full config diff can be fetched. */
export function versionRange(entry: ConfigAuditEntry): { from: number; to: number } | null {
  const action = platformAction(entry);
  if (action !== 'platform_config_publish' && action !== 'platform_config_rollback') return null;
  const { before, after } = auditBeforeAfter(entry);
  const from = record(before).version;
  const to = record(after).version;
  return Number.isInteger(from) && Number.isInteger(to) ? { from: from as number, to: to as number } : null;
}

/** Leaf values by dotted path. Arrays, primitives and empty objects are leaves. */
function flatten(value: unknown, path: string, depth: number, out: Map<string, unknown>): void {
  if (isRecord(value) && Object.keys(value).length > 0 && depth < MAX_DEPTH) {
    for (const [key, child] of Object.entries(value)) flatten(child, path ? `${path}.${key}` : key, depth + 1, out);
    return;
  }
  out.set(path || '(value)', value);
}

function leaves(value: unknown): Map<string, unknown> {
  const out = new Map<string, unknown>();
  // Nothing on one side (a create, or a delete) contributes no settings.
  if (value === null || value === undefined) return out;
  if (isRecord(value) && Object.keys(value).length === 0) return out;
  flatten(value, '', 0, out);
  return out;
}

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/** Each setting that differs, by path, in the shape DiffTable shows. A setting missing on one side is `undefined` there. */
export function structuralDiff(before: unknown, after: unknown): ConfigChange[] {
  const b = leaves(before);
  const a = leaves(after);
  const paths = [...new Set([...b.keys(), ...a.keys()])].sort();
  return paths
    .filter((path) => !(b.has(path) && a.has(path) && same(b.get(path), a.get(path))))
    .map((path) => ({ path, before: b.get(path), after: a.get(path) }));
}
