import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { AboutYouPage } from './AboutYouPage';
import { api } from '@/api/client';
import { refreshCurrentUser } from '@/lib/session';
import { useAuthStore } from '@/store/authStore';

vi.mock('@/api/client', () => ({ api: { put: vi.fn() } }));
vi.mock('@/lib/session', () => ({ refreshCurrentUser: vi.fn() }));
vi.mock('@/lib/attribution', () => ({ readAttribution: () => ({ utm_source: 'newsletter' }) }));
afterEach(cleanup);
beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(api.put).mockResolvedValue({ data: {} });
  useAuthStore.setState({ user: { id: 'u', email: 'asha@example.com', name: 'Asha Rao', role: 'OWNER', shopId: null, permissions: [], onboardingStage: 'PROFILE' } });
});
function setup() {
  render(<MemoryRouter initialEntries={['/welcome/about']}><Routes><Route path="/welcome/about" element={<AboutYouPage />} /><Route path="/welcome/plan" element={<p>Plans</p>} /></Routes></MemoryRouter>);
  return userEvent.setup();
}

describe('About you', () => {
  it('asks three optional questions on one screen and greets by first name', () => {
    setup();
    expect(screen.getByRole('heading', { name: 'Welcome, Asha' })).toBeInTheDocument();
    expect(screen.getByRole('group', { name: 'What best describes you?' })).toBeInTheDocument();
    expect(screen.getByRole('group', { name: 'How many people work in your business?' })).toBeInTheDocument();
    expect(screen.getByRole('group', { name: 'How did you find us?' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Skip for now' })).toBeEnabled();
  });

  it('saves the chosen answers with the landing-page attribution, then goes to plans', async () => {
    const user = setup();
    await user.click(screen.getByRole('button', { name: 'Founder' }));
    await user.click(screen.getByRole('button', { name: '6–20' }));
    await user.click(screen.getByRole('button', { name: 'Somewhere else' }));
    await user.type(screen.getByLabelText('Where did you hear about us?'), 'A trade fair');
    expect(screen.getByRole('button', { name: 'Founder' })).toHaveAttribute('aria-pressed', 'true');
    await user.click(screen.getByRole('button', { name: 'Continue' }));
    await waitFor(() => expect(api.put).toHaveBeenCalledWith('/welcome/profile', { jobRole: 'founder', businessSize: '6-20', source: 'other', sourceOther: 'A trade fair', attribution: { utm_source: 'newsletter' } }));
    expect(refreshCurrentUser).toHaveBeenCalled();
    expect(await screen.findByText('Plans')).toBeInTheDocument();
  });

  it('clicking a chosen chip clears it, so every answer stays optional', async () => {
    const user = setup();
    await user.click(screen.getByRole('button', { name: 'Manager' }));
    await user.click(screen.getByRole('button', { name: 'Manager' }));
    await user.click(screen.getByRole('button', { name: 'Continue' }));
    await waitFor(() => expect(api.put).toHaveBeenCalledWith('/welcome/profile', expect.objectContaining({ jobRole: undefined })));
  });

  it('skip goes straight to plans', async () => {
    const user = setup();
    await user.click(screen.getByRole('button', { name: 'Skip for now' }));
    await waitFor(() => expect(api.put).toHaveBeenCalledWith('/welcome/profile', { skip: true, attribution: { utm_source: 'newsletter' } }));
    expect(await screen.findByText('Plans')).toBeInTheDocument();
  });
});
