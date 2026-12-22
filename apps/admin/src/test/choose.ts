import { fireEvent, screen, waitFor } from '@testing-library/react';

/** Picks an option in a ui/Select by its value or its text: what selectOptions does for a native select. */
export async function choose(control: HTMLElement, option: string | RegExp) {
  // A dropdown waiting for its options is disabled.
  await waitFor(() => expect(control).toBeEnabled());
  fireEvent.keyDown(control, { key: 'ArrowDown' });
  // Waits, because options often arrive with a request.
  const match = await waitFor(() => screen.queryAllByRole('option').find((item) => item.dataset.value === option) ?? screen.getByRole('option', { name: option }));
  fireEvent.keyDown(match, { key: 'Enter' });
  await waitFor(() => expect(screen.queryByRole('listbox')).not.toBeInTheDocument());
}
