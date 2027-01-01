import { useEffect, useState } from 'react';
import { router, Stack } from 'expo-router';
import { useQueryClient } from '@tanstack/react-query';
import { DetailField } from '@/components/DetailField';
import { DetailSkeleton } from '@/components/DetailSkeleton';
import { ErrorState } from '@/components/ErrorState';
import { HrAccountSheet, HrTakeBackAccountSheet } from '@/components/hr/HrAccountSheets';
import { HrEmployeeHead, HrFactList } from '@/components/hr/HrEmployeePage';
import { HrHiddenNumber } from '@/components/hr/HrHiddenNumber';
import { HrRow } from '@/components/hr/HrLinks';
import { HrButtons, HrItem, HrLocked, HrNoScreenshots, HrNotUpToDate, HrSection, HrText } from '@/components/hr/HrParts';
import { HrPayHidden } from '@/components/hr/HrPayHidden';
import { HrChangeList } from '@/components/hr/HrWaitsNote';
import { Button } from '@/components/ui';
import { useHrRights } from '@/hooks/use-hr-access';
import { useHrSender } from '@/hooks/use-hr-answers';
import { useAccountsOfPerson } from '@/hooks/use-hr-employee-facts';
import { useBankAccounts } from '@/hooks/use-hr-pay-people';
import { usePayRights, usePaySetup } from '@/hooks/use-hr-payroll';
import { getApiErrorMessage } from '@/lib/api-error';
import { ACCOUNT_WORDS, BANK_WORDS, enteredText, enterLabel, isInRecord, isNone, isNumberOf, isUnlisted, notPast, startsText, WAYS } from '@/lib/hr/account-text';
import { CHANGE_WORDS } from '@/lib/hr/change-words';
import { companyToday } from '@/lib/hr/clock';
import { formatDate } from '@/lib/hr/dates';
import type { AccountLine, AccountWay, BankAccounts } from '@/lib/hr/employee-pay-types';
import { PAY_HIDDEN_NOTE, recordRights } from '@/lib/hr/employee-record';
import { PAY_TYPES } from '@/lib/hr/employee-status';
import type { Employee } from '@/lib/hr/employee-types';
import { hrKeys, PAY_CHANGES } from '@/lib/hr/hr-keys';
import { employeePath } from '@/lib/hr/hr-links';
import { bankPath, employeeFormPage, salaryPath } from '@/lib/hr/hr-pages';
import { labelOf } from '@/lib/hr/job-text';
import { isHiddenNow } from '@/lib/hr/pay-hidden';
import { hasWaitingAccount } from '@/lib/hr/pay-types';
import { rupees } from '@/lib/hr/payroll-format';
import { useAuthStore } from '@/store/authStore';

/**
 * Where the salary of a person goes: with the new payroll each account from its day on, otherwise what the record has. Somebody can see bank
 * details and no pay, and the other way round. For the Owner also who sees the pay. The website's tab "Bank and pay".
 */
export function HrEmployeeBank({ employee }: { employee: Employee }) {
  const { readOnly, of } = usePayRights();
  const { sees, seesAccounts, isHidden } = of(employee);
  const { canHidePay } = recordRights(employee, useHrRights(), useAuthStore((s) => s.user));
  const { data: setup, isError, error, refetch } = usePaySetup('', sees);
  const head = (
    <>
      <HrNoScreenshots />
      <HrEmployeeHead employee={employee} isLink />
    </>
  );
  if (!sees && !seesAccounts) return <>{head}<HrLocked>{isHidden ? PAY_HIDDEN_NOTE : 'Bank details and pay are for the people who may see them.'}</HrLocked></>;
  // Only somebody who sees pay is told whether there is a list of accounts.
  if (!sees) return <>{head}<InRecord employee={employee} /></>;
  if (setup === undefined) return <>{head}{isError ? <ErrorState message={getApiErrorMessage(error, 'Could not load payroll.')} onRetry={() => void refetch()} /> : <DetailSkeleton />}</>;
  return (
    <>
      {head}
      {/* Called so on the record too, for somebody who sees no bank details. */}
      {seesAccounts ? null : <Stack.Screen options={{ title: 'Pay' }} />}
      {!seesAccounts ? <HrText tone="muted">Bank details are for the Owner, HR and whoever the Owner lets see them.</HrText> : setup ? <Listed employee={employee} /> : <InRecord employee={employee} />}
      {setup ? <HrSection><HrRow title="Salary" to={salaryPath(employee.id)} /></HrSection> : <OldPay employee={employee} />}
      {canHidePay ? <HrPayHidden employee={employee} canChange={!readOnly} /> : null}
    </>
  );
}

/** On the other pages about the pay of a person, while an account waits for the Owner. */
export function HrBankWaits({ employee }: { employee: Employee }) {
  const { sees, seesAccounts } = usePayRights().of(employee);
  const accounts = useAccountsOfPerson(employee.id, sees && seesAccounts);
  if (!sees || !seesAccounts || isHiddenNow(accounts.error) || !hasWaitingAccount(accounts.data)) return null;
  return (
    <HrSection warning>
      <HrText>{CHANGE_WORDS.bankOfPerson}</HrText>
      <HrRow title="Open Bank and pay" to={bankPath(employee.id)} />
    </HrSection>
  );
}

/** In a company without the new payroll, where the form of the record changes them. */
function InRecord({ employee }: { employee: Employee }) {
  const { id, name, bankAccountNumber, bankAccountName, bankIfsc, upiId } = employee;
  const rights = useHrRights();
  const { readOnly } = usePayRights();
  const { canEdit, isOwn } = recordRights(employee, rights, useAuthStore((s) => s.user));
  return (
    <HrSection title="Bank">
      <HrHiddenNumber employeeId={id} field="bankAccountNumber" label="Account number" masked={bankAccountNumber} />
      {([['Account holder', bankAccountName], ['IFSC code', bankIfsc], ['UPI id', upiId]] as const).map(([label, value]) => <DetailField key={label} label={label} value={value || 'None'} />)}
      {isOwn ? <HrText tone="muted">{BANK_WORDS.own}</HrText> : null}
      {canEdit && !isOwn && !readOnly ? <HrButtons><Button label="Edit" icon="create-outline" variant="secondary" size="sm" fullWidth={false} accessibilityLabel={`Edit ${name}`} onPress={() => router.push(employeeFormPage(id))} /></HrButtons> : null}
    </HrSection>
  );
}

const OldPay = ({ employee: { id, payType, basicSalary } }: { employee: Employee }) => (
  <HrFactList title="Pay" facts={[['Pay basis', payType && labelOf(PAY_TYPES, payType)], ['Basic pay, for your records', basicSalary ? rupees(basicSalary) : undefined]]}>
    <HrRow title="Pay structure" to={salaryPath(id)} />
  </HrFactList>
);

function Listed({ employee }: { employee: Employee }) {
  const query = useBankAccounts(employee.id, true);
  // Hidden while the page was open: the accounts loaded before go too, and the window over them.
  if (isHiddenNow(query.error)) return <HrLocked>{PAY_HIDDEN_NOTE}</HrLocked>;
  const { data: accounts } = query;
  if (accounts === undefined) return query.isError ? <ErrorState message={getApiErrorMessage(query.error, 'Could not load the bank accounts.')} onRetry={() => void query.refetch()} /> : <DetailSkeleton />;
  if (accounts === null) return <InRecord employee={employee} />;
  /** The lines of now, from the server. */
  const readAgain = async () => (await query.refetch({ throwOnError: true })).data?.lines ?? [];
  return (
    <>
      <HrNotUpToDate query={query} />
      <Accounts employee={employee} accounts={accounts} isOld={query.isRefetchError} readAgain={readAgain} />
    </>
  );
}

/** The record was loaded with the page and the accounts after it. It is read again when it is of another version, once for each. */
function useRecordOf({ version }: BankAccounts, { id, version: loaded }: Employee) {
  const queryClient = useQueryClient();
  useEffect(() => {
    // One that is on its way already is enough.
    if (loaded !== undefined && loaded !== version) void queryClient.invalidateQueries({ queryKey: hrKeys.employee(id) }, { cancelRefetch: false });
  }, [queryClient, id, version, loaded]);
}

type AccountsProps = { employee: Employee; accounts: BankAccounts; readAgain: () => Promise<readonly AccountLine[]> };
/** The window over the page, with the accounts as they were when it opened. Here and not beside its line, which can be gone by then. */
type OpenWindow = { accounts: BankAccounts } & ({ enter: AccountWay } | { takeBack: AccountLine });

function Accounts({ employee, accounts, isOld, readAgain }: AccountsProps & { isOld: boolean }) {
  useRecordOf(accounts, employee);
  const { id, name } = employee;
  const { lines, yes } = accounts;
  const { readOnly, of } = usePayRights();
  const sender = useHrSender(PAY_CHANGES);
  const [open, setOpen] = useState<OpenWindow | null>(null);
  const [showsEarlier, setShowsEarlier] = useState(false);
  const canChange = accounts.canChange && !readOnly;
  const earlier = lines.filter(({ state }) => state === 'PAST');
  const shared = { person: { id, name }, sender, onClose: () => setOpen(null) };
  const saysNothingSaved = !isUnlisted(lines, employee) && lines.every((line) => line.state === 'PAST' || isNone(line));
  return (
    <>
      {of(employee).isOwn ? <HrLocked>{BANK_WORDS.own}</HrLocked> : null}
      {accounts.canChange && readOnly ? <HrLocked>Your workspace is read-only, so nothing can be changed here.</HrLocked> : null}
      {yes === 'GIVEN' ? <HrText tone="muted">{BANK_WORDS.saidYes}</HrText> : null}
      {yes === 'MISSING' ? (
        <HrSection warning>
          <HrText>{canChange ? `${BANK_WORDS.noYes} ${BANK_WORDS.howYes}` : BANK_WORDS.noYes}</HrText>
          {canChange ? <HrRow title="Login and phones" to={employeePath(id, 'login')} /> : null}
        </HrSection>
      ) : null}
      {saysNothingSaved ? <HrText>{BANK_WORDS.nothingSaved}</HrText> : null}
      {WAYS.map((way) => (
        <Way
          key={way}
          way={way}
          employee={employee}
          accounts={{ ...accounts, canChange }}
          readAgain={readAgain}
          disabled={sender.busy || isOld}
          onEnter={() => setOpen({ accounts, enter: way })}
          onTakeBack={(line) => setOpen({ accounts, takeBack: line })}
        />
      ))}
      {earlier.length > 0 ? (
        <HrSection>
          {showsEarlier ? earlier.map((line, index) => <HrItem key={line.id} first={index === 0}><LineText line={line} /></HrItem>) : null}
          <HrButtons><Button label={showsEarlier ? 'Hide earlier ones' : 'Show earlier ones'} variant="ghost" size="sm" fullWidth={false} onPress={() => setShowsEarlier((now) => !now)} /></HrButtons>
        </HrSection>
      ) : null}
      {open && 'enter' in open ? <HrAccountSheet {...shared} accounts={open.accounts} way={open.enter} /> : null}
      {open && 'takeBack' in open ? <HrTakeBackAccountSheet {...shared} accounts={open.accounts} line={open.takeBack} /> : null}
    </>
  );
}

/** The bank account, or the UPI ID: what counts today, and what comes. */
function Way({ way, employee, accounts, readAgain, disabled, onEnter, onTakeBack }: AccountsProps & { way: AccountWay; disabled: boolean; onEnter: () => void; onTakeBack: (line: AccountLine) => void }) {
  const { lines, canChange, waits, changes = [] } = accounts;
  const { title, one, none } = ACCOUNT_WORDS[way];
  const ofWay = notPast(way, lines);
  const current = ofWay.find(({ state }) => state === 'CURRENT');
  const enter = enterLabel(way, accounts);
  return (
    <HrSection title={title}>
      {!current || isNone(current) ? <HrText>{way === 'BANK' && isUnlisted(lines, employee) ? BANK_WORDS.notListed : BANK_WORDS.noneToday}</HrText>
        : way === 'BANK' ? <Bank line={current} lines={lines} employee={employee} readAgain={readAgain} /> : <DetailField label="UPI ID" value={current.upi} />}
      {current ? <HrText tone="muted">{`${current.from ? `Since ${formatDate(current.from)}. ` : ''}${enteredText(current)}`}</HrText> : null}
      {ofWay.filter(({ state }) => state === 'COMING').map((line) => (
        <HrItem key={line.id} first={false}>
          <LineText line={line} />
          {/* It cannot wait for the Owner, so only somebody whose changes count at once takes it back. */}
          {canChange && !waits ? <HrButtons><Button label="Take it back" variant="secondary" size="sm" fullWidth={false} disabled={disabled} accessibilityLabel={`Take it back: ${isNone(line) ? none : one} from ${formatDate(line.from ?? '')}`} onPress={() => onTakeBack(line)} /></HrButtons> : null}
        </HrItem>
      ))}
      <HrChangeList changes={changes.filter(({ kind }) => kind === way)} />
      {enter ? <HrButtons><Button label={enter} variant="secondary" size="sm" fullWidth={false} disabled={disabled} onPress={onEnter} /></HrButtons> : null}
    </HrSection>
  );
}

function Bank({ line, lines, employee, readAgain }: { line: AccountLine; lines: readonly AccountLine[]; employee: Employee; readAgain: AccountsProps['readAgain'] }) {
  // The accounts are read after the number, so whatever was changed before it was read is in them.
  async function check(full: string) {
    if (!isNumberOf(line, full, await readAgain(), employee, companyToday())) throw new Error(BANK_WORDS.justChanged);
  }
  return (
    <>
      {/* With another line comes another number, so the one that is shown goes with its line. */}
      {line.account && !isInRecord(line, lines, employee, companyToday()) ? (
        <>
          <DetailField label="Account number" value={line.account} />
          <HrText tone="muted">{BANK_WORDS.fullLater}</HrText>
        </>
      ) : <HrHiddenNumber key={line.id} employeeId={employee.id} field="bankAccountNumber" label="Account number" masked={line.account} check={check} />}
      <DetailField label="Account holder" value={line.holder ?? 'None'} />
      <DetailField label="IFSC code" value={line.ifsc ?? 'None'} />
    </>
  );
}

function LineText({ line }: { line: AccountLine }) {
  return (
    <>
      <HrText>{startsText(line)}</HrText>
      <HrText tone="muted">{enteredText(line)}</HrText>
    </>
  );
}
