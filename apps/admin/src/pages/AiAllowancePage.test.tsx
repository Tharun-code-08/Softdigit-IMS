import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { api } from '@/lib/api';
import type { TenantAllowance } from '@/lib/platform-api';
import { AiAllowancePage } from './AiAllowancePage';

const COMPANY = '5f0c2a8e-6b1d-4c3e-9a7f-1e2d3c4b5a69';
const data: TenantAllowance = {
  platformDefaultCents: 500,
  planDefaultCents: 500,
  plan: 'PLUS',
  companyDefaultCents: null,
  monthStart: '2026-11-30T18:30:00.000Z',
  resetsAt: '2026-12-31T18:30:00.000Z',
  topUpLimits: { minCents: 100, maxCents: 10_000, monthMaxCents: 50_000 },
  members: [
    {
      userId: 'u-asha',
      name: 'Asha Rao',
      email: 'asha@example.com',
      status: 'active',
      percentUsed: 100,
      spentCents: 500,
      limitCents: 500,
      baseCents: 500,
      topUps: [],
    },
    {
      userId: 'u-ravi',
      name: 'Ravi Kumar',
      email: 'ravi@example.com',
      status: 'active',
      percentUsed: 84,
      spentCents: 1260,
      limitCents: 1500,
      baseCents: 500,
      topUps: [{ id: 'g1', cents: 1000, note: 'Ticket 42', grantedAt: '2026-12-02T05:00:00.000Z', grantedBy: 'Platform Admin', fromThisCompany: true }],
    },
    {
      userId: 'u-meera',
      name: 'Meera S',
      email: 'meera@example.com',
      status: 'suspended',
      percentUsed: 0,
      spentCents: 0,
      limitCents: 500,
      baseCents: 500,
      topUps: [],
    },
  ],
  nextCursor: null,
};
const ok = (body: unknown) => ({ data: { success: true, data: body } });
const renderPage = () =>
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter initialEntries={[`/tenants/${COMPANY}/ai-allowance`]}>
        <Routes>
          <Route path="/tenants/:companyId/ai-allowance" element={<AiAllowancePage />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
/** The allowance for its own URL; the platform AI setting card (release 6) gets a normal tenant. */
const getFor = (allowance: unknown) => async (url: string) =>
  url.startsWith('/platform/ai/tenants/') ? ok({ companyId: COMPANY, mode: 'normal', monthlyCostCentsLimit: null, spentMicros: null, percent: null }) : ok(allowance);
const allowanceCalls = (get: { mock: { calls: unknown[][] } }) => get.mock.calls.filter((c) => String(c[0]).endsWith('/ai-allowance')).length;
const row = (name: string) => screen.getByText(name).closest('tr') as HTMLElement;

describe('AI allowance page', () => {
  beforeEach(() => vi.restoreAllMocks());

  it('shows each member’s use as a share and in dollars, with this month’s top-ups', async () => {
    const get = vi.spyOn(api, 'get').mockImplementation(getFor(data));
    renderPage();
    expect(await screen.findByText('Asha Rao')).toBeTruthy();
    expect(get).toHaveBeenCalledWith(`/platform/tenants/${COMPANY}/ai-allowance`, { params: { q: undefined, cursor: undefined } });
    expect(screen.getByText(/Plan default \(PLUS\), USD 5/)).toBeTruthy();
    expect(within(row('Asha Rao')).getByRole('meter').getAttribute('aria-valuenow')).toBe('100');
    expect(within(row('Asha Rao')).getByText('USD 5 of USD 5')).toBeTruthy();
    expect(within(row('Ravi Kumar')).getByText('84%')).toBeTruthy();
    expect(within(row('Ravi Kumar')).getByText('USD 12.60 of USD 15')).toBeTruthy();
    expect(within(row('Ravi Kumar')).getByText('“Ticket 42”')).toBeTruthy();
    // A suspended member can be seen but not topped up.
    expect((within(row('Meera S')).getByRole('button', { name: 'Add top-up for Meera S' }) as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByText(/start again on 1 January/)).toBeTruthy();
  });

  it('adds a top-up for this month once, with the request id made when the dialog opened', async () => {
    vi.spyOn(api, 'get').mockImplementation(getFor(data));
    let release: () => void = () => {};
    const post = vi.spyOn(api, 'post').mockImplementation(
      () => new Promise((resolve) => (release = () => resolve(ok({ topUp: { id: 'g2', cents: 2000, note: 'Asked by email', grantedAt: '', grantedBy: 'A', fromThisCompany: true } })))),
    );
    renderPage();
    fireEvent.click(await screen.findByRole('button', { name: 'Add top-up for Asha Rao' }));
    const dialog = screen.getByRole('dialog', { name: "Add to Asha Rao's allowance" });
    fireEvent.click(within(dialog).getByRole('radio', { name: 'USD 20' }));
    fireEvent.change(within(dialog).getByPlaceholderText(/request or ticket/), { target: { value: '  Asked by email ' } });
    expect(within(dialog).getByText(/Adds USD 20 for December only, making USD 25 this month\. It ends on 1 January/)).toBeTruthy();

    const confirm = within(dialog).getByRole('button', { name: 'Add USD 20' });
    fireEvent.click(confirm);
    fireEvent.click(confirm);
    await waitFor(() => expect(post).toHaveBeenCalledTimes(1));
    const [url, body] = post.mock.calls[0] as [string, { cents: number; note: string; requestId: string }];
    expect(url).toBe(`/platform/tenants/${COMPANY}/ai-allowance/users/u-asha/top-ups`);
    expect(body).toEqual({ cents: 2000, note: 'Asked by email', requestId: expect.stringMatching(/^[0-9a-f-]{36}$/) });
    release();
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });

  it('checks a custom amount against the limits before sending', async () => {
    vi.spyOn(api, 'get').mockImplementation(getFor(data));
    const post = vi.spyOn(api, 'post');
    renderPage();
    fireEvent.click(await screen.findByRole('button', { name: 'Add top-up for Ravi Kumar' }));
    const dialog = screen.getByRole('dialog');
    const other = within(dialog).getByLabelText('Other amount in US dollars');
    fireEvent.change(other, { target: { value: '0.5' } });
    expect(within(dialog).getByText('A top-up is from USD 1 to USD 100.')).toBeTruthy();
    fireEvent.change(other, { target: { value: '7.25' } });
    expect(within(dialog).getByText(/Adds USD 7.25 for December only, making USD 22.25/)).toBeTruthy();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(post).not.toHaveBeenCalled();
  });

  it('revokes a top-up only after confirming', async () => {
    vi.spyOn(api, 'get').mockImplementation(getFor(data));
    const del = vi.spyOn(api, 'delete').mockResolvedValue(ok({ revoked: true }));
    renderPage();
    await screen.findByText('Ravi Kumar');
    fireEvent.click(within(row('Ravi Kumar')).getByRole('button', { name: 'Revoke' }));
    expect(del).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Keep it' }));
    fireEvent.click(within(row('Ravi Kumar')).getByRole('button', { name: 'Revoke' }));
    expect(screen.getByText('Take back USD 10 from Ravi Kumar?')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Yes, revoke' }));
    await waitFor(() => expect(del).toHaveBeenCalledWith(`/platform/tenants/${COMPANY}/ai-allowance/users/u-ravi/top-ups/g1`));
  });

  it('saves a company default and goes back to the plan default', async () => {
    const get = vi.spyOn(api, 'get').mockImplementation(getFor(data));
    const put = vi.spyOn(api, 'put').mockResolvedValue(ok({ companyDefaultCents: 2000 }));
    renderPage();
    const save = await screen.findByRole('button', { name: 'Save default' });
    expect((save as HTMLButtonElement).disabled).toBe(true);
    fireEvent.change(screen.getByLabelText('Own default in US dollars'), { target: { value: '20' } });
    get.mockImplementation(getFor({ ...data, companyDefaultCents: 2000 }));
    fireEvent.click(save);
    await waitFor(() => expect(put).toHaveBeenCalledWith(`/platform/tenants/${COMPANY}/ai-allowance/default`, { limitCents: 2000 }));
    expect(await screen.findByText('USD 20')).toBeTruthy();
    expect(allowanceCalls(get)).toBe(2);

    fireEvent.change(screen.getByLabelText('Own default in US dollars'), { target: { value: '600' } });
    expect(screen.getByText('Enter whole dollars from 0 to 500.')).toBeTruthy();
    fireEvent.click(screen.getByLabelText(/Use the plan default/));
    fireEvent.click(screen.getByRole('button', { name: 'Save default' }));
    await waitFor(() => expect(put).toHaveBeenLastCalledWith(`/platform/tenants/${COMPANY}/ai-allowance/default`, { limitCents: null }));
  });

  it('searches on submit and shows a server refusal', async () => {
    const get = vi.spyOn(api, 'get').mockImplementation(getFor(data));
    renderPage();
    await screen.findByText('Asha Rao');
    get.mockImplementation(getFor({ ...data, members: [] }));
    fireEvent.change(screen.getByRole('searchbox', { name: 'Search members' }), { target: { value: ' ravi ' } });
    expect(allowanceCalls(get)).toBe(1);
    fireEvent.submit(screen.getByRole('search'));
    expect(await screen.findByText('No member matches that search.')).toBeTruthy();
    expect(get).toHaveBeenLastCalledWith(`/platform/tenants/${COMPANY}/ai-allowance`, { params: { q: 'ravi', cursor: undefined } });
  });
});
