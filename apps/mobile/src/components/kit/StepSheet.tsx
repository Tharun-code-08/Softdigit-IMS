import { useEffect, useRef, type ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import { ReasonField } from '@/components/kit/Fields';
import { Sheet, SheetText } from '@/components/kit/Sheet';
import { StepNotes } from '@/components/kit/StepNotes';
import { Button } from '@/components/ui';
import { askToLeave, useLeaveGuard } from '@/hooks/use-leave-guard';
import type { StepHandle, StepResult } from '@/hooks/use-step';
import { useTyped } from '@/hooks/use-typed';
import { leaveQuestion } from '@/lib/kit/leave-rules';
import { reasonProblem } from '@/lib/kit/reasons';
import { spacing } from '@/theme';

/**
 * The window of a step that asks for something first: why a bill is voided, what was counted. It closes by itself once the step is
 * done, or was done by somebody else, and stays with the words of the server when it was refused. It is there only while it is
 * open: `{isVoiding ? <StepSheet … /> : null}`.
 *
 *   <StepSheet title="Void INV-0012?" text="It stays in the list, marked void. Its number is not used again." reason={{ hint: 'It stays with the bill.' }} isDanger
 *     confirmLabel="Void the bill" step={step} onConfirm={(reason) => step.take(bill, { id: 'void', rules, send: (headers) => voidBill(bill.id, reason, headers) })} onClose={close} />
 */
export function StepSheet({ title, text, warning, reason, children, isTyped = false, looks = 0, problem, confirmLabel, isDanger = false, disabled = false, step, onConfirm, onClose }: {
  /** Names the thing: "Void INV-0012?" */
  title: string;
  /** What happens then. */
  text?: string;
  /** What is easily overlooked, such as that the customer is not told. */
  warning?: string;
  /** The server wants to know why. */
  reason?: { label?: string; hint: string };
  /** More fields, such as the counted cash. What is typed in them lives in the page. */
  children?: ReactNode;
  /** Something is typed in `children`: closing asks first. */
  isTyped?: boolean;
  /** Of the form in `children` (hooks/use-typed): each time it counts up, the first field that is marked scrolls into view. */
  looks?: number;
  /** What is wrong in `children`, or what is missing there. */
  problem?: string;
  confirmLabel: string;
  /** It takes something away. */
  isDanger?: boolean;
  disabled?: boolean;
  step: StepHandle;
  /** Takes the step (`step.take`), without a question of its own: this window was it. */
  onConfirm: (reason: string) => Promise<StepResult>;
  onClose: () => void;
}) {
  const form = useTyped(() => ({ reason: '' }));
  const isSending = step.busy !== null;
  const question = leaveQuestion({ isTyped: form.isChanged || isTyped, stage: isSending ? 'sending' : 'open', keepsDraft: false, keepsSent: false });
  const letGo = useLeaveGuard(question, () => askToLeave(question, () => undefined));

  // After a lost answer "Check", or the record by itself, can say that it is done: then this window has nothing more to ask.
  const wasUnknown = useRef(false);
  const leave = useRef(() => undefined as void);
  leave.current = () => {
    letGo();
    onClose();
  };
  const isUnknown = step.unknown !== null;
  const isRefused = step.refusal !== null;
  useEffect(() => {
    if (isUnknown) wasUnknown.current = true;
    else if (isRefused) wasUnknown.current = false;
    else if (wasUnknown.current && !isSending) {
      wasUnknown.current = false;
      leave.current();
    }
  }, [isUnknown, isRefused, isSending]);

  async function confirm() {
    const wrong = reason ? reasonProblem(form.values.reason) : null;
    if (wrong) return form.mark({ reason: wrong });
    const { end } = await onConfirm(form.values.reason.trim());
    if (end !== 'done' && end !== 'other') return;
    letGo();
    onClose();
  }

  async function close() {
    if (isSending || !(await askToLeave(question, () => undefined))) return;
    // What is not known yet goes on standing on the page, where it can be looked up.
    if (!step.unknown) step.clear();
    onClose();
  }

  return (
    <Sheet
      title={title}
      busy={isSending}
      looks={form.looks + looks}
      problem={problem}
      onClose={() => void close()}
      footer={
        <View style={styles.foot}>
          <StepNotes step={step} />
          <Button label={confirmLabel} variant={isDanger ? 'danger' : 'primary'} onPress={() => void confirm()} loading={isSending} disabled={disabled || isSending} />
          <Button label="Back" variant="ghost" onPress={() => void close()} disabled={isSending} />
        </View>
      }
    >
      {text ? <SheetText>{text}</SheetText> : null}
      {warning ? <SheetText tone="warning">{warning}</SheetText> : null}
      {children}
      {reason ? <ReasonField label={reason.label ?? 'Reason'} hint={reason.hint} {...form.field('reason')} disabled={isSending} /> : null}
    </Sheet>
  );
}

const styles = StyleSheet.create({ foot: { flexGrow: 1, flexShrink: 1, flexBasis: '100%', gap: spacing.xs } });
