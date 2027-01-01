import { StyleSheet, Text, View } from 'react-native';
import { router, type Href } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { confirmAction } from '@/components/ConfirmSheet';
import { Button } from '@/components/ui';
import { foundRoute, startAfresh, type UnknownSave } from '@/lib/save-once';
import { colors, radius, spacing, typography } from '@/theme';

type Props = {
  save: {
    unknown: UnknownSave<unknown> | null;
    busy: boolean;
    check: () => unknown;
    resend: () => unknown;
    startNew: () => unknown;
  };
  /** What is being saved, in one or two words: "payment", "sale", "receipt". */
  what: string;
  /** Empties the form after "Start a new one". Not run when the form holds what was never saved. */
  onStartOver?: () => unknown;
  /** Runs instead when the form is kept: a key an earlier version left in its draft is dropped here. */
  onKeep?: () => unknown;
  /** Where the form goes after a save, for "Open what was saved": it can say more than the kind and the id, such as the shop. */
  route?: (id: string) => Href;
};

/**
 * "Not known yet", the same on every form: ask the server, send the same save again, or start a new
 * one after a warning. Renders nothing while the save's end is known. Put it where the save button
 * was (the footer), and hide that button.
 */
export function UnknownSavePanel({ save, what, onStartOver, onKeep, route: own }: Props) {
  const { unknown, busy } = save;
  if (!unknown) return null;

  const used = unknown.why === 'key-used';
  const route = foundRoute(unknown.found, own);
  const explain =
    used
      ? `Something was already saved from this form, and it is not what you see here. Look at it before saving this ${what} again.`
      : unknown.why === 'in-progress'
        ? `The server is still working on this ${what}. Check again in a moment.`
        : `We couldn’t tell whether this ${what} was saved. The form is held so that it is not saved twice.`;

  async function warnThenStartNew() {
    const isSure = await confirmAction({
      title: `Start a new ${what}?`,
      message: used
        ? `What was saved before stays as it is. The form keeps what you see, to be saved as a new ${what}.`
        : `The first one may already be saved. A new one can record the same ${what} twice. Check first, or look for it in the list.`,
      confirmLabel: 'Start a new one',
      tone: 'danger',
    });
    if (isSure) await startAfresh(save, { empty: onStartOver, keep: onKeep });
  }

  return (
    <View style={styles.panel} accessibilityRole="alert" accessibilityLiveRegion="polite" testID="unknown-save">
      <View style={styles.head}>
        <Ionicons name="help-circle" size={20} color={colors.warning} />
        <Text style={styles.title}>Not known yet</Text>
      </View>
      <Text style={styles.text}>{explain}</Text>
      {unknown.note ? <Text style={styles.note}>{unknown.note}</Text> : null}
      {route ? <Button label="Open what was saved" onPress={() => router.push(route as Href)} disabled={busy} /> : null}
      {unknown.canResend ? <Button label="Save again" onPress={() => void save.resend()} disabled={busy} loading={busy} /> : null}
      <Button label="Check" variant={unknown.canResend || route ? 'secondary' : 'primary'} onPress={() => void save.check()} disabled={busy} loading={busy && !unknown.canResend} />
      <Button label="Start a new one" variant="ghost" size="sm" onPress={() => void warnThenStartNew()} disabled={busy} />
    </View>
  );
}

const styles = StyleSheet.create({
  panel: { gap: spacing.xs, padding: spacing.md, borderRadius: radius.lg, backgroundColor: colors.warningLight },
  head: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  title: { fontSize: typography.size.md, fontWeight: '700', color: colors.text },
  text: { fontSize: typography.size.base, color: colors.text, lineHeight: 20 },
  note: { fontSize: typography.size.sm, color: colors.textSecondary },
});
