import { useState } from 'react';
import { useLocalSearchParams } from 'expo-router';
import { DetailField } from '@/components/DetailField';
import { HrCancelSheet } from '@/components/hr/HrCancelSheet';
import { HrLeaveAnswerSheet } from '@/components/hr/HrLeaveAnswerSheet';
import { HrNewDatesSheet, HrTakeOutSheet } from '@/components/hr/HrLeaveChangeSheets';
import { HrLeaveSwitch } from '@/components/hr/HrLeaveSwitch';
import { HrButtons, HrItem, HrSection, HrText } from '@/components/hr/HrParts';
import { HrRequestPage, HrSteps } from '@/components/hr/HrRequestPage';
import { Button, EmptyState } from '@/components/ui';
import { useHrRights } from '@/hooks/use-hr-access';
import { answersBy, useHrSender } from '@/hooks/use-hr-answers';
import { useHrLeaveRequest } from '@/hooks/use-hr-day';
import { readAgain } from '@/hooks/use-hr-leave';
import { useHrLeaveOn } from '@/hooks/use-hr-setup';
import { lineKey } from '@/lib/hr/approval-line';
import { companyToday, stampText } from '@/lib/hr/clock';
import { formatDay } from '@/lib/hr/dates';
import { aboutLeave, CHANGE_WORDS, hasSingleDays, whyLeaveIsFixed } from '@/lib/hr/leave-changes';
import { cancelLeaveRequest, LEAVE_CHANGES } from '@/lib/hr/leave-requests';
import { countText, datesText, daysText, deciderText, leaveDays, notCountedText, noticeText, periodText, STATUS_WORD, stepBy, stepText, takenText } from '@/lib/hr/leave-text';
import type { LeaveDetail } from '@/lib/hr/leave-types';

/** One leave, by its `id`: its days, what happened to it, who else is away, the answer while it waits, and every change once it is approved. */
export default function HrLeaveRequestScreen() {
  const { id } = useLocalSearchParams<{ id?: string }>();
  return <HrLeaveSwitch>{() => (id ? <Leave key={id} id={id} /> : <EmptyState icon="sunny-outline" message="This link does not name a leave. Open it from the list of leave." />)}</HrLeaveSwitch>;
}

/** The window over the page. It keeps the leave it was opened with. */
type Asking = { what: 'ANSWER'; yes: boolean } | { what: 'DATES' | 'TAKE_OUT' | 'CANCEL'; leave: LeaveDetail };

function Leave({ id }: { id: string }) {
  const query = useHrLeaveRequest(id);
  const sender = useHrSender(LEAVE_CHANGES);
  const { isOwnRecord } = useHrRights();
  const [asking, setAsking] = useState<Asking | null>(null);
  // An answer and a change are never under way together.
  const sendAs = lineKey({ kind: 'LEAVE', id });
  const busy = sender.isBusy(sendAs);
  /** Of the own leave only days to come can change. */
  const ownFrom = (employeeId: string) => (isOwnRecord(employeeId) ? companyToday() : null);

  function windowOf(open: Asking) {
    const onClose = () => setAsking(null);
    if (open.what === 'ANSWER') return <HrLeaveAnswerSheet id={id} name={query.data?.name ?? 'Leave'} yes={open.yes} answers={answersBy(sender)} onClose={onClose} />;
    const { leave } = open;
    const shared = { read: () => readAgain(query), sendAs, sender, onClose };
    if (open.what === 'DATES') return <HrNewDatesSheet leave={leave} {...shared} />;
    if (open.what === 'TAKE_OUT') return <HrTakeOutSheet leave={leave} ownFrom={ownFrom(leave.employeeId)} {...shared} />;
    return <HrCancelSheet record={leave} about={aboutLeave} words={CHANGE_WORDS.CANCEL} request={cancelLeaveRequest} {...shared} />;
  }

  return (
    <HrRequestPage
      title="Leave"
      query={query}
      failed="Could not load this leave."
      headOf={(leave) => ({
        person: leave, text: `${leave.type.name}, ${periodText(leave)}`, status: leave.status, onlyOwner: leave.onlyOwner,
        fixed: whyLeaveIsFixed(leave, isOwnRecord(leave.employeeId)),
      })}
      busy={busy}
      onAnswer={(yes) => setAsking({ what: 'ANSWER', yes })}
      actions={(leave) => (leave.canChange ? (
        <HrButtons>
          <Button label="New dates" icon="create-outline" size="sm" fullWidth={false} disabled={busy} onPress={() => setAsking({ what: 'DATES', leave })} />
          {hasSingleDays(leave, ownFrom(leave.employeeId)) ? <Button label="Take days out" variant="secondary" size="sm" fullWidth={false} disabled={busy} onPress={() => setAsking({ what: 'TAKE_OUT', leave })} /> : null}
          <Button label="Cancel leave" variant="danger" size="sm" fullWidth={false} disabled={busy} onPress={() => setAsking({ what: 'CANCEL', leave })} />
        </HrButtons>
      ) : null)}
      sheet={asking ? windowOf(asking) : null}
    >
      {(leave) => (
        <>
          <Facts leave={leave} />
          <Days leave={leave} />
          <HrSteps
            steps={leave.steps.map((step) => ({
              title: stepText(step), by: `${stepBy(step, leave.name)}, ${stampText(step.at)}`, comment: step.comment, before: step.before && `${periodText(step.before)}, ${takenText(step.before)}`,
            }))}
          />
          <Others leave={leave} />
        </>
      )}
    </HrRequestPage>
  );
}

function Facts({ leave }: { leave: LeaveDetail }) {
  const { yearStart = 1 } = useHrLeaveOn().data ?? {};
  const { type, from, reason, status, left, count, waitingFor, noticeUntil, notCounted, takenOut } = leave;
  return (
    <HrSection title="What it takes">
      {count ? <HrText>{countText({ ...count, notCounted: [] }, { type: type.name, from, yearStart })}</HrText> : null}
      {status === 'APPROVED' ? <DetailField label="Takes" value={takenText(leave)} /> : null}
      {waitingFor ? <DetailField label="Waits for" value={deciderText(waitingFor)} /> : null}
      {left !== null && !count ? <DetailField label="Left today" value={daysText(left)} /> : null}
      {notCounted.length > 0 ? <DetailField label="Not counted" value={notCountedText(notCounted)} /> : null}
      {takenOut.length > 0 ? <DetailField label="Taken out" value={datesText(takenOut)} /> : null}
      {noticeUntil ? <HrText>{noticeText(noticeUntil)}</HrText> : null}
      <HrText>{`Reason: “${reason}”`}</HrText>
    </HrSection>
  );
}

/** Each day that counts, and whether it is paid. */
function Days({ leave }: { leave: LeaveDetail }) {
  const days = leaveDays(leave);
  if (days.length === 0) return null;
  return <HrSection title="Days">{days.map(({ date, text }) => <DetailField key={date} label={formatDay(date)} value={text} />)}</HrSection>;
}

function Others({ leave: { away, past } }: { leave: LeaveDetail }) {
  return (
    <>
      <HrSection title="Also on leave in this shop">
        {away.length === 0 ? <HrText tone="muted">Nobody on these days.</HrText> : null}
        {away.map(({ employeeId, name, dates }, index) => (
          <HrItem key={employeeId} first={index === 0}>
            <HrText>{`${name}: ${datesText(dates)}`}</HrText>
          </HrItem>
        ))}
      </HrSection>
      {past.length > 0 ? (
        <HrSection title="Earlier leave">
          {past.map((one, index) => (
            <HrItem key={one.id} first={index === 0}>
              <HrText>{`${one.type.name}, ${periodText(one)}: ${one.status === 'APPROVED' ? daysText(one.days) : STATUS_WORD[one.status] ?? 'decided'}`}</HrText>
            </HrItem>
          ))}
        </HrSection>
      ) : null}
    </>
  );
}
