import { api, unwrap } from './api';

export type WorkflowCatalogItem = { type: string; version?: number; params?: unknown; kind?: string; description?: string };
export type WorkflowGraph = { key: string; name: string; nodes: unknown[]; edges: unknown[]; trigger?: unknown };
export type WorkflowRow = { id: string; key: string; name: string; enabled: boolean; isSystem: boolean; latestVersion: number; document: WorkflowGraph | null };
export type PolicyVocabulary = {
  scopes: { scope: string; facts: { name: string; type: string; values?: string[]; description?: string }[] }[];
  comparators: string[];
  actions: { name: string; type: string; values?: string[]; description?: string }[];
};
export type PolicyRow = { id: string; name: string; scope: string; enabled: boolean; priority: number; condition: Record<string, unknown>; action: Record<string, unknown> };
export type FeatureFlag = { feature: string; enabled: boolean; source: string; tenantWritable: boolean };

const tenant = (id: string) => `/platform/tenants/${encodeURIComponent(id)}`;
export const workflowAdminApi = {
  async catalog(companyId: string) {
    const [actions, conditions, triggers] = await Promise.all([
      api.get(`${tenant(companyId)}/workflows/actions`),
      api.get(`${tenant(companyId)}/workflows/conditions`),
      api.get(`${tenant(companyId)}/workflows/triggers`),
    ]);
    return { actions: unwrap<WorkflowCatalogItem[]>(actions.data), conditions: unwrap<WorkflowCatalogItem[]>(conditions.data), triggers: unwrap<WorkflowCatalogItem[]>(triggers.data) };
  },
  async list(companyId: string) { return unwrap<WorkflowRow[]>((await api.get(`${tenant(companyId)}/workflows`)).data); },
  async create(companyId: string, body: WorkflowGraph) { return unwrap<WorkflowRow>((await api.post(`${tenant(companyId)}/workflows`, body)).data); },
  async update(companyId: string, id: string, body: WorkflowGraph) { return unwrap<WorkflowRow>((await api.put(`${tenant(companyId)}/workflows/${encodeURIComponent(id)}`, body)).data); },
  async enable(companyId: string, id: string) { return unwrap<WorkflowRow>((await api.post(`${tenant(companyId)}/workflows/${id}/enable`)).data); },
};

export const policyAdminApi = {
  async vocabulary() { return unwrap<PolicyVocabulary>((await api.get('/platform/policy-vocabulary')).data); },
  async list(companyId: string) { return unwrap<PolicyRow[]>((await api.get(`${tenant(companyId)}/policies`)).data); },
  async create(companyId: string, body: Partial<PolicyRow>) { return unwrap<PolicyRow>((await api.post(`${tenant(companyId)}/policies`, body)).data); },
  async reorder(companyId: string, ids: string[]) { return unwrap<PolicyRow[]>((await api.put(`${tenant(companyId)}/policies/order`, { ids })).data); },
};

export const featureFlagAdminApi = {
  async list(companyId: string) { return unwrap<FeatureFlag[]>((await api.get(`${tenant(companyId)}/features`)).data); },
  async set(companyId: string, feature: string, enabled: boolean, reason: string, requestId: string) {
    return unwrap<FeatureFlag & { replayed: boolean }>((await api.put(`${tenant(companyId)}/features/${encodeURIComponent(feature)}`, { enabled, reason, requestId })).data);
  },
};

