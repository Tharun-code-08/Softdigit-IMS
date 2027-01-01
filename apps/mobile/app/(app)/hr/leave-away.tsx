import { StyleSheet } from 'react-native';
import * as Print from 'expo-print';
import { HrLeaveStarted } from '@/components/hr/HrLeaveSwitch';
import { HrLeaveTabs } from '@/components/hr/HrLeaveTabs';
import { HrList } from '@/components/hr/HrList';
import { HrText } from '@/components/hr/HrParts';
import { HrShopFilter } from '@/components/hr/HrShopField';
import { HrDayStepper } from '@/components/hr/HrSteppers';
import { Button, Card, Muted, Screen } from '@/components/ui';
import { useHrAddress } from '@/hooks/use-hr-address';
import { useHrAway } from '@/hooks/use-hr-leave';
import { useHrShops } from '@/hooks/use-hr-setup';
import { useWholeList } from '@/hooks/use-whole-list';
import { ID } from '@/lib/hr/address';
import { awaySheet, awayTitle, whereText } from '@/lib/hr/away-print';
import { companyToday, isRealDay } from '@/lib/hr/clock';
import { awayText } from '@/lib/hr/leave-text';
import type { Away } from '@/lib/hr/leave-types';
import { spacing } from '@/theme';

/** Who does not work on one day. The list can be printed for the shop, so it never says which leave it is. */
export default function HrLeaveAwayScreen() {
  return (
    <Screen style={styles.screen}>
      <HrLeaveStarted tab="/hr/leave/away">{() => <WhoIsAway />}</HrLeaveStarted>
    </Screen>
  );
}

const ADDRESS = { date: isRealDay, shop: ID };
const personId = ({ employeeId }: Away) => employeeId;

function WhoIsAway() {
  const { asked, change } = useHrAddress(ADDRESS);
  const { date = companyToday(), shop } = asked;
  const shops = useHrShops().data;
  const query = useHrAway({ date, shopId: shop });
  const list = useWholeList(query, query.data ?? [], personId);
  const title = awayTitle(date, whereText(shop, shops));

  async function print() {
    try {
      await Print.printAsync({ html: awaySheet(list.rows, title) });
    } catch {
      // Closing the print screen ends here too, so this does not say that anything failed.
    }
  }

  return (
    <>
      <HrLeaveTabs tab="/hr/leave/away" shop={shop} />
      <HrList
        list={list}
        about="who is away"
        part={`${date} ${shop}`}
        header={
          <Card style={styles.card}>
            <Muted>{title}</Muted>
            <Button label="Print" icon="print-outline" variant="secondary" size="sm" fullWidth={false} accessibilityLabel="Print who is away" onPress={() => void print()} />
          </Card>
        }
        empty={{ icon: 'people-outline', title: 'Nobody is away on this day.', message: 'Leave, holidays and days off show here.' }}
        renderItem={(one) => (
          <Card style={styles.card}>
            <HrText tone="strong">{one.name}</HrText>
            <Muted>{one.designation ?? one.employeeCode}</Muted>
            <HrText>{awayText(one)}</HrText>
          </Card>
        )}
      >
        <HrDayStepper value={date} onChange={(next) => change({ date: next })} />
        <HrShopFilter area="attendance" value={shop ?? ''} onChange={(next) => change({ shop: next })} />
      </HrList>
    </>
  );
}

const styles = StyleSheet.create({
  screen: { paddingBottom: 0 },
  card: { gap: spacing.xs, marginBottom: 0 },
});
