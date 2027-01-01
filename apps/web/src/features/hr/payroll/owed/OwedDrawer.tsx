import { useState } from 'react';
import type { Owed, OwedMove } from '@/hooks/use-advances';
import { hasPermission } from '@/lib/permissions';
import { activeSupportSessionId } from '@/lib/support-session';
import { useAuthStore } from '@/store/authStore';
import { formatDate, formatMonth, longDate } from '../../data/dates';
import { useIsOwnRecord } from '../../door/use-hr-can';
import { dayOf } from '../../job/job-text';
import { Banner, Button, DetailList, DetailRow, LoadProblem, Note, TextLink } from '../../ui/basics';
import { ActionMenu, CancelButton, Drawer, type MenuItem } from '../../ui/dialogs';
import { needsLeaverRun } from '../month/input-text';
import { rupees } from '../payroll-format';
import { ChangePlanDialog, CloseDialog, PayBackDialog, TakeBackMoveDialog } from './OwedDialogs';
import { inReviewText, isOpen, isUntouched, moveText, owedName } from './owed-text';

type Asking = 'CUT' | 'SKIP' | 'PAID_BACK' | 'GIVEN_UP' | 'MISTAKE' | { move: OwedMove };

type DrawerProps = { owed: Owed; /** It is not there any more, and this is what it was. */ isGone: boolean; /** Why these numbers can be old. Null: they are the newest. */ oldBecause: unknown; onReload: () => void; onClose: () => void };

/** One debt: what is still open, how it is planned, and everything that happened to it. */
export function OwedDrawer({ owed, isGone, oldBecause, onReload, onClose }: DrawerProps) {
  const { employee, kind, moves, reason, fromBefore, canSkip, skipped, lastDay } = owed;
  const mayChange = owed.mayChange && !isGone;
  const canManage = useAuthStore((s) => hasPermission(s.user, 'payroll:manage')) && !activeSupportSessionId();
  const isOwn = useIsOwnRecord(employee);
  const [asking, setAsking] = useState<Asking | null>(null);
  const close = () => setAsking(null);
  const isAdvance = kind === 'ADVANCE';
  const onlyLeaverRun = needsLeaverRun(owed);
  const inReview = mayChange ? inReviewText(owed) : null;
  const items: MenuItem[] = !mayChange || !isOpen(owed) ? [] : [
    ...(isAdvance ? [{ label: 'Change the cut', onSelect: () => setAsking('CUT') }] : []),
    ...(isAdvance && canSkip.length > 0 ? [{ label: 'Skip a month', onSelect: () => setAsking('SKIP') }] : []),
    { label: 'Paid back outside payroll', onSelect: () => setAsking('PAID_BACK') },
    { label: 'Give up the rest', onSelect: () => setAsking('GIVEN_UP') },
    ...(isAdvance && isUntouched(owed) ? [{ label: 'Entered by mistake', onSelect: () => setAsking('MISTAKE') }] : []),
  ];
  return (
    <>
      <Drawer
        title={employee.name}
        subtitle={`${employee.employeeCode}, ${owedName(owed)}`}
        onClose={onClose}
        footer={<><CancelButton onClick={onClose}>Close</CancelButton>{items.length > 0 && <ActionMenu trigger={<Button>Change</Button>} items={items} />}</>}
      >
        {oldBecause !== null && <LoadProblem what="newest version of these numbers" error={oldBecause} onRetry={onReload} />}
        {isGone && <Banner tone="info" title="This is not there any more." message="Below is what stood here before." />}
        {canManage && !owed.mayChange && isOwn && <Note icon="lock">Only the Owner changes this.</Note>}
        <DetailList>
          <DetailRow label="Still open">{rupees(owed.left)}</DetailRow>
          <DetailRow label={fromBefore ? 'Open at the start of the new payroll' : 'Amount'}>{rupees(owed.amount)}</DetailRow>
          {Number(owed.taken) > 0 && <DetailRow label="Taken by payroll">{rupees(owed.taken)}</DetailRow>}
          {Number(owed.paidBack) > 0 && <DetailRow label="Paid back outside payroll">{rupees(owed.paidBack)}</DetailRow>}
          {Number(owed.givenUp) > 0 && <DetailRow label="Given up">{rupees(owed.givenUp)}</DetailRow>}
          {isAdvance && isOpen(owed) && (
            <>
              <DetailRow label="Planned a month">{rupees(owed.monthlyCut)}</DetailRow>
              <DetailRow label="Next planned cut">{owed.nextCut ? formatMonth(owed.nextCut) : 'None'}</DetailRow>
              {skipped.length > 0 && <DetailRow label="Skipped">{skipped.map(formatMonth).join(', ')}</DetailRow>}
            </>
          )}
        </DetailList>
        {isOpen(owed) && !isGone && owed.noRun && <Banner tone="warning" title="No run takes this any more." message={`${lastDay ? `${employee.name} left on ${longDate(lastDay)}. ` : ''}Collect it outside payroll and record it here, or give up the rest.`} />}
        {isOpen(owed) && !isGone && !owed.noRun && onlyLeaverRun && <Banner tone="warning" title={`${employee.name} left on ${longDate(lastDay!)}.`} message="The next leaver run takes what fits into the pay. No monthly run does." />}
        {isOpen(owed) && !isGone && !owed.noRun && !onlyLeaverRun && <p className="hr-sub text-hr-muted">A run takes only what fits into the pay. The rest is still open, and without another pay it stays open.</p>}
        {reason && <p className="hr-sub wrap-anywhere">Reason: {reason}</p>}
        {inReview && <Banner tone="warning" title={inReview} />}
        <Moves moves={moves} mayChange={mayChange} onTakeBack={(move) => setAsking({ move })} />
      </Drawer>
      {/* Beside the drawer and not in it, so that it stays open behind the window. */}
      {(asking === 'CUT' || asking === 'SKIP') && <ChangePlanDialog owed={owed} skips={asking === 'SKIP'} onClose={close} />}
      {asking === 'PAID_BACK' && <PayBackDialog owed={owed} onClose={close} />}
      {(asking === 'GIVEN_UP' || asking === 'MISTAKE') && <CloseDialog owed={owed} as={asking} onClose={close} />}
      {asking !== null && typeof asking === 'object' && <TakeBackMoveDialog owed={owed} move={asking.move} onClose={close} />}
    </>
  );
}

function Moves({ moves, mayChange, onTakeBack }: { moves: OwedMove[]; mayChange: boolean; onTakeBack: (move: OwedMove) => void }) {
  if (!moves.length) return <p className="hr-sub text-hr-muted">Nothing has been taken or paid back yet.</p>;
  return (
    <section>
      <h3 className="hr-headline mb-3">What happened</h3>
      <ul className="rounded-hr-control border border-hr-line">
        {moves.map((move, at) => {
          const { id, what, amount, day, run, reference, reason, by, takenBack } = move;
          return (
            <li key={id ?? `run ${at}`} className="flex items-start gap-3 border-t border-hr-pressed px-4 py-3 first:border-t-0">
              <div className="min-w-0 flex-1">
                <p className="hr-body-medium break-words">{run ? <TextLink to={`/hr/payroll/runs/${run.id}`}>{moveText(move)}</TextLink> : moveText(move)}</p>
                {(day || by) && <p className="hr-foot text-hr-muted">{[day && (what !== 'TAKEN' || run) && formatDate(day.slice(0, 10)), by && `entered by ${by}`].filter(Boolean).join(', ')}</p>}
                {reference && <p className="hr-foot wrap-anywhere">Number: {reference}</p>}
                {reason && <p className="hr-foot wrap-anywhere">Reason: {reason}</p>}
                {takenBack && <p className="hr-foot wrap-anywhere">Taken back by {takenBack.by} on {formatDate(dayOf(takenBack.at))}: {takenBack.reason}</p>}
              </div>
              <span className={takenBack ? 'hr-body-medium shrink-0 text-hr-muted line-through' : 'hr-body-medium shrink-0'}>{rupees(amount)}</span>
              {id && mayChange && !takenBack && <Button look="tertiary" size="small" aria-label={`Take back: ${moveText(move)}`} onClick={() => onTakeBack(move)}>Take back</Button>}
            </li>
          );
        })}
      </ul>
    </section>
  );
}
