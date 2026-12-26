import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import type { ApprovalCounts } from '@/hooks/use-hr-approvals';
import type { HrHome, HrToday, NameList, OwnerHome, TodayCounts } from '@/hooks/use-hr-home';
import { useHrDoor } from '@/lib/hr-door';
import { useAuthStore } from '@/store/authStore';
import { HomePage } from './HomePage';

// The real hooks run against a fake API, so these tests see exactly what is asked for.
const api = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn(), patch: vi.fn(), delete: vi.fn(), defaults: { headers: { common: {} } } }));
vi.mock('@/api/client', () => ({ api }));

const names = (...people: string[]): NameList => ({ count: people.length, people: people.map((name) => ({ id: name.toLowerCase(), name })) });
const nobody = names();
const home = (patch: Partial<HrHome> = {}): HrHome => ({
  date: '2026-12-24', at: '2026-12-24T05:12:00Z', owner: null, attendance: false, setup: null,
  people: { working: 52, onNotice: 2, joined: 3, leaving: 1 }, phoneApp: null, documents: null, notice: null, notReady: null, ...patch,
});
const look: OwnerHome['look'] = { added: nobody, left: nobody, bank: nobody, pay: nobody, endedParts: { count: 0, parts: [] }, sameNumber: { count: 0, numbers: [] } };
const owner = (patch: Partial<OwnerHome> = {}): OwnerHome => ({
  needsYou: [], run: null, late: [], since: { at: '2026-12-01T05:00:00Z', day: '2026-12-01', month: '2026-11' }, look, hrChanged: { count: 0, lines: [] }, leaverLogins: null, ...patch,
});
const counts = (patch: Partial<TodayCounts> = {}): TodayCounts => ({ in: 27, late: 4, notIn: 3, onLeave: null, startsLater: 6, off: 5, noShift: 1, hrMarks: 2, ...patch });
const today = (patch: Partial<HrToday> = {}): HrToday => ({ date: '2026-12-24', at: '2026-12-24T05:12:00Z', counts: counts(), notStarted: 7, shops: [], ...patch });

const waiting = (kinds: Partial<ApprovalCounts['kinds']> = {}, forOwner = 0): ApprovalCounts => {
  const all = { CORRECTION: 0, CHECK_IN: 0, CHECK_OUT: 0, DAY: 0, EXTRA_TIME: 0, HOLIDAY_WORK: 0, LEAVE: 0, PERMISSION: 0, AFTER_LOCK: 0, NEW_PHONE: 0, NOTICE: 0, ...kinds };
  return { total: Object.values(all).reduce((sum, one) => sum + one, 0), kinds: all, forOwner, withManagers: 0 };
};

let answers: Record<string, () => unknown>;
const asked = (url: string) => api.get.mock.calls.filter(([one]) => one === url).length;

function open() {
  useAuthStore.setState({ user: { id: 'u1', companyId: 'co-1', shopId: 's1', email: 'a@x.test', name: 'Asha Rao', role: 'OWNER', permissions: ['employee:read', 'employee:write', 'payroll:read'] } } as never);
  return render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter initialEntries={['/hr']}><HomePage /></MemoryRouter>
    </QueryClientProvider>,
  );
}
const card = async (name: string) => within(await screen.findByRole('region', { name }));
const texts = (all: HTMLElement[]) => all.map((one) => one.textContent);

beforeEach(() => {
  vi.clearAllMocks();
  answers = { '/hr-home': () => home(), '/hr-approvals/counts': () => waiting(), '/payroll/changes': () => ({ waiting: [] }) };
  api.get.mockImplementation(async (url: string) => ({ data: { success: true, data: await answers[url](), meta: {} } }));
});
afterEach(() => vi.useRealTimers());

describe('Home', () => {
  it('names what no run takes any more, and leads to it', async () => {
    const debt = { kind: 'ADVANCE' as const, month: null, part: null, givenOn: '2026-12-03', left: '2870.45' };
    answers['/hr-home'] = () => home({ openDebts: { count: 23, debts: [
      { ...debt, id: 'd1', employee: { id: 'e1', name: 'Asha Rao' }, lastDay: '2026-12-11' }, { ...debt, id: 'd2', employee: { id: 'e2', name: 'Bala Kumar' }, lastDay: null },
      { ...debt, id: 'd3', kind: 'OVERPAID', month: '2026-11', givenOn: null, left: '600.00', employee: { id: 'e3', name: 'Chitra' }, lastDay: '2026-12-11' },
    ] } });
    open();
    const links = (await card('Owed, and not taken by a run')).getAllByRole('link');
    expect(links.map((link: HTMLElement) => link.getAttribute('href'))).toEqual(['/hr/advances', '/hr/advances?open=d1', '/hr/advances?open=d2', '/hr/advances?open=d3', '/hr/advances']);
    expect(texts(links).slice(1)).toEqual([
      'Asha RaoAdvance of 3 Dec 2026: ₹2,870.45 left. Last working day 11 December 2026.', 'Bala KumarAdvance of 3 Dec 2026: ₹2,870.45 left. No month that is still to be paid takes a cut of it.',
      'ChitraOverpaid in November 2026: ₹600 left. Last working day 11 December 2026.', 'More of them20',
    ]);
  });

  it('says of which paid runs somebody still waits for a payslip', async () => {
    const run = { month: '2026-12', type: 'MONTHLY' as const, ownerOnly: false };
    answers['/hr-home'] = () => home({ payslipsLeft: [
      { ...run, id: 'm1', left: { count: 22, people: names('Asha', 'Bala').people } }, { ...run, id: 'o1', ownerOnly: true, left: names('Farid') }, { ...run, id: 'l1', type: 'LEAVER', left: names('Devi') },
    ] });
    open();
    const links = (await card('Payslips to give out')).getAllByRole('link');
    expect(links.map((link: HTMLElement) => link.getAttribute('href'))).toEqual(['/hr/payroll/runs/2026-12?part=Payslips', '/hr/payroll/runs/o1?part=Payslips', '/hr/payroll/runs/l1?part=Payslips']);
    expect(texts(links)).toEqual(['December 2026Paid, and no payslip yet: Asha, Bala and 20 more', 'Your own run, December 2026Paid, and no payslip yet: Farid', 'Leaver run: DeviPaid, and no payslip yet: Devi']);
  });

  it('has neither card when nothing is open, and with an older server', async () => {
    answers['/hr-home'] = () => home({ openDebts: { count: 0, debts: [] }, payslipsLeft: [] });
    open();
    await card('People');
    for (const name of ['Owed, and not taken by a run', 'Payslips to give out']) expect(screen.queryByRole('region', { name })).not.toBeInTheDocument();
  });

  it('greets by the clocks of the company, and lets one add somebody', async () => {
    open();
    expect(await screen.findByRole('heading', { level: 1, name: 'Good morning, Asha' })).toBeInTheDocument();
    expect(screen.getByText('Thursday, 24 December 2026')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Add employee' })).toHaveAttribute('href', '/hr/employees/new');
  });

  it('leaves out each block that is null, instead of a zero', async () => {
    open();
    expect(texts((await card('People')).getAllByRole('listitem'))).toEqual(['Work here today52', 'On notice2', 'Joined in the last 30 days3', 'Last day within the next 30 days1']);
    expect(texts(screen.getAllByRole('heading', { level: 2 }))).toEqual(['People']);
    expect(screen.queryByText(/setup list/)).not.toBeInTheDocument();
    expect(asked('/hr-home/today')).toBe(0);
  });

  it('names whose last pay is open, with its day, and leads to the leaver run', async () => {
    answers['/hr-home'] = () => home({ lastPays: [{ id: 'e1', name: 'Asha Rao', lastDay: '2026-12-11', due: '2026-12-13', payOpen: true }, { id: 'e2', name: 'Bala Kumar', lastDay: '2026-12-01', due: '2026-12-03', payOpen: false }] });
    const { unmount } = open();
    const link = (await card('Last pay due')).getByRole('link');
    expect(link).toHaveTextContent('Asha RaoLast working day 11 December 2026. Due on Sunday 13 December 2026.');
    expect(link).toHaveAttribute('href', '/hr/payroll?leaver=e1');
    unmount();
    answers['/hr-home'] = () => home({ lastPays: [] });
    open();
    await card('People');
    expect(screen.queryByRole('region', { name: 'Last pay due' })).not.toBeInTheDocument();
  });

  it('leads nobody to the run for their own last pay', async () => {
    useHrDoor.setState({ access: { state: 'OPEN', codeUntil: null, lockMinutes: 30, twoStep: null, applies: true, can: { changePeople: true }, ownEmployeeId: 'e1' } } as never);
    answers['/hr-home'] = () => home({ lastPays: [{ id: 'e1', name: 'Asha Rao', lastDay: '2026-12-11', due: '2026-12-13', payOpen: true }] });
    open();
    act(() => useAuthStore.setState({ user: { id: 'u1', companyId: 'co-1', email: 'a@x.test', name: 'Asha Rao', role: 'STAFF', isHr: true, permissions: ['employee:read', 'employee:write', 'payroll:read', 'payroll:manage'] } } as never));
    const due = await card('Last pay due');
    expect(due.getByText(/Only the Owner can start this run\.$/)).toBeInTheDocument();
    expect(due.queryByRole('link')).not.toBeInTheDocument();
    act(() => useHrDoor.setState({ access: null } as never));
  });

  it('names a leaver run that waits for the Owner by its person, and opens it by its id', async () => {
    const since = '2026-12-20T05:00:00Z';
    answers['/hr-home'] = () => home({ owner: owner({ needsYou: [{ month: '2026-12', since, id: 'm1', type: 'MONTHLY' }, { month: '2026-12', since, id: 'l1', type: 'LEAVER', people: [{ id: 'e1', name: 'Asha Rao' }] }] }) });
    open();
    const links = (await card('Needs you')).getAllByRole('link');
    expect(links.map((link) => link.getAttribute('href'))).toEqual(['/hr/payroll/runs/2026-12', '/hr/payroll/runs/l1']);
    expect(links[1]).toHaveTextContent(/^Leaver run: Asha Rao/);
  });

  it('leads from each number and name of HR to where one does something about it', async () => {
    answers['/hr-home'] = () => home({
      setup: { missing: 4 },
      phoneApp: { joined: 40, invited: 6, expired: 1, notInvited: 5, blocked: 0, phonesWaiting: 2 },
      documents: { over: 1, soon: 2, people: names('Bala', 'Chitra') },
      notice: { unread: 5, notAgreed: names('Deepa'), accountAfterNo: names('Farid') },
      notReady: { withoutAccount: names('Gita'), withoutPay: names('Hari') },
    });
    open();
    expect(await screen.findByText('4 things are missing in the setup list')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Open the list' })).toHaveAttribute('href', '/hr/setup?show=Still+open');
    expect(screen.getByRole('link', { name: /On notice/ })).toHaveAttribute('href', '/hr/employees?status=ON_NOTICE');
    expect(texts((await card('Phone app')).getAllByRole('listitem'))).toEqual(['Have joined40', 'Invited6', 'Invited, but the invitation is over1', 'Not invited5', 'Blocked0', 'New phones that wait2']);
    expect(screen.getByRole('link', { name: 'Chitra' })).toHaveAttribute('href', '/hr/employees/chitra?tab=documents');
    expect(screen.getByRole('link', { name: /Have not read it yet/ })).toHaveAttribute('href', '/hr/settings/privacy-notice?view=Who+has+read+it&show=NOT_YET');
    expect(screen.getByRole('link', { name: 'Deepa' })).toHaveAttribute('href', '/hr/employees/deepa?tab=login');
    expect(screen.getByRole('link', { name: 'Farid' })).toHaveAttribute('href', '/hr/employees/farid?tab=login');
    expect(screen.getByRole('link', { name: 'Gita' })).toHaveAttribute('href', '/hr/employees/gita?tab=bank');
    expect(screen.getByRole('link', { name: 'Hari' })).toHaveAttribute('href', '/hr/payroll/structures?employee=hari');
  });

  it('has what stands in Approvals only there: the phones that wait, and those who do not agree', async () => {
    const [phoneApp, notice] = [{ joined: 40, invited: 6, expired: 0, notInvited: 5, blocked: 0 }, { unread: 0, accountAfterNo: nobody }];
    answers['/hr-home'] = () => home({ phoneApp: { ...phoneApp, phonesWaiting: 2 }, notice: { ...notice, notAgreed: names('Deepa') } });
    const { unmount } = open();
    expect(await screen.findByText('Do not agree: 1')).toBeInTheDocument();
    expect(screen.getByText('New phones that wait')).toBeInTheDocument();
    expect(asked('/hr-approvals/counts')).toBe(0);
    unmount();
    answers['/hr-home'] = () => home({ attendance: true, phoneApp: { ...phoneApp, phonesWaiting: null }, notice: { ...notice, notAgreed: null } });
    answers['/hr-home/today'] = () => today();
    open();
    await card('To do');
    expect(texts((await card('Phone app')).getAllByRole('listitem'))).toEqual(['Have joined40', 'Invited6', 'Not invited5', 'Blocked0']);
    expect(texts((await card('Privacy notice')).getAllByRole('listitem'))).toEqual(['Have not read it yet0']);
  });

  it('says it in words when nothing is wrong', async () => {
    answers['/hr-home'] = () => home({ documents: { over: 0, soon: 0, people: nobody }, notReady: { withoutAccount: nobody, withoutPay: nobody }, owner: owner() });
    open();
    expect(await screen.findByText('No document ends within the next 30 days.')).toBeInTheDocument();
    for (const text of [
      'Everybody has a salary, and a bank account or a UPI ID.', 'Nothing waits for you.', 'No payroll run has been started yet.',
      'Nobody is new or has left, and no bank account and no salary was changed.', 'Nobody but an Owner changed settings, check-in rules, shifts or holidays.',
    ]) expect(await screen.findByText(text)).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Late' })).not.toBeInTheDocument();
  });
});

describe('to do', () => {
  beforeEach(() => {
    answers['/hr-home'] = () => home({ attendance: true });
    answers['/hr-home/today'] = () => today();
  });

  it('has the numbers of Approvals, each with its lines behind it', async () => {
    answers['/hr-approvals/counts'] = () => waiting({ CORRECTION: 3, CHECK_IN: 5, CHECK_OUT: 2, DAY: 4, NEW_PHONE: 1, NOTICE: 1 });
    open();
    const block = await card('To do');
    expect(texts(block.getAllByRole('listitem'))).toEqual([
      'Requests waiting for you3', 'Check-ins to look at5', 'Days not complete6', 'Check-outs: 2Days: 4', 'New phones1', 'Do not agree to the privacy notice, and check in by phone1',
    ]);
    expect(block.getAllByRole('link').map((link) => link.getAttribute('href'))).toEqual(['', '?kind=CORRECTION', '?kind=CHECK_IN', '?kind=CHECK_OUT', '?kind=DAY', '?kind=NEW_PHONE', '?kind=NOTICE'].map((end) => `/hr/approvals${end}`));
  });

  it('has extra time and work on holidays only while there is some, and not from a server without them', async () => {
    answers['/hr-approvals/counts'] = () => ({ ...waiting({ EXTRA_TIME: 3, HOLIDAY_WORK: 1 }), extra: true });
    const { unmount } = open();
    const block = await card('To do');
    expect(block.getByRole('link', { name: /^Extra time to confirm/ })).toHaveTextContent('Extra time to confirm3');
    expect(block.getByRole('link', { name: /^Extra time to confirm/ })).toHaveAttribute('href', '/hr/approvals?kind=EXTRA_TIME');
    expect(block.getByRole('link', { name: /^Work on holidays/ })).toHaveAttribute('href', '/hr/approvals?kind=HOLIDAY_WORK');
    unmount();
    answers['/hr-approvals/counts'] = () => ({ total: 1, kinds: { CORRECTION: 1, CHECK_IN: 0, CHECK_OUT: 0, DAY: 0, NEW_PHONE: 0, NOTICE: 0 }, forOwner: 0 });
    open();
    expect(texts((await card('To do')).getAllByRole('listitem'))).toEqual(['Requests waiting for you1', 'Check-ins to look at0', 'Days not complete0', 'New phones0']);
  });

  it('says it in words when nothing waits, and tells HR what waits for the Owner', async () => {
    const { unmount } = open();
    expect((await card('To do')).getByText('Nothing about attendance waits for HR.')).toBeInTheDocument();
    unmount();
    answers['/hr-approvals/counts'] = () => waiting({ CORRECTION: 2 }, 1);
    open();
    const block = await card('To do');
    expect(block.getByText(/waits for the Owner\./)).toHaveTextContent('1 of these waits for the Owner.');
    expect(block.getByRole('link', { name: '1 of these' })).toHaveAttribute('href', '/hr/approvals?for=owner');
  });

  it('gives the Owner what only they can decide under "Needs you"', async () => {
    answers['/hr-home'] = () => home({ attendance: true, owner: owner() });
    answers['/hr-approvals/counts'] = () => waiting({ DAY: 4 }, 3);
    const { unmount } = open();
    await card('To do');
    const needsYou = await card('Needs you');
    expect(needsYou.getByRole('link')).toHaveTextContent('Approvals for you alone: 3');
    expect(needsYou.getByRole('link')).toHaveAttribute('href', '/hr/approvals?for=owner');
    expect(needsYou.queryByText('Nothing waits for you.')).not.toBeInTheDocument();
    expect((await card('To do')).queryByText(/for the Owner/)).not.toBeInTheDocument();
    unmount();
    // Whoever works for HR can decide them too, or nobody works for HR.
    answers['/hr-approvals/counts'] = () => waiting({ DAY: 4 });
    open();
    await card('To do');
    expect((await card('Needs you')).getByRole('link')).toHaveTextContent('Approvals: 4');
    expect((await card('Needs you')).getByRole('link')).toHaveAttribute('href', '/hr/approvals');
    expect(screen.queryByText('Nothing waits for you.')).not.toBeInTheDocument();
  });

  it('gives the Owner the changes of pay that wait for a yes, and claims nothing while they are not known', async () => {
    answers['/hr-home'] = () => home({ attendance: true, owner: owner() });
    answers['/payroll/changes'] = () => ({ waiting: [{ id: 'c1' }, { id: 'c2' }] });
    const { unmount } = open();
    const row = await (await card('Needs you')).findByRole('link');
    expect(row).toHaveTextContent('Changes of pay and accounts: 2');
    expect(row).toHaveAttribute('href', '/hr/payroll/changes');
    unmount();
    answers['/payroll/changes'] = () => { throw new Error('down'); };
    open();
    expect(await screen.findByText('Nothing about attendance waits for HR.')).toBeInTheDocument();
    expect(screen.queryByText('Nothing waits for you.')).not.toBeInTheDocument();
  });

  it('that does not load says so, and no block claims that nothing waits', async () => {
    let isDown = true;
    answers['/hr-home'] = () => home({ attendance: true, owner: owner() });
    answers['/hr-approvals/counts'] = () => { if (isDown) throw new Error('down'); return waiting(); };
    open();
    expect(await screen.findByText('The list of what is to do did not load')).toBeInTheDocument();
    expect(screen.queryByText('Nothing waits for you.')).not.toBeInTheDocument();
    isDown = false;
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByText('Nothing about attendance waits for HR.')).toBeInTheDocument();
    expect(screen.getByText('Nothing waits for you.')).toBeInTheDocument();
  });
});

describe('what only the Owner sees', () => {
  it('stands on top, with the runs that wait and the newest one', async () => {
    answers['/hr-home'] = () => home({ owner: owner({
      needsYou: [{ month: '2026-12', since: '2026-12-24T03:30:00Z' }], late: [{ month: '2026-11', since: null }],
      run: { month: '2026-12', status: 'REVIEW', people: 24, net: '410000.00', before: { month: '2026-11', people: 1, net: '12000.00' } },
      leaverLogins: { text: 'Ravi has left, and their paid login is still open.', to: '/hr/employees/ravi' },
    }) });
    open();
    const waits = (await card('Needs you')).getAllByRole('link');
    expect(waits[0]).toHaveAttribute('href', '/hr/payroll/runs/2026-12');
    expect(waits[0]).toHaveTextContent('Payroll of December 2026Waits for your yes since 24 Dec 2026, 09:00In review');
    expect(waits[1]).toHaveAttribute('href', '/hr/employees/ravi');
    expect(waits[1]).toHaveTextContent(/^Logins of leavers/);
    expect((await card('This payroll')).getByText('24 people, ₹4,10,000 net. ₹12,000 more than November, 1 person more.')).toBeInTheDocument();
    expect((await card('Late')).getByRole('link')).toHaveTextContent('Payroll of November 2026Approved, and not paid yetApproved');
    expect(texts(screen.getAllByRole('heading', { level: 2 }))).toEqual(['Needs you', 'This payroll', 'Late', 'Look before you say yes', 'What HR changed', 'People']);
  });

  it('tells the own payroll of the Owner from the one of HR for the same month, and opens it by its id', async () => {
    const both = [{ month: '2027-01', since: null, id: 'run-1', ownerOnly: false }, { month: '2027-01', since: null, id: 'own-1', ownerOnly: true }];
    answers['/hr-home'] = () => home({ owner: owner({ needsYou: both, late: [both[1]] }) });
    open();
    const waits = (await card('Needs you')).getAllByRole('link');
    expect(waits.map((link: HTMLElement) => link.getAttribute('href'))).toEqual(['/hr/payroll/runs/2027-01', '/hr/payroll/runs/own-1']);
    expect(waits[0]).toHaveTextContent(/^Payroll of January 2027/);
    expect(waits[1]).toHaveTextContent(/^Your own payroll of January 2027/);
    expect((await card('Late')).getByRole('link')).toHaveTextContent(/^Your own payroll of January 2027/);
  });

  it('says how many of a run are still to be paid, and names whose last pay it is', async () => {
    const late = [
      { month: '2027-01', since: null, id: 'r1', type: 'MONTHLY' as const, due: '2027-02-05', open: 2, held: 0 },
      { month: '2026-12', since: null, id: 'r2', type: 'LEAVER' as const, people: [{ id: 'e1', name: 'Asha Rao' }], due: '2026-12-13', open: 0, held: 1 },
      { month: '2027-01', since: null, id: 'r3', type: 'EXTRA' as const, due: null, open: 1, held: 0 },
    ];
    answers['/hr-home'] = () => home({ owner: owner({ late }) });
    open();
    const rows = (await card('Late')).getAllByRole('link');
    expect(rows.map((link: HTMLElement) => link.getAttribute('href'))).toEqual(['/hr/payroll/runs/2027-01', '/hr/payroll/runs/r2', '/hr/payroll/runs/r3']);
    expect(rows[0]).toHaveTextContent('Payroll of January 20272 people are not paid yet. Due on 5 Feb 2027.');
    expect(rows[1]).toHaveTextContent('Leaver run: Asha Rao1 salary is held. Due on 13 Dec 2026.');
    expect(rows[2]).toHaveTextContent('Extra run, January 20271 person is not paid yet.');
  });

  it('names who changed since the last approval, with the lines of the history behind it', async () => {
    const many = { count: 23, people: Array.from({ length: 20 }, (_, index) => ({ id: `n${index}`, name: `New ${index}` })) };
    answers['/hr-home'] = () => home({ owner: owner({ look: {
      added: many, left: names('Ravi'), bank: names('Bala'), pay: names('Chitra', 'Deepa'),
      endedParts: { count: 21, parts: [{ part: 'HRA', lastDay: '2026-12-31' }] }, sameNumber: { count: 1, numbers: [names('Asha', 'Bala')] },
    } }) });
    open();
    const block = await card('Look before you say yes');
    expect(block.getByText('Since the payroll of November 2026 was approved, 1 Dec 2026, 10:30.')).toBeInTheDocument();
    expect(block.getByText('New people: 23')).toBeInTheDocument();
    expect(block.getByText(/and 3 more/)).toBeInTheDocument();
    expect(block.getByRole('link', { name: 'Change history: New people' })).toHaveAttribute('href', '/hr/history?kind=employee&from=2026-12-01');
    expect(block.getByRole('link', { name: 'Change history: Salary changed' })).toHaveAttribute('href', '/hr/history?from=2026-12-01');
    expect(block.getByRole('link', { name: 'Chitra' })).toHaveAttribute('href', '/hr/employees/chitra?tab=history');
    expect(block.getByRole('link', { name: /Ended for everybody: 21HRA, last day 31 Dec 2026\. And 20 more/ })).toHaveAttribute('href', '/hr/payroll/components');
    expect(block.getByText('One mobile number for more than one person: 1')).toBeInTheDocument();
  });

  it('shows what HR changed, by whom and when', async () => {
    const lines = [{ id: 'h1', action: 'SHIFT_TIMES_CHANGED', thing: 'Morning', by: 'Meera Nair', at: '2026-12-20T05:12:00Z' }];
    answers['/hr-home'] = () => home({ owner: owner({ hrChanged: { count: 21, lines } }) });
    open();
    const block = await card('What HR changed');
    expect(block.getByRole('listitem')).toHaveTextContent('Times of a shift changed: MorningMeera Nair, 20 Dec 2026, 10:42');
    expect(block.getByText('and 20 more')).toBeInTheDocument();
    expect(block.getByRole('link')).toHaveAttribute('href', '/hr/history?kind=setup&from=2026-12-01');
  });
});

describe('today', () => {
  const tiles = () => screen.getAllByRole('link').filter((link) => /show=/.test(link.getAttribute('href') ?? '') && !link.closest('table'));

  it('counts everybody once, and each number opens those people', async () => {
    answers['/hr-home'] = () => home({ attendance: true });
    answers['/hr-home/today'] = () => today();
    open();
    expect(await screen.findByText('51 people, as of 10:42')).toBeInTheDocument();
    expect(texts(tiles())).toEqual(['In274 of them late', 'Not in3people', 'Starts later6people', 'Off5people', 'No shift1person', 'HR marks2people', 'Who came late']);
    expect(tiles().map((link) => link.getAttribute('href'))).toEqual(['in', 'out', 'later', 'off', 'no-shift', 'hr-marks', 'late'].map((show) => `/hr/attendance?date=2026-12-24&show=${show}`));
    expect(screen.getByText(/7 people work in shops without attendance\./)).toBeInTheDocument();
    expect(screen.queryByRole('table')).not.toBeInTheDocument();
  });

  it('has the same by shop, with a line for the people without one', async () => {
    answers['/hr-home'] = () => home({ attendance: true });
    answers['/hr-home/today'] = () => today({ notStarted: 0, counts: counts({ onLeave: 1 }), shops: [
      { shop: { id: 's1', name: 'Main shop' }, ...counts({ in: 19, onLeave: null }) }, { shop: null, ...counts({ in: 8, late: 0 }) },
    ] });
    open();
    const table = within(await screen.findByRole('table', { name: 'Today by shop' }));
    expect(texts(table.getAllByRole('columnheader'))).toEqual(['Shop', 'In', 'Late', 'Not in', 'On leave', 'Starts later', 'Off', 'No shift', 'HR marks']);
    expect(texts(table.getAllByRole('row').slice(1))).toEqual(['Main shop194306512', 'No shop80306512']);
    expect(table.getByRole('link', { name: 'In, Main shop: 19' })).toHaveAttribute('href', '/hr/attendance?date=2026-12-24&shop=s1&show=in');
    expect(table.getByRole('link', { name: 'Off, No shop: 5' })).toHaveAttribute('href', '/hr/attendance?date=2026-12-24&shop=none&show=off');
    expect(screen.queryByText(/shops without attendance/)).not.toBeInTheDocument();
  });

  it('keeps the rest of the page when these numbers do not load', async () => {
    let isDown = true;
    answers['/hr-home'] = () => home({ attendance: true });
    answers['/hr-home/today'] = () => { if (isDown) throw new Error('down'); return today(); };
    open();
    expect(await screen.findByText('The numbers of today did not load')).toBeInTheDocument();
    expect(screen.getByRole('region', { name: 'People' })).toBeInTheDocument();
    isDown = false;
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByText('51 people, as of 10:42')).toBeInTheDocument();
  });
});

describe('attendance', () => {
  it('has a sign of loading until the numbers are there', async () => {
    let arrive = (_: HrToday) => {};
    answers['/hr-home'] = () => home({ attendance: true });
    answers['/hr-home/today'] = () => new Promise<HrToday>((resolve) => { arrive = resolve; });
    open();
    expect(await screen.findByRole('status', { name: 'Loading the numbers of today' })).toBeInTheDocument();
    await act(async () => arrive(today()));
    expect(await screen.findByText('51 people, as of 10:42')).toBeInTheDocument();
    expect(screen.queryByRole('status', { name: 'Loading the numbers of today' })).not.toBeInTheDocument();
  });

  it('that is switched off meanwhile leaves no mark on a page that is up to date', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    answers['/hr-home'] = () => home({ attendance: true });
    answers['/hr-home/today'] = () => today();
    open();
    await screen.findByText('51 people, as of 10:42');
    answers['/hr-home'] = () => home();
    answers['/hr-home/today'] = () => { throw { response: { status: 403, data: { success: false, error: { code: 'FORBIDDEN', message: 'Attendance is not switched on' } } } }; };
    await act(() => vi.advanceTimersByTimeAsync(60_000));
    await waitFor(() => expect(screen.queryByText(/as of 10:42/)).not.toBeInTheDocument());
    expect(screen.getByRole('region', { name: 'People' })).toBeInTheDocument();
    expect(screen.queryByText(/^Not up to date/)).not.toBeInTheDocument();
  });
});

describe('loading again', () => {
  it('asks every minute while the page is open, and says so when an answer is missing', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    open();
    await screen.findByRole('region', { name: 'People' });
    expect(asked('/hr-home')).toBe(1);
    answers['/hr-home'] = () => home({ people: { working: 53, onNotice: 0, joined: 0, leaving: 0 } });
    await act(() => vi.advanceTimersByTimeAsync(60_000));
    await waitFor(() => expect(screen.getByText('53')).toBeInTheDocument());
    answers['/hr-home'] = () => { throw new Error('down'); };
    await act(() => vi.advanceTimersByTimeAsync(60_000));
    expect(await screen.findByText(/^Not up to date since/)).toBeInTheDocument();
    expect(screen.getByText('53')).toBeInTheDocument();
  });
});
