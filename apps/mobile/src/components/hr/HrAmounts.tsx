import type { ReactNode } from 'react';
import { Ionicons } from '@expo/vector-icons';
import { Pressable, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import { HrStatuses } from '@/components/hr/HrParts';
import { Card, KpiTile, Muted } from '@/components/ui';
import type { StatusName } from '@/lib/hr/status-words';
import { colors, radius, spacing, typography } from '@/theme';

/** Amounts beside what they are for. Each is given in words, mostly `rupees(…)` (lib/hr/payroll-format). With large text an amount goes below the name instead of squeezing it. */

/** A row of a list: who or what it is, and its amount. With `onPress` it opens its page. */
export function HrAmountRow({ title, about, amount, below, statuses = [], hint, onPress, children }: {
  title: string;
  /** Below the title, such as the number of the person. */
  about?: string;
  amount: string;
  /** Below the amount, such as how much of it is open. */
  below?: string;
  statuses?: readonly StatusName[];
  /** What a tap opens, for a screen reader. */
  hint?: string;
  onPress?: () => void;
  children?: ReactNode;
}) {
  const body = (
    <>
      <View style={styles.main}>
        <View style={styles.head}>
          <View style={styles.words}>
            <Text style={styles.title}>{title}</Text>
            {about ? <Muted>{about}</Muted> : null}
          </View>
          <View style={styles.sum}>
            <Text style={styles.amount}>{amount}</Text>
            {below ? <Muted style={styles.right}>{below}</Muted> : null}
          </View>
        </View>
        <HrStatuses statuses={statuses} />
        {children}
      </View>
      {onPress ? <Ionicons name="chevron-forward" size={18} color={colors.muted} style={styles.chevron} /> : null}
    </>
  );
  return (
    <Card style={styles.card}>
      {onPress ? <Pressable onPress={onPress} style={({ pressed }) => [styles.row, pressed && styles.pressed]} accessibilityRole="button" accessibilityHint={hint}>{body}</Pressable> : <View style={styles.row}>{body}</View>}
    </Card>
  );
}

/** One line of several in a section, such as a part of a payslip. `isTotal`: what the lines above it come to. */
export function HrAmountLine({ label, amount, note, isTotal = false }: { label: string; amount: string; /** What it comes from, below it. */ note?: string; isTotal?: boolean }) {
  return (
    <View style={[styles.line, isTotal && styles.total]} accessible>
      <View style={styles.head}>
        <Text style={[styles.label, isTotal && styles.strong]}>{label}</Text>
        <Text style={[styles.lineAmount, isTotal && styles.strong]}>{amount}</Text>
      </View>
      {note ? <Muted>{note}</Muted> : null}
    </View>
  );
}

export type HrTotal = { label: string; value: string | number; caption?: string };
/** With larger text than this a tile of half the width would shrink its amount too far. */
const LARGE_TEXT = 1.3;
/** What a run, a report or a check comes to: two beside each other, and with large text one below the other. */
export function HrTotals({ totals }: { totals: readonly HrTotal[] }) {
  const isLarge = useWindowDimensions().fontScale > LARGE_TEXT;
  if (isLarge) return <Card style={styles.card}>{totals.map(({ label, value, caption }) => <HrAmountLine key={label} label={label} amount={String(value)} note={caption} />)}</Card>;
  return <View style={styles.tiles}>{totals.map((total) => <KpiTile key={total.label} {...total} />)}</View>;
}

const styles = StyleSheet.create({
  card: { marginBottom: 0 },
  row: { flexDirection: 'row', alignItems: 'flex-start', gap: spacing.xs, borderRadius: radius.md },
  pressed: { backgroundColor: colors.pressed },
  main: { flex: 1, gap: spacing.xs },
  head: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', columnGap: spacing.md, rowGap: 2 },
  words: { flexGrow: 1, flexShrink: 1, flexBasis: 140 },
  title: { fontSize: typography.size.md, fontWeight: '600', color: colors.text },
  // To the right also where it stands in a line of its own.
  sum: { marginLeft: 'auto', maxWidth: '100%' },
  amount: { fontSize: typography.size.md, fontWeight: '700', color: colors.text, textAlign: 'right' },
  right: { textAlign: 'right' },
  chevron: { marginTop: 2 },
  line: { gap: 2, paddingVertical: spacing.xs },
  total: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.border, paddingTop: spacing.sm },
  label: { flexGrow: 1, flexShrink: 1, flexBasis: 140, fontSize: typography.size.base, lineHeight: 20, color: colors.text },
  lineAmount: { marginLeft: 'auto', maxWidth: '100%', fontSize: typography.size.base, lineHeight: 20, color: colors.text, textAlign: 'right' },
  strong: { fontWeight: '700' },
  tiles: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.md },
});
