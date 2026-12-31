import { api, unwrap } from './api';

export type AiPurpose = 'ASSISTANT' | 'SUPPORT' | 'WHATSAPP' | 'CRM';
export const PURPOSE_LABEL: Record<AiPurpose, string> = { ASSISTANT: 'Assistant (in-app)', WHATSAPP: 'WhatsApp assistant', SUPPORT: 'Support bot', CRM: 'CRM lead scoring' };
export const AI_RANGES = [7, 30, 90] as const;
export type AiRange = (typeof AI_RANGES)[number];

type Tokens = { inputTokens: number; outputTokens: number; cacheReadTokens: number; cacheWriteTokens: number };
type Latency = { avg: number | null; p50: number | null; p95: number | null; measured: number } | null;
type Quality = { turns: number; failed: number; timedOut: number; errorRate: number | null; timeoutRate: number | null; latencyMs: Latency };

export type BudgetScope = 'global' | 'assistant' | 'support';
export type Budget = { scope: BudgetScope; capMicros: number | null; spentMicros: number; percent: number | null; remainingMicros: number | null; source: 'platform' | 'env' | 'none' };
export type TenantCap = { companyId: string; companyName: string; capMicros: number; spentMicros: number; percent: number };

/** GET /platform/ai-usage: aggregates only. No message, prompt or reply is ever part of it. */
export type AiReport = {
  generatedAt: string;
  range: { from: string; to: string; days: number };
  costBasis: 'estimated';
  totals: { costMicros: number; calls: number; estimatedCalls: number; estimatedCostMicros: number; photosRead: number; photoCostMicros: number; cacheHitRate: number | null } & Tokens;
  quality: Quality & { failoverTurns: number; byPurpose: (Quality & { purpose: AiPurpose })[] };
  byPurpose: ({ purpose: AiPurpose; costMicros: number; calls: number } & Tokens)[];
  byModel: ({ model: string; costMicros: number; calls: number } & Tokens)[];
  byProvider: { provider: string; costMicros: number; calls: number }[];
  topCompanies: ({ companyId: string; companyName: string | null; companyCode: string | null; costMicros: number; calls: number } & Tokens)[];
  daily: { date: string; assistantMicros: number; supportMicros: number; byPurpose: Record<AiPurpose, number>; turns: number; failed: number; timedOut: number; avgLatencyMs: number | null }[];
  versions: { purpose: AiPurpose; promptVersion: string | null; model: string; costMicros: number; calls: number; turns: number; failed: number; errorRate: number | null }[];
  feedback: { promptVersion: string | null; model: string | null; up: number; down: number; total: number; positiveRate: number | null }[];
  unhandledNotes?: { kind: string; label: string; photos: number; companies: number }[];
  budgets: { month: string; timeZone: string; thresholds: number[]; scopes: Budget[]; tenants: TenantCap[] };
  controls: { assistantStopped: boolean; supportStopped: boolean; preferBackup: boolean };
  pricing: { version: string; checkedOn: string; rowsByPricingVersion: { pricingVersion: string | null; calls: number; costMicros: number }[] };
};

export type AiControls = {
  assistantStopped: boolean;
  supportStopped: boolean;
  globalBudgetCents: number | null;
  assistantBudgetCents: number | null;
  supportBudgetCents: number | null;
  reducedDailyRequests: number;
  preferBackup: boolean;
};

export type TenantAiMode = 'normal' | 'reduced' | 'paused';
export type TenantAiControl = { companyId: string; mode: TenantAiMode; monthlyCostCentsLimit: number | null; spentMicros: number | null; percent: number | null };
export type TenantOverride = TenantAiControl & { companyName: string | null; companyCode: string | null; updatedAt: string; updatedBy: string | null };

type Rate = { input: number; output: number; cacheWrite5m: number; cacheWrite1h: number; cacheRead: number };
export type ControlsView = {
  controls: AiControls;
  updatedAt: string | null;
  updatedBy: string | null;
  supportCap: { capMicros: number; source: 'platform' | 'env' };
  providers: {
    main: string;
    mainModel: string | null;
    backup: string | null;
    backupModel: string | null;
    backupActive: boolean;
    configured: boolean;
    circuit: { open: boolean; consecutiveFailures: number; totalFailures: number; totalSuccesses: number };
  };
  pricing: { version: string; checkedOn: string; models: { model: string; source: 'built_in' | 'override'; price: Rate & { over100k?: Rate } }[] };
  tenants: TenantOverride[];
};

export type Reasoned = { reason: string; requestId: string };

export type LearnedMode = 'off' | 'shadow' | 'enforce';
export type FreeAnswerControls = { enabled: boolean; learned: LearnedMode | null; sharing: boolean };
/** GET /platform/ai/free-answers/summary: counts only. */
export type FreeAnswerSummary = { free: number; paid: number; freePercent: number; estimatedSavedUsd: number; answers: { channel: string; tier: string; key: string; count: number }[] };
/** Only answers shared with every workspace come with their text. */
export type SharedAnswer = { id: string; question: string; answer: string; language: string; status: string; seen: number; hits: number; downVotes: number; createdAt: string };
export type AnswerCacheView = {
  controls: FreeAnswerControls;
  defaultLearned: string;
  stats: { companyEntries: number; served: number; compared: number; agreement: number | null };
  shared: SharedAnswer[];
};

const get = async <T>(url: string, params?: Record<string, unknown>) => unwrap<T>((await api.get(url, params ? { params } : undefined)).data);
const put = async <T>(url: string, body: unknown) => unwrap<T>((await api.put(url, body)).data);
const post = async <T>(url: string, body: unknown) => unwrap<T>((await api.post(url, body)).data);

export const aiApi = {
  freeAnswerSummary: (days: AiRange) => get<FreeAnswerSummary>('/platform/ai/free-answers/summary', { days }),
  answerCache: () => get<AnswerCacheView>('/platform/ai/answer-cache'),
  setFreeAnswerControls: (body: FreeAnswerControls & Reasoned) => put<{ controls: FreeAnswerControls }>('/platform/ai/free-answers/controls', body),
  retireAnswer: (id: string, body: Reasoned) => post<{ id: string; status: string }>(`/platform/ai/answer-cache/${id}/retire`, body),
  report: (days: AiRange) => get<AiReport>('/platform/ai-usage', { days }),
  controls: () => get<ControlsView>('/platform/ai/controls'),
  setControls: (controls: AiControls & Reasoned) => put<{ controls: AiControls; replayed: boolean }>('/platform/ai/controls', controls),
  tenant: (companyId: string) => get<TenantAiControl>(`/platform/ai/tenants/${companyId}`),
  setTenant: (companyId: string, body: { mode: TenantAiMode; monthlyCostCentsLimit: number | null } & Reasoned) =>
    put<TenantAiControl & { replayed: boolean }>(`/platform/ai/tenants/${companyId}`, body),
};

export const TENANT_MODE_LABEL: Record<TenantAiMode, string> = { normal: 'Normal', reduced: 'Reduced service', paused: 'Off' };

/** "12.5%" or a dash when there is nothing to measure. */
export const pct = (n: number | null | undefined) => (n === null || n === undefined ? '—' : `${n.toLocaleString('en-US', { maximumFractionDigits: 1 })}%`);
/** "1.2 s" or "850 ms". */
export const ms = (n: number | null | undefined) => (n === null || n === undefined ? '—' : n >= 1000 ? `${(n / 1000).toFixed(1)} s` : `${Math.round(n)} ms`);
/** Compact token counts: 1.2M, 45.3K. */
export const compact = (n: number) => n.toLocaleString('en-US', { notation: 'compact', maximumFractionDigits: 1 });
/** Dollars typed by an admin, as whole cents; '' means none. Returns undefined for anything that is not an amount. */
export function dollarsToCents(text: string): number | null | undefined {
  const t = text.trim();
  if (t === '') return null;
  if (!/^\d+(\.\d{1,2})?$/.test(t)) return undefined;
  const cents = Math.round(Number(t) * 100);
  return cents <= 100_000_000 ? cents : undefined;
}
export const centsToDollars = (cents: number | null) => (cents === null ? '' : (cents / 100).toFixed(2).replace(/\.00$/, ''));
