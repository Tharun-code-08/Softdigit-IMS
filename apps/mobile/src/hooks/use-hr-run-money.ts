import { useState } from 'react';
import { useHrMoneyAccount } from '@/hooks/use-hr-money-account';
import type { MoneyHow } from '@/lib/hr/money-accounts';
import type { InBooks } from '@/lib/hr/payment-requests';
import type { FullRun } from '@/lib/hr/run-types';

/**
 * From which account of the books the salaries of a run were paid, or to which one a payment came back. `isNeeded`: false when nothing is asked,
 * whatever the day is. A run that the books do not have asks for one word more: that what is owed stands there already. Shown with
 * HrRunMoneyField (components/hr/HrPaymentParts).
 */
export function useHrRunMoney({ books }: Pick<FullRun, 'books'>, { how, date, isNeeded = true }: { how: MoneyHow; date: string; isNeeded?: boolean }) {
  const account = useHrMoneyAccount({ how, date, isNeeded: isNeeded && books !== undefined && books.state !== 'NOT_IN_USE' });
  const [isUnpaidThere, setUnpaidThere] = useState(false);
  const needsWord = account.isAsked && books?.state === 'NO_ENTRY';
  const sent: InBooks = { ...account.sent, ...(needsWord && isUnpaidThere ? { unpaidInBooks: true as const } : {}) };
  return { account, needsWord, isUnpaidThere, setUnpaidThere, isReady: account.isReady && (!needsWord || isUnpaidThere), sent };
}
export type HrRunMoney = ReturnType<typeof useHrRunMoney>;
