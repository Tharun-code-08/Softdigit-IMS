import { fireEvent, screen } from '@testing-library/react';

/**
 * Picks an entry from one of the app's dropdowns, as fireEvent.change does for a browser <select>.
 * The list opens outside the form it belongs to, so the entry is looked for on the whole screen.
 */
export function choose(field: HTMLElement, option: string | RegExp) {
  fireEvent.keyDown(field, { key: 'Enter' });
  fireEvent.click(screen.getByRole('option', { name: option }));
}
