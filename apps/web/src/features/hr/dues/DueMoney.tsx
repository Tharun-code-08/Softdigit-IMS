import { useState } from 'react';
import { useMoneyAccounts } from '@/hooks/use-pay-books';
import type { Due, PaymentInBooks } from '@/hooks/use-dues';
import { Banner, LoadProblem } from '../ui/basics';
import { Checkbox, SelectField } from '../ui/fields';
import { DUE_KINDS } from './due-text';

/** The server says the same sentence for a due that others do not see. */
const SHOWS = 'Everybody who can open the books sees this payment and what it is for, but no name.';

/** Which account of the books the money left. Only on a day on which the books are in use. `holdsHidden`: the Owner has said that others do not see this payment. */
export function useDueMoney(due: Due, date: string, holdsHidden: boolean) {
  const mayBeAsked = !!due.books;
  const query = useMoneyAccounts(mayBeAsked);
  const [picked, setPicked] = useState('');
  const [isUnpaidThere, setUnpaidThere] = useState(false);
  const [knows, setKnows] = useState(false);
  const { data } = query;
  const isAsked = mayBeAsked && !!data?.inUse && !!data.startsOn && date >= data.startsOn;
  const accounts = isAsked ? data.accounts : [];
  const accountId = picked || (accounts.find(({ id }) => id === data?.suggested.BANK)?.id ?? '');
  const mustKnow = isAsked ? (due.books?.mustKnow ?? (holdsHidden ? SHOWS : null)) : null;
  const needsTick = isAsked && !!due.books?.notThere;
  return {
    query, isAsked, accounts, accountId, pick: setPicked, mustKnow, knows, setKnows, needsTick, isUnpaidThere, setUnpaidThere,
    isReady: !mayBeAsked || (data !== undefined && (!mustKnow || knows) && (!needsTick || isUnpaidThere)),
    problem: isAsked && !accountId ? 'Choose an account from the list.' : '',
    sent: { ...(isAsked && { booksAccountId: accountId }), ...(needsTick && isUnpaidThere && { unpaidInBooks: true as const }), ...(mustKnow && knows && { knowsBooks: true as const }) } satisfies PaymentInBooks,
  };
}

export function DueMoneyFields({ due, money, error }: { due: Due; money: ReturnType<typeof useDueMoney>; error?: string }) {
  const { query, isAsked, accounts, accountId, pick, mustKnow, knows, setKnows, needsTick, isUnpaidThere, setUnpaidThere } = money;
  if (query.isError) return <LoadProblem what="accounts in the books" error={query.error} onRetry={() => void query.refetch()} />;
  if (!isAsked) return null;
  return (
    <>
      {accounts.length === 0
        ? <Banner tone="warning" title="There is no bank or cash account in the books yet. Ask for one in Accounting." />
        : <SelectField label="Paid from" helper="The bank or cash account in the books." placeholder="Choose an account" value={accountId} onChange={pick} options={accounts.map(({ id, name }) => ({ value: id, label: name }))} error={error} />}
      {needsTick && (
        <>
          <Checkbox showLabel label={`The unpaid ${DUE_KINDS[due.kind]} stands in the books already.`} checked={isUnpaidThere} onChange={setUnpaidThere} />
          <p className="hr-foot text-hr-muted">A run behind this made no entry in the books. If the amount does not stand there, ask your accountant to enter it first.</p>
        </>
      )}
      {mustKnow && (
        <>
          <Banner tone="warning" title={mustKnow} />
          <Checkbox showLabel label="I know that" checked={knows} onChange={setKnows} />
        </>
      )}
    </>
  );
}
