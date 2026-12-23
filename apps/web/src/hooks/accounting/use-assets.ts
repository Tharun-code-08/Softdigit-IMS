import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '@/api/client';
import { useAuthStore } from '@/store/authStore';
import { accountingKeys } from './use-accounting-status';
import { apiData } from '@/lib/api-data';
import { patchIn, removeIn, useOptimisticMutation, type OptimisticPatch } from '@/lib/optimistic';

/** Fixed assets (accounting roadmap 7.1a). */
export type DepreciationMethod = 'STRAIGHT_LINE' | 'WRITTEN_DOWN_VALUE';
export type AssetStatus = 'DRAFT' | 'ACTIVE' | 'FULLY_DEPRECIATED' | 'DISPOSED' | 'CANCELLED';
export type DepreciationLineStatus = 'PENDING' | 'POSTED' | 'CANCELLED' | 'REVERSED';

export const METHOD_LABEL: Record<DepreciationMethod, string> = { STRAIGHT_LINE: 'Straight line', WRITTEN_DOWN_VALUE: 'Written-down value' };
export const ASSET_STATUS_LABEL: Record<AssetStatus, string> = { DRAFT: 'Draft', ACTIVE: 'In use', FULLY_DEPRECIATED: 'Fully depreciated', DISPOSED: 'Disposed of', CANCELLED: 'Cancelled' };
export const LINE_STATUS_LABEL: Record<DepreciationLineStatus, string> = { PENDING: 'To post', POSTED: 'Posted', CANCELLED: 'Cancelled', REVERSED: 'Reversed' };

type Ref = { id: string; code: string; name: string };

export type AssetCategory = {
  id: string;
  name: string;
  assetAccount: Ref;
  accumulatedDepreciationAccount: Ref;
  depreciationAccount: Ref;
  method: DepreciationMethod;
  usefulLifeMonths: number;
  residualPercent: string;
  /** The block's Income Tax rate (%), for the Income Tax depreciation report only. */
  incomeTaxRate: string | null;
  isActive: boolean;
  assets: number;
};

export type AssetCategoryInput = {
  name: string;
  assetAccountId: string;
  accumulatedDepreciationAccountId: string;
  depreciationAccountId: string;
  method: DepreciationMethod;
  usefulLifeMonths: number;
  residualPercent: number;
  incomeTaxRate: number | null;
  isActive: boolean;
};

export type DisposalKind = 'SALE' | 'SCRAP';
export type AssetDisposal = { date: string; kind: DisposalKind; proceeds: string; /** Positive: a gain over book value; negative: a loss. */ gainLoss: string; account: Ref | null; remarks: string | null };
export type DisposeAssetInput = { disposalDate: string; kind: DisposalKind; proceeds?: number; accountId?: string; remarks?: string };

export type IncomeTaxBlock = {
  category: { id: string; name: string };
  rate: string;
  assets: number;
  opening: string;
  additionsFull: string;
  additionsHalf: string;
  proceeds: string;
  depreciation: string;
  closing: string;
  capitalGain: string;
  capitalLoss: string;
};
export type IncomeTaxDepreciation = {
  year: { label: string; startDate: string; endDate: string };
  firstYear: string;
  blocks: IncomeTaxBlock[];
  totals: { opening: string; additionsFull: string; additionsHalf: string; proceeds: string; depreciation: string; closing: string };
  withoutRate: { id: string; name: string; assets: number }[];
};

export type DepreciationLine = { id: string | null; periodStart: string; periodEnd: string; amount: string; status: DepreciationLineStatus; note: string | null };

export type FixedAsset = {
  id: string;
  assetNumber: string;
  name: string;
  description: string | null;
  category: { id: string; name: string };
  shop: { id: string; shopName: string };
  purchaseDate: string;
  grossCost: string;
  residualValue: string;
  method: DepreciationMethod;
  /** Written-down value only: the yearly % worked out from the life and residual value. */
  wdvRatePercent: string | null;
  usefulLifeMonths: number;
  depreciationStartDate: string;
  depreciationEndDate: string;
  openingAccumulatedDepreciation: string;
  /** Charged before the start date plus posted since. */
  accumulatedDepreciation: string;
  bookValue: string;
  bill: { itemId: string; billId: string; billNumber: string } | null;
  /** Income Tax written-down value brought forward, when given. */
  incomeTaxOpeningWdv: string | null;
  disposal: AssetDisposal | null;
  status: AssetStatus;
  remarks: string | null;
  cancelReason: string | null;
  next?: DepreciationLine | null;
};

export type FixedAssetDetail = FixedAsset & { schedule: DepreciationLine[] };

export type FixedAssetInput = {
  name: string;
  description?: string;
  categoryId: string;
  shopId: string;
  purchaseDate: string;
  grossCost: number;
  residualValue?: number;
  method?: DepreciationMethod;
  usefulLifeMonths?: number;
  depreciationStartDate?: string;
  openingAccumulatedDepreciation?: number;
  supplierBillItemId?: string | null;
  incomeTaxOpeningWdv?: number | null;
  remarks?: string;
};

export type AssetBillLine = { id: string; billNumber: string; billDate: string; shopId: string; supplierName: string; description: string | null; quantity: string; cost: string; assets: number };
export type AssetReconciliationRow = { account: Ref; kind: 'COST' | 'DEPRECIATION'; register: string; ledger: string; difference: string };
export type DepreciationRun = { posted: number; amount: string; failed: { assetNumber: string; periodEnd: string; reason: string }[] };

const unwrap = <T,>(res: { data?: unknown }) => apiData<T>(res);
const useTenant = () => useAuthStore((s) => s.user?.companyId ?? s.user?.id ?? 'anon');

export function useAssetCategories() {
  const tenant = useTenant();
  return useQuery({ queryKey: [...accountingKeys.all, 'asset-categories', tenant], queryFn: async () => unwrap<AssetCategory[]>(await api.get('/accounting/asset-categories')) });
}

export function useAssets(filter: { status?: AssetStatus; categoryId?: string } = {}) {
  const tenant = useTenant();
  return useQuery({
    queryKey: [...accountingKeys.all, 'assets', tenant, filter.status ?? 'all', filter.categoryId ?? 'all'],
    queryFn: async () => unwrap<FixedAsset[]>(await api.get('/accounting/assets', { params: { ...(filter.status ? { status: filter.status } : {}), ...(filter.categoryId ? { categoryId: filter.categoryId } : {}) } })),
  });
}

export function useAsset(id: string | null) {
  const tenant = useTenant();
  return useQuery({ queryKey: [...accountingKeys.all, 'asset', tenant, id ?? ''], queryFn: async () => unwrap<FixedAssetDetail>(await api.get(`/accounting/assets/${id}`)), enabled: Boolean(id) });
}

/** Bill lines charged to a category's fixed asset account, to register assets from. */
export function useAssetBillLines(categoryId: string) {
  const tenant = useTenant();
  return useQuery({
    queryKey: [...accountingKeys.all, 'asset-bill-lines', tenant, categoryId],
    queryFn: async () => unwrap<AssetBillLine[]>(await api.get(`/accounting/asset-categories/${categoryId}/bill-lines`)),
    enabled: Boolean(categoryId),
  });
}

export function useAssetReconciliation() {
  const tenant = useTenant();
  return useQuery({ queryKey: [...accountingKeys.all, 'asset-reconciliation', tenant], queryFn: async () => unwrap<AssetReconciliationRow[]>(await api.get('/accounting/assets/reconciliation')) });
}

function useAssetMutation<I, O>(fn: (input: I) => Promise<O>, optimistic?: (input: I) => OptimisticPatch[]) {
  const qc = useQueryClient();
  return useOptimisticMutation({ mutationFn: fn, optimistic, onSuccess: () => qc.invalidateQueries({ queryKey: accountingKeys.all }) });
}

export const useSaveAssetCategory = () =>
  useAssetMutation(async ({ id, input }: { id?: string; input: AssetCategoryInput }) =>
    unwrap<AssetCategory>(id ? await api.patch(`/accounting/asset-categories/${id}`, input) : await api.post('/accounting/asset-categories', input)), ({ id, input }) => (id ? patchIn(accountingKeys.all, id, input) : []),
  );
export const useAddUsualCategories = () => useAssetMutation(async () => unwrap<{ added: number }>(await api.post('/accounting/asset-categories/usual', {})));
export const useSaveAsset = () =>
  useAssetMutation(async ({ id, input }: { id?: string; input: FixedAssetInput }) => unwrap<FixedAsset>(id ? await api.patch(`/accounting/assets/${id}`, input) : await api.post('/accounting/assets', input)));
export const useActivateAsset = () => useAssetMutation(async (id: string) => unwrap<FixedAsset>(await api.post(`/accounting/assets/${id}/activate`, {})));
export const useCancelAsset = () => useAssetMutation(async ({ id, reason }: { id: string; reason: string }) => unwrap<FixedAsset>(await api.post(`/accounting/assets/${id}/cancel`, { reason })));
export const useDeleteAsset = () => useAssetMutation(async (id: string) => unwrap<{ deleted: true }>(await api.delete(`/accounting/assets/${id}`)), (id) => removeIn(accountingKeys.all, id));
/** Sells or scraps an asset in use. */
export const useDisposeAsset = () => useAssetMutation(async ({ id, input }: { id: string; input: DisposeAssetInput }) => unwrap<FixedAsset>(await api.post(`/accounting/assets/${id}/dispose`, input)));

/** Income Tax depreciation per block for a fiscal year (a report only). */
export function useIncomeTaxDepreciation(fiscalYearId?: string) {
  const tenant = useTenant();
  return useQuery({
    queryKey: [...accountingKeys.all, 'income-tax-depreciation', tenant, fiscalYearId ?? 'current'],
    queryFn: async () => unwrap<IncomeTaxDepreciation>(await api.get('/accounting/assets/income-tax-depreciation', { params: fiscalYearId ? { fiscalYearId } : {} })),
  });
}

export async function downloadIncomeTaxDepreciationCsv(fiscalYearId: string | undefined, filename: string) {
  const res = await api.get('/accounting/assets/income-tax-depreciation/csv', { params: fiscalYearId ? { fiscalYearId } : {}, responseType: 'blob' });
  const url = URL.createObjectURL(res.data as Blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}
/** Posts the months that have ended, as the nightly job does. */
export const useRunDepreciation = () => useAssetMutation(async () => unwrap<DepreciationRun>(await api.post('/accounting/assets/depreciation/run', {})));

/** "5 years", "2 years 6 months", "8 months". */
export function lifeLabel(months: number): string {
  const years = Math.floor(months / 12);
  const rest = months % 12;
  return [years ? `${years} year${years === 1 ? '' : 's'}` : '', rest ? `${rest} month${rest === 1 ? '' : 's'}` : ''].filter(Boolean).join(' ') || '0 months';
}
