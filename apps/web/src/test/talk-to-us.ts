import { screen } from '@testing-library/react';
import type { UserEvent } from '@testing-library/user-event';

/**
 * The Talk to us button fetches its dialog code on the first click. Fetching it before the tests keeps a busy
 * machine from timing out a test that only wants to see the dialog.
 */
export const warmTalkToUsDialog = () => import('@/components/talk-to-us/TalkToUsDialog');

/** Fills the four required fields of the open Talk to us form and sends it. */
export async function sendTalkToUsForm(user: UserEvent) {
  await user.type(await screen.findByLabelText(/^Your name/), 'Asha Rao');
  await user.type(screen.getByLabelText(/^Business name/), 'Rao Traders');
  await user.type(screen.getByLabelText(/^Phone number/), '9876543210');
  await user.type(screen.getByLabelText(/^Email/), 'asha@example.com');
  await user.click(screen.getByRole('button', { name: 'Request a call' }));
}
