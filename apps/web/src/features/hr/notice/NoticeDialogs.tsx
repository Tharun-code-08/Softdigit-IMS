import { useState } from 'react';
import { usePublishNotice, useSignedOnPaper, useTakeBackNotice, type Notice, type NoticeDraft, type NoticePerson } from '@/hooks/use-hr-notice';
import { showActionError, showActionSuccess } from '@/lib/action-feedback';
import { getApiErrorMessage } from '@/lib/api-error';
import { addDays, formatDay } from '../data/dates';
import { NO_PROBLEM, saveProblem } from '../roster/save-problem';
import { Banner, Button } from '../ui/basics';
import { CancelButton, Confirm, Modal } from '../ui/dialogs';
import { Checkbox, DateField, SelectField } from '../ui/fields';
import { bankTextChanged } from './notice-text';

export function PublishDialog({ draft, before, today, onClose }: { draft: NoticeDraft; before: Notice | null; today: string; onClose: () => void }) {
  const publish = usePublishNotice();
  // The text that was on the screen. A draft that somebody else saves now is refused, not published unread.
  const [version] = useState(draft.version);
  const [from, setFrom] = useState(today);
  const [problem, setProblem] = useState(NO_PROBLEM);
  const bankAgain = bankTextChanged(draft, before);

  async function submit() {
    const last = addDays(today, 365);
    const outside = !from ? 'Choose the first day.' : from < today ? 'Choose today or a later day.' : from > last ? `Choose ${formatDay(last)} or earlier.` : '';
    setProblem({ fields: outside ? { from: outside } : {}, window: '' });
    if (outside) return;
    try {
      await publish.mutateAsync({ from, version });
      showActionSuccess({ message: 'Notice published' });
      onClose();
    } catch (err: unknown) {
      setProblem(saveProblem(err, ['from']));
    }
  }

  return (
    <Modal
      title={`Publish version ${(before?.version ?? 0) + 1}`}
      subtitle="A published text cannot be changed any more."
      busy={publish.isPending}
      onClose={onClose}
      onSubmit={() => void submit()}
      footer={<><CancelButton busy={publish.isPending} onClick={onClose} /><Button type="submit" busy={publish.isPending && 'Publishing'}>Publish</Button></>}
    >
      <DateField label="First day" value={from} onChange={(day) => { setFrom(day); setProblem(NO_PROBLEM); }} helper="Until the day before, the version of today holds." error={problem.fields.from} />
      <Banner tone="warning" title="Everybody has to read it" message="From the first day on, the phone app shows it before the next check-in. That is so after a small correction too." />
      <Banner
        tone={bankAgain ? 'warning' : 'info'}
        title={bankAgain ? 'Everybody is asked about the bank account again' : 'The answers about the bank account stay'}
        message={bankAgain ? 'The bank text is new. Accounts that are saved stay in use, but a new number needs the new yes first.' : 'The bank text has not changed.'}
      />
      {problem.window && <Banner tone="danger" title={problem.window} />}
    </Modal>
  );
}

export function TakeBackNoticeDialog({ notice, onClose }: { notice: Notice; onClose: () => void }) {
  const takeBack = useTakeBackNotice();
  async function confirm() {
    try {
      await takeBack.mutateAsync(notice.id);
      showActionSuccess({ message: 'Version taken back' });
      onClose();
    } catch (err: unknown) {
      showActionError({ message: getApiErrorMessage(err, 'Could not take back the version') });
    }
  }
  return (
    <Confirm title={`Take back version ${notice.version}?`} confirmLabel="Take it back" busyLabel="Taking back" cancelLabel="Keep it" busy={takeBack.isPending} onClose={onClose} onConfirm={() => void confirm()}>
      <p className="hr-body">It does not start on {formatDay(notice.from)}. Its text becomes the draft again.</p>
    </Confirm>
  );
}

const BANK = [
  { value: 'NONE', label: 'Not on this paper' },
  { value: 'YES', label: 'Yes, the account may be used' },
  { value: 'NO', label: 'No' },
];

/** Somebody signed on paper instead of answering in the app. */
export function PaperDialog({ person, versions, today, onClose }: { person: NoticePerson; versions: Notice[]; today: string; onClose: () => void }) {
  const save = useSignedOnPaper();
  const [noticeId, setNoticeId] = useState((versions.find((version) => version.from <= today) ?? versions[0]).id);
  const [signedOn, setSignedOn] = useState(today);
  const [notice, setNotice] = useState(true);
  const [bank, setBank] = useState('NONE');
  const [problem, setProblem] = useState(NO_PROBLEM);
  const change = <T,>(set: (value: T) => void) => (value: T) => { set(value); setProblem(NO_PROBLEM); };
  const chosen = versions.find((version) => version.id === noticeId);

  async function submit() {
    const fields: Record<string, string> = {};
    if (!signedOn) fields.signedOn = 'Choose the day on the paper.';
    else if (signedOn > today) fields.signedOn = 'Choose today or an earlier day.';
    const nothing = !notice && bank === 'NONE' ? 'Tick the notice, or choose the answer for the bank account.' : '';
    setProblem({ fields, window: nothing });
    if (nothing || Object.keys(fields).length > 0) return;
    try {
      await save.mutateAsync({ employeeId: person.employeeId, noticeId, notice, bank: bank === 'NONE' ? null : (bank as 'YES' | 'NO'), signedOn });
      showActionSuccess({ message: 'Signature recorded' });
      onClose();
    } catch (err: unknown) {
      setProblem(saveProblem(err, ['noticeId', 'signedOn']));
    }
  }

  return (
    <Modal
      title="Signed on paper"
      subtitle={person.name}
      busy={save.isPending}
      onClose={onClose}
      onSubmit={() => void submit()}
      footer={<><CancelButton busy={save.isPending} onClick={onClose} /><Button type="submit" busy={save.isPending && 'Saving'}>Save</Button></>}
    >
      <SelectField label="Version on the paper" value={noticeId} onChange={change(setNoticeId)} options={versions.map((version) => ({ value: version.id, label: `Version ${version.version}, from ${formatDay(version.from)}` }))} error={problem.fields.noticeId} />
      <DateField label="Signed on" value={signedOn} onChange={change(setSignedOn)} error={problem.fields.signedOn} />
      <Checkbox showLabel label="The person signed that they have read the notice" checked={notice} onChange={change(setNotice)} />
      <SelectField label="Bank account" value={bank} onChange={change(setBank)} options={BANK} />
      {chosen && chosen.from > today && (
        <Banner tone="info" title="This version has not started" message={`It counts from ${formatDay(chosen.from)} on. Until then the person still has to read the version of today.`} />
      )}
      {chosen && chosen.from <= today && chosen !== versions.find((version) => version.from <= today) && (
        <Banner tone="info" title="This is an older version" message="It is recorded, but the person still has to read the version of today." />
      )}
      {problem.window && <Banner tone="danger" title={problem.window} />}
    </Modal>
  );
}
