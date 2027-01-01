import clsx from 'clsx';
import { useId, useState, type ReactNode } from 'react';
import { buttonClass } from '@/components/ui/button';
import type { CrmSetup, CrmShop, CustomerGroup, AiUse } from '@/lib/crm-setup-api';
import { nameProblem, NAME_LENGTH, type SetupPart } from '@/lib/crm-setup-editing';

/** What every editor gets: the setup as it stands on the page, the one the shop works with, and a way to change a part. */
export type EditorProps = {
  companyId: string;
  /** Names of the customer's saved connections. */
  connections: string[];
  /** The customer's own email texts. */
  emailTemplates: { id: string; name: string }[];
  setup: CrmSetup;
  live: CrmSetup;
  shops: CrmShop[];
  customerGroups: CustomerGroup[];
  templates: { id: string; title: string }[];
  /** What the AI did this month, by shop. */
  aiUse: AiUse[];
  change: <P extends SetupPart>(part: P, value: CrmSetup[P]) => void;
};

export const inputClass = 'w-full min-w-0 rounded-md border border-slate-300 bg-white px-3 py-1.5 text-sm text-slate-900';

/** On or off. `locked` ones stay as they are; the row says why. */
export function Switch({ on, label, onChange, locked = false }: { on: boolean; label: string; onChange?: (on: boolean) => void; locked?: boolean }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={on}
      aria-label={label}
      aria-disabled={locked || undefined}
      onClick={() => !locked && onChange?.(!on)}
      className={clsx('relative h-5 w-9 shrink-0 rounded-full transition-colors', on ? 'bg-primary' : 'bg-slate-300', locked && 'cursor-not-allowed opacity-50')}
    >
      <span aria-hidden="true" className={clsx('absolute top-0.5 size-4 rounded-full bg-white transition-all', on ? 'left-[1.125rem]' : 'left-0.5')} />
    </button>
  );
}

export function Rows({ children }: { children: ReactNode }) {
  return <ul className="divide-y divide-slate-200">{children}</ul>;
}

export function Row({ title, note, children }: { title: ReactNode; note?: ReactNode; children?: ReactNode }) {
  return (
    <li className="flex flex-wrap items-center gap-x-3 gap-y-2 py-2.5">
      <div className="min-w-40 flex-1">
        {typeof title === 'string' ? <p className="text-sm font-medium text-slate-900">{title}</p> : title}
        {note && <p className="mt-0.5 text-xs text-slate-500">{note}</p>}
      </div>
      {children}
    </li>
  );
}

/** A sentence that says what the settings above it mean. */
export function InWords({ children }: { children: ReactNode }) {
  return <p className="mt-4 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2.5 text-sm text-slate-700">{children}</p>;
}

export function MoveButtons({ name, first, last, onMove }: { name: string; first: boolean; last: boolean; onMove: (by: -1 | 1) => void }) {
  return (
    <span className="flex shrink-0 gap-1">
      <button type="button" aria-label={`Move ${name} up`} disabled={first} onClick={() => onMove(-1)} className={buttonClass('secondary', 'sm')}>
        <span aria-hidden="true">↑</span>
      </button>
      <button type="button" aria-label={`Move ${name} down`} disabled={last} onClick={() => onMove(1)} className={buttonClass('secondary', 'sm')}>
        <span aria-hidden="true">↓</span>
      </button>
    </span>
  );
}

export function RemoveButton({ name, onClick }: { name: string; onClick: () => void }) {
  return (
    <button type="button" aria-label={`Remove ${name}`} onClick={onClick} className={buttonClass('ghost', 'sm')}>
      Remove
    </button>
  );
}

/** Adds one entry by its name. `children` are more choices about it, such as its type. */
export function AddByName({ label, button, existing, full, onAdd, children }: { label: string; button: string; existing: string[]; full: boolean; onAdd: (name: string) => void; children?: ReactNode }) {
  const [name, setName] = useState('');
  const [problem, setProblem] = useState<string | null>(null);
  const errorId = useId();
  if (full) return <p className="mt-3 text-sm text-slate-500">This list is full. Switch off or rename an entry instead.</p>;
  return (
    <form
      noValidate
      className="mt-3 border-t border-slate-200 pt-4"
      onSubmit={(event) => {
        event.preventDefault();
        const found = nameProblem(name, existing);
        setProblem(found);
        if (found) return;
        onAdd(name.trim());
        setName('');
      }}
    >
      <div className="flex flex-wrap items-end gap-2">
        <label className="block min-w-48 flex-1 text-sm font-medium text-slate-900">
          {label}
          <input
            value={name}
            maxLength={NAME_LENGTH}
            aria-invalid={problem ? true : undefined}
            aria-describedby={problem ? errorId : undefined}
            onChange={(event) => {
              setName(event.target.value);
              setProblem(null);
            }}
            className={clsx(inputClass, 'mt-1 font-normal')}
          />
        </label>
        {children}
        <button type="submit" className={buttonClass('secondary')}>
          {button}
        </button>
      </div>
      {problem && (
        <p id={errorId} role="alert" className="mt-1 text-sm text-red-700">
          {problem}
        </p>
      )}
    </form>
  );
}

/** A list of words: cities, product groups, choices. Leaving the box adds what was typed, so a save never misses it. */
export function WordList({ label, words, most, maxLength, onChange }: { label: string; words: string[]; most: number; maxLength: number; onChange: (words: string[]) => void }) {
  const [text, setText] = useState('');
  const add = () => {
    const typed = text.split(',').map((one) => one.trim().slice(0, maxLength)).filter(Boolean);
    const next = [...words];
    for (const one of typed) if (!next.some((word) => word.toLowerCase() === one.toLowerCase())) next.push(one);
    setText('');
    if (next.length > words.length) onChange(next.slice(0, most));
  };
  return (
    <div>
      <label className="block text-sm font-medium text-slate-900">
        {label}
        <input
          value={text}
          disabled={words.length >= most}
          placeholder="Type one and press Enter"
          onChange={(event) => setText(event.target.value)}
          onBlur={add}
          onKeyDown={(event) => {
            if (event.key !== 'Enter' || event.nativeEvent.isComposing) return;
            event.preventDefault();
            add();
          }}
          className={clsx(inputClass, 'mt-1 font-normal')}
        />
      </label>
      {words.length > 0 && (
        <ul aria-label={label} className="mt-2 flex flex-wrap gap-1.5">
          {words.map((word) => (
            <li key={word} className="flex max-w-full items-center gap-1 rounded-full bg-slate-100 py-0.5 pl-2.5 pr-1 text-xs text-slate-800">
              <span className="min-w-0 break-words">{word}</span>
              <button type="button" aria-label={`Remove ${word}`} onClick={() => onChange(words.filter((one) => one !== word))} className="rounded-full px-1.5 py-0.5 text-slate-600 hover:bg-slate-200">
                <span aria-hidden="true">×</span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
