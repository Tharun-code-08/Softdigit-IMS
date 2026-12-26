import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import type { Ending, LeaveYear } from '@/hooks/use-leave-years';
import { useAuthStore } from '@/store/authStore';
import { choose } from '@/test/choose';
import { HrApp } from '../HrApp';
import { lineText } from './leave-text';
import { yearName } from './YearEndPage';

// The real hooks run against a fake API, so these tests see exactly what is sent.
const api = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn(), put: vi.fn(), patch: vi.fn(), delete: vi.fn(), defaults: { headers: { common: {} } } }));
vi.mock('@/api/client', () => ({ api }));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn() }, Toaster: () => null }));

const CHECKED = 'a'.repeat(64);
const EARNED = { id: 'earned', name: 'Earned leave', kind: 'EARNED' };
const CASUAL = { id: 'casual', name: 'Casual leave', kind: 'CASUAL' };
const asha = { employeeId: 'e1', name: 'Asha Rao', employeeCode: 'EMP-1' };
const year = (patch: Partial<LeaveYear> = {}): LeaveYear => ({ year: 2026, from: '2026-01-01', to: '2026-12-31', confirmedAt: null, confirmedBy: null, open: 2, whyNot: null, ...patch });
const line = (patch: Partial<Ending> = {}): Ending => ({ person: asha, type: EARNED, left: 50, carriedOver: 45, lapses: 5, least: 45, canChange: true, isOpen: true, rejectedDays: 3, ...patch });
const DONE = { confirmedAt: '2027-01-05T04:56:00Z', confirmedBy: 'Meena', open: 0, whyNot: { code: 'ALREADY_CONFIRMED', text: 'It is confirmed.' } };

const ok = (data: unknown) => ({ data: { success: true, data, meta: {} } });
const refusal = (status: number, code: string, message: string) => ({ response: { status, data: { success: false, error: { code, message } } } });
let answers: Record<string, (params: Record<string, unknown>) => unknown>;
function open(path = '/hr/leave/year-end') {
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter initialEntries={[path]}><Routes><Route path="/hr/*" element={<HrApp />} /></Routes></MemoryRouter>
    </QueryClientProvider>,
  );
}
const window_ = async (name: string) => within(await screen.findByRole('dialog', { name }));
const press = (box: ReturnType<typeof within>, name: string) => fireEvent.click(box.getByRole('button', { name }));
const fill = (field: HTMLElement, value: string) => fireEvent.change(field, { target: { value } });

beforeEach(() => {
  vi.clearAllMocks();
  vi.useFakeTimers({ toFake: ['Date'], now: new Date('2027-01-05T06:00:00Z') });
  useAuthStore.setState({ initialized: true, accessToken: 'token', user: { id: 'u1', companyId: 'co-1', shopId: 's1', email: 'a@x.test', name: 'Someone', role: 'OWNER', permissions: ['employee:read', 'employee:write'] } } as never);
  answers = {
    '/hr-setup/available': () => ({ available: true }), '/hr-settings': () => [],
    '/hr-leave/available': () => ({ available: true, from: '2026-01-01', yearStart: 1 }),
    '/hr-leave/years': () => ({ years: [year()], nextEnd: '2027-12-31' }),
    '/hr-leave/years/2026': ({ typeId }) => ({ ...year(), checked: CHECKED, types: [EARNED, CASUAL], lines: [line(), line({ type: CASUAL, left: 3, carriedOver: 0, lapses: 3, least: 0, rejectedDays: 0 })].filter(({ type }) => !typeId || type.id === typeId), nextCursor: null }),
  };
  api.get.mockImplementation(async (url: string, config?: { params?: Record<string, unknown> }) => {
    if (url === '/auth/hr-access') return ok({ applies: true, can: { changePeople: true }, state: 'OPEN', codeUntil: null, lockMinutes: 30, twoStep: null });
    if (!(url in answers)) throw refusal(404, 'NOT_FOUND', 'No answer here.');
    return ok(await answers[url](config?.params ?? {}));
  });
  api.post.mockReset().mockResolvedValue(ok(year(DONE)));
});
afterEach(() => { vi.useRealTimers(); });

it('names a year by its two parts where it does not start in January, and its last lines by where the days go', () => {
  expect([yearName(year()), yearName({ from: '2026-04-01', to: '2027-03-31' })]).toEqual(['2026', '2026-27']);
  const carried = (day: string) => lineText({ kind: 'CARRIED_OVER', day } as never);
  expect([carried('2026-12-31'), carried('2027-01-01')]).toEqual(['Into the next leave year', 'From last year']);
});

describe('Year end', () => {
  it('says when the first year ends while none is over', async () => {
    answers['/hr-leave/years'] = () => ({ years: [], nextEnd: '2026-12-31' });
    open();
    expect(await screen.findByText(/The first one ends on 31 Dec 2026/)).toBeInTheDocument();
  });

  it('shows what comes over and lapses, and confirms it for everybody with what was seen', async () => {
    open();
    const table = within(await screen.findByRole('table', { name: /What was left/ }));
    expect(table.getByText('3 days asked for in this year and rejected')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Confirm the year' }));
    const box = await window_('Confirm the leave year 2026?');
    expect(box.getByText(/All numbers are those by the rules/)).toBeInTheDocument();
    press(box, 'Confirm');
    await waitFor(() => expect(api.post).toHaveBeenCalledWith('/hr-leave/years/2026/confirm', { checked: CHECKED, changes: [], key: expect.any(String) }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
  });

  it('confirms only the numbers that stood there when the window opened, also after a refusal', async () => {
    api.post.mockReset().mockRejectedValue(refusal(409, 'CHANGED_MEANWHILE', 'Look at the numbers again.'));
    open();
    fireEvent.click(await screen.findByRole('button', { name: 'Confirm the year' }));
    const box = await window_('Confirm the leave year 2026?');
    answers['/hr-leave/years/2026'] = () => ({ ...year(), checked: 'b'.repeat(64), types: [EARNED], lines: [line({ left: 40, carriedOver: 40, lapses: 0 })], nextCursor: null });
    press(box, 'Confirm');
    expect(await box.findByText('Look at the numbers again.')).toBeInTheDocument();
    expect((await screen.findAllByText('40')).length).toBeGreaterThan(0);
    press(box, 'Confirm');
    await waitFor(() => expect(api.post).toHaveBeenCalledTimes(2));
    expect(api.post.mock.calls.map(([, sent]) => (sent as { checked: string }).checked)).toEqual([CHECKED, CHECKED]);
  });

  it('reads all pages anew when something changed between two of them', async () => {
    let reads = 0;
    answers['/hr-leave/years/2026'] = ({ cursor }) => {
      reads += 1;
      const isOld = reads === 1;
      const first = isOld ? line() : line({ left: 40, carriedOver: 40, lapses: 0 });
      return { ...year(), checked: isOld ? CHECKED : 'b'.repeat(64), types: [EARNED], lines: [cursor ? line({ person: { ...asha, employeeId: 'e2', name: 'Bala' }, left: 7, carriedOver: 7, lapses: 0 }) : first], nextCursor: cursor ? null : 100 };
    };
    open();
    expect(await screen.findByText('50')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /more/i }));
    await waitFor(() => expect(screen.queryByText('50')).not.toBeInTheDocument());
    expect(screen.getByText('Bala')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Confirm the year' }));
    press(await window_('Confirm the leave year 2026?'), 'Confirm');
    await waitFor(() => expect(api.post.mock.calls[0][1]).toMatchObject({ checked: 'b'.repeat(64) }));
  });

  it('does not ask again and again while the pages cannot be read anew', async () => {
    let reads = 0;
    answers['/hr-leave/years/2026'] = ({ cursor }) => {
      reads += 1;
      // Later than the page is drawn again, as over a network: only then does the page see that it reads.
      if (reads > 2) return new Promise((_, reject) => { setTimeout(() => reject(refusal(500, 'BROKEN', 'Not now.')), 20); });
      return { ...year(), checked: cursor ? 'b'.repeat(64) : CHECKED, types: [EARNED], lines: [cursor ? line({ person: { ...asha, employeeId: 'e2', name: 'Bala' } }) : line()], nextCursor: cursor ? null : 100 };
    };
    open();
    fireEvent.click(await screen.findByRole('button', { name: /more/i }));
    await waitFor(() => expect(reads).toBe(3));
    await new Promise((resolve) => { setTimeout(resolve, 300); });
    expect(reads).toBe(3);
    expect(screen.getByText('Bala')).toBeInTheDocument();
  });

  it('takes another number between the least and all of it, with a reason, and sends it with the yes', async () => {
    open();
    fireEvent.click(await screen.findByRole('button', { name: 'Change: Asha Rao, Earned leave' }));
    const box = await window_('Change what comes over');
    for (const wrong of ['44', '51', '45.005', '']) {
      fill(box.getByRole('textbox', { name: /Days that come over/ }), wrong);
      press(box, 'Use this number');
      expect(box.getByText('Type days from 45 to 50.')).toBeInTheDocument();
    }
    fill(box.getByRole('textbox', { name: /Days that come over/ }), '48');
    press(box, 'Use this number');
    expect(box.getByText('Write why.')).toBeInTheDocument();
    fill(box.getByRole('textbox', { name: /Reason/ }), 'Leave was rejected');
    press(box, 'Use this number');
    expect(await screen.findByText('Changed from 45')).toBeInTheDocument();
    expect(api.post).not.toHaveBeenCalled();
    expect(screen.getByText('You have changed 1 number. It counts once you confirm the year.')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Confirm the year' }));
    press(await window_('Confirm the leave year 2026?'), 'Confirm');
    await waitFor(() => expect(api.post.mock.calls[0][1]).toMatchObject({ changes: [{ employeeId: 'e1', typeId: 'earned', carriedOver: 48, reason: 'Leave was rejected' }] }));
  });

  it('marks a number that is not possible any more, and says whose it is', async () => {
    api.post.mockReset().mockRejectedValue(refusal(409, 'NOT_POSSIBLE', 'Asha Rao, Earned leave: choose from 45 to 47 days.'));
    open();
    fireEvent.click(await screen.findByRole('button', { name: 'Change: Asha Rao, Earned leave' }));
    const box = await window_('Change what comes over');
    fill(box.getByRole('textbox', { name: /Days that come over/ }), '48');
    fill(box.getByRole('textbox', { name: /Reason/ }), 'Leave was rejected');
    press(box, 'Use this number');
    expect(await screen.findByText('Changed from 45')).toBeInTheDocument();
    // Three days of December were taken meanwhile.
    answers['/hr-leave/years/2026'] = () => ({ ...year(), checked: 'b'.repeat(64), types: [EARNED], lines: [line({ left: 47, lapses: 2 })], nextCursor: null });
    fireEvent.click(screen.getByRole('button', { name: 'Confirm the year' }));
    const yes = await window_('Confirm the leave year 2026?');
    press(yes, 'Confirm');
    expect(await yes.findByText('Asha Rao, Earned leave: choose from 45 to 47 days.')).toBeInTheDocument();
    expect(await screen.findByText('Change it again: 45 to 47')).toBeInTheDocument();
    expect(screen.queryByText('-1')).not.toBeInTheDocument();
  });

  it('says why a year waits, and who confirmed one', async () => {
    answers['/hr-leave/years'] = () => ({ years: [year({ whyNot: { code: 'MONTH_OPEN', text: 'December can still change.' } }), year({ year: 2025, from: '2025-01-01', to: '2025-12-31', ...DONE })], nextEnd: '2027-12-31' });
    open();
    expect(await screen.findByText('December can still change.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Confirm the year' })).not.toBeInTheDocument();
    answers['/hr-leave/years/2025'] = () => ({ ...year({ year: 2025, ...DONE }), checked: CHECKED, types: [], lines: [], nextCursor: null });
    choose(screen.getByRole('combobox', { name: /Leave year/ }), '2025: confirmed');
    expect(await screen.findByText(/Confirmed by Meena/)).toBeInTheDocument();
    expect(await screen.findByText('Nobody had days left')).toBeInTheDocument();
  });
});
