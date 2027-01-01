import { useState } from 'react';
import { HrActionSheet } from '@/components/hr/HrActionSheet';
import { HrDateField, HrYesNoField } from '@/components/hr/HrFields';
import { HrFormSheet } from '@/components/hr/HrForm';
import { HrSheetText } from '@/components/hr/HrSheet';
import { SelectField } from '@/components/SelectField';
import { showToast } from '@/components/Toast';
import type { HrSender } from '@/hooks/use-hr-answers';
import { useHrForm } from '@/hooks/use-hr-form';
import { companyToday } from '@/lib/hr/clock';
import { publishRequest, signedOnPaperRequest, takeBackNoticeRequest } from '@/lib/hr/notice-requests';
import {
  BANK_CHOICES, bankTextChanged, isNothingSigned, lastFirstDay, NOTICE_WORDS, otherVersionText, paperAnswer, paperStart, takeBackNoticeText, versionOptions, type PaperForm,
} from '@/lib/hr/notice-text';
import type { NoticeDraft, NoticePerson, PublishedNotice } from '@/lib/hr/notice-types';
import { STILL_SENDING } from '@/lib/hr/save-problem';

/** The windows about the privacy notice. */
type Sending = { sender: HrSender; onClose: () => void };
/** The notice is changed by one step at a time. */
export const THE_NOTICE = 'notice';

/** Makes the draft the next version. `before`: the newest version there is. */
export function HrPublishSheet({ draft, before, sender, onClose }: Sending & { draft: NoticeDraft; before: PublishedNotice | null }) {
  // The text that was on screen. A draft that somebody else saves now is refused, not published unread.
  const [opened] = useState({ version: draft.version, bankAgain: bankTextChanged(draft, before), number: (before?.version ?? 0) + 1 });
  const today = companyToday();
  const form = useHrForm({ start: { from: today }, isTakenOnce: true });
  const words = NOTICE_WORDS.PUBLISH;
  async function save() {
    const { from } = form.values;
    const isSaved = await form.submit(from ? {} : { from: 'Choose the first day.' }, async () => {
      const sent = await sender.send<unknown>([THE_NOTICE], publishRequest({ from, version: opened.version }));
      if (!sent) return STILL_SENDING;
    });
    if (!isSaved) return;
    showToast(words.done);
    onClose();
  }
  return (
    <HrFormSheet title={`Publish version ${opened.number}`} subtitle={words.subtitle} form={form} label={words.label} onSave={() => void save()} onClose={onClose}>
      <HrDateField label="First day" hint={words.hint} min={today} max={lastFirstDay(today)} {...form.field('from')} />
      <HrSheetText tone="warning">{words.everybody}</HrSheetText>
      <HrSheetText tone={opened.bankAgain ? 'warning' : 'info'}>{opened.bankAgain ? words.bankAgain : words.bankStays}</HrSheetText>
    </HrFormSheet>
  );
}

/** A version that has not started becomes the draft again. */
export function HrTakeBackNoticeSheet({ notice, sender, onClose }: Sending & { notice: PublishedNotice }) {
  const { label, done } = NOTICE_WORDS.TAKE_BACK;
  return (
    <HrActionSheet
      title={`Take back version ${notice.version}?`}
      about={`Version ${notice.version}`}
      follows={[takeBackNoticeText(notice)]}
      label={label}
      done={done}
      busy={sender.isBusy(THE_NOTICE)}
      save={async () => {
        const sent = await sender.send<unknown>([THE_NOTICE], takeBackNoticeRequest(notice.id));
        return sent && { problem: null };
      }}
      onClose={onClose}
    />
  );
}

/** Somebody signed on paper instead of answering in the app. `versions`: at least one. */
export function HrPaperSheet({ person, versions, sender, onClose }: Sending & { person: Pick<NoticePerson, 'employeeId' | 'name'>; versions: readonly PublishedNotice[] }) {
  const today = companyToday();
  const form = useHrForm<PaperForm>({ start: paperStart(versions, today), isTakenOnce: true });
  const { values } = form;
  const other = otherVersionText(versions, values.noticeId, today);
  const words = NOTICE_WORDS.PAPER;
  async function save() {
    const isSaved = await form.submit(values.signedOn ? {} : { signedOn: 'Choose the day on the paper.' }, async () => {
      if (isNothingSigned(values)) return words.nothing;
      const sent = await sender.send<unknown>([person.employeeId], signedOnPaperRequest(paperAnswer(person.employeeId, values)));
      if (!sent) return STILL_SENDING;
    });
    if (!isSaved) return;
    showToast(words.done);
    onClose();
  }
  return (
    <HrFormSheet title={words.title} subtitle={person.name} form={form} label="Save" onSave={() => void save()} onClose={onClose}>
      <SelectField label="Version on the paper" options={versionOptions(versions)} {...form.field('noticeId')} />
      {other ? <HrSheetText tone="info">{other}</HrSheetText> : null}
      <HrDateField label="Signed on" max={today} {...form.field('signedOn')} />
      <HrYesNoField label={words.read} {...form.field('notice')} />
      <SelectField label="Bank account" options={BANK_CHOICES} value={values.bank} onChange={(bank) => form.set({ bank: bank as PaperForm['bank'] })} error={form.problem.fields.bank} />
    </HrFormSheet>
  );
}
