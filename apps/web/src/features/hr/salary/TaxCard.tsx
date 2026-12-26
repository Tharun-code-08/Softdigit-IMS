import { useState } from 'react';
import { useSetTax, type EmployeeTax, type HalfYearTax } from '@/hooks/use-employee-pay';
import { showActionSuccess } from '@/lib/action-feedback';
import { formatDate, formatMonth } from '../data/dates';
import { dayOf } from '../job/job-text';
import { companyToday, rupees } from '../payroll/payroll-format';
import { saveProblem } from '../roster/save-problem';
import { Banner, Button, Card, CardTitle, TextLink } from '../ui/basics';
import { focusCard } from '../ui/dialogs';
import { halfYearText } from './salary-text';

/** What the window opens for: another amount, or a later month. */
export type TaxOpen = { halfYear: string; for: 'amount' | 'month' };
type TaxCardProps = { employeeId: string; tax: EmployeeTax; freeReason: string | null; version: number; mayDecide: boolean; isOwn: boolean; month: string; onOpen: (open: TaxOpen) => void };

/** Professional tax of a person, for each half-year that can be decided. Only for the Owner and HR. `month`: the one that the page is about, or ''. */
export function TaxCard({ tax: { free, halfYears }, freeReason, isOwn, ...shared }: TaxCardProps) {
  return (
    <Card tabIndex={-1} aria-label="Professional tax">
      <CardTitle>Professional tax</CardTitle>
      <div className="hr-sub flex flex-col gap-3 border-t border-hr-pressed px-4 py-3">
        {free && <div><p className="font-semibold">Free from professional tax.</p>{freeReason && <p className="mt-1 wrap-anywhere">Reason: {freeReason}</p>}</div>}
        {!free && halfYears.length === 0 && <p>Nothing to decide.</p>}
        {isOwn && halfYears.some(({ open }) => open) && <p className="text-hr-muted">Only the Owner decides this.</p>}
        {halfYears.map((one) => <HalfYear key={one.halfYear} of={one} {...shared} />)}
      </div>
    </Card>
  );
}

function titleOf({ halfYear, amount, proposal, settled }: HalfYearTax): string {
  if (amount !== null) return `${halfYearText(halfYear)}: ${rupees(amount)}`;
  if (settled) return halfYearText(halfYear);
  return `${halfYearText(halfYear)}: ${proposal === null ? 'please decide' : `${rupees(proposal)} is proposed`}`;
}

/** Whether the tax still waits for the later month that HR chose. */
const isMoved = ({ notBefore, laterMonths }: HalfYearTax) => notBefore !== null && laterMonths.includes(notBefore);

/** Of a half-year that only the Owner decides about, while no pay takes more of it by itself. */
function settledText(amount: number | null, taken: string): string {
  const rest = amount === null ? null : amount - Number(taken);
  if (rest !== null && rest <= 0) return `Taken: ${rupees(taken)}.`;
  return `Taken: ${rupees(taken)}. ${rest === null ? 'More' : `The rest of ${rupees(rest)}`} is taken only when you choose the amount.`;
}

/** What was taken so far, and when the rest comes. The server says with which pay. */
function takenText(of: HalfYearTax): string {
  const { amount, taken, takenWith, notBefore, settled, chosen } = of;
  if (settled && !chosen && takenWith === null && taken !== null) return settledText(amount, taken);
  const moved = isMoved(of) ? `Moved to ${formatMonth(notBefore!)}.` : '';
  if (amount === null || taken === null) return moved;
  const rest = () => {
    if (amount - Number(taken) <= 0) return '';
    if (moved) return moved;
    if (takenWith) return `It comes with the pay of ${formatMonth(takenWith)}.`;
    return notBefore && notBefore > companyToday().slice(0, 7) ? `Moved to ${formatMonth(notBefore)}, after the last pay.` : 'Nothing more is taken.';
  };
  return amount === 0 ? '' : [`Taken: ${rupees(taken)}.`, rest()].filter(Boolean).join(' ');
}

/** Of a page where something is missing first. */
const linkText = (link: string) => (link.startsWith('/hr/payroll/setup') ? 'Open Pay setup' : link.startsWith('/hr/payroll/runs') ? 'Open the run' : 'Open opening totals');

type HalfYearProps = Pick<TaxCardProps, 'employeeId' | 'version' | 'mayDecide' | 'month' | 'onOpen'> & { of: HalfYearTax };

function HalfYear({ of, employeeId, version, mayDecide, month, onOpen }: HalfYearProps) {
  const set = useSetTax(employeeId);
  /** Why it was not saved. It stays when the page behind it is loaded again. */
  const [problem, setProblem] = useState('');
  const { halfYear, amount, proposal, open, why, link, takenWith, chosen, canTakeBack, outdated, reason, by, at } = of;

  /** `keeps`: the later month stays, with its reason. */
  async function save(sent: number | null, done: string, keeps = false) {
    setProblem('');
    try {
      await set.mutateAsync({ halfYear, amount: sent, notBefore: keeps ? of.notBefore : null, reason: keeps ? reason : null, version, ...(month && { month }) });
      showActionSuccess({ message: done });
    } catch (err: unknown) {
      setProblem(saveProblem(err, []).window);
    }
  }
  const openFor = (what: TaxOpen['for']) => (event: { currentTarget: HTMLElement }) => { focusCard(event.currentTarget); setProblem(''); onOpen({ halfYear, for: what }); };
  // In a town the rule gives the amount, and nobody chooses one. For a rest that is taken by no rule the Owner does.
  const canChoose = (of.settled && of.amounts.length > 0) || open === 'CONFIRM' || open === 'JOINED_LATER' || open === 'NO_INCOME' || chosen || proposal !== null;
  // For a rest the window has something to read first.
  const isRest = proposal !== null && Number(of.ownTook ?? 0) > 0 && proposal > Number(of.taken ?? 0);
  const canWait = amount !== null && takenWith !== null && of.laterMonths.length > 0;
  const status = takenText(of);
  return (
    <div className={open ? 'flex flex-col gap-3 rounded-hr-control bg-hr-subtle px-4 py-3' : 'flex flex-col gap-3'}>
      <div>
        <p className="break-words font-semibold">{titleOf(of)}</p>
        <p className="mt-1 break-words">{why}</p>
        {status && <p className="mt-1">{status}</p>}
        {by && at && <p className="hr-foot mt-1 text-hr-muted">{outdated !== null ? 'Decided before, for another amount, by' : 'Decided by'} {by} on {formatDate(dayOf(at))}</p>}
        {reason && <p className="mt-1 wrap-anywhere">Reason: {reason}</p>}
      </div>
      {problem && <Banner tone="danger" title={problem} />}
      {link && <div><TextLink to={link}>{linkText(link)}</TextLink></div>}
      {mayDecide && open !== 'PLACE' && (
        <div className="flex flex-wrap gap-3">
          {open === 'CONFIRM' && proposal !== null && !isRest && <Button size="small" busy={set.isPending && 'Saving'} onClick={(event) => { focusCard(event.currentTarget); void save(proposal, 'Professional tax confirmed', isMoved(of)); }}>Confirm {rupees(proposal)}</Button>}
          {canChoose && <Button look="secondary" size="small" disabled={set.isPending} onClick={openFor('amount')}>{amount === null && (proposal === null || isRest) ? 'Choose the amount' : 'Choose another amount'}</Button>}
          {canWait && <Button look="secondary" size="small" disabled={set.isPending} onClick={openFor('month')}>Take it later</Button>}
          {canTakeBack && <Button look="tertiary" size="small" disabled={set.isPending} onClick={(event) => { focusCard(event.currentTarget); void save(null, 'The choice is taken back'); }}>Take the choice back</Button>}
        </div>
      )}
    </div>
  );
}
