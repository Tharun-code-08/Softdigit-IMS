import { fireEvent, screen, within } from '@testing-library/react';

/*
 * The app's dropdowns are a button and a list opened outside the form, so fireEvent.change and getByRole('option')
 * inside the field do not work on them. These do, and leave a browser <input> or <select> to fireEvent.
 */

const isDropdown = (field: Element) => field.tagName === 'BUTTON' && field.getAttribute('role') === 'combobox';
const open = (field: Element) => fireEvent.keyDown(field, { key: 'Enter' });

/** Picks an entry by the words on it. */
export function choose(field: HTMLElement, option: string | RegExp) {
  open(field);
  fireEvent.click(screen.getByRole('option', { name: option }));
}

/** fireEvent.change that also sets a dropdown, by the entry's value. */
export function changeField(field: Element, init: { target: { value: string } }) {
  if (!isDropdown(field)) {
    fireEvent.change(field, init);
    return;
  }
  const { value } = init.target;
  open(field);
  const entry = screen.getByRole('listbox').querySelector(value === '' ? '[data-empty-choice]' : `[role="option"][data-value="${value}"]`);
  if (!entry) throw new Error(`The list has no entry with the value "${value}"`);
  fireEvent.click(entry);
}

/** The words on every entry a dropdown offers. */
export function optionsOf(field: HTMLElement): string[] {
  if (!isDropdown(field)) return within(field).queryAllByRole('option').map((o) => o.textContent ?? '');
  open(field);
  const words = screen.queryAllByRole('option').map((o) => o.textContent ?? '');
  fireEvent.keyDown(screen.getByRole('listbox'), { key: 'Escape' });
  return words;
}
