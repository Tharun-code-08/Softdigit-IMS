import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import type { ReactNode } from 'react';
import { SimpleLanding } from './SimpleLanding';
import { PublicPricingPage } from '@/pages/PublicPricingPage';
import { api } from '@/api/client';
import { mockPublicPlans } from '@/test/public-plans';

vi.mock('@/api/client', () => ({ api: { get: vi.fn(), post: vi.fn() } }));
vi.mock('@/components/TurnstileField', () => ({ TurnstileField: () => null }));
vi.mock('@/lib/analytics', () => ({ trackCtaClick: vi.fn(), trackEvent: vi.fn() }));
vi.mock('@/components/motion', () => ({ Reveal: ({ children, className }: { children: ReactNode; className?: string }) => <div className={className}>{children}</div> }));

beforeEach(() => vi.clearAllMocks());
afterEach(() => {
  cleanup();
  vi.unstubAllEnvs();
});

/**
 * Promises the product cannot back up. The owner's rule for the public pages: no uptime figure, no SLA, no "priority
 * support", no certification, no testimonial, no customer count, no savings figure, no invented statistic, and no
 * claim that the product runs a factory.
 */
const FORBIDDEN: [string, RegExp][] = [
  ['priority support', /priority support/i],
  ['SLA', /\bSLAs?\b|service level/i],
  ['uptime', /uptime|always on|never down|available 24/i],
  ['a 99.x percentage', /99(\.\d+)?\s?%/],
  ['a testimonial', /testimonial|what our customers say/i],
  ['"customers trust"', /customers trust|trusted by/i],
  ['a customer count', /\b\d[\d,]*\+?\s+(happy |active |paying )?(customers|businesses)\b/i],
  ['a savings figure', /\bsave (up to )?\d|\d+\s?% (faster|cheaper|less|more)|save (hours|time and money)/i],
  ['a certification', /\bISO ?\d|SOC ?2|certified|certification|PCI|HIPAA|GDPR/i],
  ['an encryption claim', /encrypt|bank-grade|military/i],
  ['a manufacturing system', /manufacturing (system|software|erp)|production (planning|orders)(?! )|bill of materials|work in progress/i],
  ['dedicated deployment or single sign-on', /single sign-on|\bSSO\b|dedicated (server|deployment)/i],
];

/** The words of a page a visitor can read: its text, the descriptions of its pictures and its link labels. */
function wordsOf(root: HTMLElement) {
  const labels = [...root.querySelectorAll('[aria-label]')].map((el) => el.getAttribute('aria-label'));
  return `${root.textContent}\n${labels.join('\n')}`;
}

const STATES = ['pending', 'legacy', '2027', 'fail'] as const;

describe('what the landing and pricing pages promise', () => {
  for (const state of STATES) {
    it(`makes none of the promises it cannot keep (landing page, plans: ${state})`, async () => {
      mockPublicPlans(api, state);
      const { container } = render(<MemoryRouter><SimpleLanding /></MemoryRouter>);
      if (state !== 'pending') await screen.findByRole('article', { name: /Pro|Starter/ });
      const text = wordsOf(container);
      for (const [name, pattern] of FORBIDDEN) expect(text, `the landing page mentions ${name}`).not.toMatch(pattern);
    });

    it(`makes none of the promises it cannot keep (pricing page, plans: ${state})`, async () => {
      mockPublicPlans(api, state);
      const { container } = render(<MemoryRouter><PublicPricingPage /></MemoryRouter>);
      if (state !== 'pending') await screen.findByRole('article', { name: /Pro|Starter/ });
      const text = wordsOf(container);
      for (const [name, pattern] of FORBIDDEN) expect(text, `the pricing page mentions ${name}`).not.toMatch(pattern);
    });
  }

  it('never names a plan or a price outside the pricing section while the plans are loading', async () => {
    mockPublicPlans(api, 'pending');
    const { container } = render(<MemoryRouter><SimpleLanding /></MemoryRouter>);
    // The sample screens carry made-up rupee figures; the words of the page do not.
    const page = container.cloneNode(true) as HTMLElement;
    page.querySelectorAll('figure').forEach((figure) => figure.remove());
    expect(page.textContent).not.toMatch(/₹\d|Starter|Growth|\bPro\b|\bPlus\b/);
  });

  it('under the 2027 plans names Starter and Growth and never Pro or Plus', async () => {
    mockPublicPlans(api, '2027');
    const { container } = render(<MemoryRouter><SimpleLanding /></MemoryRouter>);
    await screen.findByRole('article', { name: 'Starter' });
    await waitFor(() => expect(container.textContent).toMatch(/1 integration on Starter and 3 on Growth/));
    expect(container.textContent).not.toMatch(/\bPro\b|\bPlus\b|₹399|₹599/);
  });

  it('under today’s plans names Pro and Plus and never Starter, Growth or a 2027 price', async () => {
    mockPublicPlans(api, 'legacy');
    const { container } = render(<MemoryRouter><SimpleLanding /></MemoryRouter>);
    await screen.findByRole('article', { name: 'Pro' });
    await waitFor(() => expect(container.textContent).toMatch(/1 integration on Pro and 3 on Plus/));
    expect(container.textContent).not.toMatch(/Starter|Growth|₹30,000|₹60,000|₹2,500|18% GST/);
  });

  it('keeps a manufacturing mention to stock, purchasing and warehouse work', () => {
    mockPublicPlans(api, 'pending');
    const { container } = render(<MemoryRouter><SimpleLanding /></MemoryRouter>);
    const paragraphs = [...container.querySelectorAll('p')].filter((p) => /manufactur/i.test(p.textContent ?? ''));
    expect(paragraphs).toHaveLength(1);
    expect(paragraphs[0]).toHaveTextContent(/stock, purchasing and warehouse side/);
    expect(paragraphs[0]).toHaveTextContent(/does not plan or track production/);
  });
});
