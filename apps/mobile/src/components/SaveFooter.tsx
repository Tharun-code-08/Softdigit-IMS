import { StyleSheet } from 'react-native';
import { RefusalText } from '@/components/RefusalText';
import { UnknownSavePanel } from '@/components/UnknownSavePanel';
import { Button, Muted } from '@/components/ui';
import type { Refusal } from '@/lib/errors';
import type { UnknownSave } from '@/lib/save-once';
import { colors } from '@/theme';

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
  /** The server's field names the form marks itself. */
  marked?: readonly string[];
};

/** The foot of a create form on `useSaveOnce`: the save button, or the "not known yet" panel in its place. */
export function SaveFooter({ save, what, label, onSave, reason, wrong, disabled, onStartOver, marked }: Props) {
  if (save.unknown) {
    const keepForm = save.unknown.why === 'key-used';
    const startNew = async () => {
      await save.startNew();
      if (!keepForm) await onStartOver?.();
    };
    return <UnknownSavePanel save={{ ...save, startNew }} what={what} />;
  }
  return (
    <>
      <RefusalText refusal={save.refusal} shown={marked} />
      {reason ? <Muted style={wrong ? styles.wrong : undefined}>{reason}</Muted> : null}
      <Button label={label} onPress={onSave} loading={save.busy} disabled={disabled || !!reason || !save.ready || save.busy} />
    </>
  );
}

const styles = StyleSheet.create({ wrong: { color: colors.danger } });
