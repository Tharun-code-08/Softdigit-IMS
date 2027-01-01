import { useState } from 'react';
import { StyleSheet } from 'react-native';
import { router, Stack, type Href } from 'expo-router';
import { FilterChips } from '@/components/FilterChips';
import { HrLeaveFilterSheet } from '@/components/hr/HrLeaveFilterSheet';
import { HrLeaveRow } from '@/components/hr/HrLeaveRow';
import { HrLeaveStarted } from '@/components/hr/HrLeaveSwitch';
import { HrLeaveTabs } from '@/components/hr/HrLeaveTabs';
import { HrList } from '@/components/hr/HrList';
import { Button, Screen } from '@/components/ui';
import { useHrAddress } from '@/hooks/use-hr-address';
import { useHrLeaveRequests } from '@/hooks/use-hr-leave';
import { useHrLeaveTypes, useHrShops } from '@/hooks/use-hr-setup';
import { useReadOnlyPlan } from '@/hooks/use-plan';
import { ID } from '@/lib/hr/address';
import { LEAVE_SHOWN, shownText } from '@/lib/hr/leave-filters';

/** All leave that people asked for or HR recorded, the newest first. The search and the filters stand in the address. */
export default function HrLeaveRequestsScreen() {
  return (
    <Screen style={styles.screen}>
      <HrLeaveStarted tab="/hr/leave/requests">{() => <Requests />}</HrLeaveStarted>
    </Screen>
  );
}

const ADDRESS = { search: 'search', status: ['WAITING', 'APPROVED', 'REJECTED', 'CANCELLED'], type: ID, shop: ID } as const;

function Requests() {
  const { asked, change, isFiltered, showAll } = useHrAddress(ADDRESS);
  const { search, status, type: typeId, shop: shopId } = asked;
  const readOnly = useReadOnlyPlan();
  const list = useHrLeaveRequests({ status, typeId, shopId, search });
  const types = useHrLeaveTypes().data;
  const shops = useHrShops().data;
  const [filtering, setFiltering] = useState(false);

  return (
    <>
      <Stack.Screen options={{ headerRight: readOnly ? undefined : () => <Button label="Record" icon="add" size="sm" fullWidth={false} accessibilityLabel="Record leave" onPress={() => router.push('/hr/leave-record' as Href)} /> }} />
      <HrLeaveTabs tab="/hr/leave/requests" shop={shopId} />
      <HrList
        list={list}
        about="the leave requests"
        part={JSON.stringify(asked)}
        search={{ value: search, placeholder: 'Search people', onSearch: (typed) => change({ search: typed }) }}
        shown={shownText({ typeId, shopId }, { types, shops })}
        isFiltered={isFiltered}
        onShowAll={showAll}
        onFilter={() => setFiltering(true)}
        empty={{ icon: 'sunny-outline', title: 'There is no leave yet.', message: 'What people ask for in the phone app stands here. You can also record leave for one person or many.' }}
        renderItem={(leave) => <HrLeaveRow leave={leave} />}
      >
        <FilterChips value={status ?? ''} onChange={(next) => change({ status: next })} options={LEAVE_SHOWN} />
      </HrList>
      {filtering ? <HrLeaveFilterSheet type={typeId} shop={shopId} onShow={change} onClose={() => setFiltering(false)} /> : null}
    </>
  );
}

const styles = StyleSheet.create({
  screen: { paddingBottom: 0 },
});
