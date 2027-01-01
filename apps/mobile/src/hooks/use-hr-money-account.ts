import { useState } from 'react';
import { useMoneyAccounts } from '@/hooks/use-hr-payroll';
import { accountsToChoose, CHOOSE_ACCOUNT, type MoneyHow } from '@/lib/hr/money-accounts';

/**
 * Which account of the books some money left, or came back to, for HrMoneyAccountField (components/hr/HrPayFields). `isNeeded`: false when the day makes no
 * entry whatever it is, such as for a run that is not in the books.
 *
 *   const account = useHrMoneyAccount({ how: form.values.how, date: form.values.date });
 *   form.submit({ ...problems, ...account.wrong }, () => sender.send([id], { path, body: { ...values, ...account.sent } }))
 *
 * `booksAccountId` belongs into the `fields` of the form, and the button waits for `isReady`.
 */
export function useHrMoneyAccount({ how, date, isNeeded = true }: { how: MoneyHow; date: string; isNeeded?: boolean }) {
  const { data, isError, refetch } = useMoneyAccounts(isNeeded);
  // For each way of paying apart, so that another way brings its own account.
  const [picked, setPicked] = useState<Partial<Record<Exclude<MoneyHow, null>, string>>>({});
  const { isAsked, accounts, suggested } = accountsToChoose(isNeeded ? data ?? undefined : undefined, { how, date });
  const accountId = (how ? picked[how] : undefined) ?? suggested;
  const wrong: Record<string, string> = isAsked && !accountId ? { booksAccountId: CHOOSE_ACCOUNT } : {};
  const sent: { booksAccountId?: string } = isAsked ? { booksAccountId: accountId } : {};
  return {
    how,
    isAsked,
    accounts,
    accountId,
    pick: (id: string) => {
      if (how) setPicked((now) => ({ ...now, [how]: id }));
    },
    /** False: nobody can know yet whether something is asked. */
    isReady: !isNeeded || data !== undefined,
    /** The first day of the books. */
    startsOn: data?.startsOn ?? null,
    /** The accounts did not load. */
    retry: isNeeded && isError && data === undefined ? () => void refetch() : null,
    wrong,
    sent,
  };
}
export type HrMoneyAccount = ReturnType<typeof useHrMoneyAccount>;
