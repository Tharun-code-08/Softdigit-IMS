import clsx from 'clsx';

export type Chip<V extends string> = { value: V; label: string; count?: number };

/** One-press list filters. The pressed one is the filter now showing. */
export function FilterChips<V extends string>({ label, chips, value, onPick }: { label: string; chips: Chip<V>[]; value: V | null; onPick: (value: V) => void }) {
  return (
    <div role="group" aria-label={label} className="flex flex-wrap gap-2">
      {chips.map((chip) => (
        <button
          key={chip.value}
          type="button"
          aria-pressed={value === chip.value}
          onClick={() => onPick(chip.value)}
          className={clsx(
            'rounded-full px-3 py-1 text-sm font-medium ring-1',
            value === chip.value ? 'bg-primary text-primary-foreground ring-primary' : 'bg-white text-slate-700 ring-slate-300 hover:bg-slate-100',
          )}
        >
          {chip.label}
          {chip.count !== undefined && ' '}
          {chip.count !== undefined && <span className={value === chip.value ? 'opacity-70' : 'text-slate-500'}>({chip.count})</span>}
        </button>
      ))}
    </div>
  );
}
