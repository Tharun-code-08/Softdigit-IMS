import { useState, type ReactNode } from 'react';
import { Section } from '@/components/ui/Section';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { errorMessage } from '@/lib/api';

/**
 * A change that needs a reason (kept in the platform audit trail). One request id per open dialog,
 * so a retry after a network error is answered with the first result instead of acting twice.
 */
export function ReasonedAction<T>({
  title,
  children,
  confirmLabel,
  tone = 'default',
  requireText,
  reasonLabel,
  disabled,
  run,
  onDone,
  onCancel,
}: {
  title: ReactNode;
  children?: ReactNode;
  confirmLabel: string;
  tone?: 'default' | 'danger';
  requireText?: string;
  reasonLabel?: string;
  /** Confirming is blocked (for example a form in the dialog is not valid yet). */
  disabled?: boolean;
  run: (reason: string, requestId: string) => Promise<T>;
  onDone: (result: T) => void;
  onCancel: () => void;
}) {
  const [requestId] = useState(() => crypto.randomUUID());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  return (
    <ConfirmDialog
      title={title}
      confirmLabel={confirmLabel}
      tone={tone}
      requireText={requireText}
      reason={{ label: reasonLabel, required: true, maxLength: 500 }}
      busy={busy}
      disabled={disabled}
      error={error}
      onCancel={onCancel}
      onConfirm={async (reason) => {
        if (reason.length < 3) {
          setError('Give a reason of at least 3 characters.');
          return;
        }
        setBusy(true);
        setError(null);
        try {
          onDone(await run(reason, requestId));
        } catch (e) {
          setError(errorMessage(e));
        } finally {
          setBusy(false);
        }
      }}
    >
      {children}
    </ConfirmDialog>
  );
}

export { Section };

export const th = 'px-3 py-2 font-medium';
export const thNum = 'px-3 py-2 text-right font-medium';
export const td = 'px-3 py-2 align-top';
export const tdNum = 'whitespace-nowrap px-3 py-2 text-right align-top tabular-nums';

export function Table({ caption, head, children }: { caption: string; head: ReactNode; children: ReactNode }) {
  return (
    <div className="table-card">
      <table className="data-table">
        <caption className="sr-only">{caption}</caption>
        <thead>
          <tr>{head}</tr>
        </thead>
        <tbody>{children}</tbody>
      </table>
    </div>
  );
}

export function EmptyRow({ cols, children }: { cols: number; children: ReactNode }) {
  return (
    <tr>
      <td colSpan={cols} className="px-3 py-4 text-slate-500">
        {children}
      </td>
    </tr>
  );
}
