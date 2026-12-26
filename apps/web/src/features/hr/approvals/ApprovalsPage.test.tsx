import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { toast } from 'sonner';
import type { Approval } from '@/hooks/use-hr-approvals';
import { useAuthStore } from '@/store/authStore';
import { choose } from '@/test/choose';
import { asha, at, closed, day, line, monthDay, personDay, punch, results } from '../attendance/attendance-fixtures';
import { askedFor, askedLeave, checkIn, checkOut, correction, decided, leave, newPhone, notice, openDay } from './approval-fixtures';
import { ApprovalsPage } from './ApprovalsPage';

// The real hooks run against a fake API, so these tests see exactly what is sent.
const api = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn(), patch: vi.fn(), put: vi.fn(), delete: vi.fn() }));
vi.mock('@/api/client', () => ({ api }));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn() } }));
const csv = vi.hoisted(() => ({ files: [] as { name: string; text: string }[] }));
vi.mock('@/lib/csv', async (real) => ({ ...(await real<object>()), downloadCsv: (name: string, text: string) => csv.files.push({ name, text }) }));

type Params = Record<string, unknown>;
const LIST = '/hr-approvals';
const DECIDE = '/hr-approvals/corrections/decide';
type Page = { data: unknown[]; meta?: object };
let lists: (params: Params) => Page | Promise<Page>;
let client: QueryClient;
let answers: Record<string, (params: Params) => unknown>;
const ok = (data: unknown, meta = {}) => ({ data: { success: true, data, meta } });
const refuse = (status: number, message: string, field?: string) => ({ response: { status, data: { success: false, error: { message, ...(field && { details: { field } }) } } } });
const KINDS = { CORRECTION: 1, CHECK_IN: 1, CHECK_OUT: 1, DAY: 1, EXTRA_TIME: 0, HOLIDAY_WORK: 0, LEAVE: 0, PERMISSION: 0, AFTER_LOCK: 0, NEW_PHONE: 1, NOTICE: 0 };

const Address = () => { const { pathname, search } = useLocation(); return <output data-testid="address">{pathname + search}</output>; };
const address = () => screen.getByTestId('address').textContent;
function open(path = '/hr/approvals') {
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[path]}>
        <Address />
        <Routes>
          <Route path="/hr/approvals" element={<ApprovalsPage />} />
          <Route path="*" element={<p>Another page</p>} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}
const show = (...lines: Approval[]) => { lists = () => ({ data: lines }); };
const button = (name: string | RegExp) => screen.findByRole('button', { name });
const press = async (name: string | RegExp) => fireEvent.click(await button(name));
const tick = async (name: string | RegExp) => fireEvent.click(await screen.findByRole('checkbox', { name }));
const dialog = async (name?: string | RegExp) => within(await screen.findByRole('dialog', name ? { name } : undefined));
const type = (box: HTMLElement, value: string) => fireEvent.change(box, { target: { value } });
const reads = (url: string) => api.get.mock.calls.filter(([asked]) => asked === url).map(([, config]) => (config?.params ?? {}) as Params);

beforeEach(() => {
  vi.clearAllMocks();
  csv.files = [];
  // Only the clock: waiting still works. It is 23 December 2026, 11:30, in the company.
  vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-23T06:00:00Z') });
  useAuthStore.setState({ user: { id: 'u1', companyId: 'co-1', shopId: 's1', email: 'a@x.test', name: 'A', role: 'INVENTORY_MANAGER', permissions: ['employee:read', 'employee:write'] } } as never);
  show(openDay(), correction(), checkOut(), newPhone(), checkIn());
  answers = {
    '/hr-shops': () => [{ id: 's1', name: 'Main shop' }, { id: 's2', name: 'Town shop' }],
    '/hr-approvals/counts': () => ({ total: 5, kinds: KINDS, forOwner: 0 }),
    '/attendance/people/e1/2026-12-21': () => personDay(closed({ date: '2026-12-21' }), { request: askedFor() }),
  };
  api.get.mockImplementation(async (url: string, config?: { params?: Params }) => {
    if (url === LIST) { const { data, meta } = await lists(config?.params ?? {}); return ok(data, meta); }
    if (!(url in answers)) throw new Error(`unexpected GET ${url}`);
    return ok(await answers[url](config?.params ?? {}));
  });
  api.post.mockResolvedValue(ok(results(line())));
});
afterEach(() => { vi.useRealTimers(); });

describe('what waits', () => {
  it('has one line for each thing, with what HR has to know', async () => {
    open();
    const rows = (await screen.findAllByRole('row')).slice(1).map((row) => row.textContent);
    expect(rows).toHaveLength(5);
    const parts = [
      ['Ravi', 'No shop', 'Day', 'To be marked by HR. General, 09:00 to 18:00', 'HR marks the days of this person'],
      ['Asha Rao', 'Main shop', 'Correction', 'Asks for: out 19:05', 'Recorded: in 08:58, closed automatically at 18:00', 'Shift: General, 09:00 to 18:00', '“My phone was empty”', '09:10, 22 Dec'],
      ['Ravi', 'Check-out', 'Closed automatically at 18:00', '2nd forgotten check-out in December'],
      ['Asha Rao', 'New phone', 'New: Vivo Y18, first used 23 Dec 2026, 08:50', 'Old: Redmi 9'],
      ['Asha Rao', 'Check-in', 'Check-in 09:22. 1.2 km from Main shop', 'Outside the shop'],
    ];
    parts.forEach((words, index) => words.forEach((text) => expect(rows[index]).toContain(text)));
    expect(reads(LIST)).toEqual([{ tab: 'WAITING', kind: undefined, shopId: undefined, take: 60, cursor: undefined }]);
  });

  it('has the number of each kind, and keeps the kind and the shop in the address', async () => {
    open();
    await screen.findByText('5 waiting');
    const chips = within(screen.getByRole('group', { name: 'Kind' })).getAllByRole('button').map((chip) => chip.textContent);
    expect(chips).toEqual(['All5', 'Corrections1', 'Check-ins1', 'Check-outs1', 'Days1', 'New phones1', 'Privacy notice0']);
    await press(/^Check-outs/);
    choose(await screen.findByRole('combobox', { name: 'Shop' }), 'Town shop');
    expect(address()).toBe('/hr/approvals?kind=CHECK_OUT&shop=s2');
    await waitFor(() => expect(reads(LIST).at(-1)).toMatchObject({ kind: 'CHECK_OUT', shopId: 's2' }));
    expect(reads('/hr-approvals/counts').at(-1)).toEqual({ shopId: 's2' });
  });

  it('shows only what waits for the Owner alone when Home leads here, until everything is asked for', async () => {
    show(correction({ onlyOwner: true }));
    answers['/hr-approvals/counts'] = ({ forOwner }) => (forOwner ? { total: 1, kinds: { ...KINDS, CHECK_IN: 0, CHECK_OUT: 0, DAY: 0, NEW_PHONE: 0 }, forOwner: 1 } : { total: 5, kinds: KINDS, forOwner: 1 });
    open('/hr/approvals?for=owner');
    expect(await screen.findByText('Only what waits for the Owner alone.')).toBeInTheDocument();
    expect(await button('All1')).toBeInTheDocument();
    expect(reads(LIST)).toEqual([expect.objectContaining({ tab: 'WAITING', forOwner: true })]);
    await press('Show everything');
    expect(address()).toBe('/hr/approvals');
    expect(await button('All5')).toBeInTheDocument();
    await waitFor(() => expect(reads(LIST).at(-1)).not.toHaveProperty('forOwner'));
    cleanup();
    // What was decided is not divided like this.
    show();
    open('/hr/approvals?for=owner&tab=decided&kind=NOTICE');
    expect(await screen.findByRole('group', { name: 'Kind' })).not.toHaveTextContent('Privacy notice');
    expect(screen.queryByText('Only what waits for the Owner alone.')).not.toBeInTheDocument();
    await waitFor(() => expect(reads(LIST).at(-1)).toEqual({ tab: 'DECIDED', kind: undefined, shopId: undefined, take: 60, cursor: undefined }));
  });

  it('says when nothing waits, and when nothing of one kind does', async () => {
    show();
    open();
    expect(await screen.findByText('New requests and to-dos appear here.')).toBeInTheDocument();
    cleanup();
    open('/hr/approvals?kind=DAY&shop=s2');
    expect(await screen.findByText('Nothing of this waits')).toBeInTheDocument();
    await press('Show everything');
    expect(address()).toBe('/hr/approvals');
  });

  it('says when the list did not load', async () => {
    lists = () => { throw refuse(500, 'Something went wrong'); };
    open();
    expect(await screen.findByRole('button', { name: 'Try again' })).toBeInTheDocument();
    expect(screen.queryByText('Nothing waits for you')).not.toBeInTheDocument();
  });

  it('loads more lines on request', async () => {
    lists = ({ cursor }) => (cursor ? { data: [checkOut()] } : { data: [correction()], meta: { nextCursor: 'next' } });
    open();
    expect(await screen.findByText('1 waiting, more to load')).toBeInTheDocument();
    await press('Load more');
    expect(await screen.findByText('2 waiting')).toBeInTheDocument();
    expect(reads(LIST).at(-1)).toMatchObject({ cursor: 'next' });
  });

  it('loads no more while the lines on screen are read again', async () => {
    lists = () => ({ data: [correction()], meta: { nextCursor: 'next' } });
    open();
    await button('Load more');
    let answer = (_page: Page) => {};
    lists = () => new Promise<Page>((resolve) => { answer = resolve; });
    void client.invalidateQueries({ queryKey: ['attendance', 'approvals', 'WAITING'] });
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Load more' })).not.toBeInTheDocument());
    expect(screen.getByText('1 waiting, more to load')).toBeInTheDocument();
    await waitFor(() => expect(reads(LIST)).toHaveLength(2));
    answer({ data: [checkOut()], meta: { nextCursor: 'next' } });
    expect(await button('Load more')).toBeEnabled();
    expect(screen.queryByText('Asks for: out 19:05')).not.toBeInTheDocument();
  });

  const waiting = (total: number) => { answers['/hr-approvals/counts'] = () => ({ total, kinds: { ...KINDS, CORRECTION: total }, forOwner: 0 }); };
  const count = () => client.refetchQueries({ queryKey: ['attendance', 'approvals', 'counts'] });

  it('reads the list again when the numbers have changed since', async () => {
    show();
    waiting(0);
    open();
    await screen.findByText('New requests and to-dos appear here.');
    vi.setSystemTime(new Date('2026-12-23T06:05:00Z'));
    show(correction());
    waiting(1);
    void count();
    expect(await screen.findByText('1 waiting')).toBeInTheDocument();
    expect(reads(LIST)).toHaveLength(2);
    // The same numbers say nothing new.
    vi.setSystemTime(new Date('2026-12-23T06:10:00Z'));
    await count();
    expect(reads(LIST)).toHaveLength(2);
  });

  it('reads the numbers again when the list of another kind is newer', async () => {
    waiting(1);
    open();
    await screen.findByText('5 waiting');
    vi.setSystemTime(new Date('2026-12-23T06:02:00Z'));
    show(correction(), correction({ id: 'r2', employeeId: 'e2', name: 'Ravi' }));
    waiting(2);
    await press(/^Corrections ?1$/);
    expect(await screen.findByText('2 waiting')).toBeInTheDocument();
    expect(await button(/^Corrections ?2$/)).toBeInTheDocument();
    expect([reads(LIST).length, reads('/hr-approvals/counts').length]).toEqual([2, 2]);
  });

  it('reads a new list once more when something was decided before the numbers came', async () => {
    waiting(2);
    open();
    await screen.findByText('5 waiting');
    vi.setSystemTime(new Date('2026-12-23T06:02:00Z'));
    const both = [correction(), correction({ id: 'r2', employeeId: 'e2', name: 'Ravi' })];
    lists = () => { show(both[1]); return { data: both }; };
    waiting(1);
    await press(/^Corrections ?2$/);
    expect(await screen.findByText('1 waiting')).toBeInTheDocument();
    expect(await button(/^Corrections ?1$/)).toBeInTheDocument();
    expect([reads(LIST).length, reads('/hr-approvals/counts').length]).toEqual([3, 2]);
  });

  it('reads the whole list again when the numbers change during or right after "Load more"', async () => {
    const decidedByOthers = async (more: (page: Page) => Page | Promise<Page>) => {
      vi.setSystemTime(new Date('2026-12-23T06:00:00Z'));
      lists = () => ({ data: [correction()], meta: { nextCursor: 'next' } });
      waiting(2);
      open();
      await button('Load more');
      vi.setSystemTime(new Date('2026-12-23T06:05:00Z'));
      lists = ({ cursor }) => (cursor ? more({ data: [checkIn()] }) : { data: [checkOut()] });
      waiting(1);
      await press('Load more');
    };
    const isNew = async () => {
      expect(await screen.findByText('1 waiting')).toBeInTheDocument();
      expect(screen.queryByText('Asks for: out 19:05')).not.toBeInTheDocument();
      expect(screen.getByText('Closed automatically at 18:00')).toBeInTheDocument();
    };
    await decidedByOthers((page) => page);
    await isNew();
    cleanup();
    let late = () => {};
    await decidedByOthers((page) => new Promise((resolve) => { late = () => resolve(page); }));
    await waitFor(() => expect(reads(LIST).at(-1)).toMatchObject({ cursor: 'next' }));
    await count();
    await isNew();
    late();
    await isNew();
  });

  it('opens the day of a line, with the request in it', async () => {
    show(correction());
    open();
    await press('Asha Rao');
    expect(address()).toBe('/hr/approvals?open=e1%3A2026-12-21');
    const panel = await dialog('Asha Rao');
    const asked = within(await panel.findByRole('region', { name: 'Asked for a correction' }));
    for (const text of ['Asks for a correction: out 19:05', 'Recorded when they asked: in 08:58, closed automatically at 18:00', '“My phone was empty”', 'Sent 22 Dec 2026, 09:10']) expect(asked.getByText(text)).toBeInTheDocument();
    expect(panel.getByText('Decide the request first.')).toBeInTheDocument();
    expect(panel.queryByRole('button', { name: /^Confirm/ })).not.toBeInTheDocument();
    fireEvent.click(asked.getByRole('button', { name: 'Approve the request' }));
    const answer = await dialog('Approve this request?');
    fireEvent.click(answer.getByRole('button', { name: 'Approve' }));
    await waitFor(() => expect(api.post).toHaveBeenCalledWith(DECIDE, { ids: ['r1'], decision: 'APPROVED', comment: undefined }));
  });

  it('leads from a phone to the page of the person', async () => {
    show(newPhone());
    open();
    await press('Asha Rao');
    expect(address()).toBe('/hr/employees/e1?tab=login');
  });

  it('leads from somebody who does not agree to the privacy notice to how they check in', async () => {
    show(notice());
    open('/hr/approvals?kind=NOTICE');
    expect(await screen.findByText('Does not agree to the privacy notice')).toBeInTheDocument();
    expect(screen.queryByRole('checkbox')).not.toBeInTheDocument();
    await press('Choose another way: Ravi');
    expect(address()).toBe('/hr/employees/e2?tab=login');
  });
});

describe('one line', () => {
  it('a request is approved with its reason in view, and an answer if there is one', async () => {
    show(correction());
    open();
    await press('Approve: Asha Rao, Mon 21 Dec 2026');
    const box = await dialog('Approve this request?');
    for (const text of ['Asks for: out 19:05', '“My phone was empty”']) expect(box.getByText(text)).toBeInTheDocument();
    type(box.getByLabelText('Answer'), ' All right ');
    fireEvent.click(box.getByRole('button', { name: 'Approve' }));
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith('The request is approved', expect.anything()));
    expect(api.post).toHaveBeenCalledWith(DECIDE, { ids: ['r1'], decision: 'APPROVED', comment: 'All right' });
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    // What is decided leaves the list.
    await waitFor(() => expect(reads(LIST).length).toBeGreaterThan(1));
  });

  it('a request is not rejected without a reason', async () => {
    show(correction());
    open();
    await press(/^Reject: Asha Rao/);
    const box = await dialog('Reject this request?');
    fireEvent.click(box.getByRole('button', { name: 'Reject' }));
    expect(await box.findByText('Write why.')).toBeInTheDocument();
    expect(api.post).not.toHaveBeenCalled();
    type(box.getByLabelText('Reason'), 'The camera shows 18:00');
    api.post.mockRejectedValueOnce(refuse(400, 'Write why. The person reads it.', 'comment'));
    fireEvent.click(box.getByRole('button', { name: 'Reject' }));
    expect(await box.findByText('Write why. The person reads it.')).toBeInTheDocument();
    fireEvent.click(box.getByRole('button', { name: 'Reject' }));
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith('The request is rejected', expect.anything()));
    expect(api.post).toHaveBeenLastCalledWith(DECIDE, { ids: ['r1'], decision: 'REJECTED', comment: 'The camera shows 18:00' });
  });

  it('says what the day became after a yes', async () => {
    show(correction());
    api.post.mockResolvedValue(ok(results(line({ date: '2026-12-21', before: monthDay('2026-12-21', { waiting: true }), after: monthDay('2026-12-21', { checkOut: at('19:05', '2026-12-21'), workedMinutes: 547, corrected: true }) }))));
    open();
    await press(/^Approve: Asha Rao/);
    fireEvent.click((await dialog('Approve this request?')).getByRole('button', { name: 'Approve' }));
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith('The request is approved. Present, in 08:58, out 19:05, worked 9 h 7 min, corrected by HR', expect.anything()));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('stays open when the day still waits after a yes, and says before that a result of HR stays', async () => {
    const absent = { id: 'c9', reason: 'Nobody saw them', by: 'Meena', at: at('10:00', '2026-12-22'), first: 'ABSENT', second: 'ABSENT' } as const;
    show(correction({ day: closed({ date: '2026-12-21', first: 'ABSENT', second: 'ABSENT', corrected: { times: null, result: absent, lookAgain: null } }) }));
    const after = monthDay('2026-12-21', { first: 'ABSENT', second: 'ABSENT', checkOut: at('19:05', '2026-12-21'), workedMinutes: 547, waiting: true, corrected: true });
    api.post.mockResolvedValue(ok(results(line({ date: '2026-12-21', before: monthDay('2026-12-21', { first: 'ABSENT', second: 'ABSENT', corrected: true }), after }))));
    open();
    await press(/^Approve: Asha Rao/);
    const box = await dialog('Approve this request?');
    expect(box.getByText('HR has set the result of this day')).toBeInTheDocument();
    fireEvent.click(box.getByRole('button', { name: 'Approve' }));
    const still = await dialog('The request is approved');
    expect(still.getByText('The day still waits for HR')).toBeInTheDocument();
    expect(still.getByText('Asha Rao, Mon 21 Dec 2026')).toBeInTheDocument();
    expect(still.getByText('Now: Absent, in 08:58, out 19:05, worked 9 h 7 min, corrected by HR, waiting for HR')).toBeInTheDocument();
    expect(toast.success).not.toHaveBeenCalled();
    fireEvent.click(still.getByRole('button', { name: 'Done' }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('says when somebody else was first', async () => {
    show(correction());
    api.post.mockResolvedValue(ok(results(line({ ok: false, problem: 'Already decided by someone else.' }))));
    open();
    await press(/^Approve: Asha Rao/);
    const box = await dialog();
    fireEvent.click(box.getByRole('button', { name: 'Approve' }));
    expect(await box.findByText('Already decided by someone else.')).toBeInTheDocument();
    expect(toast.success).not.toHaveBeenCalled();
  });

  it('a request for a day that is too old can only be rejected', async () => {
    show(correction({ alone: 'TOO_OLD', day: null }));
    open();
    expect(await screen.findByText('This day is too old to change, so the request can only be rejected.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /^Reject: / })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^Approve: / })).not.toBeInTheDocument();
  });

  it('a check-in is accepted at once, and a refused one only with a reason', async () => {
    show(checkIn());
    open();
    await press('Accept: Asha Rao, Wed 23 Dec 2026, check-in at 09:22');
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith('The check-in is accepted', expect.anything()));
    expect(api.post).toHaveBeenCalledWith('/attendance/punches/decide', { ids: ['p7'], verdict: 'ACCEPTED', undecided: true });

    cleanup();
    show(checkIn({}, punch({ id: 'p7', kind: 'OUT', state: 'REFUSED', marks: ['NO_LOCATION'], place: 'UNKNOWN', distance: null })));
    open();
    expect(await screen.findByText('Refused at the phone. It counts only if you accept it.')).toBeInTheDocument();
    await press('Accept: Asha Rao, Wed 23 Dec 2026, check-out at 08:58');
    const box = await dialog('Accept this check-out?');
    fireEvent.click(box.getByRole('button', { name: 'Accept' }));
    expect(await box.findByText('Write why.')).toBeInTheDocument();
    type(box.getByLabelText('Reason'), 'I saw them');
    fireEvent.click(box.getByRole('button', { name: 'Accept' }));
    await waitFor(() => expect(api.post).toHaveBeenLastCalledWith('/attendance/punches/decide', { ids: ['p7'], verdict: 'ACCEPTED', undecided: true, reason: 'I saw them' }));
    await waitFor(() => expect(toast.success).toHaveBeenLastCalledWith('The check-out is accepted', expect.anything()));
  });

  it('an automatic end is confirmed at once, or the real time is entered', async () => {
    show(checkOut());
    open();
    await press('Confirm 18:00: Ravi, Tue 22 Dec 2026');
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith('Time confirmed', expect.anything()));
    expect(api.post).toHaveBeenCalledWith('/attendance/ends/confirm', { days: [{ employeeId: 'e2', date: '2026-12-22', time: at('18:00', '2026-12-22') }] });
    api.post.mockResolvedValue(ok(results(line({ ok: false, problem: 'The day has changed. Load the page again.' }))));
    await press(/^Confirm 18:00/);
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith('The day has changed. Load the page again.', expect.anything()));
    await press('Enter the time: Ravi, Tue 22 Dec 2026');
    expect(await dialog('Enter attendance by hand')).toBeTruthy();
  });

  it('two times for the end, and a day to look at, open the day', async () => {
    show(checkOut({ alone: 'TWO_TIMES', forgotten: 0, day: closed({ date: '2026-12-22', closedAt: at('18:00', '2026-12-22'), checkOut: at('19:10', '2026-12-22') }) }), openDay());
    open();
    expect(await screen.findByText('A check-out came at 19:10. Choose one of the two times.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^Confirm/ })).not.toBeInTheDocument();
    await press('Open the day: Ravi, Tue 22 Dec 2026');
    expect(address()).toBe('/hr/approvals?open=e2%3A2026-12-22');
    expect(screen.getByRole('button', { name: 'Open the day: Ravi, Sun 20 Dec 2026', hidden: true })).toBeInTheDocument();
  });

  it('a new phone is approved or signed out after a question', async () => {
    show(newPhone());
    open();
    await press('Approve the new phone of Asha Rao');
    const box = await dialog('Approve “Vivo Y18”?');
    expect(box.getByText('This becomes the phone of Asha Rao. The old phone, “Redmi 9”, is signed out of the HR app in your company.')).toBeInTheDocument();
    fireEvent.click(box.getByRole('button', { name: 'Approve' }));
    await waitFor(() => expect(api.post).toHaveBeenCalledWith('/staff-logins/e1/phones/ph1/approve'));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    await press('Sign out the new phone of Asha Rao');
    fireEvent.click((await dialog('Sign out “Vivo Y18”?')).getByRole('button', { name: 'Sign out' }));
    await waitFor(() => expect(api.post).toHaveBeenLastCalledWith('/staff-logins/e1/phones/ph1/sign-out'));
  });

  it('what only the Owner decides has no button for others', async () => {
    show(correction({ onlyOwner: true }));
    open('/hr/approvals?kind=CORRECTION');
    expect(await screen.findByText('Waits for the Owner')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Approve|Reject/ })).not.toBeInTheDocument();
    expect(screen.queryByRole('checkbox')).not.toBeInTheDocument();
  });
});

describe('many lines at once', () => {
  const four = checkOut({ id: 'e1 2026-12-22', ...asha, alone: 'FORGOTTEN_OFTEN', forgotten: 4 });
  const other = checkOut({ id: 'e2 2026-12-21', date: '2026-12-21', forgotten: 1, day: closed({ date: '2026-12-21', closedAt: at('18:00', '2026-12-21') }) });

  it('only within one kind', async () => {
    open();
    expect(await screen.findByText('To decide many at once, choose one kind, such as Corrections or Check-ins.')).toBeInTheDocument();
    expect(screen.queryByRole('checkbox')).not.toBeInTheDocument();
  });

  it('leaves out a line that goes by itself, which says why', async () => {
    show(checkOut(), other, four);
    api.post.mockResolvedValue(ok(results(line({ employeeId: 'e2', name: 'Ravi', date: '2026-12-22' }), line({ employeeId: 'e2', name: 'Ravi', date: '2026-12-21' }))));
    open('/hr/approvals?kind=CHECK_OUT');
    expect(await screen.findByText('4th forgotten check-out in December, so decide it by itself')).toBeInTheDocument();
    expect(screen.queryByRole('checkbox', { name: /Asha Rao/ })).not.toBeInTheDocument();
    await tick('Select all that can be decided together');
    expect(screen.getByText('2 selected')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Reject with a reason' })).not.toBeInTheDocument();
    await press('Confirm selected');
    const box = await dialog('Confirm 2 check-outs?');
    fireEvent.click(box.getByRole('button', { name: 'Confirm 2' }));
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith('2 check-outs confirmed', expect.anything()));
    expect(api.post).toHaveBeenCalledWith('/attendance/ends/confirm', { days: [{ employeeId: 'e2', date: '2026-12-22', time: at('18:00', '2026-12-22') }, { employeeId: 'e2', date: '2026-12-21', time: at('18:00', '2026-12-21') }] });
  });

  it('says which were not decided, and why', async () => {
    show(correction(), correction({ id: 'r2', employeeId: 'e2', name: 'Ravi', request: askedFor({ id: 'r2' }) }));
    api.post.mockResolvedValue(ok(results(line({ date: '2026-12-21' }), line({ employeeId: 'e2', name: 'Ravi', date: '2026-12-21', ok: false, problem: 'The person has taken this request back.' }))));
    open('/hr/approvals?kind=CORRECTION');
    await tick(/^Select Asha Rao/);
    await tick(/^Select Ravi/);
    await press('Reject with a reason');
    const box = await dialog('Reject 2 requests?');
    type(box.getByLabelText('Reason'), 'Ask your manager first');
    fireEvent.click(box.getByRole('button', { name: 'Reject 2' }));
    const partly = await dialog('1 of 2 requests rejected');
    expect(partly.getByText('The person has taken this request back.')).toBeInTheDocument();
    expect(partly.queryByText(/Asha Rao/)).not.toBeInTheDocument();
    expect(api.post).toHaveBeenCalledWith(DECIDE, { ids: ['r1', 'r2'], decision: 'REJECTED', comment: 'Ask your manager first' });
    fireEvent.click(partly.getByRole('button', { name: 'Done' }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('says what still waits after many were approved', async () => {
    show(correction(), correction({ id: 'r2', employeeId: 'e2', name: 'Ravi', request: askedFor({ id: 'r2' }) }), correction({ id: 'r3', employeeId: 'e3', name: 'Kavya', request: askedFor({ id: 'r3' }) }));
    const both = { before: monthDay('2026-12-21'), after: monthDay('2026-12-21', { corrected: true }) };
    const open21 = { ...both, date: '2026-12-21', after: monthDay('2026-12-21', { state: 'NOT_COMPLETE', first: null, second: null, checkIn: null, workedMinutes: 0, waiting: true, corrected: true }) };
    api.post.mockResolvedValue(ok(results(line({ date: '2026-12-21', ...both }), line({ employeeId: 'e2', name: 'Ravi', ...open21 }), line({ employeeId: 'e3', name: 'Kavya', date: '2026-12-21', ok: false, problem: 'The person has taken this request back.' }))));
    open('/hr/approvals?kind=CORRECTION');
    await tick('Select all that can be decided together');
    await press('Approve selected');
    fireEvent.click((await dialog('Approve 3 requests?')).getByRole('button', { name: 'Approve 3' }));
    const box = await dialog('2 of 3 requests approved');
    expect(within(box.getByRole('list', { name: 'What was not approved' })).getAllByRole('listitem').map((item) => item.textContent)).toEqual(['Kavya, Mon 21 Dec 2026The person has taken this request back.']);
    const still = within(box.getByRole('list', { name: 'Days that still wait for HR' })).getAllByRole('listitem');
    expect(still).toHaveLength(1);
    for (const text of ['Ravi, Mon 21 Dec 2026', 'Before: Present', 'Now: Not complete, out 18:04, corrected by HR, waiting for HR']) expect(still[0]).toHaveTextContent(text);
  });

  it('two of one day are told apart by the time, in the check boxes and in what was not done', async () => {
    const twice = day({ punches: [punch({ id: 'p7', state: 'TO_CHECK', time: at('08:55') }), punch({ id: 'p8', kind: 'OUT', state: 'TO_CHECK', time: at('14:02') })], waitingForHr: true });
    show(checkIn({ day: twice }), checkIn({ id: 'p8', punchId: 'p8', day: twice }));
    api.post.mockResolvedValue(ok(results(line(), line({ ok: false, problem: 'Already decided by someone else.' }))));
    open('/hr/approvals?kind=CHECK_IN');
    await tick('Select Asha Rao, Wed 23 Dec 2026, check-in at 08:55');
    await tick('Select Asha Rao, Wed 23 Dec 2026, check-out at 14:02');
    await press('Accept selected');
    fireEvent.click((await dialog('Accept 2 check-ins and check-outs?')).getByRole('button', { name: 'Accept 2' }));
    const box = await dialog('1 of 2 check-ins and check-outs accepted');
    expect(box.getByText('Asha Rao, Wed 23 Dec 2026, check-out at 14:02')).toBeInTheDocument();
    expect(box.queryByText(/check-in at 08:55/)).not.toBeInTheDocument();
    expect(api.post).toHaveBeenCalledWith('/attendance/punches/decide', { ids: ['p7', 'p8'], verdict: 'ACCEPTED', undecided: true, reason: undefined });
  });

  it('counts only lines that are still there', async () => {
    show(checkIn(), checkIn({ id: 'p8', punchId: 'p8' }));
    open('/hr/approvals?kind=CHECK_IN');
    await tick('Select all that can be decided together');
    expect(await screen.findByText('2 selected')).toBeInTheDocument();
    show(checkIn({ id: 'p8', punchId: 'p8' }));
    fireEvent.click(screen.getAllByRole('button', { name: /^Accept: / })[0]);
    expect(await screen.findByText('1 selected')).toBeInTheDocument();
  });

  it('starts again with nothing chosen for another kind', async () => {
    show(checkOut());
    open('/hr/approvals?kind=CHECK_OUT');
    await tick(/^Select Ravi/);
    await press(/^Corrections/);
    await press(/^Check-outs/);
    expect(await screen.findByRole('checkbox', { name: /^Select Ravi/ })).not.toBeChecked();
  });
});

describe('what was decided', () => {
  it('shows who decided what, and when', async () => {
    lists = ({ tab }) => ({ data: tab === 'DECIDED' ? [
      decided({ comment: 'All right' }),
      decided({ id: 'p7', kind: 'CHECK_IN', decision: 'REJECTED', by: null, request: null, punch: { kind: 'OUT', time: at('19:40', '2026-12-21') }, comment: 'Not there' }),
      decided({ id: 'c1', kind: 'CHECK_OUT', decision: 'CONFIRMED', request: null, times: { checkIn: null, checkOut: at('18:00', '2026-12-21') } }),
      decided({ id: 'c2', kind: 'DAY', decision: 'CORRECTED', request: null, result: { first: 'PRESENT', second: 'ABSENT' } }),
      decided({ id: 'k1', kind: 'DAY', decision: 'KEPT', request: null, comment: 'Nobody worked' }),
      decided({ id: 'ph1', kind: 'NEW_PHONE', date: null, decision: 'SIGNED_OUT', request: null, phoneName: 'Vivo Y18' }),
    ] : [] });
    open();
    expect(screen.getByText(/^What waits for HR about attendance and phones/)).toBeInTheDocument();
    await press('Decided');
    expect(address()).toBe('/hr/approvals?tab=decided');
    expect(screen.getByText('What HR decided about attendance and phones in the last 30 days, the newest first.')).toBeInTheDocument();
    expect(screen.queryByText(/^What waits for HR/)).not.toBeInTheDocument();
    await screen.findByText('6 decided');
    const rows = screen.getAllByRole('row').slice(1).map((row) => row.textContent);
    const parts = [
      ['Correction', 'Approved', 'Asked for: out 19:05', 'Answer: “All right”', 'Meena', '22 Dec 2026, 10:00'],
      ['Check-in', 'Rejected', 'Check-out 19:40', '“Not there”', 'A former user'],
      ['Check-out', 'Confirmed', 'End of the work: 18:00'],
      ['Day', 'Corrected', 'Result set to: First half present, second half absent'],
      ['Day', 'Kept as it is', '“Nobody worked”'],
      ['New phone', 'Signed out', 'Vivo Y18'],
    ];
    parts.forEach((words, index) => words.forEach((text) => expect(rows[index]).toContain(text)));
    expect(reads(LIST).at(-1)).toMatchObject({ tab: 'DECIDED' });
    expect(within(screen.getByRole('group', { name: 'Kind' })).getAllByRole('button')[0]).toHaveTextContent(/^All$/);
  });

  it('says when nothing was decided', async () => {
    show();
    open('/hr/approvals?tab=decided');
    expect(await screen.findByText('Nothing decided yet')).toBeInTheDocument();
  });
});

describe('the export', () => {
  it('writes every line of the list, and records for how many people', async () => {
    lists = ({ cursor, take }) => (take === 60 ? { data: [correction()] } : cursor ? { data: [checkOut()] } : { data: [correction(), newPhone()], meta: { nextCursor: 'next' } });
    open('/hr/approvals?shop=s1');
    await press('Export');
    await waitFor(() => expect(csv.files).toHaveLength(1));
    expect(csv.files[0].name).toMatch(/^approvals-2026-12-23/);
    for (const text of ['Employee number', 'Correction', 'New phone', 'Check-out', '“My phone was empty”']) expect(csv.files[0].text).toContain(text);
    // Three lines of two people.
    expect(api.post).toHaveBeenCalledWith('/attendance/exported', { from: '2026-11-01', to: '2026-12-23', shopId: 's1', people: 2 });
  });

  it.each([['2026-11-03', '2026-11-03'], ['2024-01-01', '2025-11-19'], ['2026-12-01', '2026-11-23']])('records from which day on the file has something: %s', async (date, from) => {
    lists = () => ({ data: [decided(), decided({ id: 'r2', date })] });
    open('/hr/approvals?tab=decided');
    await press('Export');
    await waitFor(() => expect(csv.files).toHaveLength(1));
    expect(api.post).toHaveBeenCalledWith('/attendance/exported', { from, to: '2026-12-23', shopId: undefined, people: 1 });
  });
});

it('a day without a request has no such part', async () => {
  answers['/attendance/people/e1/2026-12-21'] = () => personDay(day({ date: '2026-12-21' }));
  open('/hr/approvals?open=e1:2026-12-21');
  const panel = await dialog('Asha Rao');
  await panel.findByRole('region', { name: 'From the phone' });
  expect(panel.queryByRole('region', { name: 'Asked for a correction' })).not.toBeInTheDocument();
});

describe('leave', () => {
  const MANAGER = { as: 'MANAGER', name: 'Ravi', designation: 'Shop manager' } as const;
  const done = (...lines: { id: string; ok?: boolean; problem?: string }[]) => ok({ done: lines.length, results: lines.map(({ id, ok: isOk = true, problem = null }) => ({ id, kind: 'LEAVE', employeeId: 'e1', name: 'Asha Rao', ok: isOk, code: null, problem, details: null })) });
  beforeEach(() => {
    answers['/hr-leave/available'] = () => ({ available: true, from: '2026-01-01', yearStart: 1 });
    answers['/hr-approvals/counts'] = () => ({ total: 6, kinds: { ...KINDS, LEAVE: 1 }, forOwner: 0, withManagers: 2 });
  });

  it('has a line with the days, what is unpaid, the balance and the reason', async () => {
    show(leave({ leave: askedLeave({ noticeUntil: '2027-01-31' }) }));
    open('/hr/approvals?kind=LEAVE');
    const row = (await screen.findAllByRole('row'))[1];
    for (const text of ['Leave', '28 Dec', 'Casual leave, 28 to 30 Dec 2026', 'Takes 3 days, 1 unpaid. Balance: 2 now, 0 after', 'In the notice period. The last working day is 31 Jan 2027.', '“Family visit”']) expect(row).toHaveTextContent(text);
    expect(await button('Leave1')).toBeInTheDocument();
  });

  it('is decided for many at once with the days of each, and says who was refused', async () => {
    show(leave(), leave({ id: 'l2', name: 'Ravi', employeeId: 'e2', leave: askedLeave({ days: 1, unpaidDays: 0, to: '2026-12-28' }) }), leave({ id: 'l3', onlyOwner: true }));
    open('/hr/approvals?kind=LEAVE');
    expect(await screen.findByText('Waits for the Owner')).toBeInTheDocument();
    await tick('Select all that can be decided together');
    await press('Approve selected');
    api.post.mockResolvedValue(done({ id: 'l1' }, { id: 'l2', ok: false, problem: 'What this leave takes has changed.' }));
    const box = await dialog('Approve 2 requests?');
    fireEvent.click(box.getByRole('button', { name: 'Approve 2' }));
    await waitFor(() => expect(api.post).toHaveBeenCalledWith('/hr-approvals/requests/decide', { requests: [{ id: 'l1', seen: { days: 3, unpaidDays: 1 } }, { id: 'l2', seen: { days: 1, unpaidDays: 0 } }], decision: 'APPROVED', comment: undefined }));
    expect(await screen.findByText('Ravi, 28 Dec 2026')).toBeInTheDocument();
    expect(screen.getByText('What this leave takes has changed.')).toBeInTheDocument();
  });

  it('that a manager has to answer stands on a page of its own, with who that is', async () => {
    show(leave({ waitingFor: MANAGER }), correction({ waitingFor: MANAGER }));
    open();
    await press('With managers');
    expect(address()).toBe('/hr/approvals?tab=managers');
    await waitFor(() => expect(reads(LIST).at(-1)).toMatchObject({ tab: 'MANAGERS' }));
    const table = within(await screen.findByRole('table', { name: 'What waits for managers' }));
    expect(table.getAllByRole('row').slice(1).map((row) => row.textContent)).toEqual([expect.stringContaining('Ravisince 10:00, 22 Dec'), expect.stringContaining('Ravisince 09:10, 22 Dec')]);
    const chips = within(screen.getByRole('group', { name: 'Kind' })).getAllByRole('button').map((chip) => chip.textContent);
    expect(chips).toEqual(['All2', 'Corrections', 'Leave']);
    expect(screen.getByText('Requests that a manager has to answer. You can decide in their place, and they are told.')).toBeInTheDocument();
  });

  it('opens with everything about it', async () => {
    show(leave());
    answers['/hr-leave/requests/l1'] = () => { throw new Error('not here'); };
    open();
    await press('Asha Rao');
    expect(address()).toBe('/hr/approvals?leave=l1');
    expect(await screen.findByRole('dialog', { name: 'Leave' })).toBeInTheDocument();
  });

  it('that was decided has the days, the reason and the answer', async () => {
    const { balance: _balance, noticeUntil: _until, ...asked } = askedLeave();
    lists = () => ({ data: [decided({ id: 'l1', kind: 'LEAVE', date: '2026-12-28', decision: 'REJECTED', request: null, leave: asked, comment: 'Too many are away' })] });
    open('/hr/approvals?tab=decided');
    const row = (await screen.findAllByRole('row'))[1];
    for (const text of ['Casual leave, 28 to 30 Dec 2026: 3 days, 1 unpaid', '“Family visit”', 'Answer: “Too many are away”', 'Rejected']) expect(row).toHaveTextContent(text);
    expect(screen.getByText('What was decided about leave, attendance and phones in the last 30 days, the newest first.')).toBeInTheDocument();
  });

  it('has neither a kind nor a page while it is switched off', async () => {
    answers['/hr-leave/available'] = () => ({ available: false, from: null, yearStart: 1 });
    open('/hr/approvals?tab=managers&kind=LEAVE');
    await screen.findByText('5 waiting');
    expect(screen.queryByRole('button', { name: 'With managers' })).not.toBeInTheDocument();
    expect(within(screen.getByRole('group', { name: 'Kind' })).queryByRole('button', { name: /^Leave/ })).not.toBeInTheDocument();
    expect(reads(LIST).at(-1)).toMatchObject({ tab: 'WAITING', kind: undefined });
  });
});
