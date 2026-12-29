import { beforeEach, describe, expect, it, vi } from 'vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { toast } from 'sonner';
import type { BalanceRow, LeaveBalance, LeaveLine, LeaveType, LeaveVersion, PersonLeave } from '@/hooks/use-leave';
import { clearActiveSupportSessionId, setActiveSupportSessionId } from '@/lib/support-session';
import { useAuthStore } from '@/store/authStore';
import { choose, optionsOf } from '@/test/choose';
import { changeText } from '../history/history-text';
import { HrApp } from '../HrApp';
import { companyToday } from '../payroll/payroll-format';

// The real hooks run against a fake API, so these tests see exactly what is sent.
const api = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn(), put: vi.fn(), patch: vi.fn(), delete: vi.fn(), defaults: { headers: { common: {} } } }));
vi.mock('@/api/client', () => ({ api }));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn() }, Toaster: () => null }));

const TODAY = companyToday();
const YEAR = Number(TODAY.slice(0, 4));
const [STARTED, AHEAD] = [`${YEAR - 1}-01-01`, `${YEAR + 1}-01-01`];

const rules = (patch: Partial<LeaveVersion> = {}): LeaveVersion => ({
  id: 'v1', validFrom: null, state: 'CURRENT', warnings: [], credit: 'YEARLY', days: 12, afterMonths: 0, joining: 'ALL', carryOver: 0, halfDays: true, forWhom: [], onlyHr: false, ...patch,
});
const type = (id: string, patch: Partial<LeaveType> = {}): LeaveType => ({
  id, kind: 'CASUAL', name: 'Casual leave', shortName: 'Casual', archived: false, version: 3, people: 14, least: { days: 12, afterMonths: 0, carryOver: 0 }, versions: [rules()], ...patch,
});
const EARNED = type('earned', { kind: 'EARNED', name: 'Earned leave', shortName: 'Earned', least: { days: 12, afterMonths: 12, carryOver: 45 }, versions: [rules({ afterMonths: 12, carryOver: 45 })] });
const CASUAL = type('casual');
const OWED = type('owed', { kind: 'DAY_OFF_OWED', name: 'Day off that is owed', shortName: 'Owed', least: null, versions: [rules({ credit: 'NONE', days: 0, carryOver: null })] });
const UNPAID = type('unpaid', { kind: 'UNPAID', name: 'Leave without pay', shortName: 'Unpaid', least: null, versions: [rules({ credit: 'NONE', days: 0 })] });

const balance = ({ id, name, shortName, kind }: LeaveType, patch: Partial<LeaveBalance> = {}): LeaveBalance => ({ typeId: id, name, shortName, kind, left: 12, creditedThisYear: 12, fromLastYear: null, ...patch });
const row = (id: string, name: string, patch: Partial<BalanceRow> = {}): BalanceRow => ({
  employeeId: id, name, employeeCode: `EMP-${id}`, designation: 'Cashier', shop: { id: 's1', name: 'T. Nagar' }, balances: [balance(EARNED), balance(CASUAL)], noJoiningDay: false, lateDays: 0, ...patch,
});
const line = (patch: Partial<LeaveLine> = {}): LeaveLine => ({
  id: 'l1', type: { id: 'casual', name: 'Casual leave', shortName: 'Casual' }, day: `${YEAR}-01-01`, days: 12, kind: 'CREDIT', reason: null, giveBy: null, by: null, at: null, after: 12, ...patch,
});
const person = (patch: Partial<PersonLeave> = {}): PersonLeave => ({
  ...row('e1', 'Asha Rao'), canChange: true, years: [YEAR, YEAR - 1], year: { year: YEAR, from: `${YEAR}-01-01`, to: `${YEAR}-12-31` },
  opening: { day: STARTED, days: [{ typeId: 'earned', days: 7 }, { typeId: 'casual', days: null }] }, lines: [line()], misplaced: [], ...patch,
});

const ok = (data: unknown, meta: object = {}) => ({ data: { success: true, data, meta } });
const refusal = (status: number, code: string, message: string, details?: object) => ({ response: { status, data: { success: false, error: { code, message, details } } } });
const refused = (...args: Parameters<typeof refusal>) => () => { throw refusal(...args); };
const setting = (key: string) => ({ key, version: 0, now: { id: null, value: null, text: 'Not set', from: null, by: null, reason: null }, coming: [], earlier: [], whoMayChange: 'HR', problem: null });

let access: { applies: boolean; can: { changePeople: boolean } };
let answers: Record<string, (params: Record<string, unknown>) => unknown>;
const leaveIs = (from: string | null, yearStart = 1) => { answers['/hr-leave/available'] = () => ({ available: true, from, yearStart }); };

const signIn = (role = 'OWNER', permissions = ['employee:read', 'employee:write', 'payroll:read']) =>
  useAuthStore.setState({ initialized: true, accessToken: 'token', user: { id: 'u1', companyId: 'co-1', shopId: 's1', email: 'a@x.test', name: 'Someone', role, permissions } } as never);
const Address = () => { const { pathname, search } = useLocation(); return <output data-testid="address">{pathname + search}</output>; };
const address = () => screen.getByTestId('address').textContent;
function open(path: string) {
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter initialEntries={[path]}><Routes><Route path="/hr/*" element={<HrApp />} /></Routes><Address /></MemoryRouter>
    </QueryClientProvider>,
  );
}
const asked = (url: string) => api.get.mock.calls.filter(([one]) => one === url).map(([, config]) => config?.params);
const window_ = async (name: string | RegExp) => within(await screen.findByRole('dialog', { name }));
const press = (box: ReturnType<typeof within>, name: string | RegExp) => fireEvent.click(box.getByRole('button', { name }));
const type_ = (field: HTMLElement, value: string) => fireEvent.change(field, { target: { value } });
async function openMenu(name: string) {
  const button = await screen.findByRole('button', { name: `Actions for ${name}` });
  button.focus();
  fireEvent.keyDown(button, { key: 'Enter' });
  return screen.findAllByRole('menuitem');
}
const pick = (name: string | RegExp) => fireEvent.click(screen.getByRole('menuitem', { name }));
const menuLinks = async () => within((await screen.findAllByRole('navigation', { name: 'HR' }))[0]);

beforeEach(() => {
  vi.clearAllMocks();
  clearActiveSupportSessionId();
  signIn();
  access = { applies: true, can: { changePeople: true } };
  answers = {
    '/hr-setup/available': () => ({ available: true }),
    '/hr-settings': () => [setting('NEW_PHONE'), setting('HR_CONTACT')],
    '/hr-shops': () => [{ id: 's1', name: 'T. Nagar' }],
    '/hr-history': () => [],
    '/hr-leave/types': () => [EARNED, CASUAL, UNPAID],
    '/hr-leave/requests': () => [],
    '/hr-leave/balances': () => [row('e1', 'Asha Rao'), row('e2', 'Bala Kumar')],
    '/hr-leave/balances/e1': () => person(),
  };
  leaveIs(STARTED);
  api.get.mockImplementation(async (url: string, config?: { params?: Record<string, unknown> }) => {
    if (url === '/auth/hr-access') return ok({ ...access, state: 'OPEN', codeUntil: null, lockMinutes: 30, twoStep: null });
    if (!(url in answers)) throw refusal(404, 'NOT_FOUND', 'No answer here.');
    const answer = answers[url](config?.params ?? {});
    return answer && typeof answer === 'object' && 'data' in answer ? answer : ok(answer);
  });
  for (const call of [api.post, api.put, api.patch, api.delete]) call.mockReset().mockResolvedValue(ok({}));
});

describe.each([
  ['while leave is switched off', () => ({ available: false, from: null, yearStart: 1 })],
  ['with a server that does not know leave yet', refused(404, 'NOT_FOUND', 'Cannot GET /hr-leave/available')],
])('%s', (_, available) => {
  beforeEach(() => { answers['/hr-leave/available'] = available; });
  const leaveCalls = () => api.get.mock.calls.map(([url]) => String(url)).filter((url) => url.startsWith('/hr-leave') && url !== '/hr-leave/available');

  it('the menu, the settings and the change history are as before', async () => {
    open('/hr/settings/company');
    const tabs = within(await screen.findByRole('navigation', { name: 'Settings' }));
    expect(await screen.findByRole('heading', { name: 'New phone' })).toBeInTheDocument();
    expect(tabs.getAllByRole('link').map((link) => link.textContent)).toEqual(['Company', 'Departments']);
    const menu = await menuLinks();
    await waitFor(() => expect(asked('/hr-leave/available')).toHaveLength(1));
    expect(menu.queryByRole('link', { name: 'Leave' })).not.toBeInTheDocument();

    fireEvent.click(menu.getByRole('link', { name: 'Change history' }));
    expect(await screen.findByText('Who changed what in staff, app logins, pay, shops, shifts, roster, holidays, attendance and settings.')).toBeInTheDocument();
    expect(optionsOf(screen.getByRole('combobox', { name: /Kind of change/ }))).not.toContain('Leave');
    expect(leaveCalls()).toEqual([]);
  });

  it.each(['/hr/leave', '/hr/leave/requests', '/hr/leave/calendar', '/hr/leave/away', '/hr/leave/balances', '/hr/leave/balances/import', '/hr/leave/types'])('%s says that it is not switched on', async (path) => {
    open(path);
    expect(await screen.findByText('Leave is not switched on')).toBeInTheDocument();
    expect(leaveCalls()).toEqual([]);
  });

  it('the settings of leave say so too', async () => {
    open('/hr/settings/leave');
    expect(await screen.findByText('Leave is not switched on')).toBeInTheDocument();
  });
});

describe('who sees leave', () => {
  it('stands in the menu, leads to the leave that is recorded, and is a kind of its own in the history', async () => {
    open('/hr/leave');
    expect(await screen.findByRole('heading', { level: 1, name: 'Leave requests' })).toBeInTheDocument();
    expect(address()).toBe('/hr/leave/requests');
    const menu = await menuLinks();
    expect(menu.getByRole('link', { name: 'Leave' })).toHaveAttribute('aria-current', 'page');
    fireEvent.click(menu.getByRole('link', { name: 'Change history' }));
    choose(await screen.findByRole('combobox', { name: /Kind of change/ }), 'Leave');
    await waitFor(() => expect(asked('/hr-history').at(-1)).toMatchObject({ kind: 'leave' }));
    expect(await screen.findByText('Changes to leave, leave types, opening balances and days by hand are listed here as they happen.')).toBeInTheDocument();
  });

  it('is only for the Owner and HR where there is an HR role', async () => {
    signIn('ADMIN');
    access = { applies: false, can: { changePeople: false } };
    open('/hr/leave/balances');
    expect(await screen.findByText('Leave is for the Owner and HR')).toBeInTheDocument();
    expect((await menuLinks()).queryByRole('link', { name: 'Leave' })).not.toBeInTheDocument();
    expect(asked('/hr-leave/balances')).toEqual([]);
  });

  it('asks nothing for somebody who may not change staff, such as an Accountant', async () => {
    signIn('ACCOUNTANT', ['employee:read', 'payroll:read']);
    open('/hr/leave/types');
    await waitFor(() => expect(address()).toBe('/access-denied'));
    expect(asked('/hr-leave/available')).toEqual([]);
  });

  it('asks for the first day before anybody has a balance, and opens the leave types without it', async () => {
    leaveIs(null);
    open('/hr/leave/balances');
    expect(await screen.findByText('Leave has no first day yet')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Set the first day' })).toHaveAttribute('href', '/hr/settings/leave');
    fireEvent.click(screen.getByRole('link', { name: 'Leave types' }));
    expect(await screen.findByRole('table', { name: 'Leave types' })).toBeInTheDocument();
    expect(asked('/hr-leave/balances')).toEqual([]);
  });
});

describe('the leave types', () => {
  const rowOf = async (name: string) => within((await screen.findByText(name)).closest('tr')!);
  const texts = (cells: HTMLElement[]) => cells.slice(1, 6).map((cell) => cell.textContent);

  it('shows the rules of today in words, what is coming, and what can come later than the law gives it', async () => {
    const coming = rules({ id: 'v2', state: 'COMING', validFrom: AHEAD, credit: 'MONTHLY', days: 15, warnings: ['LATER_THAN_LAW'] });
    answers['/hr-leave/types'] = () => [EARNED, { ...CASUAL, versions: [coming, rules()] }, UNPAID];
    open('/hr/leave/types');
    expect(texts((await rowOf('Earned leave')).getAllByRole('cell'))).toEqual(['12', 'Yearly, after 12 months', 'Up to 45 days', 'Yes', '14']);
    expect(texts((await rowOf('Leave without pay')).getAllByRole('cell'))).toEqual(['—', 'By hand', '—', 'Yes', '14']);
    const casual = await rowOf('Casual leave');
    expect(casual.getByText(`From 1 Jan ${YEAR + 1}: 15 days a year, Monthly`)).toBeInTheDocument();
    expect(casual.getByText('By the month these days can come later than the law gives them.')).toBeInTheDocument();
  });

  it('shows a type that starts later with its first rules', async () => {
    answers['/hr-leave/types'] = () => [type('new', { kind: 'OTHER', name: 'Marriage leave', shortName: 'Marriage', least: null, versions: [rules({ id: 'v2', state: 'COMING', validFrom: `${YEAR + 2}-01-01`, days: 5 }), rules({ state: 'COMING', validFrom: AHEAD, days: 3 })] })];
    open('/hr/leave/types');
    const marriage = await rowOf('Marriage leave');
    expect(texts(marriage.getAllByRole('cell'))[0]).toBe('3');
    expect(marriage.getByText(`From 1 Jan ${YEAR + 1}`)).toBeInTheDocument();
    expect(marriage.getByText(`From 1 Jan ${YEAR + 2}: 5 days a year`)).toBeInTheDocument();
  });

  const LATER = `${YEAR + 1}-11-01`;
  const startsLater = () => [type('new', { kind: 'OTHER', name: 'Marriage leave', least: null, versions: [rules({ id: 'v2', state: 'COMING', validFrom: LATER, days: 5 }), rules({ state: 'COMING', validFrom: AHEAD, days: 3 })] })];

  it('lets a type start earlier with the same rules', async () => {
    answers['/hr-leave/types'] = startsLater;
    open('/hr/leave/types');
    await openMenu('Marriage leave');
    pick('Change the rules');
    const drawer = await window_('Change the rules of Marriage leave');
    type_(drawer.getByLabelText('From which day'), AHEAD);
    press(drawer, 'Save the new rules');
    expect(await drawer.findByText('Change at least one rule.')).toBeInTheDocument();
    type_(drawer.getByLabelText('From which day'), TODAY);
    press(drawer, 'Save the new rules');
    await waitFor(() => expect(api.post).toHaveBeenCalledWith('/hr-leave/types/new/versions', expect.objectContaining({ validFrom: TODAY, days: 3 })));
  });

  it('says when a type starts without the rules that are taken back', async () => {
    answers['/hr-leave/types'] = startsLater;
    open('/hr/leave/types');
    await openMenu('Marriage leave');
    pick(`Take back the change from 1 Jan ${YEAR + 1}`);
    const first = await window_('Take back this change?');
    expect(first.getByText(`New rules were to start on 1 Jan ${YEAR + 1}. Without them the type starts on 1 Nov ${YEAR + 1}.`)).toBeInTheDocument();
    press(first, 'Go back');
    await openMenu('Marriage leave');
    pick(`Take back the change from 1 Nov ${YEAR + 1}`);
    expect((await window_('Take back this change?')).getByText(/Without them it keeps the rules it has before that day/)).toBeInTheDocument();
  });

  it('does not offer to take back the only rules of a type', async () => {
    answers['/hr-leave/types'] = () => [type('new', { kind: 'OTHER', name: 'Marriage leave', least: null, versions: [rules({ state: 'COMING', validFrom: AHEAD, days: 3 })] })];
    open('/hr/leave/types');
    expect((await openMenu('Marriage leave')).map((item) => item.textContent)).toEqual(['Change the rules', 'Edit the name', 'Archive']);
  });

  it('adds one: only kinds that are not in use, the fields of that kind, and one key for one try', async () => {
    answers['/hr-leave/types'] = () => [EARNED, CASUAL, type('sick', { kind: 'SICK', name: 'Sick leave' }), UNPAID, type('old', { kind: 'MATERNITY', name: 'Maternity leave', archived: true })];
    api.post.mockRejectedValueOnce(new Error('Network Error'));
    open('/hr/leave/types');
    fireEvent.click(await screen.findByRole('button', { name: 'Add leave type' }));
    const drawer = await window_('Add leave type');
    expect(optionsOf(drawer.getByRole('combobox', { name: /^Kind/ }))).toEqual(['Day off that is owed', 'Maternity leave', 'Other']);
    press(drawer, 'Add leave type');
    expect(drawer.getByLabelText('Name')).toHaveAccessibleDescription('Give the leave type a name.');
    expect(drawer.getByLabelText('Short name')).toHaveAccessibleDescription('Give it a short name.');
    expect(drawer.getByLabelText('Days a year')).toHaveAccessibleDescription(/Type how many days a year/);
    expect(api.post).not.toHaveBeenCalled();

    expect(drawer.getByLabelText('First day')).toHaveAccessibleDescription('The share for the months that are left counts from this day. The waiting time counts from the joining day.');
    type_(drawer.getByLabelText('Name'), ' Marriage leave ');
    type_(drawer.getByLabelText('Short name'), 'Marriage');
    type_(drawer.getByLabelText('Days a year'), '3');
    choose(drawer.getByRole('combobox', { name: /Waiting time/ }), 'After 6 months');
    fireEvent.click(drawer.getByRole('radio', { name: 'Only some' }));
    press(drawer, 'Add leave type');
    expect(drawer.getByText('Choose at least one.')).toBeInTheDocument();
    fireEvent.click(drawer.getByRole('checkbox', { name: 'Full time' }));
    press(drawer, 'Add leave type');
    expect(await drawer.findByText(/Could not reach the API/)).toBeInTheDocument();
    press(drawer, 'Add leave type');
    await waitFor(() => expect(api.post).toHaveBeenCalledTimes(2));
    const [first, second] = api.post.mock.calls.map(([, body]) => body);
    expect(first).toEqual({
      key: expect.stringMatching(/^[0-9a-f-]{36}$/), kind: 'OTHER', name: 'Marriage leave', shortName: 'Marriage', validFrom: TODAY,
      credit: 'YEARLY', days: 3, afterMonths: 6, joining: 'ALL', carryOver: 0, halfDays: true, forWhom: ['FULL_TIME'], onlyHr: false,
    });
    expect(second).toEqual(first);
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
  });

  it('asks nothing that a kind fixes, and says a refusal at its field', async () => {
    api.post.mockRejectedValue(refusal(409, 'NAME_TAKEN', 'There is already a leave type called "Owed".', { field: 'shortName' }));
    open('/hr/leave/types');
    fireEvent.click(await screen.findByRole('button', { name: 'Add leave type' }));
    const drawer = await window_('Add leave type');
    choose(drawer.getByRole('combobox', { name: /^Kind/ }), 'Day off that is owed');
    expect(drawer.queryByLabelText('Days a year')).not.toBeInTheDocument();
    expect(drawer.queryByRole('combobox', { name: /How the days are given/ })).not.toBeInTheDocument();
    type_(drawer.getByLabelText('Name'), 'Day off');
    type_(drawer.getByLabelText('Short name'), 'Owed');
    press(drawer, 'Add leave type');
    await waitFor(() => expect(drawer.getByLabelText('Short name')).toHaveAccessibleDescription('There is already a leave type called "Owed".'));
    expect(api.post.mock.calls[0][1]).toMatchObject({ kind: 'DAY_OFF_OWED', credit: 'NONE', days: 0, carryOver: null });
    // With another name it is another try.
    type_(drawer.getByLabelText('Short name'), 'Day off');
    press(drawer, 'Add leave type');
    await waitFor(() => expect(api.post).toHaveBeenCalledTimes(2));
    expect(api.post.mock.calls[1][1].key).not.toBe(api.post.mock.calls[0][1].key);
  });

  it('changes the rules from a day on, with the version it has seen, and says what the law asks for', async () => {
    api.post.mockRejectedValueOnce(refusal(400, 'BELOW_LAW', 'The law gives at least 12 days a year.', { field: 'days' }));
    open('/hr/leave/types');
    await openMenu('Earned leave');
    pick('Change the rules');
    const drawer = await window_('Change the rules of Earned leave');
    expect(drawer.getByText('The law gives at least 12 days a year, after 12 months, and lets people save up 45 days.')).toBeInTheDocument();
    expect(optionsOf(drawer.getByRole('combobox', { name: /How the days are given/ }))).toEqual(['Yearly', 'Monthly']);
    press(drawer, 'Save the new rules');
    expect(await drawer.findByText('Change at least one rule.')).toBeInTheDocument();
    type_(drawer.getByLabelText('Days a year'), '11');
    expect(drawer.getByText(/People who already have the days of this leave year keep them/)).toBeInTheDocument();
    press(drawer, 'Save the new rules');
    await waitFor(() => expect(drawer.getByLabelText('Days a year')).toHaveAccessibleDescription('The law gives at least 12 days a year.'));
    type_(drawer.getByLabelText('Days a year'), '15');
    type_(drawer.getByLabelText('From which day'), AHEAD);
    press(drawer, 'Save the new rules');
    await waitFor(() => expect(api.post).toHaveBeenLastCalledWith('/hr-leave/types/earned/versions', {
      version: 3, validFrom: AHEAD, credit: 'YEARLY', days: 15, afterMonths: 12, joining: 'ALL', carryOver: 45, halfDays: true, forWhom: [], onlyHr: false,
    }));
  });

  it('says a refusal in the window when it is about something the window does not ask', async () => {
    api.post.mockRejectedValue(refusal(400, 'BELOW_LAW', 'These days are for everybody.', { field: 'forWhom' }));
    open('/hr/leave/types');
    await openMenu('Casual leave');
    pick('Change the rules');
    const drawer = await window_('Change the rules of Casual leave');
    type_(drawer.getByLabelText('Days a year'), '15');
    press(drawer, 'Save the new rules');
    expect(await drawer.findByText('These days are for everybody.')).toBeInTheDocument();
  });

  it('starts from the rules that hold on the chosen day, and says what it replaces', async () => {
    answers['/hr-leave/types'] = () => [{ ...CASUAL, versions: [rules({ id: 'v2', state: 'COMING', validFrom: AHEAD, days: 15 }), rules()] }];
    open('/hr/leave/types');
    await openMenu('Casual leave');
    pick('Change the rules');
    const drawer = await window_('Change the rules of Casual leave');
    expect(drawer.getByLabelText('Days a year')).toHaveValue('12');
    expect(drawer.getByText(`Already set: a change from 1 Jan ${YEAR + 1}. That stays as it is.`)).toBeInTheDocument();
    type_(drawer.getByLabelText('From which day'), AHEAD);
    expect(drawer.getByLabelText('Days a year')).toHaveValue('15');
    expect(drawer.getByText(`This replaces the change that is set for 1 Jan ${YEAR + 1}.`)).toBeInTheDocument();
  });

  it('warns about days by the month: sick and casual leave can come too late, earned leave needs the opening balance', async () => {
    leaveIs(AHEAD);
    open('/hr/leave/types');
    await openMenu('Casual leave');
    pick('Change the rules');
    const casual = await window_('Change the rules of Casual leave');
    // Leave starts later, and so do new rules.
    expect(casual.getByLabelText('From which day')).toHaveValue(AHEAD);
    choose(casual.getByRole('combobox', { name: /How the days are given/ }), 'Monthly');
    expect(casual.getByText('By the month these days can come later than the law gives them.')).toBeInTheDocument();
    press(casual, 'Cancel');
    await openMenu('Earned leave');
    pick('Change the rules');
    const earned = await window_('Change the rules of Earned leave');
    choose(earned.getByRole('combobox', { name: /How the days are given/ }), 'Monthly');
    expect(earned.getByText('Whoever has not had 12 months here yet needs the months so far in the opening balance.')).toBeInTheDocument();
    expect(earned.queryByRole('combobox', { name: /Waiting time/ })).not.toBeInTheDocument();
    // Later on, only people without a waiting time can come to days by the month.
    type_(earned.getByLabelText('From which day'), `${YEAR + 2}-01-01`);
    expect(earned.queryByText(/needs the months so far/)).not.toBeInTheDocument();
  });

  it('says who was faster, takes in their change, and keeps what was typed', async () => {
    api.patch.mockRejectedValueOnce(refusal(409, 'CHANGED_MEANWHILE', 'Meena changed this.', { by: 'Meena', at: '2026-12-24T05:12:00Z' }));
    open('/hr/leave/types');
    await openMenu('Casual leave');
    pick('Edit the name');
    const dialog = await window_('Edit the name');
    type_(dialog.getByLabelText('Name'), 'Personal leave');
    answers['/hr-leave/types'] = () => [EARNED, { ...CASUAL, version: 4, shortName: 'CL' }];
    press(dialog, 'Save');
    expect(await dialog.findByText(/^Changed by Meena/)).toBeInTheDocument();
    press(dialog, 'Reload');
    await waitFor(() => expect(dialog.getByLabelText('Short name')).toHaveValue('CL'));
    press(dialog, 'Save');
    await waitFor(() => expect(api.patch).toHaveBeenLastCalledWith('/hr-leave/types/casual', { version: 4, name: 'Personal leave', shortName: 'CL' }));
  });

  it('takes a coming change back, and archives a type, each after a question', async () => {
    const other = type('other', { kind: 'OTHER', name: 'Study leave', shortName: 'Study', least: null, versions: [rules({ id: 'v2', state: 'COMING', validFrom: AHEAD, days: 5 }), rules()] });
    answers['/hr-leave/types'] = () => [other];
    open('/hr/leave/types');
    await openMenu('Study leave');
    pick(/^Take back the change from 1 Jan/);
    const question = await window_('Take back this change?');
    expect(api.delete).not.toHaveBeenCalled();
    press(question, 'Take back');
    await waitFor(() => expect(api.delete).toHaveBeenCalledWith('/hr-leave/types/other/versions/v2', { params: { version: 3 } }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());

    await openMenu('Study leave');
    pick('Archive');
    press(await window_('Put Study leave in the archive?'), 'Archive');
    await waitFor(() => expect(api.patch).toHaveBeenCalledWith('/hr-leave/types/other', { version: 3, archived: true }));
  });

  it('offers no archive for what the law gives, and shows the archive only on request', async () => {
    answers['/hr-leave/types'] = () => [CASUAL, type('old', { kind: 'OTHER', name: 'Old leave', shortName: 'Old', archived: true })];
    open('/hr/leave/types');
    expect((await openMenu('Casual leave')).map((item) => item.textContent)).toEqual(['Change the rules', 'Edit the name']);
    fireEvent.keyDown(screen.getByRole('menu'), { key: 'Escape' });
    expect(screen.queryByText('Old leave')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('checkbox', { name: 'Show archived leave types' }));
    expect(address()).toBe('/hr/leave/types?archived=yes');
    api.patch.mockRejectedValue(refusal(409, 'KIND_IN_USE', 'There is already a type of this kind in use.', { field: 'archived' }));
    expect((await openMenu('Old leave')).map((item) => item.textContent)).toEqual(['Edit the name', 'Take out of the archive']);
    pick('Take out of the archive');
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith('There is already a type of this kind in use.', expect.anything()));
    expect(api.patch).toHaveBeenCalledWith('/hr-leave/types/old', { version: 3, archived: false });
  });
});

describe('the balances', () => {
  it('has a column for each type with a balance, and says what is worth knowing below the number', async () => {
    answers['/hr-leave/types'] = () => [EARNED, CASUAL, OWED, UNPAID, type('old', { kind: 'OTHER', shortName: 'Old', archived: true }), type('gone', { kind: 'OTHER', shortName: 'Gone', archived: true })];
    answers['/hr-leave/balances'] = () => [
      row('e1', 'Asha Rao', { balances: [balance(EARNED, { left: 32, fromLastYear: 20 }), balance(OWED, { left: 2 }), balance(type('old'), { left: 1 })], lateDays: 1 }),
      row('e2', 'Bala Kumar', { noJoiningDay: true, shop: null }),
    ];
    open('/hr/leave/balances');
    const table = within(await screen.findByRole('table', { name: 'Leave balances' }));
    expect(table.getAllByRole('columnheader').map((cell) => cell.textContent)).toEqual(['Employee', 'Earned', 'Casual', 'Owed', 'Old']);
    const [, asha, bala] = table.getAllByRole('row').map((one) => within(one).queryAllByRole('cell').map((cell) => cell.textContent));
    expect(asha.slice(1)).toEqual(['3220 from last year', '—', '21 late', '1']);
    expect(bala[0]).toContain('Joining day missing');
    expect(bala[0]).toContain('EMP-e2, no shop');
  });

  it('says from which day the numbers are while leave has not started', async () => {
    leaveIs(AHEAD);
    open('/hr/leave/balances?open=e1');
    const drawer = await window_('Asha Rao');
    expect(await drawer.findByRole('button', { name: 'Opening balance' })).toBeInTheDocument();
    // On the page and in the panel.
    expect(await screen.findAllByText(`Leave starts on 1 Jan ${YEAR + 1}. The numbers are those of that day.`)).toHaveLength(2);
    expect(drawer.queryByRole('button', { name: 'Add or take days' })).not.toBeInTheDocument();
  });

  it('searches, filters by shop, and loads more people', async () => {
    answers['/hr-leave/balances'] = ({ cursor }) => (cursor ? ok([row('e3', 'Chitra')], { nextCursor: null }) : ok([row('e1', 'Asha Rao')], { nextCursor: 'c1' }));
    open('/hr/leave/balances?shop=none&search=a');
    expect(await screen.findByText('Asha Rao')).toBeInTheDocument();
    expect(asked('/hr-leave/balances')[0]).toMatchObject({ shopId: 'none', search: 'a' });
    const answer = answers['/hr-leave/balances'];
    answers['/hr-leave/balances'] = refused(500, 'INTERNAL', 'Not now.');
    fireEvent.click(screen.getByRole('button', { name: 'Show more people' }));
    expect(await screen.findByText('The rest of the list did not load')).toBeInTheDocument();
    answers['/hr-leave/balances'] = answer;
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByText('Chitra')).toBeInTheDocument();
    expect(asked('/hr-leave/balances').at(-1)).toMatchObject({ cursor: 'c1' });
    expect(screen.queryByRole('button', { name: 'Show more people' })).not.toBeInTheDocument();
  });

  it('leads back to everybody when nobody was found', async () => {
    answers['/hr-leave/balances'] = ({ search }) => (search ? [] : [row('e1', 'Asha Rao')]);
    open('/hr/leave/balances?search=zz');
    fireEvent.click(await screen.findByRole('button', { name: 'Show everybody' }));
    expect(await screen.findByText('Asha Rao')).toBeInTheDocument();
  });
});

describe('one person', () => {
  const openPerson = async (search = '?open=e1') => { open(`/hr/leave/balances${search}`); const drawer = await window_('Asha Rao'); await drawer.findByRole('list', { name: 'What is left' }); return drawer; };

  it('opens from the list with every line of the year, and with what is not confirmed yet', async () => {
    answers['/hr-leave/balances/e1'] = () => person({
      balances: [balance(CASUAL, { left: 13.5, fromLastYear: 2, creditedThisYear: 11.5 }), balance(UNPAID, { left: null })],
      lines: [
        line({ id: null, kind: 'CARRIED_OVER', days: 2, after: 2 }), line({ id: null, after: 14 }),
        line({ id: 'l2', kind: 'ADJUSTED', day: `${YEAR}-02-03`, days: -0.5, after: 13.5, reason: 'Counted twice', by: 'Meena', at: `${YEAR}-02-03T05:12:00Z` }),
      ],
    });
    // The year of somebody who was open before.
    open(`/hr/leave/balances?year=${YEAR - 1}`);
    fireEvent.click(await screen.findByRole('button', { name: 'Asha Rao' }));
    expect(address()).toBe('/hr/leave/balances?open=e1');
    const drawer = await window_('Asha Rao');
    const left = within(await drawer.findByRole('list', { name: 'What is left' }));
    expect(left.getAllByRole('listitem')).toHaveLength(1);
    expect(left.getByText('13.5 days left')).toBeInTheDocument();
    expect(left.getByText('2 from last year, 11.5 added this year')).toBeInTheDocument();
    const lines = within(drawer.getByRole('table', { name: 'Lines of the leave year' })).getAllByRole('row').slice(1).map((one) => one.textContent);
    expect(lines).toEqual([
      `1 Jan ${YEAR}CasualFrom last yearNot confirmed yet+22`,
      `1 Jan ${YEAR}CasualGiven+1214`,
      expect.stringMatching(new RegExp(`^3 Feb ${YEAR}CasualChanged by handCounted twiceMeena, 3 Feb ${YEAR}, .*-0.513.5$`)),
    ]);
    fireEvent.click(drawer.getAllByRole('button', { name: 'Close' })[0]);
    await waitFor(() => expect(address()).toBe('/hr/leave/balances'));
  });

  it('leads from anywhere on a line of a leave to that leave, and nowhere from other lines', async () => {
    answers['/hr-leave/balances/e1'] = () => person({ lines: [line({ kind: 'TAKEN', days: -1, after: 9, requestId: 'r7' }), line({ id: 'l2' })] });
    const drawer = await openPerson();
    const [, taken, given] = within(drawer.getByRole('table', { name: 'Lines of the leave year' })).getAllByRole('row');
    expect(given).not.toHaveAttribute('tabindex');
    fireEvent.click(within(taken).getAllByRole('cell')[0]);
    await waitFor(() => expect(address()).toBe('/hr/leave/requests?open=r7'));
  });

  it('says how much leave lies ahead, and leads from a line to its leave', async () => {
    answers['/hr-leave/balances'] = () => [row('e1', 'Asha Rao', { balances: [balance(CASUAL, { left: 9, comingLeave: 3 })] })];
    answers['/hr-leave/balances/e1'] = () => person({ balances: [balance(CASUAL, { left: 9, comingLeave: 3 })], lines: [line({ kind: 'TAKEN', days: -1, after: 9, requestId: 'r7' }), line({ id: 'l2' })] });
    open('/hr/leave/balances');
    expect(await screen.findByText('3 days coming')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Asha Rao' }));
    const drawer = await window_('Asha Rao');
    expect(await drawer.findByText('3 days of coming leave are taken off already')).toBeInTheDocument();
    expect(drawer.getByRole('link', { name: 'Taken' })).toHaveAttribute('href', '/hr/leave/requests?open=r7');
    expect(drawer.queryByRole('link', { name: 'Given' })).not.toBeInTheDocument();
  });

  it('shows another leave year, which stands in the address', async () => {
    answers['/hr-leave/balances/e1'] = ({ year }) => person(year === YEAR - 1 ? { year: { year: YEAR - 1, from: STARTED, to: `${YEAR - 1}-12-31` }, lines: [] } : {});
    const drawer = await openPerson();
    choose(drawer.getByRole('combobox', { name: /Leave year/ }), String(YEAR - 1));
    // The old lines stay until the others are there.
    expect(drawer.getByRole('table', { name: 'Lines of the leave year' })).toBeInTheDocument();
    expect(await drawer.findByText('Nothing in this leave year.')).toBeInTheDocument();
    expect(address()).toBe(`/hr/leave/balances?open=e1&year=${YEAR - 1}`);
  });

  it('says beside its type what to put right after a corrected joining day, also for a type without a balance', async () => {
    const [here, there] = ['The 12 days of 1 January do not fit the joining day any more. Take them off here.', 'The 3 days of 1 May do not fit the joining day any more.'];
    answers['/hr-leave/balances/e1'] = () => person({ noJoiningDay: true, misplaced: [{ typeId: 'casual', text: here }, { typeId: 'study', text: there }, { typeId: 'marriage', text: there }] });
    answers['/hr-leave/types'] = () => [EARNED, CASUAL, type('study', { kind: 'OTHER', name: 'Study leave' }), type('marriage', { kind: 'OTHER', name: 'Marriage leave' })];
    const drawer = await openPerson();
    const [earned, casual] = within(drawer.getByRole('list', { name: 'What is left' })).getAllByRole('listitem');
    expect(within(earned).queryByText(here)).not.toBeInTheDocument();
    expect(within(casual).getByText(here)).toBeInTheDocument();
    expect(drawer.getAllByText(there)).toHaveLength(2);
    expect(drawer.getByText('Study leave: to put right by hand')).toBeInTheDocument();
    expect(drawer.getByText('Marriage leave: to put right by hand')).toBeInTheDocument();
    expect(drawer.getByText('The waiting time counts as over.')).toBeInTheDocument();
  });

  it('lets HR take back the opening balance of somebody who turned out to have joined later', async () => {
    const texts = ['Asha Rao did not work here on 1 January, so the opening balance of 30 days does not fit any more. Set it to 0.', 'The 12 days of 1 January do not fit the joining day any more.'];
    answers['/hr-leave/balances/e1'] = () => person({ opening: { day: STARTED, days: [{ typeId: 'casual', days: 30 }] }, misplaced: texts.map((text) => ({ typeId: 'casual', text })) });
    const drawer = await openPerson();
    const casual = within(within(drawer.getByRole('list', { name: 'What is left' })).getAllByRole('listitem')[1]);
    for (const text of texts) expect(casual.getByText(text)).toBeInTheDocument();
    press(drawer, 'Opening balance');
    const dialog = await window_('Opening balance');
    expect(dialog.queryByLabelText('Earned leave')).not.toBeInTheDocument();
    type_(dialog.getByLabelText('Casual leave'), '0');
    press(dialog, 'Save');
    await waitFor(() => expect(api.put).toHaveBeenCalledWith('/hr-leave/opening/e1', { days: [{ typeId: 'casual', was: 30, days: 0 }] }));
  });

  it('has no buttons on the own record, and one sentence why', async () => {
    answers['/hr-leave/balances/e1'] = () => person({ canChange: false });
    const drawer = await openPerson();
    expect(drawer.getByText('This is your own record. Only the Owner can change your balance.')).toBeInTheDocument();
    expect(drawer.queryByRole('button', { name: /Opening balance|Add or take/ })).not.toBeInTheDocument();
  });

  it('is only to look at during support access, and is not called their own record', async () => {
    setActiveSupportSessionId('s1');
    answers['/hr-leave/balances/e1'] = () => person({ canChange: false });
    const drawer = await openPerson();
    expect(drawer.getByText('You can look at these days, but not change them.')).toBeInTheDocument();
    expect(drawer.queryByText(/own record/)).not.toBeInTheDocument();
  });

  it('says so when somebody has no days, such as before they join', async () => {
    answers['/hr-leave/balances/e1'] = () => person({ balances: [], lines: [], opening: null });
    open('/hr/leave/balances?open=e1');
    const drawer = await window_('Asha Rao');
    expect(await drawer.findByText('This person has no days of leave here.')).toBeInTheDocument();
    expect(drawer.queryByRole('list', { name: 'What is left' })).not.toBeInTheDocument();
  });

  it('has no opening balance for somebody who did not work here on the first day', async () => {
    answers['/hr-leave/balances/e1'] = () => person({ opening: null });
    const drawer = await openPerson();
    expect(drawer.getByRole('button', { name: 'Add or take days' })).toBeInTheDocument();
    expect(drawer.queryByRole('button', { name: 'Opening balance' })).not.toBeInTheDocument();
  });

  it('takes days away with a reason, the same key for the same entry, and shows the year of the day', async () => {
    api.post.mockRejectedValueOnce(new Error('Network Error')).mockRejectedValueOnce(refusal(409, 'BELOW_ZERO', 'At most 4.5 days can be taken away.', { field: 'days', most: 4.5 }));
    api.post.mockResolvedValue(ok(person({ year: { year: YEAR - 1, from: STARTED, to: `${YEAR - 1}-12-31` } })));
    const drawer = await openPerson();
    press(drawer, 'Add or take days');
    const dialog = await window_('Add or take days');
    expect(optionsOf(dialog.getByRole('combobox', { name: /Leave type/ }))).toEqual(['Earned leave', 'Casual leave']);
    press(dialog, 'Save');
    expect(dialog.getByRole('combobox', { name: /Leave type/ })).toHaveAccessibleDescription('Choose a leave type from the list.');
    expect(dialog.getByLabelText('Reason')).toHaveAccessibleDescription('Write why.');
    choose(dialog.getByRole('combobox', { name: /Leave type/ }), 'Casual leave');
    fireEvent.click(dialog.getByRole('radio', { name: 'Take days away' }));
    type_(dialog.getByLabelText('Days'), '5');
    type_(dialog.getByLabelText('Reason'), ' Counted twice ');
    press(dialog, 'Save');
    expect(await dialog.findByText(/Could not reach the API/)).toBeInTheDocument();
    press(dialog, 'Save');
    await waitFor(() => expect(dialog.getByLabelText('Days')).toHaveAccessibleDescription('At most 4.5 days can be taken away.'));
    type_(dialog.getByLabelText('Days'), '4.5');
    press(dialog, 'Save');
    await waitFor(() => expect(address()).toBe(`/hr/leave/balances?open=e1&year=${YEAR - 1}`));
    const [first, second, third] = api.post.mock.calls.map(([, body]) => body);
    expect(api.post.mock.calls[0][0]).toBe('/hr-leave/balances/e1/lines');
    expect(first).toEqual({ key: expect.stringMatching(/^[0-9a-f-]{36}$/), typeId: 'casual', days: -5, day: TODAY, reason: 'Counted twice' });
    expect(second).toEqual(first);
    expect(third.days).toBe(-4.5);
    expect(third.key).not.toBe(first.key);
    expect(screen.queryByRole('dialog', { name: 'Add or take days' })).not.toBeInTheDocument();
    expect(toast.success).toHaveBeenCalledWith('4.5 days taken away', expect.anything());
  });

  it('asks for a day until which a day off that is owed must be given, and only then sends one', async () => {
    answers['/hr-leave/types'] = () => [OWED, type('old', { kind: 'OTHER', name: 'Old leave', archived: true })];
    answers['/hr-leave/balances/e1'] = () => person({ balances: [balance(OWED), balance(type('old'))], lateDays: 1 });
    const drawer = await openPerson();
    expect(drawer.getByText('1 day should have been given by now')).toBeInTheDocument();
    press(drawer, 'Add or take days');
    const dialog = await window_('Add or take days');
    type_(dialog.getByLabelText('Day'), '2026-11-15');
    expect(dialog.getByLabelText('To be given by')).toHaveValue('2027-01-31');
    type_(dialog.getByLabelText('To be given by'), '2027-01-10');
    type_(dialog.getByLabelText('Days'), '1');
    type_(dialog.getByLabelText('Reason'), 'Worked on Sunday');
    press(dialog, 'Save');
    await waitFor(() => expect(api.post).toHaveBeenLastCalledWith(expect.anything(), expect.objectContaining({ typeId: 'owed', days: 1, day: '2026-11-15', giveBy: '2027-01-10' })));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Add or take days' })).not.toBeInTheDocument());
    press(drawer, 'Add or take days');
    const again = await window_('Add or take days');
    fireEvent.click(again.getByRole('radio', { name: 'Take days away' }));
    expect(again.queryByLabelText('To be given by')).not.toBeInTheDocument();
  });

  it('sends the opening balance with the numbers it showed, an empty field as 0, and puts a refusal at its type', async () => {
    api.put.mockRejectedValueOnce(refusal(409, 'BELOW_ZERO', 'At least 4 days. Otherwise a balance falls below zero.', { field: 'days', typeId: 'earned', least: 4 }));
    const drawer = await openPerson();
    press(drawer, 'Opening balance');
    const dialog = await window_('Opening balance');
    expect(dialog.getByText(/What Asha Rao has left at the start of 1 Jan/)).toBeInTheDocument();
    type_(dialog.getByLabelText('Earned leave'), '7.125');
    press(dialog, 'Save');
    expect(dialog.getByLabelText('Earned leave')).toHaveAccessibleDescription('Type a number from 0 to 365 with at most two decimals.');
    expect(api.put).not.toHaveBeenCalled();
    type_(dialog.getByLabelText('Earned leave'), '3.25');
    press(dialog, 'Save');
    await waitFor(() => expect(api.put).toHaveBeenCalledWith('/hr-leave/opening/e1', { days: [{ typeId: 'earned', was: 7, days: 3.25 }, { typeId: 'casual', was: null, days: 0 }] }));
    await waitFor(() => expect(dialog.getByLabelText('Earned leave')).toHaveAccessibleDescription(/At least 4 days/));
  });

  it('does not write over an opening balance that somebody else entered: only "Reload" takes in their number', async () => {
    api.put.mockRejectedValue(refusal(409, 'CHANGED_MEANWHILE', 'Meena changed this.', { typeId: 'casual', by: 'Meena', at: '2026-12-24T05:12:00Z' }));
    const drawer = await openPerson();
    press(drawer, 'Opening balance');
    const dialog = await window_('Opening balance');
    type_(dialog.getByLabelText('Earned leave'), '8');
    answers['/hr-leave/balances/e1'] = () => person({ opening: { day: STARTED, days: [{ typeId: 'earned', days: 7 }, { typeId: 'casual', days: 2 }] } });
    const before = asked('/hr-leave/balances/e1').length;
    press(dialog, 'Save');
    expect(await dialog.findByText(/^Changed by Meena/)).toBeInTheDocument();
    await waitFor(() => expect(asked('/hr-leave/balances/e1').length).toBeGreaterThan(before));
    press(dialog, 'Save');
    await waitFor(() => expect(api.put).toHaveBeenCalledTimes(2));
    expect(api.put.mock.calls[1][1].days[1]).toEqual({ typeId: 'casual', was: null, days: 0 });
    fireEvent.click(await dialog.findByRole('button', { name: 'Reload' }));
    await waitFor(() => expect(dialog.getByLabelText('Casual leave')).toHaveValue('2'));
    expect(dialog.getByLabelText('Earned leave')).toHaveValue('8');
    api.put.mockResolvedValue(ok(person()));
    press(dialog, 'Save');
    await waitFor(() => expect(api.put).toHaveBeenLastCalledWith('/hr-leave/opening/e1', { days: [{ typeId: 'earned', was: 7, days: 8 }, { typeId: 'casual', was: 2, days: 2 }] }));
  });

  it('asks for the two settings again after a balance was entered, because it closes them, and for the history', async () => {
    const readAgain = vi.spyOn(QueryClient.prototype, 'invalidateQueries');
    api.put.mockResolvedValue(ok(person()));
    const drawer = await openPerson();
    press(drawer, 'Opening balance');
    const before = asked('/hr-settings').length;
    press(await window_('Opening balance'), 'Save');
    await waitFor(() => expect(asked('/hr-settings').length).toBeGreaterThan(before));
    expect(readAgain).toHaveBeenCalledWith({ queryKey: ['hr-history'] });
    readAgain.mockRestore();
  });
});

describe('the opening balances from Excel', () => {
  const result = (patch: object = {}) => ({ checked: 'c1', people: 14, errors: 0, warnings: 0, rows: [], ...patch });
  const FILE = new File(['x'], 'balances.xlsx');
  const choose_ = async () => fireEvent.change(await screen.findByLabelText('Excel file'), { target: { files: [FILE] } });
  const sent = (what: string) => api.post.mock.calls.filter(([url]) => url === `/hr-leave/opening/${what}`).map(([, form]) => Object.fromEntries((form as FormData).entries()));
  let save: () => unknown;
  beforeEach(() => {
    save = () => ({ people: 14, changed: 12 });
    api.post.mockImplementation(async (url: string) => ok(url.endsWith('/check') ? result() : save()));
  });

  it('says what the numbers are, and saves after a question', async () => {
    open('/hr/leave/balances/import');
    expect(await screen.findByText(`What each person has left at the start of 1 Jan ${YEAR - 1}, before the days given on that day. Without the days of ${YEAR - 1}.`)).toBeInTheDocument();
    expect(screen.getByText(/It has a row for each person who works here on the first day, .* One file can hold at most 500 people\./)).toBeInTheDocument();
    await choose_();
    fireEvent.click(await screen.findByRole('button', { name: 'Save all' }));
    const question = await window_('Save the opening balances of 14 people?');
    expect(question.getByText(/are corrected, not added/)).toBeInTheDocument();
    press(question, 'Save them');
    expect(await screen.findByText('Opening balances of 14 people saved')).toBeInTheDocument();
    expect(screen.getByText('12 people had no number before, or another one.')).toBeInTheDocument();
    expect(sent('save')).toEqual([{ file: expect.any(File), checked: 'c1', key: expect.stringMatching(/^[0-9a-f-]{36}$/) }]);
    expect(screen.getByRole('link', { name: 'Open the balances' })).toHaveAttribute('href', '/hr/leave/balances');
  });

  it('shows the problems of each row, and offers no save while there is an error', async () => {
    const problem = { column: 'Casual leave', code: 'BAD_DAYS', text: 'Type a number from 0 to 365 with at most two decimals.', kind: 'ERROR' };
    api.post.mockResolvedValue(ok(result({ errors: 1, rows: [{ row: 7, name: 'Bala Kumar', employeeCode: 'EMP-2', problems: [problem] }] })));
    open('/hr/leave/balances/import');
    await choose_();
    expect(await screen.findByText('Nothing can be saved yet: 1 error')).toBeInTheDocument();
    expect(within(screen.getByRole('table', { name: 'Problems in the file' })).getByText('Bala Kumar')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Save all' })).not.toBeInTheDocument();
  });

  it('shows the new result when something changed since the check, and saves that one with a new key', async () => {
    save = refused(409, 'CHECK_AGAIN', 'Something changed.', { checked: result({ checked: 'c2', people: 13 }) });
    open('/hr/leave/balances/import');
    await choose_();
    const saveAll = async () => { fireEvent.click(await screen.findByRole('button', { name: 'Save all' })); press(await window_(/^Save the opening balances/), 'Save them'); };
    await saveAll();
    expect(await screen.findByText('Something changed here since the check')).toBeInTheDocument();
    expect(screen.getByText('The balances of 13 people can be saved')).toBeInTheDocument();
    save = () => ({ people: 13, changed: 0 });
    await saveAll();
    expect(await screen.findByText('Every number was here already, so nothing changed.')).toBeInTheDocument();
    const [first, second] = sent('save');
    expect(second.checked).toBe('c2');
    expect(second.key).not.toBe(first.key);
  });
});

it('the change history says it in words', () => {
  const words = (field: string, from: string | null, to: string | null, action = 'LEAVE_TYPE_CHANGED') => changeText({ field, from, to }, action);
  expect(words('leaveKind', null, 'DAY_OFF_OWED')).toBe('Kind: Day off that is owed');
  expect(words('credit', 'YEARLY', 'MONTHLY')).toBe('How the days are given: Yearly → Monthly');
  expect(words('carryOver', '45', 'NO_LIMIT')).toBe('Carried over, at most: 45 → No limit');
  expect(words('forWhom', 'EVERYBODY', 'CONTRACT, INTERN')).toBe('For whom: Everybody → Contract, Intern');
  expect(words('validFrom', '2027-04-01', null)).toBe('It was to start on: 1 Apr 2027');
  expect(words('leaveDays', '7', '8.5', 'LEAVE_OPENING_SET')).toBe('Days of leave: 7 → 8.5');
  expect(words('giveBy', null, '2027-01-31', 'LEAVE_DAYS_ADJUSTED')).toBe('To be given by: 31 Jan 2027');
  expect([words('firstDay', null, '2027-01-04', 'LEAVE_RECORDED'), words('lastDay', '2027-01-06', '2027-01-05', 'LEAVE_CHANGED')]).toEqual(['First day: 4 Jan 2027', 'Last day: 6 Jan 2027 → 5 Jan 2027']);
  expect([words('leavePart', null, 'FIRST', 'LEAVE_RECORDED'), words('unpaidDays', '1', '0.5', 'LEAVE_COUNTED_AGAIN')]).toEqual(['Part of the day: The first half', 'Unpaid days: 1 → 0.5']);
  expect(words('takenOut', null, '2027-01-04, 2027-01-05', 'LEAVE_CHANGED')).toBe('Days taken out: 4 Jan 2027, 5 Jan 2027');
  expect(words('setting', null, 'LEAVE_FROM', 'SETTING_SET')).toBe('Setting: First day of leave');
  expect(words('leaveFrom', null, '2027-01-01', 'SETTING_SET')).toBe('First day of leave: 1 Jan 2027');
  expect(words('leaveYearStart', '1', '4', 'SETTING_SET')).toBe('The leave year starts on: 1 January → 1 April');
  expect(words('leaveYearStart', '4', '4', 'SETTING_SET')).toBe('The leave year starts on: 1 April');
});
