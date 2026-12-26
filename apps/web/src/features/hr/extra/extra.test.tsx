import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { toast } from 'sonner';
import type { PersonDay } from '@/hooks/use-attendance';
import type { Approval } from '@/hooks/use-hr-approvals';
import { useAuthStore } from '@/store/authStore';
import { choose, optionsOf } from '@/test/choose';
import { ApprovalsPage } from '../approvals/ApprovalsPage';
import { correction, decided, extraLine, holidayLine } from '../approvals/approval-fixtures';
import { at, day, personDay, ravi } from '../attendance/attendance-fixtures';
import { dayExtra, dayOff, extraResult, extraResults, extraTime, holidayWork } from './extra-fixtures';

// The real hooks run against a fake API, so these tests see exactly what is sent.
const api = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn(), patch: vi.fn(), put: vi.fn(), delete: vi.fn() }));
vi.mock('@/api/client', () => ({ api }));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn() } }));
const csv = vi.hoisted(() => ({ files: [] as string[] }));
vi.mock('@/lib/csv', async (real) => ({ ...(await real<object>()), downloadCsv: (_name: string, text: string) => csv.files.push(text) }));

const CONFIRM = '/hr-extra/confirm';
const HOLIDAY = '/hr-extra/holiday-work';
const PANEL = '/attendance/people/e1/2027-01-16';
let answers: Record<string, () => unknown>;
let client: QueryClient;
const ok = (data: unknown) => ({ data: { success: true, data, meta: {} } });
const refuse = (status: number, message: string, field?: string) => ({ response: { status, data: { success: false, error: { message, ...(field && { details: { field } }) } } } });

function open(path = '/hr/approvals') {
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[path]}><Routes><Route path="/hr/approvals" element={<ApprovalsPage />} /></Routes></MemoryRouter>
    </QueryClientProvider>,
  );
}
const show = (...lines: Approval[]) => { answers['/hr-approvals'] = () => lines; };
const press = async (name: string | RegExp) => fireEvent.click(await screen.findByRole('button', { name }));
const dialog = async (name: string | RegExp) => within(await screen.findByRole('dialog', { name }));
const click = (inside: ReturnType<typeof within>, name: string | RegExp) => fireEvent.click(inside.getByRole('button', { name }));
const type = (box: HTMLElement, value: string) => fireEvent.change(box, { target: { value } });
const chips = () => within(screen.getByRole('group', { name: 'Kind' })).getAllByRole('button').map((chip) => chip.textContent);
const reads = (url: string) => api.get.mock.calls.filter(([asked]) => asked === url);

/** The part of the panel, for a day of Asha. */
async function openPanel(extra: PersonDay['extra'], patch: Partial<PersonDay> = {}) {
  answers[PANEL] = () => personDay(day({ date: '2027-01-16', extraMinutes: 120 }), { extra, ...patch });
  open('/hr/approvals?open=e1:2027-01-16');
  const panel = await dialog('Asha Rao');
  await panel.findByRole('region', { name: 'From the phone' });
  return panel;
}
const part = (panel: ReturnType<typeof within>) => within(panel.getByRole('region', { name: 'Extra time' }));

beforeEach(() => {
  vi.clearAllMocks();
  csv.files = [];
  // Only the clock: waiting still works. It is Monday, 18 January 2027, 11:30, in the company.
  vi.useFakeTimers({ toFake: ['Date'], now: new Date('2027-01-18T06:00:00Z') });
  useAuthStore.setState({ user: { id: 'u1', companyId: 'co-1', shopId: 's1', email: 'a@x.test', name: 'A', role: 'INVENTORY_MANAGER', permissions: ['employee:read', 'employee:write'] } } as never);
  const kinds = { CORRECTION: 0, CHECK_IN: 0, CHECK_OUT: 0, DAY: 0, EXTRA_TIME: 2, HOLIDAY_WORK: 1, NEW_PHONE: 0, NOTICE: 0 };
  answers = { '/hr-shops': () => [], '/hr-approvals': () => [], '/hr-approvals/counts': () => ({ total: 3, kinds, forOwner: 0, extra: true }) };
  api.get.mockImplementation(async (url: string) => {
    if (!(url in answers)) throw new Error(`unexpected GET ${url}`);
    return ok(await answers[url]());
  });
  api.post.mockResolvedValue(ok(extraResults(extraResult())));
  api.delete.mockResolvedValue(ok({ ok: true }));
});
afterEach(() => { vi.useRealTimers(); });

describe('the two kinds in Approvals', () => {
  it('stand there only for a company that has them', async () => {
    show(correction());
    open();
    await screen.findByText('1 waiting');
    expect(chips()).toEqual(['All3', 'Corrections0', 'Check-ins0', 'Check-outs0', 'Days0', 'Extra time2', 'Work on holidays1', 'New phones0', 'Privacy notice0']);
    expect(screen.getByText('To decide many at once, choose one kind, such as Corrections or Check-ins.')).toBeInTheDocument();
    cleanup();
    // A server from before, and an address from somebody else.
    answers['/hr-approvals/counts'] = () => ({ total: 1, kinds: { CORRECTION: 1 }, forOwner: 0 });
    open('/hr/approvals?kind=EXTRA_TIME');
    await waitFor(() => expect(chips()).toEqual(['All1', 'Corrections1', 'Check-ins', 'Check-outs', 'Days', 'New phones', 'Privacy notice']));
    await waitFor(() => expect(reads('/hr-approvals').at(-1)?.[1].params.kind).toBeUndefined());
    expect(await screen.findByText('To decide many at once, choose one kind, such as Corrections or Check-ins.')).toBeInTheDocument();
  });

  it('are offered for what was decided too, with who decided what', async () => {
    const of = { request: null, date: '2027-01-14' };
    answers['/hr-approvals'] = () => [
      decided({ ...of, id: 'x1', kind: 'EXTRA_TIME', decision: 'CONFIRMED', extra: { part: 'DAY', found: 120, minutes: 60 }, comment: 'Long rest' }),
      decided({ ...of, id: 'h1', kind: 'HOLIDAY_WORK', decision: 'OTHER_DAY', holidayWork: { otherDay: '2027-01-15', madeBy: 'PERSON' } }),
      decided({ ...of, id: 'h2', kind: 'HOLIDAY_WORK', decision: 'DOUBLE_PAY', holidayWork: { otherDay: null, madeBy: 'NONE_MADE' } }),
    ];
    open('/hr/approvals?tab=decided&kind=HOLIDAY_WORK');
    const rows = (await screen.findAllByRole('row')).slice(1).map((row) => row.textContent);
    const parts = [['Extra time', 'Confirmed', '1 h of 2 h confirmed', '“Long rest”'], ['Work on a holiday', 'Other day off', 'Day off: Fri 15 Jan 2027'], ['Double pay', 'The person did not choose']];
    parts.forEach((words, index) => words.forEach((text) => expect(rows[index]).toContain(text)));
    expect(screen.getByRole('button', { name: 'Work on holidays' })).toHaveAttribute('aria-pressed', 'true');
    expect(reads('/hr-approvals')[0][1].params).toMatchObject({ tab: 'DECIDED', kind: 'HOLIDAY_WORK' });
  });

  it('have the minutes in the export', async () => {
    show(extraLine(), holidayLine());
    open();
    api.post.mockResolvedValue(ok({ ok: true }));
    await press('Export');
    await waitFor(() => expect(csv.files).toHaveLength(1));
    const [header, first, second] = csv.files[0].split('\r\n');
    expect(header).toMatch(/Extra time in minutes$/);
    expect(first).toContain('Extra time of the day: 2 h');
    expect(first).toMatch(/,120$/);
    expect(second).toMatch(/,$/);
  });

  it('have no button for somebody who cannot decide', async () => {
    show(extraLine({ onlyOwner: true }), holidayLine({ onlyOwner: true }));
    open();
    // Their own: anybody else who decides here can do it, not only the Owner.
    expect(await screen.findAllByText('Your own: somebody else decides')).toHaveLength(2);
    expect(screen.queryByText('Waits for the Owner')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^(Confirm|Double pay|Other day off)/ })).not.toBeInTheDocument();
  });
});

describe('one line of extra time', () => {
  const ABOUT = 'Asha Rao, Sat 16 Jan 2027, extra time of the day';

  it('is confirmed as it was found', async () => {
    show(extraLine());
    open();
    await press(`Confirm extra time: ${ABOUT}`);
    const window = await dialog('Confirm extra time?');
    expect(window.getByText(ABOUT)).toBeInTheDocument();
    expect(window.getByLabelText('Minutes to confirm')).toHaveValue('120');
    expect(window.queryByLabelText('Reason')).not.toBeInTheDocument();
    click(window, 'Confirm');
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith('Extra time confirmed', expect.anything()));
    expect(api.post).toHaveBeenCalledWith(CONFIRM, { items: [{ employeeId: 'e1', date: '2027-01-16', part: 'DAY', found: 120, minutes: 120 }], undecided: true });
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    await waitFor(() => expect(reads('/hr-approvals').length).toBeGreaterThan(1));
  });

  it('asks why it is less, and says what that means', async () => {
    show(extraLine());
    open();
    await press(/^Confirm extra time/);
    const window = await dialog('Confirm extra time?');
    type(window.getByLabelText('Minutes to confirm'), '60');
    expect(window.getByText('Time that was really worked has to be paid')).toBeInTheDocument();
    click(window, 'Confirm');
    expect(window.getByLabelText('Reason')).toHaveAccessibleDescription('Write why.');
    expect(api.post).not.toHaveBeenCalled();
    type(window.getByLabelText('Reason'), ' Long rest ');
    api.post.mockRejectedValueOnce(refuse(400, 'The reason can have at most 500 letters.', 'reason'));
    click(window, 'Confirm');
    await waitFor(() => expect(window.getByLabelText('Reason')).toHaveAccessibleDescription('The reason can have at most 500 letters.'));
    click(window, 'Confirm');
    await waitFor(() => expect(toast.success).toHaveBeenCalled());
    expect(api.post).toHaveBeenLastCalledWith(CONFIRM, { items: [{ employeeId: 'e1', date: '2027-01-16', part: 'DAY', found: 120, minutes: 60, reason: 'Long rest' }], undecided: true });
  });

  it.each(['121', '', '-5', '1.5', 'two'])('takes no "%s" for the minutes', async (typed) => {
    show(extraLine());
    open();
    await press(/^Confirm extra time/);
    const window = await dialog('Confirm extra time?');
    type(window.getByLabelText('Minutes to confirm'), typed);
    click(window, 'Confirm');
    expect(window.getByLabelText('Minutes to confirm')).toHaveAccessibleDescription('Enter whole minutes from 0 to 120. If they worked longer, correct the times of the day.');
    expect(api.post).not.toHaveBeenCalled();
  });

  it('sends no reason that was typed before all of it was confirmed after all', async () => {
    show(extraLine());
    open();
    await press(/^Confirm extra time/);
    const window = await dialog('Confirm extra time?');
    type(window.getByLabelText('Minutes to confirm'), '0');
    type(window.getByLabelText('Reason'), 'A mistake');
    type(window.getByLabelText('Minutes to confirm'), '120');
    click(window, 'Confirm');
    await waitFor(() => expect(api.post).toHaveBeenCalled());
    expect(api.post.mock.calls[0][1].items[0]).not.toHaveProperty('reason');
  });

  it('stays open when the minutes are others by now', async () => {
    show(extraLine());
    api.post.mockResolvedValue(ok(extraResults(extraResult({ ok: false, problem: 'The extra time is 1 h 30 min now. Load the page again.' }))));
    open();
    await press(/^Confirm extra time/);
    const window = await dialog('Confirm extra time?');
    click(window, 'Confirm');
    expect(await window.findByText('The extra time is 1 h 30 min now. Load the page again.')).toBeInTheDocument();
    expect(toast.success).not.toHaveBeenCalled();
  });
});

describe('many lines of extra time', () => {
  const lines = [
    extraLine(), extraLine({}, extraTime({ part: 'WEEK', found: 240, warnings: ['WEEK_TOO_LONG'] })),
    extraLine({ ...ravi, id: 'e2:2027-01-16:DAY' }, extraTime({ found: 30 })),
  ];

  it('are confirmed with all of their minutes, and the window says which were not', async () => {
    show(...lines);
    api.post.mockResolvedValue(ok(extraResults(extraResult(), extraResult({ part: 'WEEK', ok: false, problem: 'Somebody has confirmed this already.' }), extraResult({ employeeId: 'e2', name: 'Ravi' }))));
    open('/hr/approvals?kind=EXTRA_TIME');
    fireEvent.click(await screen.findByRole('checkbox', { name: 'Select all that can be decided together' }));
    expect(screen.queryByRole('button', { name: 'Reject with a reason' })).not.toBeInTheDocument();
    await press('Confirm selected');
    const window = await dialog('Confirm 3 lines of extra time?');
    expect(window.queryByLabelText('Minutes to confirm')).not.toBeInTheDocument();
    expect(window.getByText('More than 57 h of work in this week.')).toBeInTheDocument();
    click(window, 'Confirm 3');
    const partly = await dialog('Confirmed 2 of 3 lines');
    expect(partly.getAllByRole('listitem').map((item) => item.textContent)).toEqual(['Asha Rao, Sat 16 Jan 2027, extra time of the weekSomebody has confirmed this already.']);
    const item = { employeeId: 'e1', date: '2027-01-16' };
    expect(api.post).toHaveBeenCalledWith(CONFIRM, {
      items: [{ ...item, part: 'DAY', found: 120, minutes: 120 }, { ...item, part: 'WEEK', found: 240, minutes: 240 }, { ...item, employeeId: 'e2', part: 'DAY', found: 30, minutes: 30 }], undecided: true,
    });
    click(partly, 'Done');
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('work on holidays goes one by one', async () => {
    show(holidayLine());
    open('/hr/approvals?kind=HOLIDAY_WORK');
    expect(await screen.findByText('These are decided one by one.')).toBeInTheDocument();
    expect(screen.queryByRole('checkbox')).not.toBeInTheDocument();
  });
});

describe('work on a holiday', () => {
  const ABOUT = 'Asha Rao, Thu 14 Jan 2027';
  const item = { employeeId: 'e1', date: '2027-01-14' };

  it('gets double pay, also when the person did not choose', async () => {
    show(holidayLine());
    open();
    await press(`Double pay: ${ABOUT}`);
    const window = await dialog('Double pay for this holiday?');
    expect(window.getByText('The written notice before work on a holiday is not stored or printed here.')).toBeInTheDocument();
    click(window, 'Enter double pay');
    expect(window.getByRole('combobox', { name: /Who chose/ })).toHaveAccessibleDescription('Say who chose.');
    expect(api.post).not.toHaveBeenCalled();
    choose(window.getByRole('combobox', { name: /Who chose/ }), 'The person did not choose');
    click(window, 'Enter double pay');
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith('Double pay entered', expect.anything()));
    expect(api.post).toHaveBeenCalledWith(HOLIDAY, { items: [{ ...item, choice: 'DOUBLE_PAY', madeBy: 'NONE_MADE' }] });
  });

  it('gets one of the days that are free to give, chosen by the person', async () => {
    show(holidayLine());
    open();
    await press(`Other day off: ${ABOUT}`);
    const invalidate = vi.spyOn(client, 'invalidateQueries');
    const window = await dialog('Another day off for this holiday?');
    const box = window.getByRole('combobox', { name: /The day off/ });
    expect(optionsOf(box)).toEqual(['Wed 13 Jan 2027', 'Fri 15 Jan 2027']);
    click(window, 'Give the day off');
    expect(box).toHaveAccessibleDescription('Choose a day.');
    choose(box, 'Fri 15 Jan 2027');
    api.post.mockResolvedValueOnce(ok(extraResults(extraResult({ part: null, ok: false, problem: 'Somebody came on that day.' }))));
    click(window, 'Give the day off');
    expect(await window.findByText('Somebody came on that day.')).toBeInTheDocument();
    click(window, 'Give the day off');
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith('Day off entered: Fri 15 Jan 2027', expect.anything()));
    expect(api.post).toHaveBeenLastCalledWith(HOLIDAY, { items: [{ ...item, choice: 'OTHER_DAY', otherDay: '2027-01-15', madeBy: 'PERSON' }] });
    for (const key of ['attendance', 'roster', 'hr-leave', 'hr-history']) expect(invalidate).toHaveBeenCalledWith({ queryKey: [key] });
  });

  it('has only double pay when no day can be given off', async () => {
    show(holidayLine({}, holidayWork({ otherDays: [] })));
    open();
    expect(await screen.findByText('No day within 3 days before or after can be given off.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /^Double pay/ })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^Other day off/ })).not.toBeInTheDocument();
  });

  it('that no longer counts: the choice is taken back, or the free day stays', async () => {
    show(holidayLine({}, dayOff({ counts: false, problem: 'NO_WORK', waits: true })));
    open();
    await press(`Take back: ${ABOUT}`);
    const window = await dialog('Take this choice back?');
    // Work that no longer counts says nothing about the other day, which can be a holiday or without any shift by now.
    expect(window.getByText('Fri 15 Jan 2027 becomes what the roster has without this choice. If somebody has changed that day since, it stays as it is.')).toBeInTheDocument();
    expect(window.queryByText(/gets its shift back/)).not.toBeInTheDocument();
    api.delete.mockRejectedValueOnce(refuse(409, 'This day is too old to change.'));
    click(window, 'Take back');
    expect(await window.findByText('This day is too old to change.')).toBeInTheDocument();
    click(window, 'Take back');
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith('Choice taken back', expect.anything()));
    expect(api.delete).toHaveBeenLastCalledWith(`${HOLIDAY}/h1`, { params: { keepDayOff: undefined } });
    await press(`Keep the free day: ${ABOUT}`);
    const keep = await dialog('Keep the free day?');
    // Nobody is promised a free day either: somebody can have planned a shift since.
    expect(keep.getByText('Fri 15 Jan 2027 stays as it is in the roster.')).toBeInTheDocument();
    click(keep, 'Keep the free day');
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith('Choice taken back. The roster stays as it is', expect.anything()));
    await waitFor(() => expect(api.delete).toHaveBeenLastCalledWith(`${HOLIDAY}/h1`, { params: { keepDayOff: true } }));
  });

  it('whose other day is not free any more can only be taken back', async () => {
    show(holidayLine({}, dayOff({ problem: 'OTHER_DAY', waits: true })));
    open();
    expect(await screen.findByRole('button', { name: /^Take back/ })).toBeInTheDocument();
    expect(screen.getByText('The other day was worked, or is no day off for this holiday any more. Take the choice back, then choose again.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^(Keep the free day|Double pay|Other day off)/ })).not.toBeInTheDocument();
    // The day can be a holiday or a weekly day off by now, so nobody is promised a shift.
    await press(`Take back: ${ABOUT}`);
    const window = await dialog('Take this choice back?');
    expect(window.getByText('Fri 15 Jan 2027 becomes what the roster has without this choice. If somebody has changed that day since, it stays as it is.')).toBeInTheDocument();
    expect(window.queryByText(/gets its shift back/)).not.toBeInTheDocument();
  });
});

describe('taking a choice back', () => {
  /** Monday, 1 February was a holiday, and Saturday before it was given off. On 5 March February is still open, January not. */
  const early = (problem: 'NO_WORK' | 'OTHER_DAY' | null) =>
    dayOff({ date: '2027-02-01', choice: { ...dayOff().choice!, otherDay: '2027-01-30' }, problem, waits: problem !== null });

  it.each([[null], ['OTHER_DAY' as const]])('works when the other day is too old to change: %s', async (problem) => {
    vi.setSystemTime(new Date('2027-03-05T06:00:00Z'));
    click(part(await openPanel(dayExtra({ holidayWork: early(problem) }))), /^Take back/);
    const window = await dialog('Take this choice back?');
    expect(window.getByText('Sat 30 Jan 2027 is too old to change, so it stays as it is in the roster.')).toBeInTheDocument();
    expect(window.getByText(/Then somebody has to choose again\.$/)).toBeInTheDocument();
    click(window, 'Take back');
    await waitFor(() => expect(api.delete).toHaveBeenCalledWith(`${HOLIDAY}/h1`, { params: { keepDayOff: true } }));
  });

  it('gives the shift back on the first day that is still open', async () => {
    vi.setSystemTime(new Date('2027-02-05T06:00:00Z'));
    click(part(await openPanel(dayExtra({ holidayWork: dayOff({ choice: { ...dayOff().choice!, otherDay: '2027-01-01' } }) }))), /^Take back/);
    const window = await dialog('Take this choice back?');
    click(window, 'Take back');
    await waitFor(() => expect(api.delete).toHaveBeenCalledWith(`${HOLIDAY}/h1`, { params: { keepDayOff: undefined } }));
  });

  it.each([
    [{ counts: false, workedMinutes: 0 }, 'Then nothing is left to choose for this holiday.'],
    [{ counts: false, holiday: null }, 'Then nothing is left to choose for this holiday.'],
    // They are a manager by now, so nobody is asked.
    [{ counts: false }, 'Then nothing is left to choose for this holiday.'],
    [{}, 'Then somebody has to choose again.'],
  ])('says what comes after double pay: %o', async (patch, text) => {
    const double = { ...dayOff().choice!, choice: 'DOUBLE_PAY' as const, otherDay: null };
    click(part(await openPanel(dayExtra({ holidayWork: dayOff({ choice: double, ...patch }) }))), /^Take back/);
    expect((await dialog('Take this choice back?')).getByText(`Double pay. ${text}`)).toBeInTheDocument();
  });
});

describe('the panel of a day', () => {
  it('still shows the extra time of a day from before this part, which nobody confirms here', async () => {
    const before = { day: day({ date: '2026-12-31', extraMinutes: 120 }) };
    const panel = await openPanel(dayExtra(), before);
    expect(panel.getByText('Extra time', { selector: 'dt' }).nextSibling).toHaveTextContent('2 h');
    expect(part(panel).getByText('Extra time is confirmed here from 1 Jan 2027 on.')).toBeInTheDocument();
    cleanup();
    // The legal group has none, on every day.
    const exempt = await openPanel(dayExtra({ exempt: true }), before);
    expect(exempt.queryByText('Extra time', { selector: 'dt' })).not.toBeInTheDocument();
  });

  it.each([[undefined], [null]])('is as it was without this part: %s', async (extra) => {
    const panel = await openPanel(extra);
    expect(panel.queryByRole('region', { name: 'Extra time' })).not.toBeInTheDocument();
    expect(panel.getByText('Extra time').nextSibling).toHaveTextContent('2 h');
  });

  it('confirms the part of the day and that of the week, each by itself', async () => {
    const week = extraTime({ part: 'WEEK', found: 240, warnings: ['WEEK_TOO_LONG'] });
    const panel = await openPanel(dayExtra({ times: [extraTime({ warnings: ['WEEK_TOO_LONG'] }), week] }));
    const section = part(panel);
    for (const text of ['Extra time of the day: 2 h', 'Extra time of the week: 4 h', 'Worked in the week, 10 to 16 Jan: 52 h']) expect(section.getByText(text)).toBeInTheDocument();
    // Both parts have the same warning.
    expect(section.getAllByText('More than 57 h of work in this week.')).toHaveLength(1);
    expect(section.getAllByText('Waiting for HR')).toHaveLength(2);
    // The minutes stand in this part and not among the facts too.
    expect(panel.queryByText('Extra time', { selector: 'dt' })).not.toBeInTheDocument();
    click(section, 'Confirm extra time of the week');
    const window = await dialog('Confirm extra time?');
    expect(window.getByText('Asha Rao, Sat 16 Jan 2027, extra time of the week')).toBeInTheDocument();
    click(window, 'Confirm');
    await waitFor(() => expect(api.post).toHaveBeenCalledWith(CONFIRM, { items: [{ employeeId: 'e1', date: '2027-01-16', part: 'WEEK', found: 240, minutes: 240 }], undecided: true }));
    await waitFor(() => expect(reads(PANEL)).toHaveLength(2));
  });

  it('shows what was confirmed, and lets HR change it', async () => {
    const confirmed = { minutes: 60, reason: 'Long rest', by: null, at: at('10:00', '2027-01-17') };
    const panel = await openPanel(dayExtra({ times: [extraTime({ confirmed, waits: false })] }));
    const section = part(panel);
    for (const text of ['Confirmed', 'Confirmed: 1 h of 2 h', '“Long rest”', 'A former user, 17 Jan 2027, 10:00']) expect(section.getByText(text)).toBeInTheDocument();
    click(section, 'Change the confirmed extra time of the day');
    const window = await dialog('Confirm extra time?');
    expect(window.getByLabelText('Minutes to confirm')).toHaveValue('60');
    expect(window.getByLabelText('Reason')).toHaveValue('Long rest');
    type(window.getByLabelText('Minutes to confirm'), '90');
    click(window, 'Confirm');
    await waitFor(() => expect(api.post).toHaveBeenCalledWith(CONFIRM, { items: [{ employeeId: 'e1', date: '2027-01-16', part: 'DAY', found: 120, minutes: 90, reason: 'Long rest' }], undecided: false }));
  });

  it('has both choices for work on a holiday, and takes one back', async () => {
    const work = part(await openPanel(dayExtra({ holidayWork: holidayWork({ date: '2027-01-16' }) })));
    expect(work.getByText(/^Work on a holiday: Pongal, worked 10 h/)).toBeInTheDocument();
    expect(work.getAllByRole('button').map((button) => button.textContent)).toEqual(['Double pay', 'Other day off']);
    cleanup();
    const chosen = part(await openPanel(dayExtra({ holidayWork: dayOff() })));
    expect(chosen.getByText('Other day off: Fri 15 Jan 2027. Chosen by the person.')).toBeInTheDocument();
    expect(chosen.getByText('Meena, 17 Jan 2027, 10:00')).toBeInTheDocument();
    expect(chosen.getAllByRole('button').map((button) => button.textContent)).toEqual(['Take back']);
    expect(chosen.queryByText('Waiting for HR')).not.toBeInTheDocument();
  });

  it('has no button for the own record, and says who decides', async () => {
    const section = part(await openPanel(dayExtra({ canDecide: false, times: [extraTime()], holidayWork: holidayWork() })));
    expect(section.queryByRole('button')).not.toBeInTheDocument();
    expect(section.getByText(/^Nobody decides about their own time\./)).toBeInTheDocument();
  });

  it('says what counts once the day can no longer be changed', async () => {
    const section = part(await openPanel(dayExtra({ canDecide: false, times: [extraTime({ waits: false })], holidayWork: holidayWork({ waits: false, otherDays: [] }) }), { canChange: false }));
    expect(section.getByText('Nobody confirmed it in time, so it counts as normal work.')).toBeInTheDocument();
    expect(section.getByText('No choice was entered in time, so it counts as double pay.')).toBeInTheDocument();
    expect(section.queryByText(/own time/)).not.toBeInTheDocument();
  });

  it('says why there is nothing: the group of the person, a day that is not settled, or no extra time', async () => {
    expect(part(await openPanel(dayExtra({ exempt: true }))).getByText(/^The legal group of this person has no extra time here/)).toBeInTheDocument();
    cleanup();
    expect(part(await openPanel(dayExtra(), { waiting: true })).getByText('Extra time is worked out once this day is settled.')).toBeInTheDocument();
    cleanup();
    expect(part(await openPanel(dayExtra())).getByText('No extra time to confirm on this day.')).toBeInTheDocument();
  });
});
