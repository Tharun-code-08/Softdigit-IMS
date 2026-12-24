import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import type { PersonCheckInRule, PersonCheckInRules } from '@/hooks/use-check-in-rules';
import { useHrDoor, type HrAccess } from '@/lib/hr-door';
import { useAuthStore } from '@/store/authStore';
import { EmployeeFormPage } from './EmployeeFormPage';
import { EmployeePage } from './EmployeePage';

// The real hooks run against a fake API, so these tests see exactly what is sent.
const api = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn(), patch: vi.fn(), delete: vi.fn() }));
vi.mock('@/api/client', () => ({ api }));
vi.mock('@/hooks/use-shops', () => ({ useShops: () => ({ data: [{ id: 's1', shopName: 'Main shop' }] }) }));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn() } }));

const main = { id: 's1', name: 'Main shop' };
const town = { id: 's2', name: 'Town shop' };
const harbour = { id: 's3', name: 'Harbour shop' };
const phoneRule: PersonCheckInRule = { id: 'r1', way: 'PHONE', shops: [town], outside: true, from: '2026-12-01', reason: 'Works in two shops' };
const hrMarks: PersonCheckInRule = { id: 'r2', way: 'HR_MARKS', shops: [], outside: false, from: '2027-01-04', reason: 'No phone' };
const start: PersonCheckInRules = { now: null, coming: [], earlier: [], under18: false, birthDateKnown: true, homeShop: main };

let rules: PersonCheckInRules;
let answers: Record<string, () => unknown>;
const ok = (data: unknown) => ({ data: { success: true, data, meta: {} } });
const refuse = (status: number, message: string, field?: string) => ({ response: { status, data: { success: false, error: { message, ...(field && { details: { field } }) } } } });
const fail = (message: string) => () => { throw refuse(500, message); };

const signIn = (...permissions: string[]) =>
  useAuthStore.setState({ user: { id: 'u1', companyId: 'co-1', shopId: 's1', email: 'a@x.test', name: 'A', role: 'INVENTORY_MANAGER', permissions } } as never);

function open(path = '/hr/employees/e1?tab=login') {
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: 30_000 } } })}>
      <MemoryRouter initialEntries={[path]}>
        <Routes>
          <Route path="/hr/employees/:id" element={<EmployeePage />} />
          <Route path="/hr/employees/:id/edit" element={<EmployeeFormPage />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}
const card = () => screen.findByTestId('check-in-card');
const inCard = async () => within(await card());
/** The value beside a label of the card. */
const value = (inside: ReturnType<typeof within>, label: string) => inside.getByText(label).nextSibling;
const press = (inside: ReturnType<typeof within>, name: string | RegExp) => fireEvent.click(inside.getByRole('button', { name }));
const type = (box: HTMLElement, text: string) => fireEvent.change(box, { target: { value: text } });
const reads = (address: string) => api.get.mock.calls.filter(([url]) => url === address).length;
const dialog = async () => within(await screen.findByRole('dialog'));
async function change() {
  open();
  fireEvent.click(await (await inCard()).findByRole('button', { name: 'Change' }));
  return dialog();
}

beforeEach(() => {
  vi.clearAllMocks();
  // Only the clock: waiting still works. It is 23 December 2026 in the company.
  vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-23T06:00:00Z') });
  signIn('employee:read', 'employee:write');
  rules = start;
  answers = {
    '/employees/e1': () => ({ id: 'e1', employeeCode: 'EMP-1', name: 'Asha Rao', status: 'ACTIVE', isActive: true, dateOfBirth: null, shop: { id: 's1', shopName: 'Main shop' } }),
    '/employees/departments': () => [],
    '/hr-setup/available': () => ({ available: true }),
    '/hr-shops': () => [harbour, main, town],
    '/check-in-rules/e1': () => rules,
    '/staff-logins/available': () => ({ available: false }),
    '/staff-logins/e1': () => ({ employeeId: 'e1', name: 'Asha Rao', phone: null, state: 'NOT_INVITED', problems: [], working: true, numberChanged: false, numberProven: false, invitedAt: null, expiresAt: null, joinedAt: null, phoneWaiting: false }),
    '/hr-history': () => [],
  };
  api.get.mockImplementation(async (url: string) => {
    if (!(url in answers)) throw new Error(`unexpected GET ${url}`);
    return ok(answers[url]());
  });
  api.post.mockResolvedValue(ok(phoneRule));
  api.patch.mockResolvedValue(ok({ id: 'e1', sameNameAs: [] }));
  api.delete.mockResolvedValue(ok({ ok: true }));
});
afterEach(() => { vi.useRealTimers(); useHrDoor.setState({ access: null }); });

describe('when the card shows', () => {
  it('opens the tab for it alone, for somebody who may only look, without a button and without asking for the login', async () => {
    signIn('employee:read');
    rules = { ...start, now: { ...phoneRule, reason: null }, coming: [{ ...hrMarks, reason: null }] };
    open('/hr/employees/e1');
    fireEvent.mouseDown(await screen.findByRole('tab', { name: 'Login and phones' }), { button: 0 });
    const shown = await inCard();
    expect(await shown.findByText('From 4 Jan 2027: HR marks the days')).toBeInTheDocument();
    expect(shown.queryByRole('button')).not.toBeInTheDocument();
    expect(shown.queryByText(/Reason/)).not.toBeInTheDocument();
    expect(screen.queryByTestId('login-panel')).not.toBeInTheDocument();
    expect(api.get.mock.calls.map(([url]) => url).filter((url) => url.startsWith('/staff-logins'))).toEqual([]);
  });

  it.each([
    ['only looks where just the Owner and HR change staff', false, 'u9'],
    ['only looks at their own record', true, 'u1'],
    ['changes it for somebody else', true, 'u9'],
  ])('with an HR role: somebody %s', async (what, changePeople, userId) => {
    useHrDoor.setState({ access: { applies: true, state: 'OPEN', codeUntil: null, lockMinutes: 30, can: { changePeople }, twoStep: null } satisfies HrAccess });
    answers['/employees/e1'] = () => ({ id: 'e1', employeeCode: 'EMP-1', name: 'Asha Rao', status: 'ACTIVE', isActive: true, dateOfBirth: null, shop: null, user: { id: userId, name: 'A' } });
    open();
    const shown = await inCard();
    expect(await shown.findByText('By phone')).toBeInTheDocument();
    expect(shown.queryByRole('button', { name: 'Change' }) !== null).toBe(what.startsWith('changes'));
  });

  it('is not there while attendance is switched off', async () => {
    answers['/hr-setup/available'] = () => ({ available: false });
    answers['/staff-logins/available'] = () => ({ available: true });
    open();
    expect(await screen.findByTestId('login-panel')).toBeInTheDocument();
    expect(screen.queryByTestId('check-in-card')).not.toBeInTheDocument();
    expect(reads('/check-in-rules/e1')).toBe(0);
  });

  it('does not ask for the switch without the right to see staff', async () => {
    signIn('payroll:read');
    open();
    expect(await screen.findByRole('tab', { name: 'Overview' })).toBeInTheDocument();
    expect(screen.queryByRole('tab', { name: 'Login and phones' })).not.toBeInTheDocument();
    expect(reads('/hr-setup/available')).toBe(0);
  });

  it('says beside the login that it could not find out whether attendance is on, and tries again', async () => {
    answers['/hr-setup/available'] = fail('Server trouble');
    answers['/staff-logins/available'] = () => ({ available: true });
    open();
    expect(await screen.findByText('Server trouble')).toBeInTheDocument();
    expect(await screen.findByTestId('login-panel')).toBeInTheDocument();
    answers['/hr-setup/available'] = () => ({ available: true });
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await card()).toBeInTheDocument();
    expect(screen.queryByText('Server trouble')).not.toBeInTheDocument();
  });

  it('says so also to somebody who may only look, and stays while it tries again', async () => {
    signIn('employee:read');
    answers['/hr-setup/available'] = fail('Server trouble');
    open();
    expect(await screen.findByText('Server trouble')).toBeInTheDocument();
    let answer = () => {};
    api.get.mockImplementationOnce(() => new Promise((done) => { answer = () => done(ok({ available: true })); }));
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    await waitFor(() => expect(screen.queryByText('Server trouble')).not.toBeInTheDocument());
    expect(screen.getByRole('tab', { name: 'Login and phones' })).toHaveAttribute('data-state', 'active');
    answer();
    expect(await card()).toBeInTheDocument();
  });

  it('stays when the login does not load', async () => {
    answers['/staff-logins/e1'] = fail('Login trouble');
    open();
    expect(await screen.findByText('Login trouble')).toBeInTheDocument();
    expect(value(await inCard(), 'Today')).toHaveTextContent('By phone');
  });

  it('says that it did not load, and tries again', async () => {
    answers['/check-in-rules/e1'] = fail('Server trouble');
    open();
    const shown = await inCard();
    expect(await shown.findByText('The way of checking in did not load')).toBeInTheDocument();
    expect(shown.queryByRole('button', { name: 'Change' })).not.toBeInTheDocument();
    answers['/check-in-rules/e1'] = () => rules;
    press(shown, 'Try again');
    expect(await shown.findByText('Main shop (home shop, always allowed)')).toBeInTheDocument();
    expect(shown.queryByText('Server trouble')).not.toBeInTheDocument();
  });
});

describe('what the card says', () => {
  it('without a rule: by phone, at the home shop', async () => {
    open();
    const shown = await inCard();
    expect(await shown.findByText(/This holds for everybody until HR sets something else/)).toBeInTheDocument();
    expect(value(shown, 'Today')).toHaveTextContent('By phone');
    expect(value(shown, 'Allowed shops')).toHaveTextContent(/^Main shop \(home shop, always allowed\)$/);
    expect(value(shown, 'Also outside the shop')).toHaveTextContent('No, the rule of the home shop decides');
    for (const label of ['From which day', 'Reason']) expect(shown.queryByText(label)).not.toBeInTheDocument();
    expect(shown.queryByText('The birth date is missing')).not.toBeInTheDocument();
  });

  it('by phone, with other shops and outside. The home shop is named once', async () => {
    rules = { ...start, now: { ...phoneRule, shops: [main, town] } };
    open();
    const shown = await inCard();
    expect(await shown.findByText('Main shop (home shop, always allowed), Town shop')).toBeInTheDocument();
    expect(value(shown, 'Also outside the shop')).toHaveTextContent(/^Yes$/);
    expect(value(shown, 'From which day')).toHaveTextContent('1 Dec 2026');
    expect(value(shown, 'Reason')).toHaveTextContent('Works in two shops');
  });

  it.each([['HR_MARKS', 'HR marks the days', /never asks for location or camera/], ['NOT_NEEDED', 'No check-in needed', /present on every working day/]] as const)('%s: no word about shops', async (way, title, body) => {
    rules = { ...start, now: { ...hrMarks, way } };
    open();
    const shown = await inCard();
    expect(await shown.findByText(title)).toBeInTheDocument();
    expect(shown.getByText(body)).toBeInTheDocument();
    for (const label of ['Allowed shops', 'Also outside the shop']) expect(shown.queryByText(label)).not.toBeInTheDocument();
  });

  it('without a home shop says that a check-in counts anywhere, and names no rule of a shop', async () => {
    rules = { ...start, homeShop: null };
    const window = await change();
    expect(value(await inCard(), 'Allowed shops')).toHaveTextContent(/^Anywhere, because this person has no home shop$/);
    expect(window.getByText('Anywhere, because this person has no home shop.')).toBeInTheDocument();
    expect(await window.findAllByRole('checkbox')).toHaveLength(4);
    expect(window.getByRole('checkbox', { name: 'Also outside the shop' })).toBeInTheDocument();
    expect(screen.queryByText(/the rule of the home shop decides/)).not.toBeInTheDocument();
  });

  it('without a home shop it is anywhere also when the rule names other shops', async () => {
    rules = { ...start, homeShop: null, now: { ...phoneRule, outside: false } };
    open();
    const shown = await inCard();
    expect(await shown.findByText('Anywhere, because this person has no home shop')).toBeInTheDocument();
    expect(shown.queryByText('Also outside the shop')).not.toBeInTheDocument();
  });

  it('under 18: HR marks the days whatever is set, why, and no way to change it', async () => {
    rules = { ...start, under18: true, now: phoneRule, coming: [hrMarks] };
    open();
    const shown = await inCard();
    expect(await shown.findByText('This person is under 18, so this cannot be changed. HR always marks their days, and the app never asks for location or camera.')).toBeInTheDocument();
    expect(shown.getByText('HR marks the days')).toBeInTheDocument();
    expect(shown.getByText('Set here, but not used before the 18th birthday: By phone, also at Town shop, also outside the shop.')).toBeInTheDocument();
    expect(shown.getByText('It counts only from the 18th birthday on.')).toBeInTheDocument();
    expect(shown.queryByText('Today')).not.toBeInTheDocument();
    expect(shown.getAllByRole('button').map((button) => button.textContent)).toEqual(['Take it back']);
  });

  it('under 18 with nothing set says what comes on the birthday', async () => {
    rules = { ...start, under18: true };
    open();
    expect(await (await inCard()).findByText('From the 18th birthday on they check in by phone, and this can be changed.')).toBeInTheDocument();
  });

  it('says that the birth date is missing, and reads the card again after it was added', async () => {
    rules = { ...start, birthDateKnown: false };
    open();
    const shown = await inCard();
    expect(await shown.findByText('The birth date is missing')).toBeInTheDocument();
    expect(shown.getByRole('button', { name: 'Change' })).toBeInTheDocument();
    fireEvent.click(shown.getByRole('link', { name: 'Add it' }));
    type(await screen.findByLabelText('Date of birth'), '2010-05-01');
    rules = { ...start, under18: true };
    fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));
    await waitFor(() => expect(api.patch).toHaveBeenCalledWith('/employees/e1', { dateOfBirth: '2010-05-01' }));
    fireEvent.mouseDown(await screen.findByRole('tab', { name: 'Login and phones' }), { button: 0 });
    expect(await (await inCard()).findByText(/This person is under 18/)).toBeInTheDocument();
    expect(screen.queryByText('The birth date is missing')).not.toBeInTheDocument();
  });

  it('gives somebody who may only look no link to the form', async () => {
    signIn('employee:read');
    rules = { ...start, birthDateKnown: false };
    open();
    const shown = await inCard();
    expect(await shown.findByText('The birth date is missing')).toBeInTheDocument();
    expect(shown.queryByRole('link')).not.toBeInTheDocument();
  });
});

describe('changing it', () => {
  it('opens filled in, does not offer the home shop, and sends everything', async () => {
    rules = { ...start, now: { ...phoneRule, shops: [main, town] } };
    const window = await change();
    expect(window.getByText('Asha Rao. Now “By phone, also at Town shop, also outside the shop”')).toBeInTheDocument();
    expect(window.getByRole('radio', { name: /By phone/ })).toBeChecked();
    expect(window.getByText('Main shop is the home shop. They can always check in there.')).toBeInTheDocument();
    const shops = within(window.getByRole('group', { name: 'Other allowed shops' }));
    fireEvent.click(await shops.findByRole('checkbox', { name: 'Harbour shop' }));
    expect(shops.getAllByRole('checkbox')).toHaveLength(2);
    expect(shops.getByRole('checkbox', { name: 'Town shop' })).toBeChecked();
    expect(window.getByLabelText('From which day')).toHaveValue('2026-12-23');
    type(window.getByLabelText('Reason'), '  Helps at the harbour ');
    expect(api.post).not.toHaveBeenCalled();
    press(window, 'Save');
    await waitFor(() => expect(api.post.mock.calls).toEqual([['/check-in-rules/e1', { way: 'PHONE', shopIds: ['s2', 's3'], outside: true, from: '2026-12-23', reason: 'Helps at the harbour' }]]));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
  });

  it('sends no shops with another way, but keeps them while choosing', async () => {
    rules = { ...start, now: phoneRule };
    const window = await change();
    fireEvent.click(window.getByRole('radio', { name: /HR marks the days/ }));
    expect(window.queryByRole('checkbox')).not.toBeInTheDocument();
    fireEvent.click(window.getByRole('radio', { name: /By phone/ }));
    expect(window.getByRole('checkbox', { name: 'Town shop' })).toBeChecked();
    fireEvent.click(window.getByRole('radio', { name: /No check-in needed/ }));
    type(window.getByLabelText('From which day'), '2027-02-01');
    type(window.getByLabelText('Reason'), 'Manager');
    press(window, 'Save');
    await waitFor(() => expect(api.post).toHaveBeenCalledWith('/check-in-rules/e1', { way: 'NOT_NEEDED', shopIds: [], outside: false, from: '2027-02-01', reason: 'Manager' }));
  });

  it('keeps a shop that is closed by now where it can be taken out', async () => {
    rules = { ...start, now: { ...phoneRule, shops: [{ id: 's9', name: 'Closed shop' }] } };
    const window = await change();
    await window.findByRole('checkbox', { name: 'Harbour shop' });
    fireEvent.click(window.getByRole('checkbox', { name: 'Closed shop' }));
    type(window.getByLabelText('Reason'), 'Closed');
    press(window, 'Save');
    await waitFor(() => expect(api.post).toHaveBeenCalledWith('/check-in-rules/e1', expect.objectContaining({ shopIds: [] })));
  });

  it('goes to the first field with a problem, which can lie outside the part on screen, and leaves it alone while typing', async () => {
    const window = await change();
    press(window, 'Save');
    expect(window.getByLabelText('Reason')).toHaveFocus();
    window.getByLabelText('From which day').focus();
    type(window.getByLabelText('From which day'), '2026-12-28');
    expect(window.getByLabelText('From which day')).toHaveFocus();
  });

  it('asks for a day and a reason before it sends anything', async () => {
    const window = await change();
    type(window.getByLabelText('From which day'), '');
    press(window, 'Save');
    expect(window.getByLabelText('From which day')).toHaveAccessibleDescription('Choose the first day.');
    expect(window.getByLabelText('Reason')).toHaveAccessibleDescription('Write why.');
    type(window.getByLabelText('From which day'), '0026-12-01');
    press(window, 'Save');
    expect(window.getByLabelText('From which day')).toHaveAccessibleDescription(/four digits/);
    expect(api.post).not.toHaveBeenCalled();
  });

  it('says what the new line does to the others', async () => {
    rules = { ...start, now: phoneRule, coming: [hrMarks] };
    const window = await change();
    const stays = 'Already set: from 4 Jan 2027 “HR marks the days”. That stays.';
    expect(window.getByText(stays)).toBeInTheDocument();
    type(window.getByLabelText('From which day'), '2027-01-04');
    expect(window.getByText('This replaces the change already set for 4 Jan 2027: “HR marks the days”.')).toBeInTheDocument();
    type(window.getByLabelText('From which day'), '2026-11-15');
    expect(window.getByText(`From 1 Dec 2026 “By phone, also at Town shop, also outside the shop” stays. To replace it, choose that day. ${stays}`)).toBeInTheDocument();
  });

  it('names every older line that ends the new one', async () => {
    rules = { ...start, earlier: [{ ...hrMarks, id: 'r0', from: '2026-11-10' }], now: phoneRule };
    const window = await change();
    const now = 'From 1 Dec 2026 “By phone, also at Town shop, also outside the shop” stays.';
    type(window.getByLabelText('From which day'), '2026-11-01');
    expect(window.getByText(`From 10 Nov 2026 “HR marks the days” stays. ${now} To replace one, choose its day.`)).toBeInTheDocument();
    type(window.getByLabelText('From which day'), '2026-11-10');
    expect(window.getByText(`This replaces the line of 10 Nov 2026: “HR marks the days”. ${now} To replace it, choose that day.`)).toBeInTheDocument();
    type(window.getByLabelText('From which day'), '2026-11-11');
    expect(window.getByText(`${now} To replace it, choose that day.`)).toBeInTheDocument();
  });

  it.each([
    ['way', 'Under 18, HR always marks the days.'], ['shopIds', 'Choose shops from the list.'], ['outside', 'Only with a check-in by phone.'], ['from', 'Choose a day from 1 November 2026.'], ['reason', 'The reason is too long.'], [undefined, 'Attendance is not switched on.'],
  ])("shows the server's sentence once, for the field %s", async (field, message) => {
    api.post.mockRejectedValue(refuse(400, message, field));
    const window = await change();
    await window.findByRole('checkbox', { name: 'Town shop' });
    type(window.getByLabelText('Reason'), 'Why');
    press(window, 'Save');
    expect(await window.findByRole('alert')).toHaveTextContent(message);
    const box = { from: 'From which day', reason: 'Reason' }[field ?? ''];
    if (box) expect(window.getByLabelText(box)).toHaveAccessibleDescription(message);
  });

  it('shows a refusal about shops in the window when the shops are not on it', async () => {
    api.post.mockRejectedValue(refuse(400, 'No shops here.', 'shopIds'));
    const window = await change();
    fireEvent.click(window.getByRole('radio', { name: /HR marks the days/ }));
    type(window.getByLabelText('Reason'), 'Why');
    press(window, 'Save');
    expect(await window.findByText('No shops here.')).toBeInTheDocument();
  });

  it('says that the shops did not load, and tries again', async () => {
    answers['/hr-shops'] = fail('No shops now');
    const window = await change();
    expect(await window.findByText('No shops now')).toBeInTheDocument();
    answers['/hr-shops'] = () => [main, town];
    press(window, 'Try again');
    expect(await window.findByRole('checkbox', { name: 'Town shop' })).toBeInTheDocument();
  });

  it('reads the card and the history again after a save, and gives the keyboard back', async () => {
    open('/hr/employees/e1?tab=history');
    await waitFor(() => expect(reads('/hr-history')).toBe(1));
    fireEvent.mouseDown(await screen.findByRole('tab', { name: 'Login and phones' }), { button: 0 });
    const button = await (await inCard()).findByRole('button', { name: 'Change' });
    button.focus();
    await userEvent.setup().keyboard('{Enter}');
    const window = await dialog();
    type(window.getByLabelText('Reason'), 'No phone');
    rules = { ...start, now: { ...hrMarks, from: '2026-12-23' } };
    press(window, 'Save');
    const shown = await inCard();
    await waitFor(() => expect(value(shown, 'Today')).toHaveTextContent('HR marks the days'));
    expect(button).toHaveFocus();
    fireEvent.mouseDown(screen.getByRole('tab', { name: 'History' }), { button: 0 });
    await waitFor(() => expect(reads('/hr-history')).toBe(2));
  });
});

describe('a coming change', () => {
  beforeEach(() => { rules = { ...start, coming: [hrMarks] }; });

  it('is taken back after asking, with the reason when that is refused', async () => {
    open();
    const shown = await inCard();
    expect(await shown.findByText('Reason: No phone')).toBeInTheDocument();
    press(shown, 'Take it back: the change from 4 Jan 2027');
    const window = await dialog();
    expect(window.getByText('From 4 Jan 2027 it was to be “HR marks the days”. Without this change it stays as it is before that day.')).toBeInTheDocument();
    expect(api.delete).not.toHaveBeenCalled();
    api.delete.mockRejectedValueOnce(refuse(409, 'This change has started.'));
    press(window, 'Take back');
    expect(await window.findByText('This change has started.')).toBeInTheDocument();
    rules = start;
    press(window, 'Take back');
    await waitFor(() => expect(api.delete).toHaveBeenLastCalledWith('/check-in-rules/e1/r2'));
    await waitFor(() => expect(shown.queryByText(/4 Jan 2027/)).not.toBeInTheDocument());
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('gives the keyboard to the card when the change is gone', async () => {
    open();
    (await (await inCard()).findByRole('button', { name: /^Take it back/ })).focus();
    await userEvent.setup().keyboard('{Enter}');
    rules = start;
    press(await dialog(), 'Take back');
    await waitFor(() => expect(screen.queryByText('Take it back')).not.toBeInTheDocument());
    expect(await card()).toHaveFocus();
  });
});

describe('the change history', () => {
  const line = (action: string, changes: { field: string; from: string | null; to: string | null }[], reason: string | null = null) =>
    ({ id: action, at: '2026-12-23T06:00:00Z', action, by: 'A', employee: { id: 'e1', name: 'Asha Rao' }, runId: null, changes, reason });

  it('has words for both lines', async () => {
    answers['/hr-history'] = () => [
      line('CHECK_IN_RULE_SET', [{ field: 'way', from: 'PHONE', to: 'HR_MARKS' }, { field: 'shops', from: 'Town shop', to: 'none' }, { field: 'outside', from: 'true', to: 'false' }, { field: 'from', from: null, to: '2027-01-04' }], 'No phone'),
      line('CHECK_IN_RULE_TAKEN_BACK', [{ field: 'way', from: 'NOT_NEEDED', to: 'PHONE' }, { field: 'from', from: '2027-02-01', to: null }]),
    ];
    open('/hr/employees/e1?tab=history');
    for (const text of [
      'Way of checking in set', 'Way of checking in: By phone → HR marks the days', 'Shops: Town shop → No other shop', 'Outside the shop: Allowed → The rule of the home shop decides', 'From which day: 4 Jan 2027', 'Reason: No phone',
      'Coming way of checking in taken back', 'Way of checking in: No check-in needed → By phone', 'It was to start on: 1 Feb 2027',
    ]) expect(await screen.findByText(text)).toBeInTheDocument();
  });
});
