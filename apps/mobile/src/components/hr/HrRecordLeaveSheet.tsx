import { useRef, useState } from 'react';
import { ErrorState } from '@/components/ErrorState';
import { HrDateField, HrReasonField } from '@/components/hr/HrFields';
import { HrSheet, HrSheetText } from '@/components/hr/HrSheet';
import { SelectField } from '@/components/SelectField';
import { showToast } from '@/components/Toast';
import { Button } from '@/components/ui';
import type { HrSender } from '@/hooks/use-hr-answers';
import { useHrLeaveOn, useHrLeaveTypes } from '@/hooks/use-hr-setup';
import { useHrWindow } from '@/hooks/use-hr-window';
import { getApiErrorMessage } from '@/lib/api-error';
import { companyToday } from '@/lib/hr/clock';
import { recordLeaveRequest } from '@/lib/hr/day-requests';
import { countText, deciderText, mayBeHalf, PARTS, REASON_HELP, RECORD_AS } from '@/lib/hr/leave-text';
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
  /** Opens the leave that is there already. */
  onOpenLeave: (requestId: string) => void;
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

  const offered = (types.data ?? []).filter(({ archived }) => !archived);
  const type = offered.find(({ id }) => id === typeId);
  const hasHalves = mayBeHalf(period, type);
  const { problem, sending, submit } = useHrWindow(['typeId', 'from', 'to', 'reason', ...(hasHalves ? ['part'] : [])]);
  const entry = { employeeIds: [person.employeeId], typeId, from: period.from, to: period.to, part: hasHalves ? period.part : ('WHOLE' as const), as };
  const asked = JSON.stringify(entry);
  const shown = preview?.of === asked ? preview : null;
  const saving = shown?.line?.ok === true;
  const isSent = as === 'FILED';
  const today = companyToday();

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
    showToast(isSent ? 'Request sent' : 'Leave recorded');
    onClose();
  };
  const press = () => void submit({ ...(!typeId && { typeId: 'Choose a leave type from the list.' }), ...(saving && !reason.trim() && { reason: 'Write why.' }) }, saving ? save : ask, { changes: saving });

  /** A single day stays one while another day is chosen. */
  const setFirst = (from: string) => setPeriod((now) => ({ ...now, from, to: now.from === now.to || now.to < from ? from : now.to }));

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
          <Button label={!saving ? 'See what it takes' : isSent ? 'Send request' : 'Record leave'} size="sm" loading={sending} disabled={!types.data || sender.isBusy(sendAs)} onPress={press} />
        </>
      }
    >
      {types.isError && !types.data ? (
        <ErrorState message={getApiErrorMessage(types.error, 'Could not load the list of leave types.')} onRetry={() => void types.refetch()} />
      ) : (
        <SelectField label="Leave type" placeholder={types.data ? 'Choose one' : 'Loading…'} disabled={!types.data} value={typeId} onChange={setTypeId} options={offered.map(({ id, name }) => ({ value: id, label: name }))} error={problem.fields.typeId} />
      )}
      <HrDateField label="First day" value={period.from} min={leaveFrom ?? undefined} max={oneYearAfter(today)} onChange={setFirst} error={problem.fields.from} />
      <HrDateField label="Last day" value={period.to} min={period.from} max={oneYearAfter(today)} onChange={(to) => setPeriod((now) => ({ ...now, to }))} error={problem.fields.to} />
      {hasHalves ? <SelectField label="Which part" value={period.part} onChange={(next) => setPeriod((now) => ({ ...now, part: next as LeavePart }))} options={PARTS} error={problem.fields.part} /> : null}
      <SelectField label="What happens with it" value={as} onChange={(next) => setAs(next as RecordAs)} options={RECORD_AS} />
      <HrReasonField hint={REASON_HELP} value={reason} onChange={setReason} error={problem.fields.reason} />
      {shown ? <WhatItTakes line={shown.line} isSent={isSent} text={{ type: type?.name ?? 'Left', from: period.from, yearStart }} onOpenLeave={onOpenLeave} /> : null}
      {problem.window ? <HrSheetText tone="problem">{problem.window}</HrSheetText> : null}
    </HrSheet>
  );
}

/** The server takes no later day. */
const oneYearAfter = (today: string) => `${Number(today.slice(0, 4)) + 1}${today.slice(4)}`;

function WhatItTakes({ line, isSent, text, onOpenLeave }: { line: RecordedLine | undefined; isSent: boolean; text: Parameters<typeof countText>[1]; onOpenLeave: (requestId: string) => void }) {
  if (line?.ok && line.count) {
    const goesTo = !isSent ? '' : line.decides ? ` It goes to ${deciderText(line.decides)}.` : ' It counts at once.';
    return <HrSheetText tone="info">{`${countText(line.count, text)}${goesTo}`}</HrSheetText>;
  }
  const other = line?.details?.requestId;
  return (
    <>
      <HrSheetText tone="problem">{line?.problem ?? NOT_DONE}</HrSheetText>
      {other ? <Button label="Open that leave" variant="secondary" size="sm" onPress={() => onOpenLeave(other)} /> : null}
    </>
  );
}
