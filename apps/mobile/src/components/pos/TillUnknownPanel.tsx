import { StyleSheet, Text, View } from 'react-native';
import { router, type Href } from 'expo-router';
import { Button } from '@/components/ui';
import { savedRoute, type UnknownSave } from '@/lib/save-once';
import { colors, radius, spacing, typography } from '@/theme';

type Props = {
  save: {
    unknown: UnknownSave<unknown> | null;
    busy: boolean;
    check: () => unknown;
    resend: () => unknown;
  };
  /** Sets this sale aside and starts the next one. */
  onNewSale: () => void;
};

/**
 * The till's "not known yet": charge the same sale again with the same key (the server decides,
 * whatever the stock or shift say now), ask the server, or set it aside and serve the next buyer.
 */
export function TillUnknownPanel({ save, onNewSale }: Props) {
  const { unknown, busy } = save;
  if (!unknown) return null;
  const route = unknown.found ? savedRoute(unknown.found.kind, unknown.found.id) : null;
  const explain =
    unknown.why === 'key-used'
      ? 'A different sale was already saved from this one. Look at it, and in Bills, before selling again.'
      : unknown.why === 'in-progress'
        ? 'The server is still working on this sale. Check again in a moment.'
        : 'No answer came back, so the sale may be done. Charging again does not charge twice.';

  return (
    <View style={styles.panel} accessibilityRole="alert" accessibilityLiveRegion="polite" testID="unknown-sale">
      <Text style={styles.title}>Sale not confirmed</Text>
      <Text style={styles.text}>{explain}</Text>
      {unknown.note ? <Text style={styles.note}>{unknown.note}</Text> : null}
      {route ? <Button label="Open that bill" onPress={() => router.push(route as Href)} disabled={busy} /> : null}
      {unknown.canResend ? <Button label="Charge again" onPress={() => void save.resend()} disabled={busy} loading={busy} /> : null}
      <Button label="Check" variant={unknown.canResend || route ? 'secondary' : 'primary'} onPress={() => void save.check()} disabled={busy} />
      {/* Never switched off: the next buyer does not wait for a slow link. */}
      <Button label="Start a new sale" variant="ghost" size="sm" onPress={onNewSale} />
    </View>
  );
}

const styles = StyleSheet.create({
  panel: { gap: spacing.xs, padding: spacing.md, borderRadius: radius.lg, backgroundColor: colors.warningLight },
  title: { fontSize: typography.size.md, fontWeight: '700', color: colors.text },
  text: { fontSize: typography.size.base, color: colors.text, lineHeight: 20 },
  note: { fontSize: typography.size.sm, color: colors.textSecondary },
});
