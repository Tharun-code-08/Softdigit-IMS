import { api } from '@/api/client';
import type { CustomField } from '@/lib/custom-fields';

/** Tenant extensions (#196): types and calls for `/settings/extensions` and `/extensions`. */

export type ExtensionStatus = 'INSTALLED' | 'ENABLED' | 'DISABLED' | 'UNINSTALLED';

export type ManifestIssue = { code: string; path: string; message: string };
export type ManifestWarning = { path: string; message: string };
export type CompatibilityCheck = {
  check: 'manifestSchema' | 'appVersion' | 'moduleRegistry' | 'configSchema' | 'capabilities' | 'requiredModules';
  status: 'ok' | 'failed' | 'unverified';
  required: string;
  current: string;
};

export type ValidationReport = {
  valid: boolean;
  operation: 'install' | 'upgrade' | 'rollback' | 'enable';
  extensionId: string | null;
  version: string | null;
  manifestHash: string | null;
  errors: ManifestIssue[];
  warnings: ManifestWarning[];
  compatibility: CompatibilityCheck[];
  summary: { entities: number; fields: number; screens: number; menus: number; permissions: number; workflows: number; requiredModules: string[] } | null;
  installed?: { status: ExtensionStatus; version: string | null } | null;
};

export type ExtensionSummary = {
  id: string;
  extensionId: string;
  name: string;
  publisher: string;
  description: string | null;
  version: string | null;
  status: ExtensionStatus;
  requiredModules: string[];
  compatibility: { status: 'compatible' | 'incompatible'; checks: CompatibilityCheck[]; issues: ManifestIssue[]; warnings: ManifestWarning[] } | null;
  installedAt: string;
  updatedAt: string;
  enabledAt: string | null;
  uninstalledAt: string | null;
};

export type ExtensionDetail = ExtensionSummary & {
  manifest: Record<string, unknown> | null;
  versions: { id: string; version: string; manifestHash: string; appVersion: string | null; createdAt: string; createdBy: string; active: boolean }[];
  registry: { kind: string; key: string }[];
  usage: Record<string, { records: number; fieldsInUse: string[]; statesInUse: string[] }>;
};

export type ExtensionAuditEvent = {
  id: string;
  extensionId: string;
  extensionVersion: string | null;
  operation: 'INSTALL' | 'ENABLE' | 'DISABLE' | 'UPGRADE' | 'ROLLBACK' | 'UNINSTALL';
  outcome: 'SUCCEEDED' | 'REJECTED';
  previousStatus: ExtensionStatus | null;
  newStatus: ExtensionStatus | null;
  actorId: string;
  actor: { id: string; name: string; email: string } | null;
  referenceVersion: string | null;
  validation: { errors?: ManifestIssue[]; warnings?: ManifestWarning[] } | null;
  detail: Record<string, unknown> | null;
  createdAt: string;
};

export type UninstallPreview = {
  extensionId: string;
  safe: boolean;
  blockers: { code: string; message: string; entity?: string; records?: number }[];
  releases: Record<string, number>;
  keeps: { versions: number; auditEvents: number };
};

export type ScreenAction = { key: string; label: string; action: string; target?: string; transition?: string };

export type ExtensionScreenDefinition = {
  extension: { id: string; name: string; version: string };
  screen: { key: string; type: 'list' | 'form' | 'detail'; title: string; description?: string; entity: string; columns?: string[]; fields?: string[]; actions: ScreenAction[] };
  entity: { key: string; label: string; pluralLabel: string; titleField: string; description: string | null };
  fields: (CustomField & { helpText: string | null })[];
  workflow: {
    key: string;
    label: string;
    initialState: string;
    states: { key: string; label: string; terminal?: boolean }[];
    transitions: { key: string; label: string; from: string[]; to: string }[];
  } | null;
  screens: { key: string; type: 'list' | 'form' | 'detail'; title: string }[];
  canWrite: boolean;
};

export type ExtensionRecord = {
  id: string;
  entity: string;
  title: string | null;
  data: Record<string, unknown>;
  state: string | null;
  stateLabel: string | null;
  revision: number;
  createdAt: string;
  updatedAt: string;
};

const data = <T>(res: { data: unknown }): T => {
  const body = res.data as { data?: unknown } | undefined;
  return (body && typeof body === 'object' && 'data' in body ? body.data : body) as T;
};

const BASE = '/settings/extensions';

export const extensionsApi = {
  list: async () => data<ExtensionSummary[]>(await api.get(BASE)),
  detail: async (extensionId: string) => data<ExtensionDetail>(await api.get(`${BASE}/${extensionId}`)),
  audit: async (extensionId?: string) =>
    data<ExtensionAuditEvent[]>(await api.get(extensionId ? `${BASE}/${extensionId}/audit` : `${BASE}/audit`, { params: { take: 100 } })),
  validate: async (manifest: unknown) => data<ValidationReport>(await api.post(`${BASE}/validate`, { manifest })),
  install: async (manifest: unknown) => data<ExtensionSummary>(await api.post(BASE, { manifest })),
  upgrade: async (extensionId: string, manifest: unknown) => data<ExtensionSummary>(await api.post(`${BASE}/${extensionId}/upgrade`, { manifest })),
  rollback: async (extensionId: string, version: string) => data<ExtensionSummary>(await api.post(`${BASE}/${extensionId}/rollback`, { version })),
  enable: async (extensionId: string) => data<ExtensionSummary>(await api.post(`${BASE}/${extensionId}/enable`)),
  disable: async (extensionId: string) => data<ExtensionSummary>(await api.post(`${BASE}/${extensionId}/disable`)),
  uninstallPreview: async (extensionId: string) => data<UninstallPreview>(await api.get(`${BASE}/${extensionId}/uninstall-preview`)),
  uninstall: async (extensionId: string) => data<ExtensionSummary>(await api.post(`${BASE}/${extensionId}/uninstall`)),
};

const records = (extensionId: string, entity: string) => `/extensions/${extensionId}/entities/${entity}/records`;

export const extensionRuntimeApi = {
  screen: async (extensionId: string, screenKey: string) => data<ExtensionScreenDefinition>(await api.get(`/extensions/${extensionId}/screens/${screenKey}`)),
  list: async (extensionId: string, entity: string, cursor?: string) =>
    data<{ items: ExtensionRecord[]; nextCursor: string | null }>(await api.get(records(extensionId, entity), { params: { take: 50, ...(cursor ? { cursor } : {}) } })),
  get: async (extensionId: string, entity: string, id: string) => data<ExtensionRecord>(await api.get(`${records(extensionId, entity)}/${id}`)),
  create: async (extensionId: string, entity: string, values: Record<string, unknown>) => data<ExtensionRecord>(await api.post(records(extensionId, entity), { data: values })),
  update: async (extensionId: string, entity: string, id: string, values: Record<string, unknown>, revision: number) =>
    data<ExtensionRecord>(await api.put(`${records(extensionId, entity)}/${id}`, { data: values, revision })),
  transition: async (extensionId: string, entity: string, id: string, transition: string, revision: number) =>
    data<ExtensionRecord>(await api.post(`${records(extensionId, entity)}/${id}/transitions`, { transition, revision })),
  remove: async (extensionId: string, entity: string, id: string, revision: number) =>
    data<{ id: string }>(await api.delete(`${records(extensionId, entity)}/${id}`, { params: { revision } })),
};

type ApiErrorBody = { error?: { code?: string; message?: string; details?: unknown } };

/** The manifest problems carried by a 422 `EXTENSION_INVALID` response, or null. */
export function extensionErrorDetails(err: unknown): { errors: ManifestIssue[]; compatibility: CompatibilityCheck[]; message: string } | null {
  const body = (err as { response?: { data?: ApiErrorBody } })?.response?.data;
  if (body?.error?.code !== 'EXTENSION_INVALID') return null;
  const details = (body.error.details ?? {}) as { errors?: ManifestIssue[]; compatibility?: CompatibilityCheck[] };
  return { errors: details.errors ?? [], compatibility: details.compatibility ?? [], message: body.error.message ?? 'The manifest is not valid' };
}

/** Per-field messages from a 422 `EXTENSION_RECORD_INVALID` response, or null. */
export function recordErrorsFromApi(err: unknown): Record<string, string> | null {
  const body = (err as { response?: { data?: ApiErrorBody } })?.response?.data;
  if (body?.error?.code !== 'EXTENSION_RECORD_INVALID' || !Array.isArray(body.error.details)) return null;
  const errors: Record<string, string> = {};
  for (const issue of body.error.details as { path?: string; message?: string }[]) {
    const key = issue.path?.replace(/^data\.?/, '');
    if (key && issue.message && !errors[key]) errors[key] = issue.message;
  }
  return errors;
}

/** Parses pasted or uploaded manifest text; the server validates everything else. */
export function parseManifestText(text: string): { manifest: unknown; error: null } | { manifest: null; error: string } {
  if (!text.trim()) return { manifest: null, error: 'Paste or upload a manifest' };
  try {
    return { manifest: JSON.parse(text) as unknown, error: null };
  } catch (err) {
    return { manifest: null, error: `Not valid JSON: ${(err as Error).message}` };
  }
}
