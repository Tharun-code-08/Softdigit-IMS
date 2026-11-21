import { api as apiClient } from './client';

// ── Types ─────────────────────────────────────────────────────────────────────
export interface DeliveryFunnel {
  byState: Record<string, number>;
  total: number;
}
export interface EngagementSummary {
  sent: number;
  read: number;
  replied: number;
  paid: number;
  readRate: number;
  replyRate: number;
  conversionRate: number;
}
export interface ChannelBreakdown {
  channel: string;
  count: number;
}
export interface PortfolioForecast {
  invoices: number;
  expectedRecovery: number;
  totalOutstanding: number;
  recoveryRate: number;
}
export interface InvoiceScore {
  paymentLikelihood: number;
  churnRisk: number;
  nextBestAction: { action: string; rationale: string };
}
export interface OptimizerRec {
  key: string;
  channel: string;
  conversionRate: number;
  sampleSize: number;
  recommendation: string;
  note: string;
}
export interface AssistantAction {
  id: string;
  kind: string;
  scope: string;
  refId: string;
  content: string;
  rationale: string | null;
  status: string;
  createdAt: string;
}
export type WorkflowNodeKind = 'ENTRY' | 'ACTION' | 'CONDITION' | 'WAIT' | 'ESCALATE' | 'TERMINAL';
export interface WorkflowNodeDef {
  key: string;
  kind: WorkflowNodeKind;
  label?: string;
  action?: { type: string; channel?: string; tone?: string; params?: Record<string, unknown> };
  condition?: { type: string; params?: Record<string, unknown> };
  waitHours?: number;
  escalateTo?: string;
  terminalReason?: string;
}
export interface WorkflowEdgeDef {
  from: string;
  to: string;
  when?: boolean;
  label?: string;
}
export interface WorkflowGraphDef {
  key: string;
  name: string;
  trigger?: { type: string; version?: number; params?: Record<string, unknown> };
  nodes: WorkflowNodeDef[];
  edges: WorkflowEdgeDef[];
}
export interface PublishedWorkflow {
  graphId: string;
  version: number;
  workflow: {
    key: string;
    name: string;
    entryKey: string;
    nodes: Record<string, WorkflowNodeDef>;
    /** Outgoing edges of each node, as the compiler stored them. */
    adjacency: Record<string, WorkflowEdgeDef[]>;
  };
}
export interface SimulatedStep {
  day: number;
  at: string;
  kind: string;
  nodeKey: string;
  detail: string;
}
export interface CatalogParam {
  type: 'string' | 'number' | 'boolean' | 'object';
  required?: boolean;
  description: string;
}
export interface WorkflowCatalog {
  actions: Array<{ type: string; executable?: boolean; version: number; description: string; params: Record<string, CatalogParam>; strict: boolean }>;
  conditions: Array<{ type: string; version: number; description: string; params: Record<string, CatalogParam>; strict: boolean }>;
  triggers: Array<{ type: string; executable: boolean; version: number; description: string; params: Record<string, unknown>; strict: boolean; workflowKey: string | null }>;
}
export interface WorkflowValidation { valid: boolean; errors: Array<{ code: string; message: string; nodeKey?: string }>; compiled: unknown }

/**
 * The API wraps every body as { success, data, meta }. Read `data` from the
 * envelope even when it is null: falling back to the whole body, as `data ?? body`
 * did, handed callers the envelope for a null result (no workflow of the
 * company's own yet), and the Workflow tab crashed reading it.
 */
const unwrap = <T>(res: { data?: unknown }): T => {
  const body = res.data;
  return (typeof body === 'object' && body !== null && 'success' in body && 'data' in body ? (body as { data: T }).data : body) as T;
};

// ── Analytics (§12) ──────────────────────────────────────────────────────────
export const getDeliveryFunnel = async () =>
  unwrap<DeliveryFunnel>(await apiClient.get('/workflow-engine/analytics/delivery-funnel'));
export const getEngagement = async () =>
  unwrap<EngagementSummary>(await apiClient.get('/workflow-engine/analytics/engagement'));
export const getChannels = async () =>
  unwrap<ChannelBreakdown[]>(await apiClient.get('/workflow-engine/analytics/channels'));
export const getAiAccuracy = async () =>
  unwrap<{ evaluated: number; correct: number; accuracy: number }>(
    await apiClient.get('/workflow-engine/analytics/ai-accuracy'),
  );

// ── Predictive (Phase 6) ───────────────────────────────────────────────────────
export const getPortfolioForecast = async () =>
  unwrap<PortfolioForecast>(await apiClient.get('/workflow-engine/predictive/portfolio'));
export const getInvoiceScore = async (invoiceId: string) =>
  unwrap<InvoiceScore | null>(await apiClient.get(`/workflow-engine/predictive/invoice/${invoiceId}`));

// ── Optimizer (Phase 4) ────────────────────────────────────────────────────────
export const getOptimizerRecs = async () =>
  unwrap<OptimizerRec[]>(await apiClient.get('/workflow-engine/optimizer/recommendations'));

// ── Assistant (Phase 7) ────────────────────────────────────────────────────────
export const listAssistantActions = async (status?: string) =>
  unwrap<AssistantAction[]>(
    await apiClient.get('/workflow-engine/assistant/actions', { params: status ? { status } : {} }),
  );
export const proposeDraft = async (invoiceId: string, tone: string) =>
  unwrap<AssistantAction>(await apiClient.post('/workflow-engine/assistant/draft', { invoiceId, tone }));
export const approveAction = async (id: string) =>
  unwrap<AssistantAction>(await apiClient.post(`/workflow-engine/assistant/actions/${id}/approve`, {}));
export const rejectAction = async (id: string) =>
  unwrap<AssistantAction>(await apiClient.post(`/workflow-engine/assistant/actions/${id}/reject`, {}));

// ── Workflows (§6) + Simulation (§10) ──────────────────────────────────────────
export const getPublishedWorkflow = async (key: string) =>
  unwrap<PublishedWorkflow | null>(await apiClient.get(`/workflow-engine/workflows/${key}`));
export const publishWorkflow = async (key: string, def: WorkflowGraphDef) =>
  unwrap<PublishedWorkflow>(await apiClient.post(`/workflow-engine/workflows/${key}/publish`, def));
export const getWorkflowCatalog = async () => unwrap<WorkflowCatalog>(await apiClient.get('/workflow-engine/workflow-catalog'));
export const validateWorkflow = async (key: string, def: WorkflowGraphDef) => unwrap<WorkflowValidation>(await apiClient.post(`/workflow-engine/workflows/${key}/validate`, def));
export const listWorkflowVersions = async (key: string) => unwrap<{ graphId: string; key: string; name: string; latestVersion: number; versions: Array<{ id: string; version: number; status: string; publishedAt: string | null; createdAt: string }> } | null>(await apiClient.get(`/workflow-engine/workflows/${key}/versions`));
export const debugWorkflow = async (entityType: string, entityId: string) => unwrap<Array<{ id: string; kind: string; nodeKey: string | null; channel: string | null; occurredAt: string; detail: Record<string, unknown> }>>(await apiClient.get(`/workflow-engine/debug/${entityType}/${entityId}`));
/** Dry-run the published workflow, or `graph` (an unpublished draft) when given. Nothing is sent. */
export const simulate = async (body: { workflowKey?: string; paidOnDay?: number; repliedOnDay?: number; graph?: WorkflowGraphDef }) =>
  unwrap<SimulatedStep[]>(await apiClient.post('/workflow-engine/simulate', body));

// ── Feature flags (§10) ────────────────────────────────────────────────────────
export interface FeatureFlagState {
  feature: string;
  enabled: boolean;
  source: 'override' | 'env' | 'default';
  /** False for dark-launched flags, which only the platform team switches. */
  tenantWritable: boolean;
}
export const listFeatures = async () =>
  unwrap<FeatureFlagState[]>(await apiClient.get('/workflow-engine/features'));
export const setFeature = async (feature: string, enabled: boolean) =>
  apiClient.post(`/workflow-engine/features/${feature}`, { enabled });

// ── Policies (§7) ──────────────────────────────────────────────────────────────
export interface Policy {
  id: string;
  name: string;
  scope: string;
  enabled: boolean;
  priority: number;
  condition: unknown;
  action: unknown;
}
export interface PolicyInput {
  name: string;
  scope?: string;
  enabled?: boolean;
  priority?: number;
  condition: unknown;
  action: unknown;
}
export interface PolicyVocabulary {
  scopes: Array<{ scope: string; facts: Array<{ name: string; type: string; values?: string[]; description: string }> }>;
  comparators: string[];
  groups: string[];
  actions: Array<{ name: string; type: string; values?: string[]; description: string }>;
  limits: { depth: number; branches: number; inValues: number };
}
export interface PolicyConflictResult { conflicts: Array<{ ruleIds: string[]; priority: number; explanation: string }>; precedence: string }
export interface PolicySimulation { scope: string; facts: Record<string, unknown>; decision: { matched: string[]; action: Record<string, unknown> }; evaluatedRuleIds: string[] }
export const listPolicies = async () => unwrap<Policy[]>(await apiClient.get('/workflow-engine/policies'));
export const getPolicyVocabulary = async () => unwrap<PolicyVocabulary>(await apiClient.get('/workflow-engine/policy-vocabulary'));
export const getPolicyConflicts = async (scope?: string) => unwrap<PolicyConflictResult>(await apiClient.get('/workflow-engine/policies/conflicts', { params: scope ? { scope } : {} }));
export const simulatePolicy = async (body: { scope: string; facts: Record<string, unknown> }) => unwrap<PolicySimulation>(await apiClient.post('/workflow-engine/policies/simulate', body));
export const createPolicy = async (body: PolicyInput) =>
  unwrap<Policy>(await apiClient.post('/workflow-engine/policies', body));
export const updatePolicy = async (id: string, body: Partial<PolicyInput>) =>
  unwrap<Policy>(await apiClient.patch(`/workflow-engine/policies/${id}`, body));
export const deletePolicy = async (id: string) => apiClient.delete(`/workflow-engine/policies/${id}`);
