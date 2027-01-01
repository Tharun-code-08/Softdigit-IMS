import { useState, type ReactElement } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { FilterChips } from '@/components/FilterChips';
import { HrHeadedList } from '@/components/hr/HrHeadedList';
import { HrButtons } from '@/components/hr/HrParts';
import { HrRunCheck } from '@/components/hr/HrRunCheck';
import { HrRunExport } from '@/components/hr/HrRunExport';
import { HrRunHead, HrRunSum, HrRunTotals } from '@/components/hr/HrRunHead';
import { HrRunInputs } from '@/components/hr/HrRunInputs';
import { HrRunLists } from '@/components/hr/HrRunLists';
import { HrRunBar, HrStepNotice } from '@/components/hr/HrRunParts';
import { HrRunPayments } from '@/components/hr/HrRunPayments';
import { HrApproveRunSheet, HrDeleteRunSheet, HrReturnRunSheet } from '@/components/hr/HrRunSheets';
import { HrSlipRow } from '@/components/hr/HrRunSlips';
import { HrReleaseCard, HrReleaseSheet } from '@/components/hr/HrSlipRelease';
import { SearchBar } from '@/components/SearchBar';
import { Button } from '@/components/ui';
import { useHrSender, type HrSender } from '@/hooks/use-hr-answers';
import { usePayRights } from '@/hooks/use-hr-payroll';
import { useScreenOpen } from '@/hooks/use-screen-open';
import { useWholeList } from '@/hooks/use-whole-list';
import { hrKeys, PAYROLL_CHANGES } from '@/lib/hr/hr-keys';
import { PAYROLL_PATH } from '@/lib/hr/hr-pages';
import { returnToHrAddress } from '@/lib/hr/open-page';
import type { RunPart } from '@/lib/hr/payroll-format';
import { stepProblem } from '@/lib/hr/run-requests';
import { builtNotice, calculateRequest, CALCULATING, type Built } from '@/lib/hr/run-start';
import type { FullPayslip, FullRun } from '@/lib/hr/run-types';
import { closedText, fullRunNotices, hasToCalculate, isDone, may, mayDelete, noPayslips, partsOf, partToShow, slipsToShow } from '@/lib/hr/run-view';
import { isOut } from '@/lib/hr/slip-release';

type Props = {
  run: FullRun;
  /** The run is as the server has it. */
  isFresh: boolean;
  isInFront: boolean;
  /** The new payroll is switched off at the moment. */
  isOff: boolean;
  /** In the address. */
  part: RunPart | undefined;
  onPart: (part: RunPart) => void;
  /** The month of the part Inputs, where the run pays several. */
  of: string | undefined;
  onMonth: (month: string) => void;
};
type Asking = { step: 'approve'; reviewedAt: string; knowsBooks: boolean } | { step: 'return' } | { step: 'delete' };

/** A run of the new payroll: what is typed for it, what has to be checked, its payslips, who is paid, and its steps. The website's payroll/month/MonthRun. */
export function HrFullRun({ run, isFresh, isInFront, isOff, part: asked, onPart, of, onMonth }: Props) {
  const { id, status, payslips, outOfDate } = run;
  const { changes, isOwn } = usePayRights();
  const sender = useHrSender(PAYROLL_CHANGES);
  const screenOpen = useScreenOpen();
  const [asking, setAsking] = useState<Asking | null>(null);
  const [notice, setNotice] = useState('');
  /** What the last calculation did. It says nothing any more once something has changed again. */
  const [built, setBuilt] = useState<Built | null>(null);
  // Nor once the run was sent back: then it is about payslips from before the review.
  if (built && status !== 'DRAFT') setBuilt(null);
  const part = partToShow(run, asked, isOff);
  const mayDo = { approve: may(run, 'approve', changes), return: may(run, 'return', changes), delete: !isOff && mayDelete(run, { mayChange: changes, isOwn }) };
  // A window whose step is over is closed for good, or it would open again by itself once the run is back there.
  if (asking && !mayDo[asking.step]) {
    setAsking(null);
    setNotice(closedText(status));
  }
  function ask(next: Asking) {
    setNotice('');
    setAsking(next);
  }
  function show(next: string) {
    const chosen = partsOf(run, isOff).find((one) => one === next);
    if (chosen) onPart(chosen);
  }
  async function calculate() {
    setNotice('');
    setBuilt(null);
    try {
      const sent = await sender.send<Built>([id], calculateRequest(id));
      if (!sent) return;
      setBuilt(sent.data);
      // The address is that of the page in front.
      if (screenOpen()) onPart('Payslips');
    } catch (error) {
      setNotice(stepProblem(error, CALCULATING));
    }
  }

  const hasPayslips = payslips.length > 0;
  const shared = { run, sender, onNotice: setNotice, onClose: () => setAsking(null) };
  const report = built && !outOfDate && status === 'DRAFT' ? [builtNotice(built, { isFull: true, open: run.notCalculated?.length ?? 0 })] : [];
  /** Before anything else, in every part of a draft. */
  const calculateBar = !isOff && hasToCalculate(run, changes) ? (
    <HrRunBar words={hasPayslips ? '' : 'Type what the month brought, then calculate.'}>
      <Button label={hasPayslips ? 'Calculate again' : 'Calculate'} loading={sender.isBusy(id)} disabled={!isFresh || sender.busy} onPress={() => void calculate()} />
    </HrRunBar>
  ) : null;
  /** The chips that lead there scroll away. The server offers the review only for payslips that are up to date. */
  const toCheckBar = !isOff && status === 'DRAFT' && may(run, 'review', changes) ? (
    <HrRunBar words=""><Button label="Go on to the check" onPress={() => onPart('Check')} /></HrRunBar>
  ) : null;
  const head = (
    <>
      <HrRunHead run={run} notices={[...fullRunNotices(run, { isOff, mayChange: changes }), ...report]} />
      <FilterChips value={part} onChange={show} options={partsOf(run, isOff).map((one) => ({ value: one, label: one }))} keepsChosenInView />
      {/* In one line where a list with something to do comes below it. */}
      {part === 'Payslips' ? <HrRunTotals run={run} /> : <HrRunSum run={run} />}
      {/* Whoever may approve has it below the points, beside the yes. */}
      {mayDo.return && !(part === 'Check' && mayDo.approve) ? (
        <HrButtons><Button label="Send back to draft" variant="secondary" size="sm" fullWidth={false} disabled={!isFresh || sender.isBusy(id)} onPress={() => ask({ step: 'return' })} /></HrButtons>
      ) : null}
      {mayDo.delete ? <HrButtons><Button label="Delete this draft" variant="secondary" size="sm" fullWidth={false} disabled={!isFresh || sender.busy} onPress={() => ask({ step: 'delete' })} /></HrButtons> : null}
      <HrRunExport run={run} />
    </>
  );
  return (
    <>
      <HrStepNotice text={notice} onClose={() => setNotice('')} />
      {part === 'Check'
        ? <HrRunCheck run={run} isFresh={isFresh} isInFront={isInFront} sender={sender} head={head} calculateBar={calculateBar} onApprove={(shown) => ask({ step: 'approve', ...shown })} onReturn={() => ask({ step: 'return' })} onNotice={setNotice} />
        : part === 'Payments'
          ? <HrRunPayments run={run} isFresh={isFresh} isInFront={isInFront} sender={sender} head={head} onNotice={setNotice} onPayslips={() => onPart('Payslips')} />
          : part === 'Inputs'
            ? <HrRunInputs run={run} isInFront={isInFront} of={of} onMonth={onMonth} sender={sender} head={head} />
            : <Payslips run={run} isFresh={isFresh} isOff={isOff} sender={sender} head={head} onNotice={setNotice} />}
      {part === 'Check' ? null : calculateBar ?? toCheckBar}
      {asking?.step === 'approve' ? <HrApproveRunSheet {...shared} reviewedAt={asking.reviewedAt} knowsBooks={asking.knowsBooks} /> : null}
      {asking?.step === 'return' ? <HrReturnRunSheet {...shared} isFresh={isFresh} /> : null}
      {asking?.step === 'delete' ? <HrDeleteRunSheet {...shared} isFresh={isFresh} onDeleted={() => { if (screenOpen()) returnToHrAddress(PAYROLL_PATH); }} /> : null}
    </>
  );
}

const slipId = ({ id }: FullPayslip) => id;
/** On the website a browser can search in the page. */
const MANY = 12;

type PayslipsProps = { run: FullRun; isFresh: boolean; isOff: boolean; sender: HrSender; head: ReactElement; onNotice: (text: string) => void };
/** The payslips, and once the run is approved giving them out. */
function Payslips({ run, isFresh, isOff, sender, head, onNotice }: PayslipsProps) {
  const { id, outOfDate, payslips } = run;
  const { changes } = usePayRights();
  const queryClient = useQueryClient();
  const [search, setSearch] = useState('');
  const [isNoted, setNoted] = useState(false);
  // People and not payslips: the server gives out all those of a person together.
  const [ticked, setTicked] = useState<ReadonlySet<string>>(new Set());
  const [releasing, setReleasing] = useState<readonly FullPayslip[] | null>(null);
  const mayRelease = may(run, 'release', changes);
  const isBlocked = !isFresh || sender.isBusy(id);
  if (releasing && !mayRelease) setReleasing(null);
  // They are of now, so they say nothing about payslips that are out of date.
  const hasNotes = !outOfDate && !isOff;
  const noted = hasNotes ? payslips.filter(({ notes = [] }) => notes.length > 0).length : 0;
  const shown = slipsToShow(payslips, { search, noted: isNoted && noted > 0 });
  const list = useWholeList({ data: run, isError: false, isRefetchError: false, error: null, refetch: () => queryClient.invalidateQueries({ queryKey: hrKeys.payRun(id) }) }, shown, slipId);

  const empty = payslips.length > 0 ? { icon: 'search-outline' as const, title: 'Nobody found', message: 'Nobody in this run fits the search.' } : { icon: 'document-text-outline' as const, ...noPayslips(run, changes && !isOff) };
  function tick(employeeId: string, isOn: boolean) {
    setTicked((now) => new Set(isOn ? [...now, employeeId] : [...now].filter((one) => one !== employeeId)));
  }
  function release(slips: readonly FullPayslip[]) {
    onNotice('');
    setReleasing(slips);
  }
  return (
    <>
      <HrHeadedList
        list={list}
        about="the payslips"
        readAgain={hrKeys.payRun(id)}
        renderItem={(slip) => (
          <HrSlipRow run={run} slip={slip} hasNotes={hasNotes} tick={mayRelease && !isOut(slip) ? { isOn: ticked.has(slip.employeeId), disabled: isBlocked, onChange: (isOn) => tick(slip.employeeId, isOn) } : undefined} />
        )}
        empty={empty}
        head={
          <>
            {head}
            <HrRunLists run={run} isOff={isOff} />
            {isDone(run) && payslips.length > 0 ? <HrReleaseCard run={run} ticked={ticked} isBlocked={isBlocked} isOff={isOff} onRelease={release} /> : null}
            {noted > 0 ? <FilterChips value={isNoted ? 'noted' : 'all'} onChange={(next) => setNoted(next === 'noted')} options={[{ value: 'all', label: 'All payslips' }, { value: 'noted', label: `To look at (${noted})` }]} /> : null}
            {payslips.length > MANY ? <SearchBar initial={search} placeholder="Search people" onSearch={setSearch} /> : null}
          </>
        }
      />
      {releasing ? <HrReleaseSheet run={run} slips={releasing} sender={sender} onNotice={onNotice} onDone={() => setTicked(new Set())} onClose={() => setReleasing(null)} /> : null}
    </>
  );
}
