import { useRef } from 'react';
import { router } from 'expo-router';
import { HrDateField } from '@/components/hr/HrFields';
import { HrFormPage } from '@/components/hr/HrForm';
import { HrLeaveSwitch } from '@/components/hr/HrLeaveSwitch';
import { HrLocked } from '@/components/hr/HrParts';
import { HrRulesFields, HrTypeNameFields } from '@/components/hr/HrRulesFields';
import { HrSheetText } from '@/components/hr/HrSheet';
import { SelectField } from '@/components/SelectField';
import { showToast } from '@/components/Toast';
import { useHrSender } from '@/hooks/use-hr-answers';
import { useHrForm } from '@/hooks/use-hr-form';
import { useHrLeaveTypes } from '@/hooks/use-hr-setup';
import { useReadOnlyPlan } from '@/hooks/use-plan';
import { otherFields } from '@/lib/errors';
import { companyToday } from '@/lib/hr/clock';
import { firstOpenDay } from '@/lib/hr/dates';
import { oneYearAfter } from '@/lib/hr/leave-changes';
import { dayToStart, errorFields, kindsToAdd, namesWrong, NEW_RULES, rulesOf, withRules, type RulesForm } from '@/lib/hr/leave-form';
import { addTypeRequest, LEAVE_CHANGES } from '@/lib/hr/leave-requests';
import { TYPE_WORDS } from '@/lib/hr/leave-type-text';
import type { LeaveKind } from '@/lib/hr/leave-types';
import { STILL_SENDING } from '@/lib/hr/save-problem';
import { requestKeyFor, type RequestKey } from '@/lib/request-key';
import { newSaveKey } from '@/lib/save-key';

/** A new leave type, with its rules from its first day on. */
export default function HrLeaveTypeNewScreen() {
  return <HrLeaveSwitch>{({ from }) => <NewType from={from} />}</HrLeaveSwitch>;
}

type Values = RulesForm & { kind: LeaveKind; name: string; shortName: string; validFrom: string };
const THIS = 'new-leave-type';

function NewType({ from }: { /** The first day of leave. Null: not set yet. */ from: string | null }) {
  const types = useHrLeaveTypes();
  const sender = useHrSender(LEAVE_CHANGES);
  const readOnly = useReadOnlyPlan();
  const today = companyToday();
  const form = useHrForm<Values>({ start: { ...NEW_RULES, kind: 'OTHER', name: '', shortName: '', validFrom: dayToStart(from, today) }, isTakenOnce: true });
  /** Only in memory: sending the same type twice adds it once. */
  const key = useRef<RequestKey | null>(null);
  const { values } = form;
  const { kind, name, shortName, validFrom } = values;

  async function save() {
    const { rules, wrong } = rulesOf(kind, values);
    const isSaved = await form.submit({ ...namesWrong(values), ...wrong }, async () => {
      const type = { kind, name: name.trim(), shortName: shortName.trim(), ...rules, validFrom };
      key.current = requestKeyFor(key.current, type, newSaveKey);
      const sent = await sender.send<unknown>([THIS], addTypeRequest(type, key.current.key));
      if (!sent) return STILL_SENDING;
    });
    if (!isSaved) return;
    showToast(TYPE_WORDS.ADD.done);
    form.leave(() => router.back());
  }

  return (
    <HrFormPage form={form} label={TYPE_WORDS.ADD.save} disabled={readOnly} onSave={() => void save()}>
      {readOnly ? <HrLocked>Your workspace is read-only, so no leave type can be added.</HrLocked> : null}
      <SelectField label="Kind" hint="It cannot change later." value={kind} disabled={!types.data} onChange={(next) => form.set(withRules(values, { kind: next as LeaveKind }))} options={kindsToAdd(types.data ?? [])} error={form.problem.fields.kind} />
      <HrTypeNameFields name={name} shortName={shortName} errors={form.problem.fields} onChange={form.set} />
      <HrDateField label="First day" hint="The share for the months that are left counts from this day. The waiting time counts from the joining day." min={firstOpenDay(today)} max={oneYearAfter(today)} {...form.field('validFrom')} />
      <HrRulesFields kind={kind} least={null} form={values} errors={form.problem.fields} onChange={(patch) => form.set(withRules(values, patch))} />
      {/* About something that this kind does not ask for. */}
      {otherFields(form.problem.fields, ['kind', 'name', 'shortName', ...errorFields(kind, values)]).map((text) => <HrSheetText key={text} tone="problem">{text}</HrSheetText>)}
    </HrFormPage>
  );
}
