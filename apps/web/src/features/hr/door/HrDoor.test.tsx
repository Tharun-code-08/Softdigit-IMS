import { StrictMode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { AxiosAdapter } from 'axios';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { toast } from 'sonner';
import { api } from '@/api/client';
import { getDocumentTitlePageOverride } from '@/lib/document-title-override';
import type { HrAccess, HrTwoStep } from '@/lib/hr-door';
import { useAuthStore } from '@/store/authStore';
import { asha as cashier, monthRow } from '../attendance/attendance-fixtures';
import { HrApp } from '../HrApp';

// The real client runs against a fake server, so the way from a refusal to the lock and back is the real one.
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn() }, Toaster: () => null }));

type Refusal = { status: number; code: string; message?: string; details?: unknown };
class Refused extends Error {
  constructor(readonly refusal: Refusal) { super(refusal.code); }
}
const refuse = (status: number, code: string, message = `Refused: ${code}`, details?: unknown): never => { throw new Refused({ status, code, message, details }); };

const twoStep: HrTwoStep = { enabled: true, method: 'totp', mobile: false, app: true, phone: null, channels: { sms: true, whatsapp: false }, testCode: null };
const both: HrTwoStep = { ...twoStep, mobile: true, phone: '+91••••••3210' };
const ravi = { id: 'e2', employeeCode: 'EMP-2', name: 'Ravi', status: 'ACTIVE', isActive: true, employmentType: 'FULL_TIME' };
const asha = { id: 'e1', employeeCode: 'EMP-1', name: 'Asha Rao', status: 'ACTIVE', isActive: true, employmentType: 'FULL_TIME', bankAccountNumber: '•••• 7890' };
const run = {
  id: 'r1', periodYear: 2027, periodMonth: 1, status: 'REVIEW', netTotal: '100.00', grossTotal: '100.00', deductionsTotal: '0.00', employeeCount: 1,
  reviewedAt: '2027-01-05T09:00:00.000Z', actions: ['approve', 'return'],
  payslips: [{ id: 'p1', employeeId: 'e1', gross: '100.00', deductions: '0.00', net: '100.00', employee: asha, lines: [] }],
};

/** The door of the server. */
let door: HrAccess;
let accessAnswer: () => unknown;
let sent: { line: string; body: unknown; idle: number }[];
let routes: Record<string, (body: any) => unknown>;
const HR = /^\/(attendance|employees|hr-|payroll|roster|shifts|staff-logins)/;
const lines = (start: string) => sent.map(({ line }) => line).filter((line) => line.startsWith(start));

const server: AxiosAdapter = async (config) => {
  const line = `${config.method?.toUpperCase()} ${config.url}`;
  const body = config.data ? JSON.parse(String(config.data)) : undefined;
  sent.push({ line, body, idle: Number(config.headers.get('x-idle-ms')) });
  try {
    if (HR.test(config.url!) && door.applies && door.state !== 'OPEN') refuse(403, door.state === 'LOCKED' ? 'HR_LOCKED' : `HR_${door.state}`);
    if (!routes[line]) refuse(404, 'NOT_FOUND', line);
    return { data: { success: true, data: await routes[line](body), meta: {} }, status: 200, statusText: 'OK', headers: {}, config };
  } catch (error) {
    if (!(error instanceof Refused)) throw error;
    const { status, ...rest } = error.refusal;
    throw Object.assign(new Error(rest.code), { isAxiosError: true, config, response: { status, data: { success: false, error: rest }, headers: {}, config } });
  }
};
const openDoor = () => {
  door = { ...door, state: 'OPEN', codeUntil: new Date(Date.now() + 300_000).toISOString() };
  return { state: 'OPEN', openUntil: null, codeUntil: door.codeUntil };
};
const lockDoor = () => { door = { ...door, state: 'LOCKED', codeUntil: null }; return { ok: true }; };

const signIn = (role = 'OWNER', permissions: string[] = []) =>
  useAuthStore.setState({ initialized: true, accessToken: 'token', user: { id: 'u1', companyId: 'co-1', shopId: 's1', email: 'a@x.test', name: 'Someone', role, permissions, workspaces: [{ companyId: 'co-1', companyName: 'Rao Stores', role, active: true }] } } as never);
const Address = () => <output data-testid="address">{useLocation().pathname}</output>;
let client: QueryClient;

function openPage(path: string, wrapper?: typeof StrictMode) {
  client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: 30_000 } } });
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[path]}>
        <Routes><Route path="/hr/*" element={<HrApp />} /><Route path="*" element={<h1>Outside HR</h1>} /></Routes>
        <Address />
      </MemoryRouter>
    </QueryClientProvider>,
    { wrapper },
  );
}
/** The clock and the minute of the page stand still until a test moves them; the person has just touched the page. */
const stopClock = (now?: Date) => {
  vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'Date'], now });
  fireEvent.keyDown(document.body, { key: 'a' });
};
const minutes = (count: number) => act(async () => { await vi.advanceTimersByTimeAsync(count * 60_000); });
const otherTab = (newValue: string) => act(() => { window.dispatchEvent(new StorageEvent('storage', { key: 'hr-door', newValue })); });
const lockScreen = () => screen.findByRole('dialog', { name: 'HR is locked' });
const isLocked = () => screen.queryByRole('dialog', { name: 'HR is locked' }) !== null;
/** Typed the way the page does it, and sent with Enter. */
async function typeCode(code = '123456') {
  const box = await screen.findByLabelText('6-digit code');
  fireEvent.change(box, { target: { value: code } });
  fireEvent.submit(box.closest('form')!);
}
const cachedHrData = () => client.getQueryCache().findAll().filter(({ queryKey, state }) => ['attendance', 'employees', 'employee-edit', 'payroll', 'hr-history', 'staff-logins'].includes(String(queryKey[0])) && queryKey[1] !== 'available' && state.data !== undefined);

const adapter = api.defaults.adapter;
beforeEach(() => {
  vi.clearAllMocks();
  localStorage.clear();
  signIn();
  api.defaults.headers.common.Authorization = 'Bearer token';
  api.defaults.adapter = server;
  sent = [];
  door = { applies: true, state: 'OPEN', codeUntil: null, lockMinutes: 30, can: { changePeople: true, showCode: true, approvePhone: true, giveHr: true }, twoStep };
  accessAnswer = () => door;
  routes = {
    'GET /auth/hr-access': () => accessAnswer(),
    'POST /auth/hr-access/confirm': openDoor,
    'POST /auth/hr-access/lock': lockDoor,
    'GET /employees': () => [asha],
    'GET /employees/summary': () => ({ working: 1, onNotice: 0 }),
    'GET /employees/departments': () => [],
    'GET /employees/e1': () => asha,
    'PATCH /employees/e1': (body) => ({ ...asha, ...body, sameNameAs: [] }),
    'GET /staff-logins/available': () => ({ available: false }),
    'GET /staff-logins/e1': () => ({ employeeId: 'e1', state: 'NOT_INVITED', problems: [] }),
    'GET /hr-setup/available': () => ({ available: true }),
    'GET /payroll/runs': () => [run],
    'GET /payroll/runs/r1': () => run,
    'GET /shops': () => [],
  };
});
afterEach(() => {
  vi.useRealTimers();
  api.defaults.adapter = adapter;
  delete api.defaults.headers.common.Authorization;
});

describe('the own record', () => {
  it('is known too when the page was refused before the server said how the door stands', async () => {
    signIn('SALES', ['employee:read', 'employee:write']);
    door = { ...door, state: 'LOCKED', ownEmployeeId: 'e1', can: { ...door.can!, giveHr: false } };
    const locked = door;
    let answer = () => {};
    const first = new Promise<void>((resolve) => { answer = resolve; });
    // The lock asks once more for the ways to a code. That answer is still on its way when the door opens.
    accessAnswer = () => (lines('GET /auth/hr-access').length === 1 ? first.then(() => locked) : new Promise(() => {}));
    openPage('/hr/employees/e1');
    await lockScreen();
    await act(async () => answer());
    await typeCode();
    expect(await screen.findByText(/This is your own record/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Archive this record' })).not.toBeInTheDocument();
  });
});

describe('where the door does not apply', () => {
  it.each([
    // The company may get an HR role while the page is open, so it is asked again now and then.
    ['the company has no HR role', () => ({ ...door, applies: false, twoStep: null }), 7],
    ['the server does not know the address yet', () => refuse(404, 'NOT_FOUND'), 1],
  ])('nothing changes when %s', async (_, answer, questions) => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'Date'] });
    accessAnswer = answer;
    openPage('/hr/employees');
    expect(await screen.findByText('Asha Rao')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Add employee' })).toBeInTheDocument();
    expect(await screen.findByRole('link', { name: 'Shifts and roster' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Lock HR now' })).not.toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Roles' })).not.toBeInTheDocument();
    await act(async () => { await vi.advanceTimersByTimeAsync(60 * 60_000); });
    fireEvent.focus(window);
    expect(screen.getByText('Asha Rao')).toBeInTheDocument();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(lines('GET /auth/hr-access')).toHaveLength(questions);
    expect(lines('GET /employees/summary')).toHaveLength(1);
  });

  it('locks a page that was open when the company got its HR role', async () => {
    const now = door;
    door = { ...door, applies: false, twoStep: null };
    stopClock();
    openPage('/hr/employees');
    await screen.findByText('Asha Rao');
    await minutes(5);
    door = { ...now, state: 'LOCKED' };
    await minutes(5);
    await lockScreen();
    expect(screen.queryByText('Asha Rao')).not.toBeInTheDocument();
  });

  it('without an answer, a page nobody uses for 30 minutes is loaded again, so that the server can close it', async () => {
    stopClock();
    accessAnswer = () => refuse(502, 'BAD_GATEWAY');
    openPage('/hr/payroll/runs/2027-01');
    await screen.findByText('Asha Rao');
    await minutes(29);
    expect(lines('GET /payroll/runs/r1')).toHaveLength(1);
    await minutes(2);
    await waitFor(() => expect(lines('GET /payroll/runs/r1')).toHaveLength(2));
    // It is open to this person, so nothing happens; and it is not loaded each minute.
    expect(screen.getByText('Asha Rao')).toBeInTheDocument();
    await minutes(20);
    expect(lines('GET /payroll/runs/r1')).toHaveLength(2);
    lockDoor();
    await minutes(12);
    await lockScreen();
    expect(screen.queryByText('Asha Rao')).not.toBeInTheDocument();
  });

  it('a first question that got no answer is asked again, and the door is not forgotten', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'Date'] });
    accessAnswer = () => { throw new Error('Network Error'); };
    openPage('/hr/employees');
    expect(await screen.findByText('Asha Rao')).toBeInTheDocument();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    accessAnswer = () => refuse(502, 'BAD_GATEWAY');
    await act(async () => { await vi.advanceTimersByTimeAsync(60_000); });
    expect(screen.queryByRole('button', { name: 'Lock HR now' })).not.toBeInTheDocument();
    accessAnswer = () => door;
    await act(async () => { await vi.advanceTimersByTimeAsync(60_000); });
    expect(await screen.findByRole('button', { name: 'Lock HR now' })).toBeInTheDocument();
    expect(screen.getByText('Asha Rao')).toBeInTheDocument();
  });

  it('the page does not wait for the answer', async () => {
    accessAnswer = () => new Promise(() => {});
    openPage('/hr/employees');
    expect(await screen.findByText('Asha Rao')).toBeInTheDocument();
  });

  it('the page loads in development too, where React opens each page two times', async () => {
    accessAnswer = () => new Promise(() => {});
    openPage('/hr/employees', StrictMode);
    expect(await screen.findByText('Asha Rao')).toBeInTheDocument();
  });

  it('what HR loaded stays in memory for the way back', async () => {
    door = { ...door, applies: false, twoStep: null };
    const { unmount } = openPage('/hr/employees');
    await screen.findByText('Asha Rao');
    unmount();
    expect(cachedHrData().length).toBeGreaterThan(0);
  });

  it('what HR loaded is forgotten when somebody leaves before the answer', async () => {
    accessAnswer = () => new Promise(() => {});
    const { unmount } = openPage('/hr/employees');
    await screen.findByText('Asha Rao');
    unmount();
    expect(cachedHrData()).toEqual([]);
  });
});

describe('HR that is locked', () => {
  beforeEach(() => { lockDoor(); });

  it('opens the page that was asked for after the code', async () => {
    openPage('/hr/employees/e1');
    expect(within(await lockScreen()).getByText(/after 30 minutes without use/)).toBeInTheDocument();
    expect(await screen.findByLabelText('6-digit code')).toHaveFocus();
    expect(screen.queryByText('Asha Rao')).not.toBeInTheDocument();
    await typeCode();
    expect(await screen.findByRole('heading', { level: 1, name: 'Asha Rao' })).toBeInTheDocument();
    expect(sent.find(({ line }) => line === 'POST /auth/hr-access/confirm')?.body).toEqual({ code: '123456', method: 'totp' });
    expect(isLocked()).toBe(false);
    expect(screen.getByTestId('address')).toHaveTextContent('/hr/employees/e1');
    await waitFor(() => expect(document.getElementById('hr-page')).toHaveFocus());
    // Locked is not switched off.
    expect(await screen.findByRole('link', { name: 'Shifts and roster' })).toBeInTheDocument();
  });

  it('is one screen, however many requests were refused', async () => {
    openPage('/hr/employees');
    await lockScreen();
    await waitFor(() => expect(lines('GET /employees').length).toBeGreaterThan(1));
    expect(screen.getAllByRole('dialog')).toHaveLength(1);
    expect(toast.error).not.toHaveBeenCalled();
  });

  it('cannot be closed, but left: there is a way to the other apps and to sign out', async () => {
    openPage('/hr/employees');
    const lock = await lockScreen();
    fireEvent.keyDown(lock, { key: 'Escape' });
    expect(isLocked()).toBe(true);
    expect(within(lock).getByRole('button', { name: 'Sign out' })).toBeInTheDocument();
    fireEvent.click(within(lock).getByRole('link', { name: 'All apps' }));
    expect(await screen.findByRole('heading', { name: 'Outside HR' })).toBeVisible();
    expect(isLocked()).toBe(false);
  });

  it('leads somebody who works only for HR to their account, as they have no other app', async () => {
    signIn('STAFF', ['employee:read', 'employee:write', 'payroll:read']);
    useAuthStore.setState(({ user }) => ({ user: user && { ...user, isHr: true } }));
    openPage('/hr/employees');
    const lock = within(await lockScreen());
    expect(lock.queryByRole('link', { name: 'All apps' })).not.toBeInTheDocument();
    expect(lock.getByRole('link', { name: 'My profile' })).toHaveAttribute('href', '/settings');
  });

  it('shows how many tries are left after a wrong code, and empties the field', async () => {
    routes['POST /auth/hr-access/confirm'] = () => refuse(400, 'CODE_WRONG', 'Invalid authenticator code. 4 tries left before your login is locked for a while.');
    openPage('/hr/employees');
    await lockScreen();
    await typeCode();
    expect(await screen.findByText(/4 tries left before your login is locked/)).toBeInTheDocument();
    expect(screen.getByLabelText('6-digit code')).toHaveValue('');
    expect(screen.getByLabelText('6-digit code')).toHaveFocus();
    expect(isLocked()).toBe(true);
  });

  it('sends nothing before six digits are typed', async () => {
    openPage('/hr/employees');
    await lockScreen();
    await typeCode('12a34');
    expect(screen.getByLabelText('6-digit code')).toHaveValue('1234');
    expect(screen.getByRole('button', { name: 'Open HR' })).toBeDisabled();
    expect(lines('POST')).toEqual([]);
  });

  it('says until when the login is locked after too many wrong codes, and asks again then', async () => {
    routes['POST /auth/hr-access/confirm'] = () => refuse(400, 'LOGIN_LOCKED', 'Too many wrong codes.', { retryAfterSeconds: 900 });
    openPage('/hr/employees');
    await screen.findByLabelText('6-digit code');
    vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'], now: new Date(2027, 0, 5, 10, 0), shouldAdvanceTime: true });
    await typeCode();
    expect(await screen.findByText('Your login is locked for a while')).toBeInTheDocument();
    expect(screen.getByText(/Try again after 10:15/)).toBeInTheDocument();
    expect(screen.queryByLabelText('6-digit code')).not.toBeInTheDocument();
    await act(async () => { await vi.advanceTimersByTimeAsync(901_000); });
    expect(screen.getByLabelText('6-digit code')).toBeInTheDocument();
  });

  it('sends a code to the mobile when asked to, and lets the person choose the other way', async () => {
    door = { ...door, twoStep: { ...both, method: 'sms' } };
    routes['POST /auth/hr-access/code'] = ({ channel }) => ({ phone: '+91••••••3210', channel, testCode: null });
    openPage('/hr/employees');
    await lockScreen();
    expect(await screen.findByText('We send a 6-digit code to +91••••••3210.')).toBeInTheDocument();
    expect(screen.queryByLabelText('6-digit code')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Send the code' }));
    expect(await screen.findByText('We sent a 6-digit code by text message to +91••••••3210.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Send a new code in 60 s' })).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: 'Use the authenticator app' }));
    expect(screen.getByText(/Open your authenticator app/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Get the code on my mobile' }));
    await typeCode('654321');
    expect(await screen.findByText('Asha Rao')).toBeInTheDocument();
    expect(sent.filter(({ line }) => line.startsWith('POST')).map(({ body }) => body)).toEqual([{ channel: 'sms' }, { code: '654321', method: 'sms' }]);
  });

  it.each([
    ['the wait between two codes', 'CODE_LIMIT', 'Please wait 40 seconds before requesting another code.', 40, 'Please wait 40 seconds before requesting another code.'],
    ['the limit of an hour', 'CODE_LIMIT', 'Too many codes requested. Try again in an hour.', 3600, 'Too many codes requested. Try again in an hour.'],
    ['too many requests', 'RATE_LIMITED', 'ThrottlerException', undefined, 'That was too often in a short time. Wait a minute, then try again.'],
  ])('says how long to wait: %s', async (_, code, message, retryAfterSeconds, text) => {
    door = { ...door, twoStep: { ...both, method: 'sms' } };
    routes['POST /auth/hr-access/code'] = () => refuse(429, code, message, { retryAfterSeconds });
    openPage('/hr/employees');
    fireEvent.click(await screen.findByRole('button', { name: 'Send the code' }));
    expect(await screen.findByText(text)).toBeInTheDocument();
  });

  it('takes a code that was sent before this form was open', async () => {
    door = { ...door, twoStep: { ...both, method: 'sms' } };
    openPage('/hr/employees');
    fireEvent.click(await screen.findByRole('button', { name: 'I already have a code' }));
    expect(screen.getByText('Type the 6-digit code we sent to +91••••••3210.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Send a new code' })).toBeEnabled();
    await typeCode();
    expect(await screen.findByText('Asha Rao')).toBeInTheDocument();
    expect(lines('POST')).toEqual(['POST /auth/hr-access/confirm']);
  });

  it('goes to WhatsApp and back to the text message', async () => {
    door = { ...door, twoStep: { ...both, method: 'sms', channels: { sms: true, whatsapp: true } } };
    routes['POST /auth/hr-access/code'] = ({ channel }) => ({ phone: '+91••••••3210', channel, testCode: null });
    openPage('/hr/employees');
    fireEvent.click(await screen.findByRole('button', { name: 'Send it on WhatsApp' }));
    expect(await screen.findByText('We sent a 6-digit code on WhatsApp to +91••••••3210.')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Send a text message instead' }));
    expect(await screen.findByText('We sent a 6-digit code by text message to +91••••••3210.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Send a text message instead' })).not.toBeInTheDocument();
    expect(sent.filter(({ line }) => line === 'POST /auth/hr-access/code').map(({ body }) => body)).toEqual([{ channel: 'whatsapp' }, { channel: 'sms' }]);
  });

  it.each([
    [true, 'We cannot send codes right now. Use your authenticator app.'],
    [false, 'We cannot send codes right now. Reload the page later and try again.'],
  ])('says so when no code can be sent (with the app: %s)', async (app, text) => {
    door = { ...door, twoStep: { ...both, app, method: 'sms', channels: { sms: false, whatsapp: false } } };
    openPage('/hr/employees');
    expect(await screen.findByText(text)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^Send/ })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Use the authenticator app' }) !== null).toBe(app);
  });

  it('takes a code that was copied with a space', async () => {
    openPage('/hr/employees');
    const box = await screen.findByLabelText('6-digit code');
    // With a limit the browser cuts the end off before the space is taken out.
    expect(box).not.toHaveAttribute('maxlength');
    fireEvent.change(box, { target: { value: '123 456' } });
    expect(box).toHaveValue('123456');
    fireEvent.change(box, { target: { value: '1234567' } });
    expect(box).toHaveValue('123456');
  });

  it('says how to get in without the phone', async () => {
    openPage('/hr/employees');
    expect(within(await lockScreen()).getByText(/sign in with a backup code/)).toBeInTheDocument();
  });

  it('lets a new code be sent at once when the old one has ended', async () => {
    door = { ...door, twoStep: { ...both, method: 'sms', app: false } };
    routes['POST /auth/hr-access/code'] = ({ channel }) => ({ phone: '+91••••••3210', channel, testCode: null });
    routes['POST /auth/hr-access/confirm'] = () => refuse(400, 'CODE_ENDED', 'This code has ended. Ask for a new one.');
    openPage('/hr/employees');
    fireEvent.click(await screen.findByRole('button', { name: 'Send the code' }));
    await typeCode();
    expect(await screen.findByText('This code has ended. Ask for a new one.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Send a new code' })).toBeEnabled();
    expect(screen.queryByRole('button', { name: 'Use the authenticator app' })).not.toBeInTheDocument();
  });
});

describe('somebody who has to do something first', () => {
  it.each([
    ['TWO_STEP_REQUIRED', 'HR needs two-step verification', /turn on two-step verification/, true, true],
    ['TWO_STEP_REQUIRED', 'HR needs two-step verification', /sign out and sign in with your email and password/, true, true],
    ['OWN_PASSWORD_REQUIRED', 'Choose your own password first', /choose “Forgot password\?”/, false, true],
    ['NEW_TWO_STEP_REQUIRED', 'Set up two-step verification again', /off, and then on again/, true, true],
    ['SIGN_IN_AGAIN', 'Sign in once more', /changed after you signed in/, false, true],
    ['EMAIL_REQUIRED', 'Your login has no email address', /Ask the Owner/, false, false],
    ['WEBSITE_ONLY', 'HR works on the website', /Open the website in the browser/, false, false],
  ] as const)('is told what it is: %s', async (state, title, text, settings, signOut) => {
    door = { ...door, state };
    openPage('/hr/payroll');
    const box = within(await screen.findByRole('dialog', { name: title }));
    expect(box.getByText(text)).toBeInTheDocument();
    expect(box.queryByRole('link', { name: 'Open account settings' }) !== null).toBe(settings);
    // One is always at the top.
    expect(box.getAllByRole('button', { name: 'Sign out' })).toHaveLength(signOut ? 2 : 1);
    expect(box.queryByLabelText('6-digit code')).not.toBeInTheDocument();
  });
});

describe('a page that is locked while somebody works on it', () => {
  async function typeInForm() {
    openPage('/hr/employees/e1/edit');
    const name = await screen.findByLabelText('Full name');
    await screen.findByRole('button', { name: 'Lock HR now' });
    fireEvent.change(name, { target: { value: 'Asha Rao Kumar' } });
    return name;
  }

  it('keeps what was typed, and the save goes on after the code, one time', async () => {
    const name = await typeInForm();
    lockDoor();
    name.focus();
    fireEvent.submit(name.closest('form')!);
    await lockScreen();
    // The form is there, but out of sight and out of reach.
    expect(name).not.toBeVisible();
    expect(screen.queryByRole('textbox', { name: 'Full name' })).not.toBeInTheDocument();
    expect(getDocumentTitlePageOverride()).toBe('Locked');
    // The sign-in is renewed meanwhile, which draws the page behind the lock again.
    act(() => signIn());
    await typeCode();
    await waitFor(() => expect(screen.getByTestId('address')).toHaveTextContent(/^\/hr\/employees\/e1$/));
    expect(sent.filter(({ line }) => line === 'PATCH /employees/e1').map(({ body }) => body)).toEqual([{ name: 'Asha Rao Kumar' }, { name: 'Asha Rao Kumar' }]);
    expect(toast.success).toHaveBeenCalledTimes(1);
    expect(toast.error).not.toHaveBeenCalled();
  });

  it('says on the lock that a save waits, and another tab does not send it', async () => {
    const name = await typeInForm();
    lockDoor();
    fireEvent.submit(name.closest('form')!);
    expect(within(await lockScreen()).getByText(/Your last step is not done yet/)).toBeInTheDocument();
    openDoor();
    otherTab('opened 1');
    await waitFor(() => expect(isLocked()).toBe(false));
    expect(await screen.findByText('This is not done yet. Do it again.')).toBeInTheDocument();
    expect(lines('PATCH /employees/e1')).toHaveLength(1);
    expect(screen.getByLabelText('Full name')).toBe(name);
    expect(name).toHaveValue('Asha Rao Kumar');
  });

  it.each([
    ['a click', () => fireEvent.click(screen.getByRole('option', { name: /Ravi/ }))],
    ['the arrow keys', (box: HTMLElement) => { ['ArrowDown', 'ArrowDown', 'Enter'].forEach((key) => fireEvent.keyDown(box, { key })); }],
  ])('keeps a person who was chosen with %s', async (_, pick) => {
    routes['GET /employees'] = () => [asha, ravi];
    openPage('/hr/employees/e1/edit');
    await screen.findByRole('button', { name: 'Lock HR now' });
    const box = await screen.findByRole('combobox', { name: 'Reports to' });
    fireEvent.click(box);
    await screen.findByRole('option', { name: /Ravi/ });
    pick(box);
    expect(box).toHaveValue('Ravi · EMP-2');
    fireEvent.click(screen.getByRole('button', { name: 'Lock HR now' }));
    await lockScreen();
    await typeCode();
    await waitFor(() => expect(isLocked()).toBe(false));
    expect(await screen.findByRole('combobox', { name: 'Reports to' })).toHaveValue('Ravi · EMP-2');
  });

  it('keeps the people who were chosen in the list', async () => {
    routes['GET /staff-logins/available'] = () => ({ available: true });
    routes['GET /staff-logins'] = () => [];
    openPage('/hr/employees');
    fireEvent.click(await screen.findByRole('checkbox', { name: 'Choose Asha Rao' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Lock HR now' }));
    await lockScreen();
    await typeCode();
    expect(await screen.findByRole('checkbox', { name: 'Choose Asha Rao' })).toBeChecked();
  });

  it('keeps the days that were chosen in the month of attendance', async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-23T06:00:00Z') });
    routes['GET /attendance/month'] = () => [monthRow(cashier, '2026-12')];
    routes['GET /hr-shops'] = () => [];
    openPage('/hr/attendance/month');
    fireEvent.click(await screen.findByRole('button', { name: 'Change many days' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Choose all working days of Asha Rao' }));
    expect(screen.getByText('23 days chosen')).toBeInTheDocument();
    fireEvent.click(await screen.findByRole('button', { name: 'Lock HR now' }));
    await lockScreen();
    await typeCode();
    expect(await screen.findByText('23 days chosen')).toBeInTheDocument();
  });

  it('keeps a form that nobody has saved yet, and gives the focus back to its field', async () => {
    const name = await typeInForm();
    name.focus();
    lockDoor();
    act(() => { void client.invalidateQueries({ queryKey: ['employees'] }); });
    await lockScreen();
    act(() => signIn());
    await typeCode();
    await waitFor(() => expect(isLocked()).toBe(false));
    expect(screen.getByLabelText('Full name')).toBe(name);
    expect(name).toBeVisible();
    expect(name).toHaveValue('Asha Rao Kumar');
    await waitFor(() => expect(name).toHaveFocus());
    expect(getDocumentTitlePageOverride()).toBe('Edit Asha Rao');
  });

  it('keeps a window that is open, with what was typed in it', async () => {
    openPage('/hr/payroll/runs/2027-01');
    fireEvent.click(await screen.findByRole('button', { name: 'Send back to draft' }));
    const reason = screen.getByLabelText('Reason');
    fireEvent.change(reason, { target: { value: 'Bonus is missing' } });
    lockDoor();
    act(() => { void client.invalidateQueries({ queryKey: ['payroll'] }); });
    await lockScreen();
    expect(reason).not.toBeVisible();
    // Somebody changed the run in the meantime.
    routes['GET /payroll/runs/r1'] = () => ({ ...run, netTotal: '250.25' });
    await typeCode();
    await waitFor(() => expect(isLocked()).toBe(false));
    expect(screen.getByLabelText('Reason')).toBe(reason);
    expect(reason).toHaveValue('Bonus is missing');
    // The page behind the window follows the server again.
    expect(await screen.findByText('₹250.25')).toBeInTheDocument();
  });

  it('does not take the name of a person along when somebody leaves from the lock', async () => {
    await typeInForm();
    lockDoor();
    act(() => { void client.invalidateQueries({ queryKey: ['employees'] }); });
    fireEvent.click(within(await lockScreen()).getByRole('link', { name: 'All apps' }));
    expect(await screen.findByRole('heading', { name: 'Outside HR' })).toBeVisible();
    await waitFor(() => expect(getDocumentTitlePageOverride()).toBeUndefined());
    expect(cachedHrData()).toEqual([]);
  });

  it('keeps a window in which nothing was typed', async () => {
    openPage('/hr/payroll/runs/2027-01');
    fireEvent.click(await screen.findByRole('button', { name: 'Approve' }));
    await screen.findByRole('dialog', { name: 'Approve the January 2027 run?' });
    lockDoor();
    act(() => { void client.invalidateQueries({ queryKey: ['payroll'] }); });
    await lockScreen();
    await typeCode();
    expect(await screen.findByRole('dialog', { name: 'Approve the January 2027 run?' })).toBeInTheDocument();
  });
});

describe('locking', () => {
  it('"Lock HR now" takes the page and the loaded data away, and tells the server and the other tabs', async () => {
    openPage('/hr/employees');
    await screen.findByText('Asha Rao');
    fireEvent.click(await screen.findByRole('button', { name: 'Lock HR now' }));
    await lockScreen();
    expect(screen.queryByText('Asha Rao')).not.toBeInTheDocument();
    expect(cachedHrData()).toEqual([]);
    await waitFor(() => expect(lines('POST')).toEqual(['POST /auth/hr-access/lock']));
    expect(localStorage.getItem('hr-door')).toMatch(/^locked /);
    await typeCode();
    expect(await screen.findByText('Asha Rao')).toBeInTheDocument();
    expect(localStorage.getItem('hr-door')).toMatch(/^opened /);
  });

  it('a search is no reason to keep the page: it is in the address', async () => {
    openPage('/hr/employees');
    await screen.findByText('Asha Rao');
    fireEvent.change(screen.getByRole('searchbox', { name: 'Search employees' }), { target: { value: 'asha' } });
    fireEvent.click(await screen.findByRole('button', { name: 'Lock HR now' }));
    await lockScreen();
    await waitFor(() => expect(cachedHrData()).toEqual([]));
    expect(screen.queryByText('Asha Rao')).not.toBeInTheDocument();
  });

  it('a person chosen in the address is no reason to keep the page', async () => {
    routes['GET /payroll/employees/e1/structure'] = () => [{ id: 'l1', employeeId: 'e1', componentId: 'c1', amount: '4321.00', effectiveFrom: '2027-01-01', effectiveTo: null, payType: 'MONTHLY', state: 'CURRENT', component: { id: 'c1', code: 'BASIC', name: 'Basic', type: 'EARNING', isStatutory: false } }];
    routes['GET /payroll/components'] = () => [];
    openPage('/hr/payroll/structures');
    const box = await screen.findByRole('combobox', { name: 'Employee' });
    fireEvent.change(box, { target: { value: 'Asha' } });
    fireEvent.click(await screen.findByRole('option', { name: /Asha Rao/ }));
    expect(await screen.findByText(/4,321/)).toBeInTheDocument();
    fireEvent.click(await screen.findByRole('button', { name: 'Lock HR now' }));
    await lockScreen();
    await waitFor(() => expect(cachedHrData()).toEqual([]));
    expect(screen.queryByText(/4,321/)).not.toBeInTheDocument();
    await typeCode();
    expect(await screen.findByText(/4,321/)).toBeInTheDocument();
  });

  it('nor are the days of the change history', async () => {
    routes['GET /hr-history'] = () => [];
    openPage('/hr/history');
    fireEvent.change(await screen.findByLabelText('From'), { target: { value: '2027-01-02' } });
    fireEvent.click(await screen.findByRole('button', { name: 'Lock HR now' }));
    await lockScreen();
    await waitFor(() => expect(cachedHrData()).toEqual([]));
    await typeCode();
    expect(await screen.findByLabelText('From')).toHaveValue('2027-01-02');
  });

  it('asks at once when somebody comes back after more than a minute', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'Date'], now: new Date('2027-01-05T10:00:00Z') });
    openPage('/hr/employees');
    await screen.findByRole('button', { name: 'Lock HR now' });
    fireEvent.focus(window);
    expect(lines('GET /auth/hr-access')).toHaveLength(1);
    // The laptop slept: the clock went on, the timers did not.
    vi.setSystemTime(new Date('2027-01-05T10:20:00Z'));
    lockDoor();
    fireEvent.focus(window);
    await lockScreen();
  });

  it('says so when the server did not hear of it', async () => {
    routes['POST /auth/hr-access/lock'] = () => refuse(503, 'DOWN');
    openPage('/hr/employees');
    fireEvent.click(await screen.findByRole('button', { name: 'Lock HR now' }));
    expect(await screen.findByText('The lock is not complete')).toBeInTheDocument();
    routes['POST /auth/hr-access/lock'] = lockDoor;
    fireEvent.click(screen.getByRole('button', { name: 'Lock again' }));
    await waitFor(() => expect(screen.queryByText('The lock is not complete')).not.toBeInTheDocument());
    expect(isLocked()).toBe(true);
  });

  it('follows another tab, both ways', async () => {
    openPage('/hr/employees');
    await screen.findByRole('button', { name: 'Lock HR now' });
    const hear = (newValue: string) => act(() => { window.dispatchEvent(new StorageEvent('storage', { key: 'hr-door', newValue })); });
    lockDoor();
    hear('locked 1');
    await lockScreen();
    openDoor();
    hear('opened 2');
    await waitFor(() => expect(isLocked()).toBe(false));
    expect(await screen.findByText('Asha Rao')).toBeInTheDocument();
  });

  it('asks once a minute, says how long nobody was there, and locks when the server does', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'Date'] });
    openPage('/hr/employees');
    await screen.findByRole('button', { name: 'Lock HR now' });
    fireEvent.keyDown(document.body, { key: 'a' });
    await act(async () => { await vi.advanceTimersByTimeAsync(3 * 60_000); });
    expect(sent.filter(({ line }) => line === 'GET /auth/hr-access').map(({ idle }) => Math.round(idle / 60_000))).toEqual([0, 1, 2, 3]);
    lockDoor();
    await act(async () => { await vi.advanceTimersByTimeAsync(60_000); });
    await lockScreen();
    // Locked, it asks no more.
    const asked = lines('GET /auth/hr-access').length;
    await act(async () => { await vi.advanceTimersByTimeAsync(10 * 60_000); });
    expect(lines('GET /auth/hr-access')).toHaveLength(asked);
  });

  it('locks by itself after 30 minutes when the server cannot be asked', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'Date'] });
    openPage('/hr/employees');
    await screen.findByRole('button', { name: 'Lock HR now' });
    accessAnswer = () => { throw new Error('Network Error'); };
    await act(async () => { await vi.advanceTimersByTimeAsync(29 * 60_000); });
    expect(isLocked()).toBe(false);
    await act(async () => { await vi.advanceTimersByTimeAsync(3 * 60_000); });
    await lockScreen();
  });

  it('locks 30 minutes after the last use, not after the last answer, when the connection is lost', async () => {
    stopClock();
    openPage('/hr/employees');
    await screen.findByRole('button', { name: 'Lock HR now' });
    await minutes(28);
    accessAnswer = () => { throw new Error('Network Error'); };
    await minutes(1);
    expect(isLocked()).toBe(false);
    await minutes(2);
    await lockScreen();
  });

  it('is locked at once when the computer wakes up after that time, also by the key that wakes it', async () => {
    stopClock();
    openPage('/hr/employees');
    await screen.findByRole('button', { name: 'Lock HR now' });
    await minutes(28);
    // It slept: the clock went on, the timers did not.
    vi.setSystemTime(Date.now() + 25 * 60_000);
    accessAnswer = () => new Promise(() => {});
    fireEvent.keyDown(document.body, { key: 'a' });
    fireEvent.focus(window);
    await lockScreen();
  });

  it('stays open in a tab nobody uses while the server says that HR is in use', async () => {
    stopClock();
    openPage('/hr/employees');
    await screen.findByRole('button', { name: 'Lock HR now' });
    await minutes(45);
    expect(isLocked()).toBe(false);
    // One question is lost. The next answer opens the page again.
    accessAnswer = () => { throw new Error('Network Error'); };
    await minutes(1);
    await lockScreen();
    accessAnswer = () => door;
    await minutes(1);
    await waitFor(() => expect(isLocked()).toBe(false));
    expect(await screen.findByText('Asha Rao')).toBeInTheDocument();
  });

  it('stays locked when somebody locks it, also after it has locked by itself before', async () => {
    stopClock();
    openPage('/hr/employees');
    await screen.findByRole('button', { name: 'Lock HR now' });
    accessAnswer = () => { throw new Error('Network Error'); };
    await minutes(32);
    await lockScreen();
    await typeCode();
    await waitFor(() => expect(isLocked()).toBe(false));
    routes['POST /auth/hr-access/lock'] = () => refuse(503, 'DOWN');
    fireEvent.click(screen.getByRole('button', { name: 'Lock HR now' }));
    await screen.findByText('The lock is not complete');
    accessAnswer = () => door;
    await minutes(1);
    expect(isLocked()).toBe(true);
  });

  it('forgets what HR loaded when somebody leaves the pages', async () => {
    const { unmount } = openPage('/hr/employees');
    await screen.findByRole('button', { name: 'Lock HR now' });
    await screen.findByText('Asha Rao');
    unmount();
    expect(cachedHrData()).toEqual([]);
  });
});

describe('a step that needs a fresh code', () => {
  beforeEach(() => {
    routes['POST /employees/e1/reveal'] = () => (door.codeUntil ? { value: '1234567890' } : refuse(403, 'HR_CODE_REQUIRED', 'This step needs your code again.'));
  });
  const askForNumber = async () => {
    openPage('/hr/employees/e1?tab=bank');
    fireEvent.click(await screen.findByRole('button', { name: 'Show full number' }));
    return screen.findByRole('dialog', { name: 'Type your code' });
  };

  it('asks for it in a window, and then goes on by itself, one time', async () => {
    await askForNumber();
    await typeCode();
    expect(await screen.findByText('1234567890')).toBeInTheDocument();
    expect(lines('POST /employees/e1/reveal')).toHaveLength(2);
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('is not done when the window is closed', async () => {
    const box = await askForNumber();
    fireEvent.click(within(box).getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith('This step was not done, because no code was typed.', expect.anything()));
    expect(lines('POST /employees/e1/reveal')).toHaveLength(1);
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('does not go on because a code was typed in another tab', async () => {
    const box = await askForNumber();
    openDoor();
    const asked = lines('GET /auth/hr-access').length;
    otherTab('opened 1');
    await waitFor(() => expect(lines('GET /auth/hr-access').length).toBeGreaterThan(asked));
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 20)); });
    expect(box).toBeInTheDocument();
    expect(lines('POST /employees/e1/reveal')).toHaveLength(1);
    await typeCode();
    expect(await screen.findByText('1234567890')).toBeInTheDocument();
    expect(lines('POST /employees/e1/reveal')).toHaveLength(2);
  });

  it('goes on from the lock too, when HR locks while the window is open', async () => {
    await askForNumber();
    lockDoor();
    act(() => { window.dispatchEvent(new StorageEvent('storage', { key: 'hr-door', newValue: 'locked 1' })); });
    await lockScreen();
    await typeCode();
    expect(await screen.findByText('1234567890')).toBeInTheDocument();
  });
});
