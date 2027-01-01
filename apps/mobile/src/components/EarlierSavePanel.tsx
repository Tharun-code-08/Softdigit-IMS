import { useCallback, useEffect, useRef, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { confirmAction } from '@/components/ConfirmSheet';
import { Button } from '@/components/ui';
import { checkSave } from '@/hooks/use-save-once';
import { askEarlier } from '@/lib/earlier-save';
import { useIsOnline } from '@/lib/network';
import type { SaveKind } from '@/lib/save-once';
import { colors, radius, spacing, typography } from '@/theme';

type Props = {
  /** The key the earlier version sent this form with. */
  oldKey: string | undefined;
  /** What is being saved, in one or two words. */
  what: string;
  /** The server holds it: what is on the form is saved. */
  onFound: (kind: SaveKind, id: string) => void;
  /** The person looked and it is not there: the form opens, to be saved under a new key. */
  onRelease: () => void;
};

/**
 * Stands where the save button is while a form from an earlier version of the app waits for an
 * answer about its last save. The form stays as it was until that is settled.
 */
export function EarlierSavePanel({ oldKey, what, onFound, onRelease }: Props) {
  const online = useIsOnline();
  const [note, setNote] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const found = useRef(onFound);
  found.current = onFound;
  const live = useRef(true);
  useEffect(() => {
    live.current = true;
    return () => {
      live.current = false;
    };
  }, []);

  const check = useCallback(async () => {
    setBusy(true);
    const answer = await askEarlier(oldKey, checkSave);
    if (!live.current) return;
    setBusy(false);
    if (answer.saved) found.current(answer.kind, answer.id);
    else setNote(answer.note);
  }, [oldKey]);

  useEffect(() => {
    if (online) void check();
  }, [online, check]);

  async function release() {
    if (await confirmAction({ title: `Is the ${what} not there?`, message: 'Look in the list first. If it was saved after all, saving again records it twice.', confirmLabel: 'It is not there', tone: 'danger' })) onRelease();
  }

  return (
    <View style={styles.panel} accessibilityRole="alert" accessibilityLiveRegion="polite" testID="earlier-save">
      <Text style={styles.title}>Not known yet</Text>
      <Text style={styles.text}>{`The last save of this ${what} got no answer. It is held as it was so that it is not saved twice.`}</Text>
      {note ? <Text style={styles.note}>{note}</Text> : null}
      <Button label="Check" onPress={() => void check()} disabled={busy || !online} loading={busy} />
      <Button label="It is not there, let me save it" variant="ghost" size="sm" onPress={() => void release()} disabled={busy} />
    </View>
  );
}

const styles = StyleSheet.create({
  panel: { gap: spacing.xs, padding: spacing.md, borderRadius: radius.lg, backgroundColor: colors.warningLight },
  title: { fontSize: typography.size.md, fontWeight: '700', color: colors.text },
  text: { fontSize: typography.size.base, color: colors.text, lineHeight: 20 },
  note: { fontSize: typography.size.sm, color: colors.textSecondary },
});
