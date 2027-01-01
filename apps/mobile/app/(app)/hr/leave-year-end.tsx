import { useRef, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { DetailSkeleton } from '@/components/DetailSkeleton';
import { ErrorState } from '@/components/ErrorState';
import { HrHeadedList } from '@/components/hr/HrHeadedList';
import { HrLeaveStarted } from '@/components/hr/HrLeaveSwitch';
import { HrLeaveTabs } from '@/components/hr/HrLeaveTabs';
import { HrLocked, HrNotUpToDate, HrSection, HrText } from '@/components/hr/HrParts';
import { HrSheetText } from '@/components/hr/HrSheet';
import { HrCarriedOverSheet, HrConfirmYearSheet } from '@/components/hr/HrYearSheets';
import { SelectField } from '@/components/SelectField';
import { showToast } from '@/components/Toast';
import { Button, Card, EmptyState, Muted, Screen } from '@/components/ui';
import { useHrAddress } from '@/hooks/use-hr-address';
import { useHrSender } from '@/hooks/use-hr-answers';
import { useHrForm } from '@/hooks/use-hr-form';
import { useHrLeaveYear, useHrLeaveYears } from '@/hooks/use-hr-leave-years';
import { useReadOnlyPlan } from '@/hooks/use-plan';
import { getApiErrorMessage } from '@/lib/api-error';
import { describeError } from '@/lib/errors';
import { ID } from '@/lib/hr/address';
import { formatDate } from '@/lib/hr/dates';
import { hrKeys } from '@/lib/hr/hr-keys';
import { confirmYearRequest, LEAVE_CHANGES } from '@/lib/hr/leave-requests';
import {
  changedText, confirmedText, endingKey, mayConfirm, noYearText, overText, rejectedText, whyItWaits, withChange, yearName, yearOptions, yearToShow, YEAR_WORDS, type CarriedOver, type Changes, type Ending, type LeaveYear,
} from '@/lib/hr/leave-year';
import { saveEnd, STILL_SENDING } from '@/lib/hr/save-problem';
import { requestKeyFor, type RequestKey } from '@/lib/request-key';
import { newSaveKey } from '@/lib/save-key';
import { spacing } from '@/theme';

/** The end of a leave year: what comes over into the next one, what lapses, and the yes of HR. */
export default function HrLeaveYearEndScreen() {
  return (
    <Screen style={styles.screen}>
      <HrLeaveStarted tab="/hr/leave/year-end">{() => <YearEnd />}</HrLeaveStarted>
    </Screen>
  );
}

const ADDRESS = { year: /^20\d\d$/, type: ID };

function YearEnd() {
  const { asked, change } = useHrAddress(ADDRESS);
  const years = useHrLeaveYears();
  const year = years.data && yearToShow(years.data.years, asked.year);
  return (
    <>
      <HrLeaveTabs tab="/hr/leave/year-end" />
      <HrNotUpToDate query={years} />
      {!years.data ? (
        years.isError ? <ErrorState message={getApiErrorMessage(years.error, 'Could not load the leave years.')} onRetry={() => void years.refetch()} /> : <DetailSkeleton />
      ) : year ? (
        <OneYear key={year.year} year={year} years={years.data.years} typeId={asked.type} onYear={(next) => change({ year: next, type: '' })} onKeep={() => change({ year: String(year.year) })} onType={(next) => change({ type: next })} />
      ) : <EmptyState icon="calendar-outline" title="No leave year is over yet" message={noYearText(years.data.nextEnd)} />}
    </>
  );
}

const THIS = 'leave-year';
/** What a yes is given to: the numbers that were on screen when the window opened. After a refusal the page below shows others, which HR has to see first. */
type Yes = { checked: string; changes: CarriedOver[] };

type YearProps = {
  year: LeaveYear;
  years: readonly LeaveYear[];
  typeId?: string;
  onYear: (year: string) => void;
  /** Puts this year into the address. Once it is confirmed the next one that waits would take its place, with what was typed here. */
  onKeep: () => void;
  onType: (typeId: string) => void;
};
function OneYear({ year, years, typeId, onYear, onKeep, onType }: YearProps) {
  const { list, checked, types } = useHrLeaveYear({ year: year.year, typeId });
  const sender = useHrSender(LEAVE_CHANGES);
  const readOnly = useReadOnlyPlan();
  /** The changed numbers wait here for the yes, so going back asks first. */
  const form = useHrForm<{ changes: Changes }>({ start: { changes: {} }, isTakenOnce: true, fields: [] });
  const key = useRef<RequestKey | null>(null);
  const [changing, setChanging] = useState<Ending | null>(null);
  const [yes, setYes] = useState<Yes | null>(null);
  const { changes } = form.values;
  const count = Object.keys(changes).length;
  const waits = whyItWaits(year);
  const askForYes = (seen: string) => {
    onKeep();
    setYes({ checked: seen, changes: Object.values(changes) });
  };
  const changeLine = (line: Ending) => {
    onKeep();
    setChanging(line);
  };

  async function confirm({ checked: seen, changes: chosen }: Yes) {
    const isDone = await form.submit({}, async () => {
      const body = { checked: seen, changes: chosen };
      key.current = requestKeyFor(key.current, body, newSaveKey);
      try {
        const sent = await sender.send<unknown>([THIS], confirmYearRequest(year.year, { ...body, key: key.current.key }));
        if (!sent) return STILL_SENDING;
      } catch (error) {
        // The numbers can be others without a change by somebody else, such as days that were counted again: the server's sentence.
        if (saveEnd(error) === 'CHANGED') return describeError(error).message;
        throw error;
      }
    });
    if (!isDone) return;
    showToast(`The leave year ${yearName(year)} is confirmed`);
    // Answered: the next yes is a new one.
    key.current = null;
    setYes(null);
    form.set({ changes: {} });
  }
  /** What the window said against it goes with the window. */
  function closeYes() {
    form.startFrom({ changes: {} });
    setYes(null);
  }

  const head = (
    <View style={styles.head}>
      <HrText tone="muted">{YEAR_WORDS.about}</HrText>
      {years.length > 1 ? <SelectField label="Leave year" value={String(year.year)} options={yearOptions(years)} onChange={(next) => (next === String(year.year) ? undefined : void form.close(() => onYear(next)))} /> : null}
      <HrSection title={`${formatDate(year.from)} to ${formatDate(year.to)}`}>
        <HrText>{confirmedText(year)}</HrText>
        {waits ? <HrLocked>{waits}</HrLocked> : null}
        {count > 0 ? <HrSheetText tone="info">{changedText(count)}</HrSheetText> : null}
        {readOnly ? <HrLocked>Your workspace is read-only, so this year cannot be confirmed.</HrLocked> : null}
        {!readOnly && checked && mayConfirm(year, count) ? <Button label={YEAR_WORDS.CONFIRM.open} icon="checkmark" size="sm" fullWidth={false} disabled={sender.busy} onPress={() => askForYes(checked)} /> : null}
      </HrSection>
      {types.length > 1 ? <SelectField label="Leave type" value={typeId ?? ''} options={[{ value: '', label: 'All types' }, ...types.map(({ id, name }) => ({ value: id, label: name }))]} onChange={onType} /> : null}
    </View>
  );

  return (
    <>
      <HrHeadedList
        list={list}
        about="what was left"
        readAgain={hrKeys.leaveYears}
        head={head}
        renderItem={(line) => <Line line={line} change={changes[endingKey(line)]} onChange={readOnly || !line.canChange ? undefined : () => changeLine(line)} />}
        empty={{ icon: 'checkmark-circle-outline', title: 'Nobody had days left', message: 'Nothing comes over from this year, and nothing lapses.' }}
        foot={list.view === 'rows' ? <Muted>{`${YEAR_WORDS.notHere}.`}</Muted> : null}
      />
      {changing ? <HrCarriedOverSheet line={changing} now={changes[endingKey(changing)]} onSave={(next) => { form.set({ changes: withChange(changes, changing, next) }); setChanging(null); }} onClose={() => setChanging(null)} /> : null}
      {yes ? <HrConfirmYearSheet year={year} changes={yes.changes.length} form={form} onConfirm={() => void confirm(yes)} onClose={closeYes} /> : null}
    </>
  );
}

/** What one person had left of one type. */
function Line({ line, change, onChange }: { line: Ending; change: CarriedOver | undefined; onChange?: () => void }) {
  const { person, type } = line;
  const { text, note, isImpossible } = overText(line, change);
  const rejected = rejectedText(line);
  return (
    <Card style={styles.line}>
      <HrText tone="strong">{person.name}</HrText>
      <Muted>{person.employeeCode}</Muted>
      <HrText>{`${type.name}: ${text}`}</HrText>
      {rejected ? <HrText tone="muted">{rejected}</HrText> : null}
      {note ? <HrSheetText tone={isImpossible ? 'problem' : 'info'}>{note}</HrSheetText> : null}
      {onChange ? <Button label="Change" variant="secondary" size="sm" fullWidth={false} accessibilityLabel={`Change: ${person.name}, ${type.name}`} onPress={onChange} /> : null}
    </Card>
  );
}

const styles = StyleSheet.create({
  screen: { paddingBottom: 0 },
  head: { gap: spacing.sm },
  line: { gap: spacing.xs, marginBottom: 0 },
});
