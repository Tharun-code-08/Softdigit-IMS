import { useMutation, useQuery, useQueryClient, keepPreviousData } from '@tanstack/react-query';
import { api } from '@/api/client';
import { useAuthStore } from '@/store/authStore';
import { apiData } from '@/lib/api-data';

export type ImportDomain = 'PRODUCTS' | 'SUPPLIERS' | 'CUSTOMERS' | 'OPENING_STOCK' | 'OPENING_BALANCES';
export type ImportStatus =
  | 'DRAFT'
  | 'UPLOADED'
  | 'MAPPING_REQUIRED'
  | 'VALIDATING'
  | 'VALIDATION_FAILED'
  | 'READY_TO_IMPORT'
  | 'IMPORTING'
  | 'COMPLETED'
  | 'COMPLETED_WITH_WARNINGS'
  | 'FAILED'
  | 'ROLLBACK_PENDING'
  | 'ROLLED_BACK'
  | 'CANCELLED';
export type IssueSeverity = 'CRITICAL' | 'ERROR' | 'WARNING' | 'INFO';
export type RowStatus = 'PENDING' | 'VALID' | 'INVALID' | 'DUPLICATE' | 'COMMITTED' | 'SKIPPED';

export type ImportField = {
  key: string;
  label: string;
  type: string;
  required: boolean;
  description: string;
  aliases: string[];
  values?: string[];
};

export type ImportDomainDefinition = {
  domain: ImportDomain;
  label: string;
  description: string;
  permission: string;
  strict: boolean;
  fields: ImportField[];
  dependsOn: ImportDomain[];
  allowed?: boolean;
};

export type ColumnMapping = Record<string, number | null>;
export type MappingSuggestion = { field: string; column: number | null; header: string | null; confidence: 'exact' | 'alias' | 'similar' | 'none' };

export type ImportJob = {
  id: string;
  domain: ImportDomain;
  status: ImportStatus;
  stage: string | null;
  fileName: string;
  fileSize: number;
  fileChecksum: string;
  sheets: { name: string; rowCount: number; preview: string[][] }[] | null;
  sheetName: string | null;
  headerRow: number | null;
  headers: string[] | null;
  mapping: ColumnMapping | null;
  mappingProfileId: string | null;
  mappingProfileVersion: number | null;
  options: { defaultShopId: string | null; effectiveDate: string | null; skipInvalidRows: boolean };
  counts: { total: number; valid: number; invalid: number; duplicate: number; warnings: number; critical: number; toCreate: number; toUpdate: number; committed: number; skipped: number };
  progress: { done: number; total: number; percent: number | null };
  reconciliation: Record<string, unknown> | null;
  error: { code: string; message: string } | null;
  createdBy: string;
  createdByName?: string | null;
  confirmedBy: string | null;
  confirmedAt: string | null;
  validatedAt: string | null;
  completedAt: string | null;
  cancelledAt: string | null;
  createdAt: string;
  updatedAt: string;
  rollback: { id: string; reason: string; requestedBy: string; createdAt: string; summary: Record<string, unknown> } | null;
  rollbackEligible?: boolean;
  suggestions?: MappingSuggestion[];
  stagingError?: { code: string; message: string };
  replayed?: boolean;
};

export type ImportDetail = ImportJob & {
  domainDefinition: ImportDomainDefinition;
  issueCounts: Partial<Record<IssueSeverity, number>>;
  records: { entityType: string; operation: string; count: number }[];
  users: Record<string, string>;
};

export type ImportIssue = { id: string; rowNumber: number | null; column: string | null; originalValue: string | null; code: string; severity: IssueSeverity; message: string; suggestion: string | null };
export type ImportRow = { id: string; rowNumber: number; raw: string[]; normalized: Record<string, unknown> | null; status: RowStatus; naturalKey: string | null; issues: ImportIssue[] };
export type Page<T> = { items: T[]; meta: { nextCursor: string | null; hasMore: boolean; limit: number } };

export type Quota = {
  plan: string;
  limits: { maxFileBytes: number; maxRowsPerImport: number; maxImportsPerMonth: number; maxConcurrentImports: number; domains: ImportDomain[]; templates: boolean };
  period: { start: string; end: string };
  usage: { importsConfirmed: number; rowsCommitted: number; activeImports: number };
  remaining: { imports: number; concurrent: number };
};

export type RollbackEligibility = {
  eligible: boolean;
  reasons: string[];
  blockers: { entityType: string; entityId: string; reference: string | null; reason: string }[];
  plan: { entityType: string; action: 'remove' | 'reverse'; count: number }[];
};

export const IN_FLIGHT: ImportStatus[] = ['VALIDATING', 'IMPORTING', 'ROLLBACK_PENDING'];

const body = <T,>(res: { data: { data?: T } & T }) => apiData(res) as T;

function tenantKey() {
  const user = useAuthStore.getState().user;
  return user?.companyId ?? user?.id ?? 'anon';
}

export const importKeys = {
  all: (t: string) => ['imports', t] as const,
  list: (t: string, filters: object) => ['imports', t, 'list', filters] as const,
  detail: (t: string, id: string) => ['imports', t, 'detail', id] as const,
  issues: (t: string, id: string, filters: object) => ['imports', t, 'issues', id, filters] as const,
  rows: (t: string, id: string, filters: object) => ['imports', t, 'rows', id, filters] as const,
};

export function useImportDomains() {
  return useQuery({ queryKey: ['imports', tenantKey(), 'domains'], queryFn: async () => body<ImportDomainDefinition[]>(await api.get('/imports/domains')), staleTime: 5 * 60_000 });
}

export function useImportQuota() {
  return useQuery({ queryKey: ['imports', tenantKey(), 'quota'], queryFn: async () => body<Quota>(await api.get('/imports/quota')) });
}

export function useImports(filters: { domain?: ImportDomain; status?: ImportStatus; cursor?: string }) {
  return useQuery({
    queryKey: importKeys.list(tenantKey(), filters),
    queryFn: async () => body<Page<ImportJob>>(await api.get('/imports', { params: { ...filters, take: 20 } })),
    placeholderData: keepPreviousData,
    // Keep the history honest while something is running.
    refetchInterval: (q) => (q.state.data?.items.some((i) => IN_FLIGHT.includes(i.status)) ? 2_000 : false),
  });
}

/** Polls while the worker is validating, importing or rolling back, so progress is real. */
export function useImport(id: string) {
  return useQuery({
    queryKey: importKeys.detail(tenantKey(), id),
    queryFn: async () => body<ImportDetail>(await api.get(`/imports/${id}`)),
    enabled: !!id,
    refetchInterval: (q) => (q.state.data && IN_FLIGHT.includes(q.state.data.status) ? 1_000 : false),
  });
}

/**
 * `version` (the import's updatedAt) is part of the cache key, so issues and rows
 * are read again whenever the import moves on (validated, committed, rolled back).
 */
export function useImportIssues(id: string, filters: { severity?: IssueSeverity; cursor?: string }, enabled = true, version?: string) {
  return useQuery({
    queryKey: [...importKeys.issues(tenantKey(), id, filters), version],
    queryFn: async () => body<Page<ImportIssue>>(await api.get(`/imports/${id}/issues`, { params: { ...filters, take: 50 } })),
    enabled: enabled && !!id,
    placeholderData: keepPreviousData,
  });
}

export function useImportRows(id: string, filters: { status?: RowStatus; cursor?: string }, enabled = true, version?: string) {
  return useQuery({
    queryKey: [...importKeys.rows(tenantKey(), id, filters), version],
    queryFn: async () => body<Page<ImportRow>>(await api.get(`/imports/${id}/rows`, { params: { ...filters, take: 25 } })),
    enabled: enabled && !!id,
    placeholderData: keepPreviousData,
  });
}

export function useRollbackEligibility(id: string, enabled: boolean) {
  return useQuery({ queryKey: ['imports', tenantKey(), 'eligibility', id], queryFn: async () => body<RollbackEligibility>(await api.get(`/imports/${id}/rollback-eligibility`)), enabled });
}

export function useMappingProfiles(domain: ImportDomain | undefined) {
  return useQuery({
    queryKey: ['imports', tenantKey(), 'profiles', domain],
    queryFn: async () => body<{ id: string; name: string; domain: ImportDomain; version: number; updatedAt: string }[]>(await api.get('/imports/mapping-profiles', { params: { domain } })),
    enabled: !!domain,
  });
}

function useInvalidate() {
  const qc = useQueryClient();
  return () => qc.invalidateQueries({ queryKey: importKeys.all(tenantKey()) });
}

export function newIdempotencyKey(): string {
  return typeof crypto !== 'undefined' && 'randomUUID' in crypto ? crypto.randomUUID() : `imp-${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

export function useUploadImport() {
  const invalidate = useInvalidate();
  return useMutation({
    mutationFn: async (args: { domain: ImportDomain; file: File; idempotencyKey: string; defaultShopId?: string; effectiveDate?: string; onProgress?: (percent: number) => void }) => {
      const form = new FormData();
      form.append('domain', args.domain);
      if (args.defaultShopId) form.append('defaultShopId', args.defaultShopId);
      if (args.effectiveDate) form.append('effectiveDate', args.effectiveDate);
      form.append('file', args.file);
      const res = await api.post('/imports', form, {
        headers: { 'Idempotency-Key': args.idempotencyKey },
        onUploadProgress: (e) => {
          if (e.total) args.onProgress?.(Math.round((e.loaded / e.total) * 100));
        },
      });
      return body<ImportJob>(res);
    },
    onSuccess: invalidate,
  });
}

export function useSelectSheet(id: string) {
  const invalidate = useInvalidate();
  return useMutation({ mutationFn: async (args: { sheetName: string; headerRow?: number }) => body<ImportJob>(await api.post(`/imports/${id}/sheet`, args)), onSuccess: invalidate });
}

export function useSaveMapping(id: string) {
  const invalidate = useInvalidate();
  return useMutation({
    mutationFn: async (args: { mapping: ColumnMapping; profileName?: string; defaultShopId?: string | null; effectiveDate?: string | null }) => body<ImportJob>(await api.put(`/imports/${id}/mapping`, args)),
    onSuccess: invalidate,
  });
}

export function useConfirmImport(id: string) {
  const invalidate = useInvalidate();
  return useMutation({ mutationFn: async (args: { skipInvalidRows?: boolean }) => body<ImportJob>(await api.post(`/imports/${id}/confirm`, args)), onSuccess: invalidate });
}

export function useCancelImport(id: string) {
  const invalidate = useInvalidate();
  return useMutation({ mutationFn: async () => body<ImportJob>(await api.post(`/imports/${id}/cancel`)), onSuccess: invalidate });
}

export function useRollbackImport(id: string) {
  const invalidate = useInvalidate();
  return useMutation({ mutationFn: async (reason: string) => body<ImportJob>(await api.post(`/imports/${id}/rollback`, { reason })), onSuccess: invalidate });
}

/** Downloads a file the API streams (error report, sample file) without leaving the page. */
export async function downloadFromApi(path: string, fallbackName: string) {
  const res = await api.get(path, { responseType: 'blob' });
  const disposition = String(res.headers['content-disposition'] ?? '');
  const name = /filename="([^"]+)"/.exec(disposition)?.[1] ?? fallbackName;
  const url = URL.createObjectURL(res.data as Blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

export const DOMAIN_LABELS: Record<ImportDomain, string> = {
  PRODUCTS: 'Products',
  SUPPLIERS: 'Suppliers',
  CUSTOMERS: 'Customers',
  OPENING_STOCK: 'Opening stock',
  OPENING_BALANCES: 'Opening balances',
};

export const STATUS_LABELS: Record<ImportStatus, string> = {
  DRAFT: 'Draft',
  UPLOADED: 'Choose sheet',
  MAPPING_REQUIRED: 'Map columns',
  VALIDATING: 'Validating',
  VALIDATION_FAILED: 'Needs fixes',
  READY_TO_IMPORT: 'Ready to import',
  IMPORTING: 'Importing',
  COMPLETED: 'Completed',
  COMPLETED_WITH_WARNINGS: 'Completed with warnings',
  FAILED: 'Failed',
  ROLLBACK_PENDING: 'Rolling back',
  ROLLED_BACK: 'Rolled back',
  CANCELLED: 'Cancelled',
};

export function statusTone(status: ImportStatus): 'success' | 'warning' | 'destructive' | 'info' | 'secondary' {
  if (status === 'COMPLETED') return 'success';
  if (status === 'COMPLETED_WITH_WARNINGS' || status === 'VALIDATION_FAILED') return 'warning';
  if (status === 'FAILED') return 'destructive';
  if (status === 'CANCELLED' || status === 'ROLLED_BACK') return 'secondary';
  return 'info';
}
