import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { marketingHomeHref } from '@/lib/marketing-links';

afterEach(cleanup);

describe('marketingHomeHref', () => {
  it('points production builds at the marketing site, since "/" redirects to /login there', () => {
    expect(marketingHomeHref(false)).toBe('https://softdigitconsulting.com');
  });

  it('keeps "/" in development, where it renders the landing page', () => {
    expect(marketingHomeHref(true)).toBe('/');
  });
});

describe('AuthLayout home links', () => {
  it('sends "Back to home" and the logo to the same home as marketingHomeHref', async () => {
    vi.resetModules();
    const { AuthLayout } = await import('./AuthLayout');
    render(<MemoryRouter initialEntries={['/login']}><AuthLayout><p>form</p></AuthLayout></MemoryRouter>);
    const expected = marketingHomeHref();
    expect(screen.getByRole('link', { name: /back to home/i }).getAttribute('href')).toBe(expected);
    expect(screen.getByRole('link', { name: 'SoftdigitIMS home' }).getAttribute('href')).toBe(expected);
  });
});
