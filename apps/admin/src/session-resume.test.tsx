import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from './App';
import { api } from './lib/api';
import { authApi, platformApi, type TenantPage } from './lib/platform-api';
import { isMountedInMainApp, useSession } from './lib/session';

const admin = { id: 'u1', name: 'Tharun', email: 'owner@example.com', isPlatformAdmin: true };
const outsider = { id: 'u2', name: 'Someone', email: 'someone@example.com', isPlatformAdmin: false };
const emptyTenants: TenantPage = { items: [], meta: { nextCursor: null, limit: 25, hasMore: false } };
const ERROR_HEADING = 'You don’t have access to this page';

function setCsrfCookie() {
  document.cookie = 'csrf_token=csrf-123; path=/';
}
function clearCsrfCookie() {
  document.cookie = 'csrf_token=; expires=Thu, 01 Jan 1970 00:00:00 GMT; path=/';
}

function renderAt(path: string) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[path]}>
        <App />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

function expectNoSignIn() {
  expect(screen.queryByLabelText(/password|email/i)).not.toBeInTheDocument();
  expect(screen.queryByRole('button', { name: /sign in/i })).not.toBeInTheDocument();
  expect(screen.queryByRole('link', { name: /sign in/i })).not.toBeInTheDocument();
}

beforeEach(() => {
  vi.restoreAllMocks();
  useSession.getState().clear();
});
afterEach(() => clearCsrfCookie());

describe('console gate (no sign-in page)', () => {
  it('opens the dashboard for the allowlisted account signed in to SoftDigit', async () => {
    setCsrfCookie();
    const resume = vi.spyOn(authApi, 'resumeSession').mockResolvedValue({ accessToken: 'tok', user: admin });
    vi.spyOn(platformApi, 'listTenants').mockResolvedValue(emptyTenants);
    renderAt('/tenants');

    expect(await screen.findByText('owner@example.com')).toBeInTheDocument();
    expect(resume).toHaveBeenCalledTimes(1);
    expect(useSession.getState().accessToken).toBe('tok');
    expectNoSignIn();
  });

  it('shows the error page to any other signed-in account, and keeps no token for it', async () => {
    setCsrfCookie();
    vi.spyOn(authApi, 'resumeSession').mockResolvedValue({ accessToken: 'tok', user: outsider });
    const tenants = vi.spyOn(platformApi, 'listTenants');
    renderAt('/tenants');

    expect(await screen.findByRole('heading', { name: ERROR_HEADING })).toBeInTheDocument();
    expect(screen.queryByText(/someone@example.com/)).not.toBeInTheDocument();
    expect(useSession.getState().accessToken).toBeNull();
    expect(tenants).not.toHaveBeenCalled();
    expectNoSignIn();
  });

  it('shows the error page when the browser session is no longer valid', async () => {
    setCsrfCookie();
    vi.spyOn(authApi, 'resumeSession').mockResolvedValue(null);
    renderAt('/tenants');

    expect(await screen.findByRole('heading', { name: ERROR_HEADING })).toBeInTheDocument();
    expectNoSignIn();
  });

  it('shows the error page when the check itself fails', async () => {
    setCsrfCookie();
    vi.spyOn(authApi, 'resumeSession').mockRejectedValue(new Error('network'));
    renderAt('/tenants');

    expect(await screen.findByRole('heading', { name: ERROR_HEADING })).toBeInTheDocument();
  });

  it('refuses at once, without asking the server, when nobody is signed in', () => {
    const resume = vi.spyOn(authApi, 'resumeSession');
    renderAt('/tenants');

    expect(screen.getByRole('heading', { name: ERROR_HEADING })).toBeInTheDocument();
    expect(resume).not.toHaveBeenCalled();
    expectNoSignIn();
  });

  it('has no sign-in route to fall back to', () => {
    renderAt('/login');
    expect(screen.getByRole('heading', { name: ERROR_HEADING })).toBeInTheDocument();
    expectNoSignIn();
  });

  it('has no sign-out button: the console follows the SoftDigit session', async () => {
    useSession.getState().setSession('tok', admin);
    vi.spyOn(platformApi, 'listTenants').mockResolvedValue(emptyTenants);
    renderAt('/tenants');

    expect(await screen.findByText('owner@example.com')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /sign out/i })).not.toBeInTheDocument();
  });
});

describe('authApi.resumeSession', () => {
  it('makes no request without the CSRF cookie', async () => {
    const post = vi.spyOn(api, 'post');
    await expect(authApi.resumeSession()).resolves.toBeNull();
    expect(post).not.toHaveBeenCalled();
  });

  it('refreshes with the CSRF double-submit and keeps only the fields the console needs', async () => {
    setCsrfCookie();
    const post = vi.spyOn(api, 'post').mockResolvedValue({
      data: { success: true, data: { accessToken: 'tok', user: { ...admin, permissions: ['*'], shops: [{ id: 's1' }], onboardingStage: 'DONE' } } },
    });
    await expect(authApi.resumeSession()).resolves.toEqual({ accessToken: 'tok', user: admin });
    expect(post).toHaveBeenCalledWith('/auth/refresh', {}, { headers: { 'X-CSRF-Token': 'csrf-123' } });
  });

  it('never reports a missing flag as admin', async () => {
    setCsrfCookie();
    const { isPlatformAdmin: _omit, ...withoutFlag } = admin;
    vi.spyOn(api, 'post').mockResolvedValue({ data: { success: true, data: { accessToken: 'tok', user: withoutFlag } } });
    await expect(authApi.resumeSession()).resolves.toEqual({ accessToken: 'tok', user: { ...withoutFlag, isPlatformAdmin: false } });
  });

  it('sends one refresh for concurrent callers (a second use of the rotated cookie revokes every session)', async () => {
    setCsrfCookie();
    let release!: (value: unknown) => void;
    const post = vi.spyOn(api, 'post').mockReturnValue(new Promise((resolve) => (release = resolve)) as never);
    const first = authApi.resumeSession();
    const second = authApi.resumeSession();
    release({ data: { success: true, data: { accessToken: 'tok', user: admin } } });
    await Promise.all([first, second]);
    expect(post).toHaveBeenCalledTimes(1);
  });

  it.each([401, 403])('treats a %s as no session', async (status) => {
    setCsrfCookie();
    vi.spyOn(api, 'post').mockRejectedValue({ response: { status } });
    await expect(authApi.resumeSession()).resolves.toBeNull();
  });

  it('surfaces other failures', async () => {
    setCsrfCookie();
    vi.spyOn(api, 'post').mockRejectedValue({ response: { status: 500 } });
    await expect(authApi.resumeSession()).rejects.toEqual({ response: { status: 500 } });
  });
});

describe('isMountedInMainApp', () => {
  it.each([
    ['/admin', true],
    ['/admin/', true],
    ['/admin/index.html', true],
    ['/', false],
    ['/administrator', false],
  ])('%s -> %s', (pathname, expected) => {
    expect(isMountedInMainApp(pathname)).toBe(expected);
  });
});
