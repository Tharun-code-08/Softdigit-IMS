import { useRef, useState, type ReactNode } from 'react';
import { buttonClass } from './button';
import { Dialog } from './Dialog';

export type ConfirmDialogProps = {
  title: ReactNode;
  /** What will happen, in plain words: the impact preview. */
  children?: ReactNode;
  confirmLabel: string;
  cancelLabel?: string;
  tone?: 'default' | 'danger';
  /** The admin must type this exactly (such as a tenant code) before confirming. */
  requireText?: string;
  /** Ask for a reason; `required` blocks confirming without one. Sent trimmed. */
  reason?: { label?: string; required?: boolean; maxLength?: number; placeholder?: string };
  busy?: boolean;
  /** Confirming is not possible (for example the impact preview says the action is blocked or is still loading). */
  disabled?: boolean;
  error?: string | null;
  onConfirm: (reason: string) => void;
  onCancel: () => void;
};

/**
 * Confirmation for an action that changes something: optional typed confirmation and reason, one send per click
 * (a fast second click does nothing while busy), and an inline error that keeps the dialog open.
 */
export function ConfirmDialog({
  title,
  children,
  confirmLabel,
  cancelLabel = 'Cancel',
  tone = 'default',
  requireText,
  reason,
  busy = false,
  disabled = false,
  error,
  onConfirm,
  onCancel,
}: ConfirmDialogProps) {
  const [typed, setTyped] = useState('');
  const [why, setWhy] = useState('');
  const sending = useRef(false);
  const typedOk = !requireText || typed.trim() === requireText;
  const reasonOk = !reason?.required || why.trim().length > 0;
  const ready = typedOk && reasonOk && !busy && !disabled;
  if (!busy) sending.current = false;

  return (
    <Dialog title={title} onClose={onCancel} busy={busy}>
      <form
        noValidate
        className="space-y-4"
        onSubmit={(event) => {
          event.preventDefault();
          if (!ready || sending.current) return;
          sending.current = true;
          onConfirm(why.trim());
        }}
      >
        {children && <div className="text-sm text-slate-700">{children}</div>}
        {reason && (
          <label className="block text-sm">
            <span className="font-medium text-slate-900">{reason.label ?? 'Reason'}</span>{' '}
            <span className="text-slate-500">{reason.required ? '(required, kept in the audit log)' : '(optional, kept in the audit log)'}</span>
            <textarea
              value={why}
              maxLength={reason.maxLength ?? 500}
              rows={2}
              placeholder={reason.placeholder}
              onChange={(event) => setWhy(event.target.value)}
              className="mt-1 w-full rounded-md border border-slate-300 bg-white px-3 py-1.5"
            />
          </label>
        )}
        {requireText && (
          <label className="block text-sm">
            <span className="text-slate-700">
              Type <strong className="font-mono">{requireText}</strong> to confirm
            </span>
            <input
              type="text"
              autoComplete="off"
              spellCheck={false}
              value={typed}
              onChange={(event) => setTyped(event.target.value)}
              className="mt-1 w-full rounded-md border border-slate-300 bg-white px-3 py-1.5 font-mono"
            />
          </label>
        )}
        {error && (
          <p role="alert" className="text-sm text-red-700">
            {error}
          </p>
        )}
        <div className="flex justify-end gap-2">
          <button type="button" onClick={onCancel} disabled={busy} className={buttonClass('secondary')}>
            {cancelLabel}
          </button>
          <button type="submit" disabled={!ready} className={buttonClass(tone === 'danger' ? 'danger' : 'primary')}>
            {busy ? 'Working…' : confirmLabel}
          </button>
        </div>
      </form>
    </Dialog>
  );
}
