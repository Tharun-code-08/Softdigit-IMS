import { useId, type ReactNode } from 'react';
import { Label } from '@/components/ui/label';
import { cn } from '@/lib/cn';

/** What the control inside a field must take over, so its label, hint and error belong to it. */
export type FieldControl = {
  id: string;
  'aria-invalid'?: true;
  'aria-describedby'?: string;
};

/** One field of an HR form: label, control, and the hint or error under it, all tied together. */
export function LabelledField({
  label,
  error,
  hint,
  className,
  children,
}: {
  label: string;
  error?: string;
  hint?: ReactNode;
  className?: string;
  children: (control: FieldControl) => ReactNode;
}) {
  const id = useId();
  const noteId = `${id}-note`;
  return (
    <div className={cn('min-w-0 space-y-1.5', className)}>
      <Label htmlFor={id}>{label}</Label>
      {children({
        id,
        ...(error ? { 'aria-invalid': true as const } : {}),
        ...(error || hint ? { 'aria-describedby': noteId } : {}),
      })}
      {/* Different keys: a screen reader announces an alert that appears, not a hint that turns into one. */}
      {error ? (
        <p key="error" id={noteId} role="alert" className="text-xs text-destructive">{error}</p>
      ) : hint ? (
        <p key="hint" id={noteId} className="text-xs text-muted-foreground">{hint}</p>
      ) : null}
    </div>
  );
}
