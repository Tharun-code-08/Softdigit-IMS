import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '@/api/client';
import { apiData } from '@/lib/api-data';

/** What the company owes to the state for the pay of the approved runs of the new payroll. Months are YYYY-MM and days YYYY-MM-DD. */

export type DueKind = 'PF' | 'ESI' | 'PROFESSIONAL_TAX' | 'WELFARE_FUND' | 'INCOME_TAX';
export type DueState = 'OPEN' | 'PART' | 'PAID' | 'LATE';
/** MONTH: for people who are in no approved return yet. ARREARS: what came on top for the others. */
export type DueFileKind = 'MONTH' | 'ARREARS';
export type DuePayment = {
  id: string; paidOn: string; amount: string; interest: string; fee: string; challan: string; by: string; at: string;
  takenBack: { by: string; at: string; reason: string } | null;
  /** In the books, that the money left. Null: it made no entry. An older server leaves it out. */
  account?: string | null;
  /** A newer one stands in the books and has to be taken back first. */
  newerFirst?: boolean;
  /** So much of it is tax that no salary took, and stays open in the books. */
  staysOpen?: string | null;
};
/** `ownerOnly`: of the people whom only the Owner sees. */
/** `people`: null for others than the Owner when the file is from before a pay was hidden. */
export type DueFile = { id: string; what: DueFileKind; ownerOnly: boolean; people: number | null; by: string; at: string; approvedOn: string | null };
export type OpenFile = Pick<DueFile, 'what' | 'ownerOnly'> & { people: number };
export type Due = {
  /** Such as PF-2027-01. */
  id: string;
  kind: DueKind;
  /** The salary month. Of professional tax the first month of the half-year, of the welfare fund the one whose pay it is taken from, of income tax the one in which the pay was paid. */
  month: string;
  dueOn: string | null;
  dueByLaw: string | null;
  movedReason: string | null;
  version: number;
  /** The run of the month was sent back: nothing is owed until it is approved again. What was paid or filed is still here. */
  waits: boolean;
  /** People of the month in the Owner's run. For others than the Owner they are in no number here. */
  inOwnersRun: number;
  amount: string;
  /** `placeId`, `place` and `dueOn`: only of professional tax, where each place is paid to its own office. */
  lines: { name: string; amount: string; placeId?: string | null; place?: string | null; dueOn?: string | null }[];
  /** These three are null for others than the Owner while somebody is in the Owner's run, and for a payment from before a pay was hidden. */
  paid: string | null;
  /** Null too while the due waits. */
  state: DueState | null;
  payments: DuePayment[] | null;
  /** Only for the Owner: a payment has to say whether it holds pay that only they see. An older server leaves it out. */
  asksWhose?: boolean;
  /** Null while the books are not in use, and where the payments are. `notThere`: runs without an entry owe `notBooked` of what is open. `noPay`: so much of what is open is tax that no salary took. `mustKnow`: what the Owner has to confirm before a payment. */
  books?: { notThere: boolean; notBooked: string; noPay: string; mustKnow: string | null } | null;
  /** Only for the half-year in which the new payroll began: professional tax that was taken before this month is not in the amount. */
  takenBefore?: string | null;
  openFiles: OpenFile[];
  files: DueFile[];
};
/** `name`: as it is in the text. Null when it is about the whole file. */
export type PfFinding = { code: string; employeeId: string | null; name: string | null; text: string };
export type FileCheck = { people: number; stops: PfFinding[]; warnings: PfFinding[] };

/** Under "payroll", so the lock of the HR pages takes it away, and a run that is approved or sent back loads it again. */
const KEY = ['payroll', 'dues'] as const;

/** Needs `payroll:read` and the switch `hr-payroll`. */
export const useDues = (enabled = true) => useQuery({ queryKey: KEY, queryFn: async () => apiData(await api.get('/payroll/dues')) as Due[], enabled });

/** Also after a refusal: somebody else may have been faster. */
function useDueMutation<Input, Answer>(mutationFn: (input: Input) => Promise<Answer>) {
  const client = useQueryClient();
  return useMutation({ mutationFn, onSettled: () => Promise.all([KEY, ['hr-history']].map((queryKey) => client.invalidateQueries({ queryKey }))) });
}

/** Only for a day on which the books are in use. */
export type PaymentInBooks = { booksAccountId?: string; unpaidInBooks?: true; knowsBooks?: true };
export type PaymentEntry = PaymentInBooks & { paidOn: string; amount: string; interest?: string; fee?: string; challan: string; holdsHidden?: boolean; key: string };
export const useMoveDue = (id: string) => useDueMutation((change: { dueOn: string | null; reason: string; version: number }) => api.patch(`/payroll/dues/${id}`, change));
export const usePayDue = (id: string) => useDueMutation((payment: PaymentEntry) => api.post(`/payroll/dues/${id}/paid`, payment));
export const useTakeBackDuePayment = (id: string) => useDueMutation(({ paymentId, reason }: { paymentId: string; reason: string }) => api.post(`/payroll/dues/${id}/paid/${paymentId}/take-back`, { reason }));
export const useApproveDueFile = (id: string) => useDueMutation(({ fileId, approvedOn }: { fileId: string; approvedOn: string | null }) => api.post(`/payroll/dues/${id}/files/${fileId}/approved`, { approvedOn }));

/** Needs `employee:private` too. */
export function useDueFileCheck(id: string, { what, ownerOnly }: Pick<OpenFile, 'what' | 'ownerOnly'>) {
  return useQuery({ queryKey: [...KEY, id, 'check', what, ownerOnly], queryFn: async () => apiData(await api.get(`/payroll/dues/${id}/file-check`, { params: { what, ownerOnly } })) as FileCheck });
}
/** What changed since the approved returns and goes into no file. Needs `employee:private` too. */
export const useDueCorrections = (id: string, enabled: boolean) =>
  useQuery({ queryKey: [...KEY, id, 'corrections'], queryFn: async () => apiData(await api.get(`/payroll/dues/${id}/corrections`)) as PfFinding[], enabled });
/** The text file. The server writes down who took it and who is in it. */
export const useMakeDueFile = (id: string) =>
  useDueMutation(async (asked: { what: DueFileKind; ownerOnly: boolean; signAtEnd: boolean }) => (await api.post(`/payroll/dues/${id}/file`, asked, { responseType: 'blob' })).data as Blob);

export type ListAsked = { format: 'xlsx' | 'csv'; placeId?: string };
/** The people behind a tax or the welfare fund, to type from. The server writes down who took it. */
export const useMakeDueList = (id: string) => useDueMutation(async (asked: ListAsked) => (await api.post(`/payroll/dues/${id}/list`, asked, { responseType: 'blob' })).data as Blob);
