import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { AxiosError } from 'axios';
import { MemoryRouter } from 'react-router-dom';
import type { Trial, TrialPerson } from '@/hooks/use-pay-trial';
import { useAuthStore } from '@/store/authStore';
import { choose, optionsOf } from '@/test/choose';
import { TrialPage } from './TrialPage';

// The real hooks run against a fake API, so these tests see exactly what is sent.
const api = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn(), defaults: { headers: { common: {} } } }));
vi.mock('@/api/client', () => ({ api }));

const ok = (data: unknown) => ({ data: { success: true, data, meta: {} } });
const refusal = (status: number, code: string, message: string) => ({ response: { status, data: { success: false, error: { code, message } } } });
const person = (id: string, name: string, more: Partial<TrialPerson> = {}): TrialPerson =>
  ({ employee: { id, name, employeeCode: `EMP-${id}` }, employedDays: 30, takes: ['UNPAID_DAYS'], said: [], now: null, before: null, difference: null, causes: [], ...more });
const sums = (gross: string, deductions: string, net: string) => ({ gross, deductions, net });
const none = '0.00';
const asha = person('1', 'Asha Rao', {
  before: sums('18000.00', '1800.00', '16200.00'), difference: '-495.00', causes: ['PF ₹2,160, not in the run of before', 'PF ₹1,800, only in the run of before'],
  now: { ...sums('18000.00', '2295.00', '15705.00'), lines: [
    { name: 'Basic pay', type: 'EARNING', amount: '18000.00', detail: null },
    { name: 'PF', type: 'DEDUCTION', amount: '2160.00', detail: { of: 'PF', percent: 12, wages: '18000.00', on: 'WAGES' } },
    { name: 'ESI', type: 'DEDUCTION', amount: '135.00', detail: { of: 'ESI', percent: 0.75, wages: '18000.00' } },
  ] },
});
const devi = person('4', 'Devi Nair', { takes: ['HOURS', 'FREE_DAYS'], said: [{ code: 'HOURS_MISSING', text: 'Paid per hour, and no hours are typed. Type 0 when there were none.', link: '/hr/payroll/trial' }] });
let trial: Trial;
let setup: { firstMonth: string | null } | null;

const signIn = (role: string, permissions: string[] = []) =>
  useAuthStore.setState({ initialized: true, accessToken: 'token', user: { id: 'u1', companyId: 'co-1', shopId: 's1', email: 'a@x.test', name: 'Someone', role, permissions } } as never);
async function open(search = '') {
  render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><MemoryRouter initialEntries={[`/hr/payroll/trial${search}`]}><TrialPage /></MemoryRouter></QueryClientProvider>);
  await screen.findByRole('heading', { level: 1, name: 'Try a month' });
}
const press = async (name: string) => fireEvent.click(await screen.findByRole('button', { name }));
const table = async () => within(await screen.findByRole('table', { name: 'November 2026 on trial' }));
const cells = (inside: ReturnType<typeof within>, name: RegExp) => within(inside.getByRole('row', { name })).getAllByRole('cell').map((cell: HTMLElement) => cell.textContent);

beforeEach(() => {
  vi.clearAllMocks();
  vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-26T06:00:00Z') });
  signIn('OWNER');
  setup = { firstMonth: null };
  trial = {
    month: '2026-11', notes: [], hasRun: true, totals: { now: sums('18000.00', '2295.00', '15705.00'), before: sums('18000.00', '1800.00', '16200.00') },
    employer: { pf: '661.00', pension: '1499.00', insurance: '90.00', esi: '585.00', missedPf: none, pfAdmin: '500.00', total: '3335.00' }, people: [asha, devi],
  };
  api.get.mockImplementation(async () => { if (!setup) throw refusal(403, 'PAYROLL_OFF', 'Off'); return ok(setup); });
  api.post.mockImplementation(async () => ok(trial));
});
afterEach(() => { vi.useRealTimers(); });

describe('a month on trial', () => {
  it('stands beside the run of before, with the cause of each difference', async () => {
    await open();
    expect(screen.getByText('This is only a calculation. Nothing is saved.')).toBeInTheDocument();
    await press('Work it out');
    const people = await table();
    expect(api.post.mock.calls).toEqual([['/payroll/trial', { month: '2026-11', numbers: [] }]]);
    expect(cells(people, /Asha/).slice(1, 4)).toEqual(['₹16,200', '₹15,705', '₹495 less']);
    expect(people.getByText('PF ₹2,160, not in the run of before')).toBeInTheDocument();
    expect(cells(people, /Devi/).slice(1, 4)).toEqual(['—', '—', '—']);
    expect(people.getByText(/^Paid per hour, and no hours are typed\./)).toBeInTheDocument();
    // Devi is in neither side of the difference.
    expect(screen.getByText('for 1 of 2 people').parentElement).toHaveTextContent('₹495 less');
    expect(screen.getByText('The month could not be worked out for 1 person, who is missing under "New".')).toBeInTheDocument();
    expect(screen.getByRole('region', { name: 'Paid by the company on top' })).toHaveTextContent('Admin charge₹500');
  });

  it('shows how each line was worked out', async () => {
    await open();
    await press('Work it out');
    fireEvent.click((await table()).getByRole('button', { name: 'Asha Rao' }));
    const dialog = within(await screen.findByRole('dialog', { name: 'Asha Rao' }));
    expect(dialog.getAllByRole('listitem').map((item: HTMLElement) => item.textContent)).toEqual([
      'Basic pay₹18,000', 'PF12% of ₹18,000-₹2,160', 'ESI0.75% of ₹18,000, rounded up to the next rupee-₹135',
    ]);
  });

  it('opens the lines from anywhere on a row, where a month was worked out', async () => {
    await open();
    await press('Work it out');
    const people = await table();
    expect(people.getByRole('row', { name: /Devi/ })).not.toHaveAttribute('tabindex');
    fireEvent.click(within(people.getByRole('row', { name: /Asha/ })).getByText('₹15,705'));
    expect(await screen.findByRole('dialog', { name: 'Asha Rao' })).toBeInTheDocument();
  });

  it('takes numbers that are typed only here, and says that the result is without them until it is worked out again', async () => {
    await open();
    await press('Work it out');
    await table();
    await press('Type in for Devi Nair');
    const dialog = within(await screen.findByRole('dialog', { name: 'Devi Nair' }));
    fireEvent.change(dialog.getByLabelText('Normal hours'), { target: { value: 'many' } });
    fireEvent.click(dialog.getByRole('button', { name: 'Take these numbers' }));
    expect(dialog.getByText('Type a number such as 2 or 1.5.')).toBeInTheDocument();
    fireEvent.change(dialog.getByLabelText('Normal hours'), { target: { value: ' 176 ' } });
    fireEvent.click(dialog.getByRole('button', { name: 'Take these numbers' }));
    expect(await screen.findByText('You typed something since. Work it out again to see it.')).toBeInTheDocument();
    expect(screen.getByText('Typed: 176 hours')).toBeInTheDocument();
    expect(api.post).toHaveBeenCalledTimes(1);
    await press('Work it out');
    await waitFor(() => expect(api.post).toHaveBeenLastCalledWith('/payroll/trial', { month: '2026-11', numbers: [{ employeeId: '4', kind: 'HOURS', number: '176' }] }));
    await waitFor(() => expect(screen.queryByText(/^You typed something since/)).not.toBeInTheDocument());
  });

  it('counts nobody as a difference whose month could not be worked out, although they were paid before', async () => {
    trial.people = [asha, { ...devi, before: sums('10000.00', '0.00', '10000.00') }];
    trial.totals.before = sums('28000.00', '1800.00', '26200.00');
    await open();
    await press('Work it out');
    expect(cells(await table(), /Devi/).slice(1, 4)).toEqual(['₹10,000', '—', '—']);
    expect(screen.getByText('for 1 of 2 people').parentElement).toHaveTextContent('₹495 less');
  });

  it('leaves the page for nothing that is open, because what is typed is only here', async () => {
    trial.people = [devi, { ...asha, said: [{ code: 'NOT_DECIDED', text: 'Not decided yet.', link: '/hr/employees/1?tab=salary' }] }];
    await open();
    await press('Work it out');
    const link = (await table()).getByRole('link', { name: 'Open what is open for Asha Rao in a new tab' });
    expect(link).toHaveAttribute('href', '/hr/employees/1?tab=salary');
    expect(link).toHaveAttribute('target', '_blank');
    await press('Type it in here');
    expect(await screen.findByRole('dialog', { name: 'Devi Nair' })).toBeInTheDocument();
  });

  it('says nothing of a change when the numbers are the same', async () => {
    await open();
    await press('Work it out');
    await press('Type in for Asha Rao');
    fireEvent.click(within(await screen.findByRole('dialog', { name: 'Asha Rao' })).getByRole('button', { name: 'Take these numbers' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(screen.queryByText(/^You typed something since/)).not.toBeInTheDocument();
  });

  it('forgets the numbers with the month they belong to', async () => {
    await open();
    await press('Work it out');
    await press('Type in for Asha Rao');
    const dialog = within(await screen.findByRole('dialog', { name: 'Asha Rao' }));
    fireEvent.change(dialog.getByLabelText('Unpaid days'), { target: { value: '2' } });
    fireEvent.click(dialog.getByRole('button', { name: 'Take these numbers' }));
    choose(screen.getByLabelText('Month'), 'October 2026');
    expect(screen.queryByRole('table')).not.toBeInTheDocument();
    await press('Work it out');
    await waitFor(() => expect(api.post).toHaveBeenLastCalledWith('/payroll/trial', { month: '2026-10', numbers: [] }));
  });

  it('says what holds for the company, and that there is nothing to compare with', async () => {
    Object.assign(trial, { notes: ['Worked out without PF and ESI.'], hasRun: false, totals: { ...trial.totals, before: null }, people: [{ ...asha, before: null, difference: null }] });
    await open();
    await press('Work it out');
    expect(await screen.findByText('Worked out without PF and ESI.')).toBeInTheDocument();
    expect(screen.getByText('There is no run of this month to compare with.')).toBeInTheDocument();
    expect(screen.queryByText('Difference', { selector: '.hr-sub-strong' })).not.toBeInTheDocument();
  });

  it.each([['OWNER', false], ['STAFF', true]])('tells only others, and always, who is left out: %s', async (role, isTold) => {
    signIn(role, ['payroll:read', 'payroll:manage']);
    await open();
    await press('Work it out');
    await table();
    expect(screen.queryByText('Whoever has pay that only the Owner sees is not in this list.') !== null).toBe(isTold);
  });

  it('is worked out again when the page comes back to the front, because pay can be hidden meanwhile', async () => {
    await open();
    document.dispatchEvent(new Event('visibilitychange'));
    expect(api.post).not.toHaveBeenCalled();
    await press('Work it out');
    await press('Type in for Devi Nair');
    const dialog = within(await screen.findByRole('dialog', { name: 'Devi Nair' }));
    fireEvent.change(dialog.getByLabelText('Normal hours'), { target: { value: '176' } });
    fireEvent.click(dialog.getByRole('button', { name: 'Take these numbers' }));
    trial = { ...trial, people: [devi] };
    document.dispatchEvent(new Event('visibilitychange'));
    await waitFor(async () => expect((await table()).queryByRole('row', { name: /Asha/ })).not.toBeInTheDocument());
    // With what is typed, which stays.
    expect(api.post.mock.calls[1]).toEqual(['/payroll/trial', { month: '2026-11', numbers: [{ employeeId: '4', kind: 'HOURS', number: '176' }] }]);
    expect(screen.getByText('Typed: 176 hours')).toBeInTheDocument();
  });

  it.each([[400, 'numbers'], [400, 'month'], [403, undefined], [404, undefined]])('leaves nothing of an earlier answer after a refusal: %s %s', async (status, field) => {
    await open();
    await press('Work it out');
    await press('Type in for Asha Rao');
    const dialog = within(await screen.findByRole('dialog', { name: 'Asha Rao' }));
    fireEvent.change(dialog.getByLabelText('Unpaid days'), { target: { value: '2' } });
    fireEvent.click(dialog.getByRole('button', { name: 'Take these numbers' }));
    api.post.mockRejectedValueOnce({ response: { status, data: { success: false, error: { code: 'BAD_REQUEST', message: 'Load the page again.', details: { field } } } } });
    await press('Work it out');
    expect(await screen.findByRole('alert')).toHaveTextContent(field === 'numbers' ? /All the numbers that you typed were taken out/ : /Load the page again\./);
    expect(screen.queryByRole('table')).not.toBeInTheDocument();
    // A number for somebody who is gone would be refused each time.
    await press('Work it out');
    await table();
    expect(api.post.mock.calls[2][1].numbers).toEqual(field === 'numbers' ? [] : [{ employeeId: '1', kind: 'UNPAID_DAYS', number: '2' }]);
  });

  it('keeps what was worked out while nobody could look again', async () => {
    await open();
    await press('Work it out');
    await table();
    api.post.mockRejectedValueOnce(new AxiosError('Network Error', 'ERR_NETWORK'));
    await press('Work it out');
    expect(await screen.findByRole('alert')).toHaveTextContent('The month was not worked out');
    expect(await table()).toBeTruthy();
  });

  it("shows the server's sentence when it is refused", async () => {
    await open();
    api.post.mockRejectedValueOnce(refusal(409, 'NOT_A_TRIAL', 'From January 2027 on the run itself is a draft to look at.'));
    await press('Work it out');
    expect(await screen.findByRole('alert')).toHaveTextContent('The month was not worked outFrom January 2027 on the run itself is a draft to look at.');
  });
});

describe('which months can be tried', () => {
  it('are those before the first one of the new payroll', async () => {
    setup = { firstMonth: '2027-01' };
    await open();
    expect(optionsOf(await screen.findByLabelText('Month'))).toEqual(['October 2026', 'November 2026', 'December 2026']);
  });

  it('are none when it began with the first one possible', async () => {
    setup = { firstMonth: '2026-10' };
    await open();
    expect(await screen.findByText('There is no month to try')).toBeInTheDocument();
  });

  it('are none while the new payroll is not switched on', async () => {
    setup = null;
    await open();
    expect(await screen.findByText('The new payroll is not switched on')).toBeInTheDocument();
  });
});
