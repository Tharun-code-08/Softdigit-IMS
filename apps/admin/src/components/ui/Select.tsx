import * as RadixSelect from '@radix-ui/react-select';
import clsx from 'clsx';
import { Children, Fragment, isValidElement, useLayoutEffect, useRef, type ReactNode } from 'react';
import { CheckIcon, ChevronDownIcon } from './icons';

type Option = { value: string; label: ReactNode; disabled?: boolean; group?: string };
type OptionProps = { value?: string | number; disabled?: boolean; label?: string; children?: ReactNode };

type SelectProps = {
  value: string | number;
  /** The part of a native change event callers read. */
  onChange: (event: { target: { value: string } }) => void;
  /** <option> and <optgroup> elements, as for a native select. */
  children: ReactNode;
  id?: string;
  className?: string;
  disabled?: boolean;
  'aria-label'?: string;
  'aria-labelledby'?: string;
  'aria-describedby'?: string;
};

// The library has no empty item value, and "All" choices here use one.
const EMPTY = '__empty__';
const encode = (value: string) => (value === '' ? EMPTY : value);

const textOf = (node: ReactNode): string =>
  Children.toArray(node)
    .map((child) => (typeof child === 'string' || typeof child === 'number' ? String(child) : ''))
    .join('');

function readOptions(children: ReactNode, group?: string): Option[] {
  return Children.toArray(children).flatMap((child) => {
    if (!isValidElement<OptionProps>(child)) return [];
    if (child.type === Fragment) return readOptions(child.props.children, group);
    if (child.type === 'optgroup') return readOptions(child.props.children, child.props.label);
    const { value, disabled, children: label } = child.props;
    return [{ value: String(value ?? textOf(label)), label, disabled, group }];
  });
}

/**
 * The Control Center's dropdown, the same look as the shop app's. Takes the children of a native <select>. Like one, a
 * value that matches no option shows the first.
 */
export function Select({ value, onChange, children, id, className, disabled, ...aria }: SelectProps) {
  const trigger = useRef<HTMLButtonElement>(null);
  const options = readOptions(children);
  const selected = options.find((option) => option.value === String(value)) ?? options[0];
  const named = Boolean(aria['aria-label'] || aria['aria-labelledby']);

  // Inside a <label>, a button's name would be the label text plus the chosen option; a native select is named by the
  // label text alone, so do the same.
  useLayoutEffect(() => {
    const button = trigger.current;
    const label = button?.closest('label');
    if (named || !button || !label) return;
    const text = [...label.childNodes]
      .filter((node) => !node.contains(button))
      .map((node) => node.textContent)
      .join('')
      .trim();
    if (text) button.setAttribute('aria-label', text);
  });

  const groups = [...new Set(options.map((option) => option.group))];
  const item = (option: Option) => (
    <RadixSelect.Item
      key={option.value}
      value={encode(option.value)}
      disabled={option.disabled}
      data-value={option.value}
      className="relative flex cursor-pointer select-none items-center rounded-md py-1.5 pl-8 pr-3 text-sm text-slate-800 outline-none data-[disabled]:cursor-not-allowed data-[disabled]:opacity-50 data-[highlighted]:bg-accent data-[highlighted]:text-accent-foreground"
    >
      <RadixSelect.ItemIndicator className="absolute left-2 flex">
        <CheckIcon />
      </RadixSelect.ItemIndicator>
      <RadixSelect.ItemText>{option.label}</RadixSelect.ItemText>
    </RadixSelect.Item>
  );

  return (
    <RadixSelect.Root value={selected ? encode(selected.value) : undefined} onValueChange={(next) => onChange({ target: { value: next === EMPTY ? '' : next } })} disabled={disabled}>
      <RadixSelect.Trigger
        ref={trigger}
        id={id}
        data-value={selected?.value}
        className={clsx(
          'min-h-8 items-center justify-between gap-2 rounded-md border border-slate-300 bg-white px-3 py-1.5 text-left text-sm font-normal text-slate-900 hover:border-slate-400 disabled:cursor-not-allowed disabled:opacity-50',
          // A caller that asks for its own line gets one; otherwise it sits in the text like a native select.
          /(^| )block( |$)/.test(className ?? '') ? 'flex' : 'inline-flex',
          className?.replace(/(^| )block(?= |$)/, ''),
        )}
        {...aria}
      >
        <span className="min-w-0 truncate">
          <RadixSelect.Value>{selected?.label}</RadixSelect.Value>
        </span>
        <RadixSelect.Icon className="shrink-0 text-slate-500">
          <ChevronDownIcon />
        </RadixSelect.Icon>
      </RadixSelect.Trigger>
      <RadixSelect.Portal>
        <RadixSelect.Content
          position="popper"
          sideOffset={4}
          // Above dialogs (z-50).
          className="z-[60] max-h-[min(20rem,var(--radix-select-content-available-height))] min-w-[var(--radix-select-trigger-width)] max-w-[min(32rem,90vw)] overflow-hidden rounded-lg border border-slate-200 bg-white shadow-lg"
        >
          <RadixSelect.Viewport className="p-1">
            {groups.map((group) =>
              group === undefined ? (
                options.filter((option) => option.group === undefined).map(item)
              ) : (
                <RadixSelect.Group key={group}>
                  <RadixSelect.Label className="px-2 py-1 text-xs font-semibold text-slate-500">{group}</RadixSelect.Label>
                  {options.filter((option) => option.group === group).map(item)}
                </RadixSelect.Group>
              ),
            )}
          </RadixSelect.Viewport>
        </RadixSelect.Content>
      </RadixSelect.Portal>
    </RadixSelect.Root>
  );
}
