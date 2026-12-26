import { useState } from 'react';
import { useMoneyAccounts, type MoneyAccounts } from '@/hooks/use-pay-books';
import type { FullRun } from '@/hooks/use-payroll';
import type { InBooks, PaymentHow } from '@/hooks/use-run-payments';
import { Banner, LoadProblem } from '../../ui/basics';
import { Checkbox, SelectField } from '../../ui/fields';

/** Which bank or cash account of the books the money left, or came back to. Only on a day on which the books are in use. */
type Asked = {
  run: FullRun;
  /** Null: nobody has said it yet. */
  how: PaymentHow | null;
  date: string;
  /** False: nothing is asked, whatever the day is. */
  isNeeded?: boolean;
};

export function useMoneyAccount({ run, how, date, isNeeded = true }: Asked) {
  const mayBeAsked = isNeeded && run.books !== undefined && run.books.state !== 'NOT_IN_USE';
  const query = useMoneyAccounts(mayBeAsked);
  /** Of cash and of the bank apart, so that another way brings its own account. */
  const [picked, setPicked] = useState<Partial<Record<PaymentHow, string>>>({});
  const [isUnpaidThere, setUnpaidThere] = useState(false);
  const { data } = query;
  const isAsked = mayBeAsked && !!data?.inUse && !!data.startsOn && how !== null && date >= data.startsOn;
  const accounts = isAsked ? data.accounts.filter(({ kind }) => kind === kindOf(how)) : [];
  const suggested = how && accounts.find(({ id }) => id === data?.suggested[how])?.id;
  const accountId = (how && picked[how]) ?? suggested ?? '';
  const needsTick = isAsked && run.books?.state === 'NO_ENTRY';
  const wrong: Record<string, string> = isAsked && !accountId ? { booksAccountId: 'Choose an account from the list.' } : {};
  return {
    query, isAsked, accounts, accountId, needsTick, isUnpaidThere, setUnpaidThere, how, startsOn: data?.startsOn ?? null,
    pick: (id: string) => how && setPicked((now) => ({ ...now, [how]: id })),
    /** Nobody can know yet whether something is asked. */
    isWaiting: mayBeAsked && data === undefined,
    isReady: !mayBeAsked || (data !== undefined && (!needsTick || isUnpaidThere)),
    wrong,
    sent: { ...(isAsked && { booksAccountId: accountId }), ...(needsTick && isUnpaidThere && { unpaidInBooks: true as const }) } satisfies InBooks,
  };
}

const kindOf = (how: PaymentHow): MoneyAccounts['accounts'][number]['kind'] => (how === 'CASH' ? 'CASH' : 'BANK');

type FieldProps = { money: ReturnType<typeof useMoneyAccount>; run: FullRun; label: 'Paid from' | 'Came to'; /** Some of the pay is hidden from others. */ isHidden: boolean; error?: string };

export function MoneyAccountField({ money: { query, isAsked, accounts, accountId, pick, how, needsTick, isUnpaidThere, setUnpaidThere, startsOn }, run, label, isHidden, error }: FieldProps) {
  if (query.isError) return <LoadProblem what="accounts in the books" error={query.error} onRetry={() => void query.refetch()} />;
  if (!isAsked) return null;
  const kind = how === 'CASH' ? 'cash' : 'bank';
  return (
    <>
      {accounts.length === 0
        ? <Banner tone="warning" title={`There is no ${kind} account in the books yet. Ask for one in Accounting.`} />
        : <SelectField label={label} helper={`The ${kind} account in the books.`} placeholder="Choose an account" value={accountId} onChange={pick} options={accounts.map(({ id, name }) => ({ value: id, label: name }))} error={error} />}
      {isHidden && <Banner tone="warning" title="Everybody who can open the books sees this amount, but no name." />}
      {needsTick && label === 'Paid from' && (
        <>
          <Checkbox showLabel label="The unpaid salaries stand in the books already, under Net Salary Payable." checked={isUnpaidThere} onChange={setUnpaidThere} />
          <p className="hr-foot text-hr-muted">
            The books do not have this run, because {run.books && startsOn && run.books.day < startsOn ? `${run.type === 'LEAVER' ? 'the last working day was' : 'its month ended'} before they started` : 'it was approved before they were in use'}. If the salaries do not stand there, {run.books?.mayApproveAgain ? 'the Owner can send the run back and approve it again.' : 'ask your accountant to enter them first.'}
          </p>
        </>
      )}
    </>
  );
}
