import { StyleSheet, View } from 'react-native';
import { router, type Href } from 'expo-router';
import { HomeRows } from '@/components/home/HomeRows';
import { Button, Muted, Title } from '@/components/ui';
import { useMoney } from '@/hooks/use-party-money';
import { useLastTillSales, type Shift } from '@/hooks/use-pos';
import { useServerCan } from '@/hooks/use-server-can';
import { countText } from '@/lib/accounting-home';
import type { HomeRow } from '@/lib/home/blocks';
import { companyToday, timeOn } from '@/lib/kit/clock';
import { saleText } from '@/lib/pos/till-sales';
import { spacing } from '@/theme';

const MOST_BILLS = 3;

/**
 * On top of Home for whoever has a shift open in the shop that they work in: the next sale, the last bills of today to print or send again, and the end of the shift. One that was left open says
 * since which day. `shopName`: where there are several. `canSell`: false once the plan has ended.
 */
export function AtTheTill({ shift, shopId, shopName, canSell }: { shift: Shift; shopId: string; shopName?: string; canSell: boolean }) {
  const today = companyToday();
  const money = useMoney();
  const canList = useServerCan('till-sales');
  const tillId = shift.posProfileId ?? '';
  const bills = useLastTillSales({ shopId, day: today, tillId }, { most: MOST_BILLS, enabled: canList });
  const open = (pathname: string) => router.push({ pathname, params: { shopId, tillId } } as unknown as Href);
  const rows = bills.map((sale): HomeRow => ({
    id: sale.id,
    icon: 'receipt-outline',
    tone: 'default',
    title: [sale.number, sale.buyer].filter(Boolean).join(' · '),
    about: saleText(sale, { showsTill: false, money }),
    route: `/pos/receipt?invoiceId=${sale.id}&from=list`,
  }));
  return (
    <View style={styles.block}>
      <View>
        <Title>{[shift.posProfile?.name ?? 'Shop counter', shopName].filter(Boolean).join(' · ')}</Title>
        <Muted>{`Shift open since ${timeOn(today, shift.openedAt)} · ${countText(shift.salesCount, 'sale')}`}</Muted>
      </View>
      {canSell ? <Button label="New sale" icon="storefront-outline" size="lg" onPress={() => router.push((tillId ? `/pos?tillId=${tillId}` : '/pos') as Href)} /> : null}
      <View style={styles.buttons}>
        {canList ? <View style={styles.button}><Button label="Today’s sales" variant="secondary" size="sm" onPress={() => open('/pos/sales')} /></View> : null}
        <View style={styles.button}><Button label="Close shift" variant="secondary" size="sm" onPress={() => open('/pos/shift')} /></View>
      </View>
      <HomeRows rows={rows} />
    </View>
  );
}

const styles = StyleSheet.create({
  block: { gap: spacing.sm, marginBottom: spacing.base },
  // With large text one goes below the other.
  buttons: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm },
  button: { flexGrow: 1, flexBasis: 140 },
});
