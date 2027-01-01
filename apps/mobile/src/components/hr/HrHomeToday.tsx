import { useState } from 'react';
import { Ionicons } from '@expo/vector-icons';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { HrRows } from '@/components/hr/HrLinks';
import { HrButtons, HrSection, HrText } from '@/components/hr/HrParts';
import { Button, KpiTile, type Tone } from '@/components/ui';
import { timeOn } from '@/lib/hr/clock';
import type { Group } from '@/lib/hr/day-text';
import { everybodyToday, groupPath, shopName, shopRows, shopText, todayTiles } from '@/lib/hr/home-rows';
import { notStartedText } from '@/lib/hr/home-text';
import type { HrToday, ShopToday } from '@/lib/hr/home-types';
import { hrRouteFor } from '@/lib/hr/hr-links';
import { openHrAddress } from '@/lib/hr/open-page';
import { people } from '@/lib/hr/payroll-format';
import { colors, spacing, typography } from '@/theme';

const LOOK: Partial<Record<Group, { icon: keyof typeof Ionicons.glyphMap; tone: Tone }>> = {
  in: { icon: 'checkmark-circle-outline', tone: 'success' },
  out: { icon: 'close-circle-outline', tone: 'danger' },
  leave: { icon: 'sunny-outline', tone: 'info' },
  later: { icon: 'ellipsis-horizontal', tone: 'default' },
  off: { icon: 'remove-outline', tone: 'default' },
  'no-shift': { icon: 'calendar-outline', tone: 'warning' },
  'hr-marks': { icon: 'create-outline', tone: 'warning' },
};
/** The list of shops begins with so many. */
const FIRST_SHOPS = 8;

/** How many people are in, late, off or missing now, for everybody and for each shop. */
export function HrHomeToday({ today }: { today: HrToday }) {
  const { date, at, counts, notStarted, shops } = today;
  const [showsAll, setShowsAll] = useState(false);
  const shown = showsAll ? shops : shops.slice(0, FIRST_SHOPS);
  const isHere = hrRouteFor(groupPath(date, 'in')) !== null;
  const icon = isHere ? undefined : 'open-outline';
  return (
    <>
      <View style={styles.head}>
        <Text style={styles.title} accessibilityRole="header">Today</Text>
        <HrText tone="muted">{`${people(everybodyToday(today))}, as of ${timeOn(date, at)}`}</HrText>
      </View>
      <View style={styles.tiles}>
        {todayTiles(today).map(({ group, label, count, caption }) => <KpiTile key={group} label={label} value={count} caption={caption} {...LOOK[group]} onPress={() => openHrAddress(groupPath(date, group))} />)}
      </View>
      {notStarted > 0 ? <HrText tone="muted">{notStartedText(notStarted)}</HrText> : null}
      <HrButtons>
        {counts.late > 0 ? <Button label="Who came late" icon={icon} variant="secondary" size="sm" fullWidth={false} onPress={() => openHrAddress(groupPath(date, 'late'))} /> : null}
        <Button label="Attendance" icon={icon} variant="secondary" size="sm" fullWidth={false} onPress={() => openHrAddress('/hr/attendance')} />
      </HrButtons>
      {isHere ? null : <HrText tone="muted">The numbers and Attendance open on the website.</HrText>}
      {shops.length > 1 ? (
        <HrSection title="Today by shop">
          {shown.map((shop) => <Shop key={shop.shop?.id ?? 'none'} shop={shop} today={today} />)}
          {shown.length < shops.length ? <Button label={`Show all ${shops.length}`} variant="ghost" size="sm" accessibilityLabel={`Show all ${shops.length} shops`} onPress={() => setShowsAll(true)} /> : null}
        </HrSection>
      ) : null}
    </>
  );
}

/** One shop in one line. A tap shows every number of it. */
function Shop({ shop, today }: { shop: ShopToday; today: HrToday }) {
  const [isOpen, setOpen] = useState(false);
  return (
    <View style={styles.shop}>
      <Pressable onPress={() => setOpen((now) => !now)} style={({ pressed }) => [styles.shopHead, pressed && styles.pressed]} accessibilityRole="button" accessibilityState={{ expanded: isOpen }} accessibilityLabel={`${shopName(shop)}: ${shopText(shop)}`}>
        <View style={styles.main}>
          <HrText tone="strong">{shopName(shop)}</HrText>
          <HrText tone="muted">{shopText(shop)}</HrText>
        </View>
        <Ionicons name={isOpen ? 'chevron-up' : 'chevron-down'} size={18} color={colors.muted} />
      </Pressable>
      {isOpen ? <HrRows rows={shopRows(shop, today)} /> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  head: { marginTop: spacing.sm },
  title: { fontSize: typography.size.lg, fontWeight: '700', color: colors.text },
  tiles: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.md },
  shop: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.border },
  shopHead: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, minHeight: 48, paddingVertical: spacing.sm },
  pressed: { backgroundColor: colors.pressed },
  main: { flex: 1 },
});
