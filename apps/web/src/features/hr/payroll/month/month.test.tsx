import { useState } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, renderHook, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider, useQuery } from '@tanstack/react-query';
import { AxiosError } from 'axios';
import { MemoryRouter } from 'react-router-dom';
import { toast } from 'sonner';
import { usePayInputs, type InputPerson, type NumberKind, type PayInput } from '@/hooks/use-pay-inputs';
import type { SalaryComponent } from '@/hooks/use-payroll';
import { useAuthStore } from '@/store/authStore';
import { choose } from '@/test/choose';
import { actionText, changeText } from '../../history/history-text';
import { InputsDrawer } from './InputsDrawer';

// The real hooks run against a fake API, so these tests see exactly what is sent.
const api = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn(), patch: vi.fn(), put: vi.fn(), delete: vi.fn(), defaults: { headers: { common: {} } } }));
vi.mock('@/api/client', () => ({ api }));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn() }, Toaster: () => null }));

const ok = (data: unknown) => ({ data: { success: true, data, meta: {} } });
const refusal = (status: number, code: string, message: string, details?: object) => ({ response: { status, data: { success: false, error: { code, message, details } } } });

const input = (id: string, kind: PayInput['kind'], more: Partial<PayInput>): PayInput =>
  ({ id, kind, component: null, amount: null, number: null, reason: 'From the register', by: 'Meena Iyer', at: '2027-01-30T06:00:00.000Z', ...more });
const PER_MONTH: NumberKind[] = ['UNPAID_DAYS', 'HOURS', 'EXTRA_HOURS', 'HOLIDAYS_WORKED'];
const person = (id: string, name: string, more: Partial<InputPerson> = {}): InputPerson =>
  ({ employee: { id, name, employeeCode: `EMP-${id}` }, mayType: true, employedDays: 31, takes: PER_MONTH, withoutExtras: [], inputs: [], ...more });
const part = (id: string, name: string, more: Partial<SalaryComponent> = {}): SalaryComponent =>
  ({ id, code: id.toUpperCase(), name, type: 'EARNING', isStatutory: false, isActive: true, kind: 'OTHER', wageGroup: 'FULL', calc: 'FIXED', percentOfId: null, ...more });

let people: InputPerson[];
const signIn = (role: string, permissions: string[] = []) =>
  useAuthStore.setState({ initialized: true, accessToken: 'token', user: { id: 'u1', companyId: 'co-1', shopId: 's1', email: 'a@x.test', name: 'Someone', role, permissions } } as never);

let runType: 'LEAVER' | 'EXTRA' | undefined;
function Page({ start }: { start: string }) {
  const query = usePayInputs('2027-01');
  useQuery({ queryKey: ['hr-history'], queryFn: () => api.get('/hr-history').then(() => null) });
  const [openId, setOpenId] = useState<string | null>(start);
  if (query.data === null) return <p>Switched off</p>;
  return openId && query.data ? <InputsDrawer month="2027-01" people={query.data.people} openId={openId} runType={runType} query={query} onOpen={setOpenId} onClose={() => setOpenId(null)} /> : <p>Closed</p>;
}
async function open(start = '1') {
  render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><MemoryRouter><Page start={start} /></MemoryRouter></QueryClientProvider>);
  return screen.findByRole('dialog', { name: people.find(({ employee }) => employee.id === start)!.employee.name });
}
const type = (label: string, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });
const press = (name: string) => fireEvent.click(screen.getByRole('button', { name }));
const fields = () => screen.getAllByRole('textbox').map((field) => (field as HTMLInputElement).labels![0].textContent);
const asked = (url: string) => api.get.mock.calls.filter(([called]) => called === url).length;
const sent = (at: number) => api.post.mock.calls[at][1];
const isClosed = () => screen.findByText('Closed');
/** The parts can load after the window, so this waits for them in the open list. */
async function partsOffered(field: HTMLElement) {
  fireEvent.keyDown(field, { key: 'Enter' });
  const names = (await screen.findAllByRole('option')).map((option) => option.textContent);
  fireEvent.keyDown(screen.getByRole('listbox'), { key: 'Escape' });
  return names;
}
describe('with the days from attendance', () => {
  const closed = { openDays: 0, untimedDays: 0, unpaidDays: 1.5, missedMinutes: 45, normalMinutes: 30, permissionMinutes: 0, extraMinutes: 0, holidaysWorked: 0, isAbsent: false };

  it('shows them as they were closed, with a link and no field, and lets typed numbers only be taken out', async () => {
    signIn('OWNER', ['payroll:manage', 'employee:write']);
    people = [person('1', 'Asha Rao', { takes: [], closed, inputs: [input('a', 'UNPAID_DAYS', { number: '2' })] })];
    await open();
    expect(screen.queryAllByRole('textbox')).toEqual([]);
    expect(screen.getByText('45 minutes')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Open the month close of January 2027' })).toHaveAttribute('href', '/hr/month-close?month=2027-01');
    expect(screen.getByRole('button', { name: 'Take out 2 unpaid days' })).toBeInTheDocument();
  });

  it('does not ask to take out hours while the month is open again', async () => {
    signIn('OWNER', ['payroll:manage']);
    people = [person('1', 'Asha Rao', { takes: [], closed: { ...closed, openDays: 31 }, inputs: [input('a', 'HOURS', { number: '64' })] })];
    await open();
    expect(screen.getByText('64 hours')).toBeInTheDocument();
    expect(screen.queryByText('Days or hours are typed for this month')).not.toBeInTheDocument();
  });

  it('has fields only for days before attendance began', async () => {
    signIn('OWNER', ['payroll:manage']);
    people = [person('1', 'Asha Rao', { takes: ['UNPAID_DAYS', 'HOURS'], closed: { ...closed, untimedDays: 8 }, inputs: [input('a', 'FREE_DAYS', { number: '1' })] })];
    await open();
    expect(fields()).toEqual(['Unpaid days', 'Normal hours', 'Reason']);
    expect(screen.getByText(/^Hours worked on the 8 working days before attendance began/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Take out 1 free day' })).toBeInTheDocument();
  });

  it('asks who pays maternity leave', async () => {
    signIn('OWNER', ['payroll:manage']);
    api.post.mockResolvedValue(ok({}));
    people = [person('1', 'Asha Rao', { takes: [], closed, maternity: { paidBy: null, version: 3 } })];
    await open();
    press('ESI pays');
    await waitFor(() => expect(api.post).toHaveBeenCalledWith('/payroll/employees/1/maternity', { version: 3, paidBy: 'ESI' }));
  });
});

const ofKind = (kind: PayInput['kind']) => people[0].inputs.find((one) => one.kind === kind);

/** Stores what is sent, as the server does. */
function store(_: string, body: { employeeId: string; kind: PayInput['kind']; number?: string; amount?: string; reason: string }) {
  const id = `new-${api.post.mock.calls.length}`;
  const added = input(id, body.kind, { number: body.number ?? null, amount: body.amount ?? null, reason: body.reason });
  people = people.map((one) => (one.employee.id === body.employeeId ? { ...one, inputs: [...one.inputs.filter(({ kind }) => !body.number || kind !== body.kind), added] } : one));
  return Promise.resolve(ok(added));
}

beforeEach(() => {
  vi.clearAllMocks();
  runType = undefined;
  signIn('OWNER');
  people = [person('1', 'Asha Rao'), person('2', 'Bala Kumar', { mayType: false }), person('3', 'Devi Nair')];
  api.get.mockImplementation(async (url: string) => {
    if (url === '/payroll/inputs') return ok({ month: '2027-01', people });
    if (url === '/payroll/components') {
      return ok([
        part('bonus', 'Festival bonus', { kind: 'BONUS' }), part('gone', 'Old allowance', { isActive: false }), part('open', 'Special pay', { kind: null }),
        part('damage', 'Damage', { type: 'DEDUCTION', kind: 'DAMAGE' }), part('pf', 'Provident fund', { type: 'DEDUCTION', kind: 'OLD_STATUTORY' }),
      ]);
    }
    return ok([]);
  });
  api.post.mockImplementation(store);
  api.delete.mockImplementation(async (url: string) => {
    people = people.map((one) => ({ ...one, inputs: one.inputs.filter(({ id }) => !url.endsWith(id)) }));
    return ok({ ok: true });
  });
});

describe('the numbers of a month', () => {
  it('sends a new, a changed and an emptied number, and nothing for one that stays', async () => {
    people[0].inputs = [input('i1', 'UNPAID_DAYS', { number: '2' }), input('i2', 'HOURS', { number: '208' }), input('i3', 'HOLIDAYS_WORKED', { number: '1' })];
    await open();
    expect(screen.getByLabelText('Unpaid days')).toHaveValue('2');
    type('Unpaid days', '1.5');
    type('Normal hours', ' 208.0 ');
    type('Extra hours', '4');
    type('Holidays worked', '');
    type('Reason', ' From the register ');
    const [inputs, history] = [asked('/payroll/inputs'), asked('/hr-history')];
    press('Save');
    await isClosed();
    const key = expect.stringMatching(/\S{8,}/);
    const same = { employeeId: '1', month: '2027-01', reason: 'From the register', key };
    expect(api.post.mock.calls).toEqual([
      ['/payroll/inputs', { ...same, kind: 'UNPAID_DAYS', number: '1.5', replaces: 'i1' }],
      ['/payroll/inputs', { ...same, kind: 'EXTRA_HOURS', number: '4', replaces: null }],
    ]);
    expect(sent(0).key).not.toBe(sent(1).key);
    expect(api.delete.mock.calls).toEqual([['/payroll/inputs/i3']]);
    // Three requests, and everything loaded once.
    expect([asked('/payroll/inputs') - inputs, asked('/hr-history') - history]).toEqual([1, 1]);
    expect(toast.success).toHaveBeenCalledWith('Saved for Asha Rao', expect.anything());
  });

  it('wants no reason to take a number out, and one for a number', async () => {
    people[0].inputs = [input('i1', 'UNPAID_DAYS', { number: '2' })];
    await open();
    type('Unpaid days', '3');
    press('Save');
    expect(await screen.findByText('Write why.')).toBeInTheDocument();
    type('Unpaid days', '');
    press('Save');
    await isClosed();
    expect([api.post.mock.calls.length, api.delete.mock.calls.length]).toEqual([0, 1]);
  });

  it.each(['1,5', 'two', '1.555', '-1'])('sends nothing for %s', async (number) => {
    await open();
    type('Extra hours', number);
    type('Reason', 'Register');
    press('Save');
    expect(await screen.findByText('Type a number with at most two decimals, such as 1.5.')).toBeInTheDocument();
    expect(screen.getByLabelText('Extra hours')).toBeInvalid();
    expect(api.post).not.toHaveBeenCalled();
  });

  it('closes without a request when nothing is changed', async () => {
    await open();
    press('Save');
    await isClosed();
    expect(api.post).not.toHaveBeenCalled();
  });

  it('stops at a refusal, which stands at its field, and does not send again what is saved', async () => {
    await open();
    type('Unpaid days', '2');
    type('Normal hours', '900');
    type('Extra hours', '4');
    type('Reason', 'Register');
    api.post.mockImplementationOnce(store).mockRejectedValueOnce(refusal(400, 'VALIDATION', 'Asha Rao can have 0 to 744 hours.', { field: 'number' }));
    const inputs = asked('/payroll/inputs');
    press('Save');
    expect(await screen.findByText('Asha Rao can have 0 to 744 hours.')).toBeInTheDocument();
    expect(screen.getByLabelText('Normal hours')).toBeInvalid();
    expect(screen.getByLabelText('Unpaid days')).toBeValid();
    expect(api.post).toHaveBeenCalledTimes(2);
    expect(asked('/payroll/inputs') - inputs).toBe(1);
    expect([screen.getByLabelText('Extra hours'), screen.getByLabelText('Reason')].map((field) => (field as HTMLInputElement).value)).toEqual(['4', 'Register']);

    type('Normal hours', '200');
    press('Save');
    await isClosed();
    expect(api.post.mock.calls.slice(2).map(([, { kind, number }]) => [kind, number])).toEqual([['HOURS', '200'], ['EXTRA_HOURS', '4']]);
  });

  it('sends the same key again when no answer came', async () => {
    await open();
    type('Extra hours', '4');
    type('Reason', 'Register');
    api.post.mockRejectedValueOnce(new AxiosError('Network Error', 'ERR_NETWORK'));
    press('Save');
    await screen.findByRole('alert');
    press('Save');
    await isClosed();
    expect(sent(1)).toEqual(sent(0));
  });

  it('sends another key for the same number once it was saved and taken out', async () => {
    await open();
    const refuseNext = () => api.post.mockRejectedValueOnce(refusal(409, 'RUN_NOT_DRAFT', 'The run is no longer a draft.'));
    type('Unpaid days', '2');
    type('Extra hours', '4');
    type('Reason', 'Register');
    api.post.mockImplementationOnce(store);
    refuseNext();
    press('Save');
    expect(await screen.findByText('The run is no longer a draft.')).toBeInTheDocument();
    type('Unpaid days', '');
    refuseNext();
    press('Save');
    await waitFor(() => expect(api.delete).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(api.post).toHaveBeenCalledTimes(3));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Save' })).toBeEnabled());
    type('Unpaid days', '2');
    press('Save');
    await isClosed();
    const [first, second] = api.post.mock.calls.map(([, body]) => body).filter(({ kind }) => kind === 'UNPAID_DAYS');
    expect(second).toEqual({ ...first, key: expect.any(String) });
    expect(second.key).not.toBe(first.key);
  });

  it('does not write over what somebody else has typed since', async () => {
    people[0].inputs = [input('i1', 'UNPAID_DAYS', { number: '2' })];
    await open();
    type('Unpaid days', '3');
    type('Reason', 'Register');
    const changed = refusal(409, 'CHANGED_MEANWHILE', 'x', { by: 'Meena Iyer' });
    api.post.mockImplementationOnce(async () => { people[0] = { ...people[0], inputs: [input('i9', 'UNPAID_DAYS', { number: '5' })] }; throw changed; });
    press('Save');
    expect(await screen.findByText('Changed by Meena Iyer.')).toBeInTheDocument();
    // Still the old one: nobody has looked at the new number yet.
    api.post.mockRejectedValueOnce(changed);
    press('Save');
    await waitFor(() => expect(api.post).toHaveBeenCalledTimes(2));
    expect(sent(1).replaces).toBe('i1');
    fireEvent.click(await screen.findByRole('button', { name: 'Reload' }));
    await waitFor(() => expect(screen.queryByText('Changed by Meena Iyer.')).not.toBeInTheDocument());
    expect(screen.getByLabelText('Unpaid days')).toHaveValue('3');
    press('Save');
    await isClosed();
    expect(sent(2).replaces).toBe('i9');
  });

  it('says after Reload what stands there now, beside what is typed', async () => {
    people[0].inputs = [input('i1', 'UNPAID_DAYS', { number: '2' })];
    await open();
    expect(screen.getByLabelText('Unpaid days')).toHaveAccessibleDescription(/^Whole or half days/);
    type('Unpaid days', '3');
    type('Reason', 'Register');
    api.post.mockImplementationOnce(async () => { people[0] = { ...people[0], inputs: [input('i9', 'UNPAID_DAYS', { number: '5' })] }; throw refusal(409, 'CHANGED_MEANWHILE', 'x', { by: 'Meena Iyer' }); });
    press('Save');
    fireEvent.click(await screen.findByRole('button', { name: 'Reload' }));
    await waitFor(() => expect(screen.getByLabelText('Unpaid days')).toHaveAccessibleDescription(/^Now 5\. Whole or half days/));
    expect(screen.getByLabelText('Unpaid days')).toHaveValue('3');
  });

  it.each([['somebody else was faster', refusal(409, 'CHANGED_MEANWHILE', 'x', { by: 'Meena Iyer' }), 'This was not saved. Reload to see what is stored. What you typed stays.'], ['the connection breaks', new AxiosError('Network Error', 'ERR_NETWORK'), 'Could not reach the API. Check your connection and try again.']])('says what was saved before when %s at the second number', async (_, error, text) => {
    await open();
    type('Unpaid days', '2');
    type('Extra hours', '4');
    type('Reason', 'Register');
    api.post.mockImplementationOnce(store).mockRejectedValueOnce(error);
    press('Save');
    expect(await screen.findByText(text)).toBeInTheDocument();
    expect(screen.getByText('Saved before that: Unpaid days.')).toBeInTheDocument();
    expect(screen.queryByText(/Nothing was saved/)).not.toBeInTheDocument();
    press('Save');
    await waitFor(() => expect(screen.queryByText('Saved before that: Unpaid days.')).not.toBeInTheDocument());
  });

  it('closes when the answer was lost and the number is stored', async () => {
    await open();
    type('Unpaid days', '2');
    type('Reason', 'Register');
    api.post.mockImplementationOnce(async (url, body) => { await store(url, body); throw new AxiosError('Network Error', 'ERR_NETWORK'); });
    press('Save');
    await isClosed();
    expect(api.post).toHaveBeenCalledTimes(1);
  });

  it('takes out a number whose answer was lost', async () => {
    await open();
    type('Unpaid days', '2');
    type('Extra hours', '4');
    type('Reason', 'Register');
    api.post.mockImplementationOnce(async (url, body) => { await store(url, body); throw new AxiosError('Network Error', 'ERR_NETWORK'); });
    press('Save');
    expect(await screen.findByText('No answer came for one number, so the ones after it were not sent. Save again.')).toBeInTheDocument();
    expect(screen.getByText('Saved before that: Unpaid days.')).toBeInTheDocument();
    type('Unpaid days', '');
    type('Extra hours', '');
    press('Save');
    await isClosed();
    expect(api.delete.mock.calls).toEqual([['/payroll/inputs/new-1']]);
  });

  it('reads again before the next save when nobody knows what is stored', async () => {
    await open();
    type('Unpaid days', '2');
    type('Reason', 'Register');
    const answer = api.get.getMockImplementation()!;
    api.post.mockImplementationOnce(async (url, body) => { await store(url, body); api.get.mockRejectedValue(new AxiosError('Network Error', 'ERR_NETWORK')); throw new AxiosError('Network Error', 'ERR_NETWORK'); });
    press('Save');
    // For the save, and for the list that could not be read since.
    await waitFor(() => expect(screen.getAllByText('Could not reach the API. Check your connection and try again.')).toHaveLength(2));
    type('Unpaid days', '');
    press('Save');
    expect(await screen.findByText('No answer came, so nobody can say what is stored. Check the connection, then save again.')).toBeInTheDocument();
    api.get.mockImplementation(answer);
    press('Save');
    expect(await screen.findByText('The numbers were read again, and one is different now. Look at them, then save again.')).toBeInTheDocument();
    expect(screen.getByLabelText('Unpaid days')).toHaveAccessibleDescription(/^Now 2\. /);
    press('Save');
    await isClosed();
    expect(api.delete.mock.calls).toEqual([['/payroll/inputs/new-1']]);
  });

  it('stays with the refusal when the person is not in the list any more', async () => {
    await open();
    type('Unpaid days', '2');
    type('Reason', 'Register');
    api.post.mockImplementationOnce(async () => { people = people.slice(1); throw refusal(403, 'PAY_HIDDEN', 'Only the Owner sees this pay.'); });
    press('Save');
    expect(await screen.findByText('Only the Owner sees this pay.')).toBeInTheDocument();
    expect(screen.getByRole('dialog', { name: 'Asha Rao' })).toBeInTheDocument();
    expect(screen.getByLabelText('Unpaid days')).toHaveValue('2');
    fireEvent.click(screen.getAllByRole('button', { name: 'Close' })[0]);
    await isClosed();
  });

  it('does not close without a word when only the reason was changed', async () => {
    people[0].inputs = [input('i1', 'UNPAID_DAYS', { number: '2' })];
    await open();
    type('Reason', 'It was sick leave');
    press('Save');
    expect(await screen.findByText('Change a number first. The reason is saved with it.')).toBeInTheDocument();
    // To the next person the reason goes along.
    press('Save and next');
    expect(await screen.findByRole('dialog', { name: 'Devi Nair' })).toBeInTheDocument();
    expect(screen.getByLabelText('Reason')).toHaveValue('It was sick leave');
    press('Save');
    await isClosed();
  });

  it('goes on with the next person who can be typed, with the same reason and no number', async () => {
    await open();
    type('Unpaid days', '2');
    type('Reason', 'Register of January');
    press('Save and next');
    expect(await screen.findByRole('dialog', { name: 'Devi Nair' })).toBeInTheDocument();
    expect(screen.getByLabelText('Unpaid days')).toHaveValue('');
    expect(screen.getByLabelText('Unpaid days')).toHaveFocus();
    expect(screen.getByLabelText('Reason')).toHaveValue('Register of January');
    // Nobody comes after the last one.
    expect(screen.queryByRole('button', { name: 'Save and next' })).not.toBeInTheDocument();
    type('Extra hours', '1');
    press('Save');
    await isClosed();
    expect(api.post.mock.calls.map(([, { employeeId, kind }]) => [employeeId, kind])).toEqual([['1', 'UNPAID_DAYS'], ['3', 'EXTRA_HOURS']]);
  });

  it.each<[string, NumberKind[], string[]]>([
    ['per month', PER_MONTH, ['Unpaid days', 'Normal hours', 'Extra hours', 'Holidays worked']],
    ['per hour', ['HOURS', 'EXTRA_HOURS', 'HOLIDAYS_WORKED', 'FREE_DAYS'], ['Normal hours', 'Extra hours', 'Holidays worked', 'Paid free days']],
    ['as a manager', ['UNPAID_DAYS'], ['Unpaid days']],
  ])('has the fields of somebody who is paid %s', async (_, takes, labels) => {
    people[0].takes = takes;
    await open();
    expect(fields()).toEqual([...labels, 'Reason']);
  });

  it('shows a number that does not count any more, to take it out', async () => {
    people[0] = person('1', 'Asha Rao', { takes: ['UNPAID_DAYS'], inputs: [input('i1', 'EXTRA_HOURS', { number: '4' })] });
    await open();
    expect(fields()).toEqual(['Unpaid days', 'Extra hours', 'Reason']);
    expect(screen.getByLabelText('Extra hours')).toHaveAccessibleDescription('This does not count for this person any more. Empty the field to take it out.');
  });
});

describe('earnings, deductions and arrears', () => {
  const openDialog = async () => { await open(); press('Add an earning or a deduction'); return within(await screen.findByRole('dialog', { name: 'Add an earning or a deduction' })); };

  it('adds an earning, and the drawer stays with what is typed in it', async () => {
    await open();
    type('Unpaid days', '2');
    press('Add an earning or a deduction');
    const dialog = within(await screen.findByRole('dialog', { name: 'Add an earning or a deduction' }));
    expect(await partsOffered(dialog.getByLabelText('Part'))).toEqual(['Festival bonus']);
    fireEvent.click(dialog.getByRole('button', { name: 'Save' }));
    expect(await dialog.findByText('Choose a part.')).toBeInTheDocument();
    expect(dialog.getByText('Type an amount above 0, such as 5000 or 5000.50.')).toBeInTheDocument();
    expect(dialog.getByText('Write why.')).toBeInTheDocument();
    choose(dialog.getByLabelText('Part'), 'Festival bonus');
    fireEvent.change(dialog.getByLabelText('Amount'), { target: { value: '5000.50' } });
    fireEvent.change(dialog.getByLabelText('Reason'), { target: { value: 'Pongal' } });
    fireEvent.click(dialog.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Add an earning or a deduction' })).not.toBeInTheDocument());
    // Only this: the numbers of the drawer behind it are not sent with it.
    expect(api.post.mock.calls).toEqual([['/payroll/inputs', { employeeId: '1', month: '2027-01', kind: 'EARNING', componentId: 'bonus', amount: '5000.50', reason: 'Pongal', key: expect.any(String) }]]);
    expect(screen.getByLabelText('Unpaid days')).toHaveValue('2');
    expect(await screen.findByText('₹5,000.50')).toBeInTheDocument();
  });

  it('asks for the story of a damage, and offers only deductions in use', async () => {
    const dialog = await openDialog();
    fireEvent.click(dialog.getByRole('radio', { name: 'Deduction' }));
    expect(await partsOffered(dialog.getByLabelText('Part'))).toEqual(['Damage']);
    choose(dialog.getByLabelText('Part'), 'Damage');
    expect(dialog.getByLabelText('Reason')).toHaveAccessibleDescription('Write what was damaged, and what the person said about it.');
  });

  it('asks before another amount is sent while nobody knows what became of the last one', async () => {
    const dialog = await openDialog();
    const fill = (label: string, value: string) => fireEvent.change(dialog.getByLabelText(label), { target: { value } });
    const save = () => fireEvent.click(dialog.getByRole('button', { name: 'Save' }));
    fireEvent.click(dialog.getByRole('radio', { name: 'Arrears of earlier months' }));
    fill('Amount', '700');
    fill('Reason', 'December');
    api.post.mockRejectedValueOnce(new AxiosError('Network Error', 'ERR_NETWORK'));
    save();
    await dialog.findByRole('alert');
    // What is wrong with it comes before the question.
    fill('Amount', '');
    save();
    expect(await dialog.findByText('Type an amount above 0, such as 5000 or 5000.50.')).toBeInTheDocument();
    fill('Amount', '800');
    save();
    expect(await dialog.findByText('Record this as well?')).toBeInTheDocument();
    expect(dialog.getByText('Your last try got no answer, and may have been stored. Then both count.')).toBeInTheDocument();
    expect(dialog.queryByText('Type an amount above 0, such as 5000 or 5000.50.')).not.toBeInTheDocument();
    // A second quick click records nothing.
    expect(dialog.getByRole('button', { name: 'Save' })).toBeDisabled();
    expect(api.post).toHaveBeenCalledTimes(1);
    // Another amount is another question.
    fill('Amount', '900');
    expect(dialog.queryByText('Record this as well?')).not.toBeInTheDocument();
    save();
    fireEvent.click(await dialog.findByRole('button', { name: 'Record it as well' }));
    await waitFor(() => expect(api.post).toHaveBeenCalledTimes(2));
    expect([sent(0), sent(1)].map(({ amount }) => amount)).toEqual(['700', '900']);
    expect(sent(1).key).not.toBe(sent(0).key);
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Add an earning or a deduction' })).not.toBeInTheDocument());
  });

  it('sends the same amount again without a question, and with the same key', async () => {
    const dialog = await openDialog();
    fireEvent.click(dialog.getByRole('radio', { name: 'Arrears of earlier months' }));
    fireEvent.change(dialog.getByLabelText('Amount'), { target: { value: '700' } });
    fireEvent.change(dialog.getByLabelText('Reason'), { target: { value: 'December' } });
    api.post.mockRejectedValueOnce(new AxiosError('Network Error', 'ERR_NETWORK'));
    fireEvent.click(dialog.getByRole('button', { name: 'Save' }));
    await dialog.findByRole('alert');
    fireEvent.click(dialog.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(api.post).toHaveBeenCalledTimes(2));
    expect(sent(1)).toEqual(sent(0));
  });

  it('opens no window for another amount before the list was read again', async () => {
    const dialog = await openDialog();
    fireEvent.click(dialog.getByRole('radio', { name: 'Arrears of earlier months' }));
    fireEvent.change(dialog.getByLabelText('Amount'), { target: { value: '700' } });
    fireEvent.change(dialog.getByLabelText('Reason'), { target: { value: 'December' } });
    const answer = api.get.getMockImplementation()!;
    // It is stored, but neither its answer nor the list comes.
    api.post.mockImplementationOnce(async (url, body) => { await store(url, body); api.get.mockRejectedValue(new AxiosError('Network Error', 'ERR_NETWORK')); throw new AxiosError('Network Error', 'ERR_NETWORK'); });
    fireEvent.click(dialog.getByRole('button', { name: 'Save' }));
    await dialog.findByRole('alert');
    fireEvent.click(dialog.getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Add an earning or a deduction' })).not.toBeInTheDocument());
    expect(screen.getByText(/^Not up to date since/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Add an earning or a deduction' })).toBeDisabled();
    api.get.mockImplementation(answer);
    press('Try again');
    expect(await screen.findByText('₹700')).toBeInTheDocument();
    await waitFor(() => expect(screen.getByRole('button', { name: 'Add an earning or a deduction' })).toBeEnabled());
  });

  it('sends arrears without a part', async () => {
    const dialog = await openDialog();
    fireEvent.click(dialog.getByRole('radio', { name: 'Arrears of earlier months' }));
    expect(dialog.queryByLabelText('Part')).not.toBeInTheDocument();
    expect(dialog.getByLabelText('Reason')).toHaveAccessibleDescription('For months before January 2027. Say in the reason which ones.');
    fireEvent.change(dialog.getByLabelText('Amount'), { target: { value: '700' } });
    fireEvent.change(dialog.getByLabelText('Reason'), { target: { value: 'December' } });
    fireEvent.click(dialog.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(ofKind('ARREARS_BY_HAND')).toBeTruthy());
    expect(sent(0)).toEqual({ employeeId: '1', month: '2027-01', kind: 'ARREARS_BY_HAND', amount: '700', reason: 'December', key: expect.any(String) });
  });

  it.each(['0', '5,000', '1.005', '1234567890'])('does not send the amount %s', async (amount) => {
    const dialog = await openDialog();
    fireEvent.click(dialog.getByRole('radio', { name: 'Arrears of earlier months' }));
    fireEvent.change(dialog.getByLabelText('Amount'), { target: { value: amount } });
    fireEvent.change(dialog.getByLabelText('Reason'), { target: { value: 'December' } });
    fireEvent.click(dialog.getByRole('button', { name: 'Save' }));
    expect(await dialog.findByText('Type an amount above 0, such as 5000 or 5000.50.')).toBeInTheDocument();
    expect(api.post).not.toHaveBeenCalled();
  });

  it('takes one out after asking once', async () => {
    people[0].inputs = [input('i5', 'EARNING', { component: { id: 'bonus', name: 'Festival bonus' }, amount: '5000.00', reason: 'Pongal' })];
    await open();
    press('Take out Festival bonus');
    const dialog = within(await screen.findByRole('dialog', { name: 'Take out Festival bonus?' }));
    expect(api.delete).not.toHaveBeenCalled();
    fireEvent.click(dialog.getByRole('button', { name: 'Take out' }));
    await waitFor(() => expect(screen.queryByText('Festival bonus')).not.toBeInTheDocument());
    expect(api.delete.mock.calls).toEqual([['/payroll/inputs/i5']]);
    expect(screen.getByRole('dialog', { name: 'Asha Rao' })).toBeInTheDocument();
  });
});

describe('income tax, court orders and missed PF', () => {
  const inWindow = async () => { await open(); press('Add an earning or a deduction'); return within(await screen.findByRole('dialog', { name: 'Add an earning or a deduction' })); };
  const fill = (dialog: ReturnType<typeof within>, label: string, value: string) => fireEvent.change(dialog.getByLabelText(label), { target: { value } });
  const choices = (dialog: ReturnType<typeof within>) => dialog.getAllByRole('radio').map((radio: HTMLElement) => (radio as HTMLInputElement).labels![0].textContent);
  const save = (dialog: ReturnType<typeof within>) => fireEvent.click(dialog.getByRole('button', { name: 'Save' }));
  const save_ = (dialog: ReturnType<typeof within>) => fireEvent.click(dialog.getByRole('button', { name: 'Hold the salary' }));
  const same = { employeeId: '1', month: '2027-01', key: expect.any(String) };

  it.each([
    ['Income tax', 'INCOME_TAX', 'The server does not work it out. Type what your accountant gives you, and write where it comes from.'],
    ['Court order', 'COURT_ORDER', 'It is taken in full, before everything but PF, ESI and tax. Write the court and the number of the order.'],
  ])('%s is sent as an amount without a part', async (title, kind, help) => {
    const dialog = await inWindow();
    fireEvent.click(dialog.getByRole('radio', { name: title }));
    expect(dialog.queryByLabelText('Part')).not.toBeInTheDocument();
    expect(dialog.getByLabelText('Reason')).toHaveAccessibleDescription(help);
    fill(dialog, 'Amount', '1250');
    fill(dialog, 'Reason', 'As written');
    save(dialog);
    expect(await screen.findByRole('button', { name: `Take out ${title}` })).toBeInTheDocument();
    expect(sent(0)).toEqual({ ...same, kind, amount: '1250', reason: 'As written' });
  });

  it('PF of an earlier month is there only when some is missing', async () => {
    expect(choices(await inWindow())).toEqual(['Earning', 'Deduction', 'Arrears of earlier months', 'Income tax', 'Court order']);
  });

  it('PF of an earlier month is paid by the company, or by the employee with the reference of the consent', async () => {
    people[0].missedPf = [{ month: '2026-12', employee: '2160.00', company: '2250.00' }];
    const dialog = await inWindow();
    fireEvent.click(dialog.getByRole('radio', { name: 'PF of an earlier month' }));
    expect(dialog.queryByLabelText('Amount')).not.toBeInTheDocument();
    expect(dialog.getByLabelText('Month')).toHaveTextContent('December 2026');
    expect(dialog.getByLabelText('Month')).toHaveAccessibleDescription('Employee ₹2,160, company ₹2,250. The admin charge for that month can go up.');
    expect(dialog.getByRole('radio', { name: 'The company pays it' })).toBeChecked();
    fill(dialog, 'Reason', 'Forgotten');
    fireEvent.click(dialog.getByRole('radio', { name: 'The employee pays it, with the consent of the inspector' }));
    save(dialog);
    expect(await dialog.findByText("Type the reference of the inspector's written consent. Without it the company pays this share.")).toBeInTheDocument();
    expect(api.post).not.toHaveBeenCalled();
    fill(dialog, 'Reference of the consent', ' PF/12 ');
    api.post.mockRejectedValueOnce(refusal(409, 'ALREADY_TYPED', 'PF of December 2026 is typed for this month already. Take it out first.'));
    save(dialog);
    expect(await dialog.findByText('PF of December 2026 is typed for this month already. Take it out first.')).toBeInTheDocument();
    expect(sent(0)).toEqual({ ...same, kind: 'PF_MISSED', missedMonth: '2026-12', paidBy: 'EMPLOYEE', consentReference: 'PF/12', reason: 'Forgotten' });
    fireEvent.click(dialog.getByRole('radio', { name: 'The company pays it' }));
    save(dialog);
    await waitFor(() => expect(api.post).toHaveBeenCalledTimes(2));
    expect(sent(1)).toEqual({ ...same, kind: 'PF_MISSED', missedMonth: '2026-12', paidBy: 'COMPANY', consentReference: null, reason: 'Forgotten' });
  });

  it('missed PF can be sent again after a lost answer, although the month has left the list', async () => {
    people[0].missedPf = [{ month: '2026-12', employee: '2160.00', company: '2250.00' }];
    const dialog = await inWindow();
    fireEvent.click(dialog.getByRole('radio', { name: 'PF of an earlier month' }));
    fill(dialog, 'Reason', 'Forgotten');
    api.post.mockImplementationOnce(async () => {
      people[0] = { ...people[0], missedPf: [], inputs: [input('i8', 'PF_MISSED', { missedMonth: '2026-12', paidBy: 'COMPANY', consentReference: null })] };
      throw { response: { status: 504 } };
    });
    save(dialog);
    expect(await dialog.findByText('API server unavailable (504). Wait a moment and try again.')).toBeInTheDocument();
    expect(dialog.getByRole('radio', { name: 'PF of an earlier month' })).toBeChecked();
    expect(dialog.getByLabelText('Month')).toHaveTextContent('December 2026');
    save(dialog);
    await waitFor(() => expect(api.post).toHaveBeenCalledTimes(2));
    expect(sent(1)).toEqual(sent(0));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Add an earning or a deduction' })).not.toBeInTheDocument());
  });

  it('a salary is held with a reason, once', async () => {
    await open();
    press('Hold the salary');
    const dialog = within(await screen.findByRole('dialog', { name: 'Hold the salary' }));
    save_(dialog);
    expect(await dialog.findByText('Write why.')).toBeInTheDocument();
    fill(dialog, 'Reason', 'Keys not returned');
    save_(dialog);
    expect(await screen.findByRole('button', { name: 'Take out Salary held' })).toBeInTheDocument();
    expect(sent(0)).toEqual({ ...same, kind: 'HOLD', reason: 'Keys not returned' });
    expect(screen.getByText('The payslip is made as usual. The money waits until somebody releases it.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Hold the salary' })).not.toBeInTheDocument();
  });

  it('missed PF stands in the list with who pays it, and can be taken out', async () => {
    people[0].inputs = [
      input('i6', 'PF_MISSED', { missedMonth: '2026-11', paidBy: 'COMPANY', consentReference: null }), input('i7', 'PF_MISSED', { missedMonth: '2026-12', paidBy: 'EMPLOYEE', consentReference: 'PF/12' }),
    ];
    await open();
    expect(screen.getByText('Paid by the company')).toBeInTheDocument();
    expect(screen.getByText('Paid by the employee, with the consent PF/12')).toBeInTheDocument();
    press('Take out PF of November 2026');
    expect(await screen.findByText('Asha Rao, January 2027')).toBeInTheDocument();
  });
});

describe('loading again', () => {
  const bonus = input('i5', 'EARNING', { component: { id: 'bonus', name: 'Festival bonus' }, amount: '5000.00' });

  it('comes after a refused amount, and after a refused taking out', async () => {
    people[0].inputs = [bonus];
    await open();
    press('Add an earning or a deduction');
    const dialog = within(await screen.findByRole('dialog', { name: 'Add an earning or a deduction' }));
    fireEvent.click(dialog.getByRole('radio', { name: 'Arrears of earlier months' }));
    fireEvent.change(dialog.getByLabelText('Amount'), { target: { value: '700' } });
    fireEvent.change(dialog.getByLabelText('Reason'), { target: { value: 'December' } });
    api.post.mockRejectedValueOnce(refusal(409, 'RUN_NOT_DRAFT', 'The run is no longer a draft.'));
    const first = asked('/payroll/inputs');
    fireEvent.click(dialog.getByRole('button', { name: 'Save' }));
    expect(await dialog.findByText('The run is no longer a draft.')).toBeInTheDocument();
    expect(asked('/payroll/inputs') - first).toBe(1);
    fireEvent.click(dialog.getByRole('button', { name: 'Cancel' }));

    press('Take out Festival bonus');
    const question = within(await screen.findByRole('dialog', { name: 'Take out Festival bonus?' }));
    api.delete.mockRejectedValueOnce(refusal(409, 'RUN_NOT_DRAFT', 'It cannot be taken out.'));
    const second = asked('/payroll/inputs');
    fireEvent.click(question.getByRole('button', { name: 'Take out' }));
    expect(await question.findByText('It cannot be taken out.')).toBeInTheDocument();
    expect(asked('/payroll/inputs') - second).toBe(1);
  });

  it('that fails is told apart from a first failure', async () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const { result } = renderHook(() => usePayInputs('2027-01'), { wrapper: ({ children }) => <QueryClientProvider client={client}>{children}</QueryClientProvider> });
    await waitFor(() => expect(result.current.data).toBeTruthy());
    api.get.mockRejectedValue(refusal(500, 'INTERNAL', 'Trouble'));
    await result.current.refetch();
    await waitFor(() => expect(result.current.isRefetchError).toBe(true));
    expect([result.current.isError, !!result.current.data]).toEqual([false, true]);
  });
});

describe('who may type', () => {
  const typed = [input('i1', 'UNPAID_DAYS', { number: '2' }), input('i5', 'DEDUCTION', { component: { id: 'damage', name: 'Damage' }, amount: '1000.00', reason: 'Broken glass' })];
  const HR = ['payroll:read', 'payroll:manage'];

  it.each<[string, string[], boolean]>([['who works for HR, in the own record', HR, true], ['who only reads', ['payroll:read'], false]])('shows everything and no button to somebody %s', async (_, permissions, isTold) => {
    signIn('STAFF', permissions);
    people[0] = person('1', 'Asha Rao', { mayType: false, inputs: typed });
    const drawer = within(await open());
    expect(drawer.getByText('2 unpaid days')).toBeInTheDocument();
    expect(drawer.getByText('Damage')).toBeInTheDocument();
    expect(drawer.getByText('Broken glass')).toBeInTheDocument();
    expect(drawer.getAllByText('Meena Iyer, 30 Jan 2027, 11:30')).toHaveLength(2);
    expect(drawer.queryAllByRole('textbox')).toEqual([]);
    expect(drawer.getAllByRole('button').map((button) => button.textContent || button.getAttribute('aria-label'))).toEqual(['Close', 'Close']);
    expect(!!drawer.queryByText('The Owner types this.')).toBe(isTold);
  });

  it('offers only taking out for somebody who is not in the month', async () => {
    people[0] = person('1', 'Asha Rao', { employedDays: 0, takes: [], inputs: typed });
    await open();
    expect(screen.getByText('Asha Rao is not in the payroll of January 2027')).toBeInTheDocument();
    expect(fields()).toEqual(['Unpaid days', 'Reason']);
    expect(screen.getByRole('button', { name: 'Take out Damage' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Add an earning or a deduction' })).not.toBeInTheDocument();
  });

  it('knows when the new payroll is switched off', async () => {
    api.get.mockRejectedValue(refusal(403, 'PAYROLL_OFF', 'Off'));
    render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><Page start="1" /></QueryClientProvider>);
    expect(await screen.findByText('Switched off')).toBeInTheDocument();
  });
});

describe('how far the month of a person is', () => {
  it('leaves somebody out with a reason, and takes them in again', async () => {
    people[0].state = 'OPEN';
    await open();
    press('Leave out of this run');
    const dialog = within(await screen.findByRole('dialog', { name: 'Leave out of this run' }));
    expect(dialog.getByText(/stays unpaid until another run pays it/)).toBeInTheDocument();
    fireEvent.click(dialog.getByRole('button', { name: 'Leave out' }));
    expect(dialog.getByLabelText('Reason')).toHaveAccessibleDescription('Write why.');
    fireEvent.change(dialog.getByLabelText('Reason'), { target: { value: 'Settles the leave first' } });
    fireEvent.click(dialog.getByRole('button', { name: 'Leave out' }));
    expect(await screen.findByText('Left out of the run of January 2027')).toBeInTheDocument();
    expect(sent(0)).toEqual({ employeeId: '1', month: '2027-01', kind: 'LEAVE_OUT', reason: 'Settles the leave first', key: expect.any(String) });
    expect(screen.queryByRole('button', { name: 'Leave out of this run' })).not.toBeInTheDocument();
    const { id } = ofKind('LEAVE_OUT')!;
    press('Take back');
    fireEvent.click(within(await screen.findByRole('dialog', { name: 'Take Asha Rao into this run again?' })).getByRole('button', { name: 'Take in' }));
    await waitFor(() => expect(api.delete).toHaveBeenCalledWith(`/payroll/inputs/${id}`));
    expect(await screen.findByRole('button', { name: 'Leave out of this run' })).toBeInTheDocument();
  });

  it('says nothing of a reason that is not told', async () => {
    people[0] = { ...people[0], state: 'OPEN', mayType: false, inputs: [input('x', 'LEAVE_OUT', { reason: null })] };
    await open();
    expect(screen.getByText('Left out of the run of January 2027')).toBeInTheDocument();
    expect(screen.queryByText(/Reason:/)).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Take back' })).not.toBeInTheDocument();
  });

  it('once it is approved only numbers are put right, also to 0, and money stays as it is', async () => {
    people[0] = { ...people[0], state: 'APPROVED', inputs: [input('d', 'UNPAID_DAYS', { number: '2' }), input('b', 'EARNING', { component: { id: 'bonus', name: 'Festival bonus' }, amount: '500.00' })] };
    await open();
    expect(screen.getByText('January 2027 is approved for Asha Rao.')).toBeInTheDocument();
    for (const name of ['Add an earning or a deduction', 'Leave out of this run', 'Take out Festival bonus']) expect(screen.queryByRole('button', { name })).not.toBeInTheDocument();
    type('Unpaid days', '0');
    type('Reason', 'Was here');
    press('Save');
    await isClosed();
    expect(sent(0)).toMatchObject({ kind: 'UNPAID_DAYS', number: '0', replaces: 'd' });
  });

  it('of somebody who has left names the leaver run', async () => {
    people[0] = { ...people[0], state: 'APPROVED', lastDay: '2027-01-15', inMonthlyRun: false };
    await open();
    expect(screen.getByText(/The next leaver run settles the difference\.$/)).toBeInTheDocument();
    expect(screen.queryByText(/later monthly run/)).not.toBeInTheDocument();
  });

  it('names no leaver run while a month of somebody who has left goes into a monthly run', async () => {
    people[0] = { ...people[0], state: 'NOT_PAID', lastDay: '2027-01-15', inMonthlyRun: true };
    await open();
    expect(screen.getByText('It is still open. A later run pays it.')).toBeInTheDocument();
    cleanup();
    people[0].state = 'APPROVED';
    await open();
    expect(screen.getByText(/A later monthly run of this person takes the difference/)).toBeInTheDocument();
    expect(screen.queryByText(/leaver run/)).not.toBeInTheDocument();
  });

  it('in the draft of a leaver run names this run, and no later one', async () => {
    runType = 'LEAVER';
    people[0] = { ...people[0], state: 'NOT_PAID', lastDay: '2027-01-15', inMonthlyRun: false };
    await open();
    expect(screen.getByText('It is still open, and this run pays it.')).toBeInTheDocument();
    cleanup();
    people[0].state = 'APPROVED';
    await open();
    expect(screen.getByText(/This run settles the difference\.$/)).toBeInTheDocument();
    expect(screen.queryByText(/next leaver run/)).not.toBeInTheDocument();
  });

  it('the Owner reads what no run takes back, and nothing that contradicts it', async () => {
    people[0] = { ...people[0], state: 'APPROVED', collectOutside: '600.00', lastDay: '2027-01-15', inMonthlyRun: false };
    await open();
    expect(screen.queryByText(/leaver run|later/)).not.toBeInTheDocument();
    expect(screen.getByText('₹600 too much was paid.')).toBeInTheDocument();
    expect(screen.getByText('No run takes it back: collect it outside payroll.')).toBeInTheDocument();
  });

  it('a month without a payslip can still be typed, and is only read while it is in review', async () => {
    people[0].state = 'NOT_PAID';
    await open();
    expect(screen.getByText('January 2027 is not paid yet for Asha Rao.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Add an earning or a deduction' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Leave out of this run' })).not.toBeInTheDocument();
    cleanup();
    people[0].state = 'IN_REVIEW';
    await open();
    expect(screen.getByText('The run with this month is in review, so nothing can be typed for it now.')).toBeInTheDocument();
    expect(screen.queryByRole('textbox')).not.toBeInTheDocument();
  });
});

describe('the change history', () => {
  it('has words for what was typed and taken out', () => {
    const change = (field: string, from: string | null, to: string | null) => ({ field, from, to });
    expect([actionText('PAY_INPUT_ADDED'), actionText('PAY_INPUT_TAKEN_OUT')]).toEqual(['Typed for a month', 'Taken out of a month']);
    expect(changeText(change('month', null, '2027-01'), 'PAY_INPUT_ADDED')).toBe('Month: January 2027');
    expect(changeText(change('month', '2027-01', null), 'PAY_INPUT_TAKEN_OUT')).toBe('Month: January 2027');
    expect(changeText(change('hours', '200', '208'), 'PAY_INPUT_ADDED')).toBe('Normal hours: 200 → 208');
    expect(changeText(change('freeDays', '2', null), 'PAY_INPUT_TAKEN_OUT')).toBe('Paid free days: 2');
    expect(['unpaidDays', 'extraHours', 'holidaysWorked'].map((field) => changeText(change(field, null, '1'), 'PAY_INPUT_ADDED'))).toEqual(['Unpaid days: 1', 'Extra hours: 1', 'Holidays worked: 1']);
    expect(changeText(change('reducedForUnpaid', 'true', 'false'), 'COMPONENT_CHANGED')).toBe('Reduced for unpaid days: Yes → No');
    expect(changeText(change('missedMonth', null, '2026-12'), 'PAY_INPUT_ADDED')).toBe('PF of: December 2026');
    expect(changeText(change('paidBy', null, 'COMPANY'), 'PAY_INPUT_ADDED')).toBe('Who pays the share of the employee: The company');
    expect(changeText(change('incomeTax', null, '500.00'), 'PAY_INPUT_ADDED')).toBe('Income tax: 500.00');
    // A month from which on something holds keeps its words.
    expect(changeText(change('month', null, '2027-01'), 'PAY_PF_SET')).toBe('From which month: January 2027');
  });
});
