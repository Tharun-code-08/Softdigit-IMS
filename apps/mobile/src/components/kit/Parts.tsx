import type { ReactNode } from 'react';
import { Ionicons } from '@expo/vector-icons';
import { StyleSheet, Text, View } from 'react-native';
import { StaleNotice } from '@/components/StaleNotice';
import { Badge, Card } from '@/components/ui';
import { companyToday, timeOn } from '@/lib/kit/clock';
import type { Status } from '@/lib/kit/status';
import { colors, spacing, typography } from '@/theme';

/** How something stands, in as many badges as it needs. */
export function Statuses({ statuses }: { statuses: readonly Status[] }) {
  return statuses.length === 0 ? null : <View style={styles.badges}>{statuses.map(({ label, tone }, index) => <Badge key={index} label={label} tone={tone} />)}</View>;
}

/** A part of a page. `warning`: there is something to do here. */
export function Section({ title, warning = false, children }: { title?: string; warning?: boolean; children: ReactNode }) {
  return (
    <Card style={[styles.section, warning && styles.warning]}>
      {title ? <Text style={styles.title} accessibilityRole="header">{title}</Text> : null}
      {children}
    </Card>
  );
}

/** One of several things in a section, under a line that parts it from the one before. */
export const Item = ({ first, children }: { first: boolean; children: ReactNode }) => <View style={[styles.item, !first && styles.parted]}>{children}</View>;

/** A sentence in a section. */
export const Words = ({ children, tone = 'plain' }: { children: string; tone?: 'plain' | 'strong' | 'muted' }) => <Text style={[styles.text, tone === 'strong' && styles.strong, tone === 'muted' && styles.muted]}>{children}</Text>;

/** Small buttons beside each other, in as many rows as they need. */
export const Buttons = ({ children }: { children: ReactNode }) => <View style={styles.buttons}>{children}</View>;

/** Why something cannot be changed here. */
export function Locked({ children }: { children: string }) {
  return (
    <View style={styles.locked}>
      <Ionicons name="lock-closed-outline" size={18} color={colors.muted} />
      <Text style={[styles.text, styles.muted, styles.lockedText]}>{children}</Text>
    </View>
  );
}

/** What is on the screen stays when a new reading fails, so the page says since when it is old. */
export function NotUpToDate({ query }: { query: { isRefetchError: boolean; dataUpdatedAt: number; refetch: () => unknown } }) {
  if (!query.isRefetchError) return null;
  return <StaleNotice message={`Not up to date since ${timeOn(companyToday(), new Date(query.dataUpdatedAt).toISOString())}.`} onRetry={() => void query.refetch()} />;
}

const styles = StyleSheet.create({
  badges: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.xs },
  section: { gap: spacing.sm, marginBottom: 0 },
  warning: { backgroundColor: colors.warningLight, borderColor: colors.warning },
  title: { fontSize: typography.size.md, fontWeight: '700', color: colors.text },
  item: { gap: spacing.sm },
  parted: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.border, paddingTop: spacing.md, marginTop: spacing.xs },
  text: { fontSize: typography.size.base, lineHeight: 20, color: colors.text },
  strong: { fontWeight: '600' },
  muted: { color: colors.muted },
  buttons: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm },
  locked: { flexDirection: 'row', gap: spacing.sm, paddingHorizontal: spacing.xs },
  lockedText: { flex: 1 },
});
