import { useState } from 'react';
import { useConfirmEnds, useDecidePunches, type Results } from '@/hooks/use-attendance';
import { fetchApprovals, useApprovals, useCountsAsListed, type Approval, type ApprovalKind, type ApprovalsAsked } from '@/hooks/use-hr-approvals';
import type { StaffPhoneAction } from '@/hooks/use-staff-logins';
import { showActionError, showActionSuccess } from '@/lib/action-feedback';
import { getApiErrorMessage } from '@/lib/api-error';
import type { CsvColumn } from '@/lib/csv';
import { stampText, timeOn } from '../attendance/clock';
import { CorrectDialog } from '../attendance/CorrectDialog';
import { punchName } from '../attendance/day-text';
import { NotUpToDate } from '../attendance/NotUpToDate';
import { NOT_DONE } from '../attendance/ResultLines';
import { addMonths, formatDay, formatDayShort } from '../data/dates';
import { PhoneConfirm } from '../employees/PhoneConfirm';
import { ExtraWindow, HolidayButtons, type ExtraAsk, type ExtraLine } from '../extra/ExtraWindow';
import { deciderText } from '../leave/leave-text';
import { companyToday } from '../payroll/payroll-format';
import { Button, EmptyState } from '../ui/basics';
import { Loaded } from '../ui/page';
import { DataTable, PersonCell, type Column } from '../ui/table';
import { AnswerDialog, MOST_LINES, YES, type AnswerKind } from './AnswerDialog';
import { detailsOf, KIND, lineName, punchOf } from './approval-text';
import { LeaveAnswerDialog } from './LeaveAnswerDialog';
import { ExportButton, ListFoot, TextLines } from './list-parts';

/** The window over the list. It keeps the lines it was opened with, also when the list is read again meanwhile. */
type Asking =
  | { what: 'ANSWER'; kind: AnswerKind; yes: boolean; lines: Approval[] }
  | { what: 'PHONE'; step: StaffPhoneAction; line: Approval }
  | { what: 'TIMES'; line: Approval }
  | { what: 'EXTRA'; ask: ExtraAsk };

const TOGETHER: Partial<Record<ApprovalKind, AnswerKind | 'EXTRA_TIME'>> = { CORRECTION: 'CORRECTION', LEAVE: 'LEAVE', PERMISSION: 'PERMISSION', CHECK_IN: 'CHECK_IN', CHECK_OUT: 'CHECK_OUT', EXTRA_TIME: 'EXTRA_TIME' };
/** Of leave and permission nobody says yes before they see what it takes. */
const canGoTogether = ({ kind, alone, onlyOwner, leave, permission }: Approval) => alone === null && !onlyOwner && (kind !== 'LEAVE' || leave !== null) && (kind !== 'PERMISSION' || !!permission);

/** Of extra time and work on a holiday only the own lines are left to others, and anybody else who decides here can take them. */
const isOwnTime = ({ kind, onlyOwner }: Approval) => onlyOwner && (kind === 'EXTRA_TIME' || kind === 'HOLIDAY_WORK');

const nameAndDay = ({ name, date }: Approval) => (date ? `${name}, ${formatDay(date)}` : name);
const extraLineOf = (line: Approval): ExtraLine[] => (line.extra ? [{ employeeId: line.employeeId, date: line.extra.date, about: nameAndDay(line), extra: line.extra }] : []);

const EXPORT: CsvColumn<Approval>[] = [
  { header: 'Employee number', value: (line) => line.employeeCode },
  { header: 'Name', value: (line) => line.name },
  { header: 'Shop', value: (line) => line.shop?.name },
  { header: 'What', value: (line) => KIND[line.kind].one },
  { header: 'Day', value: (line) => line.date && formatDay(line.date) },
  { header: 'Details', value: (line) => detailsOf(line).join('\n') },
  { header: 'Waiting since', value: (line) => stampText(line.since) },
  { header: 'Waits for', value: ({ waitingFor }) => waitingFor && deciderText(waitingFor) },
  { header: 'Only the Owner can decide', value: (line) => (line.onlyOwner && !isOwnTime(line) ? 'Yes' : 'No') },
];
const EXTRA_EXPORT: CsvColumn<Approval>[] = [...EXPORT, { header: 'Extra time in minutes', value: (line) => line.extra?.found }];

type WaitingListProps = { /** MANAGERS: what a manager has to answer, and HR can decide too. */ tab: 'WAITING' | 'MANAGERS'; asked: ApprovalsAsked; onOpen: (line: Approval) => void; onShowAll: () => void; /** The company has extra time and work on holidays here. */ hasExtra: boolean };

export function WaitingList({ tab, asked, onOpen, onShowAll, hasExtra }: WaitingListProps) {
  const today = companyToday();
  const isOfManagers = tab === 'MANAGERS';
  const list = useApprovals(tab, asked);
  useCountsAsListed(list);
  const punches = useDecidePunches();
  const ends = useConfirmEnds();
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set());
  const [asking, setAsking] = useState<Asking | null>(null);
  const together = asked.kind && TOGETHER[asked.kind];
  const busy = punches.isPending || ends.isPending;

  const askExtra = (ask: ExtraAsk) => setAsking({ what: 'EXTRA', ask });

  async function run(action: Promise<Results>, done: string) {
    try {
      const refused = (await action).results.find((line) => !line.ok);
      if (refused) showActionError({ message: refused.problem ?? NOT_DONE });
      else showActionSuccess({ message: done });
    } catch (err: unknown) {
      showActionError({ message: getApiErrorMessage(err, 'That was not saved. Try again.') });
    }
  }

  function actionsOf(line: Approval) {
    const { kind, date, day, alone, onlyOwner, employeeId, punchId } = line;
    if (onlyOwner) return <span className="text-hr-muted">{isOwnTime(line) ? 'Your own: somebody else decides' : 'Waits for the Owner'}</span>;
    const about = lineName(line);
    const answer = (as: AnswerKind, yes: boolean) => setAsking({ what: 'ANSWER', kind: as, yes, lines: [line] });
    if (kind === 'NEW_PHONE') {
      return (
        <>
          <Button look="secondary" size="small" aria-label={`Sign out the new phone of ${about}`} onClick={() => setAsking({ what: 'PHONE', step: 'sign-out', line })}>Sign out</Button>
          <Button size="small" aria-label={`Approve the new phone of ${about}`} onClick={() => setAsking({ what: 'PHONE', step: 'approve', line })}>Approve</Button>
        </>
      );
    }
    if (kind === 'CORRECTION' || kind === 'LEAVE' || kind === 'PERMISSION') {
      return (
        <>
          <Button look="secondary" size="small" aria-label={`Reject: ${about}`} onClick={() => answer(kind, false)}>Reject</Button>
          {alone !== 'TOO_OLD' && alone !== 'MONTH_CLOSED' && <Button size="small" aria-label={`Approve: ${about}`} onClick={() => answer(kind, true)}>Approve</Button>}
        </>
      );
    }
    if (line.extra) return <Button size="small" aria-label={`Confirm extra time: ${about}`} onClick={() => askExtra({ what: 'CONFIRM', lines: extraLineOf(line) })}>Confirm extra time</Button>;
    if (line.holidayWork) return <HolidayButtons line={{ employeeId, date: line.holidayWork.date, about, work: line.holidayWork }} onAsk={askExtra} />;
    if (kind === 'NOTICE') return <Button look="secondary" size="small" aria-label={`Choose another way: ${about}`} onClick={() => onOpen(line)}>Choose another way</Button>;
    const punch = punchOf(line);
    if (kind === 'CHECK_IN' && punch && punchId) {
      const accept = () => (punch.state === 'REFUSED' ? answer(kind, true) : void run(punches.mutateAsync({ ids: [punchId], verdict: 'ACCEPTED', undecided: true }), `The ${punchName(punch)} is accepted`));
      return (
        <>
          <Button look="secondary" size="small" disabled={busy} aria-label={`Reject: ${about}`} onClick={() => answer(kind, false)}>Reject</Button>
          <Button size="small" disabled={busy} aria-label={`Accept: ${about}`} onClick={accept}>Accept</Button>
        </>
      );
    }
    const closedAt = day?.closedAt;
    if (kind === 'CHECK_OUT' && date && closedAt && alone !== 'TWO_TIMES') {
      const time = timeOn(date, closedAt);
      return (
        <>
          <Button look="secondary" size="small" disabled={busy} aria-label={`Enter the time: ${about}`} onClick={() => setAsking({ what: 'TIMES', line })}>Enter time</Button>
          <Button size="small" disabled={busy} aria-label={`Confirm ${time}: ${about}`} onClick={() => void run(ends.mutateAsync({ days: [{ employeeId, date, time: closedAt }] }), 'Time confirmed')}>Confirm {time}</Button>
        </>
      );
    }
    return <Button look="secondary" size="small" aria-label={`Open the day: ${about}`} onClick={() => onOpen(line)}>Open the day</Button>;
  }

  const columns: Column<Approval>[] = [
    { key: 'name', header: 'Name', width: 190, cell: (line) => <PersonCell name={line.name} sub={line.shop?.name ?? 'No shop'} onOpen={() => onOpen(line)} /> },
    { key: 'what', header: 'What', width: 110, cell: ({ kind, date }) => <TextLines strong lines={[KIND[kind].one, date ? formatDayShort(date) : '']} /> },
    { key: 'details', header: 'Details', cell: (line) => <TextLines lines={detailsOf(line)} /> },
    // In one column, or the buttons go out of sight on a laptop.
    isOfManagers
      ? { key: 'since', header: 'Waits for', width: 130, cell: ({ waitingFor, since }) => <TextLines strong lines={[waitingFor?.name ?? 'A former user', `since ${timeOn(today, since)}`]} /> }
      : { key: 'since', header: 'Waiting since', width: 100, cell: ({ since }) => <span className="text-hr-muted">{timeOn(today, since)}</span> },
    { key: 'actions', header: 'Decide', width: 264, cell: (line) => <span className="flex flex-wrap gap-2">{actionsOf(line)}</span> },
  ];

  return (
    <>
      <NotUpToDate query={list} />
      <Loaded query={list}>
        {(lines) => {
          const chosen = lines.filter((line) => selected.has(line.id) && canGoTogether(line));
          if (lines.length === 0) {
            return asked.kind || asked.shopId || asked.forOwner
              ? <EmptyState icon="filter" title="Nothing of this waits" body="Choose another kind or another shop, or show everything." action={<Button look="secondary" size="small" onClick={onShowAll}>Show everything</Button>} />
              : isOfManagers
                ? <EmptyState icon="check-circle" title="No manager has a request" body="What nobody answers in time goes on to HR, and then stands under Waiting." />
                : <EmptyState icon="check-circle" title="Nothing waits for you" body="New requests and to-dos appear here." />;
          }
          return (
            <>
              <div className="flex flex-wrap items-center gap-3">
                <p className="hr-foot min-w-0 flex-1 text-hr-muted">
                  {together ? 'Choose lines to decide many at once. A line without a check box is decided by itself.' : asked.kind ? 'These are decided one by one.' : isOfManagers ? 'To decide many at once, choose one kind, such as Corrections or Leave.' : 'To decide many at once, choose one kind, such as Corrections or Check-ins.'}
                </p>
                <ExportButton
                  file={{
                    name: `approvals-${isOfManagers ? 'managers-' : ''}${today}`, from: `${addMonths(today.slice(0, 7), -1)}-01`, to: today, shopId: asked.shopId,
                    rows: () => fetchApprovals(tab, asked), columns: hasExtra ? EXTRA_EXPORT : EXPORT,
                  }}
                />
              </div>
              {together && chosen.length > 0 && (
                <div className="flex flex-wrap items-center gap-3 rounded-hr-control bg-hr-accent-subtle px-4 py-2.5">
                  <span role="status" className="hr-sub-strong min-w-0 flex-1 text-hr-accent">{chosen.length} selected{chosen.length > MOST_LINES ? `. Choose at most ${MOST_LINES} at a time.` : ''}</span>
                  <Button size="small" disabled={chosen.length > MOST_LINES} onClick={() => (together === 'EXTRA_TIME' ? askExtra({ what: 'CONFIRM', lines: chosen.flatMap(extraLineOf) }) : setAsking({ what: 'ANSWER', kind: together, yes: true, lines: chosen }))}>{together === 'EXTRA_TIME' ? 'Confirm' : YES[together].label} selected</Button>
                  {together !== 'CHECK_OUT' && together !== 'EXTRA_TIME' && <Button look="secondary" size="small" disabled={chosen.length > MOST_LINES} onClick={() => setAsking({ what: 'ANSWER', kind: together, yes: false, lines: chosen })}>Reject with a reason</Button>}
                  <Button look="tertiary" size="small" onClick={() => setSelected(new Set())}>Clear</Button>
                </div>
              )}
              <DataTable
                caption={isOfManagers ? 'What waits for managers' : 'What waits for HR'}
                columns={columns}
                rows={lines}
                rowKey={(line) => line.id}
                onOpen={onOpen}
                selection={together && {
                  keys: selected,
                  onChange: setSelected,
                  allLabel: 'Select all that can be decided together',
                  canSelect: (key) => lines.some((line) => line.id === key && canGoTogether(line)),
                  labelOf: (key) => { const line = lines.find(({ id }) => id === key); return line ? lineName(line) : key; },
                }}
              >
                <ListFoot list={list} text={`${lines.length} waiting`} />
              </DataTable>
            </>
          );
        }}
      </Loaded>
      {asking?.what === 'ANSWER' && (asking.kind === 'LEAVE' && asking.lines.length === 1
        ? <LeaveAnswerDialog id={asking.lines[0].id} name={asking.lines[0].name} yes={asking.yes} onClose={() => setAsking(null)} />
        : <AnswerDialog kind={asking.kind} yes={asking.yes} lines={asking.lines} onClose={() => setAsking(null)} />)}
      {asking?.what === 'EXTRA' && <ExtraWindow ask={asking.ask} onClose={() => setAsking(null)} />}
      {asking?.what === 'PHONE' && asking.line.phone && (
        <PhoneConfirm employeeId={asking.line.employeeId} name={asking.line.name} step={asking.step} phone={asking.line.phone} oldPhone={asking.line.phone.old} onClose={() => setAsking(null)} />
      )}
      {asking?.what === 'TIMES' && asking.line.date && (
        <CorrectDialog title="Enter attendance by hand" about={lineName(asking.line)} days={[{ employeeId: asking.line.employeeId, date: asking.line.date }]} kind="TIMES" onClose={() => setAsking(null)} />
      )}
    </>
  );
}
