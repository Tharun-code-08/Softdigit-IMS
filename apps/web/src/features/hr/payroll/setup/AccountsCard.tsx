import { useState } from 'react';
import { useBookAccounts, useSetBookAccount, type AccountRow, type BookAccounts, type RowGroup } from '@/hooks/use-pay-books';
import { useAuthStore } from '@/store/authStore';
import { Button, Card, CardTitle, LoadProblem, Note } from '../../ui/basics';
import { SelectField } from '../../ui/fields';
import { SetupWindow, useSetupForm } from './setup-window';

const GROUPS: [RowGroup, string][] = [['COST', 'What pay costs'], ['OWED', 'What is owed'], ['DEDUCTION', 'Deductions'], ['ADVANCE', 'Advances']];
/** Once payments look for them there, only the Owner changes these. */
const KEPT: readonly RowGroup[] = ['OWED', 'ADVANCE'];

/** Which account in the books each kind of line goes to. Not there while the company has no books in use. */
export function AccountsCard({ mayChange }: { mayChange: boolean }) {
  const accounts = useBookAccounts();
  const isOwner = useAuthStore((s) => s.user?.role === 'OWNER');
  const [changing, setChanging] = useState<{ row: AccountRow; accounts: BookAccounts } | null>(null);
  const { data } = accounts;
  if (accounts.isError) return <LoadProblem what="accounts in the books" error={accounts.error} onRetry={() => void accounts.refetch()} />;
  if (!data?.inUse) return null;
  return (
    <Card aria-label="Accounts in the books">
      <CardTitle>Accounts in the books</CardTitle>
      <p className="hr-sub border-t border-hr-pressed px-4 py-3 text-hr-muted">
        A run goes into the books when it is approved, dated the last day of its month, or for a last pay the last working day. Runs of the payroll of before never do.
      </p>
      {GROUPS.map(([group, title]) => {
        const rows = data.rows.filter((row) => row.group === group);
        return rows.length > 0 && (
          <section key={group} aria-label={title}>
            <h3 className="hr-sub-strong bg-hr-subtle px-4 py-2.5">{title}</h3>
            <ul>{rows.map((row) => <Row key={row.row} row={row} onChange={mayChange && row.mayChange ? () => setChanging({ row, accounts: data }) : undefined} />)}</ul>
            {mayChange && !isOwner && KEPT.includes(group) && rows.some((row) => !row.mayChange) && <div className="px-4 py-3"><Note icon="lock">Only the Owner changes this.</Note></div>}
          </section>
        );
      })}
      {changing && <AccountDialog {...changing} onClose={() => setChanging(null)} />}
    </Card>
  );
}

function Row({ row: { name, account, isStart, canPost }, onChange }: { row: AccountRow; onChange?: () => void }) {
  const isThere = account !== null && canPost;
  return (
    <li className="flex items-start justify-between gap-4 border-t border-hr-pressed px-4 py-3 first:border-t-0">
      <span className="min-w-0 flex-1">
        <span className="hr-body-medium block break-words">{name}</span>
        <span className={isThere ? 'hr-foot block break-words text-hr-muted' : 'hr-foot block break-words text-hr-danger'}>{isThere ? `${account.name}${isStart ? ', start value' : ''}` : 'No account yet'}</span>
      </span>
      {onChange && <Button look="tertiary" size="small" aria-label={`${isThere ? 'Change' : 'Choose'} the account of ${name}`} onClick={onChange}>{isThere ? 'Change' : 'Choose'}</Button>}
    </li>
  );
}

/** A list cannot have an entry without a value. */
const START = 'START';

function AccountDialog({ row: { row, name, group, account, isStart }, accounts: { version, choices }, onClose }: { row: AccountRow; accounts: BookAccounts; onClose: () => void }) {
  const form = useSetupForm(useSetBookAccount(), onClose);
  // One that takes no entries any more is not in the list, so somebody has to choose.
  const now = isStart ? (account ? START : '') : choices[group].find(({ id }) => id === account?.id)?.id ?? '';
  const [chosen, setChosen] = useState(now);
  const options = [{ value: START, label: isStart && account ? `Start value: ${account.name}` : 'Start value' }, ...choices[group].map((one) => ({ value: one.id, label: one.name }))];
  return (
    <SetupWindow
      title={`Account of ${name}`}
      form={form}
      onClose={onClose}
      onSubmit={() => void form.submit({ row, accountId: chosen === START ? null : chosen, version }, { done: 'Account saved', fields: ['accountId'], wrong: chosen && !(chosen === START && isStart && !account) ? {} : { accountId: 'Choose an account from the list.' } })}
    >
      <SelectField label="Account" helper="This counts from the next entry on. Entries that stand do not move." placeholder="Choose an account" value={chosen} onChange={setChosen} options={options} error={form.problem.fields.accountId} />
    </SetupWindow>
  );
}
