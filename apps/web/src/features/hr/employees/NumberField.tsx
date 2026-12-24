import { Button } from '../ui/basics';
import { TextField } from '../ui/fields';

/** For a number that is saved encrypted. Only a new one is typed here; the saved one stands masked below the field. */
export function NumberField({ label, saved, isRemoved, value, error, placeholder, inputMode, onChange, onToggle }: {
  label: string;
  saved?: string | null;
  isRemoved: boolean;
  value: string;
  error?: string;
  placeholder: string;
  inputMode?: 'numeric';
  onChange: (value: string) => void;
  /** Removes the saved number with the next save, or keeps it after all. */
  onToggle: () => void;
}) {
  const action = isRemoved ? 'Keep the saved number' : 'Remove the saved number';
  return (
    <div className="flex min-w-0 flex-col items-start gap-1">
      <TextField
        {...{ label, value, error, placeholder, inputMode, onChange }}
        autoComplete="off"
        className="w-full"
        helper={saved ? (isRemoved ? 'The saved number is removed when you save.' : `Saved: ${saved}. Type a new number to replace it.`) : undefined}
      />
      {saved && !value && <Button look="tertiary" size="small" aria-label={`${action}: ${label}`} onClick={onToggle}>{action}</Button>}
    </div>
  );
}
