import { FaqSection, FinalCtaSection } from '@/components/marketing/LandingTail';
import { MarketingFooter } from '@/components/marketing/MarketingFooter';
import { MarketingHeader } from '@/components/marketing/MarketingHeader';
import { PricingSection } from '@/components/marketing/PricingSection';
import { THEME } from '@/components/marketing/landing-parts';
import { useLandingSession } from '@/hooks/use-landing-session';

/**
 * Public pricing page of the marketing site (softdigitconsulting.com/pricing): the same pricing section as the landing
 * page, then the questions and the last ask. Inside the app, /pricing is the price lists page (PricingPage), which is
 * a different screen; AppRoutes gives this one only to the marketing host.
 */
export function PublicPricingPage() {
  const session = useLandingSession();
  return (
    <div style={THEME} className="flex min-h-screen flex-col bg-white text-slate-900 antialiased">
      <a
        href="#main"
        className="sr-only focus:not-sr-only focus:absolute focus:left-4 focus:top-4 focus:z-100 focus:rounded-lg focus:bg-white focus:px-4 focus:py-2 focus:shadow-lg focus:outline-solid focus:outline-2 focus:outline-offset-2 focus:outline-primary"
      >
        Skip to main content
      </a>
      <MarketingHeader />
      <main id="main" className="flex-1">
        <PricingSection session={session} location="pricing_page" headingLevel="h1" />
        <FaqSection />
        <FinalCtaSection session={session} location="pricing_final_cta" />
      </main>
      <MarketingFooter />
    </div>
  );
}

export default PublicPricingPage;
