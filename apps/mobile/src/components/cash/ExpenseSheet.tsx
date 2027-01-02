import { useRef, useState } from 'react';
import { router, type Href } from 'expo-router';
import { useQueryClient } from '@tanstack/react-query';
import { DetailField } from '@/components/DetailField';
import { Statuses } from '@/components/kit/Parts';
import { Sheet, SheetText } from '@/components/kit/Sheet';
import { StepSheet } from '@/components/kit/StepSheet';
import { showToast } from '@/components/Toast';
import { Button } from '@/components/ui';
import { useActionContext } from '@/hooks/use-actions';
import { expenseKeys, readCashExpense, undoCashExpense, useRefreshExpenses } from '@/hooks/use-cash-expenses';
import { useMoney } from '@/hooks/use-party-money';
import { useStep } from '@/hooks/use-step';
import { canUndoExpense, expenseFacts, expenseNote, UNDO_EXPENSE, undoneAs, type CashExpense } from '@/lib/cash-expense';
import { documentStatus } from '@/lib/kit/document-status';
import { rereadRecord } from '@/lib/kit/reread';
import { STEP_UNKNOWN } from '@/lib/kit/step-rules';

/**
 * One cash expense, with what there is to know of it: many who save one may not open its entry in the books. Whoever may opens it from here, and whoever writes in the books
 * can take it back.
 */
export function ExpenseSheet({ expense, shop, onClose }: { expense: CashExpense; shop: string | undefined; onClose: () => void }) {
  const now = useActionContext();
  const money = useMoney();
  const queryClient = useQueryClient();
  const refresh = useRefreshExpenses();
  const [isUndoing, setUndoing] = useState(false);
  const { id, number, status } = expense;
  const step = useStep<CashExpense>({ record: expense, reread: () => rereadRecord(queryClient, expenseKeys.entry(id), () => readCashExpense(expense)), onChanged: refresh });
  const note = expenseNote(expense);

  /** It came to an end that was told. The window then closes with what it knew at the tap. */
  const isOver = useRef(false);
  async function undo(reason: string) {
    const result = await step.take(expense, { id: 'undo', rules: { ...UNDO_EXPENSE, stands: undoneAs(reason, now.me.id) }, send: (headers) => undoCashExpense(id, reason, headers) });
    isOver.current = result.end === 'done' || result.end === 'other';
    // The window closes then, and there is no page below that would say it.
    if (result.end === 'other' && UNDO_EXPENSE.other) showToast(UNDO_EXPENSE.other, 'info', 5000);
    return result;
  }
  function closeUndo() {
    if (isOver.current) return onClose();
    if (step.unknown) showToast(STEP_UNKNOWN.away, 'error', 4000);
    else if (step.other) showToast(step.other, 'info', 5000);
    onClose();
  }

  if (isUndoing) {
    return (
      <StepSheet
        title={`Take back expense ${number}?`}
        text={`${money(expense.amount)} goes back to ${expense.paidFrom || 'the account it was paid from'} in the books, with the date of today. It stays in the list, marked cancelled.`}
        reason={{ hint: 'It is kept with the entry.' }}
        isDanger
        confirmLabel="Take it back"
        step={step}
        onConfirm={undo}
        onClose={closeUndo}
      />
    );
  }

  function openEntry() {
    onClose();
    router.push(`/journal-entries/${id}` as Href);
  }

  return (
    <Sheet
      title={`Expense ${number}`}
      onClose={onClose}
      footer={
        <>
          <Button label="Close" variant="ghost" size="sm" fullWidth={false} onPress={onClose} />
          {now.can('accounting:read') ? <Button label="Open the entry" variant="secondary" size="sm" fullWidth={false} onPress={openEntry} /> : null}
          {canUndoExpense(expense, now) ? <Button label="Undo" variant="danger" size="sm" fullWidth={false} accessibilityLabel={`Undo expense ${number}`} onPress={() => setUndoing(true)} /> : null}
        </>
      }
    >
      <Statuses statuses={[documentStatus('cash-expense', status)]} />
      {note ? <SheetText>{note}</SheetText> : null}
      {expenseFacts(expense, { money, shop }).map(({ label, value }) => <DetailField key={label} label={label} value={value} />)}
    </Sheet>
  );
}
