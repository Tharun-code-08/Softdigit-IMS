import { useId, useState, type InputHTMLAttributes, type ReactNode, type TextareaHTMLAttributes } from 'react';
import * as SelectPrimitive from '@radix-ui/react-select';
import * as SwitchPrimitive from '@radix-ui/react-switch';
import { cn } from '@/lib/cn';
import { formatDay, formatMonth } from '../data/dates';
import { HrIcon, type HrIconName } from './icons';

type FieldFrame = {
  label: string;
  /** Keep the label for screen readers only: search boxes and toolbars. */
  hideLabel?: boolean;
  helper?: ReactNode;
  error?: string | null;
  className?: string;
};

const BOX = 'relative flex items-center gap-2.5 rounded-hr-control border bg-hr-surface px-3.5';
const boxClass = (error: boolean, readOnly = false) =>
  cn(
    BOX,
    readOnly
      ? 'border-transparent bg-hr-subtle'
      : 'border-hr-control focus-within:border-hr-accent focus-within:shadow-[inset_0_0_0_1px_var(--color-hr-accent)]',
    error && 'border-hr-danger shadow-[inset_0_0_0_1px_var(--color-hr-danger)] focus-within:border-hr-danger focus-within:shadow-[inset_0_0_0_1px_var(--color-hr-danger)]',
  );
/* `bg-transparent border-0` also keeps the site's own form styling off these inputs. */
const INPUT = 'placeholder-shown:[&::-webkit-search-cancel-button]:hidden hr-body w-full min-w-0 border-0 bg-transparent p-0 text-hr-ink outline-none placeholder:text-hr-muted focus:ring-0';

function Frame({ id, label, hideLabel, helper, error, className, children }: FieldFrame & { id: string; children: ReactNode }) {
  return (
    <div className={cn('flex min-w-0 flex-col gap-1.5', className)}>
      <label id={`${id}-label`} htmlFor={id} className={hideLabel ? 'sr-only' : 'hr-foot-strong'}>{label}</label>
      {children}
      {(error || helper) && (
        <p id={`${id}-help`} role={error ? 'alert' : undefined} className={cn('hr-foot flex items-start gap-1.5', error ? 'text-hr-danger' : 'text-hr-muted')}>
          {error && <HrIcon name="warning" size={16} className="mt-px shrink-0" />}
          <span>{error || helper}</span>
        </p>
      )}
    </div>
  );
}

/** The label, help and error around a control of its own, such as the employee picker. */
export function Field({ children, ...frame }: FieldFrame & { children: (control: { id: string; 'aria-invalid'?: true; 'aria-describedby'?: string }) => ReactNode }) {
  const id = useId();
  return (
    <Frame {...frame} id={id}>
      {children({ id, 'aria-invalid': frame.error ? true : undefined, 'aria-describedby': frame.error || frame.helper ? `${id}-help` : undefined })}
    </Frame>
  );
}

type TextFieldProps = FieldFrame & Omit<InputHTMLAttributes<HTMLInputElement>, 'onChange' | 'value' | 'className'> & {
  value: string;
  onChange?: (value: string) => void;
  leading?: HrIconName;
  trailing?: HrIconName;
};

export function TextField({ label, hideLabel, helper, error, className, value, onChange, leading, trailing, readOnly, ...props }: TextFieldProps) {
  const id = useId();
  return (
    <Frame {...{ id, label, hideLabel, helper, error, className }}>
      <div className={cn(boxClass(Boolean(error), readOnly), 'h-[52px]')}>
        {leading && <HrIcon name={leading} size={20} className="shrink-0" />}
        <input
          {...props}
          id={id}
          value={value}
          readOnly={readOnly}
          onChange={(event) => onChange?.(event.target.value)}
          aria-invalid={error ? true : undefined}
          aria-describedby={error || helper ? `${id}-help` : undefined}
          className={INPUT}
        />
        {trailing && <HrIcon name={trailing} size={20} className="shrink-0 text-hr-muted" />}
      </div>
    </Frame>
  );
}

type TextAreaProps = FieldFrame & Omit<TextareaHTMLAttributes<HTMLTextAreaElement>, 'onChange' | 'value' | 'className'> & {
  value: string;
  onChange: (value: string) => void;
};

export function TextArea({ label, hideLabel, helper, error, className, value, onChange, ...props }: TextAreaProps) {
  const id = useId();
  return (
    <Frame {...{ id, label, hideLabel, helper, error, className }}>
      <div className={cn(boxClass(Boolean(error)), props.rows ? 'h-auto py-3.5' : 'h-[104px] py-3.5')}>
        <textarea
          {...props}
          id={id}
          value={value}
          onChange={(event) => onChange(event.target.value)}
          aria-invalid={error ? true : undefined}
          aria-describedby={error || helper ? `${id}-help` : undefined}
          className={cn(INPUT, props.rows ? 'h-auto resize-none' : 'h-full resize-none')}
        />
      </div>
    </Frame>
  );
}

/** Shows the date the way the design writes it, with the browser's own date picker underneath. */
export function DateField({ label, hideLabel, helper, error, className, value, onChange, kind = 'date', display, placeholder = 'Choose a date' }: FieldFrame & {
  value: string;
  onChange: (value: string) => void;
  kind?: 'date' | 'month';
  display?: string;
  placeholder?: string;
}) {
  const id = useId();
  // While a date is typed part by part, the browser reports '' or another day after each key. Giving the old value back
  // would make it forget the part that was begun, so the box keeps what is typed until it is left.
  const [typed, setTyped] = useState<string | null>(null);
  const text = display || (value ? (kind === 'month' ? formatMonth(value) : formatDay(value)) : '');
  return (
    <Frame {...{ id, label, hideLabel, helper, error, className }}>
      <div className={cn(boxClass(Boolean(error)), 'h-[52px]')}>
        <span aria-hidden="true" className={cn('hr-body min-w-0 flex-1 truncate', !text && 'text-hr-muted')}>{text || placeholder}</span>
        <HrIcon name="calendar" size={20} className="shrink-0 text-hr-muted" />
        <input
          id={id}
          type={kind}
          value={typed ?? value}
          aria-invalid={error ? true : undefined}
          aria-describedby={error || helper ? `${id}-help` : undefined}
          onChange={(event) => { setTyped(event.target.value); if (event.target.value) onChange(event.target.value); }}
          onBlur={() => setTyped(null)}
          onClick={(event) => event.currentTarget.showPicker?.()}
          className="absolute inset-0 size-full cursor-pointer border-0 bg-transparent opacity-0"
        />
      </div>
    </Frame>
  );
}

export type Option = { value: string; label: string };

export function SelectField({ label, hideLabel, helper, error, className, value, onChange, options, placeholder }: FieldFrame & {
  value: string;
  onChange: (value: string) => void;
  options: readonly Option[];
  placeholder?: string;
}) {
  const id = useId();
  return (
    <Frame {...{ id, label, hideLabel, helper, error, className }}>
      <SelectPrimitive.Root value={value} onValueChange={onChange}>
        <SelectPrimitive.Trigger
          id={id}
          aria-labelledby={`${id}-label ${id}`}
          aria-invalid={error ? true : undefined}
          aria-describedby={error || helper ? `${id}-help` : undefined}
          className={cn(boxClass(Boolean(error)), 'hr-body h-[52px] w-full justify-between text-left data-[placeholder]:text-hr-muted')}
        >
          <span className="min-w-0 truncate"><SelectPrimitive.Value placeholder={placeholder} /></span>
          <HrIcon name="chevron-down" size={20} className="shrink-0 text-hr-muted" />
        </SelectPrimitive.Trigger>
        <SelectPrimitive.Portal>
          <SelectPrimitive.Content
            position="popper"
            sideOffset={6}
            className="hr-root z-[70] max-h-[min(320px,var(--radix-select-content-available-height))] min-w-[var(--radix-select-trigger-width)] overflow-hidden rounded-hr-control border border-hr-line bg-hr-surface shadow-xl"
          >
            <SelectPrimitive.Viewport className="p-1.5">
              {options.map((option) => (
                <SelectPrimitive.Item
                  key={option.value}
                  value={option.value}
                  className="hr-sub flex cursor-pointer select-none items-center justify-between gap-4 rounded-[10px] px-3 py-2.5 outline-none data-[highlighted]:bg-hr-subtle data-[state=checked]:font-semibold"
                >
                  <SelectPrimitive.ItemText>{option.label}</SelectPrimitive.ItemText>
                  <SelectPrimitive.ItemIndicator><HrIcon name="check" size={16} className="text-hr-accent" /></SelectPrimitive.ItemIndicator>
                </SelectPrimitive.Item>
              ))}
            </SelectPrimitive.Viewport>
          </SelectPrimitive.Content>
        </SelectPrimitive.Portal>
      </SelectPrimitive.Root>
    </Frame>
  );
}

export function Checkbox({ label, checked, onChange, showLabel = false }: { label: string; checked: boolean | 'some'; onChange: (checked: boolean) => void; showLabel?: boolean }) {
  return (
    <label className="hr-sub flex w-fit cursor-pointer items-center gap-2.5">
      <span className="relative inline-flex size-6 shrink-0">
        <input
          type="checkbox"
          checked={checked === true}
          ref={(node) => { if (node) node.indeterminate = checked === 'some'; }}
          onChange={(event) => onChange(event.target.checked)}
          className="peer size-6 cursor-pointer appearance-none rounded-lg border-2 border-hr-control bg-hr-surface checked:border-hr-accent checked:bg-hr-accent indeterminate:border-hr-accent indeterminate:bg-hr-accent focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-hr-accent"
        />
        {checked && <HrIcon name={checked === 'some' ? 'minus' : 'check'} size={18} className="pointer-events-none absolute left-[3px] top-[3px] text-white" />}
      </span>
      <span className={showLabel ? undefined : 'sr-only'}>{label}</span>
    </label>
  );
}

export type Choice<T extends string> = { value: T; title: string; body?: string };

export function ChoiceCards<T extends string>({ legend, hideLegend, quietLegend, value, onChange, choices, columns = 1 }: {
  legend: string;
  hideLegend?: boolean;
  /** A small label in place of a heading, for use under another heading. */
  quietLegend?: boolean;
  value: T;
  onChange: (value: T) => void;
  choices: readonly Choice<T>[];
  columns?: 1 | 2;
}) {
  const name = useId();
  return (
    <fieldset className="min-w-0">
      <legend className={hideLegend ? 'sr-only' : quietLegend ? 'hr-foot mb-3 text-hr-muted' : 'hr-headline mb-4'}>{legend}</legend>
      <div className={cn('grid gap-4', columns === 2 && 'grid-cols-2')}>
        {choices.map((choice) => {
          const on = choice.value === value;
          return (
            <label
              key={choice.value}
              className={cn(
                'flex cursor-pointer items-start gap-3 rounded-hr-control border px-3.5 py-3 has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-hr-accent',
                on ? 'border-hr-accent bg-hr-accent-subtle' : 'border-hr-line bg-hr-surface hover:border-hr-line-strong',
              )}
            >
              <input
                type="radio"
                name={name}
                checked={on}
                onChange={() => onChange(choice.value)}
                className={cn('size-6 shrink-0 cursor-pointer appearance-none rounded-full bg-white outline-none', on ? 'border-[7px] border-hr-accent' : 'border-2 border-hr-control')}
              />
              <span className="min-w-0 self-center">
                <span className="hr-sub-strong block">{choice.title}</span>
                {choice.body && <span className="hr-foot block text-hr-muted">{choice.body}</span>}
              </span>
            </label>
          );
        })}
      </div>
    </fieldset>
  );
}

export function Switch({ label, checked, onChange, disabled }: { label: string; checked: boolean; onChange: (checked: boolean) => void; disabled?: boolean }) {
  return (
    <SwitchPrimitive.Root
      aria-label={label}
      checked={checked}
      onCheckedChange={onChange}
      disabled={disabled}
      className={cn('group h-7 w-16 shrink-0 rounded-full p-0.5 transition-colors disabled:cursor-not-allowed', checked ? 'bg-hr-accent' : 'bg-hr-control')}
    >
      <SwitchPrimitive.Thumb className="flex h-6 w-[39px] items-center justify-center rounded-full bg-white text-hr-accent transition-transform data-[state=checked]:translate-x-[21px]">
        {checked && <HrIcon name="check" size={16} />}
      </SwitchPrimitive.Thumb>
    </SwitchPrimitive.Root>
  );
}

/** Without `count` while the number is not known. */
export type ChipOption<T extends string> = { value: T; label: string; count?: number };

/** One filter at a time. Pressing a chip never hides which one is on: it carries a check as well as the colour. */
export function FilterChips<T extends string>({ label, value, onChange, options }: { label: string; value: T; onChange: (value: T) => void; options: readonly ChipOption<T>[] }) {
  return (
    <div role="group" aria-label={label} className="flex flex-wrap items-center gap-2">
      {options.map((option) => {
        const on = option.value === value;
        return (
          <button
            key={option.value}
            type="button"
            aria-pressed={on}
            onClick={() => onChange(option.value)}
            className={cn(
              'hr-foot-strong inline-flex h-9 items-center gap-1.5 whitespace-nowrap rounded-full border px-3 transition-colors',
              on ? 'border-hr-accent bg-hr-accent text-white' : 'border-hr-line bg-hr-surface hover:bg-hr-subtle',
            )}
          >
            {on && <HrIcon name="check" size={16} />}
            {option.label}
            {option.count !== undefined && <span className={cn('hr-caption-strong inline-flex h-5 min-w-5 items-center justify-center rounded-full px-1.5', on ? 'bg-white text-hr-accent' : 'bg-hr-subtle text-hr-muted')}>{option.count}</span>}
          </button>
        );
      })}
    </div>
  );
}
