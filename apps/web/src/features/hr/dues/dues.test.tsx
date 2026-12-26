import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import type { Due, FileCheck, PfFinding } from '@/hooks/use-dues';
import { useAuthStore } from '@/store/authStore';
import { DuesPage } from './DuesPage';

// The real hooks run against a fake API, so these tests see exactly what is sent.
const api = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn(), patch: vi.fn(), put: vi.fn(), delete: vi.fn(), defaults: { headers: { common: {} } } }));
vi.mock('@/api/client', () => ({ api }));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn() }, Toaster: () => null }));
const saved = vi.hoisted(() => vi.fn());
vi.mock('../ui/save-file', () => ({ saveFile: saved }));

const ok = (data: unknown) => ({ data: { success: true, data, meta: {} } });
const pf = (more: Partial<Due> = {}): Due => ({
  id: 'PF-2027-01', kind: 'PF', month: '2027-01', dueOn: '2027-02-15', dueByLaw: '2027-02-15', movedReason: null, version: 0, waits: false, inOwnersRun: 0, amount: '9320.00',
  lines: [{ name: "Employees' share", amount: '4320.00' }, { name: 'Admin charge', amount: '500.00' }], paid: '4000.00', state: 'PART',
  payments: [{ id: 'pay-1', paidOn: '2027-02-10', amount: '4000.00', interest: '12.00', fee: '0.00', challan: 'CH-1', by: 'Meena Iyer', at: '2027-02-10T06:00:00.000Z', takenBack: null }],
  openFiles: [{ what: 'MONTH', ownerOnly: false, people: 2 }], files: [], ...more,
});
let dues: Due[];
let check: FileCheck;
let corrections: PfFinding[];
const signIn = (role: string, permissions: string[]) => useAuthStore.setState({ initialized: true, accessToken: 'token', user: { id: 'u1', companyId: 'co-1', shopId: 's1', email: 'a@x.test', name: 'Someone', role, permissions } } as never);

async function open(id = 'PF-2027-01') {
  render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><MemoryRouter initialEntries={[`/hr/statutory?open=${id}`]}><DuesPage /></MemoryRouter></QueryClientProvider>);
  return within(await screen.findByRole('dialog', { name: /PF for January 2027/ }));
}
const press = (name: string) => fireEvent.click(screen.getByRole('button', { name }));

beforeEach(() => {
  vi.clearAllMocks();
  signIn('SALES', ['payroll:read', 'payroll:manage', 'employee:private']);
  dues = [pf()];
  check = { people: 2, stops: [], warnings: [] };
  corrections = [];
  api.get.mockImplementation(async (url: string) => {
    if (url === '/payroll/dues') return ok(dues);
    if (url === '/payroll/setup') return ok({ firstMonth: '2027-01', month: '2027-01', missing: [] });
    if (url.endsWith('/file-check')) return ok(check);
    if (url.endsWith('/corrections')) return ok(corrections);
    return ok([]);
  });
  api.post.mockResolvedValue(ok(pf()));
  api.patch.mockResolvedValue(ok(pf()));
});

describe('what is due', () => {
  it('shows what it is made of, and the challans', async () => {
    const window = await open();
    for (const text of ['Admin charge', '₹9,320', 'Challan CH-1']) expect(window.getAllByText(text).length).toBeGreaterThan(0);
    expect(window.getByText(/and ₹12 interest/)).toBeTruthy();
  });

  it('enters a challan with what is still open', async () => {
    await open();
    press('Enter a payment');
    expect((screen.getByLabelText('Amount') as HTMLInputElement).value).toBe('5320.00');
    press('Enter');
    expect(await screen.findByText('Type the challan number.')).toBeTruthy();
    expect(api.post).not.toHaveBeenCalled();
    fireEvent.change(screen.getByLabelText('Challan number'), { target: { value: 'CH-2' } });
    press('Enter');
    await waitFor(() => expect(api.post).toHaveBeenCalledWith('/payroll/dues/PF-2027-01/paid', expect.objectContaining({ amount: '5320.00', challan: 'CH-2', key: expect.any(String) })));
  });

  it('asks the Owner whether a payment holds hidden pay, where somebody can be paid for whom others do not see', async () => {
    dues = [pf({ asksWhose: true })];
    await open();
    press('Enter a payment');
    fireEvent.change(screen.getByLabelText('Challan number'), { target: { value: 'CH-2' } });
    press('Enter');
    expect(await screen.findByText('Choose one of the two.')).toBeTruthy();
    expect(api.post).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('radio', { name: /^Yes/ }));
    press('Enter');
    await waitFor(() => expect(api.post).toHaveBeenCalledWith('/payroll/dues/PF-2027-01/paid', expect.objectContaining({ challan: 'CH-2', holdsHidden: true })));
  });

  it('asks nobody else, and asks when the server wants to know it', async () => {
    api.post.mockRejectedValueOnce({ response: { status: 400, data: { success: false, error: { code: 'BAD_REQUEST', message: 'Say whether this payment holds pay that only you see.', details: { field: 'holdsHidden' } } } } });
    await open();
    press('Enter a payment');
    expect(screen.queryByRole('radio')).toBeNull();
    fireEvent.change(screen.getByLabelText('Challan number'), { target: { value: 'CH-2' } });
    press('Enter');
    expect(await screen.findByText('Say whether this payment holds pay that only you see.')).toBeTruthy();
    expect(api.post.mock.calls[0][1]).not.toHaveProperty('holdsHidden');
    fireEvent.click(screen.getByRole('radio', { name: /^No/ }));
    press('Enter');
    await waitFor(() => expect(api.post).toHaveBeenLastCalledWith('/payroll/dues/PF-2027-01/paid', expect.objectContaining({ holdsHidden: false })));
  });

  it('moves the last day only with a reason', async () => {
    await open();
    press('Change the last day');
    fireEvent.change(screen.getByLabelText('Last day to pay'), { target: { value: '2027-02-28' } });
    press('Save');
    expect(await screen.findByText('Write why.')).toBeTruthy();
    fireEvent.change(screen.getByLabelText('Reason'), { target: { value: 'More time' } });
    press('Save');
    await waitFor(() => expect(api.patch).toHaveBeenCalledWith('/payroll/dues/PF-2027-01', { dueOn: '2027-02-28', reason: 'More time', version: 0 }));
  });

  it("tells HR that somebody is in the Owner's run, and leaves the payments to the Owner", async () => {
    dues = [pf({ inOwnersRun: 1, paid: null, state: null, payments: null })];
    const window = await open();
    expect(window.getByText(/^1 person is in the Owner's run\. They are not in these numbers/)).toBeTruthy();
    expect(window.queryByRole('button', { name: 'Enter a payment' })).toBeNull();
  });

  it('says that the payments are with the Owner, also when nobody of the month is in the run of the Owner', async () => {
    dues = [pf({ paid: null, state: null, payments: null })];
    const window = await open();
    expect(window.getByText('What was paid for this is with the Owner, who also enters payments.')).toBeTruthy();
    expect(window.queryByRole('button', { name: 'Enter a payment' })).toBeNull();
  });

  it('keeps the challans of a month whose run was sent back, and takes no new one', async () => {
    dues = [pf({ waits: true, amount: '0.00', lines: [], state: null, openFiles: [] })];
    const window = await open();
    expect(window.getByText(/^The run of this month was sent back\./)).toBeTruthy();
    expect(window.getByText('Challan CH-1')).toBeTruthy();
    expect([window.queryByText('To pay'), window.queryByRole('button', { name: 'Enter a payment' })]).toEqual([null, null]);
    expect(screen.getByText('Run sent back')).toBeTruthy();
  });

  it('changes nothing for somebody who only reads', async () => {
    signIn('ACCOUNTANT', ['payroll:read']);
    const window = await open();
    expect(window.queryAllByRole('button').map((button) => button.textContent)).not.toEqual(expect.arrayContaining(['Make']));
    for (const name of ['Enter a payment', 'Change the last day']) expect(window.queryByRole('button', { name })).toBeNull();
  });
});

describe('the file for PF', () => {
  const file = { id: 'f1', what: 'MONTH' as const, ownerOnly: false, people: 2, by: 'Meena Iyer', at: '2027-02-11T06:00:00.000Z', approvedOn: '2027-02-12' };

  it('says what to correct at the portal once a return is approved', async () => {
    corrections = [{ code: 'UAN_CHANGED', employeeId: '1', name: 'Asha', text: 'The UAN of Asha is another one than in the approved return. Correct it at the portal.' }];
    dues = [pf({ files: [file], openFiles: [] })];
    await open();
    expect(await screen.findByText('Correct this at the portal')).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Asha' }).getAttribute('href')).toBe('/hr/employees/1?tab=documents');
  });

  it('asks for no corrections before that, and names no number of people that the server does not tell', async () => {
    dues = [pf({ files: [{ ...file, approvedOn: null, people: null }], openFiles: [] })];
    const window = await open();
    expect(window.getByText('File of the month')).toBeTruthy();
    expect(api.get.mock.calls.some(([url]) => String(url).endsWith('/corrections'))).toBe(false);
    fireEvent.click(window.getByRole('button', { name: 'Approved' }));
    expect(await screen.findByText(/^From then on everybody in this file counts as filed\./)).toBeTruthy();
  });

  it('is not made while something is wrong', async () => {
    check = { people: 1, stops: [{ code: 'UAN_FORM', employeeId: '1', name: 'Asha', text: 'The UAN of Asha does not have 12 digits.' }], warnings: [] };
    await open();
    press('Make: File of the month');
    expect((await screen.findByRole('link', { name: 'Asha' })).closest('li')?.textContent).toBe('The UAN of Asha does not have 12 digits.');
    expect((screen.getByRole('button', { name: 'Download' }) as HTMLButtonElement).disabled).toBe(true);
  });

  it('is saved as text, with what HR has to know shown before', async () => {
    check.warnings = [{ code: 'NO_UAN', employeeId: '2', name: 'Bala', text: 'Bala has no UAN and is not in the file.' }, { code: 'NAME_UNUSUAL', employeeId: '3', name: 'Chitra*', text: 'The name of Chitra* has more than English letters.' }];
    api.post.mockResolvedValue({ data: new Blob(['x']) });
    await open();
    press('Make: File of the month');
    const link = await screen.findByRole('link', { name: 'Bala' });
    expect([link.getAttribute('href'), link.closest('li')?.textContent]).toEqual(['/hr/employees/2?tab=documents', 'Bala has no UAN and is not in the file.']);
    expect(screen.getByRole('link', { name: 'Chitra*' }).getAttribute('href')).toBe('/hr/employees/3');
    press('Download');
    await waitFor(() => expect(saved).toHaveBeenCalledWith(expect.any(Blob), 'pf-return-2027-01.txt'));
    expect(api.post).toHaveBeenCalledWith('/payroll/dues/PF-2027-01/file', { what: 'MONTH', ownerOnly: false, signAtEnd: false }, { responseType: 'blob' });
  });
});
