import { useState } from 'react';
import { HrFold } from '@/components/hr/HrFold';
import { HrFormSheet } from '@/components/hr/HrForm';
import { HrItem, HrLocked, HrNotUpToDate, HrText } from '@/components/hr/HrParts';
import { SelectField } from '@/components/SelectField';
import { StaleNotice } from '@/components/StaleNotice';
import { showToast } from '@/components/Toast';
import { Button } from '@/components/ui';
import type { HrSender } from '@/hooks/use-hr-answers';
import { useHrForm } from '@/hooks/use-hr-form';
import { useBookAccounts } from '@/hooks/use-hr-pay-setup';
import { getApiErrorMessage } from '@/lib/api-error';
import { accountGroups, accountOptions, accountProblems, accountRequest, accountStart, accountText, BOOK_WORDS, changeLabel, type AccountRow, type BookAccounts } from '@/lib/hr/book-accounts';
import { STILL_SENDING } from '@/lib/hr/save-problem';

type Open = { row: AccountRow; accounts: BookAccounts };

/** Which account in the books each kind of line goes to. Nothing while the company has no books in use. The website's AccountsCard. */
export function HrBookAccounts({ mayChange, isOwner, sender }: { mayChange: boolean; isOwner: boolean; sender: HrSender }) {
  const query = useBookAccounts();
  const [open, setOpen] = useState<Open | null>(null);
  const { data } = query;
  if (data === undefined) return query.isError ? <StaleNotice message={getApiErrorMessage(query.error, 'Could not load the accounts in the books.')} onRetry={() => void query.refetch()} /> : null;
  if (!data?.inUse) return null;
  return (
    <>
      <HrText tone="strong">{BOOK_WORDS.title}</HrText>
      <HrText tone="muted">{BOOK_WORDS.about}</HrText>
      <HrNotUpToDate query={query} />
      {accountGroups(data, isOwner).map(({ group, title, rows, missing, isOwners }) => (
        <HrFold key={group} title={title} summary={rows.map(({ name }) => name).join(', ')} statuses={missing > 0 ? ['setup-missing'] : []}>
          {rows.map((row, index) => (
            <HrItem key={row.row} first={index === 0}>
              <HrText tone="strong">{row.name}</HrText>
              <HrText tone="muted">{accountText(row)}</HrText>
              {mayChange && row.mayChange ? <Button label={changeLabel(row)} variant="secondary" size="sm" fullWidth={false} disabled={sender.busy} accessibilityLabel={`${changeLabel(row)} the account of ${row.name}`} onPress={() => setOpen({ row, accounts: data })} /> : null}
            </HrItem>
          ))}
          {mayChange && isOwners ? <HrLocked>{BOOK_WORDS.onlyOwner}</HrLocked> : null}
        </HrFold>
      ))}
      {open ? <AccountSheet {...open} sender={sender} onClose={() => setOpen(null)} /> : null}
    </>
  );
}

function AccountSheet({ row, accounts, sender, onClose }: Open & { sender: HrSender; onClose: () => void }) {
  const form = useHrForm({ start: { accountId: accountStart(row, accounts) }, isTakenOnce: true });
  const { accountId } = form.values;

  async function save() {
    const isSaved = await form.submit(accountProblems(row, accountId), async () => {
      const sent = await sender.send<BookAccounts>(['setup'], accountRequest(row, accountId, accounts));
      if (!sent) return STILL_SENDING;
    });
    if (!isSaved) return;
    showToast(BOOK_WORDS.done);
    onClose();
  }

  return (
    <HrFormSheet title={`Account of ${row.name}`} form={form} label="Save" disabled={form.changed !== null || sender.busy} onSave={() => void save()} onClose={onClose}>
      <SelectField label="Account" placeholder="Choose an account" options={accountOptions(row, accounts)} hint={BOOK_WORDS.hint} {...form.field('accountId')} />
    </HrFormSheet>
  );
}
