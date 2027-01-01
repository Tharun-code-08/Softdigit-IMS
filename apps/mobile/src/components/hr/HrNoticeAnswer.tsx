import { useState } from 'react';
import { HrDateField, HrYesNoField } from '@/components/hr/HrFields';
import { HrFormSheet } from '@/components/hr/HrForm';
import { HrButtons, HrItem, HrSection, HrStatus, HrText } from '@/components/hr/HrParts';
import { HrSheetText } from '@/components/hr/HrSheet';
import { SelectField } from '@/components/SelectField';
import { StaleNotice } from '@/components/StaleNotice';
import { showToast } from '@/components/Toast';
import { Button } from '@/components/ui';
import { useHrRights } from '@/hooks/use-hr-access';
import { useHrSender } from '@/hooks/use-hr-answers';
import { useHrForm } from '@/hooks/use-hr-form';
import { NOTICE_ANSWERED, useNoticePerson, useNoticeVersions } from '@/hooks/use-hr-notice-answer';
import { useReadOnlyPlan } from '@/hooks/use-plan';
import { companyToday } from '@/lib/hr/clock';
import { formatDay } from '@/lib/hr/dates';
import { bankAnswer, noticeAnswer, otherVersionText, PAPER_BANK, paperBody, paperFormOf, paperProblems, versionLabel, type NoticePerson, type NoticeVersion, type PaperForm } from '@/lib/hr/notice-answer';
import { STILL_SENDING } from '@/lib/hr/save-problem';

/** What one person answered to the privacy notice, and "Signed on paper" for people without the app. The website's NoticeCard. */
export function HrNoticeAnswer({ employeeId }: { employeeId: string }) {
  const { changePeople, holds, isOwnRecord } = useHrRights();
  const readOnly = useReadOnlyPlan();
  const mayRecord = changePeople && holds('employee:write') && !isOwnRecord(employeeId) && !readOnly;
  const query = useNoticePerson(employeeId);
  const versions = useNoticeVersions();
  const [signing, setSigning] = useState(false);
  const { data: person } = query;
  if (!person) {
    return query.isError
      ? <StaleNotice message="Could not load the answer to the privacy notice." onRetry={() => void query.refetch()} />
      : <HrSection title="Privacy notice"><HrText tone="muted">Loading the answer</HrText></HrSection>;
  }
  const { all = [], current } = versions.data ?? {};
  return (
    <HrSection title="Privacy notice">
      <Answer first title={current ? `Notice of ${formatDay(current)}` : 'Notice'} {...noticeAnswer(person)} />
      <Answer title="Bank account" {...bankAnswer(person)} />
      {versions.isError && !versions.data ? <StaleNotice message="Could not load the versions of the notice." onRetry={() => void versions.refetch()} /> : null}
      {mayRecord && all.length > 0 ? <HrButtons><Button label="Signed on paper" icon="document-text-outline" variant="secondary" size="sm" fullWidth={false} onPress={() => setSigning(true)} /></HrButtons> : null}
      {signing ? <SignedOnPaperSheet person={person} versions={all} onClose={() => setSigning(false)} /> : null}
    </HrSection>
  );
}

const Answer = ({ first = false, title, status, text, next }: { first?: boolean; title: string } & ReturnType<typeof noticeAnswer>) => (
  <HrItem first={first}>
    <HrText tone="muted">{title}</HrText>
    <HrStatus status={status} />
    {text ? <HrText tone="muted">{text}</HrText> : null}
    {next ? <HrText>{next}</HrText> : null}
  </HrItem>
);

/** Somebody signed on paper instead of answering in the app. `versions`: newest first, at least one. */
function SignedOnPaperSheet({ person: { employeeId, name }, versions, onClose }: { person: Pick<NoticePerson, 'employeeId' | 'name'>; versions: readonly NoticeVersion[]; onClose: () => void }) {
  const today = companyToday();
  const sender = useHrSender(NOTICE_ANSWERED);
  // The server keeps the same paper only once.
  const form = useHrForm<PaperForm>({ start: paperFormOf(versions, today), isTakenOnce: true });
  const { values } = form;
  const aboutVersion = otherVersionText(versions, values.noticeId, today);

  const save = () =>
    form.submit(paperProblems(values, today), async () => {
      if (!(await sender.send([employeeId], { path: '/hr-notice/paper', body: paperBody(employeeId, values) }))) return STILL_SENDING;
      showToast('Signature recorded');
      onClose();
    });

  return (
    <HrFormSheet title="Signed on paper" subtitle={name} form={form} label="Save" onSave={() => void save()} onClose={onClose}>
      <SelectField label="Version on the paper" options={versions.map((version) => ({ value: version.id, label: versionLabel(version) }))} {...form.field('noticeId')} />
      <HrDateField label="Signed on" max={today} {...form.field('signedOn')} />
      <HrYesNoField label="The person signed that they have read the notice" {...form.field('notice')} />
      <SelectField label="Bank account" options={[...PAPER_BANK]} value={values.bank} onChange={(bank) => form.set({ bank: bank as PaperForm['bank'] })} error={form.problem.fields.bank} />
      {aboutVersion ? <HrSheetText>{aboutVersion}</HrSheetText> : null}
    </HrFormSheet>
  );
}
