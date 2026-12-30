import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { toast } from 'sonner';
import type { HrSetting } from '@/hooks/use-hr-settings';
import { useAuthStore } from '@/store/authStore';
import { choose, optionsOf } from '@/test/choose';
import { addMonths } from '../data/dates';
import { changeText } from '../history/history-text';
import { HrApp } from '../HrApp';
import { companyToday } from '../payroll/payroll-format';

// The real hooks run against a fake API, so these tests see exactly what is sent.
const api = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn(), patch: vi.fn(), delete: vi.fn(), defaults: { headers: { common: {} } } }));
vi.mock('@/api/client', () => ({ api }));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn() }, Toaster: () => null }));

const FLAG = 'Flag its check-ins until HR approves the phone';
const ACCEPT = 'Approve it at once and sign the old phone out';
const start = { id: null, from: null, by: null, reason: null };
const phone = (patch: Partial<HrSetting> = {}): HrSetting => ({ key: 'NEW_PHONE', version: 0, now: { ...start, value: 'FLAG', text: FLAG }, coming: [], earlier: [], whoMayChange: 'HR', problem: null, ...patch });
const contact = (patch: Partial<HrSetting> = {}): HrSetting => ({ ...phone(), key: 'HR_CONTACT', now: { ...start, value: null, text: 'The Owner' }, ...patch });
const forgotten = (patch: Partial<HrSetting> = {}): HrSetting => ({ ...phone(), key: 'FORGOTTEN_CHECK_OUT', now: { ...start, value: 'CLOSE', text: 'Close the day' }, ...patch });
const back = (patch: Partial<HrSetting> = {}): HrSetting => ({ ...phone(), key: 'CORRECTION_DAYS', now: { ...start, value: 7, text: '7 days back' }, ...patch });
const comingLine = { id: 'l2', value: 'ACCEPT', text: ACCEPT, from: '2027-01-15', by: 'Meena', reason: 'New phones for all' };

const ok = (data: unknown) => ({ data: { success: true, data, meta: {} } });
const refusal = (status: number, code: string, message: string, details?: object) => ({ response: { status, data: { success: false, error: { code, message, details } } } });
let access: { applies: boolean; can: object };
let answers: Record<string, () => unknown>;

const signIn = (role: string, permissions = ['employee:read', 'employee:write']) =>
  useAuthStore.setState({ initialized: true, accessToken: 'token', user: { id: 'u1', companyId: 'co-1', shopId: 's1', email: 'a@x.test', name: 'Someone', role, permissions } } as never);

function open(path = '/hr/settings/company') {
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter initialEntries={[path]}><Routes><Route path="/hr/*" element={<HrApp />} /></Routes></MemoryRouter>
    </QueryClientProvider>,
  );
}
const window_ = async () => within(await screen.findByRole('dialog'));
const settingsAre = (...list: HrSetting[]) => { answers['/hr-settings'] = () => list; };

beforeEach(() => {
  vi.clearAllMocks();
  signIn('OWNER');
  access = { applies: true, can: { changePeople: true, showCode: true, approvePhone: true, giveHr: true } };
  answers = {
    '/hr-settings': () => [phone(), contact()],
    '/hr-settings/contacts': () => [{ userId: 'u1', name: 'Asha Rao', role: 'OWNER' }, { userId: 'u2', name: 'Meena', role: 'HR' }],
    '/hr-setup/available': () => ({ available: true }),
    '/employees/departments': () => [
      { id: 'd1', name: 'Sales', code: 'SAL', isActive: true, version: 3, people: 4 },
      { id: 'd2', name: 'Old store', code: null, isActive: false, version: 1, people: 0 },
    ],
  };
  api.get.mockImplementation(async (url: string) => {
    if (url === '/auth/hr-access') return ok({ ...access, state: 'OPEN', codeUntil: null, twoStep: null });
    if (url in answers) return ok(answers[url]());
    throw new Error(`no answer for ${url}`);
  });
  for (const call of [api.post, api.patch, api.delete]) call.mockResolvedValue(ok({}));
});

describe('the settings of the company', () => {
  it('shows each value, since when, what is coming and what was before', async () => {
    settingsAre(
      phone({ now: { id: 'l1', value: 'FLAG', text: FLAG, from: '2026-12-01', by: 'Asha Rao', reason: 'Two phones were lost' }, coming: [comingLine], earlier: [{ ...comingLine, id: 'l0', from: '2026-11-01', reason: 'Opening week' }] }),
      contact(),
    );
    open('/hr/settings');
    expect(await screen.findByRole('heading', { name: 'Company settings' })).toBeInTheDocument();
    expect(screen.getByText(FLAG)).toBeInTheDocument();
    expect(screen.getByText(/^Since 1 Dec(ember)? 2026, set by Asha Rao$/)).toBeInTheDocument();
    expect(screen.getByText('Reason: Two phones were lost')).toBeInTheDocument();
    expect(screen.getByText('Reason: New phones for all')).toBeInTheDocument();
    expect(screen.getByText('The Owner')).toBeInTheDocument();
    expect(screen.queryByText(/Opening week/)).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Show earlier values' }));
    expect(screen.getByText(/Opening week/)).toBeInTheDocument();
  });

  it('changes what happens with a new phone, with a reason and the version it has seen', async () => {
    settingsAre(phone({ version: 4 }), contact());
    open();
    fireEvent.click(await screen.findByRole('button', { name: 'Change what happens' }));
    const dialog = await window_();
    expect(dialog.getByRole('radio', { name: /Accept it at once/ })).toBeChecked();
    expect(dialog.getByText(/signs the old phone out, and nobody checks it/)).toBeInTheDocument();
    fireEvent.click(dialog.getByRole('button', { name: 'Save' }));
    expect(await dialog.findByText('Write why.')).toBeInTheDocument();
    expect(api.post).not.toHaveBeenCalled();

    fireEvent.change(dialog.getByLabelText('From'), { target: { value: '2027-01-15' } });
    fireEvent.change(dialog.getByLabelText('Reason'), { target: { value: '  New phones for all ' } });
    fireEvent.click(dialog.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(api.post).toHaveBeenCalledWith('/hr-settings/NEW_PHONE', { value: 'ACCEPT', from: '2027-01-15', reason: 'New phones for all', version: 4 }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(toast.success).toHaveBeenCalled();
  });

  it('says it at the day when the server refuses the day', async () => {
    api.post.mockRejectedValue(refusal(400, 'BAD_REQUEST', 'Choose a day from today on.', { field: 'from' }));
    open();
    fireEvent.click(await screen.findByRole('button', { name: 'Change what happens' }));
    const dialog = await window_();
    fireEvent.change(dialog.getByLabelText('Reason'), { target: { value: 'Why not' } });
    fireEvent.click(dialog.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(dialog.getByLabelText('From')).toHaveAccessibleDescription(/Choose a day from today on/));
  });

  it('saves nothing over somebody else’s change', async () => {
    api.post.mockRejectedValue(refusal(409, 'CHANGED_MEANWHILE', 'Meena changed this after you opened the page. Reload it.', { by: 'Meena', at: '2026-12-24T05:12:00Z' }));
    open();
    fireEvent.click(await screen.findByRole('button', { name: 'Change what happens' }));
    const dialog = await window_();
    fireEvent.change(dialog.getByLabelText('Reason'), { target: { value: 'Why not' } });
    const before = api.get.mock.calls.filter(([url]) => url === '/hr-settings').length;
    fireEvent.click(dialog.getByRole('button', { name: 'Save' }));
    expect(await dialog.findByText(/Meena changed this/)).toBeInTheDocument();
    expect(dialog.getByRole('button', { name: 'Save' })).toBeDisabled();
    await waitFor(() => expect(api.get.mock.calls.filter(([url]) => url === '/hr-settings').length).toBeGreaterThan(before));
  });

  it('changes what happens without a check-out, with the other choice chosen first', async () => {
    settingsAre(forgotten({ version: 3 }));
    open();
    fireEvent.click(await screen.findByRole('button', { name: 'Change how the day ends' }));
    const dialog = await window_();
    expect(dialog.getByRole('radio', { name: /Leave the day open/ })).toBeChecked();
    fireEvent.change(dialog.getByLabelText('From'), { target: { value: '2099-01-04' } });
    fireEvent.change(dialog.getByLabelText('Reason'), { target: { value: 'We enter the times' } });
    fireEvent.click(dialog.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(api.post).toHaveBeenCalledWith('/hr-settings/FORGOTTEN_CHECK_OUT', { value: 'LEAVE_OPEN', from: '2099-01-04', reason: 'We enter the times', version: 3 }));
    expect(changeText({ field: 'value', from: 'CLOSE', to: 'LEAVE_OPEN' })).toMatch(/Close the day.*Leave the day open/);
  });

  it('takes a whole number of days from 1 to 31 for corrections, and sends it as a number', async () => {
    settingsAre(back());
    open();
    fireEvent.click(await screen.findByRole('button', { name: 'Change the number of days' }));
    const dialog = await window_();
    const days = dialog.getByLabelText('Days back');
    expect(days).toHaveValue('7');
    fireEvent.change(dialog.getByLabelText('Reason'), { target: { value: 'Two weeks' } });
    for (const wrong of ['', '0', '32', '7.5', 'many']) {
      fireEvent.change(days, { target: { value: wrong } });
      fireEvent.click(dialog.getByRole('button', { name: 'Save' }));
      expect(await dialog.findByText('Enter a whole number from 1 to 31.')).toBeInTheDocument();
    }
    expect(api.post).not.toHaveBeenCalled();
    fireEvent.change(days, { target: { value: '14' } });
    fireEvent.click(dialog.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(api.post).toHaveBeenCalledWith('/hr-settings/CORRECTION_DAYS', { value: 14, from: companyToday(), reason: 'Two weeks', version: 0 }));
  });

  it('names the person who stands for HR, from today', async () => {
    open();
    fireEvent.click(await screen.findByRole('button', { name: 'Change the person' }));
    const dialog = await window_();
    const field = await dialog.findByRole('combobox', { name: /Who stands for HR/ });
    expect(optionsOf(field)).toEqual(['Nobody named: the Owner', 'Asha Rao, Owner', 'Meena, works for HR']);
    fireEvent.change(dialog.getByLabelText('Reason'), { target: { value: 'She runs HR' } });
    fireEvent.click(dialog.getByRole('button', { name: 'Save' }));
    expect(await dialog.findByText('Choose somebody else.')).toBeInTheDocument();
    choose(field, 'Meena, works for HR');
    fireEvent.click(dialog.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(api.post).toHaveBeenCalledWith('/hr-settings/HR_CONTACT', { value: 'u2', from: companyToday(), reason: 'She runs HR', version: 0 }));
  });

  it('says when the named person no longer works for HR, and can go back to the Owner', async () => {
    settingsAre(phone(), contact({ version: 2, problem: 'CONTACT_NOT_VALID', now: { id: 'c1', value: 'u9', text: 'Ravi', from: '2026-12-01', by: 'Asha Rao', reason: 'He ran HR' } }));
    open();
    expect(await screen.findByText('Ravi no longer works for HR')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Change the person' }));
    const dialog = await window_();
    choose(await dialog.findByRole('combobox', { name: /Who stands for HR/ }), 'Nobody named: the Owner');
    fireEvent.change(dialog.getByLabelText('Reason'), { target: { value: 'He left HR' } });
    fireEvent.click(dialog.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(api.post).toHaveBeenCalledWith('/hr-settings/HR_CONTACT', expect.objectContaining({ value: null, version: 2 })));
  });

  it('takes a coming change back after a question', async () => {
    settingsAre(phone({ version: 5, coming: [comingLine] }), contact());
    open();
    fireEvent.click(await screen.findByRole('button', { name: /^Take back the change from 15 Jan/ }));
    const dialog = await window_();
    expect(api.delete).not.toHaveBeenCalled();
    fireEvent.click(dialog.getByRole('button', { name: 'Take back' }));
    await waitFor(() => expect(api.delete).toHaveBeenCalledWith('/hr-settings/NEW_PHONE/l2', { params: { version: 5 } }));
  });

  it('lets an Admin look, but not change, where the company has an HR role', async () => {
    signIn('ADMIN');
    access = { applies: false, can: { changePeople: false } };
    settingsAre(phone({ coming: [comingLine] }), contact());
    open();
    expect(await screen.findByText(FLAG)).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByRole('button', { name: /Change|Take/ })).not.toBeInTheDocument());
  });

  it('leaves out a setting that this page does not know', async () => {
    settingsAre(phone(), { ...phone(), key: 'NOT_KNOWN_YET' as never, now: { ...start, value: 7, text: 'The 7th' } });
    open();
    expect(await screen.findByText(FLAG)).toBeInTheDocument();
    expect(screen.queryByText('The 7th')).not.toBeInTheDocument();
  });
});

describe('the face check', () => {
  const face = (patch: Partial<HrSetting> = {}): HrSetting => ({ ...phone(), key: 'FACE_CHECK', now: { ...start, value: 'OFF', text: 'No face check' }, ...patch });

  it('begins with marks only, from a day on', async () => {
    settingsAre(face({ version: 1 }));
    open();
    fireEvent.click(await screen.findByRole('button', { name: 'Change the face check' }));
    const dialog = await window_();
    expect(dialog.getByRole('radio', { name: /Only mark/ })).toBeChecked();
    fireEvent.change(dialog.getByLabelText('From'), { target: { value: '2027-02-01' } });
    fireEvent.change(dialog.getByLabelText('Reason'), { target: { value: 'A trial' } });
    fireEvent.click(dialog.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(api.post).toHaveBeenCalledWith('/hr-settings/FACE_CHECK', { value: 'MARK', from: '2027-02-01', reason: 'A trial', version: 1 }));
  });

  it('is called by its words in the change history', () => {
    expect(changeText({ field: 'setting', from: null, to: 'FACE_CHECK' }, 'SETTING_SET')).toBe('Setting: Face check');
    expect(changeText({ field: 'faceCheck', from: 'MARK', to: 'HOLD' }, 'SETTING_SET')).toBe('Face check: Only mark → Hold back');
  });
});

describe('the settings of leave', () => {
  const yearStart = (patch: Partial<HrSetting> = {}): HrSetting => ({ ...phone(), key: 'LEAVE_YEAR_START', now: { ...start, value: 1, text: '1 January' }, ...patch });
  const firstDay = (patch: Partial<HrSetting> = {}): HrSetting => ({ ...phone(), key: 'LEAVE_FROM', now: { ...start, value: null, text: 'Not set' }, ...patch });
  const SET = { ...start, id: 'f1', value: '2027-01-01', text: '1 January 2027', from: '2026-12-24', by: 'Meena', reason: 'Agreed' };

  it('stand on a tab of their own, and not on the page of the company', async () => {
    settingsAre(phone(), contact(), yearStart(), firstDay());
    open();
    expect(await screen.findByRole('heading', { name: 'New phone' })).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'First day of leave' })).not.toBeInTheDocument();
    fireEvent.click(within(screen.getByRole('navigation', { name: 'Settings' })).getByRole('link', { name: 'Leave' }));
    expect(await screen.findByRole('heading', { name: 'First day of leave' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Start of the leave year' })).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'New phone' })).not.toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Open the leave types' })).toHaveAttribute('href', '/hr/leave/types');
  });

  it('set the first day to the first of a month, after a warning', async () => {
    settingsAre(yearStart(), firstDay({ version: 2 }));
    open('/hr/settings/leave');
    fireEvent.click(await screen.findByRole('button', { name: 'Choose the first day' }));
    const dialog = await window_();
    expect(dialog.getByText('This can no longer change once there is a balance or leave')).toBeInTheDocument();
    const field = dialog.getByRole('combobox', { name: /First day of leave/ });
    const days = optionsOf(field);
    expect(days).toHaveLength(14);
    fireEvent.change(dialog.getByLabelText('Reason'), { target: { value: 'New year' } });
    fireEvent.click(dialog.getByRole('button', { name: 'Save' }));
    expect(await dialog.findByText('Choose one.')).toBeInTheDocument();
    choose(field, days[2]);
    fireEvent.click(dialog.getByRole('button', { name: 'Save' }));
    const today = companyToday();
    const nextMonth = `${addMonths(today.slice(0, 7), 1)}-01`;
    const askedForLeave = () => api.get.mock.calls.filter(([url]) => url === '/hr-leave/available').length;
    const before = askedForLeave();
    await waitFor(() => expect(api.post).toHaveBeenCalledWith('/hr-settings/LEAVE_FROM', { value: nextMonth, from: today, reason: 'New year', version: 2 }));
    // The pages of leave open with the new day.
    await waitFor(() => expect(askedForLeave()).toBeGreaterThan(before));
  });

  it('do not ask somebody who may only look to set the first day', async () => {
    signIn('ADMIN');
    access = { applies: false, can: { changePeople: false } };
    settingsAre(yearStart(), firstDay());
    open('/hr/settings/leave');
    expect(await screen.findByRole('heading', { name: 'First day of leave' })).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByRole('link', { name: 'Open the leave types' })).not.toBeInTheDocument());
  });

  it('send the month of the leave year as a number, and say a refusal at the field', async () => {
    api.post.mockRejectedValue(refusal(409, 'CREDIT_WITH_THE_YEAR', 'This does not fit the leave type "Casual leave".', { field: 'value' }));
    settingsAre(yearStart(), firstDay({ now: SET }));
    open('/hr/settings/leave');
    fireEvent.click(await screen.findByRole('button', { name: 'Choose the month' }));
    const dialog = await window_();
    const field = dialog.getByRole('combobox', { name: /The leave year starts on/ });
    choose(field, '1 April');
    fireEvent.change(dialog.getByLabelText('Reason'), { target: { value: 'Like the accounts' } });
    fireEvent.click(dialog.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(api.post).toHaveBeenCalledWith('/hr-settings/LEAVE_YEAR_START', { value: 4, from: companyToday(), reason: 'Like the accounts', version: 0 }));
    await waitFor(() => expect(field).toHaveAccessibleDescription('This does not fit the leave type "Casual leave".'));
  });

  it('cannot change once there is a balance, not even for the Owner', async () => {
    settingsAre(yearStart({ whoMayChange: 'NOBODY' }), firstDay({ whoMayChange: 'NOBODY', now: SET }));
    open('/hr/settings/leave');
    expect(await screen.findAllByText('There are balances or leave already, so this stays.')).toHaveLength(2);
    expect(screen.queryByRole('button', { name: /Choose the/ })).not.toBeInTheDocument();
  });
});

describe('when leave is not enough', () => {
  const notEnough = (patch: Partial<HrSetting> = {}): HrSetting => ({ ...phone(), key: 'NOT_ENOUGH_LEAVE', now: { ...start, value: 'UNPAID', text: 'The missing days are unpaid' }, ...patch });

  it('offers the other way, from a day on', async () => {
    settingsAre(notEnough({ version: 4 }));
    open('/hr/settings/leave');
    expect(await screen.findByRole('heading', { name: 'When leave is not enough' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Change what happens' }));
    const dialog = await window_();
    expect(dialog.getByRole('radio', { name: /The leave is refused/ })).toBeChecked();
    fireEvent.change(dialog.getByLabelText('From'), { target: { value: '2027-04-01' } });
    fireEvent.change(dialog.getByLabelText('Reason'), { target: { value: 'New rule' } });
    fireEvent.click(dialog.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(api.post).toHaveBeenCalledWith('/hr-settings/NOT_ENOUGH_LEAVE', { value: 'REFUSE', from: '2027-04-01', reason: 'New rule', version: 4 }));
  });

  it('is called by its words in the change history', () => {
    expect(changeText({ field: 'setting', from: null, to: 'NOT_ENOUGH_LEAVE' }, 'SETTING_SET')).toBe('Setting: When leave is not enough');
    expect(changeText({ field: 'notEnoughLeave', from: 'UNPAID', to: 'REFUSE' }, 'SETTING_SET')).toBe('When leave is not enough: The missing days are unpaid → The leave is refused');
  });
});

describe('the menu', () => {
  it('has one entry marked, also on the page of the roles', async () => {
    answers['/hr-roles'] = () => ({ available: true, people: [], roles: [] });
    open('/hr/settings/roles');
    const menu = within((await screen.findAllByRole('navigation', { name: 'HR' }))[0]);
    expect(await menu.findByRole('link', { name: 'Settings' })).not.toHaveAttribute('aria-current', 'page');
    expect(menu.getByRole('link', { name: 'Roles' })).toHaveAttribute('aria-current', 'page');
  });

  it('has no settings while they are switched off, and the page says so', async () => {
    answers['/hr-settings'] = () => { throw refusal(403, 'NOT_SWITCHED_ON', 'Not yet'); };
    open('/hr/settings/departments');
    expect(await screen.findByText('Settings are not switched on')).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Settings' })).not.toBeInTheDocument();
  });
});

describe('departments', () => {
  const openMenu = async (name: string) => { const button = await screen.findByRole('button', { name: `Actions for ${name}` }); button.focus(); fireEvent.keyDown(button, { key: 'Enter' }); };

  it('lists them with who works there, the archive only on request', async () => {
    open('/hr/settings/departments');
    const row = within((await screen.findByText('Sales')).closest('tr')!);
    expect(row.getByText('SAL')).toBeInTheDocument();
    expect(row.getByText('4')).toBeInTheDocument();
    expect(screen.queryByText('Old store')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('checkbox', { name: 'Show archived departments' }));
    expect(await screen.findByText('Old store')).toBeInTheDocument();
  });

  it('adds one, and says it at the name when that is taken', async () => {
    api.post.mockRejectedValueOnce(refusal(409, 'DUPLICATE_RECORD', 'A department named "Sales" already exists.'));
    open('/hr/settings/departments');
    fireEvent.click(await screen.findByRole('button', { name: 'Add department' }));
    const dialog = await window_();
    const name = dialog.getByLabelText('Name');
    const add = dialog.getByRole('button', { name: 'Add department' });
    expect(name).toHaveFocus();
    fireEvent.click(add);
    expect(name).toHaveAccessibleDescription('Give the department a name.');
    fireEvent.change(name, { target: { value: 'Sales' } });
    fireEvent.click(add);
    await waitFor(() => expect(name).toHaveAccessibleDescription('A department named "Sales" already exists.'));
    fireEvent.change(name, { target: { value: ' Tailoring ' } });
    fireEvent.click(add);
    await waitFor(() => expect(api.post).toHaveBeenLastCalledWith('/employees/departments', { name: 'Tailoring', code: undefined }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
  });

  it('changes the name and takes the code away', async () => {
    open('/hr/settings/departments');
    await openMenu('Sales');
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Edit' }));
    const dialog = await window_();
    fireEvent.change(dialog.getByLabelText('Name'), { target: { value: 'Shop floor' } });
    fireEvent.change(dialog.getByLabelText('Short code'), { target: { value: '' } });
    fireEvent.click(dialog.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(api.patch).toHaveBeenCalledWith('/employees/departments/d1', { name: 'Shop floor', code: null, version: 3 }));
  });

  it('says why one in use cannot go to the archive', async () => {
    api.patch.mockRejectedValue(refusal(409, 'DEPARTMENT_IN_USE', '4 people have this department today or later.', { field: 'archived', people: 4 }));
    open('/hr/settings/departments');
    await openMenu('Sales');
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Archive' }));
    await waitFor(() => expect(api.patch).toHaveBeenCalledWith('/employees/departments/d1', { archived: true, version: 3 }));
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith('4 people have this department today or later.', expect.anything()));
  });

  it('shows no buttons to somebody who may only look', async () => {
    signIn('ADMIN');
    access = { applies: false, can: { changePeople: false } };
    open('/hr/settings/departments');
    expect(await screen.findByText('Sales')).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByRole('button', { name: /Add department|Actions for/ })).not.toBeInTheDocument());
  });
});

it('the change history says it in words', () => {
  expect(changeText({ field: 'setting', from: null, to: 'NEW_PHONE' }, 'SETTING_SET')).toBe('Setting: New phone');
  expect(changeText({ field: 'value', from: 'FLAG', to: 'ACCEPT' }, 'SETTING_SET')).toBe('Value: HR checks it first → Accept it at once');
  expect(changeText({ field: 'userId', from: null, to: 'Meena' }, 'SETTING_SET')).toBe('Contact person: The Owner → Meena');
  expect(changeText({ field: 'value', from: 'ACCEPT', to: 'ACCEPT' }, 'SETTING_SET')).toBe('Value: Accept it at once');
  expect(changeText({ field: 'archived', from: 'false', to: 'true' }, 'DEPARTMENT_CHANGED')).toBe('Archived: No → Yes');
});

describe('who decides about requests', () => {
  const decides = (patch: Partial<HrSetting> = {}): HrSetting => ({ ...phone(), key: 'DECIDES_LEAVE', now: { ...start, value: 'MANAGER', text: 'The manager' }, ...patch });
  const unanswered = (): HrSetting => ({ ...phone(), key: 'UNANSWERED', version: 2, now: { ...start, value: { remind: 1, toHr: 2, tellOwner: 4 }, text: 'Reminder after 1 day, to HR after 2 days, the Owner is told after 4 days' } });

  it('is one of three ways, for leave and for corrections', async () => {
    settingsAre(decides(), decides({ key: 'DECIDES_CORRECTION' }));
    open('/hr/settings/leave');
    fireEvent.click((await screen.findAllByRole('button', { name: 'Change who decides' }))[1]);
    const box = await window_();
    fireEvent.click(box.getByRole('radio', { name: /^The manager, and then HR/ }));
    fireEvent.change(box.getByLabelText('Reason'), { target: { value: 'HR wants to see them' } });
    fireEvent.click(box.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(api.post).toHaveBeenCalledWith('/hr-settings/DECIDES_CORRECTION', expect.objectContaining({ value: 'MANAGER_THEN_HR', reason: 'HR wants to see them' })));
    expect(changeText({ field: 'decidesLeave', from: 'MANAGER', to: 'HR_ONLY' }, 'SETTING_SET')).toBe('Who decides about leave: The manager → Only HR');
  });

  it('has days without an answer, each number larger than the one before', async () => {
    settingsAre(unanswered());
    open('/hr/settings/leave');
    fireEvent.click(await screen.findByRole('button', { name: 'Change the days' }));
    const box = await window_();
    const enter = (label: string, value: string) => fireEvent.change(box.getByLabelText(label), { target: { value } });
    enter('HR gets it from the manager after so many days', '1');
    enter('Reason', 'Slower');
    fireEvent.click(box.getByRole('button', { name: 'Save' }));
    expect(await box.findByText('Enter whole days from 1 to 30, each number larger than the one before.')).toBeInTheDocument();
    expect(api.post).not.toHaveBeenCalled();
    enter('HR gets it from the manager after so many days', '3');
    fireEvent.click(box.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(api.post).toHaveBeenCalledWith('/hr-settings/UNANSWERED', expect.objectContaining({ value: { remind: 1, toHr: 3, tellOwner: 4 }, version: 2 })));
  });
});
