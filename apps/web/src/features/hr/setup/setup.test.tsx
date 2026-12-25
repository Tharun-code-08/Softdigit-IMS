import { beforeEach, describe, expect, it, vi } from 'vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import type { SetupLine } from '@/hooks/use-setup-list';
import { useAuthStore } from '@/store/authStore';
import { FROM_HR } from '../employees/form-link';
import { HrApp } from '../HrApp';
import { SetupListPage } from './SetupListPage';
import { summaryOf, titleOf } from './setup-text';

// The real hooks run against a fake API, so these tests see exactly what is asked for.
const api = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn(), patch: vi.fn(), delete: vi.fn(), defaults: { headers: { common: {} } } }));
vi.mock('@/api/client', () => ({ api }));

const line = (key: string, patch: Partial<SetupLine> = {}): SetupLine => ({ key, group: 'PEOPLE', state: 'DONE', count: 0, text: 'Everybody has one.', to: '/hr/employees', ...patch });
const people = [
  line('employees', { count: 2, text: '2 people work here.' }),
  line('joiningDay'),
  line('birthDate', { state: 'MISSING', count: 1, text: 'Asha Rao has no date of birth.', to: '/hr/employees/e1/edit' }),
  line('mobileNumbers', { state: 'LOOK', count: 1, text: 'Bala Kumar has no mobile number and cannot be invited to the phone app.', to: '/hr/employees/e2/edit' }),
];
const attendance = [
  line('shifts', { group: 'ATTENDANCE', count: 3, text: '3 shifts.', to: '/hr/roster/shifts' }),
  line('shopLocations', { group: 'ATTENDANCE', state: 'MISSING', count: 1, text: 'T. Nagar has no location.', to: '/hr/roster/shops' }),
];
const refusal = (status: number, code: string) => ({ response: { status, data: { success: false, error: { code, message: 'No.' } } } });
const refused = (status: number, code: string) => () => { throw refusal(status, code); };
const access = (changePeople: boolean) => ({ applies: true, state: 'OPEN', codeUntil: null, lockMinutes: 30, twoStep: null, can: { changePeople, showCode: true, approvePhone: true, giveHr: false } });
let answers: Record<string, () => unknown>;

const signIn = (permissions = ['employee:read', 'employee:write']) =>
  useAuthStore.setState({ initialized: true, accessToken: 'token', user: { id: 'u1', companyId: 'co-1', shopId: 's1', email: 'a@x.test', name: 'Someone', role: 'OWNER', permissions } } as never);
function open(path = '/hr/setup') {
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter initialEntries={[path]}><Routes><Route path="/hr/*" element={<HrApp />} /></Routes></MemoryRouter>
    </QueryClientProvider>,
  );
  return userEvent.setup();
}
const asked = () => api.get.mock.calls.filter(([url]) => url === '/hr-setup-list').length;

beforeEach(() => {
  vi.clearAllMocks();
  signIn();
  answers = { '/hr-setup-list': () => [...people, ...attendance], '/hr-settings': () => [], '/auth/hr-access': () => access(true) };
  api.get.mockImplementation(async (url: string) => {
    if (!answers[url]) throw refusal(404, 'NOT_FOUND');
    return { data: { success: true, data: answers[url](), meta: {} } };
  });
});

describe('the setup list', () => {
  it('shows each line with its state in words, and leads to the page where it is entered', async () => {
    open();
    const birthDate = await screen.findByRole('link', { name: /Dates of birth/ });
    expect(birthDate).toHaveAttribute('href', '/hr/employees/e1/edit');
    expect(within(birthDate).getByText('Missing')).toBeInTheDocument();
    expect(within(birthDate).getByText('Asha Rao has no date of birth.')).toBeInTheDocument();
    expect(within(screen.getByRole('link', { name: /Mobile numbers/ })).getByText('Worth a look')).toBeInTheDocument();
    expect(within(screen.getByRole('link', { name: /^Shifts\s?3 shifts/ })).getByText('Done')).toBeInTheDocument();
    expect(screen.getByText('2 things are missing')).toBeInTheDocument();
  });

  it('has a group for leave where leave is switched on', async () => {
    const text = 'Leave has no first day yet.';
    answers['/hr-setup-list'] = () => [...people, line('openingBalances', { group: 'LEAVE', state: 'MISSING', text, to: '/hr/settings/leave' })];
    open();
    const leave = within(await screen.findByRole('region', { name: 'Leave' }));
    expect(leave.getByRole('link', { name: /^Opening balances of leave/ })).toHaveAttribute('href', '/hr/settings/leave');
    expect(leave.getByText(text)).toBeInTheDocument();
  });

  it('has nothing to tick or switch', async () => {
    open();
    await screen.findByText('2 things are missing');
    expect(screen.queryByRole('checkbox')).not.toBeInTheDocument();
    expect(screen.queryByRole('switch')).not.toBeInTheDocument();
  });

  it('can leave out what is done, and keeps the count of the whole group', async () => {
    const user = open();
    await user.click(await screen.findByRole('button', { name: 'Still open' }));
    expect(screen.queryByRole('link', { name: /Joining days/ })).not.toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Dates of birth/ })).toBeInTheDocument();
    expect(screen.getByText('2 of 4 done')).toBeInTheDocument();
  });

  it('keeps that in the address, so Back leads to the same lines', async () => {
    open('/hr/setup?show=Still+open');
    expect(await screen.findByRole('link', { name: /Dates of birth/ })).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: /Joining days/ })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Still open' })).toHaveAttribute('aria-pressed', 'true');
  });

  it('leaves out a group whose part is not switched on', async () => {
    answers['/hr-setup-list'] = () => people;
    open();
    expect(await screen.findByRole('heading', { name: 'People' })).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Attendance' })).not.toBeInTheDocument();
  });

  it('says so when everything is done', async () => {
    answers['/hr-setup-list'] = () => [line('joiningDay')];
    const user = open();
    expect(await screen.findByText('Everything is done')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Still open' }));
    expect(screen.getByText('Nothing is open')).toBeInTheDocument();
  });

  it('is asked for again each time it opens', async () => {
    const user = open();
    await screen.findByText('2 things are missing');
    await user.click(screen.getByRole('link', { name: 'Change history' }));
    expect(asked()).toBe(1);
    answers['/hr-setup-list'] = () => [line('joiningDay')];
    await user.click(screen.getByRole('link', { name: 'Setup list' }));
    expect(await screen.findByText('Everything is done')).toBeInTheDocument();
    expect(asked()).toBe(2);
  });

  it('keeps the old list when it cannot be read again, and says that it is old', async () => {
    const user = open();
    await screen.findByText('2 things are missing');
    await user.click(screen.getByRole('link', { name: 'Change history' }));
    answers['/hr-setup-list'] = refused(500, 'INTERNAL');
    await user.click(screen.getByRole('link', { name: 'Setup list' }));
    expect(await screen.findByText(/^Not up to date since/)).toBeInTheDocument();
    expect(screen.getByText('2 things are missing')).toBeInTheDocument();
    answers['/hr-setup-list'] = () => [line('joiningDay')];
    await user.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByText('Everything is done')).toBeInTheDocument();
    expect(screen.queryByText(/^Not up to date since/)).not.toBeInTheDocument();
  });

  it('tells the page it opens where the person came from, so that saving leads back', async () => {
    const Opened = () => <p>{JSON.stringify(useLocation().state)}</p>;
    render(
      <QueryClientProvider client={new QueryClient()}>
        <MemoryRouter initialEntries={['/hr/setup']}><Routes><Route path="/hr/setup" element={<SetupListPage />} /><Route path="*" element={<Opened />} /></Routes></MemoryRouter>
      </QueryClientProvider>,
    );
    await userEvent.setup().click(await screen.findByRole('link', { name: /Dates of birth/ }));
    expect(screen.getByText(JSON.stringify(FROM_HR))).toBeInTheDocument();
  });
});

describe('who has the setup list', () => {
  const inMenu = () => screen.queryByRole('link', { name: 'Setup list' });

  it('is in the menu only where it is switched on, and says so at its address', async () => {
    Object.assign(answers, { '/hr-setup-list': refused(403, 'NOT_SWITCHED_ON'), '/hr-settings': refused(403, 'NOT_SWITCHED_ON') });
    open();
    expect(await screen.findByText('The setup list is not switched on')).toBeInTheDocument();
    expect(inMenu()).not.toBeInTheDocument();
  });

  it('says the same with a server that does not have it yet', async () => {
    delete answers['/hr-setup-list'];
    open();
    expect(await screen.findByText('The setup list is not switched on')).toBeInTheDocument();
  });

  it('is for the Owner and HR', async () => {
    // The page asks before it knows who is signed in, and the server refuses.
    Object.assign(answers, { '/auth/hr-access': () => access(false), '/hr-setup-list': refused(403, 'PEOPLE_READ_ONLY') });
    open();
    expect(await screen.findByText('The setup list is for the Owner and HR')).toBeInTheDocument();
    expect(inMenu()).not.toBeInTheDocument();
  });

  it('can be asked for again after a failure', async () => {
    answers['/hr-setup-list'] = refused(500, 'INTERNAL');
    const user = open();
    const again = await screen.findByRole('button', { name: /Try again|Retry/ });
    answers['/hr-setup-list'] = () => people;
    await user.click(again);
    expect(await screen.findByText('1 thing is missing')).toBeInTheDocument();
  });
});

it('counts what is missing apart from what is only worth a look', () => {
  expect(summaryOf([line('a', { state: 'LOOK' })])).toEqual({ tone: 'success', title: 'Nothing is missing', message: '1 line is worth a look, but stops nothing.' });
  expect(summaryOf([line('a', { state: 'MISSING' }), line('b', { state: 'LOOK' })])).toMatchObject({ title: '1 thing is missing', message: '1 more is worth a look, but stops nothing.' });
});

it('shows a line it does not know with the sentence of the server', () => {
  expect(titleOf(line('newLine', { state: 'LOOK', text: 'Something new.' }))).toBe('Something new.');
});
