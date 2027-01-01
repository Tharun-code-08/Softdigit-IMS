import { useRef, useState } from 'react';
import type { Href } from 'expo-router';
import { HrReasonField } from '@/components/hr/HrFields';
import { HrLeaveTypeField, HrPeriodFields, HrRecordAsField } from '@/components/hr/HrLeaveFields';
import { HrRecorded } from '@/components/hr/HrRecorded';
import { HrSheet, HrSheetText } from '@/components/hr/HrSheet';
import { showToast } from '@/components/Toast';
import { Button } from '@/components/ui';
import type { HrSender } from '@/hooks/use-hr-answers';
import { useHrLeaveOn, useHrLeaveTypes } from '@/hooks/use-hr-setup';
import { useHrWindow } from '@/hooks/use-hr-window';
import { recordLeaveRequest } from '@/lib/hr/day-requests';
import { SEE_FIRST } from '@/lib/hr/leave-changes';
import { RECORD_VERB } from '@/lib/hr/leave-record';
import { mayBeHalf, REASON_HELP } from '@/lib/hr/leave-text';
import type { LeavePart, LeavePeriod, RecordAs, Recorded, RecordedLine } from '@/lib/hr/leave-types';
import { NOT_DONE } from '@/lib/hr/save-problem';
import { requestKeyFor, type RequestKey } from '@/lib/request-key';
import { newSaveKey } from '@/lib/save-key';

type Props = {
  person: { employeeId: string; name: string };
  /** The day it was opened from, and the half that is missing there. */
  day: string;
  part: LeavePart;
  sendAs: string;
  sender: HrSender;
  onClose: () => void;
  /** Opens the leave or permission that is there already. */
  onOpenLeave: (page: Href) => void;
};

/**
 * Leave for one person, which counts at once or goes to whoever decides about it. The server first says what it takes, and
 * nothing is saved before that was on screen. After a change of the form it is asked again.
 */
export function HrRecordLeaveSheet({ person, day, part, sendAs, sender, onClose, onOpenLeave }: Props) {
  const types = useHrLeaveTypes();
  const { from: leaveFrom = null, yearStart = 1 } = useHrLeaveOn().data ?? {};
  /** Only in memory, as nothing of HR is written to the phone: sending the same entry twice records it once. */
  const sent = useRef<RequestKey | null>(null);
  const [typeId, setTypeId] = useState('');
  const [period, setPeriod] = useState<LeavePeriod>({ from: day, to: day, part });
  const [as, setAs] = useState<RecordAs>('RECORDED');
  const [reason, setReason] = useState('');
  const [preview, setPreview] = useState<{ of: string; line: RecordedLine | undefined } | null>(null);

  const type = types.data?.find(({ id }) => id === typeId);
  const hasHalves = mayBeHalf(period, type);
  const { problem, sending, submit } = useHrWindow(['typeId', 'from', 'to', 'reason', ...(hasHalves ? ['part'] : [])]);
  const entry = { employeeIds: [person.employeeId], typeId, from: period.from, to: period.to, part: hasHalves ? period.part : ('WHOLE' as const), as };
  const asked = JSON.stringify(entry);
  const shown = preview?.of === asked ? preview : null;
  const saving = shown?.line?.ok === true;

  const ask = async () => {
    const answer = await sender.send<Recorded>([sendAs], recordLeaveRequest(entry));
    if (answer) setPreview({ of: asked, line: answer.data.results?.[0] });
  };
  const save = async () => {
    const written = reason.trim();
    sent.current = requestKeyFor(sent.current, { ...entry, reason: written }, newSaveKey);
    const answer = await sender.send<Recorded>([sendAs], recordLeaveRequest(entry, { key: sent.current.key, reason: written }));
    if (!answer) return;
    // Answered: the next try is a new one, although it says the same.
    sent.current = null;
    const line = answer.data.results?.[0];
    // The window stays, with what stands in the way.
    if (!line?.ok) return setPreview({ of: asked, line });
    showToast(RECORD_VERB[as].done);
    onClose();
  };
  const press = () => void submit({ ...(!typeId && { typeId: 'Choose a leave type from the list.' }), ...(saving && !reason.trim() && { reason: 'Write why.' }) }, saving ? save : ask, { changes: saving });

  return (
    <HrSheet
      title="Record leave"
      subtitle={person.name}
      busy={sending}
      // A refused save puts its reason where the numbers were, and that is new again.
      endIsNew={problem.window || (shown !== null && (saving || (shown.line?.problem ?? NOT_DONE)))}
      onClose={onClose}
      footer={
        <>
          <Button label="Go back" variant="secondary" size="sm" disabled={sending} onPress={onClose} />
          <Button label={saving ? RECORD_VERB[as].label : SEE_FIRST} size="sm" loading={sending} disabled={!types.data || sender.isBusy(sendAs)} onPress={press} />
        </>
      }
    >
      <HrLeaveTypeField types={types} value={typeId} onChange={setTypeId} error={problem.fields.typeId} />
      <HrPeriodFields period={period} hasHalves={hasHalves} min={leaveFrom ?? undefined} errors={problem.fields} onChange={(patch) => setPeriod((now) => ({ ...now, ...patch }))} />
      <HrRecordAsField value={as} onChange={setAs} />
      <HrReasonField hint={REASON_HELP} value={reason} onChange={setReason} error={problem.fields.reason} />
      {shown ? <HrRecorded line={shown.line} about={{ type: type?.name ?? 'Left', from: period.from, yearStart, as }} onOpenLeave={onOpenLeave} /> : null}
      {problem.window ? <HrSheetText tone="problem">{problem.window}</HrSheetText> : null}
    </HrSheet>
  );
}
