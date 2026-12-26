import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, renderHook, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { toast } from 'sonner';
import { useSetHrSetting, type HrSetting } from '@/hooks/use-hr-settings';
import type { LocalBodies, LocalBody, PaySetup } from '@/hooks/use-pay-setup';
import type { SalaryComponent, StructureLine } from '@/hooks/use-payroll';
import { useAuthStore } from '@/store/authStore';
import { choose, optionsOf } from '@/test/choose';
import { actionText, changeText } from '../../history/history-text';
import { HrApp } from '../../HrApp';

// The real hooks run against a fake API, so these tests see exactly what is sent.
const api = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn(), patch: vi.fn(), put: vi.fn(), delete: vi.fn(), defaults: { headers: { common: {} } } }));
vi.mock('@/api/client', () => ({ api }));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn() }, Toaster: () => null }));

const ok = (data: unknown) => ({ data: { success: true, data, meta: {} } });
const refusal = (status: number, code: string, message: string, details?: object) => ({ response: { status, data: { success: false, error: { code, message, details } } } });
const PAYROLL_OFF = refusal(403, 'PAYROLL_OFF', 'The new payroll is not switched on for your company yet.');

const part = (id: string, name: string, more: Partial<SalaryComponent> = {}): SalaryComponent => ({ id, code: id.toUpperCase(), name, type: 'EARNING', isStatutory: false, isActive: true, kind: null, wageGroup: null, ...more });

const TOWN = [0, 135, 315, 690, 1025, 1250];
const chennai: LocalBody = {
  id: 'p1', name: 'Chennai', kind: 'CHENNAI', startAmounts: [0, 180, 425, 930, 1025, 1250], cutMonths: [8, 1],
  confirmed: [{ from: '2026-10-01', amounts: [0, 180, 425, 930, 1025, 1200], document: 'Notice of the corporation', documentDate: '2026-10-05', by: 'Meena Iyer', at: '2026-10-06T05:00:00Z' }],
};
const place = (id: string, name: string, startAmounts: number[] | null = TOWN): LocalBody => ({ id, name, kind: 'TOWN', startAmounts, cutMonths: [8, 1], confirmed: [] });
const nothing = { id: null, value: null, text: 'Nobody has chosen yet', from: null, by: null, reason: null };
const daysFrom: HrSetting = { key: 'DAYS_FROM', version: 0, now: nothing, coming: [], earlier: [], whoMayChange: 'HR', problem: null };
const typed: HrSetting = { ...daysFrom, version: 1, now: { id: 'l1', value: 'TYPED', text: 'HR types them', from: '2026-10-01', by: 'Meena Iyer', reason: 'No attendance yet' } };
const READER = ['payroll:read'];
const HR = ['employee:read', 'employee:write', 'payroll:read', 'payroll:manage'];

let setup: PaySetup;
let bodies: LocalBodies;
let answers: Record<string, (params?: Record<string, string>) => unknown>;

const signIn = (role: string, permissions: string[] = []) =>
  useAuthStore.setState({ initialized: true, accessToken: 'token', user: { id: 'u1', companyId: 'co-1', shopId: 's1', email: 'a@x.test', name: 'Someone', role, permissions } } as never);

const Address = () => { const { pathname, search } = useLocation(); return <output data-testid="address">{pathname + search}</output>; };
function open(path: string, staleTime = 0) {
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false, staleTime } } })}>
      <MemoryRouter initialEntries={[path]}><Routes><Route path="/hr/*" element={<HrApp />} /></Routes><Address /></MemoryRouter>
    </QueryClientProvider>,
  );
}
const window_ = async () => within(await screen.findByRole('dialog'));
const press = (name: string | RegExp) => fireEvent.click(screen.getByRole('button', { name }));
const tabs = () => within(screen.getByRole('navigation', { name: 'Payroll' })).getAllByRole('link').map((link) => link.textContent);
async function openMenu(name: string, item: string) {
  const button = screen.getByRole('button', { name: `Actions for ${name}` });
  button.focus();
  fireEvent.keyDown(button, { key: 'Enter' });
  fireEvent.click(await screen.findByRole('menuitem', { name: item }));
  return window_();
}
/** What a table needs before it scrolls. At a screen of 1366 there are some 1,037 pixels. */
const widthOf = (name: string) => parseInt(screen.getByRole('table', { name }).style.minWidth, 10);
/** The pay parts can load after the form, so this waits for the entry in the open list. */
async function chooseComponent(name: RegExp) {
  fireEvent.keyDown(await screen.findByLabelText('Component'), { key: 'Enter' });
  fireEvent.click(await screen.findByRole('option', { name }));
}
const asked = (url: string) => api.get.mock.calls.filter(([called]) => called === url).length;

beforeEach(() => {
  vi.clearAllMocks();
  vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-25T06:00:00Z') });
  signIn('OWNER');
  setup = {
    version: 4, firstMonth: null, month: '2027-01', defaultShopId: null, pfRegistered: null, pfCode: null, pfSince: null, esiRegistered: null, esiCode: null, esiSince: null,
    endedPeople: null, missing: [], tellsCovers: true, warnings: [],
  };
  bodies = {
    version: 4, upTo: [21000, 30000, 45000, 60000, 75000], halfYears: ['2027-04-01', '2026-10-01'],
    places: [chennai], shops: [{ id: 's1', name: 'T. Nagar', people: 12, isActive: true, state: 'TN', localBodyId: 'p1' }, { id: 's2', name: 'Velachery', people: 3, isActive: true, state: null, localBodyId: null }],
  };
  answers = {
    '/payroll/local-bodies': () => bodies,
    '/hr-settings': () => [daysFrom],
    '/auth/hr-access': () => ({ applies: false, state: 'OPEN', codeUntil: null, lockMinutes: 30, can: { changePeople: true }, twoStep: null }),
    '/payroll/setup': (params) => ({ ...setup, month: setup.firstMonth ?? params?.month ?? setup.month }),
    '/payroll/setup/accounts': () => ({ inUse: false, startsOn: null, version: 0, rows: [], choices: {} }),
    '/payroll/runs': () => [],
    '/payroll/opening-totals': () => { throw refusal(404, 'NOT_FOUND', 'Cannot GET'); },
    '/payroll/components': () => [part('basic', 'Basic pay'), part('pf', 'Provident fund', { type: 'DEDUCTION', isStatutory: true })],
    '/payroll/employees/e1/structure': () => [],
    '/employees/e1': () => ({ id: 'e1', name: 'Asha Rao', employeeCode: 'EMP-1', isActive: true, payType: 'HOURLY', joiningDate: null }),
  };
  api.get.mockImplementation(async (url: string, config?: { params?: Record<string, string> }) => {
    if (url in answers) return ok(await answers[url](config?.params));
    throw new Error(`no answer for ${url}`);
  });
  for (const call of [api.post, api.patch, api.put, api.delete]) call.mockResolvedValue(ok({}));
});
afterEach(() => { vi.useRealTimers(); });

describe('while the new payroll is off, or nobody knows yet', () => {
  it.each([
    ['is switched off', () => { throw PAYROLL_OFF; }],
    ['is not known to an older server', () => { throw refusal(404, 'NOT_FOUND', 'Cannot GET /payroll/setup'); }],
    ['is not known, because the server has trouble', () => { throw refusal(500, 'INTERNAL', 'Server trouble'); }],
    ['is not known yet', () => new Promise(() => undefined)],
  ])('payroll is as before when it %s', async (_, answer) => {
    answers['/payroll/setup'] = answer;
    open('/hr/payroll/components');
    expect(await screen.findByRole('heading', { level: 1, name: 'Components' })).toBeInTheDocument();
    await screen.findByText('Provident fund');
    await waitFor(() => expect(asked('/payroll/setup')).toBeGreaterThan(0));
    expect(tabs()).toEqual(['Runs', 'Pay structures', 'Components']);
    expect(screen.getAllByRole('columnheader').map(({ textContent }) => textContent)).toEqual(['Code', 'Name', 'Type', 'Statutory', 'Status', 'Actions']);
    expect(screen.queryByRole('button', { name: /kind/ })).not.toBeInTheDocument();

    fireEvent.change(screen.getByLabelText('Code'), { target: { value: 'BONUS' } });
    fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'Festival bonus' } });
    fireEvent.click(screen.getByRole('checkbox', { name: /^Statutory/ }));
    press('Add component');
    await waitFor(() => expect(api.post).toHaveBeenCalledWith('/payroll/components', { code: 'BONUS', name: 'Festival bonus', type: 'EARNING', isStatutory: true }));
  });

  it('a deduction of somebody paid per hour is typed per hour', async () => {
    answers['/payroll/setup'] = () => { throw PAYROLL_OFF; };
    open('/hr/payroll/structures?employee=e1');
    await chooseComponent(/Provident fund/);
    expect(screen.getByLabelText('Amount per hour')).toBeInTheDocument();
    expect(screen.getByText('Paid per hour now, so an amount set here is per hour')).toBeInTheDocument();
  });

  it.each([['it is switched off', PAYROLL_OFF], ['an older server does not know it', refusal(404, 'NOT_FOUND', 'Cannot GET /payroll/setup')]])('Pay setup says that it is not switched on when %s', async (_, error) => {
    answers['/payroll/setup'] = () => { throw error; };
    open('/hr/payroll/setup');
    expect(await screen.findByText('The new payroll is not switched on')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Open payroll' })).toHaveAttribute('href', '/hr/payroll');
    expect(tabs()).toEqual(['Runs', 'Pay structures', 'Components']);
  });
});

describe('pay parts', () => {
  const openParts = async (...parts: SalaryComponent[]) => {
    if (parts.length) answers['/payroll/components'] = () => parts;
    open('/hr/payroll/components');
    await screen.findByRole('heading', { level: 1, name: 'Pay parts' });
  };

  it('show what each one is, and how it counts for PF and ESI', async () => {
    await openParts(
      part('basic', 'Basic pay', { kind: 'BASIC', wageGroup: 'FULL' }), part('hra', 'House rent', { kind: 'HOUSE_RENT', wageGroup: 'ALLOWANCE' }),
      part('fuel', 'Fuel bills', { kind: 'BILL_REFUND', wageGroup: 'NEVER' }), part('union', 'Union fee', { type: 'DEDUCTION', kind: 'UNION' }), part('extra', 'Special pay'),
    );
    expect(tabs()).toEqual(['Runs', 'Advances', 'PF, ESI and tax', 'Registers and dues', 'Reports', 'Pay parts', 'Pay setup']);
    expect(screen.getAllByRole('columnheader').map(({ textContent }) => textContent)).toEqual(['Code', 'Name', 'Type', 'Kind', 'Counts for PF and ESI', 'Typed as', 'Status', 'Actions']);
    const cells = (name: string) => within(screen.getAllByText(name)[0].closest('tr')!).getAllByRole('cell').slice(3, 5).map(({ textContent }) => textContent);
    expect(cells('Basic pay')).toEqual(['Basic pay', 'In full']);
    expect(cells('House rent')).toEqual(['House rent', 'Only what is above half of all pay']);
    expect(cells('Fuel bills')).toEqual(['Refund of bills', 'Never']);
    expect(cells('Union fee')).toEqual(['Union fee', '—']);
    expect(cells('Special pay')).toEqual(['Set the kind', '—']);
    expect(widthOf('Pay components')).toBeLessThanOrEqual(1030);
  });

  it('have a menu for everything that is changed, and a button while there is no kind', async () => {
    await openParts(part('hra', 'House rent', { kind: 'HOUSE_RENT', wageGroup: 'FULL' }), part('old', 'Old bonus', { isActive: false }));
    expect(screen.queryByRole('button', { name: 'Set the kind of House rent' })).not.toBeInTheDocument();
    const dialog = await openMenu('House rent', 'Change the kind');
    expect(dialog.getByLabelText('Kind')).toHaveTextContent('House rent');
    expect(dialog.getByLabelText('Counts for PF and ESI')).toHaveTextContent('In full');
    choose(dialog.getByLabelText('Counts for PF and ESI'), 'Only what is above half of all pay');
    api.patch.mockRejectedValueOnce(refusal(400, 'BAD_REQUEST', 'This kind cannot count for PF and ESI in that way.', { field: 'wageGroup' }));
    fireEvent.click(dialog.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(dialog.getByLabelText('Counts for PF and ESI')).toHaveAccessibleDescription('This kind cannot count for PF and ESI in that way.'));
    fireEvent.click(dialog.getByRole('button', { name: 'Cancel' }));
    fireEvent.click((await openMenu('House rent', 'Rename')).getByRole('button', { name: 'Cancel' }));

    const press_ = async (name: string, item: string) => { fireEvent.keyDown(screen.getByRole('button', { name: `Actions for ${name}` }), { key: 'Enter' }); fireEvent.click(await screen.findByRole('menuitem', { name: item })); };
    await press_('House rent', 'Archive');
    await waitFor(() => expect(api.patch).toHaveBeenLastCalledWith('/payroll/components/hra', { isActive: false }));
    await press_('Old bonus', 'Restore');
    await waitFor(() => expect(api.patch).toHaveBeenLastCalledWith('/payroll/components/old', { isActive: true }));
  });

  it('get a kind, and with it how it counts first', async () => {
    await openParts(part('extra', 'Special pay'));
    press('Set the kind of Special pay');
    const dialog = await window_();
    fireEvent.click(dialog.getByRole('button', { name: 'Save' }));
    expect(dialog.getByLabelText('Kind')).toHaveAccessibleDescription('Choose a kind.');
    expect(api.patch).not.toHaveBeenCalled();

    expect(optionsOf(dialog.getByLabelText('Kind'))).not.toContain('Union fee');
    choose(dialog.getByLabelText('Kind'), 'House rent');
    expect(dialog.getByLabelText('Counts for PF and ESI')).toHaveTextContent('Only what is above half of all pay');
    choose(dialog.getByLabelText('Counts for PF and ESI'), 'In full');
    // Another kind starts with its own value again.
    choose(dialog.getByLabelText('Kind'), 'Travel');
    fireEvent.click(dialog.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(api.patch).toHaveBeenCalledWith('/payroll/components/extra', { kind: 'TRAVEL', wageGroup: 'ALLOWANCE' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
  });

  it('have no choice where the law leaves none, and send no way of counting for a deduction', async () => {
    await openParts(part('basic', 'Basic pay'), part('pf', 'Provident fund', { type: 'DEDUCTION', isStatutory: true }));
    press('Set the kind of Basic pay');
    const dialog = await window_();
    choose(dialog.getByLabelText('Kind'), 'Basic pay');
    expect(dialog.queryByLabelText('Counts for PF and ESI')).not.toBeInTheDocument();
    expect(dialog.getByText('It counts for PF and ESI in full.')).toBeInTheDocument();
    fireEvent.click(dialog.getByRole('button', { name: 'Cancel' }));

    // It was marked as statutory before.
    press('Set the kind of Provident fund');
    const second = await window_();
    expect(second.getByLabelText('Kind')).toHaveTextContent('Old PF, ESI, tax or advance');
    api.patch.mockRejectedValueOnce(refusal(409, 'OLD_PART', 'Somebody still has "Provident fund" from January 2027 on.'));
    const before = asked('/payroll/components');
    fireEvent.click(second.getByRole('button', { name: 'Save' }));
    expect(await second.findByText(/^Somebody still has/)).toBeInTheDocument();
    // Somebody else may have changed it.
    await waitFor(() => expect(asked('/payroll/components')).toBeGreaterThan(before));
    expect(api.patch).toHaveBeenCalledWith('/payroll/components/pf', { kind: 'OLD_STATUTORY' });
  });

  it('are added with their kind, which goes when the type changes', async () => {
    await openParts();
    fireEvent.change(screen.getByLabelText('Code'), { target: { value: 'union' } });
    fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'Union fee' } });
    expect(screen.queryByRole('checkbox', { name: /Statutory/ })).not.toBeInTheDocument();
    choose(screen.getByLabelText('Kind'), 'House rent');
    choose(screen.getByLabelText('Type'), 'Deduction');
    press('Add pay part');
    expect(screen.getByLabelText('Kind')).toHaveAccessibleDescription('Choose a kind');
    expect(api.post).not.toHaveBeenCalled();
    choose(screen.getByLabelText('Kind'), 'Union fee');
    press('Add pay part');
    await waitFor(() => expect(api.post).toHaveBeenCalledWith('/payroll/components', { code: 'UNION', name: 'Union fee', type: 'DEDUCTION', kind: 'UNION' }));
  });

  it('can be a percentage of another earning that is an amount', async () => {
    const basic = part('basic', 'Basic pay', { kind: 'BASIC', wageGroup: 'FULL', calc: 'FIXED' });
    const travel = part('travel', 'Travel', { kind: 'TRAVEL', wageGroup: 'ALLOWANCE', calc: 'PERCENT', percentOfId: 'basic' });
    await openParts(basic, travel, part('rent', 'House rent', { kind: 'HOUSE_RENT', wageGroup: 'ALLOWANCE', calc: 'FIXED' }), part('old', 'Old pay', { calc: 'FIXED', isActive: false }), part('union', 'Union fee', { type: 'DEDUCTION', kind: 'UNION' }));
    expect(screen.getByRole('cell', { name: 'A percentage of Basic pay' }).closest('tr')).toHaveTextContent('Travel');
    const dialog = await openMenu('House rent', 'Change the kind');
    choose(dialog.getByLabelText('Typed as'), 'A percentage of another part');
    fireEvent.click(dialog.getByRole('button', { name: 'Save' }));
    expect(dialog.getByLabelText('Percentage of')).toHaveAccessibleDescription('Choose the other part.');
    expect(api.patch).not.toHaveBeenCalled();
    expect(optionsOf(dialog.getByLabelText('Percentage of'))).toEqual(['Basic pay']);
    choose(dialog.getByLabelText('Percentage of'), 'Basic pay');
    api.patch.mockRejectedValueOnce(refusal(400, 'BAD_REQUEST', 'Choose another earning that is an amount.', { field: 'percentOfId' }));
    fireEvent.click(dialog.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(dialog.getByLabelText('Percentage of')).toHaveAccessibleDescription('Choose another earning that is an amount.'));
    expect(api.patch).toHaveBeenCalledWith('/payroll/components/rent', { kind: 'HOUSE_RENT', wageGroup: 'ALLOWANCE', calc: 'PERCENT', percentOfId: 'basic' });
    fireEvent.click(dialog.getByRole('button', { name: 'Cancel' }));

    // Another part than before is sent.
    const other = await openMenu('Travel', 'Change the kind');
    choose(other.getByLabelText('Percentage of'), 'House rent');
    fireEvent.click(other.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(api.patch).toHaveBeenLastCalledWith('/payroll/components/travel', { kind: 'TRAVEL', wageGroup: 'ALLOWANCE', calc: 'PERCENT', percentOfId: 'rent' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());

    // Another change of a percentage leaves it as it is.
    const second = await openMenu('Travel', 'Change the kind');
    expect(second.getByLabelText('Percentage of')).toHaveTextContent('Basic pay');
    fireEvent.click(second.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(api.patch).toHaveBeenLastCalledWith('/payroll/components/travel', { kind: 'TRAVEL', wageGroup: 'ALLOWANCE' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());

    const third = await openMenu('Travel', 'Change the kind');
    choose(third.getByLabelText('Typed as'), 'An amount');
    fireEvent.click(third.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(api.patch).toHaveBeenLastCalledWith('/payroll/components/travel', { kind: 'TRAVEL', wageGroup: 'ALLOWANCE', calc: 'FIXED' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());

    expect((await openMenu('Union fee', 'Change the kind')).queryByLabelText('Typed as')).not.toBeInTheDocument();
  });

  it('that only the Owner can change for everybody say so, and take nothing', async () => {
    await openParts(part('travel', 'Travel', { kind: 'TRAVEL', wageGroup: 'ALLOWANCE', onlyOwner: true }), part('basic', 'Basic pay', { kind: 'BASIC', wageGroup: 'FULL', onlyOwner: true }));
    const travel = await openMenu('Travel', 'Change the kind');
    expect(travel.getByText(/So only the Owner can change its kind, how it is typed, whether unpaid days reduce it, and how it counts for PF, ESI and the taxes\./)).toBeInTheDocument();
    for (const label of ['Kind', 'Typed as', 'Reduced for unpaid days', 'Counts for PF and ESI']) expect(travel.queryByLabelText(label)).not.toBeInTheDocument();
    expect(travel.getByRole('button', { name: 'Save' })).toBeDisabled();
    fireEvent.click(travel.getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect((await openMenu('Basic pay', 'Change the kind')).getByRole('button', { name: 'Save' })).toBeDisabled();
  });

  describe('while changes of pay wait for the Owner', () => {
    const NOTE = 'Whatever waits for the Owner with this part ends. Ask for it again afterwards.';
    const approval = (value: string) => ({ ...daysFrom, key: 'PAYROLL_APPROVAL', now: { ...daysFrom.now, value } });
    const parts = () => openParts(
      part('basic', 'Basic pay', { kind: 'BASIC', wageGroup: 'FULL', calc: 'FIXED' }), part('other', 'Other pay', { kind: 'OTHER', wageGroup: 'FULL', calc: 'FIXED' }),
      part('travel', 'Travel', { kind: 'TRAVEL', wageGroup: 'ALLOWANCE', calc: 'PERCENT', percentOfId: 'basic' }),
    );

    it('a part that is typed in another way says what ends, and another kind does not', async () => {
      answers['/hr-settings'] = () => [daysFrom, approval('OWNER_ALL')];
      await parts();
      const dialog = await openMenu('Travel', 'Change the kind');
      choose(dialog.getByLabelText('Kind'), 'Bonus');
      expect(dialog.queryByText(NOTE)).not.toBeInTheDocument();
      choose(dialog.getByLabelText('Percentage of'), 'Other pay');
      expect(await dialog.findByText(NOTE)).toBeInTheDocument();
      choose(dialog.getByLabelText('Percentage of'), 'Basic pay');
      expect(dialog.queryByText(NOTE)).not.toBeInTheDocument();
      choose(dialog.getByLabelText('Typed as'), 'An amount');
      expect(dialog.getByText(NOTE)).toBeInTheDocument();
    });

    it('nothing is said where changes count at once', async () => {
      answers['/hr-settings'] = () => [daysFrom, approval('OWNER')];
      await parts();
      const dialog = await openMenu('Travel', 'Change the kind');
      choose(dialog.getByLabelText('Typed as'), 'An amount');
      await waitFor(() => expect(asked('/hr-settings')).toBeGreaterThan(0));
      expect(dialog.queryByText(NOTE)).not.toBeInTheDocument();
    });
  });

  it('say whether unpaid days reduce them, and send only a change of it', async () => {
    await openParts(
      part('basic', 'Basic pay', { kind: 'BASIC', wageGroup: 'FULL', reducedForUnpaid: true }), part('phone', 'Phone', { kind: 'OTHER', wageGroup: 'FULL', reducedForUnpaid: false }),
      part('union', 'Union fee', { type: 'DEDUCTION', kind: 'UNION', reducedForUnpaid: true }),
    );
    const cellOf = (name: string) => within(screen.getAllByText(name)[0].closest('tr')!).getAllByRole('cell')[3].textContent;
    expect(['Basic pay', 'Phone', 'Union fee'].map(cellOf)).toEqual(['Basic pay', 'Another earningNot reduced for unpaid days', 'Union fee']);
    const box = { name: 'Reduced for unpaid days' };
    const dialog = await openMenu('Phone', 'Change the kind');
    expect(dialog.getByRole('checkbox', box)).not.toBeChecked();
    fireEvent.click(dialog.getByRole('checkbox', box));
    fireEvent.click(dialog.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(api.patch).toHaveBeenLastCalledWith('/payroll/components/phone', { kind: 'OTHER', wageGroup: 'FULL', reducedForUnpaid: true }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect((await openMenu('Union fee', 'Change the kind')).queryByRole('checkbox', box)).not.toBeInTheDocument();
  });

  it('say how they count for the taxes: as the kind starts, and only another answer is sent', async () => {
    await openParts(part('travel', 'Travel', { kind: 'TRAVEL', wageGroup: 'ALLOWANCE', countsForPt: false, taxable: true }), part('union', 'Union fee', { type: 'DEDUCTION', kind: 'UNION', countsForPt: null, taxable: null }));
    const [pt, taxable] = [{ name: 'Counts for professional tax' }, { name: 'Counts as taxable pay' }];
    const dialog = await openMenu('Travel', 'Change the kind');
    expect([dialog.getByRole('checkbox', pt), dialog.getByRole('checkbox', taxable)].map((box) => (box as HTMLInputElement).checked)).toEqual([false, true]);
    fireEvent.click(dialog.getByRole('checkbox', taxable));
    fireEvent.click(dialog.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(api.patch).toHaveBeenLastCalledWith('/payroll/components/travel', { kind: 'TRAVEL', wageGroup: 'ALLOWANCE', taxable: false }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());

    const again = await openMenu('Travel', 'Change the kind');
    choose(again.getByLabelText('Kind'), 'Commission');
    expect(again.getByRole('checkbox', pt)).toBeChecked();
    choose(again.getByLabelText('Kind'), 'Bonus');
    expect(again.getByRole('checkbox', pt)).not.toBeChecked();
    fireEvent.click(again.getByRole('checkbox', pt));
    fireEvent.click(again.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(api.patch).toHaveBeenLastCalledWith('/payroll/components/travel', { kind: 'BONUS', wageGroup: 'ALLOWANCE', countsForPt: true }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect((await openMenu('Union fee', 'Change the kind')).queryByRole('checkbox', pt)).not.toBeInTheDocument();
  });

  it('say it already for the first part of a company', async () => {
    answers['/payroll/components'] = () => [];
    await openParts();
    choose(screen.getByLabelText('Kind'), 'Travel');
    expect(screen.getByRole('checkbox', { name: 'Counts for professional tax' })).toBeChecked();
  });

  it('are added with the answers of their kind about the taxes, or with others', async () => {
    await openParts(part('basic', 'Basic pay', { kind: 'BASIC', wageGroup: 'FULL', countsForPt: true, taxable: true }));
    fireEvent.change(screen.getByLabelText('Code'), { target: { value: 'BONUS' } });
    fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'Bonus' } });
    expect(screen.queryByRole('checkbox', { name: 'Counts as taxable pay' })).not.toBeInTheDocument();
    choose(screen.getByLabelText('Kind'), 'Bonus');
    expect(screen.getByRole('checkbox', { name: 'Counts for professional tax' })).not.toBeChecked();
    fireEvent.click(screen.getByRole('checkbox', { name: 'Counts as taxable pay' }));
    press('Add pay part');
    await waitFor(() => expect(api.post).toHaveBeenCalledWith('/payroll/components', { code: 'BONUS', name: 'Bonus', type: 'EARNING', kind: 'BONUS', taxable: false }));
  });

  it('are added so that unpaid days do not reduce them', async () => {
    await openParts();
    fireEvent.change(screen.getByLabelText('Code'), { target: { value: 'PHONE' } });
    fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'Phone' } });
    choose(screen.getByLabelText('Kind'), 'Another earning');
    const box = screen.getByRole('checkbox', { name: 'Reduced for unpaid days' });
    expect(box).toBeChecked();
    fireEvent.click(box);
    press('Add pay part');
    await waitFor(() => expect(api.post).toHaveBeenCalledWith('/payroll/components', { code: 'PHONE', name: 'Phone', type: 'EARNING', kind: 'OTHER', reducedForUnpaid: false }));
    // The next one starts as usual.
    await waitFor(() => expect(box).toBeChecked());
    choose(screen.getByLabelText('Type'), 'Deduction');
    expect(screen.queryByRole('checkbox', { name: 'Reduced for unpaid days' })).not.toBeInTheDocument();
  });

  it('are added as a percentage, with a refusal at its field', async () => {
    await openParts(part('basic', 'Basic pay', { kind: 'BASIC', wageGroup: 'FULL', calc: 'FIXED' }));
    fireEvent.change(screen.getByLabelText('Code'), { target: { value: 'HRA' } });
    fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'House rent' } });
    choose(screen.getByLabelText('Kind'), 'House rent');
    choose(screen.getByLabelText('Typed as'), 'A percentage of another part');
    press('Add pay part');
    expect(screen.getByLabelText('Percentage of')).toHaveAccessibleDescription('Choose the other part.');
    choose(screen.getByLabelText('Percentage of'), 'Basic pay');
    api.post.mockRejectedValueOnce(refusal(400, 'BAD_REQUEST', 'Basic pay is switched off. Switch it on first.', { field: 'percentOfId' }));
    press('Add pay part');
    await waitFor(() => expect(screen.getByLabelText('Percentage of')).toHaveAccessibleDescription('Basic pay is switched off. Switch it on first.'));
    expect(api.post).toHaveBeenCalledWith('/payroll/components', { code: 'HRA', name: 'House rent', type: 'EARNING', kind: 'HOUSE_RENT', calc: 'PERCENT', percentOfId: 'basic' });
    choose(screen.getByLabelText('Type'), 'Deduction');
    expect(screen.queryByLabelText('Typed as')).not.toBeInTheDocument();
  });

  it('cannot be changed by somebody who only reads', async () => {
    signIn('ACCOUNTANT', ['payroll:read']);
    await openParts(part('extra', 'Special pay'));
    expect(screen.getByText('Not set')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /kind|Actions|Add/ })).not.toBeInTheDocument();
  });
});

describe('pay structures', () => {
  const line: StructureLine = {
    id: 'l1', employeeId: 'e1', componentId: 'pf', amount: '1800', effectiveFrom: '2026-12-01T00:00:00.000Z', effectiveTo: '2026-12-31T00:00:00.000Z', payType: 'MONTHLY', state: 'CURRENT',
    component: { id: 'pf', code: 'PF', name: 'Provident fund', type: 'DEDUCTION', isStatutory: true },
  };
  async function set(component: RegExp, amount: string) {
    await chooseComponent(component);
    fireEvent.change(screen.getByLabelText('Amount per month'), { target: { value: amount } });
    fireEvent.change(screen.getByLabelText('From'), { target: { value: '2026-12-01' } });
    press('Set pay line');
  }

  it('say nothing of a next amount when an old deduction ends and nobody can tell why', async () => {
    answers['/payroll/setup'] = () => { throw PAYROLL_OFF; };
    answers['/employees/e1'] = () => ({ id: 'e1', name: 'Asha Rao', employeeCode: 'EMP-1', isActive: true, payType: 'MONTHLY', joiningDate: null });
    answers['/payroll/components'] = () => [part('pf', 'Provident fund', { type: 'DEDUCTION', kind: 'OLD_STATUTORY' })];
    api.post.mockResolvedValue(ok(line));
    open('/hr/payroll/structures?employee=e1');
    await set(/Provident fund/, '1800');
    await waitFor(() => expect(toast.success).toHaveBeenLastCalledWith('Provident fund set from 1 Dec 2026 to 31 Dec 2026', expect.anything()));
  });

  it('say how an amount counts when that is not what the form asked for', async () => {
    answers['/payroll/setup'] = () => { throw PAYROLL_OFF; };
    api.post.mockResolvedValue(ok({ ...line, effectiveTo: null }));
    open('/hr/payroll/structures?employee=e1');
    await chooseComponent(/Provident fund/);
    fireEvent.change(screen.getByLabelText('Amount per hour'), { target: { value: '5' } });
    fireEvent.change(screen.getByLabelText('From'), { target: { value: '2026-12-01' } });
    press('Set pay line');
    await waitFor(() => expect(toast.success).toHaveBeenLastCalledWith('Provident fund set per month from 1 Dec 2026', expect.anything()));
  });
});

describe('Pay setup', () => {
  const openSetup = async (search = '') => {
    open(`/hr/payroll/setup${search}`);
    expect(await screen.findByRole('heading', { level: 1, name: 'Pay setup' })).toBeInTheDocument();
    await screen.findByRole('table', { name: 'The place of each shop' });
  };
  const send = (dialog: Awaited<ReturnType<typeof window_>>, name: string) => fireEvent.click(dialog.getByRole('button', { name }));
  const isClosed = () => waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
  const row = (name: string) => within(screen.getAllByRole('row').find((one) => one.querySelector('td')?.textContent?.startsWith(name))!);

  it('shows everything and no button to somebody who only reads', async () => {
    signIn('ACCOUNTANT', READER);
    bodies.places.push(place('p2', 'Madurai'));
    const salaries = { row: 'SALARIES_AND_WAGES', name: 'Salaries and wages', group: 'COST', account: { id: 'a1', name: '5201 Salaries' }, isStart: true, canPost: true, mayChange: true };
    answers['/payroll/setup/accounts'] = () => ({ inUse: true, startsOn: '2027-01-10', version: 1, rows: [salaries], choices: {} });
    Object.assign(setup, { pfRegistered: true, pfCode: 'TNMAS0012345000', pfSince: '2024-04-01', esiRegistered: false, defaultShopId: 's1', warnings: ['9 people work here.'] });
    await openSetup();
    expect(screen.getByText('Registered since 1 Apr 2024, code TNMAS0012345000')).toBeInTheDocument();
    expect(screen.getByText('Not registered')).toBeInTheDocument();
    expect(screen.getByText('9 people work here.')).toBeInTheDocument();
    expect(screen.getByText('Basic pay and Provident fund have no kind yet.')).toBeInTheDocument();
    expect(row('Madurai').getByText('Not confirmed yet')).toBeInTheDocument();
    expect(await screen.findByText('Nobody has chosen yet')).toBeInTheDocument();
    expect(row('Chennai').getAllByRole('cell').slice(1).map(({ textContent }) => textContent)).toEqual(['1 Oct 2026', '₹0', '₹180', '₹425', '₹930', '₹1,025', '₹1,200', 'Notice of the corporation, 5 Oct 2026. Confirmed by Meena Iyer.']);
    expect(row('Velachery').getAllByText('Not set')).toHaveLength(2);
    expect(await screen.findByText('Only the Owner starts it.')).toBeInTheDocument();
    expect(await screen.findByText('5201 Salaries, start value')).toBeInTheDocument();
    expect(within(screen.getByRole('main')).queryAllByRole('button').map(({ textContent }) => textContent)).toEqual([]);
    // Settings and the Setup list are for people with another right.
    expect(screen.queryByRole('link', { name: /Settings|Setup list/ })).not.toBeInTheDocument();
  });

  describe('the start', () => {
    it('is about the month in the address: its list, its badge and the window', async () => {
      answers['/payroll/setup'] = (params) => ({ ...setup, month: params?.month ?? '2027-01', missing: params?.month === '2027-03' ? [] : [{ code: 'SHOP_PLACE', text: 'Velachery has no town or village yet.', link: null }] });
      await openSetup();
      expect(await screen.findByText('Velachery has no town or village yet.')).toBeInTheDocument();
      expect(screen.getByText('Still missing for January 2027:')).toBeInTheDocument();
      expect(screen.getByText('Missing')).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'Start the new payroll' })).not.toBeInTheDocument();
      const months = optionsOf(screen.getByLabelText('First month'));
      expect([months[0], months.at(-1)]).toEqual(['October 2026', 'December 2027']);

      choose(screen.getByLabelText('First month'), 'March 2027');
      expect(await screen.findByText('Done')).toBeInTheDocument();
      expect(screen.getByTestId('address')).toHaveTextContent('/hr/payroll/setup?month=2027-03');
      expect(screen.queryByText('Velachery has no town or village yet.')).not.toBeInTheDocument();
      press('Start the new payroll');
      const dialog = await window_();
      expect(screen.getByRole('dialog', { name: 'Start the new payroll in March 2027' })).toBeInTheDocument();
      send(dialog, 'Start');
      await waitFor(() => expect(api.post).toHaveBeenCalledWith('/payroll/start', { firstMonth: '2027-03', endOldDeductions: false, deleteDrafts: false, version: 4 }));
      await isClosed();
    });

    it.each(['2026-09', '2028-01', 'soon'])('takes no notice of %s in the address', async (month) => {
      await openSetup(`?month=${month}`);
      expect(await screen.findByLabelText('First month')).toHaveTextContent('January 2027');
      expect(api.get.mock.calls.filter(([url]) => url === '/payroll/setup').every(([, config]) => !config?.params)).toBe(true);
    });

    it('lists what stops it, and deletes drafts and ends old deductions only after a tick', async () => {
      const open_ = [
        { code: 'DRAFT_EXISTS', text: 'There is a draft for January 2027. The start deletes it, with everything typed into it.', link: '/hr/payroll/runs/2027-01' },
        { code: 'OLD_DEDUCTIONS', text: '12 people still have a typed PF, ESI, tax or advance deduction from 1 January 2027 on. It would be taken twice.', link: null },
        { code: 'PART_NOT_SET', text: 'HRA has no kind yet.', link: '/hr/payroll/components' },
      ];
      const notReady = (...open: object[]) => refusal(409, 'NOT_READY', 'The new payroll cannot start in January 2027 yet.', { open });
      await openSetup();
      fireEvent.click(await screen.findByRole('button', { name: 'Start the new payroll' }));
      const dialog = await window_();
      expect(dialog.queryByRole('checkbox')).not.toBeInTheDocument();
      // Somebody saves something meanwhile. The window goes on with the version it was opened with.
      api.post.mockImplementationOnce(async () => { setup.version = 5; throw notReady(...open_); });
      send(dialog, 'Start');
      expect(await dialog.findByText('The new payroll cannot start in January 2027 yet.')).toBeInTheDocument();
      expect(dialog.getByRole('link', { name: 'HRA has no kind yet.' })).toHaveAttribute('href', '/hr/payroll/components');
      expect(dialog.getByText(/^12 people still have/)).toBeInTheDocument();

      fireEvent.click(dialog.getByRole('checkbox', { name: 'End the old deductions on 31 Dec 2026' }));
      api.post.mockRejectedValueOnce(notReady(open_[0]));
      send(dialog, 'Start');
      await waitFor(() => expect(api.post).toHaveBeenLastCalledWith('/payroll/start', { firstMonth: '2027-01', endOldDeductions: true, deleteDrafts: false, version: 4 }));
      await waitFor(() => expect(dialog.queryByText(/^12 people still have/)).not.toBeInTheDocument());
      // What was agreed to stays in sight, and can be taken back.
      expect(dialog.getByRole('checkbox', { name: /^End the old deductions/ })).toBeChecked();
      fireEvent.click(await dialog.findByRole('checkbox', { name: 'Delete the drafts for January 2027 and later, with everything typed into them' }));
      send(dialog, 'Start');
      await waitFor(() => expect(api.post).toHaveBeenLastCalledWith('/payroll/start', { firstMonth: '2027-01', endOldDeductions: true, deleteDrafts: true, version: 4 }));
      await isClosed();
    });

    it.each([['before the start', null], ['after it', '2027-01']])('says neither "Done" nor "ready" to somebody who is not told who is undecided, %s', async (_, firstMonth) => {
      signIn('STAFF', HR);
      Object.assign(setup, { firstMonth, tellsCovers: false });
      await openSetup();
      expect(await screen.findByText('Nothing else is missing here. The Owner sees whether PF and ESI are decided for everybody.')).toBeInTheDocument();
      expect(screen.queryByText('Done')).not.toBeInTheDocument();
      expect(screen.queryByText(/are ready for/)).not.toBeInTheDocument();
    });

    it('is there for the Owner with an older server too, which does not say whom it leaves out', async () => {
      const { tellsCovers: _tellsCovers, ...older } = setup;
      setup = older;
      await openSetup();
      expect(await screen.findByRole('button', { name: 'Start the new payroll' })).toBeInTheDocument();
      expect(screen.getByText('Done')).toBeInTheDocument();
    });

    it('is for the Owner alone, and HR is told so', async () => {
      signIn('STAFF', HR);
      await openSetup();
      expect(await screen.findByText('Only the Owner starts it.')).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: /start/i })).not.toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Add a place' })).toBeInTheDocument();
    });

    it('says from when on the new payroll makes the runs, what is missing since, and no other month to choose', async () => {
      Object.assign(setup, { firstMonth: '2027-01', endedPeople: 12, missing: [{ code: 'SHOP_PLACE', text: 'Velachery has no town or village yet.', link: null }] });
      await openSetup('?month=2027-03');
      expect(await screen.findByText('The new payroll makes the runs from January 2027 on. Months before it stay as they are.')).toBeInTheDocument();
      expect(screen.getByText('Still missing for January 2027:')).toBeInTheDocument();
      expect(screen.queryByLabelText('First month')).not.toBeInTheDocument();
      expect(api.get.mock.calls.filter(([url]) => url === '/payroll/setup').every(([, config]) => !config?.params)).toBe(true);
      expect(screen.queryByRole('button', { name: 'Start the new payroll' })).not.toBeInTheDocument();
    });

    it.each([[true, 'with'], [false, 'without']])('is taken back (%s: %s the old deductions)', async (bringBack) => {
      Object.assign(setup, { firstMonth: '2027-01', endedPeople: 12 });
      await openSetup();
      fireEvent.click(await screen.findByRole('button', { name: 'Take the start back' }));
      const dialog = await window_();
      expect(dialog.getByText('Payroll then makes the runs from January 2027 on as it did before. Drafts of the new payroll go, with everything typed for their months.')).toBeInTheDocument();
      const box = dialog.getByRole('checkbox', { name: 'Bring back the old deductions of 12 people from January 2027 on' });
      expect(box).toBeChecked();
      expect(dialog.queryByText(/^12 people then stay without/)).not.toBeInTheDocument();
      if (!bringBack) {
        fireEvent.click(box);
        expect(dialog.getByText(/^12 people then stay without/)).toBeInTheDocument();
      }
      send(dialog, 'Take the start back');
      await waitFor(() => expect(api.delete).toHaveBeenCalledWith('/payroll/start', { params: { bringBack, version: 4 } }));
      await isClosed();
    });

    it('can be taken back without the old deductions also when they count for nobody', async () => {
      Object.assign(setup, { firstMonth: '2027-01', endedPeople: 0 });
      await openSetup();
      fireEvent.click(await screen.findByRole('button', { name: 'Take the start back' }));
      const dialog = await window_();
      api.delete.mockRejectedValueOnce(refusal(409, 'PART_SWITCHED_OFF', 'PF is switched off. Switch it on first, or take the start back without the old deductions.'));
      send(dialog, 'Take the start back');
      expect(await dialog.findByText(/^PF is switched off/)).toBeInTheDocument();
      fireEvent.click(dialog.getByRole('checkbox', { name: 'Bring back the old deductions' }));
      send(dialog, 'Take the start back');
      await waitFor(() => expect(api.delete).toHaveBeenLastCalledWith('/payroll/start', { params: { bringBack: false, version: 4 } }));
    });
  });

  it('names who has a percentage in their pay before the start is taken back, each with a way there', async () => {
    Object.assign(setup, { firstMonth: '2027-01', endedPeople: 0 });
    await openSetup();
    fireEvent.click(await screen.findByRole('button', { name: 'Take the start back' }));
    const dialog = await window_();
    api.delete.mockRejectedValueOnce(refusal(409, 'PERCENT_LINES', 'Asha Rao and Bala Kumar have a percentage in their pay. Take these lines out first.', { people: [{ id: 'e1', name: 'Asha Rao' }, { id: 'e2', name: 'Bala Kumar' }] }));
    send(dialog, 'Take the start back');
    expect(await dialog.findByText(/^Asha Rao and Bala Kumar have/)).toBeInTheDocument();
    expect(dialog.getByRole('link', { name: 'Asha Rao' })).toHaveAttribute('href', '/hr/employees/e1?tab=salary');
    expect(dialog.getByRole('link', { name: 'Bala Kumar' })).toHaveAttribute('href', '/hr/employees/e2?tab=salary');
  });

  it('says who was faster, saves nothing over it, and has the new version when the window opens again', async () => {
    await openSetup();
    press('Change PF, ESI and default shop');
    const dialog = await window_();
    api.patch.mockImplementationOnce(async () => { setup.version = 5; throw refusal(409, 'CHANGED_MEANWHILE', 'Meena changed this after you opened the page. Reload it.', { by: 'Meena', at: '2026-12-24T05:12:00Z' }); });
    send(dialog, 'Save');
    expect(await dialog.findByText(/^Meena changed this/)).toBeInTheDocument();
    expect(dialog.getByRole('button', { name: 'Save' })).toBeDisabled();
    send(dialog, 'Cancel');
    press('Change PF, ESI and default shop');
    send(await window_(), 'Save');
    await waitFor(() => expect(api.patch).toHaveBeenLastCalledWith('/payroll/setup', expect.objectContaining({ version: 5 })));
  });

  it('keeps the page and the open window when loading again fails', async () => {
    await openSetup();
    press('Change PF, ESI and default shop');
    const dialog = await window_();
    const fails = () => { throw refusal(500, 'INTERNAL', 'Server trouble'); };
    api.patch.mockImplementationOnce(async () => { Object.assign(answers, { '/payroll/setup': fails, '/payroll/local-bodies': fails }); throw refusal(500, 'INTERNAL', 'Not saved'); });
    send(dialog, 'Save');
    expect(await dialog.findByText('Not saved')).toBeInTheDocument();
    expect(screen.queryByText('This did not load')).not.toBeInTheDocument();
    expect(screen.getByRole('dialog', { name: 'PF, ESI and default shop' })).toBeInTheDocument();
  });

  it('reads the change history again after a change', async () => {
    answers['/hr-history'] = () => [];
    open('/hr/history', 60_000);
    await screen.findByText('No changes found');
    const go = (name: string) => fireEvent.click(screen.getAllByRole('link', { name })[0]);
    go('Payroll');
    fireEvent.click(await screen.findByRole('link', { name: 'Pay setup' }));
    await screen.findByRole('table', { name: 'The place of each shop' });
    send(await openMenu('Chennai', 'Remove'), 'Remove');
    await isClosed();
    expect(asked('/hr-history')).toBe(1);
    go('Change history');
    await waitFor(() => expect(asked('/hr-history')).toBe(2));
  });

  it('closes a window only once the next one would have the new version', async () => {
    await openSetup();
    press('Add a place');
    const dialog = await window_();
    fireEvent.click(dialog.getByRole('radio', { name: /^Village/ }));
    fireEvent.change(dialog.getByLabelText('Name'), { target: { value: ' Kovalam ' } });
    let answer = (_: LocalBodies) => {};
    answers['/payroll/local-bodies'] = () => new Promise((resolve) => { answer = resolve; });
    send(dialog, 'Add');
    await waitFor(() => expect(api.post).toHaveBeenCalledWith('/payroll/local-bodies', { kind: 'VILLAGE', name: 'Kovalam', version: 4 }));
    await waitFor(() => expect(asked('/payroll/local-bodies')).toBe(2));
    expect(screen.getByRole('dialog')).toBeInTheDocument();
    answer({ ...bodies, version: 5, places: [...bodies.places, place('p2', 'Kovalam')] });
    await isClosed();
    const next = await openMenu('Kovalam', 'Remove');
    send(next, 'Remove');
    await waitFor(() => expect(api.delete).toHaveBeenCalledWith('/payroll/local-bodies/p2', { params: { version: 5 } }));
  });

  describe('PF, ESI and the default shop', () => {
    const change = async () => { await openSetup(); press('Change PF, ESI and default shop'); return window_(); };

    it('sends the code and the day only with a registration, and what nobody has said as such', async () => {
      const dialog = await change();
      choose(dialog.getByLabelText('Registered for PF'), 'Yes');
      send(dialog, 'Save');
      expect(dialog.getByLabelText('PF code')).toHaveAccessibleDescription('Enter the code.');
      expect(dialog.getByLabelText('Registered for PF since')).toHaveAccessibleDescription('Choose the day.');
      expect(api.patch).not.toHaveBeenCalled();
      fireEvent.change(dialog.getByLabelText('PF code'), { target: { value: ' TNMAS0012345000 ' } });
      fireEvent.change(dialog.getByLabelText('Registered for PF since'), { target: { value: '2024-04-01' } });
      choose(dialog.getByLabelText('Default shop'), 'Velachery');
      send(dialog, 'Save');
      await waitFor(() => expect(api.patch).toHaveBeenCalledWith('/payroll/setup', {
        defaultShopId: 's2', pfRegistered: true, pfCode: 'TNMAS0012345000', pfSince: '2024-04-01', esiRegistered: null, esiCode: null, esiSince: null, version: 4,
      }));
    });

    it('takes the code away with the registration, and says at the field when that is refused', async () => {
      Object.assign(setup, { firstMonth: '2027-01', pfRegistered: true, pfCode: 'TN1', pfSince: '2024-04-01', esiRegistered: false, defaultShopId: 's1' });
      const dialog = await change();
      choose(dialog.getByLabelText('Registered for PF'), 'No');
      expect(dialog.queryByLabelText('PF code')).not.toBeInTheDocument();
      api.patch.mockRejectedValueOnce(refusal(409, 'STAYS_REGISTERED', 'The company stays registered for PF, also with fewer people.', { field: 'pfRegistered' }));
      send(dialog, 'Save');
      await waitFor(() => expect(dialog.getByLabelText('Registered for PF')).toHaveAccessibleDescription('The company stays registered for PF, also with fewer people.'));
      expect(api.patch).toHaveBeenCalledWith('/payroll/setup', { defaultShopId: 's1', pfRegistered: false, pfCode: null, pfSince: null, esiRegistered: false, esiCode: null, esiSince: null, version: 4 });
    });

    it('offers the active shops and the one that is chosen now, and suggests the only one', async () => {
      bodies.shops = [bodies.shops[0], { ...bodies.shops[1], isActive: false }];
      const dialog = await change();
      expect(dialog.getByLabelText('Default shop')).toHaveTextContent('T. Nagar');
      expect(optionsOf(dialog.getByLabelText('Default shop'))).toEqual(['T. Nagar']);
      api.patch.mockImplementationOnce(async () => { setup.version = 5; throw refusal(400, 'BAD_REQUEST', 'Choose a shop that is in use.', { field: 'defaultShopId' }); });
      send(dialog, 'Save');
      await waitFor(() => expect(dialog.getByLabelText('Default shop')).toHaveAccessibleDescription('Choose a shop that is in use.'));
      send(dialog, 'Save');
      // Still the version that the window was opened with.
      await waitFor(() => expect(api.patch).toHaveBeenCalledTimes(2));
      expect(api.patch).toHaveBeenLastCalledWith('/payroll/setup', expect.objectContaining({ defaultShopId: 's1', version: 4 }));
    });

    it('goes on offering a shop that was switched off while it is the default one', async () => {
      setup.defaultShopId = 's2';
      bodies.shops[1].isActive = false;
      expect(optionsOf((await change()).getByLabelText('Default shop'))).toEqual(['T. Nagar', 'Velachery']);
    });

    it('takes no half-typed day and no year with two digits, for ESI as for PF', async () => {
      const dialog = await change();
      for (const what of ['PF', 'ESI']) {
        choose(dialog.getByLabelText(`Registered for ${what}`), 'Yes');
        fireEvent.change(dialog.getByLabelText(`${what} code`), { target: { value: 'X1' } });
      }
      Object.defineProperty(dialog.getByLabelText('Registered for PF since'), 'validity', { configurable: true, value: { badInput: true } });
      fireEvent.change(dialog.getByLabelText('Registered for ESI since'), { target: { value: '0024-04-01' } });
      send(dialog, 'Save');
      expect(dialog.getByLabelText('Registered for PF since')).toHaveAccessibleDescription('Finish the date or clear it');
      expect(dialog.getByLabelText('Registered for ESI since')).toHaveAccessibleDescription('Type the year with four digits, 1900 or later');
      expect(api.patch).not.toHaveBeenCalled();
    });
  });

  it('says when every active pay part has a kind', async () => {
    answers['/payroll/components'] = () => [part('basic', 'Basic pay', { kind: 'BASIC', wageGroup: 'FULL' }), part('old', 'Old bonus', { isActive: false })];
    await openSetup();
    expect(await screen.findByText('Every active pay part has a kind.')).toBeInTheDocument();
  });

  describe('where the days come from', () => {
    it('is confirmed for every month the new payroll can start with', async () => {
      await openSetup();
      fireEvent.click(await screen.findByRole('button', { name: 'Choose where they come from' }));
      const dialog = await window_();
      expect(dialog.getByText(/^HR types the unpaid days and hours/)).toBeInTheDocument();
      fireEvent.change(dialog.getByLabelText('Reason'), { target: { value: 'No attendance yet' } });
      const before = asked('/payroll/setup');
      send(dialog, 'Save');
      await waitFor(() => expect(api.post).toHaveBeenCalledWith('/hr-settings/DAYS_FROM', { value: 'TYPED', from: '2026-10-01', reason: 'No attendance yet', version: 0 }));
      await waitFor(() => expect(asked('/payroll/setup')).toBeGreaterThan(before));
    });

    it('has nothing more to choose after that', async () => {
      answers['/hr-settings'] = () => [typed];
      await openSetup();
      expect(await screen.findByText('HR types them')).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: /^Choose where/ })).not.toBeInTheDocument();
    });

    it('can come from attendance, where the server knows it, and then a day has a worth', async () => {
      const oneDay: HrSetting = { ...daysFrom, key: 'ONE_DAY_PAY', now: { ...nothing, value: 'MONTH_DAYS', text: 'The pay divided by all days of the month' } };
      answers['/hr-settings'] = () => [typed, oneDay];
      await openSetup();
      fireEvent.click(await screen.findByRole('button', { name: 'Choose where they come from' }));
      expect(screen.queryByRole('heading', { name: 'Pay of one day' })).not.toBeInTheDocument();
      const dialog = await window_();
      choose(dialog.getByLabelText('From the salary of'), 'January 2027');
      fireEvent.change(dialog.getByLabelText('Reason'), { target: { value: 'Everybody checks in' } });
      send(dialog, 'Save');
      await waitFor(() => expect(api.post).toHaveBeenCalledWith('/hr-settings/DAYS_FROM', { value: 'ATTENDANCE', from: '2027-01-01', reason: 'Everybody checks in', version: 1 }));
    });

    it('shows what a day is worth once the days come from attendance', async () => {
      const line = (key: HrSetting['key'], value: unknown, text: string): HrSetting => ({ ...daysFrom, key, now: { ...nothing, value, text } });
      answers['/hr-settings'] = () => [line('DAYS_FROM', 'ATTENDANCE', 'From attendance'), line('ONE_DAY_PAY', 'MONTH_DAYS', 'By all days'), line('CUT_LATE', false, 'Paid')];
      await openSetup();
      expect(await screen.findByRole('heading', { name: 'Pay of one day' })).toBeInTheDocument();
      expect(screen.getByRole('heading', { name: 'Late and early minutes' })).toBeInTheDocument();
    });

    it('has the day on which salaries are due beside it, which counts from the salary of a month on', async () => {
      const day: HrSetting = { ...daysFrom, key: 'PAY_DAY', version: 3, now: { ...nothing, value: 5, text: 'The 5th of the month after' } };
      answers['/hr-settings'] = () => [typed, day];
      await openSetup();
      const card = within((await screen.findByRole('heading', { name: 'Pay day' })).closest('section')!);
      expect(card.getByText('The 5th of the month after')).toBeInTheDocument();
      expect(card.getByText(/A Sunday or a holiday of the default shop: the working day before\.$/)).toBeInTheDocument();
      fireEvent.click(card.getByRole('button', { name: 'Change the day' }));
      const dialog = await window_();
      expect(optionsOf(dialog.getByLabelText('Salaries are due on'))).toEqual(['The 1st', 'The 2nd', 'The 3rd', 'The 4th', 'The 5th']);
      choose(dialog.getByLabelText('Salaries are due on'), 'The 4th');
      choose(dialog.getByLabelText('From the salary of'), 'January 2027');
      fireEvent.change(dialog.getByLabelText('Reason'), { target: { value: 'Agreed with the staff' } });
      api.post.mockRejectedValueOnce(refusal(400, 'INVALID', 'Choose a month from March 2027 to December 2027.', { field: 'from' }));
      send(dialog, 'Save');
      await waitFor(() => expect(api.post).toHaveBeenCalledWith('/hr-settings/PAY_DAY', { value: 4, from: '2027-01-01', reason: 'Agreed with the staff', version: 3 }));
      expect(await dialog.findByText('Choose a month from March 2027 to December 2027.')).toBeInTheDocument();
    });

    it('reads the runs again after another pay day, because they say when salaries are due', async () => {
      const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
      const invalidate = vi.spyOn(client, 'invalidateQueries');
      const { result } = renderHook(() => useSetHrSetting(), { wrapper: ({ children }) => <QueryClientProvider client={client}>{children}</QueryClientProvider> });
      await result.current.mutateAsync({ key: 'PAY_DAY', value: 4, from: '2027-01-01', reason: 'x', version: 3 });
      expect(invalidate).toHaveBeenCalledWith({ queryKey: ['payroll', 'runs'] });
    });

    it('does not stand among the settings of the company', async () => {
      answers['/hr-settings'] = () => [{ ...typed, key: 'HR_CONTACT', now: { ...nothing, text: 'The Owner' } }, typed];
      open('/hr/settings/company');
      expect(await screen.findByText('The Owner')).toBeInTheDocument();
      expect(screen.queryByText('HR types them')).not.toBeInTheDocument();
    });
  });

  describe('professional tax', () => {
    const amounts = (dialog: Awaited<ReturnType<typeof window_>>) => dialog.getAllByRole('spinbutton').map((box) => (box as HTMLInputElement).value);

    it('starts with the amounts of the law, for the half-year of the month on the page', async () => {
      bodies.places = [place('p2', 'Madurai')];
      await openSetup();
      expect(widthOf('Professional tax of each place')).toBeLessThanOrEqual(1030);
      press('Confirm the amounts of Madurai');
      const dialog = await window_();
      expect(amounts(dialog)).toEqual(TOWN.map(String));
      expect(dialog.getByLabelText('From')).toHaveTextContent('1 Oct 2026');
      expect(dialog.getByText(/^These are start values/)).toBeInTheDocument();
      expect(screen.getAllByText(/goes by half of their pay in the tax year before, April to March/)).toHaveLength(2);
      expect(dialog.getByLabelText('₹21,001 to ₹30,000')).toHaveValue(135);
      expect(dialog.getByLabelText('Above ₹75,000')).toHaveValue(1250);
      send(dialog, 'Confirm');
      expect(dialog.getByLabelText('Checked against')).toHaveAccessibleDescription('Say what you compared the amounts with.');
      expect(dialog.getByLabelText('Date of that document')).toHaveAccessibleDescription('Choose the date.');
      fireEvent.change(dialog.getByLabelText('₹21,001 to ₹30,000'), { target: { value: '150' } });
      fireEvent.change(dialog.getByLabelText('Checked against'), { target: { value: ' Receipt of the town ' } });
      fireEvent.change(dialog.getByLabelText('Date of that document'), { target: { value: '2026-10-05' } });
      send(dialog, 'Confirm');
      await waitFor(() => expect(api.post).toHaveBeenCalledWith('/payroll/local-bodies/p2/confirm', { from: '2026-10-01', amounts: [0, 150, 315, 690, 1025, 1250], document: 'Receipt of the town', documentDate: '2026-10-05', version: 4 }));
    });

    it.each([
      ['10 January', '2027-01-10', '2027-01', 'January 2028', '1 Oct 2026'],
      ['11 January', '2027-01-11', '2027-02', 'January 2028', '1 Oct 2026'],
      ['20 March', '2027-03-20', '2027-04', 'March 2028', '1 Apr 2027'],
      ['5 October', '2027-10-05', '2027-10', 'October 2028', '1 Oct 2027'],
    ])('on %s offers the months up to a year ahead, and the half-year of the month that the server names', async (_, today, month, last, halfYear) => {
      vi.setSystemTime(new Date(`${today}T06:00:00Z`));
      setup.month = month;
      bodies.halfYears = ['2028-04-01', '2027-10-01', '2027-04-01', '2026-10-01'].slice(today < '2027-10' ? 1 : 0);
      await openSetup();
      const months = optionsOf(screen.getByLabelText('First month'));
      expect([months[0], months.at(-1)]).toEqual(['October 2026', last]);
      expect((await openMenu('Chennai', 'Confirm the amounts')).getByLabelText('From')).toHaveTextContent(halfYear);
    });

    it('starts empty where the sources differ, and takes no empty box for 0', async () => {
      bodies.places = [place('p3', 'Coimbatore', null)];
      await openSetup();
      press('Confirm the amounts of Coimbatore');
      const dialog = await window_();
      expect(amounts(dialog)).toEqual(['', '', '', '', '', '']);
      expect(dialog.getByText(/^There are no start values for this place, because the sources differ/)).toBeInTheDocument();
      ['0', '135', '100', '', '10.5', '1300'].forEach((value, band) => fireEvent.change(dialog.getAllByRole('spinbutton')[band], { target: { value } }));
      fireEvent.change(dialog.getByLabelText('Checked against'), { target: { value: 'Receipt' } });
      fireEvent.change(dialog.getByLabelText('Date of that document'), { target: { value: '2026-10-05' } });
      send(dialog, 'Confirm');
      expect(dialog.getByLabelText('₹30,001 to ₹45,000')).toHaveAccessibleDescription('It cannot be lower than the one before it.');
      expect(dialog.getByLabelText('₹45,001 to ₹60,000')).toHaveAccessibleDescription('Enter whole rupees, 0 or more.');
      expect(dialog.getByLabelText('₹60,001 to ₹75,000')).toHaveAccessibleDescription('Enter whole rupees, 0 or more.');
      expect(api.post).not.toHaveBeenCalled();
      ['0', '135', '315', '690', '1025', '1300'].forEach((value, band) => fireEvent.change(dialog.getAllByRole('spinbutton')[band], { target: { value } }));
      api.post.mockRejectedValueOnce(refusal(400, 'BAD_REQUEST', 'An amount can be at most 1,250 rupees for a half-year.', { field: 'amounts' }));
      send(dialog, 'Confirm');
      await waitFor(() => expect(dialog.getByLabelText('Above ₹75,000')).toHaveAccessibleDescription('An amount can be at most 1,250 rupees for a half-year.'));
    });

    it('goes on from the amounts that were confirmed last, for the half-year of the chosen month', async () => {
      await openSetup('?month=2027-05');
      const dialog = await openMenu('Chennai', 'Confirm the amounts');
      expect(dialog.getByLabelText('From')).toHaveTextContent('1 Apr 2027');
      expect(amounts(dialog)).toEqual(['0', '180', '425', '930', '1025', '1200']);
      expect(dialog.queryByText(/start values/)).not.toBeInTheDocument();
    });

    it('shows every half-year that was confirmed, with one menu for the place', async () => {
      bodies.places = [{ ...chennai, confirmed: [{ ...chennai.confirmed[0], from: '2027-04-01', amounts: TOWN }, ...chennai.confirmed] }];
      await openSetup();
      expect(screen.getAllByRole('row', { name: /^Chennai/ })).toHaveLength(2);
      expect(screen.getAllByRole('button', { name: 'Actions for Chennai' })).toHaveLength(1);
      const dialog = await openMenu('Chennai', 'Confirm the amounts');
      expect(dialog.getByText(/^These amounts were confirmed from 1 Oct 2026 on/)).toBeInTheDocument();
      fireEvent.change(dialog.getByLabelText('₹21,001 to ₹30,000'), { target: { value: '150' } });
      choose(dialog.getByLabelText('From'), '1 Apr 2027');
      expect(amounts(dialog)).toEqual(TOWN.map(String));
      expect(dialog.getByText(/^These amounts were confirmed from 1 Apr 2027 on/)).toBeInTheDocument();
    });

    it('sets the place of a shop, and outside Tamil Nadu only the state', async () => {
      await openSetup();
      const dialog = await openMenu('Velachery', 'Set the place');
      send(dialog, 'Save');
      expect(dialog.getByLabelText('Town or village')).toHaveAccessibleDescription('Choose the town or village of the shop.');
      choose(dialog.getByLabelText('Town or village'), 'Chennai');
      send(dialog, 'Save');
      await waitFor(() => expect(api.put).toHaveBeenLastCalledWith('/payroll/shops/s2/place', { state: 'TN', localBodyId: 'p1', version: 4 }));
      await isClosed();

      const second = await openMenu('T. Nagar', 'Set the place');
      choose(second.getByLabelText('State'), 'Karnataka');
      expect(second.queryByLabelText('Town or village')).not.toBeInTheDocument();
      expect(second.getByText(/knows only the rules of Tamil Nadu/)).toBeInTheDocument();
      send(second, 'Save');
      await waitFor(() => expect(api.put).toHaveBeenLastCalledWith('/payroll/shops/s1/place', { state: 'KA', localBodyId: null, version: 4 }));
    });

    it('asks for the places first', async () => {
      bodies = { ...bodies, places: [], shops: [{ ...bodies.shops[0], state: null, localBodyId: null }] };
      await openSetup();
      expect(screen.getByText('Add the towns and villages of your shops first.')).toBeInTheDocument();
      const dialog = await openMenu('T. Nagar', 'Set the place');
      expect(dialog.getByText('Add the towns and villages of your shops first.')).toBeInTheDocument();
      expect(dialog.queryByLabelText('Town or village')).not.toBeInTheDocument();
      expect(dialog.getByRole('button', { name: 'Save' })).toBeDisabled();
    });

    it('offers Chennai once, and says where a name is taken', async () => {
      await openSetup();
      press('Add a place');
      const dialog = await window_();
      expect(dialog.queryByRole('radio', { name: /^Chennai/ })).not.toBeInTheDocument();
      send(dialog, 'Add');
      expect(dialog.getByLabelText('Name')).toHaveAccessibleDescription('Enter the name.');
      fireEvent.change(dialog.getByLabelText('Name'), { target: { value: 'madurai' } });
      api.post.mockImplementationOnce(async () => { bodies = { ...bodies, version: 5 }; throw refusal(409, 'NAME_TAKEN', '"Madurai" is in the list already.', { field: 'name' }); });
      send(dialog, 'Add');
      await waitFor(() => expect(dialog.getByLabelText('Name')).toHaveAccessibleDescription('"Madurai" is in the list already.'));
      // Still the version that the window was opened with.
      fireEvent.change(dialog.getByLabelText('Name'), { target: { value: 'Salem' } });
      send(dialog, 'Add');
      await waitFor(() => expect(api.post).toHaveBeenLastCalledWith('/payroll/local-bodies', { kind: 'TOWN', name: 'Salem', version: 4 }));
    });

    it('needs no name for Chennai', async () => {
      bodies.places = [];
      await openSetup();
      press('Add a place');
      const dialog = await window_();
      fireEvent.click(dialog.getByRole('radio', { name: /^Chennai/ }));
      expect(dialog.queryByLabelText('Name')).not.toBeInTheDocument();
      api.post.mockRejectedValueOnce(refusal(409, 'NAME_TAKEN', '"Chennai" is in the list already.', { field: 'name' }));
      send(dialog, 'Add');
      expect(await dialog.findByText('"Chennai" is in the list already.')).toBeInTheDocument();
      expect(api.post).toHaveBeenCalledWith('/payroll/local-bodies', { kind: 'CHENNAI', name: '', version: 4 });
    });

    it('says why a place that a shop is in cannot go', async () => {
      await openSetup();
      const dialog = await openMenu('Chennai', 'Remove');
      api.delete.mockRejectedValueOnce(refusal(409, 'PLACE_IN_USE', 'T. Nagar is in Chennai. Choose another place for it first.'));
      send(dialog, 'Remove');
      expect(await dialog.findByText('T. Nagar is in Chennai. Choose another place for it first.')).toBeInTheDocument();
      expect(api.delete).toHaveBeenCalledWith('/payroll/local-bodies/p1', { params: { version: 4 } });
    });
  });
});

describe('whether changes of pay wait for the Owner', () => {
  const approval: HrSetting = { ...daysFrom, key: 'PAYROLL_APPROVAL', version: 2, whoMayChange: 'OWNER', now: { ...nothing, value: 'OWNER', text: 'Changes of pay and accounts count at once, and the Owner is told' } };
  const card = async () => within((await screen.findByRole('heading', { name: 'Who approves payroll' })).closest('section')!);
  beforeEach(() => { answers['/hr-settings'] = () => [daysFrom, approval]; });

  it('the Owner chooses the other way, from today and with a reason', async () => {
    open('/hr/payroll/setup');
    const shown = await card();
    expect(shown.getByText(approval.now.text)).toBeInTheDocument();
    fireEvent.click(shown.getByRole('button', { name: 'Choose who approves' }));
    const dialog = await window_();
    expect(dialog.getAllByRole('radio').map((radio) => (radio as HTMLInputElement).checked)).toEqual([true, false, false]);
    fireEvent.click(dialog.getByRole('radio', { name: /^The Owner, and changes wait until I say yes/ }));
    fireEvent.click(dialog.getByRole('button', { name: 'Save' }));
    expect(dialog.getByLabelText('Reason')).toHaveAccessibleDescription('Write why.');
    fireEvent.change(dialog.getByLabelText('Reason'), { target: { value: 'I look at each one' } });
    fireEvent.click(dialog.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(api.post).toHaveBeenCalledWith('/hr-settings/PAYROLL_APPROVAL', { value: 'OWNER_ALL', from: '2026-12-25', reason: 'I look at each one', version: 2 }));
  });

  it('says that what waits goes on waiting when it is switched back', async () => {
    answers['/hr-settings'] = () => [{ ...approval, now: { ...approval.now, value: 'OWNER_ALL' } }];
    open('/hr/payroll/setup');
    fireEvent.click((await card()).getByRole('button', { name: 'Choose who approves' }));
    const dialog = await window_();
    fireEvent.click(dialog.getByRole('radio', { name: /^The Owner or HR/ }));
    expect(dialog.getByText('What waits already goes on waiting for you.')).toBeInTheDocument();
  });

  it('HR reads it and has no button', async () => {
    signIn('STAFF', HR);
    open('/hr/payroll/setup');
    expect((await card()).queryByRole('button')).not.toBeInTheDocument();
  });

  it('is not on the page of the company settings', async () => {
    open('/hr/settings/company');
    await waitFor(() => expect(asked('/hr-settings')).toBeGreaterThan(0));
    await screen.findByRole('heading', { name: 'Company settings' });
    expect(screen.queryByRole('heading', { name: 'Who approves payroll' })).not.toBeInTheDocument();
  });
});

it('the change history says it in words', () => {
  const said = (action: string, ...changes: [field: string, from: string | null, to: string | null][]) => [actionText(action), ...changes.map(([field, from, to]) => changeText({ field, from, to }, action))];
  expect(said('PAY_SETUP_CHANGED', ['pfRegistered', null, 'true'], ['pfCode', null, 'TN1'], ['pfSince', null, '2024-04-01'], ['esiRegistered', 'true', 'false'], ['defaultShop', 'T. Nagar', 'Velachery']))
    .toEqual(['Pay setup changed', 'Registered for PF: Yes', 'PF code: TN1', 'Registered for PF since: 1 Apr 2024', 'Registered for ESI: Yes → No', 'Default shop: T. Nagar → Velachery']);
  expect(said('PAY_PLACE_ADDED', ['place', null, 'Madurai'], ['kind', null, 'TOWN'])).toEqual(['Place for professional tax added', 'Place: Madurai', 'Kind: Town or city']);
  expect(said('PAY_PLACE_CONFIRMED', ['from', null, '2026-10-01'], ['amounts', null, '0, 135'], ['checkedAgainst', null, 'Receipt'], ['documentDate', null, '2026-10-05']))
    .toEqual(['Professional tax of a place confirmed', 'From which day: 1 Oct 2026', 'Amounts: 0, 135', 'Checked against: Receipt', 'Date of that document: 5 Oct 2026']);
  expect(said('PAY_SHOP_PLACE_SET', ['shop', null, 'Hosur Road'], ['state', 'TN', 'KA'])).toEqual(['Place of a shop set', 'Shop: Hosur Road', 'State: Tamil Nadu → Karnataka']);
  expect(said('PAYROLL_STARTED', ['firstMonth', null, '2027-01'])).toEqual(['New payroll started', 'First month: January 2027']);
  expect(said('PAY_PART_ADDED', ['component', null, 'HRA'], ['type', null, 'EARNING'], ['kind', null, 'HOUSE_RENT'], ['wageGroup', null, 'ALLOWANCE']))
    .toEqual(['Pay part added', 'Component: HRA', 'Type: Earning', 'Kind: House rent', 'Counts for PF and ESI: Only what is above half of all pay']);
  expect(said('SETTING_SET', ['setting', null, 'DAYS_FROM'], ['value', null, 'TYPED'])).toEqual(['Setting changed', 'Setting: Days of the month', 'Value: Nobody has chosen yet → HR types them']);
  expect(['PAY_PLACE_REMOVED', 'PAYROLL_START_TAKEN_BACK', 'RUN_DELETED'].map(actionText)).toEqual(['Place for professional tax removed', 'Start of the new payroll taken back', 'Draft of a payroll run deleted']);
});
