import { useState } from 'react';
import { Stack } from 'expo-router';
import { DetailSkeleton } from '@/components/DetailSkeleton';
import { ErrorState } from '@/components/ErrorState';
import { HrCoverCard, type HrProposal } from '@/components/hr/HrCoverCard';
import { HrEsiSheet, HrFactsSheet, HrPfSheet } from '@/components/hr/HrCoverSheets';
import { HrBankWaits } from '@/components/hr/HrEmployeeBank';
import { HrEmployeeHead, HrFactList } from '@/components/hr/HrEmployeePage';
import { HrRow } from '@/components/hr/HrLinks';
import { HrButtons, HrLocked, HrNoScreenshots, HrNotUpToDate, HrSection, HrText } from '@/components/hr/HrParts';
import { HrPaidPerHour, HrPayLines } from '@/components/hr/HrPayLines';
import { HrEndPaySheet, HrSetPaySheet } from '@/components/hr/HrPaySheets';
import { HrPayYesSheet } from '@/components/hr/HrPayYesSheet';
import { HrTaxCard, HrTaxSheet } from '@/components/hr/HrTaxCard';
import { HrChangeList } from '@/components/hr/HrWaitsNote';
import { Button } from '@/components/ui';
import { useHrAddress } from '@/hooks/use-hr-address';
import { useHrSender } from '@/hooks/use-hr-answers';
import { readEmployeePay, readPayLines, useEmployeePay, usePayLines } from '@/hooks/use-hr-pay-people';
import { useAskedMonth, usePayRights, usePaySetup } from '@/hooks/use-hr-payroll';
import { getApiErrorMessage } from '@/lib/api-error';
import { MONTH } from '@/lib/hr/address';
import type { HrRequest } from '@/lib/hr/answer-request';
import { companyToday } from '@/lib/hr/clock';
import { acceptRequest, COVER_WORDS, FACT_WORDS, factNotes, factRows, monthsFor, notAccepted } from '@/lib/hr/cover-form';
import { dayPart } from '@/lib/hr/employee-form';
import type { AcceptedPerson, CoversAccepted, EmployeePay, HalfYearTax, PayLine, StructureLine } from '@/lib/hr/employee-pay-types';
import { PAY_HIDDEN_NOTE } from '@/lib/hr/employee-record';
import type { Employee } from '@/lib/hr/employee-types';
import { PAY_CHANGES } from '@/lib/hr/hr-keys';
import { PAY_PARTS_PATH } from '@/lib/hr/hr-pages';
import { isHiddenNow } from '@/lib/hr/pay-hidden';
import { noKindText, oldPayText, PAY_WORDS, wholeMonthText, type PayAbout } from '@/lib/hr/pay-line-form';
import type { EsiKind, PaySetup, PfKind } from '@/lib/hr/pay-types';
import { ESI_NOT_TOLD, esiLineText, esiText, openText, payText, pfLineText, pfText } from '@/lib/hr/salary-text';
import { confirmTaxRequest, confirmTaxText, decidedText, takeBackTaxRequest, TAX_WORDS, taxSteps, taxTitle, type TaxOpenFor } from '@/lib/hr/tax-text';

/** What one person is paid, and whether they are in PF and in ESI. Without the new payroll these are their pay lines. The website's salary/SalaryTab and payroll/StructuresPage. */
export function HrEmployeeSalary({ employee }: { employee: Employee }) {
  const { sees } = usePayRights().of(employee);
  const { data: setup, isError, error, refetch } = usePaySetup('', sees);
  return (
    <>
      <HrNoScreenshots />
      <HrEmployeeHead employee={employee} isLink />
      {!sees ? <HrLocked>{PAY_HIDDEN_NOTE}</HrLocked>
        // The older way of setting pay only once it is known that the company has no other.
        : setup === undefined ? (isError ? <ErrorState message={getApiErrorMessage(error, 'Could not load payroll.')} onRetry={() => void refetch()} /> : <DetailSkeleton />)
          : setup ? <><HrBankWaits employee={employee} /><Salary employee={employee} setup={setup} /></> : <OldPay employee={employee} />}
    </>
  );
}

/** A run that led here names its month, because that is the month the missing pay is for. */
const useRunMonth = () => useHrAddress({ month: MONTH }).asked.month ?? null;
const joiningDayOf = ({ joiningDate }: Employee) => dayPart(joiningDate) || null;

/** The window over the page, with everything as it was when it opened: the page behind it reads the pay again. */
type YesWindow = { title: string; follows: string[]; label: string; done: string; request: HrRequest; isProposal?: true };
type OpenWindow =
  | { what: 'SET'; about: Omit<PayAbout, 'parts' | 'today'> }
  | { what: 'END'; line: PayLine }
  | { what: 'PF'; pf: NonNullable<EmployeePay['pf']>; version: number }
  | { what: 'ESI'; esi: NonNullable<EmployeePay['esi']>; version: number }
  | { what: 'FACTS'; facts: NonNullable<EmployeePay['facts']>; version: number }
  | { what: 'TAX'; of: HalfYearTax; openFor: TaxOpenFor; version: number }
  | ({ what: 'YES' } & YesWindow);

function Salary({ employee, setup }: { employee: Employee; setup: PaySetup }) {
  const { id, name } = employee;
  const rights = usePayRights();
  const { changes: maySetPay, isOwn } = rights.of(employee);
  const runMonth = useRunMonth();
  const { months, asked } = useAskedMonth(setup.firstMonth);
  const query = useEmployeePay(id, asked);
  const sender = useHrSender(PAY_CHANGES);
  const [open, setOpen] = useState<OpenWindow | null>(null);
  const close = () => setOpen(null);

  // Hidden while the page was open: the amounts loaded before go too, and the window over them.
  if (isHiddenNow(query.error)) return <HrLocked>{PAY_HIDDEN_NOTE}</HrLocked>;
  const { data: pay } = query;
  if (!pay) return query.isError ? <ErrorState message={getApiErrorMessage(query.error, 'Could not load the pay.')} onRetry={() => void query.refetch()} /> : <DetailSkeleton />;

  const { version, firstMonth, pf, esi, facts, tax, tellsEsi } = pay;
  const mayDecide = pay.canChange && !rights.readOnly;
  // The next change needs the version and the lines that come after this one.
  const disabled = sender.busy || query.isRefetchError;
  const joiningDay = joiningDayOf(employee);
  const shared = { person: { id, name }, sender, onClose: close };
  const ofCover = { ...shared, months: monthsFor(months, firstMonth, joiningDay), asked };
  const sending = { employeeId: id, version, month: asked };

  /** Exactly the proposal on the page goes back. */
  const accept = (scheme: 'PF' | 'ESI', title: string, why: string, shown: Pick<AcceptedPerson, 'pf' | 'esi'>) =>
    setOpen({ what: 'YES', title: `Accept what is proposed about ${scheme}?`, follows: [`${title}.`, why], label: 'Accept', done: COVER_WORDS.accepted, request: acceptRequest([{ employeeId: id, version, ...shown }]), isProposal: true });
  const acceptPf = ({ month, cover }: HrProposal<PfKind>) => {
    if (pf?.open) accept('PF', openText(pf.open, pfText), pf.open.why, { pf: { month, cover }, esi: null });
  };
  const acceptEsi = (proposal: HrProposal<EsiKind>) => {
    if (esi?.open) accept('ESI', openText(esi.open, esiText), esi.open.why, { pf: null, esi: proposal });
  };
  function stepTax(step: 'CONFIRM' | 'TAKE_BACK' | TaxOpenFor, of: HalfYearTax) {
    if (step === 'CONFIRM') setOpen({ what: 'YES', title: 'Confirm professional tax?', follows: [`${taxTitle(of)}.`, of.why, ...[confirmTaxText(of)].flatMap((text) => text ?? [])], label: taxSteps(of).confirm ?? 'Confirm', done: TAX_WORDS.confirmed, request: confirmTaxRequest(of, sending) });
    else if (step === 'TAKE_BACK') setOpen({ what: 'YES', title: 'Take the choice back?', follows: [`${taxTitle(of)}.`, ...[decidedText(of)].flatMap((text) => (text ? `${text}.` : []))], label: TAX_WORDS.takeBack, done: TAX_WORDS.takenBack, request: takeBackTaxRequest(of, sending) });
    else setOpen({ what: 'TAX', of, openFor: step, version });
  }

  return (
    <>
      <HrNotUpToDate query={query} />
      {isOwn ? <HrLocked>{PAY_WORDS.own}</HrLocked> : null}
      {rights.readOnly ? <HrLocked>Your workspace is read-only, so nothing can be changed here.</HrLocked> : null}
      <PayNow pay={pay} employeeId={id} onSet={maySetPay ? () => setOpen({ what: 'SET', about: { hasNew: true, lines: pay.lines, payType: pay.payType, firstMonth, joiningDay, runMonth } }) : undefined} disabled={disabled} />
      <HrPayLines lines={pay.lines} name={name} textOf={payText} hasNew disabled={disabled} onEnd={maySetPay ? (line) => setOpen({ what: 'END', line }) : undefined} />
      <HrCoverCard scheme="PF" tellsOpen={tellsEsi} about={pf} mayDecide={mayDecide} disabled={disabled} textOf={pfText} lineText={pfLineText} onAccept={acceptPf} onDecide={() => pf && setOpen({ what: 'PF', pf, version })} />
      <HrCoverCard scheme="ESI" notTold={tellsEsi ? undefined : ESI_NOT_TOLD} tellsOpen about={esi} mayDecide={mayDecide} disabled={disabled} textOf={esiText} lineText={(line) => esiLineText(line, companyToday())} onAccept={acceptEsi} onDecide={() => esi && setOpen({ what: 'ESI', esi, version })} />
      {tax ? <HrTaxCard tax={tax} freeReason={facts?.ptFreeReason ?? null} isOwn={isOwn} mayDecide={mayDecide} disabled={disabled} onStep={stepTax} /> : null}
      {facts ? (
        <HrFactList title={FACT_WORDS.title} facts={factRows(facts)}>
          {factNotes(facts).map((text) => <HrText key={text}>{text}</HrText>)}
          {mayDecide ? <HrButtons><Button label="Change" variant="secondary" size="sm" fullWidth={false} disabled={disabled} accessibilityLabel="Change the facts" onPress={() => setOpen({ what: 'FACTS', facts, version })} /></HrButtons> : null}
        </HrFactList>
      ) : null}

      {open?.what === 'SET' ? <HrSetPaySheet {...shared} about={open.about} waits={pay.waits === true} readLines={async () => (await readEmployeePay(id, asked)).lines} /> : null}
      {open?.what === 'END' ? <HrEndPaySheet {...shared} line={open.line} hasNew waits={pay.waits === true} readLines={async () => (await readEmployeePay(id, asked)).lines} /> : null}
      {open?.what === 'PF' ? <HrPfSheet {...ofCover} pf={open.pf} version={open.version} /> : null}
      {open?.what === 'ESI' ? <HrEsiSheet {...ofCover} esi={open.esi} version={open.version} /> : null}
      {open?.what === 'FACTS' ? <HrFactsSheet {...ofCover} facts={open.facts} version={open.version} /> : null}
      {open?.what === 'TAX' ? <HrTaxSheet {...shared} of={open.of} openFor={open.openFor} version={open.version} month={asked} /> : null}
      {open?.what === 'YES' ? <HrPayYesSheet title={open.title} about={name} follows={open.follows} label={open.label} done={open.done} request={open.request} notDone={open.isProposal ? (answer) => notAccepted(answer as CoversAccepted) : undefined} sendAs={id} sender={sender} onClose={close} /> : null}
    </>
  );
}

function PayNow({ pay: { payType, wholeMonth, withoutKind, changes = [] }, employeeId, disabled, onSet }: { pay: EmployeePay; employeeId: string; disabled: boolean; /** Left out for whoever may not. */ onSet?: () => void }) {
  const isPerHour = payType === 'HOURLY';
  return (
    <>
      {isPerHour ? <HrPaidPerHour employeeId={employeeId} title={PAY_WORDS.earningPerHour} /> : null}
      <HrSection title="Pay">
        <HrText tone="strong">{isPerHour ? PAY_WORDS.hourly : PAY_WORDS.monthly}</HrText>
        {wholeMonth ? <HrText>{wholeMonthText(wholeMonth)}</HrText> : null}
        {withoutKind.length > 0 ? (
          <>
            <HrText>{noKindText(withoutKind)}</HrText>
            <HrRow title="Open pay parts" to={PAY_PARTS_PATH} />
          </>
        ) : null}
        <HrChangeList changes={changes} />
        {onSet ? <HrButtons><Button label="Set pay" icon="add-outline" size="sm" fullWidth={false} disabled={disabled} onPress={onSet} /></HrButtons> : null}
      </HrSection>
    </>
  );
}

/** The pay lines of a company without the new payroll, and while that is switched off: an amount has no reason there. */
function OldPay({ employee }: { employee: Employee }) {
  const { id, name } = employee;
  const rights = usePayRights();
  const { changes: mayChange, isOwn } = rights.of(employee);
  const runMonth = useRunMonth();
  const query = usePayLines(id);
  const sender = useHrSender(PAY_CHANGES);
  const [open, setOpen] = useState<{ line: StructureLine | null; about: Omit<PayAbout, 'parts' | 'today'> } | null>(null);

  if (isHiddenNow(query.error)) return <HrLocked>{PAY_HIDDEN_NOTE}</HrLocked>;
  const { data: lines } = query;
  if (!lines) return query.isError ? <ErrorState message={getApiErrorMessage(query.error, 'Could not load the pay lines.')} onRetry={() => void query.refetch()} /> : <DetailSkeleton />;

  const payType = employee.payType ?? 'MONTHLY';
  const disabled = sender.busy || query.isRefetchError;
  const about = { hasNew: false, lines, payType, firstMonth: null, joiningDay: joiningDayOf(employee), runMonth };
  const shared = { person: { id, name }, waits: false, readLines: () => readPayLines(id), sender, onClose: () => setOpen(null) };
  return (
    <>
      <Stack.Screen options={{ title: 'Pay structure' }} />
      <HrNotUpToDate query={query} />
      {payType === 'HOURLY' ? <HrPaidPerHour employeeId={id} title={PAY_WORDS.amountPerHour} /> : null}
      {isOwn ? <HrLocked>{PAY_WORDS.ownLines}</HrLocked> : null}
      {rights.readOnly ? <HrLocked>Your workspace is read-only, so nothing can be changed here.</HrLocked> : null}
      {mayChange ? <HrButtons><Button label="Set a pay line" icon="add-outline" size="sm" fullWidth={false} disabled={disabled} onPress={() => setOpen({ line: null, about })} /></HrButtons> : null}
      <HrPayLines lines={lines} name={name} textOf={oldPayText} hasNew={false} disabled={disabled} onEnd={mayChange ? (line) => setOpen({ line, about }) : undefined} />
      {open && !open.line ? <HrSetPaySheet {...shared} about={open.about} /> : null}
      {open?.line ? <HrEndPaySheet {...shared} line={open.line} hasNew={false} /> : null}
    </>
  );
}
