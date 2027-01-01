import { Pressable, StyleSheet } from 'react-native';
import { RefusalText } from '@/components/RefusalText';
import { Panel } from '@/components/kit/Panel';
import { Button, Muted } from '@/components/ui';
import type { Refusal } from '@/lib/errors';
import { colors, spacing } from '@/theme';

type Props = {
  stage: 'open' | 'sending' | 'checking' | 'unknown' | 'saved';
  refusal: Refusal | null;
  note: string | null;
  /** What is being changed, in one or two words. */
  what: string;
  /** Something is changed, and the draft has been looked for. */
  isReady: boolean;
  marked?: readonly string[];
  /** Shows the field that the words are about. */
  onLook?: () => void;
  onSaveAgain: () => void;
  onCheck: () => void;
  meanwhile: { text: string; isRead: boolean; onKeep: () => void; onStartAnew: () => void; onReload: () => void } | null;
  label: string;
  onSave: () => void;
  /** Why it cannot be saved yet. */
  reason?: string | null;
  /** The reason is something to put right, not just a wait. */
  wrong?: boolean;
  disabled?: boolean;
};

/**
 * The foot of a form that changes a record (hooks/use-edit-form): the button that saves, and in its place what the person has to
 * decide first, such as after a lost answer or when somebody else was faster.
 */
export function EditFooter({ stage, refusal, note, what, isReady, marked, onLook, onSaveAgain, onCheck, meanwhile, label, onSave, reason, wrong, disabled }: Props) {
  const isBusy = stage === 'sending' || stage === 'checking';
  if (stage === 'unknown' || (stage === 'checking' && !meanwhile)) {
    return (
      <Panel title="Not known yet" text={`We couldn’t tell whether your changes of this ${what} were saved. Saving them again does no harm.`} note={note}>
        <Button label="Save again" onPress={onSaveAgain} disabled={isBusy} />
        <Button label="Check" variant="secondary" onPress={onCheck} disabled={isBusy} loading={isBusy} />
      </Panel>
    );
  }
  if (meanwhile) {
    return (
      <Panel title="Changed meanwhile" text={meanwhile.text} note={refusal?.message ?? null}>
        {meanwhile.isRead ? (
          <>
            <Button label="Keep my changes" onPress={meanwhile.onKeep} disabled={isBusy} />
            <Button label={`Start from the ${what} as it is now`} variant="secondary" onPress={meanwhile.onStartAnew} disabled={isBusy} />
          </>
        ) : <Button label="Load it again" onPress={meanwhile.onReload} loading={isBusy} />}
      </Panel>
    );
  }
  const words = (
    <>
      <RefusalText refusal={refusal} shown={marked} />
      {stage === 'saved' ? <Muted>Saved.</Muted> : reason ? <Muted style={wrong ? styles.wrong : undefined}>{reason}</Muted> : null}
    </>
  );
  return (
    <>
      {onLook && (refusal || reason) ? <Pressable onPress={onLook} style={styles.words} accessibilityRole="button" accessibilityHint="Shows the field">{words}</Pressable> : words}
      <Button label={label} onPress={onSave} loading={isBusy} disabled={disabled || !!reason || !isReady || stage !== 'open'} />
    </>
  );
}

const styles = StyleSheet.create({ words: { gap: spacing.xs }, wrong: { color: colors.danger } });
