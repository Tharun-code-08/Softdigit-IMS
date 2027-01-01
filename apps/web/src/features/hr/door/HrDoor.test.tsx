import { StrictMode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { AxiosAdapter } from 'axios';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { api } from '@/api/client';
import { getDocumentTitlePageOverride } from '@/lib/document-title-override';
import type { HrAccess, HrTwoStep } from '@/lib/hr-door';
import { useAuthStore } from '@/store/authStore';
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
const asha = { id: 'e1', employeeCode: 'EMP-1', name: 'Asha Rao', status: 'ACTIVE', isActive: true, employmentType: 'FULL_TIME', bankAccountNumber: '•••• 7890' };
const run = {
  id: 'r1', periodYear: 2027, periodMonth: 1, status: 'REVIEW', netTotal: '100.00', grossTotal: '100.00', deductionsTotal: '0.00', employeeCount: 1,
  reviewedAt: '2027-01-05T09:00:00.000Z', actions: ['approve', 'return'],
  payslips: [{ id: 'p1', employeeId: 'e1', gross: '100.00', deductions: '0.00', net: '100.00', employee: asha, lines: [] }],
};

/** The door of the server. */
let door: HrAccess;
let accessAnswer: () => unknown;
let sent: { line: string; body: unknown }[];
let routes: Record<string, (body: any) => unknown>;
const HR = /^\/(attendance|employees|hr-|payroll|roster|shifts|staff-logins)/;
const lines = (start: string) => sent.map(({ line }) => line).filter((line) => line.startsWith(start));

const server: AxiosAdapter = async (config) => {
  const line = `${config.method?.toUpperCase()} ${config.url}`;
  const body = config.data ? JSON.parse(String(config.data)) : undefined;
  sent.push({ line, body });
  try {
    if (HR.test(config.url!) && door.applies && door.state !== 'OPEN') refuse(403, `HR_${door.state}`);
    if (!routes[line]) refuse(404, 'NOT_FOUND', line);
    return { data: { success: true, data: await routes[line](body), meta: {} }, status: 200, statusText: 'OK', headers: {}, config };
  } catch (error) {
    if (!(error instanceof Refused)) throw error;
    const { status, ...rest } = error.refusal;
    throw Object.assign(new Error(rest.code), { isAxiosError: true, config, response: { status, data: { success: false, error: rest }, headers: {}, config } });
  }
};
const takeCode = () => {
  door = { ...door, state: 'OPEN', codeUntil: new Date(Date.now() + 300_000).toISOString() };
  return { state: 'OPEN', codeUntil: door.codeUntil };
};
const closeBy = (state: Exclude<HrAccess['state'], 'OPEN'>) => { door = { ...door, state, codeUntil: null }; };
/** The address asks for a fresh code, as money steps do, until one is typed. */
const askForCode = (line: string) => {
  const answer = routes[line];
  routes[line] = (body) => (door.codeUntil ? answer(body) : refuse(403, 'HR_CODE_REQUIRED'));
};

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
/** The minute of the page stands still until a test moves it. */
const stopClock = () => { vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'Date'] }); };
const minutes = (count: number) => act(async () => { await vi.advanceTimersByTimeAsync(count * 60_000); });
const codeWindow = () => screen.findByRole('dialog', { name: 'Type your code' });
const hasCodeWindow = () => screen.queryByRole('dialog', { name: 'Type your code' }) !== null;
const CLOSED = 'HR needs two-step verification';
const closedScreen = () => screen.findByRole('dialog', { name: CLOSED });
const isClosed = () => screen.queryByRole('dialog', { name: CLOSED }) !== null;
/** Set up in another tab: coming back to this one asks the server again. */
const comeBack = () => { door = { ...door, state: 'OPEN' }; fireEvent.focus(window); };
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
  door = { applies: true, state: 'OPEN', codeUntil: null, can: { changePeople: true, showCode: true, approvePhone: true, giveHr: true }, twoStep };
  accessAnswer = () => door;
  routes = {
    'GET /auth/hr-access': () => accessAnswer(),
    'POST /auth/hr-access/confirm': takeCode,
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

describe('opening HR', () => {
  it('asks for no code', async () => {
    openPage('/hr/employees');
    expect(await screen.findByText('Asha Rao')).toBeInTheDocument();
    await waitFor(() => expect(lines('GET /auth/hr-access')).toHaveLength(1));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Lock HR now' })).not.toBeInTheDocument();
  });

  it('never closes by itself, however long nobody touches it', async () => {
    stopClock();
    openPage('/hr/employees');
    expect(await screen.findByText('Asha Rao')).toBeInTheDocument();
    await minutes(8 * 60);
    expect(screen.getByText('Asha Rao')).toBeInTheDocument();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('does not wait for the answer about the door', async () => {
    accessAnswer = () => new Promise(() => {});
    openPage('/hr/employees');
    expect(await screen.findByText('Asha Rao')).toBeInTheDocument();
  });

  it('works in development too, where React opens each page two times', async () => {
    accessAnswer = () => new Promise(() => {});
    openPage('/hr/employees', StrictMode);
    expect(await screen.findByText('Asha Rao')).toBeInTheDocument();
  });

  it.each([
    // The company may get an HR role while the page is open, so it is asked again now and then.
    ['the company has no HR role', () => ({ ...door, applies: false, twoStep: null })],
    ['the server does not know the address yet', () => refuse(404, 'NOT_FOUND')],
  ])('nothing changes when %s', async (_, answer) => {
    stopClock();
    accessAnswer = answer;
    openPage('/hr/employees');
    expect(await screen.findByText('Asha Rao')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Add employee' })).toBeInTheDocument();
    await minutes(60);
    fireEvent.focus(window);
    expect(screen.getByText('Asha Rao')).toBeInTheDocument();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(lines('GET /employees/summary')).toHaveLength(1);
  });

  it('asks again every ten minutes, so a new HR role is noticed', async () => {
    stopClock();
    openPage('/hr/employees');
    await screen.findByText('Asha Rao');
    await minutes(5);
    expect(lines('GET /auth/hr-access')).toHaveLength(1);
    closeBy('TWO_STEP_REQUIRED');
    await minutes(5);
    await closedScreen();
    expect(screen.queryByText('Asha Rao')).not.toBeInTheDocument();
  });

  it('asks a first question again that got no answer', async () => {
    stopClock();
    accessAnswer = () => refuse(502, 'BAD_GATEWAY');
    openPage('/hr/employees');
    expect(await screen.findByText('Asha Rao')).toBeInTheDocument();
    await minutes(1);
    expect(lines('GET /auth/hr-access')).toHaveLength(2);
  });
});

describe('the own record', () => {
  it('is known too when the page was refused before the server said how the door stands', async () => {
    signIn('SALES', ['employee:read', 'employee:write']);
    door = { ...door, ownEmployeeId: 'e1', can: { ...door.can!, giveHr: false } };
    askForCode('GET /employees/e1');
    openPage('/hr/employees/e1');
    await codeWindow();
    await typeCode();
    expect(await screen.findByText(/This is your own record/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Archive this record' })).not.toBeInTheDocument();
  });
});

describe('a step that needs a fresh code', () => {
  beforeEach(() => { askForCode('GET /employees'); });

  it('asks for it in a window, and goes on after it', async () => {
    openPage('/hr/employees');
    await codeWindow();
    expect(await screen.findByLabelText('6-digit code')).toHaveFocus();
    await typeCode();
    expect(await screen.findByText('Asha Rao')).toBeInTheDocument();
    expect(sent.find(({ line }) => line === 'POST /auth/hr-access/confirm')?.body).toEqual({ code: '123456', method: 'totp' });
    expect(hasCodeWindow()).toBe(false);
  });

  it('shows how many tries are left after a wrong code, and empties the field', async () => {
    routes['POST /auth/hr-access/confirm'] = () => refuse(400, 'CODE_WRONG', 'Invalid authenticator code. 4 tries left before your login is locked for a while.');
    openPage('/hr/employees');
    await codeWindow();
    await typeCode();
    expect(await screen.findByText(/4 tries left before your login is locked/)).toBeInTheDocument();
    expect(screen.getByLabelText('6-digit code')).toHaveValue('');
    expect(screen.getByLabelText('6-digit code')).toHaveFocus();
    expect(hasCodeWindow()).toBe(true);
  });

  it('sends nothing before six digits are typed', async () => {
    openPage('/hr/employees');
    await codeWindow();
    await typeCode('12a34');
    expect(screen.getByLabelText('6-digit code')).toHaveValue('1234');
    expect(screen.getByRole('button', { name: 'Go on' })).toBeDisabled();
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
    await codeWindow();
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
    ['OTHER_SIGN_IN_REQUIRED', 'Sign in another way', /with your email and password or with Google/, false, true],
    ['WEBSITE_ONLY', 'HR works on the website', /Open the website in the browser/, false, false],
  ] as const)('is told what it is: %s', async (state, title, text, settings, signOut) => {
    closeBy(state);
    openPage('/hr/payroll');
    const box = within(await screen.findByRole('dialog', { name: title }));
    expect(box.getByText(text)).toBeInTheDocument();
    expect(box.queryByRole('link', { name: 'Open account settings' }) !== null).toBe(settings);
    // One is always at the top.
    expect(box.getAllByRole('button', { name: 'Sign out' })).toHaveLength(signOut ? 2 : 1);
    expect(box.queryByLabelText('6-digit code')).not.toBeInTheDocument();
  });

  it('cannot close that screen, but can leave: there is a way to the other apps', async () => {
    closeBy('TWO_STEP_REQUIRED');
    openPage('/hr/employees');
    const box = await closedScreen();
    fireEvent.keyDown(box, { key: 'Escape' });
    expect(isClosed()).toBe(true);
    fireEvent.click(within(box).getByRole('link', { name: 'All apps' }));
    expect(await screen.findByRole('heading', { name: 'Outside HR' })).toBeVisible();
    expect(isClosed()).toBe(false);
  });

  it('who works only for HR is led to their account, as they have no other app', async () => {
    signIn('STAFF', ['employee:read', 'employee:write', 'payroll:read']);
    useAuthStore.setState(({ user }) => ({ user: user && { ...user, isHr: true } }));
    closeBy('TWO_STEP_REQUIRED');
    openPage('/hr/employees');
    const box = within(await closedScreen());
    expect(box.queryByRole('link', { name: 'All apps' })).not.toBeInTheDocument();
    expect(box.getByRole('link', { name: 'My profile' })).toHaveAttribute('href', '/settings');
  });
});

describe('a page that closes while somebody works on it', () => {
  async function typeInForm() {
    openPage('/hr/employees/e1/edit');
    const name = await screen.findByLabelText('Full name');
    await waitFor(() => expect(lines('GET /auth/hr-access')).toHaveLength(1));
    fireEvent.change(name, { target: { value: 'Asha Rao Kumar' } });
    return name;
  }
  const refresh = (key: string) => act(() => { void client.invalidateQueries({ queryKey: [key] }); });

  it('keeps what was typed, out of sight, and shows it again after', async () => {
    const name = await typeInForm();
    name.focus();
    closeBy('TWO_STEP_REQUIRED');
    refresh('employees');
    await closedScreen();
    expect(name).not.toBeVisible();
    expect(screen.queryByRole('textbox', { name: 'Full name' })).not.toBeInTheDocument();
    expect(getDocumentTitlePageOverride()).toBe('Closed');
    comeBack();
    await waitFor(() => expect(isClosed()).toBe(false));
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
    closeBy('TWO_STEP_REQUIRED');
    refresh('payroll');
    await closedScreen();
    expect(reason).not.toBeVisible();
    comeBack();
    await waitFor(() => expect(isClosed()).toBe(false));
    expect(screen.getByLabelText('Reason')).toBe(reason);
    expect(reason).toHaveValue('Bonus is missing');
  });

  it('takes an unused page and what it loaded away', async () => {
    openPage('/hr/employees');
    await screen.findByText('Asha Rao');
    closeBy('TWO_STEP_REQUIRED');
    refresh('employees');
    await closedScreen();
    expect(screen.queryByText('Asha Rao')).not.toBeInTheDocument();
    expect(cachedHrData()).toEqual([]);
  });
});
