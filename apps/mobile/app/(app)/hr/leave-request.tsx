import { useState } from 'react';
import { useLocalSearchParams } from 'expo-router';
import { DetailField } from '@/components/DetailField';
import { HrAnswersOnly } from '@/components/hr/HrAnswersOnly';
import { HrLeaveAnswerSheet } from '@/components/hr/HrLeaveAnswerSheet';
import { HrItem, HrSection, HrText } from '@/components/hr/HrParts';
import { HrRequestPage, HrSteps } from '@/components/hr/HrRequestPage';
import { EmptyState } from '@/components/ui';
import { useHrAnswers } from '@/hooks/use-hr-answers';
import { useHrLeaveRequest } from '@/hooks/use-hr-day';
import { useHrLeaveOn } from '@/hooks/use-hr-setup';
import { stampText } from '@/lib/hr/clock';
import { formatDay } from '@/lib/hr/dates';
import { countText, datesText, daysText, deciderText, leaveDays, notCountedText, noticeText, periodText, STATUS_WORD, stepBy, stepText, takenText } from '@/lib/hr/leave-text';
import type { LeaveDetail } from '@/lib/hr/leave-types';

/** One request for leave, by its `id`: its days, what happened to it, who else is away, and the answer while it waits. */
export default function HrLeaveRequestScreen() {
  const { id } = useLocalSearchParams<{ id?: string }>();
  return <HrAnswersOnly>{id ? <Leave key={id} id={id} /> : <EmptyState icon="sunny-outline" message="This link does not name a leave. Open it from Approvals." />}</HrAnswersOnly>;
}

function Leave({ id }: { id: string }) {
  const query = useHrLeaveRequest(id);
  const answers = useHrAnswers();
  const [yes, setYes] = useState<boolean | null>(null);
  return (
    <HrRequestPage
      title="Leave"
      query={query}
      failed="Could not load this leave."
      headOf={(leave) => ({
        person: leave, text: `${leave.type.name}, ${periodText(leave)}`, status: leave.status, onlyOwner: leave.onlyOwner,
        changing: leave.status === 'APPROVED' && leave.canChange ? 'New dates, taking days out and cancelling are on the website for now.' : null,
      })}
      busy={answers.isBusy({ kind: 'LEAVE', id })}
      onAnswer={setYes}
      sheet={yes === null ? null : <HrLeaveAnswerSheet id={id} name={query.data?.name ?? 'Leave'} yes={yes} answers={answers} onClose={() => setYes(null)} />}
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
