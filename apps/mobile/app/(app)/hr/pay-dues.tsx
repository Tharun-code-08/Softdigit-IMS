import { useState } from 'react';
import { StyleSheet } from 'react-native';
import { useIsFocused } from 'expo-router';
import { FilterChips } from '@/components/FilterChips';
import { HrAmountRow } from '@/components/hr/HrAmounts';
import { HrList } from '@/components/hr/HrList';
import { HrText } from '@/components/hr/HrParts';
import { HrNewPayroll } from '@/components/hr/HrPayrollGate';
import { HrSheet } from '@/components/hr/HrSheet';
import { SelectField } from '@/components/SelectField';
import { Button, Screen } from '@/components/ui';
import { useHrAddress } from '@/hooks/use-hr-address';
import { useHrDues } from '@/hooks/use-hr-pay-dues';
import { usePayRights } from '@/hooks/use-hr-payroll';
import { useWholeList } from '@/hooks/use-whole-list';
import { askedDues, dueName, dueRow, DUE_KINDS, DUE_ORDERS, DUE_STANDS, DUE_WORDS, kindsIn, orderedDues, standsIn, standsText, type DueOrder } from '@/lib/hr/due-text';
import type { Due } from '@/lib/hr/due-types';
import { duePath, PAYROLL_PATH } from '@/lib/hr/hr-pages';
import { openHrAddress } from '@/lib/hr/open-page';

/** What the company has to pay to the state for its pay, until when, and what was paid. */
export default function HrPayDuesScreen() {
  return (
    <Screen style={styles.screen}>
      <HrNewPayroll page="dues">{() => <Dues />}</HrNewPayroll>
    </Screen>
  );
}

const ADDRESS = { kind: Object.keys(DUE_KINDS), state: DUE_STANDS };
const ALL = 'ALL';
const EVERY_STATE = 'Every state';
const idOf = ({ id }: Due) => id;

function Dues() {
  const { isOwner } = usePayRights();
  const { asked, change } = useHrAddress(ADDRESS);
  const query = useHrDues(useIsFocused());
  const all = query.data ?? [];
  const { kind, state, shown } = askedDues(all, asked);
  const [order, setOrder] = useState<DueOrder>('SERVER');
  const list = useWholeList(query, orderedDues(shown, order), idOf);
  const [filtering, setFiltering] = useState(false);
  const [kinds, states] = [kindsIn(all), standsIn(all)];
  const stateText = state ? standsText(state) : EVERY_STATE;
  const orderText = DUE_ORDERS.find(({ value }) => value === order)?.label;
  const { title, body } = DUE_WORDS.nothing;

  return (
    <>
      <HrList
        list={list}
        about="the dues"
        part={JSON.stringify([kind, state, order])}
        // Only the Owner is told everything, so nobody else reads here that nothing is due.
        empty={{ icon: 'document-text-outline', title: isOwner ? title : DUE_WORDS.nothingToShow, message: body, actionLabel: 'Open payroll', onAction: () => openHrAddress(PAYROLL_PATH) }}
        shown={all.length > 1 ? `${stateText}. ${orderText}.` : undefined}
        isFiltered={kind !== undefined || state !== undefined}
        onShowAll={() => change({ kind: '', state: '' })}
        onFilter={all.length > 1 ? () => setFiltering(true) : undefined}
        header={<HrText tone="muted">{`${DUE_WORDS.about} ${DUE_WORDS.noMoney}`}</HrText>}
        renderItem={(due) => <DueRow due={due} />}
      >
        {kinds.length > 1 ? <FilterChips value={kind ?? ALL} onChange={(next) => change({ kind: next === ALL ? '' : next })} options={[ALL, ...kinds.map((value) => ({ value, label: DUE_KINDS[value] }))]} /> : null}
      </HrList>
      {filtering ? (
        <HrSheet title="Filter the dues" onClose={() => setFiltering(false)} footer={<Button label="Done" size="sm" onPress={() => setFiltering(false)} />}>
          <SelectField label="State" value={state ?? ''} options={[{ value: '', label: EVERY_STATE }, ...states.map((value) => ({ value, label: standsText(value) }))]} onChange={(next) => change({ state: next })} />
          <SelectField label="Sort by" value={order} options={[...DUE_ORDERS]} onChange={(next) => setOrder(next as DueOrder)} />
        </HrSheet>
      ) : null}
    </>
  );
}

function DueRow({ due }: { due: Due }) {
  const { stands, ...row } = dueRow(due);
  return (
    <HrAmountRow title={dueName(due)} {...row} hint="Opens what it is made of, the challans and the files" onPress={() => openHrAddress(duePath(due.id))}>
      {stands ? <HrText tone="muted">{stands}</HrText> : null}
    </HrAmountRow>
  );
}

const styles = StyleSheet.create({
  screen: { paddingBottom: 0 },
});
