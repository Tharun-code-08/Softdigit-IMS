import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '@/api/client';
import { useAuthStore } from '@/store/authStore';
import { apiData } from '@/lib/api-data';
import { editIn, mergeIn, useOptimisticMutation } from '@/lib/optimistic';

export type OnboardingStep = 'business' | 'configuration' | 'template' | 'data' | 'verification';
export type TaskStatus = 'PENDING' | 'COMPLETED' | 'SKIPPED';

export type OnboardingTask = {
  key: string;
  label: string;
  description: string;
  step: OnboardingStep;
  mandatory: boolean;
  skippable: boolean;
  dependsOn: string[];
  importDomain?: string;
  path: string;
  status: TaskStatus;
  satisfied: boolean;
  blockedBy: string[];
  completedAt: string | null;
  completedByName: string | null;
  skippedAt: string | null;
  skippedByName: string | null;
  skipReason: string | null;
};

export type BusinessProfile = {
  businessName: string;
  industry: string;
  businessType: string;
  country: string;
  state: string;
  currency: string;
  timeZone: string;
  locale: string;
  address: { line1: string; line2?: string; city: string; postalCode: string };
  contact: { name: string; email: string; phone: string };
  financialYearStartMonth: number;
  tax: { regime: 'GST' | 'VAT' | 'NONE'; registrationNumber?: string; pan?: string; legalName?: string; pricesIncludeTax: boolean; defaultRate: number };
  operations: { costingMethod: 'AVERAGE' | 'FIFO'; allowNegativeStock?: false; units: string[]; paymentMethods: string[] };
};

export type OnboardingState = {
  status: 'IN_PROGRESS' | 'COMPLETED';
  currentStep: OnboardingStep;
  revision: number;
  completedAt: string | null;
  completedBy: string | null;
  progress: number;
  businessProfile: Partial<BusinessProfile> | null;
  profileComplete: boolean;
  canManage: boolean;
  tasks: OnboardingTask[];
};

export type ModuleState = {
  key: string;
  label: string;
  description: string;
  sidebarSection: string;
  /** The app the module belongs to (inventory, accounting, compliance, admin or shared). */
  app?: string;
  alsoInApps?: string[];
  alwaysEnabled: boolean;
  dependsOn: string[];
  planGate: string | null;
  planLocked: boolean;
  liveEnabled: boolean;
  draftEnabled: boolean;
  draft: { id: string; enabled: boolean | null; revision: number; updatedAt: string } | null;
};

export type ConfigChange = { path: string; before: unknown; after: unknown };
export type ConfigOverview = { activeVersion: number; modules: ModuleState[]; issues: { path: string; message: string }[]; changes: ConfigChange[]; hasUnpublishedChanges: boolean };

export type TemplateCatalog = {
  businessTypes: string[];
  categories: string[];
  units: string[];
  tax: { regime: string; defaultRate: number; rates: number[] };
  numbering: Record<string, { prefix: string; restartPeriod?: string; padWidth?: number }>;
  paymentMethods: string[];
  importFormats: Record<string, string[]>;
  requiredModules: string[];
};

export type TemplateSummary = {
  key: string;
  version: number;
  label: string;
  description: string;
  icon: string;
  industry: string;
  tags: string[];
  modules: Record<string, { enabled: boolean }>;
  supportedModules: { key: string; label: string }[];
  planLockedModules: string[];
  catalog: TemplateCatalog | null;
  installation: { id: string; version: number; status: 'DRAFTED' | 'PUBLISHED' | 'SUPERSEDED'; installedAt: string; publishedAt: string | null; upgradeAvailable: boolean } | null;
};

export type TemplatePreview = {
  template: { key: string; version: number; label: string; description: string; catalog: TemplateCatalog | null };
  baseVersion: number;
  conflicts: { moduleKey: string; label: string; current: { enabled: boolean | null }; template: { enabled: boolean } }[];
  changes: ConfigChange[];
  issues: { path: string; message: string }[];
  planLockedModules: string[];
  requiredModules: string[];
  numbering: { docType: string; label: string; current: string | null; template: string; restartPeriod: string; willApply: boolean; customized: boolean }[];
};

export type VerificationCheck = { key: string; label: string; status: 'pass' | 'fail' | 'warn'; detail: string };

const body = <T,>(res: { data: { data?: T } & T }) => apiData(res) as T;
const tenant = () => useAuthStore.getState().user?.companyId ?? 'anon';
const keys = {
  state: () => ['onboarding', tenant(), 'state'] as const,
  config: () => ['onboarding', tenant(), 'config'] as const,
  templates: () => ['onboarding', tenant(), 'templates'] as const,
  checks: () => ['onboarding', tenant(), 'checks'] as const,
};

export function useOnboarding(enabled = true) {
  return useQuery({ queryKey: keys.state(), queryFn: async () => body<OnboardingState>(await api.get('/onboarding')), enabled });
}

export function useTenantConfig() {
  return useQuery({ queryKey: keys.config(), queryFn: async () => body<ConfigOverview>(await api.get('/onboarding/config')) });
}

export function useTemplates() {
  return useQuery({ queryKey: keys.templates(), queryFn: async () => body<{ templatesAllowed: boolean; templates: TemplateSummary[] }>(await api.get('/onboarding/templates')) });
}

export function useTemplatePreview(key: string | null) {
  return useQuery({ queryKey: ['onboarding', tenant(), 'preview', key], queryFn: async () => body<TemplatePreview>(await api.get(`/onboarding/templates/${key}/preview`)), enabled: !!key });
}

export function useVerificationChecks(enabled = true) {
  return useQuery({ queryKey: keys.checks(), queryFn: async () => body<{ passed: boolean; checks: VerificationCheck[] }>(await api.get('/onboarding/verification')), enabled });
}

function useRefresh() {
  const qc = useQueryClient();
  return () => qc.invalidateQueries({ queryKey: ['onboarding', tenant()] });
}

const taskIn = (key: string, changes: Partial<OnboardingTask>) =>
  editIn<OnboardingState>(keys.state(), (state) => ({ ...state, tasks: state.tasks.map((task) => (task.key === key ? { ...task, ...changes } : task)) }));

export function useSaveProfile() {
  const refresh = useRefresh();
  return useMutation({ mutationFn: async (args: { profile: BusinessProfile; revision: number }) => body<OnboardingState>(await api.put('/onboarding/profile', args)), onSuccess: refresh });
}

export function useSetStep() {
  const refresh = useRefresh();
  return useOptimisticMutation({ mutationFn: async (step: OnboardingStep) => body(await api.put('/onboarding/step', { step })), optimistic: (currentStep) => mergeIn(keys.state(), { currentStep }), onSuccess: refresh });
}

export function useSkipTask() {
  const refresh = useRefresh();
  return useOptimisticMutation({ mutationFn: async (args: { key: string; reason: string }) => body<OnboardingState>(await api.post(`/onboarding/tasks/${args.key}/skip`, { reason: args.reason })), optimistic: ({ key, reason }) => taskIn(key, { status: 'SKIPPED', skipReason: reason }), onSuccess: refresh });
}

export function useUnskipTask() {
  const refresh = useRefresh();
  return useOptimisticMutation({ mutationFn: async (key: string) => body<OnboardingState>(await api.delete(`/onboarding/tasks/${key}/skip`)), optimistic: (key) => taskIn(key, { status: 'PENDING', skipReason: null }), errorMessage: 'Could not bring the task back', onSuccess: refresh });
}

export function useSetModule() {
  const refresh = useRefresh();
  return useOptimisticMutation({ mutationFn: async (args: { key: string; enabled: boolean | null; revision?: number }) => body(await api.put(`/onboarding/config/modules/${args.key}`, { enabled: args.enabled, revision: args.revision })), optimistic: ({ key, enabled }) =>
      editIn<ConfigOverview>(keys.config(), (config) => ({
        ...config,
        modules: config.modules.map((module) => (module.key === key ? { ...module, draftEnabled: enabled ?? module.liveEnabled } : module)),
      })), onSuccess: refresh });
}

export function usePublishConfig() {
  const qc = useQueryClient();
  const refresh = useRefresh();
  return useMutation({
    mutationFn: async (args: { expectedBaseVersion: number; note?: string; applyNumbering?: boolean }) => body<{ version: number; templatesPublished: string[]; numbering: { applied: string[]; kept: string[] } }>(await api.post('/onboarding/config/publish', args)),
    onSuccess: () => {
      refresh();
      // The app's own module config changes once published.
      qc.invalidateQueries({ queryKey: ['me-config'] });
    },
  });
}

export function useInstallTemplate() {
  const refresh = useRefresh();
  return useMutation({
    mutationFn: async (args: { key: string; templateVersion: number; expectedBaseVersion: number; confirmOverwrite?: boolean; reinstall?: boolean }) => {
      const { key, ...rest } = args;
      return body(await api.post(`/onboarding/templates/${key}/install`, rest));
    },
    onSuccess: refresh,
  });
}

export function useVerify() {
  const refresh = useRefresh();
  return useMutation({ mutationFn: async () => body<{ passed: boolean; checks: VerificationCheck[] }>(await api.post('/onboarding/verify')), onSuccess: refresh });
}

export function useCompleteOnboarding() {
  const refresh = useRefresh();
  return useMutation({ mutationFn: async () => body<OnboardingState>(await api.post('/onboarding/complete')), onSuccess: refresh });
}

/** The API's structured error: code, message and details. */
export function apiError(err: unknown): { code?: string; message?: string; details?: Record<string, unknown> } {
  return ((err as { response?: { data?: { error?: { code?: string; message?: string; details?: Record<string, unknown> } } } })?.response?.data?.error ?? {}) as never;
}
