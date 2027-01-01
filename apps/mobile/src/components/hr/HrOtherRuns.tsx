import { useState, type ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import { useIsFocused } from 'expo-router';
import { HrChoiceField, HrYesNoField } from '@/components/hr/HrFields';
import { HrFormArea } from '@/components/hr/HrForm';
import { HrLocked, HrText } from '@/components/hr/HrParts';
import { HrMonthChoice } from '@/components/hr/HrPayFields';
import { HrPeopleField, HrPersonField } from '@/components/hr/HrPeople';
import { StaleNotice } from '@/components/StaleNotice';
import { Button } from '@/components/ui';
import { useHrRights } from '@/hooks/use-hr-access';
import { useHrForm } from '@/hooks/use-hr-form';
import { useHrHome } from '@/hooks/use-hr-home';
import { usePayRights } from '@/hooks/use-hr-payroll';
import { useNamedPerson, useStartOther } from '@/hooks/use-hr-run-start';
import { companyToday } from '@/lib/hr/clock';
import { formatMonth } from '@/lib/hr/dates';
import { employeePath } from '@/lib/hr/hr-links';
import { openHrAddress } from '@/lib/hr/open-page';
import { lastPayText } from '@/lib/hr/payroll-format';
import { extraMonths, extraProblems, extraRun, lastPaysFirst, leaverOf, leaverRun, runByIdPath, SOMEBODY_ELSE, type ExtraForm, type LeaverForm } from '@/lib/hr/run-start';

/** Starting a run beside the monthly ones. The website's windows in payroll/run/OtherRunDialogs. */

const Start = ({ isReady, isBusy, isSending, onStart }: { isReady: boolean; isBusy: boolean; isSending: boolean; onStart: () => void }) => (
  <View style={styles.start}><Button label="Start the run" loading={isSending} disabled={!isReady || isBusy} onPress={onStart} /></View>
);
/** Where the plan has ended nothing can be started. */
const ReadOnly = (): ReactNode => (usePayRights().readOnly ? <HrLocked>Your workspace is read-only, so no run can be started.</HrLocked> : null);

/** The run for the last pay of one person. `employeeId`: whom the address names, or ''. */
export function HrLeaverRun({ employeeId }: { employeeId: string }) {
  const { holds } = useHrRights();
  const { isOwn, changes } = usePayRights();
  // Without this right nobody can search for anybody, and only the list is left.
  const maySearch = holds('employee:read');
  const home = useHrHome(useIsFocused());
  // Undefined while it is loading, or when this person has none: then nobody knows who is in it.
  const lastPays = typeof home.data === 'object' ? home.data.lastPays ?? undefined : undefined;
  const open = lastPaysFirst(lastPays ?? [], isOwn);
  const named = useNamedPerson(employeeId, maySearch).data;
  const isAboutMe = employeeId !== '' && isOwn(employeeId);
  const form = useHrForm<LeaverForm>({ start: { chosen: employeeId, person: null }, isTakenOnce: true, fields: ['chosen'], names: { employeeIds: 'chosen' } });
  const { chosen } = form.values;
  const error = form.problem.fields.chosen;
  const { isElse, person, id } = leaverOf(form.values, { listed: open, named, maySearch });
  const { start, refusal, isBusy } = useStartOther(form);
  const isPicking = isElse && (chosen !== '' || open.length === 0);

  return (
    <HrFormArea
      form={form}
      buttons={<Start isReady={changes && !isAboutMe && (maySearch || open.length > 0)} isBusy={isBusy} isSending={form.sending} onStart={() => void start(id ? {} : { chosen: 'Choose the person who leaves.' }, () => leaverRun(id ?? ''), 'Leaver run started')} />}
    >
      <ReadOnly />
      <HrText>It has the last pay of one person: every month that is not paid yet, and what you type for it.</HrText>
      {isAboutMe ? <HrLocked>This is your own last pay. Only the Owner can start this run.</HrLocked> : null}
      {maySearch ? null : <HrText tone="muted">{`You can choose only somebody of this list, because you may not see the employees.${lastPays && open.length === 0 ? ' Nobody is in it now.' : ''}`}</HrText>}
      {!lastPays && home.isFetching ? <HrText tone="muted">The list is loading.</HrText> : null}
      {!maySearch && !lastPays && !home.isFetching ? <StaleNotice message="The list could not be loaded. Somebody who may see the employees can start this run too." onRetry={() => void home.refetch()} /> : null}
      {!isAboutMe && open.length > 0 ? (
        <HrChoiceField
          label="Who has left"
          value={isElse && chosen !== '' ? SOMEBODY_ELSE : chosen}
          onChange={(next) => form.set({ chosen: next })}
          choices={[...open.map((one) => ({ value: one.id, title: one.name, body: lastPayText(one) })), ...(maySearch ? [{ value: SOMEBODY_ELSE, title: 'Somebody else' }] : [])]}
          error={isPicking ? undefined : error}
        />
      ) : null}
      {/* Also somebody who has left: most of them have. */}
      {!isAboutMe && isPicking ? <HrPersonField label="Person" state="all" value={person} onChange={(next) => form.set({ chosen, person: next })} error={error} /> : null}
      {refusal?.existing ? <Existing id={refusal.existing} /> : null}
      {refusal?.code === 'NO_LAST_DAY' && id ? <Button label="Open the tab Job history" variant="secondary" size="sm" fullWidth={false} onPress={() => openHrAddress(employeePath(id, 'job'))} /> : null}
    </HrFormArea>
  );
}

/** A run beside the monthly one, for some people. `firstMonth`: of the new payroll. */
export function HrExtraRun({ firstMonth }: { firstMonth: string }) {
  const { isOwner, changes } = usePayRights();
  const [months] = useState(() => extraMonths(firstMonth, companyToday()));
  const form = useHrForm<ExtraForm>({ start: { month: months[0] ?? '', people: [], isHidden: false }, isTakenOnce: true, names: { employeeIds: 'people', ownerOnly: 'isHidden' } });
  const { values } = form;
  const { start, refusal, isBusy } = useStartOther(form);
  return (
    <HrFormArea form={form} buttons={<Start isReady={changes && months.length > 0} isBusy={isBusy} isSending={form.sending} onStart={() => void start(extraProblems(values), () => extraRun(values), 'Extra run started')} />}>
      <ReadOnly />
      <HrText>It has arrears, months that were never paid, and what you type for it. Not the pay of an open month.</HrText>
      {months.length === 0 ? <HrText>{`The new payroll begins in ${formatMonth(firstMonth)}. There is no extra run before that.`}</HrText> : <HrMonthChoice months={months} {...form.field('month')} />}
      <HrPeopleField state="all" {...form.field('people')} />
      {isOwner ? <HrYesNoField label="People whose pay is hidden" {...form.field('isHidden')} /> : null}
      {isOwner && values.isHidden ? <HrLocked>Only you see this run. For everybody else it does not exist.</HrLocked> : null}
      {refusal?.existing ? <Existing id={refusal.existing} /> : null}
    </HrFormArea>
  );
}

/** The refusal names it only to whoever may see it. */
const Existing = ({ id }: { id: string }) => <Button label="Open that run" variant="secondary" size="sm" fullWidth={false} onPress={() => openHrAddress(runByIdPath(id))} />;

// As wide as the page: it is the one thing to do here.
const styles = StyleSheet.create({ start: { flexGrow: 1 } });
