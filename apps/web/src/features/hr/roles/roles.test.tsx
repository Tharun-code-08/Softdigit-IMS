import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { toast } from 'sonner';
import type { HrInvitation, HrRolePerson, HrRoles } from '@/hooks/use-hr-roles';
import { useAuthStore } from '@/store/authStore';
import { optionsOf } from '@/test/choose';
import { HrApp } from '../HrApp';

// The real hooks run against a fake API, so these tests see exactly what is sent. The door is tested in ../door.
const api = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn(), patch: vi.fn(), delete: vi.fn(), defaults: { headers: { common: {} } } }));
vi.mock('@/api/client', () => ({ api }));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn() }, Toaster: () => null }));

const person = (patch: Partial<HrRolePerson>): HrRolePerson => ({
  userId: 'u2', name: 'Meena', email: 'meena@x.test', role: 'SALES', active: true, isHr: false, seesSalaries: false, seesBankNumbers: false,
  salaryRule: 'ROLE', canBeHr: true, canSeeSalaries: false, problem: null, employee: { id: 'e2', name: 'Meena' }, ...patch,
});
const owner = person({ userId: 'u1', name: 'Asha Rao', role: 'OWNER', seesSalaries: true, seesBankNumbers: true, canBeHr: false, employee: null });
const hr = person({ userId: 'u3', name: 'Ravi', isHr: true, seesSalaries: true, seesBankNumbers: true, employee: null });
const problem = { code: 'HR_NEEDS_OWN_PASSWORD', message: 'From the server' };

const EVERYTHING = { changePeople: true, showCode: true, approvePhone: true, giveHr: true };
let access: unknown;
let roles: HrRoles;
let answers: Record<string, unknown>;
const ok = (data: unknown) => ({ data: { success: true, data, meta: {} } });
const refusal = (status: number, code: string, message: string) => ({ response: { status, data: { success: false, error: { code, message } } } });
const doorOpen = (can: object, applies = true) => ({ applies, state: 'OPEN', codeUntil: null, lockMinutes: 30, can, twoStep: null });

const signIn = (role: string, permissions: string[] = []) =>
  useAuthStore.setState({ initialized: true, accessToken: 'token', user: { id: 'u1', companyId: 'co-1', shopId: 's1', email: 'a@x.test', name: 'Someone', role, permissions } } as never);
const HR_RIGHTS = ['employee:read', 'employee:write', 'employee:private', 'payroll:read', 'payroll:manage'];

function open(path = '/hr/settings/roles') {
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter initialEntries={[path]}><Routes><Route path="/hr/*" element={<HrApp />} /></Routes></MemoryRouter>
    </QueryClientProvider>,
  );
}
const row = async (name: string) => within((await screen.findByText(name, { selector: 'p' })).closest('li')!);
const names = (inside: ReturnType<typeof within>) => inside.queryAllByRole('button').map((button: HTMLElement) => button.textContent);

beforeEach(() => {
  vi.clearAllMocks();
  signIn('OWNER');
  access = doorOpen(EVERYTHING);
  roles = { available: true, people: [owner, hr, person({})], roles: [{ name: 'ADMIN', rights: ['employee:write'] }, { name: 'ACCOUNTANT', rights: ['payroll:read', 'payroll:manage'] }, { name: 'SALES', rights: ['attendance:private'] }] };
  answers = {};
  api.get.mockImplementation(async (url: string) => {
    if (url === '/auth/hr-access') return ok(access);
    if (url === '/hr-roles') return ok(roles);
    if (url in answers) return ok(answers[url]);
    throw new Error(`no answer for ${url}`);
  });
  api.post.mockResolvedValue(ok({ ok: true }));
});

describe('who works for HR and who sees salaries', () => {
  it('says it for each person, with the steps that make sense', async () => {
    open();
    expect((await row('Asha Rao')).getByText('The Owner sees everything in HR.')).toBeInTheDocument();
    expect(names(await row('Asha Rao'))).toEqual([]);
    const ravi = await row('Ravi');
    expect(ravi.getByText('Works for HR')).toBeInTheDocument();
    expect(ravi.getByText('Sees salaries and bank numbers, because they work for HR.')).toBeInTheDocument();
    expect(ravi.getByText('No staff record is linked to this login')).toBeInTheDocument();
    // Whoever works for HR sees salaries, so only the role can be taken.
    expect(names(ravi)).toEqual(['Take the HR role away']);
    const meena = await row('Meena');
    expect(meena.getByText('Sees no salaries.')).toBeInTheDocument();
    expect(names(meena)).toEqual(['Give the HR role']);
    expect(meena.getByRole('link', { name: 'Meena' })).toHaveAttribute('href', '/hr/employees/e2');
    expect(screen.getAllByRole('link', { name: 'Roles', current: 'page' }).length).toBeGreaterThan(0);
  });

  it.each([
    ['a role that sees salaries', { role: 'ACCOUNTANT', seesSalaries: true, canSeeSalaries: true }, 'Sees salaries, because the role allows it.', ['Give the HR role', 'Stop seeing salaries']],
    ['a yes from the Owner', { role: 'ADMIN', seesSalaries: true, canSeeSalaries: true, salaryRule: 'YES' }, 'Sees salaries, because you allowed it.', ['Give the HR role', 'Stop seeing salaries']],
    ['a no from the Owner', { role: 'ACCOUNTANT', canSeeSalaries: true, salaryRule: 'NO' }, 'Sees no salaries, because you said no.', ['Give the HR role', 'Let them see salaries']],
    ['a supplier', { role: 'VENDOR', canBeHr: false }, 'Sees no salaries.', []],
  ] as [string, Partial<HrRolePerson>, string, string[]][])('%s', async (_, patch, text, buttons) => {
    roles.people = [person(patch)];
    open();
    const meena = await row('Meena');
    expect(meena.getByText(text)).toBeInTheDocument();
    expect(names(meena)).toEqual(buttons);
  });

  it.each([
    ['HR_NEEDS_OWN_PASSWORD', /choose their own password: sign out, press “Forgot password\?”/],
    ['HR_NEEDS_TWO_STEP', /turn on two-step verification in their account settings/],
    ['HR_NEEDS_NEW_TWO_STEP', /turn two-step verification off and on again/],
    ['HR_NEEDS_EMAIL', /needs an email address/],
    ['SOMETHING_NEW', /From the server/],
  ])('says what is missing, and offers nothing that would be refused: %s', async (code, text) => {
    roles.people = [person({ canSeeSalaries: true, problem: { ...problem, code } })];
    open();
    const meena = await row('Meena');
    expect(meena.getByText(text)).toBeInTheDocument();
    expect(names(meena)).toEqual([]);
  });

  it('can take away what somebody has, although something is missing or the login is paused', async () => {
    roles.people = [{ ...hr, problem, active: false }];
    open();
    const ravi = await row('Ravi');
    expect(ravi.getByText('HR does not open for them yet')).toBeInTheDocument();
    expect(ravi.getByText('Paused')).toBeInTheDocument();
    expect(names(ravi)).toEqual(['Take the HR role away']);
  });

  it.each([
    ['Give the HR role', person({}), 'Give Meena the HR role?', 'give', 'HR role given'],
    ['Take the HR role away', person({ isHr: true, seesSalaries: true }), 'Take the HR role from Meena?', 'take', 'HR role taken away'],
    ['Let them see salaries', person({ role: 'ADMIN', canSeeSalaries: true }), 'Let Meena see salaries?', 'salaries/allow', 'Salaries allowed'],
    ['Stop seeing salaries', person({ role: 'ADMIN', canSeeSalaries: true, seesSalaries: true }), 'Stop Meena from seeing salaries?', 'salaries/refuse', 'They see no salaries any more'],
  ])('asks before "%s", sends it and reads the list again', async (label, who, title, step, done) => {
    roles.people = [who];
    open();
    fireEvent.click((await row('Meena')).getByRole('button', { name: `${label}: Meena` }));
    const dialog = within(await screen.findByRole('dialog', { name: title }));
    expect(api.post).not.toHaveBeenCalled();
    fireEvent.click(dialog.getAllByRole('button').at(-1)!);
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith(done, expect.anything()));
    expect(api.post.mock.calls).toEqual([[`/hr-roles/u2/${step}`]]);
    await waitFor(() => expect(api.get.mock.calls.filter(([url]) => url === '/hr-roles')).toHaveLength(2));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it("shows the server's reason when it is refused, and keeps the window", async () => {
    api.post.mockRejectedValue(refusal(409, 'HR_NEEDS_TWO_STEP', 'This person has to turn on two-step verification first.'));
    open();
    fireEvent.click((await row('Meena')).getByRole('button', { name: /Give the HR role/ }));
    fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Give the HR role' }));
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith('This person has to turn on two-step verification first.', expect.anything()));
    expect(screen.getByRole('dialog')).toBeInTheDocument();
  });

  it.each([[true, 1], [false, 0]])('says that the Owner is told of changes to pay and bank details only where there is an HR role: %s', async (available, times) => {
    roles = { ...roles, available };
    open();
    await row('Ravi');
    expect(screen.queryAllByText(/somebody else changes the salary or bank details of staff, you are told/)).toHaveLength(times);
  });

  it('shows which roles give rights to staff or pay', async () => {
    open();
    const table = within(await screen.findByRole('table', { name: 'What each role can do in HR' }));
    const cells = (name: string) => within(table.getByRole('cell', { name }).closest('tr')!).getAllByLabelText(/Yes|No/).map((icon) => icon.getAttribute('aria-label'));
    expect(cells('Admin')).toEqual(['Yes', 'No', 'No', 'No', 'No']);
    expect(cells('Accountant')).toEqual(['No', 'No', 'Yes', 'Yes', 'No']);
    expect(cells('Sales')).toEqual(['No', 'No', 'No', 'No', 'Yes']);
  });

  it('while switched off shows only what can still be taken away, and is in the menu until then', async () => {
    access = doorOpen(EVERYTHING, false);
    roles = { ...roles, available: false };
    open('/hr/history');
    fireEvent.click((await screen.findAllByRole('link', { name: 'Roles' }))[0]);
    const ravi = await row('Ravi');
    expect(names(ravi)).toEqual(['Take the HR role away']);
    expect(screen.queryByText('Meena')).not.toBeInTheDocument();
    roles = { ...roles, people: [owner, person({ name: 'Ravi' })] };
    fireEvent.click(ravi.getByRole('button', { name: /Take the HR role away/ }));
    fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Take the HR role away' }));
    await waitFor(() => expect(screen.queryByRole('link', { name: 'Roles' })).not.toBeInTheDocument());
  });

  it.each([
    ['nobody has anything to take away', 'OWNER', true],
    ['the person is not the Owner', 'ADMIN', false],
  ])('while switched off is not in the menu when %s', async (_, role, isAsked) => {
    signIn(role, HR_RIGHTS);
    access = doorOpen({ ...EVERYTHING, giveHr: isAsked }, false);
    roles = { available: false, people: [owner, person({})], roles: [] };
    open('/hr/history');
    await waitFor(() => expect(api.get.mock.calls.some(([url]) => url === (isAsked ? '/hr-roles' : '/auth/hr-access'))).toBe(true));
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 20)); });
    expect(screen.queryByRole('link', { name: 'Roles' })).not.toBeInTheDocument();
    expect(api.get.mock.calls.some(([url]) => url === '/hr-roles')).toBe(isAsked);
  });

  it.each([
    ['works for HR', { isHr: true, seesSalaries: true }, 'HR does not open for them yet'],
    ['sees bank numbers by the role', { seesBankNumbers: true }, 'HR does not open for them yet'],
    ['sees check-in photos by the role', { role: 'PHOTOS' }, 'HR does not open for them yet'],
    ['sees nothing yet', {}, 'Not ready for HR or salaries yet'],
  ] as [string, Partial<HrRolePerson>, string][])('says what is missing for somebody who %s', async (_, patch, title) => {
    roles = { ...roles, people: [person({ ...patch, problem, employee: null })], roles: [{ name: 'PHOTOS', rights: ['attendance:private'] }] };
    open();
    const meena = await row('Meena');
    expect(meena.getByText(title)).toBeInTheDocument();
    expect(meena.queryByText('No staff record is linked to this login') !== null).toBe(Object.keys(patch).length > 0);
  });

  it.each([
    ['let somebody see what the role allows', { role: 'ACCOUNTANT', canSeeSalaries: true, salaryRule: 'NO' }, /Let them see salaries/, /What their role allows counts again: .* change it, and prepare payroll runs/],
    ['let somebody see them beside the role', { role: 'ADMIN', canSeeSalaries: true, salaryRule: 'NO' }, /Let them see salaries/, /^They can then see what everybody is paid, and every payroll run\.$/],
    ['take HR from somebody with a yes', { role: 'ADMIN', isHr: true, seesSalaries: true, salaryRule: 'YES' }, /Take the HR role away/, /They still see salaries, because you allowed it/],
    ['take HR from somebody who has nothing else here', { role: 'STAFF', isHr: true, seesSalaries: true }, /Take the HR role away/, /They work only for HR, so their login in this company ends too, unless they also use the phone app with it\.$/],
    ['take HR from anybody else', { isHr: true, seesSalaries: true }, /Take the HR role away/, /what that role allows\.$/],
  ] as [string, Partial<HrRolePerson>, RegExp, RegExp][])('says what really happens: %s', async (_, patch, button, text) => {
    roles.people = [person(patch)];
    open();
    fireEvent.click((await row('Meena')).getByRole('button', { name: button }));
    expect(within(await screen.findByRole('dialog')).getByText(text)).toBeInTheDocument();
  });

  it.each([
    ['in a company without the new payroll', [], 'Only you can approve a payroll run.'],
    ['while the Owner alone approves', [{ key: 'PAYROLL_APPROVAL', now: { value: 'OWNER' } }], 'Only you can approve a payroll run, unless you choose otherwise on Pay setup.'],
    ['when the settings did not load', undefined, 'Who can approve a payroll run did not load. Look on Pay setup first.'],
    ['where HR approves too', [{ key: 'PAYROLL_APPROVAL', now: { value: 'HR' } }], 'They can also approve a payroll run without the pay of anybody in HR.'],
  ] as [string, unknown[] | undefined, string][])('says who approves payroll before HR is given: %s', async (_, settings, sentence) => {
    if (settings) answers['/hr-settings'] = settings;
    open();
    fireEvent.click((await row('Meena')).getByRole('button', { name: /Give the HR role/ }));
    const text = within(await screen.findByRole('dialog')).getByText(/^They can then add and change staff/);
    await waitFor(() => expect(text.textContent!.endsWith(`They keep the role they have. ${sentence}`)).toBe(true));
  });

  it.each<[string, Partial<HrRolePerson>, string, string | undefined]>([
    ['a paid login', { role: 'SALES' }, 'Reactivate the login in Settings, under Users, before you give anything.', undefined],
    ['a staff login', { role: 'STAFF' }, 'Unblock the login on their staff record, under Login and phones, before you give anything.', '/hr/employees/e2?tab=login'],
    ['a staff login without a staff record', { role: 'STAFF', employee: null }, 'Unblock the login on their staff record, under Login and phones, before you give anything.', undefined],
  ])('says where a paused login is opened again: %s', async (_, patch, text, address) => {
    roles.people = [person({ ...patch, active: false })];
    open();
    const meena = await row('Meena');
    expect(screen.getByText('Paused').closest('li')).toHaveTextContent(text);
    expect(meena.queryByRole('link', { name: 'their staff record' })?.getAttribute('href')).toBe(address);
  });

  it('while switched off with nothing given says so', async () => {
    roles = { available: false, people: [owner, person({})], roles: [] };
    open();
    expect(await screen.findByText('The HR role is not switched on')).toBeInTheDocument();
  });

  it('is for the Owner alone: nothing is asked for anybody else', async () => {
    signIn('ADMIN');
    access = doorOpen({ ...EVERYTHING, giveHr: false });
    open();
    expect(await screen.findByText('This page is for the Owner')).toBeInTheDocument();
    expect(api.get).not.toHaveBeenCalledWith('/hr-roles');
    expect(screen.queryByRole('link', { name: 'Roles' })).not.toBeInTheDocument();
  });
});

describe('people who work only for HR', () => {
  const invitation: HrInvitation = { id: 'i1', email: 'kala@x.test', name: 'Kala', invitedAt: '2026-12-23T06:00:00Z', expiresAt: '2026-12-26T06:00:00Z', employee: { id: 'e7', name: 'Kala Devi' } };
  const card = async () => within(await screen.findByTestId('hr-invitations'));
  const openDialog = async () => {
    open();
    fireEvent.click((await card()).getByRole('button', { name: 'Invite somebody' }));
    return within(await screen.findByRole('dialog', { name: 'Invite somebody to work for HR' }));
  };
  const send = (dialog: ReturnType<typeof within>) => fireEvent.click(dialog.getByRole('button', { name: 'Send the invitation' }));

  beforeEach(() => {
    roles.invitations = [];
    api.post.mockResolvedValue(ok({ id: 'i2', email: 'kala@x.test', expiresAt: '2026-12-27T06:00:00Z' }));
  });

  it('are named as such, and an older server without invitations offers none', async () => {
    roles = { ...roles, people: [person({ role: 'STAFF', isHr: true, seesSalaries: true })], invitations: undefined };
    open();
    expect((await row('Meena')).getByText('Staff login · meena@x.test')).toBeInTheDocument();
    expect(screen.queryByTestId('hr-invitations')).not.toBeInTheDocument();
  });

  it('lists the open invitations, until when they are open and whose record it is', async () => {
    roles.invitations = [invitation, { ...invitation, id: 'i2', email: 'new@x.test', name: null, employee: null }];
    open();
    const lines = (await card()).getAllByRole('listitem').map((line) => line.textContent);
    expect(lines[0]).toMatch(/^Kalakala@x\.test · Open until 26 Dec 2026.*Staff record: Kala Devi/);
    expect(lines[1]).toMatch(/^new@x\.testOpen until 26 Dec 2026.*Not in the staff list/);
  });

  it('cancels one after asking', async () => {
    roles.invitations = [invitation];
    api.delete.mockImplementation(async () => { roles = { ...roles, invitations: [] }; return ok({ ok: true }); });
    open();
    fireEvent.click((await card()).getByRole('button', { name: 'Cancel the invitation: kala@x.test' }));
    const dialog = within(await screen.findByRole('dialog', { name: 'Cancel the invitation of Kala?' }));
    expect(api.delete).not.toHaveBeenCalled();
    fireEvent.click(dialog.getByRole('button', { name: 'Cancel the invitation' }));
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith('Invitation cancelled', expect.anything()));
    expect(api.delete.mock.calls).toEqual([['/hr-roles/invitations/i1']]);
    await waitFor(() => expect(screen.queryByText('Kala')).not.toBeInTheDocument());
  });

  it('never sends an invitation without an answer about the staff record', async () => {
    const dialog = await openDialog();
    fireEvent.change(dialog.getByLabelText('Email'), { target: { value: 'kala@x.test' } });
    send(dialog);
    expect(await dialog.findByText('Say whether they are in the staff list')).toBeInTheDocument();
    fireEvent.click(dialog.getByRole('radio', { name: /^They are in the staff list/ }));
    send(dialog);
    expect(await dialog.findByText('Choose their staff record')).toBeInTheDocument();
    expect(api.post).not.toHaveBeenCalled();
    fireEvent.click(dialog.getByRole('radio', { name: 'Not in the staff list' }));
    send(dialog);
    await waitFor(() => expect(api.post.mock.calls).toEqual([['/hr-roles/invitations', { email: 'kala@x.test', name: undefined, employeeId: null }]]));
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith(expect.stringMatching(/^Invitation sent to kala@x\.test\. It is open until 27 Dec 2026/), expect.anything()));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('sends the chosen staff record', async () => {
    answers['/employees'] = [{ id: 'e7', name: 'Kala Devi', employeeCode: 'EMP-7', isActive: true }];
    const dialog = await openDialog();
    fireEvent.change(dialog.getByLabelText('Email'), { target: { value: ' kala@x.test ' } });
    fireEvent.change(dialog.getByLabelText('Name'), { target: { value: 'Kala' } });
    fireEvent.click(dialog.getByRole('radio', { name: /^They are in the staff list/ }));
    fireEvent.click(dialog.getByLabelText('Which staff record is theirs?'));
    fireEvent.click(await screen.findByRole('option', { name: 'Kala Devi · EMP-7' }));
    send(dialog);
    await waitFor(() => expect(api.post.mock.calls).toEqual([['/hr-roles/invitations', { email: 'kala@x.test', name: 'Kala', employeeId: 'e7' }]]));
  });

  it('asks for an email address before it sends anything', async () => {
    const dialog = await openDialog();
    fireEvent.change(dialog.getByLabelText('Email'), { target: { value: 'kala' } });
    fireEvent.click(dialog.getByRole('radio', { name: 'Not in the staff list' }));
    send(dialog);
    expect(await dialog.findByText('Type their email address')).toBeInTheDocument();
    expect(api.post).not.toHaveBeenCalled();
  });

  it.each([
    ['ALREADY_MEMBER', 409, 'This person already has a login in your company. Close this window and give them the HR role in the list of people.'],
    ['HR_NOT_AVAILABLE', 403, 'From the server'],
    ['SERVICE_UNAVAILABLE', 503, 'From the server'],
  ])('says in plain words why it was refused, and keeps what was typed: %s', async (code, status, text) => {
    api.post.mockRejectedValue(refusal(status, code, 'From the server'));
    const dialog = await openDialog();
    fireEvent.change(dialog.getByLabelText('Email'), { target: { value: 'kala@x.test' } });
    fireEvent.click(dialog.getByRole('radio', { name: 'Not in the staff list' }));
    send(dialog);
    expect(await dialog.findByText(text)).toBeInTheDocument();
    expect(dialog.getByLabelText('Email')).toHaveValue('kala@x.test');
  });

  describe('when the email already has a login here', () => {
    const inviteKala = async () => {
      const dialog = await openDialog();
      fireEvent.change(dialog.getByLabelText('Email'), { target: { value: 'Kala@x.test' } });
      fireEvent.click(dialog.getByRole('radio', { name: 'Not in the staff list' }));
      send(dialog);
      return dialog;
    };
    const kala = (patch: Partial<HrRolePerson>) => person({ name: 'Kala', email: 'kala@x.test', ...patch });

    it.each<[string, Partial<HrRolePerson>, string | RegExp]>([
      ['works for HR', { isHr: true, seesSalaries: true }, 'They already work for HR here.'],
      ['is an Owner', { role: 'OWNER', canBeHr: false }, 'This is the login of an Owner, who sees everything in HR already.'],
      ['is a supplier', { role: 'VENDOR', canBeHr: false }, 'Somebody with the role Vendor / supplier cannot work for HR.'],
      ['can get the role', {}, /give them the HR role in the list of people\.$/],
    ])('says what is so for a person who %s', async (_, patch, text) => {
      roles.people = [owner, kala(patch)];
      api.post.mockRejectedValue(refusal(409, 'ALREADY_MEMBER', 'From the server'));
      expect(await (await inviteKala()).findByText(text)).toBeInTheDocument();
    });

    it('goes by the newest list, when the person joined after the page was opened', async () => {
      api.post.mockImplementation(async () => { roles = { ...roles, people: [owner, kala({ isHr: true })] }; throw refusal(409, 'ALREADY_MEMBER', 'From the server'); });
      expect(await (await inviteKala()).findByText('They already work for HR here.')).toBeInTheDocument();
    });
  });

  it('while switched off an open invitation can still be cancelled, but nobody is invited', async () => {
    access = doorOpen(EVERYTHING, false);
    roles = { available: false, people: [owner], roles: [], invitations: [invitation] };
    open();
    expect((await card()).getByRole('button', { name: 'Cancel the invitation: kala@x.test' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Invite somebody' })).not.toBeInTheDocument();
    expect((await screen.findAllByRole('link', { name: 'Roles' })).length).toBeGreaterThan(0);
  });

  it('the history names the email of an invitation, and the person who joined', async () => {
    const line = (id: string, action: string, field: string, to: string) => ({ id, at: '2026-12-23T08:00:00Z', action, by: 'Someone', employee: null, runId: null, changes: [{ field, from: null, to }], reason: null });
    answers['/hr-history'] = [line('h1', 'HR_INVITED', 'email', 'kala@x.test'), line('h2', 'HR_INVITATION_CANCELLED', 'email', 'new@x.test'), line('h3', 'HR_JOINED', 'userId', 'Kala')];
    open('/hr/history');
    expect(await screen.findByText('Invited to work for HR')).toBeInTheDocument();
    for (const text of ['Email: kala@x.test', 'Invitation to work for HR cancelled', 'Email: new@x.test', 'Joined to work for HR', 'Person: Kala']) expect(screen.getByText(text)).toBeInTheDocument();
  });
});

describe('what somebody may do', () => {
  const asha = { id: 'e1', employeeCode: 'EMP-1', name: 'Asha Rao', status: 'ACTIVE', isActive: true, employmentType: 'FULL_TIME', user: { id: 'u9', name: 'Asha Rao', email: null } };
  const login = { employeeId: 'e1', name: 'Asha Rao', phone: '9800000001', state: 'JOINED', problems: [], working: true, numberChanged: false, numberProven: true, joinedAt: '2026-12-20T06:00:00Z' };
  beforeEach(() => {
    answers = {
      '/employees': [asha], '/employees/summary': { working: 1, onNotice: 0 }, '/employees/departments': [], '/employees/e1': asha, '/employees/shops': [],
      '/staff-logins/available': { available: true }, '/staff-logins': [login], '/staff-logins/e1': login,
      '/staff-logins/e1/phones': [{ id: 'p1', name: 'Pixel 9', state: 'WAITING', firstSeenAt: '2026-12-22T06:00:00Z', lastSeenAt: '2026-12-23T06:00:00Z' }],
      '/payroll/components': [], '/payroll/employees/e1/structure': [], '/hr-history': [],
    };
  });
  const admin = { changePeople: false, showCode: false, approvePhone: false, giveHr: false };

  it('an Admin looks at people and invites them, but does not change them', async () => {
    signIn('ADMIN');
    access = doorOpen(admin, false);
    open('/hr/employees');
    expect(await screen.findByRole('button', { name: 'Invite to the app' })).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByRole('link', { name: 'Add employee' })).not.toBeInTheDocument());
    // No door for them, so nothing to lock.
    expect(screen.queryByRole('button', { name: 'Lock HR now' })).not.toBeInTheDocument();
  });

  it('an Admin finds no edit and no archive on a person, and no reset of the login', async () => {
    signIn('ADMIN');
    access = doorOpen(admin, false);
    open('/hr/employees/e1?tab=login');
    const panel = within(await screen.findByTestId('login-panel'));
    await waitFor(() => expect(names(panel)).toEqual(['Block']));
    expect(await screen.findByText('The Owner or HR approves a new phone.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^Approve/ })).not.toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Edit' })).not.toBeInTheDocument();
    fireEvent.mouseDown(screen.getByRole('tab', { name: 'Overview' }), { button: 0 });
    expect(await screen.findByText('Personal details')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Archive this record' })).not.toBeInTheDocument();
  });

  it.each(['/hr/employees/new', '/hr/employees/e1/edit'])('an Admin is told why there is no form at %s', async (path) => {
    signIn('ADMIN');
    access = doorOpen(admin, false);
    open(path);
    expect(await screen.findByText('Only the Owner and HR can change staff records.')).toBeInTheDocument();
    expect(screen.queryByLabelText('Full name')).not.toBeInTheDocument();
  });

  it('HR shows a one-time code and approves a phone', async () => {
    signIn('SALES', HR_RIGHTS);
    access = doorOpen({ ...EVERYTHING, giveHr: false });
    open('/hr/employees/e1?tab=login');
    expect(await screen.findByRole('button', { name: 'Show a one-time code' })).toBeInTheDocument();
    expect(await screen.findByRole('button', { name: 'Approve “Pixel 9”' })).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Roles' })).not.toBeInTheDocument();
  });

  it('HR leaves the phone on their own record to the Owner', async () => {
    signIn('SALES', HR_RIGHTS);
    access = doorOpen({ ...EVERYTHING, giveHr: false });
    answers['/employees/e1'] = { ...asha, user: { ...asha.user, id: 'u1' } };
    open('/hr/employees/e1?tab=login');
    expect(await screen.findByText('The Owner approves this phone.')).toBeInTheDocument();
    expect(screen.getByText('Waiting')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^Approve/ })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: /^Sign out “Pixel 9”/ })).toBeInTheDocument();
  });

  it('HR finds no way into their own login', async () => {
    signIn('SALES', HR_RIGHTS);
    access = doorOpen({ ...EVERYTHING, giveHr: false });
    answers['/employees/e1'] = { ...asha, user: { ...asha.user, id: 'u1' } };
    open('/hr/employees/e1?tab=login');
    const panel = within(await screen.findByTestId('login-panel'));
    expect(await panel.findByText(/This is your own login/)).toBeInTheDocument();
    expect(names(panel)).toEqual(['Block']);
  });

  it.each([
    ['by its login', { user: { ...asha.user, id: 'u1' } }, {}],
    ['because the Owner named it in the invitation', { user: null }, { ownEmployeeId: 'e1' }],
  ])('HR is told that their own record is for the Owner, known %s', async (_, link, named) => {
    signIn('SALES', HR_RIGHTS);
    access = { ...doorOpen({ ...EVERYTHING, giveHr: false }), ...named };
    answers['/employees/e1'] = { ...asha, ...link };
    open('/hr/employees/e1');
    expect(await screen.findByText(/This is your own record/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Archive this record' })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('link', { name: 'Pay' }));
    expect(await screen.findByText('These are your own pay lines. Only the Owner can change them.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Set pay line' })).not.toBeInTheDocument();
  });

  it.each([
    ['only where the server refuses it too', [], 'job, pay'],
    ['not without the settings of HR', null, 'pay'],
  ])('the note on the own record names the job: %s', async (_, settings, named) => {
    signIn('SALES', HR_RIGHTS);
    access = { ...doorOpen({ ...EVERYTHING, giveHr: false }), ownEmployeeId: 'e1' };
    answers['/employees/e1'] = { ...asha, user: null };
    if (settings) answers['/hr-settings'] = settings;
    open('/hr/employees/e1');
    expect(await screen.findByText(`This is your own record. Only the Owner can change your ${named}, bank details, ID numbers, dates, status and login.`)).toBeInTheDocument();
  });

  it('the form of the own record has no field for the ID numbers, which the server refuses', async () => {
    signIn('SALES', HR_RIGHTS);
    access = { ...doorOpen({ ...EVERYTHING, giveHr: false }), ownEmployeeId: 'e1' };
    answers['/employees/e1'] = { ...asha, user: null, version: 1, panNumber: null };
    answers['/hr-settings'] = [];
    open('/hr/employees/e1/edit');
    expect(await screen.findByLabelText('Emergency contact')).toBeInTheDocument();
    expect(await screen.findByLabelText('Gender')).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'ID numbers' })).not.toBeInTheDocument();
  });

  it('the kind "HR role and salaries" is in the history of a company with an HR role, and names the person', async () => {
    answers['/hr-history'] = [
      { id: 'h1', at: '2026-12-23T08:00:00Z', action: 'HR_GIVEN', by: 'Someone', employee: null, runId: null, changes: [{ field: 'userId', from: null, to: 'Meena' }], reason: null },
      { id: 'h2', at: '2026-12-23T07:00:00Z', action: 'SALARIES_REFUSED', by: 'Someone', employee: null, runId: null, changes: [{ field: 'userId', from: null, to: 'Ravi' }], reason: null },
    ];
    open('/hr/history');
    expect(await screen.findByText('HR role given')).toBeInTheDocument();
    expect(screen.getByText('Person: Meena')).toBeInTheDocument();
    expect(screen.getByText('Not allowed to see salaries')).toBeInTheDocument();
    expect(optionsOf(screen.getByLabelText('Kind of change'))).toContain('HR role and salaries');
  });

  it('is there too while somebody still has the HR role, although it is switched off', async () => {
    access = doorOpen(EVERYTHING, false);
    open('/hr/history');
    await screen.findAllByRole('link', { name: 'Roles' });
    expect(optionsOf(screen.getByLabelText('Kind of change'))).toContain('HR role and salaries');
  });

  it('the history of any other company has no such kind', async () => {
    access = doorOpen(EVERYTHING, false);
    roles = { available: false, people: [owner, person({})], roles: [] };
    open('/hr/history');
    expect(await screen.findByText('No changes found')).toBeInTheDocument();
    expect(optionsOf(screen.getByLabelText('Kind of change'))).not.toContain('HR role and salaries');
  });
});
