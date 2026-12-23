import { cn } from '@/lib/cn';

type Option<T extends string> = { value: T; label: string };

/**
 * A single-choice group of chips (toggle buttons). Clicking the selected chip clears it,
 * so every answer stays optional.
 */
export function ChoiceChips<T extends string>({ label, options, value, onChange, name }: {
  label: string;
  name: string;
  options: readonly Option<T>[];
  value: T | null;
  onChange: (value: T | null) => void;
}) {
  return (
    <fieldset className="space-y-2">
      <legend className="text-sm font-medium text-foreground">{label}</legend>
      <div className="flex flex-wrap gap-2">
        {options.map((option) => {
          const selected = value === option.value;
          return (
            <button
              key={option.value}
              type="button"
              name={name}
              aria-pressed={selected}
              onClick={() => onChange(selected ? null : option.value)}
              className={cn(
                'rounded-full border px-3.5 py-1.5 max-md:min-h-10 text-sm transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                selected
                  ? 'border-foreground bg-foreground text-background'
                  : 'border-border bg-card text-muted-foreground hover:border-foreground/40 hover:text-foreground',
              )}
            >
              {option.label}
            </button>
          );
        })}
      </div>
    </fieldset>
  );
}
