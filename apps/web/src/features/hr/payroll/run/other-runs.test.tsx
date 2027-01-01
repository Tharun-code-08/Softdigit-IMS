import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { AxiosError } from 'axios';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { toast } from 'sonner';
import type { InputPerson, PayInput, RunTyped } from '@/hooks/use-pay-inputs';
import type { FullRun, ListedRun } from '@/hooks/use-payroll';
import { useHrDoor } from '@/lib/hr-door';
import { useAuthStore } from '@/store/authStore';
import { choose } from '@/test/choose';
import { actionText, changeText } from '../../history/history-text';
import { RunPage } from '../RunPage';
import { RunsPage } from '../RunsPage';

// The real hooks run against a fake API, so these tests see exactly what is sent.
const api = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn(), patch: vi.fn(), put: vi.fn(), delete: vi.fn(), defaults: { headers: { common: {} } } }));
vi.mock('@/api/client', () => ({ api }));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn() }, Toaster: () => null }));

const ok = (data: unknown) => ({ data: { success: true, data, meta: {} } });
const refusal = (status: number, code: string, message: string, details?: object) => ({ response: { status, data: { success: false, error: { code, message, details } } } });

const asha = { id: 'e1', name: 'Asha Rao', employeeCode: 'EMP-1' };
const bala = { id: 'e2', name: 'Bala Kumar', employeeCode: 'EMP-2' };
const input = (id: string, kind: PayInput['kind'], more: Partial<PayInput>): PayInput => ({ id, kind, component: null, amount: null, number: null, reason: 'Register', by: 'Meena Iyer', at: '2026-12-12T06:00:00.000Z', ...more });
const person = (employee: InputPerson['employee'], more: Partial<InputPerson> = {}): InputPerson => ({ employee, mayType: true, employedDays: 11, takes: ['UNPAID_DAYS'], withoutExtras: [], inputs: [], state: 'OPEN', ...more });
const run = (more: Partial<FullRun>): FullRun => ({
  id: 'l1', method: 'FULL', type: 'LEAVER', ownerOnly: false, periodYear: 2026, periodMonth: 12, status: 'DRAFT', actions: ['generate'], payDue: '2026-12-13', lastDay: '2026-12-11', people: [{ id: 'e1', name: 'Asha Rao' }], calculation: null, reviewedAt: null,
  grossTotal: '0.00', deductionsTotal: '0.00', netTotal: '0.00', employeeCount: 0, notCalculated: [], payGaps: [], ownerOnlyCount: 0, outOfDate: false, payslips: [], ...more,
});
const leaver = run({});
const extra = run({ id: 'x1', type: 'EXTRA', periodYear: 2027, periodMonth: 1, payDue: null, lastDay: null, people: [{ id: 'e1', name: 'Asha Rao' }, { id: 'e2', name: 'Bala Kumar' }] });
const monthly = run({ id: 'm1', type: 'MONTHLY', payDue: '2027-01-05', lastDay: null, people: undefined });
const listed = ({ id, type, ownerOnly, periodYear, periodMonth, status, netTotal, payDue, lastDay, people }: FullRun): ListedRun => ({ id, method: 'FULL', type, ownerOnly, periodYear, periodMonth, status, netTotal, payDue, lastDay, people });
const LEAVE: RunTyped['leave'] = { left: null, months: { from: '2026-09', to: '2026-11' }, before: { from: '2026-09', to: '2026-10' } };

let all: FullRun[];
let firstMonth: string | null;
let lastPays: object[] | null;
let typed: RunTyped[];
let months: string[];

const signIn = (role: string, permissions: string[] = [], more: object = {}) =>
  useAuthStore.setState({ initialized: true, accessToken: 'token', user: { id: 'u1', companyId: 'co-1', shopId: 's1', email: 'a@x.test', name: 'Someone', role, permissions, ...more } } as never);
const Address = () => { const { pathname, search } = useLocation(); return <output data-testid="address">{pathname + search}</output>; };
function open(path = '/hr/payroll') {
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter initialEntries={[path]}><Routes><Route path="/hr/payroll" element={<RunsPage />} /><Route path="/hr/payroll/runs/:month" element={<RunPage />} /><Route path="*" element={null} /></Routes><Address /></MemoryRouter>
    </QueryClientProvider>,
  );
}
type Queries = ReturnType<typeof within>;
const window_ = async (name: string) => within(await screen.findByRole('dialog', { name }));
const card = async (name: string) => within(await screen.findByRole('region', { name }));
const press = (inside: Queries, name: string) => fireEvent.click(inside.getByRole('button', { name }));
const type = (inside: Queries, label: string, value: string) => fireEvent.change(inside.getByLabelText(label), { target: { value } });
const address = () => screen.getByTestId('address').textContent;
const asked = (url: string) => api.get.mock.calls.filter(([called]) => called === url).map(([, config]) => config?.params);
const withoutKey = (body: Record<string, unknown>) => { const { key, ...rest } = body; expect(key).toEqual(expect.any(String)); return rest; };
async function pickFromMenu(name: string) {
  fireEvent.keyDown(await screen.findByRole('button', { name: 'Start another run' }), { key: 'Enter' });
  fireEvent.click(await screen.findByRole('menuitem', { name }));
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.useFakeTimers({ toFake: ['Date'], now: new Date('2027-01-25T06:00:00Z') });
  signIn('OWNER');
  all = [monthly, leaver, extra];
  firstMonth = '2026-11';
  lastPays = [{ id: 'e1', name: 'Asha Rao', lastDay: '2026-12-11', due: '2026-12-13', payOpen: true }];
  typed = [{ employeeId: 'e1', takes: ['LEAVE_DAYS', 'DAYS_WORKED', 'PAY_BEFORE', 'EARLIER_DAYS', 'EARLIER_PAY', 'NOTICE_PAY', 'GRATUITY'], inputs: [], leave: LEAVE }];
  months = ['2026-11', '2026-12'];
  api.get.mockImplementation(async (url: string, config?: { params?: Record<string, string> }) => {
    if (url === '/payroll/setup') return ok({ firstMonth });
    if (url === '/payroll/runs') return ok(all.filter((one) => config?.params?.types === 'ALL' || (one.type === 'MONTHLY' && !one.ownerOnly)).map(listed));
    if (url === '/hr-home') return ok({ lastPays });
    if (url === '/employees') return { data: { success: true, data: [asha, bala].map((one) => ({ ...one, status: 'ACTIVE', isActive: true })), meta: { hasMore: false } } };
    if (url === '/employees/e2') return ok({ ...bala, status: 'EXITED', isActive: true });
    if (url === '/payroll/inputs') return ok({ month: config!.params!.month, people: typed.map(({ employeeId }) => person(employeeId === 'e1' ? asha : bala)), ...(config!.params!.runId && { run: { months, people: typed } }) });
    const found = all.find(({ id }) => url === `/payroll/runs/${id}`);
    if (found) return ok(found);
    if (url.startsWith('/payroll/runs/')) throw refusal(404, 'NOT_FOUND', 'x');
    return ok([]);
  });
  api.post.mockImplementation(async (url: string, body: { kind?: PayInput['kind']; number?: string; amount?: string }) => {
    if (url === '/payroll/runs') return ok(leaver);
    return ok(input(`new-${api.post.mock.calls.length}`, body.kind!, { number: body.number ?? null, amount: body.amount ?? null }));
  });
  api.delete.mockResolvedValue(ok({ ok: true }));
});
afterEach(() => { vi.useRealTimers(); });

describe('the list of runs', () => {
  it('has leaver and extra runs with their people, and opens them by their id', async () => {
    signIn('STAFF', ['payroll:read', 'payroll:manage'], { isHr: true });
    open();
    const link = async (name: string) => (await screen.findByRole('link', { name })).getAttribute('href');
    expect(await link('Open Leaver run: Asha Rao')).toBe('/hr/payroll/runs/l1');
    expect(await link('Open Extra run, January 2027')).toBe('/hr/payroll/runs/x1');
    // A month in the address is always the monthly run.
    expect(await link('Open December 2026')).toBe('/hr/payroll/runs/2026-12');
    expect(screen.getByText('Asha Rao, Bala Kumar')).toBeInTheDocument();
  });

  it('starts no such run before the start of the new payroll, nor for somebody who only reads', async () => {
    firstMonth = null;
    open();
    expect(await screen.findByRole('button', { name: /^Start a run|^Open this run/ })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Start another run' })).not.toBeInTheDocument();
    cleanup();
    firstMonth = '2026-11';
    signIn('ACCOUNTANT', ['payroll:read']);
    open('/hr/payroll?leaver=e1');
    expect(await screen.findByText('You can read payroll, but not start a leaver run.')).toBeInTheDocument();
    await screen.findByRole('link', { name: 'Open Leaver run: Asha Rao' });
    expect(screen.queryByRole('button', { name: 'Start another run' })).not.toBeInTheDocument();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });
});

describe('starting a leaver run', () => {
  it('offers whose last pay is open with the due day, and opens the run', async () => {
    open();
    await pickFromMenu('Leaver run');
    const dialog = await window_('Leaver run');
    expect(await dialog.findByText('Last working day 11 December 2026. Due on Sunday 13 December 2026.')).toBeInTheDocument();
    press(dialog, 'Start the run');
    expect(await dialog.findByText('Choose the person who leaves.')).toBeInTheDocument();
    expect(api.post).not.toHaveBeenCalled();
    fireEvent.click(dialog.getByRole('radio', { name: /Asha Rao/ }));
    press(dialog, 'Start the run');
    await waitFor(() => expect(address()).toBe('/hr/payroll/runs/l1'));
    expect(api.post.mock.calls).toEqual([['/payroll/runs', { type: 'LEAVER', employeeIds: ['e1'], key: expect.any(String) }]]);
  });

  it('takes the person of the address, also one whose last pay is not in the list', async () => {
    open('/hr/payroll?leaver=e2');
    const dialog = await window_('Leaver run');
    await waitFor(() => expect(dialog.getByRole('combobox', { name: 'Person' })).toHaveValue('Bala Kumar · EMP-2'));
    press(dialog, 'Start the run');
    await waitFor(() => expect(api.post.mock.calls).toEqual([['/payroll/runs', { type: 'LEAVER', employeeIds: ['e2'], key: expect.any(String) }]]));
  });

  it('leads to the run that is there, and to the last day that is missing', async () => {
    open('/hr/payroll?leaver=e2');
    const dialog = await window_('Leaver run');
    await waitFor(() => expect(dialog.getByRole('combobox', { name: 'Person' })).toHaveValue('Bala Kumar · EMP-2'));
    api.post.mockRejectedValueOnce(refusal(409, 'DUPLICATE_RECORD', 'There is already a leaver run for Bala Kumar.', { id: 'l9' }));
    press(dialog, 'Start the run');
    expect(await dialog.findByText('There is already a leaver run for Bala Kumar.')).toBeInTheDocument();
    expect(dialog.getByRole('link', { name: 'Open that run' })).toHaveAttribute('href', '/hr/payroll/runs/l9');
    api.post.mockRejectedValueOnce(refusal(409, 'NO_LAST_DAY', 'Bala Kumar has no last working day.'));
    press(dialog, 'Start the run');
    expect(await dialog.findByRole('link', { name: 'Open the tab Job history' })).toHaveAttribute('href', '/hr/employees/e2?tab=job');
  });
});

describe('whom the window of a leaver run offers', () => {
  it('has also those whose pay is done, after the others, with what may still be open', async () => {
    lastPays = [{ id: 'e2', name: 'Bala Kumar', lastDay: '2026-12-31', due: '2027-01-02', payOpen: false }, ...lastPays!];
    open('/hr/payroll?leaver=choose');
    const dialog = await window_('Leaver run');
    expect(await dialog.findByText('Last working day 31 December 2026. Unused leave, notice pay or gratuity may still be open.')).toBeInTheDocument();
    expect(dialog.getAllByRole('radio').map((one) => one.closest('label')?.textContent)).toEqual([expect.stringMatching(/^Asha Rao/), expect.stringMatching(/^Bala Kumar/), expect.stringMatching(/^Somebody else/)]);
  });

  it('has only the list for somebody who may not see the employees', async () => {
    signIn('CUSTOM', ['payroll:read', 'payroll:manage']);
    open('/hr/payroll?leaver=choose');
    const dialog = await window_('Leaver run');
    expect(await dialog.findByRole('radio', { name: /Asha Rao/ })).toBeInTheDocument();
    expect(dialog.queryByRole('radio', { name: /Somebody else/ })).not.toBeInTheDocument();
    expect(dialog.queryByRole('combobox')).not.toBeInTheDocument();
    expect(dialog.getByText(/^You can choose only somebody of this list/)).toBeInTheDocument();
    press(dialog, 'Cancel');
    fireEvent.keyDown(screen.getByRole('button', { name: 'Start another run' }), { key: 'Enter' });
    expect((await screen.findAllByRole('menuitem')).map(({ textContent }) => textContent)).toEqual(['Leaver run']);
  });

  it('says that nobody is in the list only when it knows the list', async () => {
    signIn('CUSTOM', ['payroll:read', 'payroll:manage']);
    const answer = api.get.getMockImplementation()!;
    let home: () => Promise<unknown> = () => new Promise(() => undefined);
    api.get.mockImplementation((url: string, config?: object) => (url === '/hr-home' ? home() : answer(url, config)));
    open('/hr/payroll?leaver=choose');
    expect((await window_('Leaver run')).getByText('The list is loading.')).toBeInTheDocument();
    expect(screen.queryByText(/Nobody is in it now/)).not.toBeInTheDocument();
    cleanup();
    home = async () => { throw refusal(403, 'FORBIDDEN', 'No'); };
    open('/hr/payroll?leaver=choose');
    const dialog = await window_('Leaver run');
    expect(await dialog.findByText('The list could not be loaded.')).toBeInTheDocument();
    expect(dialog.queryByText(/Nobody is in it now/)).not.toBeInTheDocument();
    home = async () => ok({ lastPays: [] });
    press(dialog, 'Try again');
    expect(await dialog.findByText(/Nobody is in it now\.$/)).toBeInTheDocument();
    expect(dialog.queryByText('The list could not be loaded.')).not.toBeInTheDocument();
  });

  it('asks before it starts a run for somebody else while nobody knows what became of the last try', async () => {
    lastPays = [...lastPays!, { id: 'e2', name: 'Bala Kumar', lastDay: '2026-12-31', due: '2027-01-02', payOpen: true }];
    open('/hr/payroll?leaver=choose');
    const dialog = await window_('Leaver run');
    fireEvent.click(await dialog.findByRole('radio', { name: /Asha Rao/ }));
    api.post.mockRejectedValueOnce(new AxiosError('Network Error', 'ERR_NETWORK'));
    press(dialog, 'Start the run');
    await dialog.findByRole('alert');
    fireEvent.click(dialog.getByRole('radio', { name: /Bala Kumar/ }));
    press(dialog, 'Start the run');
    expect(await dialog.findByText('Start this run as well?')).toBeInTheDocument();
    expect(api.post).toHaveBeenCalledTimes(1);
    // The first one again is the same try, and needs no question.
    fireEvent.click(dialog.getByRole('radio', { name: /Asha Rao/ }));
    expect(dialog.queryByText('Start this run as well?')).not.toBeInTheDocument();
    press(dialog, 'Start the run');
    await waitFor(() => expect(api.post).toHaveBeenCalledTimes(2));
    expect(api.post.mock.calls[1]).toEqual(api.post.mock.calls[0]);
  });

  it('has no link to a run that this person may not see', async () => {
    open('/hr/payroll?leaver=e1');
    const dialog = await window_('Leaver run');
    await waitFor(() => expect(dialog.getByRole('radio', { name: /Asha Rao/ })).toBeChecked());
    api.post.mockRejectedValueOnce(refusal(409, 'DUPLICATE_RECORD', 'Ask the Owner.'));
    press(dialog, 'Start the run');
    expect(await dialog.findByText('Ask the Owner.')).toBeInTheDocument();
    expect(dialog.queryByRole('link')).not.toBeInTheDocument();
  });
});

describe('starting an extra run', () => {
  it('sends the same key again after a lost answer, and asks before it starts a run for other people', async () => {
    open();
    await pickFromMenu('Extra run');
    const dialog = await window_('Extra run');
    const add = async (name: RegExp) => { fireEvent.click(dialog.getByRole('combobox', { name: 'People' })); fireEvent.click(await screen.findByRole('option', { name })); };
    await add(/Asha Rao/);
    for (const count of [1, 2]) {
      api.post.mockRejectedValueOnce(new AxiosError('Network Error', 'ERR_NETWORK'));
      press(dialog, 'Start the run');
      await waitFor(() => expect(api.post).toHaveBeenCalledTimes(count));
      await waitFor(() => expect(dialog.getByRole('button', { name: 'Start the run' })).toBeEnabled());
    }
    expect(dialog.queryByText('Start this run as well?')).not.toBeInTheDocument();
    await add(/Bala Kumar/);
    press(dialog, 'Start the run');
    expect(await dialog.findByText('Start this run as well?')).toBeInTheDocument();
    expect(dialog.getByText('Your last try got no answer, so that run may be there already. Look in the list of runs first, or there can be two.')).toBeInTheDocument();
    expect(dialog.getByRole('button', { name: 'Start the run' })).toBeDisabled();
    expect(api.post).toHaveBeenCalledTimes(2);
    press(dialog, 'Start it as well');
    await waitFor(() => expect(api.post).toHaveBeenCalledTimes(3));
    const [lost, again, other] = api.post.mock.calls.map(([, body]) => body.key);
    expect(again).toBe(lost);
    expect(other).not.toBe(lost);
  });

  it('starts no other run before the list was read again', async () => {
    open();
    await pickFromMenu('Extra run');
    const dialog = await window_('Extra run');
    fireEvent.click(dialog.getByRole('combobox', { name: 'People' }));
    fireEvent.click(await screen.findByRole('option', { name: /Asha Rao/ }));
    const answer = api.get.getMockImplementation()!;
    api.post.mockImplementationOnce(async () => {
      api.get.mockImplementation(async (url: string, config?: object) => { if (url === '/payroll/runs') throw new AxiosError('Network Error', 'ERR_NETWORK'); return answer(url, config); });
      throw new AxiosError('Network Error', 'ERR_NETWORK');
    });
    press(dialog, 'Start the run');
    await dialog.findByRole('alert');
    press(dialog, 'Cancel');
    expect(await screen.findByText(/^Not up to date since/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Start another run' })).toBeDisabled();
    api.get.mockImplementation(answer);
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Start another run' })).toBeEnabled());
  });

  it('opens no window for an amount while what is typed is not the newest', async () => {
    open('/hr/payroll/runs/l1');
    press(await card('Last pay'), 'Type an amount for Asha Rao');
    const dialog = await window_('Add an earning or a deduction');
    type(dialog, 'Amount', '18000');
    type(dialog, 'Reason', 'One month');
    const answer = api.get.getMockImplementation()!;
    api.post.mockImplementationOnce(async () => {
      api.get.mockImplementation(async (url: string, config?: object) => { if (url === '/payroll/inputs') throw new AxiosError('Network Error', 'ERR_NETWORK'); return answer(url, config); });
      throw new AxiosError('Network Error', 'ERR_NETWORK');
    });
    press(dialog, 'Save');
    await dialog.findByRole('alert');
    press(dialog, 'Cancel');
    expect(await screen.findByText('The newest version of this list did not load')).toBeInTheDocument();
    expect((await card('Last pay')).getByRole('button', { name: 'Type an amount for Asha Rao' })).toBeDisabled();
    api.get.mockImplementation(answer);
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    await waitFor(async () => expect((await card('Last pay')).getByRole('button', { name: 'Type an amount for Asha Rao' })).toBeEnabled());
  });

  it('keeps the key of a lost start when the window stops the next press', async () => {
    open();
    await pickFromMenu('Extra run');
    const dialog = await window_('Extra run');
    const add = async () => { fireEvent.click(dialog.getByRole('combobox', { name: 'People' })); fireEvent.click(await screen.findByRole('option', { name: /Asha Rao/ })); };
    await add();
    api.post.mockRejectedValueOnce(new AxiosError('Network Error', 'ERR_NETWORK'));
    press(dialog, 'Start the run');
    await waitFor(() => expect(api.post).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(dialog.getByRole('button', { name: 'Start the run' })).toBeEnabled());
    fireEvent.click(dialog.getByRole('button', { name: /^Take out Asha Rao/ }));
    press(dialog, 'Start the run');
    expect(dialog.getByRole('combobox', { name: 'People' })).toHaveAccessibleDescription(/Choose at least one person\./);
    await add();
    press(dialog, 'Start the run');
    await waitFor(() => expect(api.post).toHaveBeenCalledTimes(2));
    const [lost, again] = api.post.mock.calls.map(([, body]) => body);
    expect(again).toEqual(lost);
  });

  it('is for a month since the start and the chosen people; only the Owner can have one for hidden pay', async () => {
    open();
    await pickFromMenu('Extra run');
    const dialog = await window_('Extra run');
    choose(dialog.getByLabelText('Month'), 'December 2026');
    // The list of months gives the focus back a moment later, and that would close the list of people.
    await waitFor(() => expect(dialog.getByLabelText('Month')).toHaveFocus());
    press(dialog, 'Start the run');
    expect(dialog.getByRole('combobox', { name: 'People' })).toHaveAccessibleDescription(/Choose at least one person\./);
    for (const name of [/Asha Rao/, /Bala Kumar/]) {
      fireEvent.click(dialog.getByRole('combobox', { name: 'People' }));
      fireEvent.click(await screen.findByRole('option', { name }));
    }
    fireEvent.click(dialog.getByRole('checkbox', { name: 'People whose pay is hidden' }));
    press(dialog, 'Start the run');
    await waitFor(() => expect(api.post.mock.calls).toEqual([['/payroll/runs', { type: 'EXTRA', periodYear: 2026, periodMonth: 12, employeeIds: ['e1', 'e2'], ownerOnly: true, key: expect.any(String) }]]));
    cleanup();
    signIn('STAFF', ['employee:read', 'payroll:read', 'payroll:manage'], { isHr: true });
    open();
    await pickFromMenu('Extra run');
    expect((await window_('Extra run')).queryByRole('checkbox')).not.toBeInTheDocument();
  });
});

describe('the page of a leaver run', () => {
  it('says whose it is and when it is due, and shows each month that it can pay', async () => {
    open('/hr/payroll/runs/l1');
    expect(await screen.findByRole('heading', { level: 1, name: 'Leaver run: Asha Rao' })).toBeInTheDocument();
    expect(screen.getByText('Last working day 11 December 2026. Due on Sunday 13 December 2026.')).toBeInTheDocument();
    expect(await screen.findByRole('table', { name: 'Typed for December 2026' })).toBeInTheDocument();
    choose(screen.getByLabelText('Month'), 'November 2026');
    expect(await screen.findByRole('table', { name: 'Typed for November 2026' })).toBeInTheDocument();
    expect(asked('/payroll/inputs')).toEqual(expect.arrayContaining([{ month: '2026-12', runId: 'l1' }, { month: '2026-11', runId: 'l1' }]));
    // Nobody is left out of such a run.
    fireEvent.click(screen.getByRole('button', { name: 'Asha Rao' }));
    expect((await window_('Asha Rao')).queryByRole('button', { name: 'Leave out of this run' })).not.toBeInTheDocument();
  });

  it('types the unused leave in one window, each number for this run alone', async () => {
    open('/hr/payroll/runs/l1');
    press(await card('Last pay'), 'Type the unused leave');
    const dialog = await window_('Unused leave');
    press(dialog, 'Save');
    expect(dialog.getByLabelText('Unused days of earned leave')).toHaveAccessibleDescription(/Type how many days are left\. 0 when none are\./);
    expect(dialog.queryByLabelText(/^Days worked/)).not.toBeInTheDocument();
    type(dialog, 'Unused days of earned leave', '5');
    type(dialog, 'Days worked, September to November 2026', '77');
    type(dialog, 'Pay of September to October 2026', '36000');
    type(dialog, 'Reason', 'Register');
    press(dialog, 'Save');
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith('Saved for Asha Rao', expect.anything()));
    const common = { employeeId: 'e1', month: '2026-12', runId: 'l1', replaces: null, reason: 'Register' };
    expect(api.post.mock.calls.map(([, body]) => withoutKey(body))).toEqual([{ ...common, kind: 'LEAVE_DAYS', number: '5' }, { ...common, kind: 'DAYS_WORKED', number: '77' }, { ...common, kind: 'PAY_BEFORE', amount: '36000' }]);
  });

  it('proposes the days of the leave here, takes no more, and asks nothing else for 0', async () => {
    typed[0].leave = { ...LEAVE!, left: '5' };
    open('/hr/payroll/runs/l1');
    press(await card('Last pay'), 'Type the unused leave');
    const dialog = await window_('Unused leave');
    expect(dialog.getByLabelText('Unused days of earned leave')).toHaveValue('5');
    type(dialog, 'Unused days of earned leave', '5.5');
    press(dialog, 'Save');
    expect(dialog.getByLabelText('Unused days of earned leave')).toHaveAccessibleDescription(/At most 5 days of earned leave are left\./);
    type(dialog, 'Unused days of earned leave', '0');
    expect(dialog.queryByLabelText(/^(Days worked|Pay of)/)).not.toBeInTheDocument();
    type(dialog, 'Reason', 'None left');
    press(dialog, 'Save');
    await waitFor(() => expect(api.post).toHaveBeenCalledTimes(1));
    expect(api.post.mock.lastCall![1]).toMatchObject({ kind: 'LEAVE_DAYS', number: '0' });
  });

  it('after a refusal says what is saved, and sends only the rest again, with the same key', async () => {
    typed[0].inputs = [input('d', 'LEAVE_DAYS', { number: '4' })];
    open('/hr/payroll/runs/l1');
    press(await card('Last pay'), 'Change the unused leave');
    const dialog = await window_('Unused leave');
    type(dialog, 'Unused days of earned leave', '5');
    type(dialog, 'Days worked, September to November 2026', '99');
    type(dialog, 'Pay of September to October 2026', '36000');
    type(dialog, 'Reason', 'Register');
    api.post.mockResolvedValueOnce(ok(input('d2', 'LEAVE_DAYS', { number: '5' })));
    api.post.mockRejectedValueOnce(refusal(400, 'BAD_REQUEST', 'Type 0.5 to 91 days, whole or half.', { field: 'number' }));
    press(dialog, 'Save');
    await waitFor(() => expect(dialog.getByLabelText('Days worked, September to November 2026')).toHaveAccessibleDescription(/Type 0\.5 to 91 days/));
    expect(dialog.getByText('Saved before that: Unused days of earned leave.')).toBeInTheDocument();
    expect(api.post.mock.calls[0][1]).toMatchObject({ kind: 'LEAVE_DAYS', replaces: 'd' });
    api.post.mockRejectedValueOnce(new Error('Network Error'));
    press(dialog, 'Save');
    await waitFor(() => expect(api.post).toHaveBeenCalledTimes(3));
    await waitFor(() => expect(dialog.getByRole('button', { name: 'Save' })).toBeEnabled());
    press(dialog, 'Save');
    await waitFor(() => expect(api.post).toHaveBeenCalledTimes(5));
    const bodies = api.post.mock.calls.map(([, body]) => body);
    expect(bodies.map(({ kind }) => kind)).toEqual(['LEAVE_DAYS', 'DAYS_WORKED', 'DAYS_WORKED', 'DAYS_WORKED', 'PAY_BEFORE']);
    expect(bodies[3].key).toBe(bodies[1].key);
  });

  it('asks for the last month with work when no day was worked in the months that count', async () => {
    open('/hr/payroll/runs/l1');
    press(await card('Last pay'), 'Type the unused leave');
    const dialog = await window_('Unused leave');
    type(dialog, 'Unused days of earned leave', '5');
    type(dialog, 'Days worked, September to November 2026', '0');
    expect(dialog.queryByLabelText('Pay of September to October 2026')).not.toBeInTheDocument();
    type(dialog, 'Days worked in the last month with work', '0');
    type(dialog, 'Pay of the last month with work', '18000');
    type(dialog, 'Reason', 'On leave since September, August counts');
    press(dialog, 'Save');
    expect(dialog.getByLabelText('Days worked in the last month with work')).toHaveAccessibleDescription(/Type a number of days, such as 25 or 25\.5\./);
    expect(api.post).not.toHaveBeenCalled();
    type(dialog, 'Days worked in the last month with work', '24');
    press(dialog, 'Save');
    await waitFor(() => expect(api.post).toHaveBeenCalledTimes(4));
    expect(api.post.mock.calls.map(([, { kind, number, amount }]) => [kind, number ?? amount])).toEqual([['LEAVE_DAYS', '5'], ['DAYS_WORKED', '0'], ['EARLIER_DAYS', '24'], ['EARLIER_PAY', '18000']]);
  });

  it('types notice pay and gratuity as amounts of this run, and takes one out', async () => {
    typed[0].inputs = [input('g', 'GRATUITY', { amount: '50000.00', reason: 'By the accountant' })];
    open('/hr/payroll/runs/l1');
    const lastPay = await card('Last pay');
    expect(lastPay.getByText('₹50,000')).toBeInTheDocument();
    press(lastPay, 'Type an amount for Asha Rao');
    const dialog = await window_('Add an earning or a deduction');
    expect(dialog.getAllByRole('radio')).toHaveLength(2);
    expect(dialog.getByLabelText('Reason')).toHaveAccessibleDescription(/Not for a notice that was not served: that is never taken from pay\./);
    type(dialog, 'Amount', '18000');
    type(dialog, 'Reason', 'One month');
    press(dialog, 'Save');
    await waitFor(() => expect(api.post).toHaveBeenCalled());
    expect(withoutKey(api.post.mock.lastCall![1])).toEqual({ employeeId: 'e1', month: '2026-12', runId: 'l1', kind: 'NOTICE_PAY', amount: '18000', reason: 'One month' });
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    press(await card('Last pay'), 'Take out Gratuity of Asha Rao');
    press(await window_('Take out Gratuity?'), 'Take out');
    await waitFor(() => expect(api.delete).toHaveBeenCalledWith('/payroll/inputs/g'));
  });

  it('shows that the pay is held in this run, and takes the hold out', async () => {
    typed[0].inputs = [input('h', 'HOLD', { reason: 'Keys not returned' })];
    open('/hr/payroll/runs/l1');
    const lastPay = await card('Last pay');
    expect(lastPay.getByText('The payslip is made as usual. The money waits until somebody releases it.')).toBeInTheDocument();
    expect(lastPay.getByText('Keys not returned')).toBeInTheDocument();
    press(lastPay, 'Take out Salary held of Asha Rao');
    press(await window_('Take out Salary held?'), 'Take out');
    await waitFor(() => expect(api.delete).toHaveBeenCalledWith('/payroll/inputs/h'));
  });

  it('does not wait for leave that an earlier leaver run has asked for, and still takes it', async () => {
    typed[0].leave = { ...LEAVE!, isAsked: false, left: '3' };
    open('/hr/payroll/runs/l1');
    const lastPay = await card('Last pay');
    expect(lastPay.getByText('Asked in an earlier leaver run')).toBeInTheDocument();
    expect(lastPay.getByRole('button', { name: 'Type the unused leave' })).toBeInTheDocument();
  });

  it('deletes the draft after asking once', async () => {
    open('/hr/payroll/runs/l1');
    fireEvent.click(await screen.findByRole('button', { name: 'Delete this draft' }));
    const dialog = await window_('Delete this draft?');
    expect(dialog.getByText('What was typed for this run goes with it. What is typed for a month stays. Nobody is paid by it.')).toBeInTheDocument();
    api.delete.mockRejectedValueOnce(refusal(409, 'RUN_NOT_DRAFT', 'Only a draft can be deleted.'));
    press(dialog, 'Delete');
    expect(await dialog.findByText('Only a draft can be deleted.')).toBeInTheDocument();
    press(dialog, 'Delete');
    await waitFor(() => expect(address()).toBe('/hr/payroll'));
    expect(api.delete).toHaveBeenLastCalledWith('/payroll/runs/l1');
  });

  it('is only read by the Accountant, and once it is past the draft', async () => {
    signIn('ACCOUNTANT', ['payroll:read']);
    all = [run({ status: 'REVIEW', actions: [] })];
    typed[0].inputs = [input('d', 'LEAVE_DAYS', { number: '5' })];
    open('/hr/payroll/runs/l1?part=Inputs');
    const lastPay = await card('Last pay');
    expect(lastPay.getByText('5')).toBeInTheDocument();
    expect(lastPay.getAllByText('Not typed yet')).toHaveLength(2);
    expect(lastPay.queryByRole('button')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Delete this draft' })).not.toBeInTheDocument();
  });
});

it('an extra run has a card for each person, without leave and without a due day', async () => {
  typed = [{ employeeId: 'e1', takes: ['EARNING', 'ARREARS_BY_HAND'], inputs: [], leave: null }, { employeeId: 'e2', takes: ['EARNING'], inputs: [], leave: null }];
  months = ['2027-01'];
  open('/hr/payroll/runs/x1');
  expect(await screen.findByRole('heading', { level: 1, name: 'Extra run, January 2027' })).toBeInTheDocument();
  expect((await card('Typed for Asha Rao')).getByText('Nothing is typed for this run.')).toBeInTheDocument();
  expect((await card('Typed for Bala Kumar')).getByRole('button', { name: 'Type an amount for Bala Kumar' })).toBeInTheDocument();
  expect(screen.queryByText(/[Dd]ue on/)).not.toBeInTheDocument();
  expect(screen.queryByLabelText('Month')).not.toBeInTheDocument();
});

it('an extra run types nothing for an open month, and says which run pays it', async () => {
  typed = [{ employeeId: 'e1', takes: ['EARNING'], inputs: [], leave: null }];
  months = [];
  open('/hr/payroll/runs/x1');
  await card('Typed for Asha Rao');
  expect(screen.getByText('The pay of an open month comes with its monthly run, and what is typed for that month too.')).toBeInTheDocument();
  expect(screen.queryByRole('table', { name: /^Typed for/ })).not.toBeInTheDocument();
  expect(screen.queryByRole('button', { name: /^Type in/ })).not.toBeInTheDocument();
});

it('a month in the address opens the monthly run, also beside a leaver run of the same month', async () => {
  all = [leaver, monthly];
  open('/hr/payroll/runs/2026-12');
  expect(await screen.findByRole('heading', { level: 1, name: 'December 2026' })).toBeInTheDocument();
});

it('leaver and extra runs stay in the list while the new payroll is switched off', async () => {
  signIn('STAFF', ['payroll:read', 'payroll:manage'], { isHr: true });
  const answer = api.get.getMockImplementation()!;
  api.get.mockImplementation(async (url: string, config?: object) => { if (url === '/payroll/setup') throw refusal(403, 'PAYROLL_OFF', 'Off'); return answer(url, config); });
  open();
  expect(await screen.findByRole('link', { name: 'Open Leaver run: Asha Rao' })).toBeInTheDocument();
  expect(screen.getByText('One monthly run for each month, and leaver and extra runs beside them. Newest first.')).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'Start another run' })).not.toBeInTheDocument();
});

describe('the own last pay of somebody who works for HR', () => {
  beforeEach(() => {
    signIn('STAFF', ['employee:read', 'payroll:read', 'payroll:manage'], { isHr: true });
    useHrDoor.setState({ access: { state: 'OPEN', codeUntil: null, twoStep: null, applies: true, can: { changePeople: true }, ownEmployeeId: 'e1' } } as never);
  });
  afterEach(() => { useHrDoor.setState({ access: null } as never); });

  it('is not offered, and its draft is not deleted by them', async () => {
    open('/hr/payroll?leaver=e1');
    const dialog = await window_('Leaver run');
    expect(dialog.getByText('This is your own last pay. Only the Owner can start this run.')).toBeInTheDocument();
    expect(dialog.getByRole('button', { name: 'Start the run' })).toBeDisabled();
    expect(dialog.queryByRole('radio', { name: /Asha Rao/ })).not.toBeInTheDocument();
    cleanup();
    open('/hr/payroll/runs/l1');
    await card('Last pay');
    expect(screen.queryByRole('button', { name: 'Delete this draft' })).not.toBeInTheDocument();
  });

  it('but the draft of an extra run with them among others is', async () => {
    open('/hr/payroll/runs/x1');
    expect(await screen.findByRole('button', { name: 'Delete this draft' })).toBeInTheDocument();
  });
});

it('the change history names the run and what was typed for it', () => {
  const said = (field: string, to: string) => changeText({ field, from: null, to }, 'RUN_MADE');
  expect([actionText('RUN_MADE'), said('type', 'LEAVER'), said('lastDay', '2026-12-11'), said('gratuity', '50000.00')]).toEqual(['Leaver or extra run started', 'Type: Leaver run', 'Last day: 11 Dec 2026', 'Gratuity: 50000.00']);
  expect(actionText('LEAVE_PAID_OUT')).toBe('Unused leave paid out');
});
