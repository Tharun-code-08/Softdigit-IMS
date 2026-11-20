import { render, screen } from '@testing-library/react';
import { StrictMode } from 'react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { App } from './App';
import { AppProviders, createQueryClient } from './AppProviders';

// jsdom has no matchMedia; Mantine reads it for the colour scheme.
window.matchMedia ??= ((query: string) => ({
  matches: false,
  media: query,
  onchange: null,
  addListener: () => {},
  removeListener: () => {},
  addEventListener: () => {},
  removeEventListener: () => {},
  dispatchEvent: () => false,
})) as unknown as typeof window.matchMedia;

describe('app shell', () => {
  afterEach(() => vi.restoreAllMocks());

  // The other tests render pages without main.tsx's providers. This one mounts them
  // as main.tsx does, so a provider that cannot run on this React fails here: Mantine 9
  // on React 18 threw "render is not a function" from MantineProvider at startup.
  it('mounts the providers main.tsx uses and shows the sign-in page, with no React errors', () => {
    const errors: string[] = [];
    vi.spyOn(console, 'error').mockImplementation((...args: unknown[]) => {
      errors.push(args.map(String).join(' '));
    });

    render(
      <StrictMode>
        <AppProviders client={createQueryClient()}>
          <MemoryRouter initialEntries={['/login']}>
            <App />
          </MemoryRouter>
        </AppProviders>
      </StrictMode>,
    );

    expect(screen.getByRole('heading', { name: 'Platform Admin' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Sign in' })).toBeInTheDocument();
    expect(errors).toEqual([]);
  });
});
