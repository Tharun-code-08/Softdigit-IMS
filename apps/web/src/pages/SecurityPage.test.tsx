import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { SecurityPage } from './SecurityPage';
import { TRUST_CONTROLS, TRUST_EVIDENCE } from '@/lib/trust-content';

vi.mock('@/lib/analytics', () => ({ trackCtaClick: vi.fn(), trackEvent: vi.fn() }));

afterEach(cleanup);

function renderPage() {
  return render(
    <MemoryRouter initialEntries={['/security']}>
      <SecurityPage />
    </MemoryRouter>,
  );
}

describe('SecurityPage', () => {
  it('lists every control and every evidence item with its status', () => {
    renderPage();

    expect(screen.getByRole('heading', { level: 1, name: /security at/i })).toBeInTheDocument();
    for (const control of TRUST_CONTROLS) {
      expect(screen.getByRole('heading', { name: control.title })).toBeInTheDocument();
    }
    for (const item of TRUST_EVIDENCE) {
      const row = screen.getByRole('heading', { name: item.title }).closest('li');
      expect(row).not.toBeNull();
      const label = { done: 'Done', 'in-progress': 'In progress', planned: 'Planned' }[item.status];
      expect(within(row as HTMLElement).getByText(label)).toBeInTheDocument();
    }
  });

  it('does not claim an independent test that has not happened', () => {
    const vapt = TRUST_EVIDENCE.find((item) => /penetration test/i.test(item.title));
    expect(vapt?.status).not.toBe('done');
  });

  it('gives a disclosure contact and the DPA anchor the privacy policy links to', () => {
    const { container } = renderPage();

    expect(container.querySelector('#dpa')).not.toBeNull();
    expect(container.querySelector('#disclosure')).not.toBeNull();
    const report = screen
      .getAllByRole('link', { name: 'office@softdigitconsulting.com' })
      .find((link) => link.getAttribute('href')?.includes('vulnerability'));
    expect(report?.getAttribute('href')).toBe(
      'mailto:office@softdigitconsulting.com?subject=Security%20vulnerability%20report',
    );
    expect(screen.getByRole('link', { name: '/.well-known/security.txt' })).toHaveAttribute(
      'href',
      '/.well-known/security.txt',
    );
  });
});
