import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { api } from '@/lib/api';
import { defaultNoticeOn, effectiveOn } from '@/lib/pricing-switchover-api';
import { PricingSwitchoverPage } from './PricingSwitchoverPage';

const dryResult = {
  dryRun: true,
  noticeOn: '2027-01-01',
  effectiveOn: '2027-01-31',
  steps: {
    extend_ending_periods: { matched: 12, changed: 0 },
    extend_running_trials: { matched: 7, changed: 0 },
    cancel_open_checkouts: { matched: 3, changed: 0 },
    send_notice: { matched: 40, changed: 0 },
  },
};

const realResult = {
  dryRun: false,
  noticeOn: '2027-01-01',
  effectiveOn: '2027-01-31',
  steps: {
    extend_ending_periods: { matched: 12, changed: 12, note: 'Paid periods now end no earlier than the day the new prices apply' },
    extend_running_trials: { matched: 7, changed: 6, skipped: 1 },
    cancel_open_checkouts: { matched: 3, changed: 3 },
    send_notice: { matched: 40, changed: 38, skipped: 2 },
  },
};

function renderPage() {
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })}>
      <MemoryRouter>
        <PricingSwitchoverPage />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

const setNoticeDate = (value: string) => fireEvent.change(screen.getByLabelText('Notice date'), { target: { value } });
const countCell = (step: string, column: 'matched' | 'changed' | 'skipped') => screen.getByLabelText(`${step}, ${column}`);

afterEach(() => vi.restoreAllMocks());

describe('pricing switch-over dates', () => {
  it('adds 30 days to the notice day and rejects what is not a date', () => {
    expect(effectiveOn('2027-01-01')).toBe('2027-01-31');
    expect(effectiveOn('2027-02-15')).toBe('2027-03-17');
    expect(effectiveOn('2027-02-30')).toBeNull();
    expect(effectiveOn('')).toBeNull();
  });

  it('proposes tomorrow as the notice day', () => {
    expect(defaultNoticeOn(new Date(2026, 11, 31, 10))).toBe('2027-01-01');
  });
});

describe('Pricing switch-over page', () => {
  it('explains each step and ticks them all, with the notice day tomorrow and the effective day 30 days later', () => {
    renderPage();
    for (const title of [/Extend paid periods/, /Give running trials the new 15 days/, /Cancel checkouts opened at the old prices/, /Email the price notice/]) {
      expect(screen.getByRole('checkbox', { name: title })).toBeChecked();
    }
    expect(screen.getByLabelText('Notice date')).toHaveValue(defaultNoticeOn());
    expect(screen.getByTestId('effective-date')).toHaveTextContent(effectiveOn(defaultNoticeOn()) as string);
    expect(screen.getByText(/safe to repeat/)).toBeInTheDocument();
  });

  it('recomputes the effective day when the notice day changes', () => {
    renderPage();
    setNoticeDate('2027-01-01');
    expect(screen.getByTestId('effective-date')).toHaveTextContent('2027-01-31');
  });

  it('previews as a dry run by default and shows the counts per step', async () => {
    const post = vi.spyOn(api, 'post').mockResolvedValue({ data: { success: true, data: dryResult } });
    renderPage();
    setNoticeDate('2027-01-01');
    await userEvent.click(screen.getByRole('button', { name: 'Preview (dry run)' }));
    await waitFor(() => expect(post).toHaveBeenCalledTimes(1));
    expect(post).toHaveBeenCalledWith('/platform/pricing-switchover', {
      reason: expect.stringMatching(/.{3,}/),
      requestId: expect.stringMatching(/^[0-9a-f-]{36}$/),
      steps: ['extend_ending_periods', 'extend_running_trials', 'cancel_open_checkouts', 'send_notice'],
      noticeOn: '2027-01-01',
      dryRun: true,
    });
    expect(await screen.findByTestId('switchover-result')).toHaveTextContent('Preview only, nothing was changed');
    expect(countCell('Paid periods extended', 'matched')).toHaveTextContent('12');
    expect(countCell('Running trials extended', 'matched')).toHaveTextContent('7');
    expect(countCell('Open checkouts cancelled', 'matched')).toHaveTextContent('3');
    expect(countCell('Price notices sent', 'matched')).toHaveTextContent('40');
  });

  it('sends only the steps that are ticked and needs at least one', async () => {
    const post = vi.spyOn(api, 'post').mockResolvedValue({
      data: { success: true, data: { ...dryResult, steps: { cancel_open_checkouts: dryResult.steps.cancel_open_checkouts } } },
    });
    renderPage();
    await userEvent.click(screen.getByRole('checkbox', { name: /Extend paid periods/ }));
    await userEvent.click(screen.getByRole('checkbox', { name: /Give running trials/ }));
    await userEvent.click(screen.getByRole('checkbox', { name: /Email the price notice/ }));
    await userEvent.click(screen.getByRole('button', { name: 'Preview (dry run)' }));
    await waitFor(() => expect(post).toHaveBeenCalled());
    expect(post.mock.calls[0][1]).toMatchObject({ steps: ['cancel_open_checkouts'], dryRun: true });
    expect(screen.queryByText('Paid periods extended')).not.toBeInTheDocument();
    expect(countCell('Open checkouts cancelled', 'matched')).toHaveTextContent('3');

    await userEvent.click(screen.getByRole('checkbox', { name: /Cancel checkouts/ }));
    expect(screen.getByRole('button', { name: 'Preview (dry run)' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Run for real' })).toBeDisabled();
    expect(screen.getByText('Tick at least one step.')).toBeInTheDocument();
  });

  it('shows the server error from a preview', async () => {
    vi.spyOn(api, 'post').mockRejectedValue({ isAxiosError: true, response: { status: 400, data: { error: { message: 'The notice day cannot be in the past.' } } } });
    renderPage();
    await userEvent.click(screen.getByRole('button', { name: 'Preview (dry run)' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('The notice day cannot be in the past.');
  });

  it('needs a reason and the typed notice date before a real run, then sends dryRun false and shows the result', async () => {
    const post = vi.spyOn(api, 'post').mockResolvedValue({ data: { success: true, data: realResult } });
    renderPage();
    setNoticeDate('2027-01-01');
    await userEvent.click(screen.getByRole('button', { name: 'Run for real' }));
    const dialog = await screen.findByRole('dialog');
    const confirm = within(dialog).getByRole('button', { name: 'Run for real' });
    expect(confirm).toBeDisabled();

    await userEvent.type(within(dialog).getByRole('textbox', { name: /Reason/ }), 'Notice for the 2027 prices');
    expect(confirm).toBeDisabled();
    await userEvent.type(within(dialog).getByRole('textbox', { name: /Type/ }), '2027-01-02');
    expect(confirm).toBeDisabled();
    await userEvent.clear(within(dialog).getByRole('textbox', { name: /Type/ }));
    await userEvent.type(within(dialog).getByRole('textbox', { name: /Type/ }), '2027-01-01');
    expect(confirm).toBeEnabled();
    await userEvent.click(confirm);

    await waitFor(() => expect(post).toHaveBeenCalledTimes(1));
    expect(post).toHaveBeenCalledWith('/platform/pricing-switchover', {
      reason: 'Notice for the 2027 prices',
      requestId: expect.any(String),
      steps: ['extend_ending_periods', 'extend_running_trials', 'cancel_open_checkouts', 'send_notice'],
      noticeOn: '2027-01-01',
      dryRun: false,
    });
    expect(await screen.findByTestId('switchover-result')).toHaveTextContent('Done.');
    expect(countCell('Price notices sent', 'changed')).toHaveTextContent('38');
    expect(countCell('Price notices sent', 'skipped')).toHaveTextContent('2');
    expect(screen.getByText(/Pricing flag \('new-pricing'\) is switched separately/)).toBeInTheDocument();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('keeps the dialog open on a server error and retries with the same request id', async () => {
    const post = vi
      .spyOn(api, 'post')
      .mockRejectedValueOnce({ isAxiosError: true, response: { status: 500, data: { error: { message: 'Mail is down.' } } } })
      .mockResolvedValueOnce({ data: { success: true, data: realResult } });
    renderPage();
    setNoticeDate('2027-01-01');
    await userEvent.click(screen.getByRole('button', { name: 'Run for real' }));
    const dialog = await screen.findByRole('dialog');
    await userEvent.type(within(dialog).getByRole('textbox', { name: /Reason/ }), 'Notice for the 2027 prices');
    await userEvent.type(within(dialog).getByRole('textbox', { name: /Type/ }), '2027-01-01');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Run for real' }));
    expect(await within(dialog).findByRole('alert')).toHaveTextContent('Mail is down.');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Run for real' }));
    await waitFor(() => expect(post).toHaveBeenCalledTimes(2));
    expect(post.mock.calls[1][1]).toEqual(post.mock.calls[0][1]);
    expect((post.mock.calls[0][1] as { requestId: string }).requestId).toMatch(/^[0-9a-f-]{36}$/);
    expect(await screen.findByTestId('switchover-result')).toHaveTextContent('Done.');
  });

  it('never offers a way to switch the Pricing flag', () => {
    renderPage();
    expect(screen.queryByRole('button', { name: /flag|switch on|turn on/i })).not.toBeInTheDocument();
    expect(screen.getByText(/never turns it on or off/)).toBeInTheDocument();
  });
});
