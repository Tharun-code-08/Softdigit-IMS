import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { OnboardingBanner } from './OnboardingBanner';

vi.mock('@/api/onboarding', () => ({
  useOnboarding: () => ({
    data: { status: 'IN_PROGRESS', progress: 40, tasks: [{ satisfied: true }, { satisfied: false }] },
  }),
}));
vi.mock('@/store/authStore', () => ({
  useAuthStore: (pick: (s: unknown) => unknown) => pick({ user: { id: 'u1', companyId: 'c1', permissions: ['*'] } }),
}));

const renderBanner = () => render(<MemoryRouter><OnboardingBanner /></MemoryRouter>);

describe('OnboardingBanner', () => {
  beforeEach(() => localStorage.clear());

  it('invites the owner to resume setup', () => {
    renderBanner();
    expect(screen.getByText('Finish setting up your organisation')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Resume setup/ })).toHaveAttribute('href', '/onboarding');
  });

  it('closes from its close button and stays closed on this device', () => {
    const { unmount } = renderBanner();
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    expect(screen.queryByText('Finish setting up your organisation')).not.toBeInTheDocument();
    unmount();

    renderBanner();
    expect(screen.queryByText('Finish setting up your organisation')).not.toBeInTheDocument();
  });
});
