import { Pressable, StyleSheet } from 'react-native';
import type { Href } from 'expo-router';
import { RefusalText } from '@/components/RefusalText';
import { UnknownSavePanel } from '@/components/UnknownSavePanel';
import { Button, Muted } from '@/components/ui';
import type { Refusal } from '@/lib/errors';
import type { UnknownSave } from '@/lib/save-once';
import { colors, spacing } from '@/theme';

type Props = {
  save: {
    unknown: UnknownSave<unknown> | null;
    refusal: Refusal | null;
    ready: boolean;
    busy: boolean;
    check: () => unknown;
    resend: () => unknown;
    startNew: () => Promise<void>;
  };
  /** What is being saved, in one or two words. */
  what: string;
  label: string;
  onSave: () => void;
  /** Why it cannot be saved yet. */
  reason?: string | null;
  /** The reason is something to put right, not just a wait. */
  wrong?: boolean;
  disabled?: boolean;
  /** Empties the form after "Start a new one". Not run when the form holds what was never saved. */
  onStartOver?: () => unknown;
  /** Runs instead when the form is kept (see UnknownSavePanel). */
  onKeep?: () => unknown;
  /** Where the form goes after a save (see UnknownSavePanel). */
  route?: (id: string) => Href;
  /** The server's field names the form marks itself. */
  marked?: readonly string[];
  /** Shows the field that the reason or the refusal is about: a tap on the words leads there. */
  onLook?: () => void;
};

/** The foot of a create form on `useSaveOnce`: the save button, or the "not known yet" panel in its place. */
export function SaveFooter({ save, what, label, onSave, reason, wrong, disabled, onStartOver, onKeep, route, marked, onLook }: Props) {
  if (save.unknown) return <UnknownSavePanel save={save} what={what} onStartOver={onStartOver} onKeep={onKeep} route={route} />;
  const words = (
    <>
      <RefusalText refusal={save.refusal} shown={marked} />
      {reason ? <Muted style={wrong ? styles.wrong : undefined}>{reason}</Muted> : null}
    </>
  );
  return (
    <>
      {onLook && (save.refusal || reason) ? <Pressable onPress={onLook} style={styles.words} accessibilityRole="button" accessibilityHint="Shows the field">{words}</Pressable> : words}
      <Button label={label} onPress={onSave} loading={save.busy} disabled={disabled || !!reason || !save.ready || save.busy} />
    </>
  );
}

const styles = StyleSheet.create({ words: { gap: spacing.xs }, wrong: { color: colors.danger } });
