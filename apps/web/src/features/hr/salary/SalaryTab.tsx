import { useState } from 'react';
import { useEmployeePay, type EmployeePay, type PayLine } from '@/hooks/use-employee-pay';
import type { Employee } from '@/hooks/use-employees';
import { usePaySetup } from '@/hooks/use-pay-setup';
import { getApiErrorCode } from '@/lib/api-error';
import { hasPermission } from '@/lib/permissions';
import { useAuthStore } from '@/store/authStore';
import { formatDate } from '../data/dates';
import { FROM_HR } from '../employees/form-link';
import { inOneLine } from '../job/job-text';
import { EndPayLineDialog } from '../payroll/EndPayLineDialog';
import { PayIsHidden } from '../payroll/OwnerOnlyNote';
import { ChangeList } from '../payroll/waits-note';
import { companyToday, LINE_STATE, monthInAddress, percentText, rupees } from '../payroll/payroll-format';
import { useAskedMonth } from '../payroll/use-asked-month';
import { Badge, Banner, Button, Card, CardTitle, EmptyState, Note, TextLink } from '../ui/basics';
import { focusCard } from '../ui/dialogs';
import { Loaded } from '../ui/page';
import { DataTable, type Column } from '../ui/table';
import { useParam } from '../ui/use-param';
import { CoverCard } from './CoverCard';
import { EsiDialog, PfDialog } from './CoverDialogs';
import { FactsCard, FactsDialog } from './FactsCard';
import { ESI_NOT_TOLD, esiLineText, esiText, payText, pfLineText, pfText } from './salary-text';
import { SetPayDialog } from './SetPayDialog';
import { TaxCard, type TaxOpen } from './TaxCard';
import { TaxDialog } from './TaxDialog';

type Open = 'pay' | 'pf' | 'esi' | 'facts' | { ending: PayLine } | { tax: TaxOpen } | null;

/** The tab "Salary" of one employee, in a company with the new payroll: the pay, PF, ESI, professional tax, and what they depend on. */
export function SalaryTab({ employee: { id: employeeId, name, joiningDate }, isOwn }: { employee: Employee; isOwn: boolean }) {
  const { months, asked } = useAskedMonth(usePaySetup().data?.firstMonth ?? null);
  const query = useEmployeePay(employeeId, asked);
  // Setting pay needs only this right. Who decides about PF and ESI is in the answer.
  const maySetPay = useAuthStore((s) => hasPermission(s.user, 'payroll:manage')) && !isOwn;
  // A run adds its month, because that is the month the missing pay is for.
  const runMonth = monthInAddress(useParam('month')[0]);
  const [open, setOpen] = useState<Open>(null);
  // Hidden while the page was open: the amounts loaded before go too.
  if (getApiErrorCode(query.error) === 'PAY_HIDDEN') return <PayIsHidden />;
  return (
    <Loaded query={query}>
      {(pay) => {
        const { version, canChange, firstMonth, pf, esi, tellsEsi, facts, tax } = pay;
        const joiningDay = joiningDate?.slice(0, 10) ?? null;
        const shared = { employeeId, name, pay, onClose: () => setOpen(null) };
        const notBefore = [firstMonth, joiningDay?.slice(0, 7)].map((month) => month ?? '');
        const ofCover = { ...shared, asked, months: months.filter(({ value }) => notBefore.every((month) => value >= month)) };
        return (
          <div className="flex flex-col gap-5">
            {isOwn && <Note icon="info">This is your own pay. Only the Owner can change it.</Note>}
            <Pay pay={pay} name={name} employeeId={employeeId} mayChange={maySetPay} onOpen={setOpen} />
            <div className="grid items-start gap-5 lg:grid-cols-2">
              <CoverCard scheme="PF" tellsOpen={tellsEsi} about={pf} mayDecide={canChange} textOf={pfText} lineText={pfLineText} accepted={({ month, cover }) => ({ employeeId, version, pf: { month, cover }, esi: null })} onDecide={() => setOpen('pf')} />
              <CoverCard scheme="ESI" notTold={tellsEsi ? undefined : ESI_NOT_TOLD} tellsOpen about={esi} mayDecide={canChange} textOf={esiText} lineText={(line) => esiLineText(line, companyToday())} accepted={(shown) => ({ employeeId, version, pf: null, esi: shown })} onDecide={() => setOpen('esi')} />
              {tax && <TaxCard employeeId={employeeId} tax={tax} freeReason={facts?.ptFreeReason ?? null} version={version} mayDecide={canChange} isOwn={isOwn} month={asked} onOpen={(of) => setOpen({ tax: of })} />}
              {facts && <FactsCard facts={facts} onChange={canChange ? () => setOpen('facts') : undefined} />}
            </div>
            {open === 'pay' && <SetPayDialog {...shared} joiningDate={joiningDay} runMonth={runMonth} />}
            {open === 'pf' && <PfDialog {...ofCover} />}
            {open === 'esi' && <EsiDialog {...ofCover} />}
            {open === 'facts' && <FactsDialog {...ofCover} />}
            {tax && open !== null && typeof open === 'object' && 'tax' in open && <TaxDialog employeeId={employeeId} name={name} version={version} halfYears={tax.halfYears} open={open.tax} month={asked} onClose={shared.onClose} />}
            {open !== null && typeof open === 'object' && 'ending' in open && (
              <EndPayLineDialog line={open.ending} amount={open.ending.unit === 'PERCENT' ? percentText(open.ending.amount, open.ending.percentOf) : rupees(open.ending.amount)} employeeName={name} asksReason waits={pay.waits} onClose={shared.onClose} />
            )}
          </div>
        );
      }}
    </Loaded>
  );
}

function Pay({ pay: { payType, lines, wholeMonth, withoutKind, changes = [] }, name, employeeId, mayChange, onOpen }: { pay: EmployeePay; name: string; employeeId: string; mayChange: boolean; onOpen: (open: Open) => void }) {
  const columns: Column<PayLine>[] = [
    {
      key: 'part', header: 'Part',
      cell: ({ component, reason, by }) => (
        <>
          {component.name} <span className="hr-foot text-hr-muted">{component.code}</span>
          {component.type === 'DEDUCTION' && <span className="hr-foot block text-hr-muted">Deduction</span>}
          {(reason || by) && <span className="hr-foot block text-hr-muted wrap-anywhere">{[reason && `Reason: ${reason}`, by && `Entered by ${by}`].filter(Boolean).join('. ')}</span>}
        </>
      ),
    },
    { key: 'amount', header: 'Amount', width: 190, cell: payText },
    { key: 'from', header: 'From', width: 110, cell: ({ effectiveFrom }) => <span className="text-hr-muted">{formatDate(effectiveFrom.slice(0, 10))}</span> },
    { key: 'to', header: 'Last day', width: 110, cell: ({ effectiveTo }) => <span className="text-hr-muted">{effectiveTo ? formatDate(effectiveTo.slice(0, 10)) : 'No end'}</span> },
    { key: 'state', header: 'When', width: 110, cell: ({ state }) => <Badge status={LINE_STATE[state]} /> },
    ...(mayChange ? [{
      key: 'actions', header: <span className="sr-only">Actions</span>, width: 90, right: true,
      cell: (line: PayLine) => (line.state === 'ENDED' ? null : (
        <Button look="tertiary" size="small" aria-label={`End ${line.component.name} from ${formatDate(line.effectiveFrom.slice(0, 10))}`} onClick={(event) => { focusCard(event.currentTarget); onOpen({ ending: line }); }}>End</Button>
      )),
    }] : []),
  ];
  return (
    <section tabIndex={-1} aria-label="Pay" className="flex flex-col gap-5 outline-none">
      <Card>
        <CardTitle action={mayChange && <Button size="small" onClick={() => onOpen('pay')}>Set pay</Button>}>Pay</CardTitle>
        <div className="hr-sub flex flex-col gap-3 border-t border-hr-pressed px-4 py-3">
          <p className="font-semibold">{payType === 'HOURLY' ? 'Paid per hour.' : 'Paid per month.'}</p>
          {payType === 'HOURLY' && (
            <Banner
              tone="warning"
              title="Paid per hour now, so an earning set here is per hour"
              message={<>Payroll cannot calculate it yet, because hours are not recorded. To set a monthly amount, first change the pay basis on the <TextLink className="hr-foot-strong" to={`/hr/employees/${encodeURIComponent(employeeId)}/edit`} state={FROM_HR}>employee record</TextLink>.</>}
            />
          )}
          {wholeMonth && <p>A full month{wholeMonth.hours !== null && ` of ${wholeMonth.hours} hours`}: {rupees(wholeMonth.pay)}.{wholeMonth.wages !== null && ` ${rupees(wholeMonth.wages)} of it count for PF and ESI.`}</p>}
          {withoutKind.length > 0 && (
            <p className="break-words">{inOneLine(withoutKind)} {withoutKind.length === 1 ? 'has' : 'have'} no kind yet, so nobody can say what counts. <TextLink to="/hr/payroll/components">Open pay parts</TextLink></p>
          )}
        </div>
        <ChangeList label="Changes of pay" changes={changes} />
      </Card>
      {lines.length
        ? <DataTable caption={`Pay lines of ${name}`} columns={columns} rows={lines} rowKey={({ id }) => id} />
        : <EmptyState icon="file" title="No pay lines yet" body={`${name} gets no payslip without them.`} />}
    </section>
  );
}
