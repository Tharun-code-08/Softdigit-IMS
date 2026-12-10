import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import type { ReactNode } from 'react';
import { FaqSection } from './LandingTail';
import { SimpleLanding } from './SimpleLanding';
import { PublicPricingPage } from '@/pages/PublicPricingPage';
import { api } from '@/api/client';
import { resolveSeoPage } from '@/lib/seo';
import { structuredData, type LandingPricing } from '@/lib/seo-render';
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

/** The FAQPage markup the build writes into the head of a page, for the plans that build is for. */
function faqMarkup(path: '/' | '/pricing/', pricing: LandingPricing) {
  const block = structuredData(resolveSeoPage(path)!, pricing).find((b) => (b as { '@type': string })['@type'] === 'FAQPage') as {
    mainEntity: { name: string; acceptedAnswer: { text: string } }[];
  };
  return block.mainEntity.map((entry) => ({ q: entry.name, a: entry.acceptedAnswer.text }));
}

/** The questions and answers a visitor can read on the page. */
function visibleFaq() {
  return [...document.querySelectorAll('#faq details')].map((details) => ({
    q: details.querySelector('summary')!.textContent!.trim(),
    a: details.querySelector('p')!.textContent!.trim(),
  }));
}

describe('the FAQ in the page markup', () => {
  for (const pricing of ['legacy', '2027'] as const) {
    it(`equals the visible FAQ of the ${pricing} plans, on the landing page`, async () => {
      mockPublicPlans(api, pricing);
      render(<MemoryRouter><SimpleLanding /></MemoryRouter>);
      const expected = faqMarkup('/', pricing);
      await waitFor(() => expect(visibleFaq()).toEqual(expected));
      expect(expected.length).toBeGreaterThanOrEqual(8);
    });

    it(`equals the visible FAQ of the ${pricing} plans, on the pricing page`, async () => {
      mockPublicPlans(api, pricing);
      render(<MemoryRouter><PublicPricingPage /></MemoryRouter>);
      await waitFor(() => expect(visibleFaq()).toEqual(faqMarkup('/pricing/', pricing)));
    });
  }

  it('differs between the two versions only where a plan or a price is named', () => {
    const legacy = faqMarkup('/', 'legacy');
    const next = faqMarkup('/', '2027');
    const changed = legacy.filter((item, i) => item.a !== next[i].a).map((item) => item.q);
    expect(changed).toEqual(['How much does it cost?', 'Do I need a card to start?', 'Do the prices include GST?', 'Can I manage more than one shop?', 'What support do I get?', 'Does my plan renew by itself?']);
  });

  it('names no price while the plans are loading', () => {
    mockPublicPlans(api, 'pending');
    render(<MemoryRouter><FaqSection /></MemoryRouter>);
    expect(screen.getByText('How much does it cost?').closest('#faq')!.textContent).not.toMatch(/₹|Starter|Growth|\bPro\b|\bPlus\b/);
  });

  it('covers migration, GST, support, security, renewal, expiry and cancellation', () => {
    const faq = faqMarkup('/', '2027');
    const answer = (q: string) => faq.find((item) => item.q === q)!.a;
    expect(answer('Can you move my existing data?')).toMatch(/paid service/);
    expect(answer('Do the prices include GST?')).toMatch(/before GST. 18% GST is added at checkout/);
    expect(answer('What support do I get?')).toMatch(/Monday to Saturday, 10 am to 7 pm/);
    expect(answer('What support do I get?')).toMatch(/Starter: first reply within 1 working day/);
    expect(answer('What support do I get?')).toMatch(/Growth: first reply within 4 working hours/);
    expect(answer('Is my data safe?')).toMatch(/AWS in Mumbai/);
    expect(answer('Does my plan renew by itself?')).toMatch(/does not renew by itself.*reminders/);
    expect(answer('What happens when my plan ends?')).toMatch(/3-day grace period.*read-only.*sign in and view/);
    expect(answer('How do I cancel?')).toMatch(/cancellation policy/);
  });
});
