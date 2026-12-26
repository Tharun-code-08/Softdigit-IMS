import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { toast } from 'sonner';
import type { PayChange } from '@/hooks/use-pay-changes';
import { useAuthStore } from '@/store/authStore';
import { HrApp } from '../../HrApp';

// The real hooks run against a fake API, so these tests see exactly what is sent.
const api = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn(), patch: vi.fn(), put: vi.fn(), delete: vi.fn(), defaults: { headers: { common: {} } } }));
vi.mock('@/api/client', () => ({ api }));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn() }, Toaster: () => null }));

const ok = (data: unknown) => ({ data: { success: true, data, meta: {} } });
const refusal = (status: number, code: string, message: string, details?: object) => ({ response: { status, data: { success: false, error: { code, message, details } } } });
const change = (more: Partial<PayChange> = {}): PayChange => ({
  id: 'c1', kind: 'PAY_SET', employee: { id: 'e1', name: 'Asha Rao', employeeCode: 'EMP-1', left: null }, part: 'Basic pay', now: '₹18,000 a month', next: '₹20,000 a month', day: '2027-01-01',
  until: null, others: [], seen: 's1', reason: 'Raise', by: 'Meena Iyer', at: '2026-12-24T06:00:00.000Z', refused: null, ...more,
});
const setting = (value: string) => ({ key: 'PAYROLL_APPROVAL', version: 1, now: { id: null, value, text: value, from: null, by: null, reason: null }, coming: [], earlier: [], whoMayChange: 'OWNER', problem: null });

let waiting: PayChange[];
let answers: Record<string, () => unknown>;
const signIn = (role: string, permissions: string[] = [], more: object = {}) =>
  useAuthStore.setState({ initialized: true, accessToken: 'token', user: { id: 'u1', companyId: 'co-1', shopId: 's1', email: 'a@x.test', name: 'Someone', role, permissions, ...more } } as never);
function open(path = '/hr/payroll/changes') {
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter initialEntries={[path]}><Routes><Route path="/hr/*" element={<HrApp />} /></Routes></MemoryRouter>
    </QueryClientProvider>,
  );
}
const card = async (name = 'Basic pay of Asha Rao (EMP-1)') => within(await screen.findByRole('region', { name }));
const window_ = async () => within(await screen.findByRole('dialog'));
const isClosed = () => waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
type Queries = ReturnType<typeof within>;
const press = (inside: Queries, name: string) => fireEvent.click(inside.getByRole('button', { name }));
const askedFor = (url: string) => api.get.mock.calls.filter(([called]) => called === url).length;
const tabs = () => within(screen.getByRole('navigation', { name: 'Payroll' })).getAllByRole('link').map((link) => link.textContent);

beforeEach(() => {
  vi.clearAllMocks();
  vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-25T06:00:00Z') });
  signIn('OWNER');
  waiting = [change()];
  answers = {
    '/auth/hr-access': () => ({ applies: false, state: 'OPEN', codeUntil: null, lockMinutes: 30, can: { changePeople: true }, twoStep: null }),
    '/payroll/setup': () => ({ version: 4, firstMonth: '2027-01', month: '2027-01', missing: [], warnings: [] }),
    '/payroll/covers': () => ({ month: '2027-01', people: [], open: 0, tellsEsi: true }),
    '/payroll/changes': () => ({ waiting }),
    '/payroll/runs': () => [],
    '/hr-settings': () => [setting('OWNER_ALL')],
  };
  api.get.mockImplementation(async (url: string) => {
    if (url in answers) return ok(await answers[url]());
    throw new Error(`no answer for ${url}`);
  });
  api.post.mockImplementation(async () => { waiting = waiting.slice(1); return ok({ waiting }); });
});
afterEach(() => { vi.useRealTimers(); });

describe('what waits for the Owner', () => {
  it('says what was, what is asked for, from when, by whom and why', async () => {
    open();
    const shown = await card();
    expect(shown.getAllByRole('definition').map(({ textContent }) => textContent)).toEqual(['₹18,000 a month', '₹20,000 a month', '1 Jan 2027']);
    expect(shown.getByText('Meena Iyer, 24 Dec 2026. Reason: Raise')).toBeInTheDocument();
    expect(shown.getByRole('link', { name: 'Asha Rao' })).toHaveAttribute('href', '/hr/employees/e1?tab=salary');
  });

  it('of a mistake and of an end it says which pay, with its first or its last day', async () => {
    waiting = [change({ kind: 'PAY_END', now: '₹25,000 a month', next: 'Taken out as a mistake', day: '2027-02-01' }), change({ id: 'c2', kind: 'PAY_END', part: 'House rent', next: 'Ends', day: '2027-03-31' })];
    open();
    const said = async (name: string) => (await card(name)).getAllByRole('term').map((term) => `${term.textContent}: ${term.nextSibling?.textContent}`);
    expect(await said('Basic pay of Asha Rao (EMP-1)')).toEqual(['Now: ₹25,000 a month', 'New: Taken out as a mistake', 'From: 1 Feb 2027']);
    expect(await said('House rent of Asha Rao (EMP-1)')).toEqual(['Now: ₹18,000 a month', 'New: Ends', 'Last day: 31 Mar 2027']);
  });

  const ASKS: [string, Partial<PayChange>, string, string][] = [
    ['pay', {}, 'Basic pay of Asha Rao (EMP-1)', 'From 1 Jan 2027 on Basic pay of Asha Rao (EMP-1) is ₹20,000 a month in place of ₹18,000 a month.'],
    ['pay of a new part', { now: 'None' }, 'Basic pay of Asha Rao (EMP-1)', 'From 1 Jan 2027 on Basic pay of Asha Rao (EMP-1) is ₹20,000 a month.'],
    ['a last day', { kind: 'PAY_END', next: 'Ends', day: '2027-03-31' }, 'Basic pay of Asha Rao (EMP-1)', 'Basic pay of Asha Rao (EMP-1), ₹18,000 a month, ends on 31 Mar 2027.'],
    ['a mistake', { kind: 'PAY_END', now: '₹25,000 a month', next: 'Taken out as a mistake', day: '2027-02-01' }, 'Basic pay of Asha Rao (EMP-1)', 'Basic pay of Asha Rao (EMP-1), ₹25,000 a month from 1 Feb 2027, is taken out as a mistake, and is never paid.'],
    ['an account', { kind: 'BANK', part: null, now: 'Asha Rao, •••• 2222, HDFC0000123', next: 'Asha Rao, •••• 2222 (another number), HDFC0000123', reason: null }, 'Bank account of Asha Rao (EMP-1)',
      'From 1 Jan 2027 on the bank account of Asha Rao (EMP-1) is: Asha Rao, •••• 2222 (another number), HDFC0000123. Before: Asha Rao, •••• 2222, HDFC0000123.'],
    ['a UPI ID whose day has passed', { kind: 'UPI', part: null, now: 'No UPI ID', next: 'asha@bank', day: '2026-12-20', reason: null }, 'UPI ID of Asha Rao (EMP-1)', 'From today on the UPI ID of Asha Rao (EMP-1) is: asha@bank.'],
    ['an account before a planned one', { kind: 'BANK', part: null, now: 'No account', next: 'Asha Rao, •••• 2222', until: '2027-01-31', reason: null }, 'Bank account of Asha Rao (EMP-1)', 'From 1 Jan 2027 to 31 Jan 2027 the bank account of Asha Rao (EMP-1) is: Asha Rao, •••• 2222.'],
    ['pay from a day that has passed', { day: '2026-12-20' }, 'Basic pay of Asha Rao (EMP-1)', 'From 20 Dec 2026 on Basic pay of Asha Rao (EMP-1) is ₹20,000 a month in place of ₹18,000 a month.'],
  ];
  it.each(ASKS)('asks once more what a yes to %s does, and then says yes', async (_, more, name, sentence) => {
    waiting = [change(more)];
    open();
    press(await card(name), 'Yes');
    const dialog = await window_();
    expect(dialog.getByText(sentence)).toBeInTheDocument();
    expect(api.post).not.toHaveBeenCalled();
    press(dialog, 'Yes, change it');
    await waitFor(() => expect(api.post).toHaveBeenCalledWith('/payroll/changes/c1/confirm', { seen: 's1' }));
    await isClosed();
    expect(await screen.findByText('Nothing waits for you.')).toBeInTheDocument();
  });

  it('an account whose first day has passed says so on its card, and pay does not', async () => {
    waiting = [change({ day: '2026-12-20' }), change({ id: 'c2', kind: 'BANK', part: null, day: '2026-12-20' })];
    open();
    expect((await card('Bank account of Asha Rao (EMP-1)')).getByText('That day has passed, so it starts on the day of the yes.')).toBeInTheDocument();
    expect((await card()).queryByText(/has passed/)).not.toBeInTheDocument();
  });

  it('says what a yes does to other pay, on the card and once more in the window', async () => {
    waiting = [change({
      until: '2027-01-31',
      others: [
        { pay: '₹25,000 a month', from: '2027-02-01', until: null, effect: 'STAYS' }, { pay: '₹19,000 a month', from: '2027-01-10', until: '2027-01-20', effect: 'TAKEN_OUT' },
        { pay: '₹17,000 a month', from: '2026-01-01', until: '2026-12-31', effect: 'CHANGES' }, { pay: '₹16,000 a month', from: '2025-01-01', until: null, effect: 'CHANGES' }, { pay: '₹15,000 a month', from: '2027-03-01', until: null, effect: 'COMES_BACK' },
        { pay: '₹14,000 a month', from: '2027-01-02', until: '2027-03-31', effect: 'END_LOST' },
      ],
    })];
    const SENTENCES = [
      '₹25,000 a month from 1 Feb 2027 stays as it is.', '₹19,000 a month from 10 Jan 2027 to 20 Jan 2027 is taken out and does not count any more.', '₹17,000 a month from 1 Jan 2026 then ends on 31 Dec 2026.',
      '₹16,000 a month from 1 Jan 2025 then goes on without a last day.', '₹15,000 a month from 1 Mar 2027 counts again.', '₹14,000 a month from 2 Jan 2027 was to end on 31 Mar 2027. The new pay goes on after that day.',
    ];
    open();
    const shown = await card();
    for (const sentence of SENTENCES) expect(shown.getByText(sentence)).toBeInTheDocument();
    expect(shown.getByText('To').nextSibling).toHaveTextContent('31 Jan 2027');
    press(shown, 'Yes');
    const dialog = await window_();
    expect(dialog.getByText('From 1 Jan 2027 to 31 Jan 2027 Basic pay of Asha Rao (EMP-1) is ₹20,000 a month in place of ₹18,000 a month.')).toBeInTheDocument();
    for (const sentence of SENTENCES) expect(dialog.getByText(sentence)).toBeInTheDocument();
  });

  it('a yes that was for something else closes the window, says so and shows the change anew', async () => {
    api.post.mockImplementationOnce(async () => {
      waiting = [change({ seen: 's2', others: [{ pay: '₹25,000 a month', from: '2027-02-01', until: null, effect: 'TAKEN_OUT' }] })];
      throw refusal(409, 'CHANGE_LOOKS_DIFFERENT', 'x');
    });
    open();
    press(await card(), 'Yes');
    press(await window_(), 'Yes, change it');
    await isClosed();
    expect(toast.error).toHaveBeenCalledWith('Something else about this pay changed meanwhile. Look at it again before you say yes.', expect.anything());
    expect(await screen.findByText('₹25,000 a month from 1 Feb 2027 is taken out and does not count any more.')).toBeInTheDocument();
  });

  it('two people with one name are told apart by their number, and in both windows', async () => {
    waiting = [change(), change({ id: 'c2', employee: { id: 'e2', name: 'Asha Rao', employeeCode: 'EMP-2', left: null } })];
    open();
    await card();
    const second = await card('Basic pay of Asha Rao (EMP-2)');
    for (const [button, title] of [['Yes', 'Say yes: Basic pay of Asha Rao (EMP-2)?'], ['No', 'Say no: Basic pay of Asha Rao (EMP-2)?']]) {
      press(second, button);
      expect(await screen.findByRole('dialog', { name: title })).toBeInTheDocument();
      press(await window_(), 'Cancel');
      await isClosed();
    }
  });

  it.each([['2027-01-31', 'Left on 31 Jan 2027.'], [null, 'Has left.']])('says of somebody who has left when that was: %s', async (on, sentence) => {
    waiting = [change({ employee: { id: 'e1', name: 'Asha Rao', employeeCode: 'EMP-1', left: { on } } })];
    open();
    expect((await card()).getByText(sentence)).toBeInTheDocument();
  });

  it('does not say that nothing waits while the new payroll is switched off', async () => {
    answers['/payroll/changes'] = () => { throw refusal(403, 'PAYROLL_OFF', 'x'); };
    open();
    expect(await screen.findByText('The new payroll is not switched on')).toBeInTheDocument();
    expect(screen.queryByText('Nothing waits for you.')).not.toBeInTheDocument();
  });

  it('a no needs its reason', async () => {
    open();
    press(await card(), 'No');
    const dialog = await window_();
    press(dialog, 'Say no');
    expect(dialog.getByLabelText('Reason')).toHaveAccessibleDescription('Write why not.');
    expect(api.post).not.toHaveBeenCalled();
    fireEvent.change(dialog.getByLabelText('Reason'), { target: { value: ' Too early ' } });
    press(dialog, 'Say no');
    await waitFor(() => expect(api.post).toHaveBeenCalledWith('/payroll/changes/c1/refuse', { reason: 'Too early' }));
    await isClosed();
  });

  it.each(['Yes', 'No'])('one that is decided already closes the window, says so and is gone: %s', async (button) => {
    api.post.mockImplementationOnce(async () => { waiting = []; throw refusal(409, 'CHANGE_DECIDED', 'This is decided already, or a newer change took its place. Load the page again.'); });
    open();
    press(await card(), button);
    const dialog = await window_();
    if (button === 'No') fireEvent.change(dialog.getByLabelText('Reason'), { target: { value: 'x' } });
    press(dialog, button === 'Yes' ? 'Yes, change it' : 'Say no');
    await isClosed();
    expect(toast.error).toHaveBeenCalledWith('This is decided already, or a newer change took its place.', expect.anything());
    expect(await screen.findByText('Nothing waits for you.')).toBeInTheDocument();
  });

  it('what a rule refuses stands in the window, and it goes on waiting', async () => {
    api.post.mockRejectedValueOnce(refusal(409, 'BANK_YES_MISSING', 'Asha Rao has not said yes to the bank text.'));
    open();
    press(await card(), 'Yes');
    const dialog = await window_();
    press(dialog, 'Yes, change it');
    expect(await dialog.findByText('Asha Rao has not said yes to the bank text.')).toBeInTheDocument();
    press(dialog, 'Cancel');
    await card();
  });
});

describe('the tab and who sees it', () => {
  it('has its number for the Owner while changes wait', async () => {
    open('/hr/payroll');
    await waitFor(() => expect(tabs()).toContain('Waiting for you (1)'));
  });

  it('is there without a number when nothing waits', async () => {
    waiting = [];
    open('/hr/payroll');
    await waitFor(() => expect(tabs()).toContain('Waiting for you'));
  });

  it('is there while something is left from before, also when changes count at once', async () => {
    answers['/hr-settings'] = () => [setting('OWNER')];
    open('/hr/payroll');
    await waitFor(() => expect(tabs()).toContain('Waiting for you (1)'));
  });

  it('is gone when changes count at once and nothing waits', async () => {
    waiting = [];
    answers['/hr-settings'] = () => [setting('OWNER')];
    open('/hr/payroll');
    await waitFor(() => expect(askedFor('/payroll/changes')).toBeGreaterThan(0));
    await waitFor(() => expect(tabs()).toContain('Pay setup'));
    expect(tabs().join()).not.toContain('Waiting');
  });

  it.each([
    ['HR', 'SALES', ['employee:read', 'employee:write', 'payroll:read', 'payroll:manage'], { isHr: true }],
    ['the Accountant', 'ACCOUNTANT', ['employee:read', 'payroll:read'], {}],
  ])('%s has no tab, and on the page only the sentence', async (_, role, permissions, more) => {
    signIn(role, permissions, more);
    open();
    expect(await screen.findByText('This page is for the Owner')).toBeInTheDocument();
    await waitFor(() => expect(tabs()).toContain('Pay setup'));
    expect(tabs().join()).not.toContain('Waiting');
    expect(askedFor('/payroll/changes')).toBe(0);
  });
});
