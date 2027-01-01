import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import type { Finding, FullPayslip, FullRun, ListedRun, RunCheck } from '@/hooks/use-payroll';
import { useHrDoor } from '@/lib/hr-door';
import { useAuthStore } from '@/store/authStore';
import { changeText } from '../../history/history-text';
import { RunPage } from '../RunPage';
import { RunsPage } from '../RunsPage';
import { inGroups, NOT_TOLD, whyNotSend } from './check-text';

// The real hooks run against a fake API, so these tests see exactly what is sent.
const api = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn(), patch: vi.fn(), put: vi.fn(), delete: vi.fn(), defaults: { headers: { common: {} } } }));
vi.mock('@/api/client', () => ({ api }));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn() }, Toaster: () => null }));

const ok = (data: unknown) => ({ data: { success: true, data, meta: {} } });
const refusal = (status: number, code: string, message: string, details?: object) => ({ response: { status, data: { success: false, error: { code, message, details } } } });

const point = (code: string, employeeId: string, name: string, text: string, link = `/hr/employees/${employeeId}`): Finding => ({ code, employeeId, name, text, link, hash: `${code}-${employeeId}` });
const less = point('NET_CHANGED', '1', 'Asha Rao', '₹9,000 in place of ₹16,200 in December 2026.', '/hr/payroll/runs/2027-01?part=Payslips&open=1');
const noBank = point('NO_BANK', '4', 'Devi Nair', 'No bank account and no UPI ID.', '/hr/employees/4?tab=bank');
const undecided = point('PF_NOT_DECIDED', '2', 'Bala Kumar', 'PF can change in January 2027. Say on the tab Salary what holds.', '/hr/employees/2?tab=salary');
const slip = (id: string, name: string, more: Partial<FullPayslip> = {}): FullPayslip =>
  ({ id: `p${id}`, employeeId: id, employee: { id, name, employeeCode: `EMP-${id}` }, gross: '18000.00', deductions: '9000.00', net: '9000.00', lines: [], lastMonthNet: null, causes: [], facts: null, ...more });

let run: FullRun;
/** Without its own calculation and review it belongs to the run as it is. */
type CheckAnswer = Omit<RunCheck, 'calculation' | 'reviewedAt'> & Partial<Pick<RunCheck, 'calculation' | 'reviewedAt'>>;
let check: CheckAnswer;
let runs: ListedRun[];
const NOTHING: CheckAnswer = { upToDate: true, mustFix: [], lookAt: [], since: null, salaryChanged: [], comparedWith: '2026-12', unread: 0 };
const full = (more: Partial<FullRun> = {}): FullRun => ({
  id: 'run-1', method: 'FULL', periodYear: 2027, periodMonth: 1, status: 'DRAFT', actions: ['generate', 'review'], payDue: '2027-02-05', cannotApprove: null,
  grossTotal: '72000.00', deductionsTotal: '32339.00', netTotal: '39661.00', employeeCount: 5, notCalculated: [], payGaps: [], ownerOnlyCount: 0, outOfDate: false, calculation: 'c1', reviewedAt: null,
  payslips: [slip('1', 'Asha Rao', { lastMonthNet: '16200.00', causes: ['Damage ₹5,455, not in December 2026', 'And 2 more'] })], ...more,
});
const inReview = (more: Partial<FullRun> = {}) => full({ status: 'REVIEW', actions: ['approve', 'return'], reviewedAt: '2027-02-01T05:00:00.000Z', notCalculated: null, ...more });
const EVERYTHING = ['payroll:read', 'payroll:manage', 'employee:private'];
const checkNow = (): RunCheck => ({ calculation: run.calculation ?? null, reviewedAt: run.reviewedAt ?? null, ...check });
const signIn = (role: string, permissions: string[] = [], isHr = false) =>
  useAuthStore.setState({ initialized: true, accessToken: 'token', user: { id: 'u1', companyId: 'co-1', shopId: 's1', email: 'a@x.test', name: 'Someone', role, permissions, isHr } } as never);

async function open(path = '/hr/payroll/runs/2027-01?part=Check') {
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter initialEntries={[path]}><Routes><Route path="/hr/payroll" element={<RunsPage />} /><Route path="/hr/payroll/runs/:month" element={<RunPage />} /><Route path="*" element={null} /></Routes></MemoryRouter>
    </QueryClientProvider>,
  );
  await screen.findByRole('heading', { level: 1 });
}
const region = async (name: string) => within(await screen.findByRole('region', { name }));
const tick = (name: RegExp) => fireEvent.click(within(screen.getByRole('group', { name })).getByRole('checkbox', { name: 'Looked at' }));
const press = (name: string) => fireEvent.click(screen.getByRole('button', { name }));
const sendButton = () => screen.findByRole('button', { name: 'Send for review' });
const askedCheck = () => api.get.mock.calls.filter(([url]) => url === '/payroll/runs/run-1/check').length;

beforeEach(() => {
  vi.clearAllMocks();
  window.sessionStorage.clear();
  signIn('OWNER');
  run = full();
  runs = [{ id: 'run-1', method: 'FULL', periodYear: 2027, periodMonth: 1, status: 'DRAFT' }];
  check = { ...NOTHING, lookAt: [less, noBank] };
  api.get.mockImplementation(async (url: string) => {
    if (url === '/payroll/runs') return ok(runs);
    if (url === '/payroll/runs/run-1') return ok(run);
    if (url === '/payroll/runs/run-1/check') return ok(checkNow());
    if (url === '/payroll/setup') throw refusal(403, 'PAYROLL_OFF', 'Off');
    if (url === '/payroll/inputs') return ok({ month: '2027-01', people: [] });
    return ok([]);
  });
  api.post.mockResolvedValue(ok({}));
});
afterEach(() => { vi.restoreAllMocks(); useHrDoor.setState({ access: null }); });

describe('the words of the check', () => {
  it('has every point under a heading, also one that the page does not know', () => {
    const later = point('SOMETHING_NEW', '9', 'Kiran', 'x');
    expect(inGroups([later, noBank, less]).map(({ title, points }) => [title, points.map(({ name }) => name)])).toEqual([['Bank accounts', ['Devi Nair']], ['Pay', ['Asha Rao']], ['Other points', ['Kiran']]]);
    expect(inGroups([])).toEqual([]);
  });

  it.each([
    [{ hasPayslips: false, upToDate: false, toFix: 2, open: 1 }, 'Calculate first.'],
    [{ hasPayslips: true, upToDate: false, toFix: 2, open: 1 }, 'Calculate again first.'],
    [{ hasPayslips: true, upToDate: true, toFix: 2, open: 1 }, '2 points must be put right first.'],
    [{ hasPayslips: true, upToDate: true, toFix: 1, open: 0 }, '1 point must be put right first.'],
    [{ hasPayslips: true, upToDate: true, toFix: 0, open: 4 }, '4 points are not ticked yet.'],
    [{ hasPayslips: true, upToDate: true, toFix: 0, open: 1 }, '1 point is not ticked yet.'],
    [{ hasPayslips: true, upToDate: true, toFix: 0, open: 0 }, ''],
  ])('says what comes first: %o', (state, text) => {
    expect(whyNotSend(state)).toBe(text);
  });
});

it('the history says how many points were confirmed, and that a run was approved although something had changed', () => {
  expect(changeText({ field: 'pointsConfirmed', from: null, to: '6' }, 'RUN_REVIEW')).toBe('Points confirmed: 6');
  expect(changeText({ field: 'outOfDate', from: null, to: 'true' }, 'RUN_APPROVED')).toBe('Approved without what changed since the review: Yes');
});

describe('the check of a draft', () => {
  it('sends exactly the points that were ticked, once all of them are', async () => {
    await open();
    expect(await sendButton()).toBeDisabled();
    expect(screen.getByText('2 points are not ticked yet.')).toBeInTheDocument();
    expect(screen.getByText('Nothing has to be put right.')).toBeInTheDocument();
    const lookAt = await region('Look at (2)');
    expect(lookAt.getAllByRole('heading', { level: 3 }).map((heading: HTMLElement) => heading.textContent)).toEqual(['Bank accounts', 'Pay']);
    expect(lookAt.getByRole('link', { name: 'Devi Nair' })).toHaveAttribute('href', '/hr/employees/4?tab=bank');
    tick(/^Asha Rao/);
    expect(screen.getByText('1 point is not ticked yet.')).toBeInTheDocument();
    tick(/^Devi Nair/);
    api.post.mockImplementationOnce(async () => { run = inReview(); return ok({}); });
    press('Send for review');
    await waitFor(() => expect(api.post).toHaveBeenCalledWith('/payroll/runs/run-1/review', {
      calculation: 'c1', confirmed: [{ code: 'NET_CHANGED', employeeId: '1', hash: 'NET_CHANGED-1' }, { code: 'NO_BANK', employeeId: '4', hash: 'NO_BANK-4' }],
    }));
    expect(await screen.findByRole('heading', { name: 'Before you say yes' })).toBeInTheDocument();
  });

  it('names what must be put right first, with the way there', async () => {
    check = { ...NOTHING, mustFix: [undecided] };
    await open();
    const mustFix = await region('Must be put right (1)');
    expect(mustFix.getByText(undecided.text)).toBeInTheDocument();
    expect(mustFix.getByRole('link', { name: 'Bala Kumar' })).toHaveAttribute('href', '/hr/employees/2?tab=salary');
    expect(mustFix.queryByRole('checkbox')).not.toBeInTheDocument();
    expect(screen.getByText('Nothing to look at.')).toBeInTheDocument();
    expect(await sendButton()).toBeDisabled();
    expect(screen.getByText('1 point must be put right first.')).toBeInTheDocument();
  });

  it('keeps the ticks of points that stayed when the list has changed, and marks the new ones', async () => {
    check = { ...NOTHING, lookAt: [less, noBank] };
    await open();
    await sendButton();
    tick(/^Asha Rao/);
    tick(/^Devi Nair/);
    const other = { ...less, text: '₹8,900 in place of ₹16,200 in December 2026.', hash: 'NET_CHANGED-1-other' };
    api.post.mockImplementationOnce(async () => {
      check = { ...NOTHING, lookAt: [other, noBank] };
      throw refusal(409, 'FINDINGS_CHANGED', 'Look at the list.', { check: checkNow() });
    });
    press('Send for review');
    expect(await screen.findByText('The run was not sent, because the list has changed.')).toBeInTheDocument();
    const asha = within(await screen.findByRole('group', { name: /^Asha Rao: ₹8,900/ }));
    expect(asha.getByText('New')).toBeInTheDocument();
    expect(asha.getByRole('checkbox')).not.toBeChecked();
    const devi = within(screen.getByRole('group', { name: /^Devi Nair/ }));
    expect(devi.queryByText('New')).not.toBeInTheDocument();
    expect(devi.getByRole('checkbox')).toBeChecked();
    expect(await sendButton()).toBeDisabled();
  });

  it('keeps the ticks while another part of the run is open', async () => {
    await open();
    await sendButton();
    tick(/^Asha Rao/);
    press('Payslips');
    await screen.findByRole('table', { name: 'Payslips for January 2027' });
    press('Check');
    expect(within(await screen.findByRole('group', { name: /^Asha Rao/ })).getByRole('checkbox')).toBeChecked();
  });

  describe('after a look at another page', () => {
    const KEY = 'hr-run-ticks:u1:run-1';
    const isTicked = async (name: RegExp) => (within(await screen.findByRole('group', { name })).getByRole('checkbox') as HTMLInputElement).checked;
    async function comeBack() {
      cleanup();
      await open();
    }

    it('has the ticks still, and a point that has changed is open again', async () => {
      check = { ...NOTHING, lookAt: [less, noBank] };
      await open();
      await sendButton();
      tick(/^Asha Rao/);
      tick(/^Devi Nair/);
      // Only the hashes: no name and no amount.
      await waitFor(() => expect(JSON.parse(window.sessionStorage.getItem(KEY)!)).toEqual(['NET_CHANGED-1', 'NO_BANK-4']));
      check = { ...NOTHING, lookAt: [{ ...less, hash: 'NET_CHANGED-1-other' }, noBank] };
      await comeBack();
      expect(await isTicked(/^Asha Rao/)).toBe(false);
      expect(await isTicked(/^Devi Nair/)).toBe(true);
    });

    it('has none of another person', async () => {
      window.sessionStorage.setItem('hr-run-ticks:u2:run-1', JSON.stringify(['NET_CHANGED-1']));
      await open();
      expect(await isTicked(/^Asha Rao/)).toBe(false);
    });

    it('keeps none once the run has gone for review', async () => {
      check = { ...NOTHING, lookAt: [less] };
      await open();
      await sendButton();
      tick(/^Asha Rao/);
      api.post.mockImplementationOnce(async () => { run = inReview(); return ok({}); });
      press('Send for review');
      expect(await screen.findByRole('heading', { name: 'Before you say yes' })).toBeInTheDocument();
      await waitFor(() => expect(window.sessionStorage.getItem(KEY)).toBeNull());
    });

    it('keeps none either when somebody else has sent the run', async () => {
      window.sessionStorage.setItem(KEY, JSON.stringify(['NET_CHANGED-1']));
      run = inReview();
      await open();
      await waitFor(() => expect(window.sessionStorage.getItem(KEY)).toBeNull());
    });

    it('keeps none on an open page when the answer got lost and the run is in review', async () => {
      check = { ...NOTHING, lookAt: [less] };
      await open();
      await sendButton();
      tick(/^Asha Rao/);
      api.post.mockImplementationOnce(async () => { run = inReview(); throw { response: { status: 504 } }; });
      press('Send for review');
      expect(await screen.findByRole('heading', { name: 'Before you say yes' })).toBeInTheDocument();
      await waitFor(() => expect(window.sessionStorage.getItem(KEY)).toBeNull());
    });

    it('has none from before the run was sent back, also when this page never saw it in review', async () => {
      window.sessionStorage.setItem(KEY, JSON.stringify(['NET_CHANGED-1']));
      run = full({ returnedAt: '2027-02-02T05:00:00.000Z', returnReason: 'Look again' });
      await open();
      expect(await isTicked(/^Asha Rao/)).toBe(false);
      tick(/^Asha Rao/);
      await comeBack();
      expect(await isTicked(/^Asha Rao/)).toBe(true);
    });

    it('works while the page is open when the storage is blocked', async () => {
      const { getItem } = Storage.prototype;
      const blocked = (): never => { throw new DOMException('Blocked', 'SecurityError'); };
      // Other parts of the site read it too, so only the ticks are blocked.
      vi.spyOn(Storage.prototype, 'getItem').mockImplementation(function (this: Storage, key: string) { return key === KEY ? blocked() : getItem.call(this, key); });
      vi.spyOn(Storage.prototype, 'setItem').mockImplementation(blocked);
      vi.spyOn(Storage.prototype, 'removeItem').mockImplementation(blocked);
      await open();
      await sendButton();
      tick(/^Asha Rao/);
      expect(await isTicked(/^Asha Rao/)).toBe(true);
      expect(screen.getByText('1 point is not ticked yet.')).toBeInTheDocument();
    });
  });

  it('says what comes first while the server offers no review', async () => {
    run = full({ outOfDate: true, actions: ['generate'] });
    check = { ...check, upToDate: false };
    await open();
    expect(await sendButton()).toBeDisabled();
    expect(screen.getByText('Calculate again first.')).toBeInTheDocument();
  });

  it('reads the run again when only the check knows of a change', async () => {
    check = { ...check, upToDate: false };
    const answer = api.get.getMockImplementation()!;
    let reads = 0;
    api.get.mockImplementation(async (url: string) => (url === '/payroll/runs/run-1' && ++reads > 1 ? ok(full({ outOfDate: true, actions: ['generate'] })) : answer(url)));
    await open();
    expect(await screen.findByRole('button', { name: 'Calculate again' })).toBeInTheDocument();
  });

  it("shows the server's sentence above the button for any other refusal", async () => {
    check = NOTHING;
    await open();
    await sendButton();
    api.post.mockRejectedValueOnce(refusal(409, 'RUN_OUT_OF_DATE', 'Something changed since this was calculated.'));
    press('Send for review');
    expect(await screen.findByRole('alert')).toHaveTextContent('The run was not sent for review.Something changed since this was calculated.');
  });

  it('says that a step was not done for want of a code, and not that no answer came', async () => {
    check = NOTHING;
    await open();
    await sendButton();
    api.post.mockRejectedValueOnce(new Error('This is not done yet. Do it again.'));
    press('Send for review');
    expect(await screen.findByRole('alert')).toHaveTextContent('The run was not sent for review.This is not done yet. Do it again.');
  });

  it('shows no empty boxes, and takes no second press, until the run is read again', async () => {
    check = { ...NOTHING, lookAt: [less] };
    await open();
    await sendButton();
    tick(/^Asha Rao/);
    let answer: (value: unknown) => void = () => undefined;
    const before = api.get.getMockImplementation()!;
    api.post.mockImplementationOnce(async () => {
      api.get.mockImplementation((url: string) => (url === '/payroll/runs/run-1' ? new Promise((resolve) => { answer = resolve; }) : before(url)));
      return ok({});
    });
    press('Send for review');
    await waitFor(() => expect(screen.getByRole('button', { name: 'Sending' })).toBeDisabled());
    expect(within(screen.getByRole('group', { name: /^Asha Rao/ })).getByRole('checkbox')).toBeChecked();
    run = inReview();
    answer(ok(run));
    expect(await screen.findByRole('heading', { name: 'Before you say yes' })).toBeInTheDocument();
  });

  it('cannot be sent under the check of other payslips', async () => {
    check = { ...NOTHING, calculation: 'c2' };
    await open();
    expect(await screen.findByText('The run and its check do not fit together')).toBeInTheDocument();
    expect(await sendButton()).toBeDisabled();
    check = NOTHING;
    press('Try again');
    await waitFor(() => expect(screen.getByRole('button', { name: 'Send for review' })).toBeEnabled());
  });

  it('is read again when the check says that nothing has to be calculated any more', async () => {
    check = NOTHING;
    const answer = api.get.getMockImplementation()!;
    let reads = 0;
    api.get.mockImplementation(async (url: string) => (url === '/payroll/runs/run-1' && ++reads === 1 ? ok(full({ outOfDate: true, actions: ['generate'] })) : answer(url)));
    await open();
    await waitFor(() => expect(screen.getByRole('button', { name: 'Send for review' })).toBeEnabled());
    expect(screen.queryByText('Something changed since this was calculated.')).not.toBeInTheDocument();
  });

  it('says what could not be compared, and then not that there is nothing', async () => {
    check = { ...NOTHING, comparedWith: null, unread: 3 };
    await open();
    expect(await screen.findByText('The bank or ID numbers of 3 people could not be read, so nobody can say whether two people share one.')).toBeInTheDocument();
    expect(screen.getByText('There is no payroll of December 2026 to compare with.')).toBeInTheDocument();
    expect(screen.queryByText('Nothing to look at.')).not.toBeInTheDocument();
  });

  it('says when the month before is not finished', async () => {
    runs.push({ id: 'run-0', method: 'FULL', periodYear: 2026, periodMonth: 12, status: 'DRAFT' });
    check = { ...check, comparedWith: null };
    await open();
    expect(await screen.findByText('The payroll of December 2026 is not finished, so nothing is compared with it.')).toBeInTheDocument();
  });

  it('says why it was sent back', async () => {
    run = full({ returnReason: 'Bonus is missing', returnedAt: '2027-02-02T05:00:00.000Z' });
    await open();
    expect(screen.getByText('Bonus is missing')).toBeInTheDocument();
    expect(screen.getByText(/^Sent back to draft on /)).toBeInTheDocument();
  });
});

describe('who sees what of the check', () => {
  it('somebody who only reads has the lists without ticks and buttons, and is told where they end', async () => {
    signIn('ACCOUNTANT', ['payroll:read']);
    run = full({ actions: [] });
    check = { ...NOTHING, mustFix: [undecided], lookAt: [less] };
    await open();
    expect((await region('Look at (1)')).queryByRole('checkbox')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Send for review' })).not.toBeInTheDocument();
    expect(screen.getByText(NOT_TOLD)).toBeInTheDocument();
  });

  it('somebody who may change payroll and does not work for HR is told who sends the run', async () => {
    signIn('ACCOUNTANT', EVERYTHING);
    run = full({ actions: ['generate'] });
    await open();
    expect(await screen.findByText('Only the Owner or HR can send this run for review.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Send for review' })).not.toBeInTheDocument();
  });

  it('whoever sees everything is told of no end of the list', async () => {
    await open();
    await sendButton();
    expect(screen.queryByText(NOT_TOLD)).not.toBeInTheDocument();
  });

  it('nobody puts their own record right', async () => {
    signIn('STAFF', EVERYTHING);
    useHrDoor.setState({ access: { applies: true, state: 'OPEN', codeUntil: null, can: { changePeople: true, showCode: true, approvePhone: true, giveHr: false }, twoStep: null, ownEmployeeId: '2' } } as never);
    check = { ...NOTHING, mustFix: [undecided, point('PT_NOT_DECIDED', '2', 'Bala Kumar', 'Nobody has said what was taken for October 2026 to March 2027 before January 2027.', '/hr/payroll/opening?month=2027-01')] };
    await open();
    const mustFix = await region('Must be put right (2)');
    expect(mustFix.getAllByText('Only the Owner can put this right.')).toHaveLength(2);
    expect(mustFix.queryByRole('link')).not.toBeInTheDocument();
  });

  it('but HR puts right what is about the company, also when it stands under their own name', async () => {
    signIn('STAFF', EVERYTHING, true);
    useHrDoor.setState({ access: { applies: true, state: 'OPEN', codeUntil: null, can: { changePeople: true }, twoStep: null, ownEmployeeId: '2' } } as never);
    check = { ...NOTHING, mustFix: [point('PART_NOT_SET', '2', 'Bala Kumar', '"Phone" has no kind yet.', '/hr/payroll/components')] };
    await open();
    const mustFix = await region('Must be put right (1)');
    expect(mustFix.getByRole('link', { name: 'Bala Kumar' })).toHaveAttribute('href', '/hr/payroll/components');
    expect(mustFix.queryByText('Only the Owner can put this right.')).not.toBeInTheDocument();
  });

  it('a server without these steps has no check either, and the page says so', async () => {
    run = full({ actions: ['generate'], payDue: undefined });
    await open();
    expect(screen.getByText('This run cannot be sent for review yet.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Check' })).not.toBeInTheDocument();
    expect(askedCheck()).toBe(0);
  });

  it('an approved run keeps the amounts of each person beside the release', async () => {
    run = full({ status: 'APPROVED', actions: ['return', 'release'], notCalculated: null });
    await open();
    const table = await screen.findByRole('table');
    const headers = within(table).getAllByRole('columnheader').map((header: HTMLElement) => header.textContent);
    expect(headers).toEqual(expect.arrayContaining(['Employee', 'Gross', 'Deductions', 'Net', 'Last month', 'Change', 'Payslip']));
  });

  it('the run is read again when somebody has approved it meanwhile, because it has no check any more', async () => {
    run = inReview();
    let isApproved = false;
    const answer = api.get.getMockImplementation()!;
    api.get.mockImplementation(async (url: string) => {
      if (url !== '/payroll/runs/run-1/check') return answer(url);
      isApproved = true;
      run = full({ status: 'APPROVED', actions: [], reviewedAt: '2027-02-01T05:00:00.000Z' });
      throw refusal(409, 'RUN_STATUS_CHANGED', 'This run is approved.');
    });
    await open();
    await waitFor(() => expect(within(screen.getByRole('group', { name: 'Part of the run' })).getAllByRole('button').map((button: HTMLElement) => button.textContent)).toEqual(['Inputs', 'Payslips']));
    expect(isApproved).toBe(true);
  });

  it('there is no check once the run is approved', async () => {
    run = full({ status: 'APPROVED', actions: ['return'], notCalculated: null });
    await open();
    expect(await screen.findByRole('table', { name: 'Payslips for January 2027' })).toBeInTheDocument();
    expect(within(screen.getByRole('group', { name: 'Part of the run' })).getAllByRole('button').map((button: HTMLElement) => button.textContent)).toEqual(['Inputs', 'Payslips']);
    expect(askedCheck()).toBe(0);
  });
});

describe('a run in review', () => {
  beforeEach(() => {
    run = inReview({ employer: { pf: '3000.00', pension: '4000.00', insurance: '300.00', pfAdmin: '500.00', esi: '1200.00', missedPf: '0.00', total: '9000.00' } });
    check = { ...check, since: '2027-01-03T06:00:00.000Z', salaryChanged: [{ id: '1', name: 'Asha Rao' }, { id: '2', name: 'Bala Kumar' }] };
  });

  it('opens for whoever may approve with everything to read, and approves the total and the review that were shown', async () => {
    await open('/hr/payroll/runs/2027-01');
    expect(await screen.findByRole('heading', { name: 'Before you say yes' })).toBeInTheDocument();
    expect((await region('Look at (2)')).queryByRole('checkbox')).not.toBeInTheDocument();
    expect((await screen.findByRole('region', { name: 'Pay changed' })).textContent).toBe('Pay changed since the last payroll: Asha Rao, Bala Kumar');
    const row = (label: string) => screen.getAllByText(label, { selector: 'dt' })[0].nextElementSibling?.textContent;
    expect([row('People'), row('Net pay'), row('Paid by the company on top')]).toEqual(['5', '₹39,661', '₹9,000']);
    press('Approve');
    const dialog = within(await screen.findByRole('dialog', { name: 'Approve the January 2027 run?' }));
    expect(dialog.getByText('No money moves now')).toBeInTheDocument();
    expect(dialog.getByText('₹32,339')).toBeInTheDocument();
    api.post.mockImplementationOnce(async () => { run = full({ status: 'APPROVED', actions: ['return'], notCalculated: null }); return ok({}); });
    fireEvent.click(dialog.getByRole('button', { name: 'Approve' }));
    await waitFor(() => expect(api.post).toHaveBeenCalledWith('/payroll/runs/run-1/approve', { expectedNetTotal: '39661.00', reviewedAt: '2027-02-01T05:00:00.000Z' }));
    expect(await screen.findByText('The payslips are fixed. Only the Owner can send the run back to draft.')).toBeInTheDocument();
  });

  it('keeps the sentence of a refusal after the window is gone', async () => {
    await open('/hr/payroll/runs/2027-01');
    await screen.findByRole('heading', { name: 'Before you say yes' });
    await waitFor(() => expect(screen.getByRole('button', { name: 'Approve' })).toBeEnabled());
    press('Approve');
    api.post.mockImplementationOnce(async () => {
      run = inReview({ actions: ['return'], cannotApprove: 'Only the Owner approves payroll here.' });
      throw refusal(403, 'OWNER_ONLY', 'Only the Owner approves payroll here.');
    });
    fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Approve' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('The run was not approved. Only the Owner approves payroll here.');
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
  });

  it('is not approved for want of a code, and says so', async () => {
    await open('/hr/payroll/runs/2027-01');
    fireEvent.click(await screen.findByRole('button', { name: 'Approve' }));
    api.post.mockRejectedValueOnce(new Error('This step was not done, because no code was typed.'));
    fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Approve' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('The run was not approved. This step was not done, because no code was typed.');
  });

  it('is not approved under the points of an older review, which are read again once and then on request', async () => {
    check = { ...check, reviewedAt: '2027-01-31T05:00:00.000Z' };
    await open();
    expect(await screen.findByText('The run and its check do not fit together')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Approve' })).toBeDisabled();
    expect(askedCheck()).toBe(2);
    check = { ...check, reviewedAt: run.reviewedAt };
    press('Try again');
    await waitFor(() => expect(screen.getByRole('button', { name: 'Approve' })).toBeEnabled());
    expect(screen.queryByText('The run and its check do not fit together')).not.toBeInTheDocument();
  });

  it('can be sent back also when its check does not load, but not approved', async () => {
    const answer = api.get.getMockImplementation()!;
    api.get.mockImplementation(async (url: string) => { if (url.endsWith('/check')) throw refusal(500, 'INTERNAL', 'Server trouble'); return answer(url); });
    await open();
    expect(await screen.findByText('Server trouble')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Approve' })).toBeDisabled();
    press('Send back to draft');
    expect(await screen.findByRole('dialog', { name: 'Send the January 2027 run back to draft' })).toBeInTheDocument();
  });

  it('tells everybody else why they may not approve, and lets HR send it back in the state that was shown', async () => {
    signIn('STAFF', EVERYTHING, true);
    run = inReview({ actions: ['return'], cannotApprove: 'The pay of somebody in HR is in this run, so only the Owner can approve it.' });
    await open();
    expect(await screen.findByText('The pay of somebody in HR is in this run, so only the Owner can approve it.')).toBeInTheDocument();
    expect(screen.getByText('Waiting for approval')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Approve' })).not.toBeInTheDocument();
    press('Send back to draft');
    const dialog = within(await screen.findByRole('dialog'));
    fireEvent.change(dialog.getByLabelText('Reason'), { target: { value: 'Bonus is missing' } });
    fireEvent.click(dialog.getByRole('button', { name: 'Send back to draft' }));
    await waitFor(() => expect(api.post).toHaveBeenCalledWith('/payroll/runs/run-1/return', { reason: 'Bonus is missing', status: 'REVIEW' }));
  });

  it('names the later run that stands on it', async () => {
    run = full({ status: 'APPROVED', actions: ['return'], notCalculated: null });
    await open('/hr/payroll/runs/2027-01');
    press('Send back to draft');
    const dialog = within(await screen.findByRole('dialog'));
    fireEvent.change(dialog.getByLabelText('Reason'), { target: { value: 'Wrong month' } });
    api.post.mockRejectedValueOnce(refusal(409, 'LATER_RUN_USES_IT', 'The run for February 2027 already stands on this one.', { run: { id: 'run-2', month: '2027-02' } }));
    fireEvent.click(dialog.getByRole('button', { name: 'Send back to draft' }));
    expect(await dialog.findByText('The run for February 2027 already stands on this one.')).toBeInTheDocument();
    expect(dialog.getByRole('link', { name: 'Open February 2027' })).toHaveAttribute('href', '/hr/payroll/runs/2027-02');
    expect(api.post).toHaveBeenCalledWith('/payroll/runs/run-1/return', { reason: 'Wrong month', status: 'APPROVED' });
  });

  const NOT_IN_NUMBERS = 'Something changed since the review, and it is not in these numbers.';
  const openWindow = async () => {
    await waitFor(() => expect(screen.getByRole('button', { name: 'Approve' })).toBeEnabled());
    press('Approve');
    return within(await screen.findByRole('dialog', { name: 'Approve the January 2027 run?' }));
  };
  const sentYes = () => api.post.mock.calls.filter(([url]) => url === '/payroll/runs/run-1/approve').map(([, body]) => body);
  const YES = { expectedNetTotal: '39661.00', reviewedAt: '2027-02-01T05:00:00.000Z' };

  it('says that something changed since the review, and takes the yes of somebody who says that they know it', async () => {
    run = inReview({ outOfDate: true, asksOutOfDate: true });
    await open();
    expect(await screen.findByText('Something changed since this run was sent for review.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Calculate again' })).not.toBeInTheDocument();
    const dialog = await openWindow();
    expect(dialog.getByText(NOT_IN_NUMBERS)).toBeInTheDocument();
    expect(dialog.getByRole('button', { name: 'Approve' })).toBeDisabled();
    fireEvent.click(dialog.getByRole('checkbox', { name: 'I know that' }));
    fireEvent.click(dialog.getByRole('button', { name: 'Approve' }));
    await waitFor(() => expect(sentYes()).toEqual([{ ...YES, knowsOutOfDate: true }]));
  });

  it('asks the same with an older server, which would refuse the answer', async () => {
    run = inReview({ outOfDate: true });
    await open();
    const dialog = await openWindow();
    fireEvent.click(dialog.getByRole('checkbox', { name: 'I know that' }));
    fireEvent.click(dialog.getByRole('button', { name: 'Approve' }));
    await waitFor(() => expect(sentYes()).toEqual([YES]));
  });

  it('keeps the window open when the server knows of a change that the page did not have yet', async () => {
    await open();
    const dialog = await openWindow();
    expect(dialog.queryByText(NOT_IN_NUMBERS)).not.toBeInTheDocument();
    api.post.mockImplementationOnce(async () => { run = inReview({ outOfDate: true, asksOutOfDate: true }); throw refusal(409, 'CHANGED_SINCE_REVIEW', 'Something changed.'); });
    fireEvent.click(dialog.getByRole('button', { name: 'Approve' }));
    expect(await dialog.findByText(NOT_IN_NUMBERS)).toBeInTheDocument();
    expect(dialog.getByText('The run was not approved. To take it in, send the run back to draft first.')).toBeInTheDocument();
    expect(dialog.getByRole('button', { name: 'Approve' })).toBeDisabled();
    fireEvent.click(dialog.getByRole('checkbox', { name: 'I know that' }));
    fireEvent.click(dialog.getByRole('button', { name: 'Approve' }));
    await waitFor(() => expect(sentYes()).toEqual([YES, { ...YES, knowsOutOfDate: true }]));
  });

  it('names apart whose pay was changed after the review, also in a first payroll', async () => {
    check = { ...check, changedAfterReview: [{ id: '3', name: 'Chitra' }] };
    await open();
    const card = await screen.findByRole('region', { name: 'Pay changed' });
    expect([...card.querySelectorAll('p')].map(({ textContent }) => textContent)).toEqual(['Pay changed since the last payroll: Asha Rao, Bala Kumar', 'Pay changed after this review, so it is not in these numbers: Chitra']);
    cleanup();
    check = { ...check, since: null, salaryChanged: [] };
    await open();
    expect((await screen.findByRole('region', { name: 'Pay changed' })).textContent).toBe('Pay changed after this review, so it is not in these numbers: Chitra');
    expect(screen.getByRole('link', { name: 'Chitra' })).toHaveAttribute('href', '/hr/employees/3?tab=salary');
  });

  it('approves nothing without a total', async () => {
    run = inReview({ netTotal: null, grossTotal: null, deductionsTotal: null, employer: null, hiddenSinceCount: 1 });
    await open();
    expect(await screen.findByRole('button', { name: 'Approve' })).toBeDisabled();
    expect(screen.getAllByText('No total, because the pay of 1 person is with the Owner.')).toHaveLength(2);
  });
});

describe('no step tells anybody to pay', () => {
  it.each([['a draft', () => full()], ['in review', () => inReview()], ['approved', () => full({ status: 'APPROVED', actions: ['return'], notCalculated: null })]])('%s', async (_, made) => {
    run = made();
    await open('/hr/payroll/runs/2027-01');
    expect(screen.getByText('Payments are not ready on the website yet. Pay nobody by this run.')).toBeInTheDocument();
    expect(screen.getByText('Salaries are due on Friday 5 February 2027')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^(Pay|Export)/ })?.textContent ?? 'Payslips').toBe('Payslips');
    expect(screen.queryByText('to pay')).not.toBeInTheDocument();
  });
});

describe('the payslips beside the month before', () => {
  const columns = async () => within(within(await screen.findByRole('table', { name: 'Payslips for January 2027' })).getByRole('row', { name: /Asha/ })).getAllByRole('cell').slice(4).map((cell: HTMLElement) => cell.textContent);

  it('have the net pay of last month and the difference, and a dash where there is none', async () => {
    await open('/hr/payroll/runs/2027-01?part=Payslips');
    expect(await columns()).toEqual(['₹16,200', '₹7,200 less']);
  });

  it('have dashes when nothing was compared', async () => {
    run = full({ payslips: [slip('1', 'Asha Rao')] });
    await open('/hr/payroll/runs/2027-01?part=Payslips');
    expect(await columns()).toEqual(['—', '—']);
  });

  it('say when somebody of a link has none, and open nobody in the other part', async () => {
    await open('/hr/payroll/runs/2027-01?part=Payslips&open=4');
    expect(await screen.findByText('This person has no payslip in this run.')).toBeInTheDocument();
    press('Inputs');
    expect(await screen.findByText('Nobody works here in January 2027')).toBeInTheDocument();
    press('Payslips');
    await columns();
    expect(screen.queryByText('This person has no payslip in this run.')).not.toBeInTheDocument();
  });

  it('do not say that somebody has none when some pay of the run is hidden', async () => {
    run = full({ status: 'APPROVED', actions: [], notCalculated: null, netTotal: null, grossTotal: null, deductionsTotal: null, ownerOnlyCount: 1 });
    await open('/hr/payroll/runs/2027-01?part=Payslips&open=4');
    expect(await screen.findByText('There is no payslip to show here.')).toBeInTheDocument();
    expect(screen.queryByText('This person has no payslip in this run.')).not.toBeInTheDocument();
  });

  it('open from a point of the check, with the causes and what stood there at the review', async () => {
    run = inReview({
      payslips: [slip('1', 'Asha Rao', {
        lastMonthNet: '16200.00', causes: ['Damage ₹5,455, not in December 2026', 'And 2 more'],
        facts: { designation: 'Cashier', department: null, shop: 'T. Nagar', days: { month: 31, employed: 31, unpaid: '2', hours: null } },
      })],
    });
    await open();
    fireEvent.click((await region('Look at (2)')).getByRole('link', { name: 'Asha Rao' }));
    const dialog = within(await screen.findByRole('dialog', { name: 'Asha Rao' }));
    expect(dialog.getByRole('heading', { name: 'Compared with December 2026' })).toBeInTheDocument();
    expect(dialog.getAllByRole('listitem').map((item: HTMLElement) => item.textContent)).toEqual(['Damage ₹5,455, not in December 2026', 'And 2 more']);
    expect(['Designation', 'Shop', 'Days'].map((label) => dialog.getByText(label).nextElementSibling?.textContent)).toEqual(['Cashier', 'T. Nagar', '31 of 31 days, 2 unpaid days']);
    expect(dialog.queryByText('Department')).not.toBeInTheDocument();
  });
});

describe('the list of runs', () => {
  it('has the day on which salaries are due as soon as one run has it, and says why a total is missing', async () => {
    runs = [
      { id: 'run-1', method: 'FULL', periodYear: 2027, periodMonth: 1, status: 'APPROVED', payDue: '2027-02-05', netTotal: null, grossTotal: null, hiddenSinceCount: 1 },
      { id: 'run-0', method: 'SIMPLE', periodYear: 2026, periodMonth: 12, status: 'PAID', netTotal: '100.00', grossTotal: '100.00' },
    ];
    await open('/hr/payroll');
    const table = within(await screen.findByRole('table', { name: 'Payroll runs' }));
    expect(table.getByRole('columnheader', { name: 'Salaries due' })).toBeInTheDocument();
    const january = within(table.getByRole('row', { name: /January 2027/ }));
    expect(january.getByText('Fri 5 Feb 2027')).toBeInTheDocument();
    expect(january.getByText('No total, because the pay of 1 person is with the Owner.')).toBeInTheDocument();
    expect(within(table.getByRole('row', { name: /December 2026/ })).queryByText(/^No total/)).not.toBeInTheDocument();
  });

  it('has no such column without the new payroll', async () => {
    runs = [{ id: 'run-0', periodYear: 2026, periodMonth: 12, status: 'PAID', netTotal: '100.00' }];
    await open('/hr/payroll');
    await screen.findByRole('table', { name: 'Payroll runs' });
    expect(screen.queryByRole('columnheader', { name: 'Salaries due' })).not.toBeInTheDocument();
  });
});
