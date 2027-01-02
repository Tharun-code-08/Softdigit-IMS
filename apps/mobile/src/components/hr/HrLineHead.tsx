import { Ionicons } from '@expo/vector-icons';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { HrFacts } from '@/components/hr/HrSheet';
import { Badge, Muted } from '@/components/ui';
import type { HrApproval } from '@/lib/hr/approval-line';
import { kindName } from '@/lib/hr/approval-text';
import { formatDayShort } from '@/lib/hr/dates';
import { colors, radius, spacing, typography } from '@/theme';

/** Whether a line is chosen to be decided with others. */
export type HrChoice = { chosen: boolean; label: string; onChange: (chosen: boolean) => void };

type Props = {
  line: Pick<HrApproval, 'name' | 'employeeCode' | 'shop' | 'kind' | 'date'>;
  details: string[];
  choice?: HrChoice | null;
  /** Left out: this line has no page here. `label`: what it opens, and of whom. */
  open?: { label: string; onPress: () => void } | null;
};

/** Who and what a line of Approvals is about. A tap opens its page. */
export function HrLineHead({ line: { name, employeeCode, shop, kind, date }, details, choice, open }: Props) {
  const text = (
    <View style={styles.text}>
      <View style={styles.head}>
        <View style={styles.who}>
          <Text style={styles.name}>{name}</Text>
          <Muted>{[employeeCode, shop?.name ?? 'No shop'].filter(Boolean).join(' · ')}</Muted>
        </View>
        <View style={styles.what}>
          <Badge label={kindName(kind)} tone="primary" />
          {date ? <Muted>{formatDayShort(date)}</Muted> : null}
        </View>
      </View>
      <HrFacts lines={details} />
    </View>
  );
  return (
    <View style={styles.row}>
      {choice ? (
        <Pressable onPress={() => choice.onChange(!choice.chosen)} hitSlop={spacing.xs} style={styles.check} accessibilityRole="checkbox" accessibilityState={{ checked: choice.chosen }} accessibilityLabel={choice.label}>
          <Ionicons name={choice.chosen ? 'checkbox' : 'square-outline'} size={24} color={choice.chosen ? colors.primary : colors.muted} />
        </Pressable>
      ) : null}
      {open ? (
        <Pressable onPress={open.onPress} style={({ pressed }) => [styles.open, pressed && styles.pressed]} accessibilityRole="button" accessibilityHint={open.label}>
          {text}
          <Ionicons name="chevron-forward" size={18} color={colors.muted} style={styles.chevron} />
        </Pressable>
      ) : text}
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'flex-start', gap: spacing.sm },
  check: { width: 40, height: 44, alignItems: 'center', justifyContent: 'center', marginLeft: -spacing.sm, marginTop: -spacing.sm },
  open: { flex: 1, minHeight: 48, flexDirection: 'row', alignItems: 'flex-start', borderRadius: radius.md },
  pressed: { backgroundColor: colors.pressed },
  text: { flex: 1, gap: spacing.sm },
  // With large text the kind goes below the name instead of squeezing it.
  head: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', gap: spacing.sm },
  who: { flexGrow: 1, flexShrink: 1, flexBasis: 120 },
  name: { fontSize: typography.size.md, fontWeight: '600', color: colors.text },
  what: { alignItems: 'flex-end', gap: spacing.xs },
  chevron: { marginTop: 2, marginLeft: spacing.xs },
});
