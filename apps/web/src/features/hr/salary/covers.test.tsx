import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { toast } from 'sonner';
import type { CoverPerson } from '@/hooks/use-employee-pay';
import { useHrDoor } from '@/lib/hr-door';
import { useAuthStore } from '@/store/authStore';
import { choose } from '@/test/choose';
import { HrApp } from '../HrApp';

// The real hooks run against a fake API, so these tests see exactly what is sent.
const api = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn(), patch: vi.fn(), put: vi.fn(), delete: vi.fn(), defaults: { headers: { common: {} } } }));
vi.mock('@/api/client', () => ({ api }));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn() }, Toaster: () => null }));

const ok = (data: unknown) => ({ data: { success: true, data, meta: {} } });
const refusal = (status: number, code: string, message: string) => ({ response: { status, data: { success: false, error: { code, message } } } });

const LOW = '₹14,000 a month counts, at most ₹25,000.';
const person = (id: string, name: string, more: Partial<CoverPerson> = {}): CoverPerson => ({
  employee: { id, name, employeeCode: `EMP-${id}` }, version: 0, mayDecide: true, pay: '22000.00', wages: '14000.00', hours: null,
  pf: { now: null, open: { month: '2027-01', cover: 'PF_AND_PENSION', until: null, why: LOW, asksBefore: false } },
  esi: { now: null, until: null, open: { month: '2027-01', cover: 'IN', until: null, why: LOW, asksBefore: false } }, ...more,
});
const asha = person('e1', 'Asha Rao', { version: 2 });
const ravi = person('e2', 'Ravi Iyer', {
  pay: '40000.00', wages: '30000.00',
  pf: { now: null, open: { month: '2027-01', cover: null, until: null, why: '₹30,000 a month counts, more than ₹25,000. Say whether this person was.', asksBefore: false } },
  esi: { now: null, until: null, open: { month: '2027-02', cover: 'OUT', until: null, why: '₹30,000 a month counts, more than ₹21,000.', asksBefore: false } },
});
const zubin = person('e3', 'Zubin Mehta', { pf: { now: 'PF_ONLY', open: null }, esi: { now: 'UNTIL_PERIOD_END', until: '2027-03-31', open: null } });

let people: CoverPerson[];
let setup: object;
let tellsEsi: boolean;
let access: object;

const signIn = (role: string, permissions: string[] = [], more: object = {}) =>
  useAuthStore.setState({ initialized: true, accessToken: 'token', user: { id: 'u1', companyId: 'co-1', shopId: 's1', email: 'a@x.test', name: 'Someone', role, permissions, ...more } } as never);

const Address = () => { const { pathname, search } = useLocation(); return <output data-testid="address">{pathname + search}</output>; };
function open(path = '/hr/payroll/covers?show=open') {
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter initialEntries={[path]}><Routes><Route path="/hr/*" element={<HrApp />} /></Routes><Address /></MemoryRouter>
    </QueryClientProvider>,
  );
}
const row = async (name: string) => within((await screen.findByRole('link', { name })).closest('tr')!);
const cells = async (name: string) => (await row(name)).getAllByRole('cell').map(({ textContent }) => textContent);
const press = (name: string | RegExp) => fireEvent.click(screen.getByRole('button', { name }));
const window_ = async () => within(await screen.findByRole('dialog'));
const tabs = () => within(screen.getByRole('navigation', { name: 'Payroll' })).getAllByRole('link');
const asked = () => api.get.mock.calls.filter(([url]) => url === '/payroll/covers').map(([, config]) => config.params);
const isOpen = ({ pf, esi }: CoverPerson) => !!pf?.open || !!esi?.open;

beforeEach(() => {
  vi.clearAllMocks();
  vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-25T06:00:00Z') });
  signIn('OWNER');
  people = [asha, ravi, zubin];
  tellsEsi = true;
  setup = { version: 4, firstMonth: '2027-01', month: '2027-01', missing: [], warnings: [], pfRegistered: true, esiRegistered: true };
  access = { applies: false, can: { changePeople: true } };
  api.get.mockImplementation(async (url: string, config?: { params?: Record<string, string> }) => {
    if (url === '/auth/hr-access') return ok({ state: 'OPEN', codeUntil: null, lockMinutes: 30, twoStep: null, ...access });
    if (url === '/payroll/setup') return ok(setup);
    if (url === '/payroll/covers') return ok({ month: config?.params?.month ?? '2027-01', people: config?.params?.show ? people.filter(isOpen) : people, open: people.filter(isOpen).length, tellsEsi });
    throw new Error(`no answer for ${url}`);
  });
  api.post.mockResolvedValue(ok({ saved: 1, left: [] }));
});
afterEach(() => { vi.useRealTimers(); useHrDoor.setState({ access: null } as never); });

it('shows what is proposed and why, and leads to the person where nothing can be proposed', async () => {
  open();
  expect(await cells('Asha Rao')).toEqual([
    'ARAsha RaoEMP-e1', '₹22,000₹14,000 counts',
    `Not decided yetFrom January 2027: in PF and in the pension scheme${LOW}`, `Not decided yetFrom January 2027: in ESI${LOW}`,
  ]);
  const second = await row('Ravi Iyer');
  expect(second.getByText('From January 2027: please decide')).toBeInTheDocument();
  expect(second.getByText('From February 2027: not in ESI')).toBeInTheDocument();
  expect(second.getByRole('link', { name: 'Decide about Ravi Iyer' })).toHaveAttribute('href', '/hr/employees/e2?tab=salary');
  expect(screen.queryByText('Zubin Mehta')).not.toBeInTheDocument();
  press('Everybody');
  expect(await cells('Zubin Mehta')).toEqual(['ZMZubin MehtaEMP-e3', '₹22,000₹14,000 counts', 'In PF, without pension', 'In ESI until 31 Mar 2027, then out']);
  expect(screen.getByRole('button', { name: 'Everybody' })).toHaveAttribute('aria-pressed', 'true');
  expect(screen.getByTestId('address')).toHaveTextContent('/hr/payroll/covers');
});

it('leads from anywhere on a row to the salary of that person', async () => {
  open();
  fireEvent.click((await row('Asha Rao')).getAllByRole('cell')[1]);
  expect(screen.getByTestId('address')).toHaveTextContent('/hr/employees/e1?tab=salary');
});

it('says on the tab how many people wait, and leads there', async () => {
  open('/hr/payroll/covers');
  await waitFor(() => expect(tabs().map(({ textContent }) => textContent)).toEqual(['Runs', 'Advances', 'PF, ESI and tax (2)', 'Registers and dues', 'Reports', 'Pay parts', 'Pay setup']));
  expect(tabs()[2]).toHaveAttribute('href', '/hr/payroll/covers?show=open');
});

it('accepts all proposals after a question with numbers, each as it was shown', async () => {
  open();
  await row('Asha Rao');
  press('Accept the proposals for 2 people');
  const dialog = await window_();
  expect(dialog.getByText('PF: 1 in, 0 out. ESI: 1 in, 1 out.')).toBeInTheDocument();
  api.post.mockImplementation(async () => { people = [zubin]; return ok({ saved: 2, left: [] }); });
  fireEvent.click(dialog.getByRole('button', { name: 'Accept' }));
  await waitFor(() => expect(api.post).toHaveBeenCalledWith('/payroll/covers/accept', {
    people: [
      { employeeId: 'e1', version: 2, pf: { month: '2027-01', cover: 'PF_AND_PENSION' }, esi: { month: '2027-01', cover: 'IN', until: null } },
      { employeeId: 'e2', version: 0, pf: null, esi: { month: '2027-02', cover: 'OUT', until: null } },
    ],
  }));
  expect(await screen.findByText('Everything is decided')).toBeInTheDocument();
  expect(toast.success).toHaveBeenCalledWith('Accepted for 2 people', expect.anything());
  expect(screen.queryByRole('button', { name: /^Accept/ })).not.toBeInTheDocument();
});

it('keeps the reason of everybody who was not saved', async () => {
  open();
  await row('Asha Rao');
  press('Accept the proposals for 2 people');
  api.post.mockResolvedValue(ok({ saved: 0, left: [{ employeeId: 'e2', text: 'Something else is proposed now. Load the list again.' }, { employeeId: 'e1', text: 'Meena changed this after you opened the page. Reload it.' }] }));
  fireEvent.click((await window_()).getByRole('button', { name: 'Accept' }));
  const note = await screen.findByRole('alert');
  expect(note).toHaveTextContent('Not saved for 2 people');
  expect(note).toHaveTextContent('Ravi Iyer: Something else is proposed now.');
  expect(note).toHaveTextContent('Asha Rao: Meena changed this');
  expect(toast.success).not.toHaveBeenCalled();
});

describe('201 people', () => {
  beforeEach(() => { people = Array.from({ length: 201 }, (_, index) => person(`p${index}`, `Person ${index}`)); });
  const accept = async () => {
    open();
    await screen.findByRole('link', { name: 'Person 0' });
    press('Accept the proposals for 201 people');
    fireEvent.click((await window_()).getByRole('button', { name: 'Accept' }));
  };
  const sent = () => api.post.mock.calls.map(([, body]) => body.people.length);

  it('are sent in two steps, also those on other pages of the list', async () => {
    api.post.mockImplementation(async (_, body) => ok({ saved: body.people.length, left: [] }));
    await accept();
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith('Accepted for 201 people', expect.anything()));
    expect(sent()).toEqual([200, 1]);
  });

  it('say how many were saved when the second step fails', async () => {
    api.post.mockResolvedValueOnce(ok({ saved: 200, left: [] })).mockRejectedValueOnce(refusal(500, 'INTERNAL', 'Server trouble'));
    await accept();
    expect(await screen.findByRole('alert')).toHaveTextContent('Not everybody was savedServer trouble The list shows who is still open.');
    expect(toast.success).toHaveBeenCalledWith('Accepted for 200 people', expect.anything());
  });

  it('stay in the window when nothing was saved', async () => {
    api.post.mockRejectedValue(refusal(500, 'INTERNAL', 'Server trouble'));
    await accept();
    expect(await (await window_()).findByText('Server trouble')).toBeInTheDocument();
    expect(sent()).toEqual([200]);
  });
});

it('leaves the own record of HR to the Owner', async () => {
  signIn('SALES', ['employee:read', 'employee:write', 'payroll:read', 'payroll:manage'], { isHr: true });
  access = { applies: true, can: { changePeople: true }, ownEmployeeId: 'e1' };
  people = [{ ...asha, mayDecide: false }, ravi];
  open();
  expect(await (await row('Asha Rao')).findByText('Only the Owner decides this.')).toBeInTheDocument();
  press('Accept the proposals for 1 person');
  fireEvent.click((await window_()).getByRole('button', { name: 'Accept' }));
  await waitFor(() => expect(api.post).toHaveBeenCalledWith('/payroll/covers/accept', { people: [expect.objectContaining({ employeeId: 'e2' })] }));
});

it('somebody who only sees salaries sees who is in PF, and nothing about ESI or what is open', async () => {
  signIn('ACCOUNTANT', ['payroll:read']);
  tellsEsi = false;
  setup = { ...setup, firstMonth: null };
  people = [asha, zubin].map((one, at) => ({ ...one, version: 0, mayDecide: false, pf: { now: at ? 'PF_ONLY' : null, open: null }, esi: null }));
  open('/hr/payroll/covers?month=2027-04&show=open');
  expect((await cells('Asha Rao')).slice(2)).toEqual(['Not decided yet', 'Only the Owner and HR see this.']);
  expect((await cells('Zubin Mehta')).slice(2)).toEqual(['In PF, without pension', 'Only the Owner and HR see this.']);
  expect(screen.getByLabelText('From which month')).toHaveAccessibleDescription('PF is shown for this month.');
  expect(screen.queryByText('Everything is decided')).not.toBeInTheDocument();
  expect(screen.queryByRole('button', { name: /To decide|Everybody|Accept/ })).not.toBeInTheDocument();
  expect(tabs().map(({ textContent }) => textContent)).toEqual(['Runs', 'Advances', 'PF, ESI and tax', 'Registers and dues', 'Reports', 'Pay parts', 'Pay setup']);
  expect(asked()).toEqual([{ month: '2027-04' }]);
});

it('says for the Owner and HR that there is nothing to decide, and of how many hours a full month is', async () => {
  people = [{ ...asha, pay: '18720.00', wages: '18720.00', hours: 208, pf: { now: null, open: null }, esi: { now: null, until: null, open: null } }];
  open('/hr/payroll/covers');
  expect((await cells('Asha Rao')).slice(1)).toEqual(['₹18,720for 208 hours₹18,720 counts', 'Nothing to decide', 'Nothing to decide']);
});

it('leads to a decision only whoever may decide, and names the Owner only where the record is the own one', async () => {
  signIn('SALES', ['employee:read', 'payroll:read'], { isHr: true });
  access = { applies: true, can: { changePeople: true }, ownEmployeeId: 'e1' };
  people = [asha, ravi].map((one) => ({ ...one, mayDecide: false }));
  open();
  expect(await (await row('Asha Rao')).findByText('Only the Owner decides this.')).toBeInTheDocument();
  expect((await row('Ravi Iyer')).getByText('From January 2027: please decide')).toBeInTheDocument();
  expect((await row('Ravi Iyer')).queryByText('Only the Owner decides this.')).not.toBeInTheDocument();
  expect(screen.queryByRole('link', { name: /^Decide/ })).not.toBeInTheDocument();
  expect(screen.queryByRole('button', { name: /^Accept/ })).not.toBeInTheDocument();
});

it('is about the month in the address until the start, and takes it along', async () => {
  setup = { ...setup, firstMonth: null };
  open('/hr/payroll/covers?month=2027-04&show=open');
  expect(await screen.findByRole('link', { name: 'Asha Rao' })).toHaveAttribute('href', '/hr/employees/e1?tab=salary&month=2027-04');
  expect(asked()).toEqual([{ month: '2027-04', show: 'open' }]);
  expect(screen.getByLabelText('From which month')).toHaveTextContent('April 2027');
  await waitFor(() => expect(tabs()[2]).toHaveAttribute('href', '/hr/payroll/covers?month=2027-04&show=open'));
  choose(screen.getByLabelText('From which month'), 'May 2027');
  await waitFor(() => expect(asked().at(-1)).toEqual({ month: '2027-05', show: 'open' }));
  expect(screen.getByTestId('address')).toHaveTextContent('/hr/payroll/covers?month=2027-05&show=open');
});

it.each(['2026-08', '2029-01', 'soon'])('asks the server about no month like %s', async (month) => {
  setup = { ...setup, firstMonth: null };
  open(`/hr/payroll/covers?month=${month}&show=open`);
  await row('Asha Rao');
  expect(asked()).toEqual([{ show: 'open' }]);
});

it('asks for no month after the start', async () => {
  open('/hr/payroll/covers?month=2027-04&show=open');
  await row('Asha Rao');
  expect(asked()).toEqual([{ show: 'open' }]);
  expect(screen.queryByLabelText('From which month')).not.toBeInTheDocument();
});

it('leads to Pay setup while the company is registered for neither, whoever hears nothing of professional tax', async () => {
  signIn('ACCOUNTANT', ['payroll:read']);
  setup = { ...setup, pfRegistered: false, esiRegistered: null };
  people = [];
  open();
  expect(await screen.findByText('Not registered for PF or ESI')).toBeInTheDocument();
  expect(screen.getByRole('link', { name: 'Open Pay setup' })).toHaveAttribute('href', '/hr/payroll/setup');
  expect(tabs()[2]).toHaveTextContent(/^PF, ESI and tax$/);
});

describe('professional tax', () => {
  const WHY = '₹57,000 in half of April 2025 to March 2026: ₹930 by the rule of the towns.';
  const decided = { pf: { now: 'PF_ONLY', open: null }, esi: { now: 'IN', until: null, open: null } } as const;
  const low = person('e4', 'Bala Kumar', { ...decided, tax: { halfYear: '2026-10-01', open: 'CONFIRM', amount: 930, notBefore: null, why: WHY, link: null } });
  const joined = person('e5', 'Devi Nair', { ...decided, tax: { halfYear: '2026-10-01', open: 'JOINED_LATER', amount: null, notBefore: null, why: 'Joined on 18 November 2026.', link: null } });
  const free = person('e6', 'Esha Nair', { ...decided, tax: null });

  it('has a column with what is proposed, and leads to the person where somebody has to choose', async () => {
    people = [low, joined, free];
    open('/hr/payroll/covers');
    expect((await cells('Bala Kumar')).at(-1)).toBe(`October 2026 to March 2027: ₹930${WHY}`);
    expect((await cells('Devi Nair')).at(-1)).toBe('October 2026 to March 2027: please decideJoined on 18 November 2026.Decide');
    expect(screen.getByRole('link', { name: 'Decide about the professional tax of Devi Nair' })).toHaveAttribute('href', '/hr/employees/e5?tab=salary');
    expect((await cells('Esha Nair')).at(-1)).toBe('Nothing to decide');
  });

  it('sends whoever cannot choose to the Owner, without a link to a place that shows nothing', async () => {
    people = [{ ...joined, tax: { ...joined.tax!, open: 'NO_INCOME' as const, why: 'Ask the Owner.', asksOwner: true } }];
    open('/hr/payroll/covers');
    expect((await cells('Devi Nair')).at(-1)).toBe('October 2026 to March 2027Ask the Owner.');
    expect(screen.queryByRole('link', { name: /^Decide/ })).not.toBeInTheDocument();
  });

  it('offers nothing to accept while something is missing elsewhere, and leads there; a later month that stays is named', async () => {
    const unsaid = { ...joined, tax: { ...joined.tax!, open: 'NOT_SAID' as const, why: 'Nobody has said what was taken.', link: '/hr/payroll/opening?month=2027-02' } };
    people = [unsaid, { ...low, tax: { ...low.tax!, notBefore: '2027-03' } }];
    open('/hr/payroll/covers');
    expect((await cells('Bala Kumar')).at(-1)).toBe(`October 2026 to March 2027: ₹930${WHY} Moved to March 2027.`);
    expect(screen.getByRole('link', { name: 'Decide about the professional tax of Devi Nair' })).toHaveAttribute('href', '/hr/payroll/opening?month=2027-02');
    expect(screen.getByRole('button', { name: 'Accept the proposals for 1 person' })).toBeInTheDocument();
  });

  it('is accepted with the others, and counted in the question', async () => {
    setup = { ...setup, firstMonth: null };
    people = [low, joined, { ...asha, tax: null }];
    open('/hr/payroll/covers?month=2027-02');
    await row('Bala Kumar');
    press('Accept the proposals for 2 people');
    const dialog = await window_();
    expect(dialog.getByText('PF: 1 in, 0 out. ESI: 1 in, 0 out. Professional tax: 1 person.')).toBeInTheDocument();
    fireEvent.click(dialog.getByRole('button', { name: 'Accept' }));
    await waitFor(() => expect(api.post).toHaveBeenCalledWith('/payroll/covers/accept', { people: [
      { employeeId: 'e4', version: 0, pf: null, esi: null, tax: { halfYear: '2026-10-01', amount: 930, month: '2027-02' } },
      { employeeId: 'e1', version: 2, pf: { month: '2027-01', cover: 'PF_AND_PENSION' }, esi: { month: '2027-01', cover: 'IN', until: null } },
    ] }));
  });

  it('is the only column of a company that is registered for neither', async () => {
    setup = { ...setup, pfRegistered: false, esiRegistered: false };
    people = [{ ...low, pf: null, esi: null }];
    open('/hr/payroll/covers');
    await row('Bala Kumar');
    expect(screen.getAllByRole('columnheader').map(({ textContent }) => textContent)).toEqual(['Name', 'A full month', 'Professional tax']);
  });

  it('is told to nobody but the Owner and HR', async () => {
    signIn('ACCOUNTANT', ['payroll:read']);
    tellsEsi = false;
    people = [{ ...free, version: 0, mayDecide: false, esi: null }];
    open('/hr/payroll/covers');
    await row('Esha Nair');
    expect(screen.queryByText('Professional tax')).not.toBeInTheDocument();
  });
});

it('shows only the one that the company is registered for', async () => {
  setup = { ...setup, esiRegistered: false };
  people = [{ ...asha, esi: null }];
  open();
  await row('Asha Rao');
  expect(screen.getAllByRole('columnheader').map(({ textContent }) => textContent)).toEqual(['Name', 'A full month', 'PF']);
});

it('says so while the new payroll is switched off', async () => {
  api.get.mockImplementation(async (url: string) => {
    if (url === '/payroll/setup') throw refusal(403, 'PAYROLL_OFF', 'The new payroll is not switched on for your company yet.');
    throw new Error(`no answer for ${url}`);
  });
  open();
  expect(await screen.findByText('The new payroll is not switched on')).toBeInTheDocument();
  expect(asked()).toEqual([]);
});
