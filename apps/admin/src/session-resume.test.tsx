import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from './App';
import { api } from './lib/api';
import { authApi, platformApi, type TenantPage } from './lib/platform-api';
import { isMountedInMainApp, isSignedOut, markSignedOut, useSession } from './lib/session';

const admin = { id: 'u1', name: 'Tharun', email: 'owner@example.com', isPlatformAdmin: true };
const outsider = { id: 'u2', name: 'Someone', email: 'someone@example.com', isPlatformAdmin: false };
const emptyTenants: TenantPage = { items: [], meta: { nextCursor: null, limit: 25, hasMore: false } };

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

beforeEach(() => {
  vi.restoreAllMocks();
  useSession.getState().clear();
});
afterEach(() => clearCsrfCookie());

describe('console opened with the main app session', () => {
  it('lets an allowlisted account straight in, without the password form', async () => {
    setCsrfCookie();
    const resume = vi.spyOn(authApi, 'resumeSession').mockResolvedValue({ kind: 'session', accessToken: 'tok', user: admin });
    vi.spyOn(platformApi, 'listTenants').mockResolvedValue(emptyTenants);
    renderAt('/tenants');

    expect(await screen.findByText('owner@example.com')).toBeInTheDocument();
    expect(screen.queryByLabelText('Password')).not.toBeInTheDocument();
    expect(resume).toHaveBeenCalledTimes(1);
    expect(useSession.getState().accessToken).toBe('tok');
  });

  it('rejects any other signed-in account', async () => {
    setCsrfCookie();
    vi.spyOn(authApi, 'resumeSession').mockResolvedValue({ kind: 'session', accessToken: 'tok', user: outsider });
    const tenants = vi.spyOn(platformApi, 'listTenants');
    renderAt('/tenants');

    expect(await screen.findByRole('heading', { name: 'Access denied' })).toBeInTheDocument();
    expect(screen.getByText(/someone@example.com is not a platform administrator/)).toBeInTheDocument();
    expect(tenants).not.toHaveBeenCalled();
  });

  it('shows the sign-in form when there is no usable session', async () => {
    setCsrfCookie();
    vi.spyOn(authApi, 'resumeSession').mockResolvedValue(null);
    renderAt('/tenants');

    expect(await screen.findByLabelText('Password')).toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('does not ask the server at all when the browser holds no session', () => {
    const resume = vi.spyOn(authApi, 'resumeSession');
    renderAt('/tenants');

    expect(screen.getByLabelText('Password')).toBeInTheDocument();
    expect(resume).not.toHaveBeenCalled();
  });

  it('stays signed out after "Sign out" instead of picking the session back up', async () => {
    setCsrfCookie();
    const resume = vi.spyOn(authApi, 'resumeSession').mockResolvedValue({ kind: 'session', accessToken: 'tok', user: admin });
    vi.spyOn(platformApi, 'listTenants').mockResolvedValue(emptyTenants);
    const user = userEvent.setup();
    renderAt('/tenants');

    await user.click(await screen.findByRole('button', { name: 'Sign out' }));
    expect(await screen.findByLabelText('Password')).toBeInTheDocument();
    expect(isSignedOut()).toBe(true);
    expect(resume).toHaveBeenCalledTimes(1);
  });

  it('does not reuse the session after a non-admin chooses another account', async () => {
    setCsrfCookie();
    const resume = vi.spyOn(authApi, 'resumeSession').mockResolvedValue({ kind: 'session', accessToken: 'tok', user: outsider });
    const user = userEvent.setup();
    renderAt('/tenants');

    await user.click(await screen.findByRole('button', { name: 'Sign in with another account' }));
    expect(await screen.findByLabelText('Password')).toBeInTheDocument();
    expect(resume).toHaveBeenCalledTimes(1);
  });

  it('a password sign-in clears the signed-out mark', async () => {
    markSignedOut();
    vi.spyOn(authApi, 'login').mockResolvedValue({ kind: 'session', accessToken: 'tok', user: admin });
    vi.spyOn(platformApi, 'listTenants').mockResolvedValue(emptyTenants);
    const user = userEvent.setup();
    renderAt('/login');

    await user.type(screen.getByLabelText('Email'), 'owner@example.com');
    await user.type(screen.getByLabelText('Password'), 'secret');
    await user.click(screen.getByRole('button', { name: 'Sign in' }));
    await waitFor(() => expect(isSignedOut()).toBe(false));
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
    await expect(authApi.resumeSession()).resolves.toEqual({ kind: 'session', accessToken: 'tok', user: admin });
    expect(post).toHaveBeenCalledWith('/auth/refresh', {}, { headers: { 'X-CSRF-Token': 'csrf-123' } });
  });

  it('never reports a missing flag as admin', async () => {
    setCsrfCookie();
    const { isPlatformAdmin: _omit, ...withoutFlag } = admin;
    vi.spyOn(api, 'post').mockResolvedValue({ data: { success: true, data: { accessToken: 'tok', user: withoutFlag } } });
    await expect(authApi.resumeSession()).resolves.toEqual(expect.objectContaining({ user: { ...withoutFlag, isPlatformAdmin: false } }));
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
