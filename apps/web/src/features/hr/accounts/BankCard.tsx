import { useEffect, useState, type ReactNode } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { useBankAccounts, type AccountLine, type AccountWay, type BankAccounts } from '@/hooks/use-bank-accounts';
import type { Employee } from '@/hooks/use-employees';
import { getApiErrorCode } from '@/lib/api-error';
import { hasPermission } from '@/lib/permissions';
import { useAuthStore } from '@/store/authStore';
import { formatDate } from '../data/dates';
import { useIsOwnRecord } from '../door/use-hr-can';
import { Details } from '../employees/Details';
import { PAY_HIDDEN_NOTE } from '../employees/form-link';
import { HiddenNumber } from '../employees/HiddenNumber';
import { companyToday } from '../payroll/payroll-format';
import { ChangeList } from '../payroll/waits-note';
import { Button, Card, CardTitle, DetailRow, LoadProblem, Note, TextLink } from '../ui/basics';
import { focusCard } from '../ui/dialogs';
import { AccountDialog, TakeBackAccountDialog } from './AccountDialogs';
import { accountText, endsLike, enteredText, isInRecord, isNone, isUnlisted, waitingOf, WORDS } from './account-text';

/** The bank details of one employee: with the new payroll each account from its day on, otherwise what the record has. */
export function BankCard({ employee }: { employee: Employee }) {
  const accounts = useBankAccounts(employee.id, useAuthStore((s) => hasPermission(s.user, 'payroll:read')));
  // Hidden while the page was open: the accounts loaded before go too.
  if (getApiErrorCode(accounts.error) === 'PAY_HIDDEN') return <Note icon="lock">{PAY_HIDDEN_NOTE}</Note>;
  if (accounts.data) return <AccountsCard employee={employee} accounts={accounts.data} reload={async () => (await accounts.refetch({ throwOnError: true })).data?.lines ?? []} />;
  if (accounts.isError) return <LoadProblem what="list of bank accounts" error={accounts.error} onRetry={() => void accounts.refetch()} />;
  return (
    <Details title="Bank" rows={[
      ['Account number', <HiddenNumber employeeId={employee.id} field="bankAccountNumber" masked={employee.bankAccountNumber} />],
      ['Account holder', employee.bankAccountName], ['IFSC code', employee.bankIfsc], ['UPI id', employee.upiId],
    ]} />
  );
}

const PART = 'border-t border-hr-pressed px-4 py-3';

/** `reload` gives the lines as they are now, and throws when they do not load. */
type AccountsProps = { employee: Employee; accounts: BankAccounts; reload: () => Promise<AccountLine[]> };

/** The record was loaded with the page and the accounts with the tab. Loads it again when it is of another version, once for each. */
function useRecordOf({ version }: BankAccounts, { id, version: loaded }: Employee) {
  const queryClient = useQueryClient();
  useEffect(() => {
    // One that is on its way already is enough, and a window may wait for that one.
    if (loaded !== undefined && loaded !== version) void queryClient.invalidateQueries({ queryKey: ['employees', 'detail', id] }, { cancelRefetch: false });
  }, [queryClient, id, version, loaded]);
}

function AccountsCard({ employee, accounts, reload }: AccountsProps) {
  useRecordOf(accounts, employee);
  const { lines, yes, canChange } = accounts;
  const isOwn = useIsOwnRecord(employee);
  // Here and not beside its line: that one goes when somebody else has taken it back, and the window still has to say so.
  const [open, setOpen] = useState<{ enter: AccountWay } | { takeBack: AccountLine } | null>(null);
  const [showsEarlier, setShowsEarlier] = useState(false);
  const earlier = lines.filter(({ state }) => state === 'PAST');
  const shared = { employeeId: employee.id, name: employee.name, accounts, onClose: () => setOpen(null) };
  return (
    <Card tabIndex={-1} aria-label="Bank">
      <CardTitle>Bank</CardTitle>
      {isOwn && <div className={PART}><Note icon="info">These are your own bank details. Only the Owner can change them.</Note></div>}
      {yes === 'GIVEN' && <div className={PART}><Note icon="check">Said yes to the bank text.</Note></div>}
      {yes === 'MISSING' && (
        <div className={PART}>
          <Note icon="lock">
            This person has not said yes to the bank text of the privacy notice.
            {canChange && <> They answer in the phone app, or you record "Signed on paper" under <TextLink to={`/hr/employees/${encodeURIComponent(employee.id)}?tab=login`} className="hr-foot-strong">Login and phones</TextLink>. Then an account can be entered here.</>}
          </Note>
        </div>
      )}
      {!isUnlisted(lines, employee) && lines.every((line) => line.state === 'PAST' || isNone(line)) && <p className={`hr-sub ${PART}`}>No account is saved. This person can be paid by cheque or cash.</p>}
      {(['BANK', 'UPI'] as const).map((way) => (
        <WayPart key={way} way={way} employee={employee} accounts={accounts} reload={reload} onEnter={() => setOpen({ enter: way })} onTakeBack={(line) => setOpen({ takeBack: line })} />
      ))}
      {earlier.length > 0 && (
        <div className={PART}>
          <Button look="secondary" size="small" aria-expanded={showsEarlier} onClick={() => setShowsEarlier(!showsEarlier)}>{showsEarlier ? 'Hide earlier ones' : 'Show earlier ones'}</Button>
          {showsEarlier && <ul className="mt-3 flex flex-col gap-3">{earlier.map((line) => <li key={line.id}><LineText line={line} /></li>)}</ul>}
        </div>
      )}
      {open && 'enter' in open && <AccountDialog {...shared} way={open.enter} />}
      {open && 'takeBack' in open && <TakeBackAccountDialog {...shared} line={open.takeBack} />}
    </Card>
  );
}

type WayPartProps = AccountsProps & { way: AccountWay; onEnter: () => void; onTakeBack: (line: AccountLine) => void };

/** The bank account, or the UPI ID: what counts today, and what comes. */
function WayPart({ way, employee, accounts: { lines, yes, canChange, waits, changes = [] }, reload, onEnter, onTakeBack }: WayPartProps) {
  const { title, enter, one, none } = WORDS[way];
  const ofWay = lines.filter((line) => line.way === way && line.state !== 'PAST');
  const current = ofWay.find(({ state }) => state === 'CURRENT');
  // Without the yes of the person an account can only be ended.
  const canOnlyEnd = yes === 'MISSING';
  const change = (label: string, run: () => void, name?: string) => (
    // What the button changes can take the button away, so its window gives the keyboard back to the card.
    <Button look="secondary" size="small" aria-label={name} onClick={(event) => { focusCard(event.currentTarget); run(); }}>{label}</Button>
  );
  return (
    <>
      <div className={`flex flex-wrap items-center justify-between gap-4 ${PART}`}>
        <h3 className="hr-sub-strong">{title}</h3>
        {canChange && (canOnlyEnd ? (ofWay.some((line) => !isNone(line)) || waitingOf(way, changes).length > 0) && change(`${none} from a day`, onEnter) : change(enter, onEnter))}
      </div>
      {current && !isNone(current)
        ? <dl>{way === 'BANK' ? <BankRows line={current} lines={lines} employee={employee} reload={reload} /> : <DetailRow label="UPI ID">{current.upi}</DetailRow>}</dl>
        : <p className="hr-sub px-4 pb-4">{way === 'BANK' && isUnlisted(lines, employee) ? 'An older number is not in the list yet. Reload the page a little later.' : 'None today.'}</p>}
      {current && <p className="hr-foot px-4 pb-4 text-hr-muted">{current.from && `Since ${formatDate(current.from)}. `}{enteredText(current)}</p>}
      {ofWay.filter(({ state }) => state === 'COMING').map((line) => (
        <div key={line.id} className={`flex flex-wrap items-start justify-between gap-4 ${PART}`}>
          <LineText line={line} />
          {/* It cannot wait, so only somebody whose changes count at once takes it back. */}
          {canChange && !waits && change('Take it back', () => onTakeBack(line), `Take it back: ${isNone(line) ? none : one} from ${formatDate(line.from!)}`)}
        </div>
      ))}
      <ChangeList label={title} changes={changes.filter(({ kind }) => kind === way)} />
    </>
  );
}

function BankRows({ line, lines, employee, reload }: Pick<AccountsProps, 'employee' | 'reload'> & { line: AccountLine; lines: AccountLine[] }) {
  const isShowable = (among: AccountLine[]) => isInRecord(line, among, employee, companyToday());
  // The accounts are loaded after the number: whatever was changed before it was read is in them.
  async function isRight(full: string) {
    const now = await reload();
    return endsLike(full, line.account!) && now.some(({ id, state }) => id === line.id && state === 'CURRENT') && isShowable(now);
  }
  const number: ReactNode = line.account && (isShowable(lines)
    // With another line comes another number.
    ? <HiddenNumber key={line.id} employeeId={employee.id} field="bankAccountNumber" masked={line.account} isRight={isRight} />
    : <><span className="tabular-nums">{line.account}</span><span className="hr-foot block text-hr-muted">The full number can be shown a little later.</span></>);
  return (
    <>
      <DetailRow label="Account number">{number || 'None'}</DetailRow>
      <DetailRow label="Account holder">{line.holder ?? 'None'}</DetailRow>
      <DetailRow label="IFSC code">{line.ifsc ?? 'None'}</DetailRow>
    </>
  );
}

function LineText({ line }: { line: AccountLine }) {
  return (
    <div className="min-w-0">
      <p className="hr-sub wrap-anywhere">{line.from ? `From ${formatDate(line.from)}` : 'From before'}: {accountText(line)}</p>
      <p className="hr-foot mt-1 text-hr-muted">{enteredText(line)}</p>
    </div>
  );
}
