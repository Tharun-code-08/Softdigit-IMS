import { useState } from 'react';
import { router, useLocalSearchParams } from 'expo-router';
import { DetailSkeleton } from '@/components/DetailSkeleton';
import { ErrorState } from '@/components/ErrorState';
import { HrDateField } from '@/components/hr/HrFields';
import { HrFormPage } from '@/components/hr/HrForm';
import { HrLeaveSwitch } from '@/components/hr/HrLeaveSwitch';
import { HrLocked, HrText } from '@/components/hr/HrParts';
import { HrRulesFields } from '@/components/hr/HrRulesFields';
import { HrSheetText } from '@/components/hr/HrSheet';
import { showToast } from '@/components/Toast';
import { EmptyState } from '@/components/ui';
import { useHrSender } from '@/hooks/use-hr-answers';
import { useHrForm } from '@/hooks/use-hr-form';
import { readLeaveType } from '@/hooks/use-hr-leave';
import { useHrLeaveTypes } from '@/hooks/use-hr-setup';
import { useReadOnlyPlan } from '@/hooks/use-plan';
import { getApiErrorMessage } from '@/lib/api-error';
import { otherFields } from '@/lib/errors';
import { companyToday } from '@/lib/hr/clock';
import { firstOpenDay, formatDate } from '@/lib/hr/dates';
import { oneYearAfter } from '@/lib/hr/leave-changes';
import { dayToStart, errorFields, formOf, isSameRules, rulesOf, withRules, type RulesForm } from '@/lib/hr/leave-form';
import { LEAVE_CHANGES, setRulesRequest } from '@/lib/hr/leave-requests';
import { otherChangesText, rulesOn, TYPE_WORDS } from '@/lib/hr/leave-type-text';
import type { LeaveTypeFull } from '@/lib/hr/leave-types';
import { STILL_SENDING } from '@/lib/hr/save-problem';

/** Other rules for a leave type from a day on, by its `id`. Days before keep the old ones. */
export default function HrLeaveTypeRulesScreen() {
  const { id } = useLocalSearchParams<{ id?: string }>();
  return <HrLeaveSwitch>{({ from }) => <OneType id={id} from={from} />}</HrLeaveSwitch>;
}

function OneType({ id, from }: { id: string | undefined; from: string | null }) {
  const types = useHrLeaveTypes();
  const type = types.data?.find((one) => one.id === id);
  if (type && !type.archived) return <ChangeRules key={type.id} type={type} from={from} types={types} />;
  if (types.data) return <EmptyState icon="sunny-outline" message={type ? 'This leave type is in the archive. Take it out first.' : 'This link does not name a leave type. Open it from the list of leave types.'} />;
  return types.isError ? <ErrorState message={getApiErrorMessage(types.error, 'Could not load the leave types.')} onRetry={() => void types.refetch()} /> : <DetailSkeleton />;
}

type Values = RulesForm & { type: LeaveTypeFull };
/** The rules that hold on a day, so another day starts from other rules. */
const startOn = (type: LeaveTypeFull, day: string): Values => ({ type, ...formOf(rulesOn(type, day)) });

function ChangeRules({ type: openedWith, from, types }: { type: LeaveTypeFull; from: string | null; types: ReturnType<typeof useHrLeaveTypes> }) {
  const sender = useHrSender(LEAVE_CHANGES);
  const readOnly = useReadOnlyPlan();
  const today = companyToday();
  const { kind } = openedWith;
  const [day, setDay] = useState(() => dayToStart(from, today));
  const form = useHrForm<Values>({
    start: startOn(openedWith, day),
    isTakenOnce: true,
    read: async () => startOn(await readLeaveType(types, openedWith), day),
    // Yearly days ask for the most.
    fields: errorFields(kind, { credit: 'YEARLY' }),
  });
  const { values } = form;
  const { type } = values;
  const others = otherChangesText(type, day);

  /** What is typed stays on top of the rules of the other day. */
  function changeDay(next: string) {
    setDay(next);
    form.startFrom(startOn(type, next));
  }

  async function save() {
    const { rules, wrong } = rulesOf(kind, values);
    const isSaved = await form.submit(wrong, async () => {
      if (isSameRules(type, values, day)) return TYPE_WORDS.RULES.same;
      const sent = await sender.send<unknown>([type.id], setRulesRequest(type, { ...rules, validFrom: day }));
      if (!sent) return STILL_SENDING;
    });
    if (!isSaved) return;
    showToast(`New rules from ${formatDate(day)}`);
    form.leave(() => router.back());
  }

  return (
    <HrFormPage form={form} label={TYPE_WORDS.RULES.save} disabled={readOnly} onSave={() => void save()}>
      {readOnly ? <HrLocked>Your workspace is read-only, so these rules cannot be changed.</HrLocked> : null}
      <HrText tone="strong">{type.name}</HrText>
      <HrDateField label="From which day" hint="Days before keep the old rules." min={firstOpenDay(today)} max={oneYearAfter(today)} value={day} onChange={changeDay} error={form.problem.fields.validFrom} />
      {others ? <HrSheetText tone="info">{others}</HrSheetText> : null}
      <HrRulesFields kind={kind} least={type.least} form={values} before={rulesOn(type, day)} atStart={!from || day <= from} errors={form.problem.fields} onChange={(patch) => form.set(withRules(values, patch))} />
      {/* About something that the page does not ask for now. */}
      {otherFields(form.problem.fields, errorFields(kind, values)).map((text) => <HrSheetText key={text} tone="problem">{text}</HrSheetText>)}
    </HrFormPage>
  );
}
