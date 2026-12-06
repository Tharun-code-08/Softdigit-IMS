import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { cleanup, render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { NotFoundPage } from './NotFoundPage';
import { LandingSkeleton } from '@/components/marketing/LandingSkeleton';
import { useAuthStore } from '@/store/authStore';

const owner = { id: 'u1', email: 'o@example.com', name: 'Owner', role: 'OWNER', shopId: null, permissions: [], onboardingStage: 'DONE' };

const renderAt = (path: string) => render(<MemoryRouter initialEntries={[path]}><NotFoundPage /></MemoryRouter>);

beforeEach(() => useAuthStore.setState({ user: null, accessToken: null }));
afterEach(cleanup);

describe('NotFoundPage', () => {
  it('says the page is missing and offers a way home and a log-in, with nothing else up top', () => {
    renderAt('/no-such-page');
    expect(screen.getByText('404')).toBeInTheDocument();
    expect(screen.getByRole('heading', { level: 1, name: 'Page Not Found' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Go home' })).toHaveAttribute('href', '/');
    expect(screen.getByRole('link', { name: 'Log in' })).toHaveAttribute('href', '/login');
    // Only the logo and the log-in in the header: no Home, About us or Blog.
    expect(within(screen.getByRole('banner')).getAllByRole('link')).toHaveLength(2);
  });

  it('signed in: offers the way back into the app instead of sign-in', () => {
    useAuthStore.setState({ user: owner as never, accessToken: 'token' });
    renderAt('/old/link');
    expect(screen.queryByRole('link', { name: 'Log in' })).not.toBeInTheDocument();
    expect(screen.getAllByRole('link', { name: /dashboard/i }).length).toBeGreaterThan(0);
  });
});

describe('LandingSkeleton', () => {
  it('tells assistive technology the page is loading', () => {
    render(<LandingSkeleton />);
    expect(screen.getByRole('status')).toHaveAttribute('aria-busy', 'true');
    expect(screen.getByText(/Loading/)).toBeInTheDocument();
  });
});
