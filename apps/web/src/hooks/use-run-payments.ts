import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '@/api/client';
import { apiData } from '@/lib/api-data';
import { fileNameIn, type PaidState } from './use-payroll';

/** Who was paid from a run of the new payroll, and who is still to be paid. Amounts travel as texts. */

/** SENT: the bank has it, or may have it, and has not said what became of it. */
export type PaymentState = 'OPEN' | 'HELD' | 'SENT' | 'PAID' | 'CAME_BACK' | 'MISTAKE';
export type PaymentHow = 'BANK' | 'UPI' | 'CHEQUE' | 'CASH';
/** `ending`: the last digits. Null without the right to see them. */
export type PaymentAccount = { id: string; holder: string | null; ending: string | null; ifsc: string | null };
export type PaidEmployee = { id: string; name: string; employeeCode: string };
export type RunPayment = {
  id: string;
  employee: PaidEmployee;
  amount: string;
  state: PaymentState;
  /** Whether whoever is signed in may record, hold or undo it. */
  mayChange: boolean;
  /** Whether it may go into a bank file that whoever is signed in makes. */
  mayPutInFile: boolean;
  /** The payment of whoever is signed in. */
  isOwn: boolean;
  /** Recording it gives out a payslip of the person. An older server leaves it out. */
  givesPayslip?: boolean;
  /** The pay of the person is hidden. Only the Owner is told. */
  isHidden: boolean;
  how: PaymentHow | null;
  paidOn: string | null;
  reference: string | null;
  undoneOn: string | null;
  /** Only for the Owner and HR. */
  reason: string | null;
  /** It has an entry in the books. An older server leaves it out. */
  inBooks?: boolean;
  /** The newest instruction to the bank about it. `message`: only for the Owner and HR. An older server leaves it out. */
  bank?: { status: 'QUEUED' | 'SENDING' | 'AT_BANK' | 'AWAITING_APPROVAL' | 'PAID' | 'REJECTED' | 'RETURNED'; message: string | null; at: string } | null;
  /** The file that it stands in, or was paid by. */
  fileId: string | null;
  /** Every file that holds this person, also one that does not pay them any more: it can still be uploaded. */
  inFiles: string[];
  /** Of a payment that is open: that of its file. Of one that was made: the one used. Null without either, and without the right to see it. */
  account: PaymentAccount | null;
  /** Of a payment that is open: the one that counts today, to which a new file pays. */
  accountNow: PaymentAccount | null;
  upi: string | null;
  /** Why the person cannot stand in a new bank file, with the account of today. */
  problem: string | null;
  /** What is another one about the account than somebody may think. */
  other: string | null;
};
export type PaymentFile = {
  id: string;
  /** Counted apart for the files of the Owner alone. */
  no: number;
  own: boolean;
  format: string;
  /** Null when somebody stood in it whom this person may not see. */
  people: number | null;
  total: string | null;
  /** How many of its people it does not pay any more, of those whom this person sees. */
  gone: number;
  by: string;
  at: string;
};
export type RunPayments = {
  /** False: the run was approved before there were payments. */
  made: boolean;
  /** Part of the run is with the Owner. */
  withOwner: boolean;
  payDue: string | null;
  paid: PaidState;
  total: string | null;
  mayRecord: boolean;
  mayMakeFile: boolean;
  seesAccounts: boolean;
  payments: RunPayment[];
  /** Whose payslips have still to be given out although no payment does it any more. An older server leaves it out. */
  payslipsLeft?: PaidEmployee[];
  /** Newest first. */
  files: PaymentFile[];
};

export function useRunPayments(runId: string, enabled = true) {
  const query = useQuery({
    queryKey: ['payroll', 'runs', runId, 'payments'],
    queryFn: async () => apiData(await api.get(`/payroll/runs/${runId}/payments`)) as RunPayments,
    enabled,
    staleTime: 0,
    // While the bank has some of them the answer can come at any moment.
    refetchInterval: ({ state }) => (state.data?.payments?.some((payment) => payment.state === 'SENT') ? 15_000 : false),
  });
  return { ...query, isError: query.isLoadingError };
}

/** Loads everything again and waits for it, also after a refusal: somebody else may have been faster, and nobody may be paid by an old list. */
export function usePaymentMutation<Input, Answer>(mutationFn: (input: Input) => Promise<Answer>) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn,
    // The numbers are for one window, and nothing of a file stays behind it. A request that could not go out never goes later by itself.
    gcTime: 0,
    networkMode: 'always',
    retry: false,
    onSettled: () => Promise.all([['payroll'], ['hr-history'], ['hr-home']].map((queryKey) => qc.invalidateQueries({ queryKey }))),
  });
}

/** Only for a day on which the books are in use. `unpaidInBooks`: somebody has said that what is owed stands there already. */
export type InBooks = { booksAccountId?: string; unpaidInBooks?: true };
/** `fileId`: the file that paid them, else null. `notPaidBy`: the files of which somebody has just said that the bank did not pay these people from them. */
export type RecordedPayment = { ids: string[]; how: PaymentHow; date: string; reference: string | null; fileId: string | null; notPaidBy: string[]; expectedTotal: string } & InBooks;
/** `released`: how many payslips were given out with it. An older server gives none out, and leaves it out. */
export const useRecordPayments = (runId: string) =>
  usePaymentMutation(async (sent: RecordedPayment) => apiData(await api.post(`/payroll/runs/${runId}/payments`, sent)) as { released?: number });

/** `no`: the number that the file will have, so that a second press makes no second file. `bankAccountId`: that of `accountNow`. */
export type NewPaymentFile = { format: 'xlsx' | 'csv'; no: number; payments: { id: string; bankAccountId: string }[]; notPaidBy: string[]; expectedTotal: string };
export const useMakePaymentFile = (runId: string) =>
  usePaymentMutation(async (sent: NewPaymentFile): Promise<{ file: Blob; name: string | null }> => {
    try {
      const { data, headers } = await api.post(`/payroll/runs/${runId}/payment-file`, sent, { responseType: 'blob' });
      return { file: data as Blob, name: fileNameIn(headers) };
    } catch (error: unknown) {
      throw await withWords(error);
    }
  });

/** The words of a refusal come as a file too. */
async function withWords(error: unknown): Promise<unknown> {
  const { response } = error as { response?: { data?: unknown } };
  if (!(response?.data instanceof Blob)) return error;
  try {
    response.data = JSON.parse(await response.data.text());
  } catch {
    response.data = undefined;
  }
  return error;
}

export type PaymentChange =
  | { id: string; step: 'hold'; reason: string; notPaidBy: string[] }
  | { id: string; step: 'release'; reason: string }
  | { id: string; step: 'undo'; as: 'CAME_BACK' | 'MISTAKE'; date: string; reason: string; booksAccountId?: string };
export const useChangePayment = () => usePaymentMutation(({ id, step, ...sent }: PaymentChange) => api.post(`/payroll/payments/${id}/${step}`, sent));
