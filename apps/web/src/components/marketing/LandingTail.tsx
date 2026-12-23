import { Link } from 'react-router-dom';
import { Reveal } from '@/components/motion';
import { TalkToUsButton } from '@/components/talk-to-us/TalkToUsButton';
import { WhatsAppButton } from '@/components/talk-to-us/WhatsAppButton';
import { ChevronDown } from '@/components/ui/icons';
import { useLandingPlans } from '@/hooks/use-landing-plans';
import type { LandingSession } from '@/hooks/use-landing-session';
import { BRAND } from '@/lib/brand';
import { landingFaq } from '@/lib/landing-faq';
import { resolveAuthHref } from '@/lib/marketing-links';
import { Cta, Eyebrow, ON_DARK_OUTLINE_BUTTON } from './landing-parts';
import { FINAL_CTA, trialName } from './landing-copy';

/** The questions and the last ask, shared by the landing page and the public pricing page. */

/** The questions people ask before they buy. Answers that name a plan or a price follow the plans that apply (see lib/landing-faq.ts). */
export function FaqSection() {
  const plans = useLandingPlans();
  const items = landingFaq(plans.status === 'ready' ? plans.faq : null);
  return (
    <section id="faq" aria-labelledby="faq-heading" className="scroll-mt-16 px-4 py-20 max-md:py-12 sm:px-6 sm:py-28">
      <div className="mx-auto grid max-w-6xl gap-12 lg:grid-cols-[1fr_1.7fr]">
        <Reveal>
          <Eyebrow>FAQ</Eyebrow>
          <h2 id="faq-heading" className="mt-4 text-4xl font-bold tracking-[-0.03em] text-[#0f2547] sm:text-5xl">Questions, answered</h2>
        </Reveal>
        <Reveal delay={80}>
          <div className="divide-y divide-slate-200 border-y border-slate-200">
            {items.map((item) => (
              <details key={item.q} className="group">
                <summary className="flex cursor-pointer list-none items-center justify-between gap-4 py-5 text-[17px] font-semibold focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#173e73] [&::-webkit-details-marker]:hidden">
                  {item.q}
                  <ChevronDown className="h-5 w-5 shrink-0 text-slate-400 transition group-open:rotate-180" aria-hidden />
                </summary>
                <p className="-mt-1 pb-3 text-[15px] leading-relaxed text-slate-600">{item.a}</p>
                {item.link ? (
                  <p className="pb-5 text-[15px]">
                    <Link to={resolveAuthHref(item.link.href)} className="font-semibold text-[#173e73] underline underline-offset-4">{item.link.label}</Link>
                  </p>
                ) : null}
              </details>
            ))}
          </div>
        </Reveal>
      </div>
    </section>
  );
}

export function FinalCtaSection({ session, location = 'final_cta' }: { session: LandingSession; location?: string }) {
  const plans = useLandingPlans();
  const start = session.signedIn
    ? { label: BRAND.dashboardCta, href: session.dashboardHref }
    : { label: `Start ${trialName(plans)}`, href: '/signup?plan=trial' };
  return (
    <section aria-labelledby="final-heading" className="px-4 pb-20 sm:px-6 sm:pb-28">
      <Reveal className="relative mx-auto flex max-w-6xl flex-col items-start gap-8 overflow-hidden rounded-[2rem] bg-[#173e73] px-8 py-14 text-white sm:px-14 md:flex-row md:items-center md:justify-between">
        <div className="absolute -right-16 -top-16 h-64 w-64 rounded-full bg-white/[0.06]" aria-hidden />
        <div className="relative">
          <h2 id="final-heading" className="text-3xl font-bold tracking-[-0.03em] sm:text-4xl">{FINAL_CTA.title}</h2>
          <p className="mt-3 max-w-md text-lg text-white/75">
            {session.signedIn ? 'Your workspace is ready.' : `Start a ${trialName(plans)} with your own products and bills, or let us show you around first. No card needed.`}
          </p>
        </div>
        <div className="relative flex flex-wrap items-center gap-3">
          <Cta href={start.href} label={start.label} style="onDark" location={location} />
          {!session.signedIn ? (
            <TalkToUsButton source="demo_button" analyticsSource={`${location}_demo`} unstyled className={ON_DARK_OUTLINE_BUTTON}>Book a live demo</TalkToUsButton>
          ) : null}
          <WhatsAppButton location={location} className="h-[46px] rounded-full border-white/40 bg-transparent px-6 text-[15px] font-semibold text-white hover:bg-white/10" />
        </div>
      </Reveal>
    </section>
  );
}
