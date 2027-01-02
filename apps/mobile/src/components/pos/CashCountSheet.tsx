import { MoneyField, TextField } from '@/components/kit/Fields';
import { StepSheet } from '@/components/kit/StepSheet';
import type { StepHandle, StepResult } from '@/hooks/use-step';
import { useTyped } from '@/hooks/use-typed';
import { formatMoney } from '@/lib/format';
import { cashDifference, countBody, differenceText, NO_COUNT, REASON_MOST, type CountBody } from '@/lib/pos/cash-count';

/**
 * The window in which the drawer is counted, at the end of a shift and of a day. The expected cash is shown first. It can move while the window is open, as the till
 * goes on selling: then the difference moves with it, and a reason is asked for or no longer.
 */
export function CashCountSheet({ title, expected, paidOut, confirmLabel, step, onCounted, onClose }: {
  /** Names the thing: "Close the shift on Counter 1?" */
  title: string;
  /** As the server has it now. */
  expected: string | number;
  /** What left the drawer for cash expenses and suppliers, where the server counts it. It is taken off `expected` already. */
  paidOut?: string | number;
  confirmLabel: string;
  step: StepHandle;
  /** Takes the step (`step.take`). */
  onCounted: (count: CountBody) => Promise<StepResult>;
  onClose: () => void;
}) {
  const form = useTyped(() => NO_COUNT);
  const { counted, reason } = form.values;
  const difference = cashDifference(expected, counted);
  const disabled = step.busy !== null;

  async function confirm(): Promise<StepResult> {
    const count = countBody(form.values, expected);
    if (count.body) return onCounted(count.body);
    form.mark(count.problems);
    return { end: 'ignored' };
  }

  return (
    <StepSheet
      title={title}
      text={`${formatMoney(Number(expected))} is expected in the drawer.${Number(paidOut ?? 0) > 0 ? ` ${formatMoney(Number(paidOut))} for cash expenses and suppliers is taken off already.` : ''} Count what is there.`}
      isTyped={form.isChanged}
      looks={form.looks}
      confirmLabel={confirmLabel}
      step={step}
      onConfirm={confirm}
      onClose={onClose}
    >
      <MoneyField label="Cash counted in the drawer" {...form.field('counted')} hint={differenceText(difference)} disabled={disabled} />
      {/* Once it is typed it stays in sight, also when the count is right by now. */}
      {(difference !== null && difference !== 0) || reason ? (
        <TextField label="Why it differs" {...form.field('reason')} placeholder="e.g. Change given wrongly" maxLength={REASON_MOST} multiline disabled={disabled} />
      ) : null}
    </StepSheet>
  );
}
