import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '@/api/client';
import { useAuthStore } from '@/store/authStore';
import { accountingKeys } from './use-accounting-status';
import { apiData } from '@/lib/api-data';
import { patchIn, removeIn, useOptimisticMutation, type OptimisticPatch } from '@/lib/optimistic';

/** The share register (accounting roadmap 7.3): classes of share, shareholders, and issues, transfers and buy-backs. */
export type ShareClass = 'EQUITY' | 'PREFERENCE';
export type ShareholderKind = 'INDIVIDUAL' | 'COMPANY' | 'OTHER';
export type ShareEntryKind = 'ISSUE' | 'TRANSFER' | 'BUYBACK';

export const SHARE_CLASS_LABEL: Record<ShareClass, string> = { EQUITY: 'Equity', PREFERENCE: 'Preference' };
export const SHAREHOLDER_KIND_LABEL: Record<ShareholderKind, string> = { INDIVIDUAL: 'Individual', COMPANY: 'Company', OTHER: 'Other' };
export const SHARE_ENTRY_LABEL: Record<ShareEntryKind, string> = { ISSUE: 'Issue', TRANSFER: 'Transfer', BUYBACK: 'Buy-back' };

export type ShareType = {
  id: string;
  name: string;
  shareClass: ShareClass;
  faceValue: string;
  /** The most that may be in issue; null is not checked. */
  authorisedShares: number | null;
  isActive: boolean;
  issued: number;
  unissued: number | null;
  paidUp: string;
  holders: number;
  /** Shares of the class are in the register: its face value is fixed and it cannot be deleted. */
  inUse: boolean;
};
export type ShareTypeInput = { name: string; shareClass: ShareClass; faceValue: number; authorisedShares: number | null; isActive: boolean };

export type Shareholder = {
  id: string;
  folioNumber: string;
  name: string;
  kind: ShareholderKind;
  pan: string | null;
  email: string | null;
  phone: string | null;
  address: string | null;
  remarks: string | null;
  isActive: boolean;
  holdings: { shareTypeId: string; shareType: string; shares: number }[];
  /** They are or were in the register, so they cannot be deleted. */
  inRegister: boolean;
};
export type ShareholderInput = { name: string; folioNumber?: string; kind: ShareholderKind; pan?: string; email?: string; phone?: string; address?: string; remarks?: string; isActive: boolean };

type HolderRef = { id: string; folioNumber: string; name: string };
export type ShareEntry = {
  id: string;
  entryNumber: number;
  kind: ShareEntryKind;
  date: string;
  shareType: { id: string; name: string };
  from: HolderRef | null;
  to: HolderRef | null;
  shares: number;
  pricePerShare: string | null;
  amount: string | null;
  certificateNumber: string | null;
  distinctiveFrom: number | null;
  distinctiveTo: number | null;
  remarks: string | null;
  /** The entry this one undoes, and the entry that undid this one. */
  reverses: { id: string; entryNumber: number } | null;
  reversedBy: { id: string; entryNumber: number } | null;
  /** Posted to the books. */
  posted: boolean;
  at: string;
};

export type ShareEntryInput = {
  kind: ShareEntryKind;
  transferDate: string;
  shareTypeId: string;
  fromShareholderId?: string;
  toShareholderId?: string;
  shares: number;
  pricePerShare?: number;
  certificateNumber?: string;
  distinctiveFrom?: number;
  distinctiveTo?: number;
  /** An issue only: the cash or bank account the money came into; given, the issue is posted to the books. */
  accountId?: string;
  premiumAccountId?: string;
  remarks?: string;
};

export type ShareBalance = {
  asOf: string | null;
  rows: { shareholder: { id: string; folioNumber: string; name: string; kind: ShareholderKind }; shareType: { id: string; name: string }; shares: number; faceValue: string; percentOfClass: string }[];
  classes: { shareType: { id: string; name: string; shareClass: ShareClass; faceValue: string }; issued: number; authorised: number | null; unissued: number | null; paidUp: string; holders: number }[];
  paidUp: string;
};

export type ShareLedgerFilters = { shareholderId?: string; shareTypeId?: string };

const unwrap = <T,>(res: { data?: unknown }) => apiData<T>(res);
const useTenant = () => useAuthStore((s) => s.user?.companyId ?? s.user?.id ?? 'anon');
const clean = (params: Record<string, string | undefined>) => Object.fromEntries(Object.entries(params).filter(([, v]) => v));

export function useShareTypes() {
  const tenant = useTenant();
  return useQuery({ queryKey: [...accountingKeys.all, 'share-types', tenant], queryFn: async () => unwrap<ShareType[]>(await api.get('/accounting/share-types')) });
}

export function useShareholders() {
  const tenant = useTenant();
  return useQuery({ queryKey: [...accountingKeys.all, 'shareholders', tenant], queryFn: async () => unwrap<Shareholder[]>(await api.get('/accounting/shareholders')) });
}

export function useShareLedger(filters: ShareLedgerFilters = {}) {
  const tenant = useTenant();
  return useQuery({
    queryKey: [...accountingKeys.all, 'share-ledger', tenant, filters.shareholderId ?? '', filters.shareTypeId ?? ''],
    queryFn: async () => unwrap<ShareEntry[]>(await api.get('/accounting/share-transfers', { params: clean(filters) })),
  });
}

export function useShareBalance(asOf?: string) {
  const tenant = useTenant();
  return useQuery({
    queryKey: [...accountingKeys.all, 'share-balance', tenant, asOf ?? ''],
    queryFn: async () => unwrap<ShareBalance>(await api.get('/accounting/share-balance', { params: clean({ asOf }) })),
  });
}

function useShareMutation<I, O>(fn: (input: I) => Promise<O>, optimistic?: (input: I) => OptimisticPatch[]) {
  const qc = useQueryClient();
  return useOptimisticMutation({ mutationFn: fn, optimistic, onSuccess: () => qc.invalidateQueries({ queryKey: accountingKeys.all }) });
}

export const useSaveShareType = () =>
  useShareMutation(async ({ id, input }: { id?: string; input: ShareTypeInput }) => unwrap<ShareType>(id ? await api.patch(`/accounting/share-types/${id}`, input) : await api.post('/accounting/share-types', input)), ({ id, input }) => (id ? patchIn(accountingKeys.all, id, input) : []));
export const useDeleteShareType = () => useShareMutation(async (id: string) => unwrap<{ deleted: true }>(await api.delete(`/accounting/share-types/${id}`)), (id) => removeIn(accountingKeys.all, id));
export const useSaveShareholder = () =>
  useShareMutation(async ({ id, input }: { id?: string; input: ShareholderInput }) => unwrap<Shareholder>(id ? await api.patch(`/accounting/shareholders/${id}`, input) : await api.post('/accounting/shareholders', input)), ({ id, input }) => (id ? patchIn(accountingKeys.all, id, input) : []));
export const useDeleteShareholder = () => useShareMutation(async (id: string) => unwrap<{ deleted: true }>(await api.delete(`/accounting/shareholders/${id}`)), (id) => removeIn(accountingKeys.all, id));
export const useRecordShareEntry = () => useShareMutation(async (input: ShareEntryInput) => unwrap<ShareEntry>(await api.post('/accounting/share-transfers', input)));
export const useReverseShareEntry = () => useShareMutation(async ({ id, reason }: { id: string; reason: string }) => unwrap<ShareEntry>(await api.post(`/accounting/share-transfers/${id}/reverse`, { reason })));

async function download(path: string, params: Record<string, string | undefined>, filename: string) {
  const res = await api.get(path, { params: clean(params), responseType: 'blob' });
  const url = URL.createObjectURL(res.data as Blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}
export const downloadShareBalanceCsv = (asOf?: string) => download('/accounting/share-balance/csv', { asOf }, `share-balance${asOf ? `-${asOf}` : ''}.csv`);
export const downloadShareLedgerCsv = (filters: ShareLedgerFilters = {}) => download('/accounting/share-transfers/csv', filters, 'share-ledger.csv');

/** "Issue of 1,000 Equity shares to Asha Raman", "Transfer of 500 … from A to B", "Buy-back of 200 … from A", "Reversal of entry 3". */
export function describeEntry(entry: Pick<ShareEntry, 'kind' | 'shares' | 'shareType' | 'from' | 'to' | 'reverses'>): string {
  const shares = `${entry.shares.toLocaleString('en-IN')} ${entry.shareType.name}`;
  if (entry.reverses) return `Reversal of entry ${entry.reverses.entryNumber}: ${shares} back${entry.to ? ` to ${entry.to.name}` : ''}${entry.from ? ` from ${entry.from.name}` : ''}`;
  const what = `${SHARE_ENTRY_LABEL[entry.kind]} of ${shares}`;
  if (entry.from && entry.to) return `${what} from ${entry.from.name} to ${entry.to.name}`;
  return entry.to ? `${what} to ${entry.to.name}` : `${what} from ${entry.from?.name ?? ''}`;
}
