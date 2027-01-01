import { useState } from 'react';
import { StyleSheet } from 'react-native';
import { useIsFocused } from 'expo-router';
import { FilterChips } from '@/components/FilterChips';
import { HrFoldedRow } from '@/components/hr/HrList';
import { HrHeadedList } from '@/components/hr/HrHeadedList';
import { HrButtons, HrLocked, HrSection, HrText } from '@/components/hr/HrParts';
import { HrMonthChoice } from '@/components/hr/HrPayFields';
import { HrNewPayroll } from '@/components/hr/HrPayrollGate';
import { HrTotalsSheet, type OpenTotals } from '@/components/hr/HrTotalsSheet';
import { Button, Screen } from '@/components/ui';
import { useHrAddress } from '@/hooks/use-hr-address';
import { useHrSender } from '@/hooks/use-hr-answers';
import { useOpeningTotals } from '@/hooks/use-hr-pay-opening';
import { useAskedMonth, usePayRights } from '@/hooks/use-hr-payroll';
import { useWholeList } from '@/hooks/use-whole-list';
import { hrKeys, PAYROLL_CHANGES } from '@/lib/hr/hr-keys';
import { openingImportPath, salaryPath } from '@/lib/hr/hr-pages';
import { openHrAddress } from '@/lib/hr/open-page';
import type { PaySetup } from '@/lib/hr/pay-types';
import { offText } from '@/lib/hr/payroll-pages';
import { emptyTotals, TOTALS_WORDS, totalsFacts, type OpeningTotals, type PersonTotals } from '@/lib/hr/totals-form';

/** What each person was paid in the tax year before the first month of the new payroll. */
export default function HrPayOpeningScreen() {
  return (
    <Screen style={styles.screen}>
      <HrNewPayroll page="opening">{(setup) => <Totals setup={setup} />}</HrNewPayroll>
    </Screen>
  );
}

const ADDRESS = { show: ['missing'] } as const;
const ALL = 'ALL';
const idOf = ({ employee }: PersonTotals) => employee.id;

function Totals({ setup: { firstMonth, month: suggested } }: { setup: PaySetup }) {
  const { changes, readOnly, sees, isOwner } = usePayRights();
  const isInFront = useIsFocused();
  const { months, asked, setMonth } = useAskedMonth(firstMonth);
  const { asked: { show }, change } = useHrAddress(ADDRESS);
  const onlyMissing = show === 'missing';
  const query = useOpeningTotals({ month: asked, onlyMissing }, isInFront && sees);
  const totals = query.data ?? undefined;
  const list = useWholeList(query, totals?.people ?? [], idOf);
  const sender = useHrSender(PAYROLL_CHANGES);
  const [open, setOpen] = useState<(OpenTotals & { at: number }) | null>(null);
  // Somebody whose totals were just entered leaves the list of those without any too. So it is the list of everybody that says who is gone, once it was read
  // since the window opened: an older one does not know somebody who came after it.
  const everybody = useOpeningTotals({ month: asked, onlyMissing: false }, isInFront && sees && !isOwner && open !== null);
  const isGone = open !== null && !isOwner && !!everybody.data && everybody.dataUpdatedAt >= open.at && !everybody.data.people.some((one) => idOf(one) === idOf(open.person));
  const about = totals?.columns.find(({ field }) => field === 'pay')?.about;
  const off = offText('opening');
  const { isDone, title, message } = totals ? emptyTotals(totals, onlyMissing) : { isDone: false, title: off.title, message: off.body };

  const head = (
    <>
      <HrText tone="muted">{TOTALS_WORDS.about}</HrText>
      {firstMonth ? null : <HrMonthChoice label="First month" value={totals?.firstMonth ?? (asked || suggested)} months={months} onChange={setMonth} hint={TOTALS_WORDS.monthHint} />}
      {about ? <HrText tone="muted">{`${about} ${TOTALS_WORDS.alsoHere}`}</HrText> : null}
      {readOnly ? <HrLocked>Your workspace is read-only, so nothing can be changed here.</HrLocked> : null}
      {changes ? <HrButtons><Button label="Import from Excel" icon="cloud-upload-outline" variant="secondary" size="sm" fullWidth={false} onPress={() => openHrAddress(openingImportPath(asked || undefined))} /></HrButtons> : null}
      <FilterChips value={onlyMissing ? 'missing' : ALL} onChange={(next) => change({ show: next === ALL ? '' : next })} options={[{ value: 'missing', label: totals ? `${TOTALS_WORDS.notPaid} (${totals.missing})` : TOTALS_WORDS.notPaid }, { value: ALL, label: 'Everybody' }]} />
    </>
  );
  return (
    <>
      <HrHeadedList
        list={list}
        about="the opening totals"
        head={head}
        readAgain={hrKeys.payroll}
        empty={{ icon: isDone ? 'checkmark-circle-outline' : 'people-outline', title, message }}
        renderItem={(person) => <PersonRow person={person} columns={totals?.columns ?? []} mayChange={changes} busy={sender.busy} onType={() => (totals ? setOpen({ person, firstMonth: totals.firstMonth, columns: totals.columns, at: Date.now() }) : undefined)} />}
      />
      {open ? <HrTotalsSheet open={open} isGone={isGone} sender={sender} onClose={() => setOpen(null)} /> : null}
    </>
  );
}

type RowProps = { person: PersonTotals; columns: OpeningTotals['columns']; mayChange: boolean; busy: boolean; onType: () => void };

function PersonRow({ person: { employee: { id, name, employeeCode }, mayChange: mayChangeThis, totals }, columns, mayChange, busy, onType }: RowProps) {
  const type = !mayChange ? null : mayChangeThis
    ? <Button label={totals ? 'Change' : 'Type them in'} variant="secondary" size="sm" fullWidth={false} disabled={busy} accessibilityLabel={`${totals ? 'Change' : 'Type in'} the totals of ${name}`} onPress={onType} />
    : <HrText tone="muted">{TOTALS_WORDS.ownerEnters}</HrText>;
  const open = { label: 'Open the salary', onPress: () => openHrAddress(salaryPath(id)) };
  if (!totals) {
    return (
      <HrSection title={name}>
        <HrText tone="muted">{employeeCode}</HrText>
        <HrText tone="strong">{TOTALS_WORDS.notPaid}</HrText>
        <HrButtons>
          {type}
          <Button label={open.label} variant="ghost" size="sm" fullWidth={false} accessibilityLabel={`${open.label}: ${name}`} onPress={open.onPress} />
        </HrButtons>
      </HrSection>
    );
  }
  const facts = totalsFacts(totals, columns);
  return <HrFoldedRow title={name} text={[employeeCode, facts[0] && `${facts[0].label}: ${facts[0].value}`].filter(Boolean).join('\n')} facts={facts} open={open}>{type}</HrFoldedRow>;
}

const styles = StyleSheet.create({
  screen: { paddingBottom: 0 },
});
