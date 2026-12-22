import { fireEvent, screen, waitFor } from '@testing-library/react';

/** Picks an option in a ui/Select, by the option's text: what selectOptions does for a native select. */
export async function choose(control: HTMLElement, option: string | RegExp) {
  fireEvent.keyDown(control, { key: 'ArrowDown' });
  fireEvent.keyDown(await screen.findByRole('option', { name: option }), { key: 'Enter' });
  await waitFor(() => expect(screen.queryByRole('listbox')).not.toBeInTheDocument());
}
