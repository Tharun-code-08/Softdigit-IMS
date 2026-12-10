import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { useEffect } from 'react';
import { api } from '@/api/client';
import { TalkToUsDialog } from './TalkToUsDialog';
import { LEAD_THANKS } from '@/lib/talk-to-us';

const captcha = vi.hoisted(() => ({ token: '' }));
vi.mock('@/api/client', () => ({ api: { post: vi.fn() } }));
// The real widget loads Cloudflare's script; this one hands over the token the test sets.
vi.mock('@/components/TurnstileField', () => ({
  TurnstileField: ({ siteKey, onToken }: { siteKey?: string; onToken: (token: string) => void }) => {
    useEffect(() => {
      if (siteKey && captcha.token) onToken(captcha.token);
    }, [siteKey, onToken]);
    return siteKey ? <div data-testid="captcha" /> : null;
  },
}));

beforeEach(() => {
  vi.clearAllMocks();
  captcha.token = '';
  vi.mocked(api.post).mockResolvedValue({ data: { data: { ok: true } } });
});
afterEach(() => {
  cleanup();
  vi.unstubAllEnvs();
});

function setup(props: Partial<React.ComponentProps<typeof TalkToUsDialog>> = {}) {
  const onOpenChange = vi.fn();
  render(
    <MemoryRouter>
      <TalkToUsDialog open onOpenChange={onOpenChange} source="enterprise_card" {...props} />
    </MemoryRouter>,
  );
  return { user: userEvent.setup(), onOpenChange };
}

async function fillRequired(user: ReturnType<typeof userEvent.setup>) {
  await user.type(screen.getByLabelText(/^Your name/), '  Asha Rao ');
  await user.type(screen.getByLabelText(/^Business name/), 'Rao Traders');
  await user.type(screen.getByLabelText(/^Phone number/), '+91 98765 43210');
  await user.type(screen.getByLabelText(/^Email/), 'asha@example.com');
}

const submit = () => screen.getByRole('button', { name: 'Request a call' });

describe('Talk to us dialog', () => {
  it('has a title, a description, the privacy line and a link to the privacy page', () => {
    setup({ title: 'Book a demo', description: 'See it on your own data.' });
    const dialog = screen.getByRole('dialog', { name: 'Book a demo' });
    expect(dialog).toHaveAccessibleDescription('See it on your own data.');
    expect(within(dialog).getByText(/We use these details only to contact you about SoftdigitIMS/)).toBeInTheDocument();
    expect(within(dialog).getByRole('link', { name: 'Privacy Policy' })).toHaveAttribute('href', '/privacy');
  });

  it('asks for the four required fields and sends nothing until they are filled', async () => {
    const { user } = setup();
    await user.click(submit());
    expect(await screen.findByText('Enter your name (at least 2 letters)')).toBeInTheDocument();
    expect(screen.getByText('Enter your business name (at least 2 letters)')).toBeInTheDocument();
    expect(screen.getByText('Enter a valid phone number, for example 98765 43210')).toBeInTheDocument();
    expect(screen.getByText('Enter your email address')).toBeInTheDocument();
    expect(screen.getByLabelText(/^Your name/)).toHaveAttribute('aria-invalid', 'true');
    expect(api.post).not.toHaveBeenCalled();
  });

  it('checks the phone, email and counts', async () => {
    const { user } = setup();
    await fillRequired(user);
    await user.clear(screen.getByLabelText(/^Phone number/));
    await user.type(screen.getByLabelText(/^Phone number/), 'call me');
    await user.clear(screen.getByLabelText(/^Email/));
    await user.type(screen.getByLabelText(/^Email/), 'asha@');
    await user.type(screen.getByLabelText(/^Number of shops/), '1001');
    await user.type(screen.getByLabelText(/^Number of users/), '2.5');
    await user.click(submit());
    expect(await screen.findByText('Enter a valid phone number, for example 98765 43210')).toBeInTheDocument();
    expect(screen.getByText('Enter a valid email address')).toBeInTheDocument();
    expect(screen.getByText('Number of shops must be a whole number from 0 to 1,000')).toBeInTheDocument();
    expect(screen.getByText('Number of users must be a whole number from 0 to 10,000')).toBeInTheDocument();
    expect(api.post).not.toHaveBeenCalled();
  });

  it('sends only the required fields when the rest are blank, with the source and an empty trap field', async () => {
    const { user } = setup({ source: 'demo_button' });
    await fillRequired(user);
    await user.click(submit());
    await waitFor(() => expect(api.post).toHaveBeenCalledTimes(1));
    expect(api.post).toHaveBeenCalledWith('/public/leads', {
      name: 'Asha Rao',
      businessName: 'Rao Traders',
      phone: '+91 98765 43210',
      email: 'asha@example.com',
      source: 'demo_button',
      website: '',
    });
    const body = vi.mocked(api.post).mock.calls[0][1] as Record<string, unknown>;
    expect(Object.keys(body)).not.toContain('turnstileToken');
    expect(Object.keys(body)).not.toContain('city');
  });

  it('sends every field it was given, with the counts as numbers', async () => {
    const { user } = setup();
    await fillRequired(user);
    await user.type(screen.getByLabelText(/^City/), 'Coimbatore');
    await user.selectOptions(screen.getByLabelText(/^Type of business/), 'wholesale');
    await user.type(screen.getByLabelText(/^Number of shops/), '12');
    await user.type(screen.getByLabelText(/^Number of users/), '0');
    await user.type(screen.getByLabelText(/^Software you use today/), 'Tally');
    await user.type(screen.getByLabelText(/^Anything we should know/), 'Need data moved from Tally');
    await user.selectOptions(screen.getByLabelText(/^Best time to call/), 'evening');
    await user.click(submit());
    await waitFor(() => expect(api.post).toHaveBeenCalledTimes(1));
    expect(api.post).toHaveBeenCalledWith('/public/leads', {
      name: 'Asha Rao',
      businessName: 'Rao Traders',
      phone: '+91 98765 43210',
      email: 'asha@example.com',
      city: 'Coimbatore',
      businessType: 'wholesale',
      shops: 12,
      users: 0,
      currentSoftware: 'Tally',
      message: 'Need data moved from Tally',
      preferredCall: 'evening',
      source: 'enterprise_card',
      website: '',
    });
  });

  it('thanks the person and closes from the thank-you screen', async () => {
    const { user, onOpenChange } = setup();
    await fillRequired(user);
    await user.click(submit());
    expect(await screen.findByText(LEAD_THANKS)).toBeInTheDocument();
    expect(screen.queryByLabelText(/^Your name/)).not.toBeInTheDocument();
    await user.click(within(screen.getByRole('status')).getByRole('button', { name: 'Close' }));
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it('shows the server message on a 400 and keeps what was typed', async () => {
    vi.mocked(api.post).mockRejectedValue({ response: { status: 400, data: { message: 'Phone number looks wrong' } } });
    const { user } = setup();
    await fillRequired(user);
    await user.click(submit());
    expect(await screen.findByRole('alert')).toHaveTextContent('Phone number looks wrong');
    expect(screen.getByLabelText(/^Your name/)).toHaveValue('  Asha Rao ');
    expect(screen.queryByText(LEAD_THANKS)).not.toBeInTheDocument();
    expect(submit()).toBeEnabled();
  });

  it('tells the person to wait a minute on a 429', async () => {
    vi.mocked(api.post).mockRejectedValue({ response: { status: 429, data: { message: 'ThrottlerException: Too Many Requests' } } });
    const { user } = setup();
    await fillRequired(user);
    await user.click(submit());
    expect(await screen.findByRole('alert')).toHaveTextContent('Please wait a minute and try again.');
  });

  it('says so when the server cannot be reached', async () => {
    vi.mocked(api.post).mockRejectedValue(new Error('Network Error'));
    const { user } = setup();
    await fillRequired(user);
    await user.click(submit());
    expect(await screen.findByRole('alert')).toHaveTextContent('Could not reach the API');
  });

  it('keeps the trap field out of sight, out of reach of the keyboard and empty', async () => {
    const { user } = setup();
    const trap = document.querySelector<HTMLInputElement>('input[name="website"]')!;
    expect(trap).toBeInTheDocument();
    expect(trap.closest('[aria-hidden="true"]')).not.toBeNull();
    expect(trap).toHaveAttribute('tabindex', '-1');
    expect(trap).toHaveAttribute('autocomplete', 'off');
    expect(trap).toHaveValue('');
    // Assistive technology does not list it.
    expect(screen.queryByRole('textbox', { name: 'Website' })).not.toBeInTheDocument();
    await user.tab();
    expect(trap).not.toHaveFocus();
  });

  describe('with the captcha switched on', () => {
    beforeEach(() => vi.stubEnv('VITE_TURNSTILE_SITE_KEY', 'site-key'));

    it('sends the captcha token with the request', async () => {
      captcha.token = 'cf-token-1';
      const { user } = setup();
      expect(screen.getByTestId('captcha')).toBeInTheDocument();
      await fillRequired(user);
      await user.click(submit());
      await waitFor(() => expect(api.post).toHaveBeenCalledTimes(1));
      expect(api.post).toHaveBeenCalledWith('/public/leads', expect.objectContaining({ turnstileToken: 'cf-token-1', source: 'enterprise_card', website: '' }));
    });

    it('does not send until the captcha is solved', async () => {
      const { user } = setup();
      await fillRequired(user);
      await user.click(submit());
      expect(await screen.findByRole('alert')).toHaveTextContent('Complete the captcha and try again.');
      expect(api.post).not.toHaveBeenCalled();
    });
  });
});
