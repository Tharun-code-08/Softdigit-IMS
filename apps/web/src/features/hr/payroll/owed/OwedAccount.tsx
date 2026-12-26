import { useState } from 'react';
import { useMoneyAccounts } from '@/hooks/use-pay-books';
import type { PaidBackHow } from '@/hooks/use-advances';
import { Banner, LoadProblem } from '../../ui/basics';
import { SelectField } from '../../ui/fields';

/**
 * Which bank or cash account of the books an advance left, or money came back to outside a run. `how`: null while nobody says it, so any
 * account fits. `isNeeded`: false when the day makes no entry anyway.
 */
export function useOwedAccount({ how, date, isNeeded = true }: { how: PaidBackHow | null; date: string; isNeeded?: boolean }) {
  const query = useMoneyAccounts(isNeeded);
  // Of cash and of the bank apart, so that another way brings its own account.
  const [picked, setPicked] = useState<Record<string, string>>({});
  const { data } = query;
  const isAsked = isNeeded && !!data?.inUse && !!data.startsOn && date >= data.startsOn;
  const kind = how && (how === 'CASH' ? 'CASH' : 'BANK');
  const accounts = isAsked ? data.accounts.filter((account) => !kind || account.kind === kind) : [];
  const accountId = picked[how ?? ''] ?? accounts.find(({ id }) => id === data?.suggested[how ?? 'BANK'])?.id ?? '';
  return {
    query, isAsked, accounts, accountId, pick: (id: string) => setPicked((now) => ({ ...now, [how ?? '']: id })),
    /** Null: the server has no books, or does not know them. */
    isReady: !isNeeded || data !== undefined,
    wrong: (isAsked && !accountId ? { booksAccountId: 'Choose an account from the list.' } : {}) as Record<string, string>,
    sent: isAsked ? { booksAccountId: accountId } : {},
  };
}

export function OwedAccountField({ account: { query, isAsked, accounts, accountId, pick }, label, error }: { account: ReturnType<typeof useOwedAccount>; label: 'Paid from' | 'Came to'; error?: string }) {
  if (query.isError) return <LoadProblem what="accounts in the books" error={query.error} onRetry={() => void query.refetch()} />;
  if (!isAsked) return null;
  if (accounts.length === 0) return <Banner tone="warning" title="There is no such account in the books yet. Ask for one in Accounting." />;
  return (
    <SelectField
      label={label} helper="In the books. Everybody who can open them sees the amount, but no name." placeholder="Choose an account" value={accountId} onChange={pick}
      options={accounts.map(({ id, name }) => ({ value: id, label: name }))} error={error}
    />
  );
}
