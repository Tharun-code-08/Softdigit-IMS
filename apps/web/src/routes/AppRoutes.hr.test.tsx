import { afterEach, describe, expect, it, vi } from 'vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

async function openHr() {
  vi.resetModules();
  const { AppRoutes } = await import('./AppRoutes');
  render(
    <QueryClientProvider client={new QueryClient()}>
      <MemoryRouter initialEntries={['/hr/employees']}><AppRoutes /></MemoryRouter>
    </QueryClientProvider>,
  );
}
afterEach(() => vi.unstubAllEnvs());

describe('the HR module, which still runs on sample data', () => {
  it('opens in development', { timeout: 60_000 }, async () => {
    await openHr();
    expect(await screen.findByRole('heading', { level: 1, name: 'Employees' }, { timeout: 30_000 })).toBeInTheDocument();
  });

  it('is not a page of a production build', { timeout: 60_000 }, async () => {
    vi.stubEnv('DEV', false);
    await openHr();
    expect(await screen.findByText(/not found|does ?n.t exist|can.t find/i, { selector: 'h1' }, { timeout: 30_000 })).toBeInTheDocument();
    expect(screen.queryByText('Priya Raman')).not.toBeInTheDocument();
  });
});
