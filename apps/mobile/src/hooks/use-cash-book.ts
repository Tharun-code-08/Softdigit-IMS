import { useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';
import { api } from '@/api/client';
import { bankList, ledgerPage, trialBalance } from '@/contracts/books';
import { useInFront } from '@/hooks/use-in-front';
import { usePagedList } from '@/hooks/use-paged-list';
import { useServerCan } from '@/hooks/use-server-can';
import { answerOf, checked } from '@/lib/answer-check';
import { bankFacts, cashAccounts, readLedger, toLedgerLine, withBanks, type BankFacts, type CashAccounts, type Days, type LedgerLine, type LedgerPage } from '@/lib/cash-book';
import { unwrapData } from '@/lib/envelope';
import { companyToday } from '@/lib/kit/clock';
import { hasPermission } from '@/lib/permissions';
import { useAuthStore } from '@/store/authStore';

/** The cash and bank accounts from the books. Nothing of them is written to the phone (lib/persisted-keys). Needs `accounting:report`. */
export const cashBookKeys = {
  all: ['cash-book'] as const,
  /** `hasEmpty`: with those that are empty, which an older server leaves out. */
  accounts: (today: string, hasEmpty = false) => [...cashBookKeys.all, 'accounts', today, hasEmpty] as const,
  banks: () => [...cashBookKeys.all, 'banks'] as const,
  lines: (accountId: string, days: Days) => [...cashBookKeys.all, 'lines', accountId, days] as const,
};

/** Both days are sent: without them the server takes the whole financial year. */
const readAccounts = async (today: string, hasEmpty: boolean): Promise<CashAccounts> =>
  cashAccounts(answerOf(trialBalance, (await api.get('/accounting/reports/trial-balance', { params: { from: today, to: today, ...(hasEmpty ? { cashAtZero: true } : {}) } })).data));

async function readBanks(): Promise<BankFacts[]> {
  const { data } = await api.get('/accounting/bank-accounts');
  checked(bankList, data);
  const rows = unwrapData<unknown>(data);
  return Array.isArray(rows) ? rows.map(bankFacts) : [];
}

/** Each cash and bank account with its balance, and what came in and went out today. */
export function useCashAccounts() {
  const today = companyToday();
  const hasEmpty = useServerCan('cash-at-zero');
  const queryKey = cashBookKeys.accounts(today, hasEmpty);
  const mayReadBanks = useAuthStore((state) => hasPermission(state.user, 'accounting:read'));
  const query = useQuery({ queryKey, queryFn: () => readAccounts(today, hasEmpty), subscribed: useInFront(queryKey) });
  // It may fail alone: then the accounts have the names of the books.
  const banks = useQuery({ queryKey: cashBookKeys.banks(), queryFn: readBanks, enabled: mayReadBanks, retry: false, subscribed: useInFront(cashBookKeys.banks()) });
  const { data } = query;
  const facts = banks.data;
  const accounts = useMemo(() => (data ? withBanks(data.accounts, facts) : undefined), [data, facts]);
  return { query, accounts };
}

/** What came in and went out on these days, the newest first. An older server sends the lines of a day at once. */
export function useCashLines(accountId: string, days: Days) {
  return usePagedList<LedgerLine, LedgerPage>({
    queryKey: cashBookKeys.lines(accountId, days),
    path: '/accounting/reports/general-ledger',
    params: { accountId, ...days },
    paged: useServerCan('ledger-pages'),
    sizeParam: 'take',
    map: toLedgerLine,
    contract: ledgerPage,
    read: readLedger,
    rowId: ({ id }) => id,
  });
}
