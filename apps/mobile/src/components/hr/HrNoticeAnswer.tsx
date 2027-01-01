import { useState } from 'react';
import { HrNoticeAnswers } from '@/components/hr/HrNoticeAnswers';
import { HrPaperSheet } from '@/components/hr/HrNoticeSheets';
import { HrButtons, HrSection, HrText } from '@/components/hr/HrParts';
import { StaleNotice } from '@/components/StaleNotice';
import { Button } from '@/components/ui';
import { useHrRights } from '@/hooks/use-hr-access';
import { useHrSender } from '@/hooks/use-hr-answers';
import { useHrNotice, useHrNoticePerson } from '@/hooks/use-hr-notice';
import { useReadOnlyPlan } from '@/hooks/use-plan';
import { formatDay } from '@/lib/hr/dates';
import { NOTICE_CHANGES } from '@/lib/hr/notice-requests';
import { NOTICE_WORDS, versionsOf } from '@/lib/hr/notice-text';

/** What one person answered to the privacy notice, and "Signed on paper" for people without the app. The website's NoticeCard. */
export function HrNoticeAnswer({ employeeId }: { employeeId: string }) {
  const { changePeople, holds, isOwnRecord } = useHrRights();
  const readOnly = useReadOnlyPlan();
  const mayRecord = changePeople && holds('employee:write') && !isOwnRecord(employeeId) && !readOnly;
  const query = useHrNoticePerson(employeeId);
  const notice = useHrNotice();
  const sender = useHrSender(NOTICE_CHANGES);
  const [signing, setSigning] = useState(false);
  const { data: person } = query;
  if (!person) {
    return query.isError
      ? <StaleNotice message="Could not load the answer to the privacy notice." onRetry={() => void query.refetch()} />
      : <HrSection title="Privacy notice"><HrText tone="muted">Loading the answer</HrText></HrSection>;
  }
  const versions = notice.data ? versionsOf(notice.data) : [];
  const current = notice.data?.current;
  return (
    <HrSection title="Privacy notice">
      <HrNoticeAnswers person={person} title={current ? `Notice of ${formatDay(current.from)}` : undefined} />
      {notice.isError && !notice.data ? <StaleNotice message="Could not load the versions of the notice." onRetry={() => void notice.refetch()} /> : null}
      {mayRecord && versions.length > 0 ? <HrButtons><Button label={NOTICE_WORDS.PAPER.title} icon="document-text-outline" variant="secondary" size="sm" fullWidth={false} disabled={sender.busy} onPress={() => setSigning(true)} /></HrButtons> : null}
      {signing ? <HrPaperSheet person={person} versions={versions} sender={sender} onClose={() => setSigning(false)} /> : null}
    </HrSection>
  );
}
