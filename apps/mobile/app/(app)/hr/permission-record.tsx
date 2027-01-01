import { useRef, useState } from 'react';
import { router } from 'expo-router';
import { HrChoiceField, HrReasonField } from '@/components/hr/HrFields';
import { HrFormPage, HrFormProblem } from '@/components/hr/HrForm';
import { HrRecordAsField } from '@/components/hr/HrLeaveFields';
import { HrLeaveSwitch } from '@/components/hr/HrLeaveSwitch';
import { HrPermissionTimesFields } from '@/components/hr/HrNewTimesSheet';
import { HrLocked } from '@/components/hr/HrParts';
import { HrPersonField } from '@/components/hr/HrPeople';
import { HrPermissionOnly } from '@/components/hr/HrPermissionOnly';
import { HrSheet, HrSheetText } from '@/components/hr/HrSheet';
import { showToast } from '@/components/Toast';
import { Button } from '@/components/ui';
import { useHrSender } from '@/hooks/use-hr-answers';
import { useHrForm } from '@/hooks/use-hr-form';
import { useReadOnlyPlan } from '@/hooks/use-plan';
import { otherFields } from '@/lib/errors';
import { companyToday } from '@/lib/hr/clock';
import { aboutPermission, SEE_FIRST, WRITE_WHY } from '@/lib/hr/leave-changes';
import { PERMISSION_CHANGES, recordPermissionRequest, type PermissionEntry } from '@/lib/hr/leave-requests';
import { REASON_HELP } from '@/lib/hr/leave-text';
import type { RecordAs } from '@/lib/hr/leave-types';
import type { PersonRef } from '@/lib/hr/people';
import { overChoices, PERMISSION_VERB, previewText, wrongTimes } from '@/lib/hr/permission-text';
import type { OverChoice, PermissionPreview, PermissionSaved } from '@/lib/hr/permission-types';
import { STILL_SENDING } from '@/lib/hr/save-problem';
import { requestKeyFor, type RequestKey } from '@/lib/request-key';
import { newSaveKey } from '@/lib/save-key';

/** Permission for one person, which counts at once or goes to whoever decides. */
export default function HrPermissionRecordScreen() {
  return <HrLeaveSwitch>{() => <HrPermissionOnly><RecordPermission /></HrPermissionOnly>}</HrLeaveSwitch>;
}

type Values = { person: PersonRef | null; date: string; from: string; to: string; as: RecordAs; over: OverChoice; reason: string };
const emptyForm = (): Values => ({ person: null, date: companyToday(), from: '', to: '', as: 'RECORDED', over: 'UNPAID', reason: '' });

/** One entry at a time is sent from here. */
const THIS = 'record-permission';
/** The server calls the person something else. */
const NAMES = { employeeId: 'person' };

/** The server first says what it takes, in a window with the button that saves: so nothing is saved before that was on screen. */
function RecordPermission() {
  const sender = useHrSender(PERMISSION_CHANGES);
  const readOnly = useReadOnlyPlan();
  const form = useHrForm<Values>({ start: emptyForm(), isTakenOnce: true, names: NAMES });
  /** Only in memory: sending the same entry twice records it once. */
  const key = useRef<RequestKey | null>(null);
  const [count, setCount] = useState<PermissionPreview | null>(null);

  const { person, date, from, to, as, over, reason } = form.values;
  const entry: PermissionEntry = { employeeId: person?.id ?? '', date, from, to, as };
  const halfDay = count?.over?.halfDay ?? null;

  const ask = () =>
    form.submit({ ...(!person && { person: 'Choose a person.' }), ...wrongTimes({ from, to }) }, async () => {
      const sent = await sender.send<PermissionSaved>([THIS], recordPermissionRequest(entry));
      if (!sent) return STILL_SENDING;
      // Each answer begins with the choice that takes nothing from the balance.
      form.set({ over: 'UNPAID' });
      setCount(sent.data.count);
    }, { changes: false });

  async function save() {
    const written = reason.trim();
    const done = await form.submit(written ? {} : { reason: WRITE_WHY }, async () => {
      const choice = { over: halfDay ? over : ('UNPAID' as const), reason: written };
      key.current = requestKeyFor(key.current, { ...entry, ...choice }, newSaveKey);
      const sent = await sender.send<PermissionSaved>([THIS], recordPermissionRequest(entry, { ...choice, key: key.current.key }));
      if (!sent) return STILL_SENDING;
    });
    if (!done) return;
    showToast(PERMISSION_VERB[as].done);
    form.leave(() => router.back());
  }

  /** Back to the form, which has no field for the reason: so its mark goes too. */
  function closeCount() {
    form.set({ reason });
    setCount(null);
  }

  return (
    <>
      <HrFormPage form={form} label={SEE_FIRST} disabled={readOnly} onSave={() => void ask()}>
        {readOnly ? <HrLocked>Your workspace is read-only, so no permission can be recorded.</HrLocked> : null}
        <HrPersonField label="Person" state="all" {...form.field('person')} />
        <HrPermissionTimesFields times={{ date, from, to }} errors={form.problem.fields} onChange={form.set} />
        <HrRecordAsField {...form.field('as')} />
      </HrFormPage>

      {count && person ? (
        <HrSheet
          title="What it takes"
          subtitle={aboutPermission({ person, date, from, to })}
          busy={form.sending}
          endIsNew={form.problem.window || form.problem.fields.reason}
          onClose={closeCount}
          footer={
            <>
              <Button label="Go back" variant="secondary" size="sm" disabled={form.sending} onPress={closeCount} />
              <Button label={PERMISSION_VERB[as].label} size="sm" loading={form.sending} onPress={() => void save()} />
            </>
          }
        >
          <HrSheetText tone="info">{previewText(count, over)}</HrSheetText>
          {halfDay ? <HrChoiceField label="What happens with the time above the limits" choices={overChoices(halfDay)} {...form.field('over')} /> : null}
          <HrReasonField hint={REASON_HELP} {...form.field('reason')} />
          {/* This window has no other field to mark. */}
          {otherFields(form.problem.fields, ['reason', 'over']).map((text) => <HrSheetText key={text} tone="problem">{text}</HrSheetText>)}
          <HrFormProblem form={form} />
        </HrSheet>
      ) : null}
    </>
  );
}
