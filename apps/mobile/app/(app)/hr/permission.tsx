import { StyleSheet } from 'react-native';
import { router, Stack, type Href } from 'expo-router';
import { HrLeaveSwitch } from '@/components/hr/HrLeaveSwitch';
import { HrLeaveTabs } from '@/components/hr/HrLeaveTabs';
import { HrRow } from '@/components/hr/HrLinks';
import { HrList } from '@/components/hr/HrList';
import { HrSection, HrText } from '@/components/hr/HrParts';
import { HrPermissionOnly } from '@/components/hr/HrPermissionOnly';
import { HrShopFilter } from '@/components/hr/HrShopField';
import { HrMonthField } from '@/components/hr/HrSteppers';
import { Button, Muted, Screen } from '@/components/ui';
import { useHrAddress } from '@/hooks/use-hr-address';
import { useHrPermissionLimits, useHrPermissionMonth } from '@/hooks/use-hr-leave';
import { useReadOnlyPlan } from '@/hooks/use-plan';
import { ID, MONTH } from '@/lib/hr/address';
import { companyToday } from '@/lib/hr/clock';
import { addMonths, formatDayShort } from '@/lib/hr/dates';
import { LEAVE_SETTINGS, permissionPath } from '@/lib/hr/leave-tabs';
import { LEAVE_STATUS } from '@/lib/hr/leave-text';
import { openHrAddress } from '@/lib/hr/open-page';
import { listedText } from '@/lib/hr/permission-text';
import type { PermissionRow } from '@/lib/hr/permission-types';

/** Short time off inside a shift: a month, how many everybody has used, and what they asked for. */
export default function HrPermissionScreen() {
  return (
    <Screen style={styles.screen}>
      <HrLeaveSwitch>{() => <HrPermissionOnly><Month /></HrPermissionOnly>}</HrLeaveSwitch>
    </Screen>
  );
}

const ADDRESS = { month: MONTH, shop: ID };
/** Permission can be asked for up to a year ahead. */
const MONTHS_AHEAD = 12;

function Month() {
  const { asked, change } = useHrAddress(ADDRESS);
  const thisMonth = companyToday().slice(0, 7);
  const { month = thisMonth, shop } = asked;
  const readOnly = useReadOnlyPlan();
  const list = useHrPermissionMonth({ month, shopId: shop });
  const limits = useHrPermissionLimits();
  const above = (
    <HrSection>
      <HrText tone="muted">{`Time off inside a shift.${limits ? ` ${limits}.` : ''} What is above that is unpaid.`}</HrText>
      <Button label="Change the limits" variant="ghost" size="sm" fullWidth={false} onPress={() => openHrAddress(LEAVE_SETTINGS)} />
    </HrSection>
  );
  return (
    <>
      <Stack.Screen options={{ headerRight: readOnly ? undefined : () => <Button label="Record" icon="add" size="sm" fullWidth={false} accessibilityLabel="Record permission" onPress={() => router.push('/hr/permission-record' as Href)} /> }} />
      <HrLeaveTabs tab="/hr/leave/permission" shop={shop} />
      <HrList
        list={list}
        about="permission"
        part={`${month} ${shop}`}
        header={above}
        empty={{ icon: 'people-outline', title: 'Nobody works here in this month', message: 'Choose another month or another shop.' }}
        renderItem={(row) => <Person row={row} />}
      >
        <HrMonthField value={month} max={addMonths(thisMonth, MONTHS_AHEAD)} onChange={(next) => change({ month: next })} />
        <HrShopFilter area="attendance" value={shop ?? ''} onChange={(next) => change({ shop: next })} />
        {list.view === 'empty' ? above : null}
      </HrList>
    </>
  );
}

/** One person, with each permission of the month. */
function Person({ row: { name, shop, used, left, requests } }: { row: PermissionRow }) {
  return (
    <HrSection title={name}>
      <Muted>{shop?.name ?? 'No shop'}</Muted>
      <HrText>{`Used ${used}, left ${left}.${requests.length === 0 ? ' No requests.' : ''}`}</HrText>
      {requests.map((one) => <HrRow key={one.id} title={`${formatDayShort(one.date)}, ${one.from} to ${one.to}`} text={listedText(one)} status={LEAVE_STATUS[one.status]} to={permissionPath(one.id)} />)}
    </HrSection>
  );
}

const styles = StyleSheet.create({
  screen: { paddingBottom: 0 },
});
