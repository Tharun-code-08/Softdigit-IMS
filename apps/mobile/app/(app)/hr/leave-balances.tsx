import { StyleSheet, View } from 'react-native';
import { router } from 'expo-router';
import { HrLeaveStarted, type LeaveStart } from '@/components/hr/HrLeaveSwitch';
import { HrLeaveTabs } from '@/components/hr/HrLeaveTabs';
import { HrList } from '@/components/hr/HrList';
import { HrOpenCard } from '@/components/hr/HrOpenCard';
import { HrText } from '@/components/hr/HrParts';
import { HrSheetText } from '@/components/hr/HrSheet';
import { HrShopFilter } from '@/components/hr/HrShopField';
import { Button, Screen } from '@/components/ui';
import { useHrAddress } from '@/hooks/use-hr-address';
import { useHrLeaveBalances } from '@/hooks/use-hr-leave';
import { ID } from '@/lib/hr/address';
import { companyToday } from '@/lib/hr/clock';
import { balancePage } from '@/lib/hr/hr-pages';
import { balanceLine, countedOf, lateOf } from '@/lib/hr/leave-balance';
import { IMPORT_OPENING } from '@/lib/hr/leave-tabs';
import { beforeStartText } from '@/lib/hr/leave-text';
import type { BalanceRow } from '@/lib/hr/leave-types';
import { openHrAddress } from '@/lib/hr/open-page';
import { spacing } from '@/theme';

/** How many days everybody has left. A person opens with each line behind the number. */
export default function HrLeaveBalancesScreen() {
  return (
    <Screen style={styles.screen}>
      <HrLeaveStarted tab="/hr/leave/balances">{(start) => <Balances start={start} />}</HrLeaveStarted>
    </Screen>
  );
}

const ADDRESS = { search: 'search', shop: ID } as const;

function Balances({ start: { from } }: { start: LeaveStart }) {
  const { asked, change, isFiltered, showAll } = useHrAddress(ADDRESS);
  const { search, shop } = asked;
  const list = useHrLeaveBalances({ search, shopId: shop });
  const above = (
    <View style={styles.header}>
      {companyToday() < from ? <HrSheetText tone="info">{beforeStartText(from)}</HrSheetText> : null}
      <Button label="Import opening balances" icon="download-outline" variant="ghost" size="sm" fullWidth={false} onPress={() => openHrAddress(IMPORT_OPENING)} />
    </View>
  );
  return (
    <>
      <HrLeaveTabs tab="/hr/leave/balances" shop={shop} />
      <HrList
        list={list}
        about="the leave balances"
        part={JSON.stringify(asked)}
        search={{ value: search, placeholder: 'Search people', onSearch: (typed) => change({ search: typed }) }}
        isFiltered={isFiltered}
        onShowAll={showAll}
        header={above}
        empty={{ icon: 'people-outline', title: 'Nobody found', message: 'Nobody works here yet.' }}
        renderItem={(person) => <Person person={person} />}
      >
        <HrShopFilter area="attendance" value={shop ?? ''} onChange={(next) => change({ shop: next })} />
        {list.view === 'empty' ? above : null}
      </HrList>
    </>
  );
}

function Person({ person }: { person: BalanceRow }) {
  const { employeeId, name, employeeCode, shop, noJoiningDay } = person;
  const counted = countedOf(person);
  return (
    <HrOpenCard title={name} about={`${employeeCode}, ${shop?.name ?? 'no shop'}`} hint="Opens every line behind these numbers" onPress={() => router.push(balancePage(employeeId))}>
      {counted.map((balance) => <HrText key={balance.typeId}>{balanceLine(balance, lateOf(balance, person))}</HrText>)}
      {counted.length === 0 ? <HrText tone="muted">No days of leave here.</HrText> : null}
      {noJoiningDay ? <HrText tone="muted">Joining day missing</HrText> : null}
    </HrOpenCard>
  );
}

const styles = StyleSheet.create({
  screen: { paddingBottom: 0 },
  header: { alignItems: 'flex-start', gap: spacing.sm },
});
