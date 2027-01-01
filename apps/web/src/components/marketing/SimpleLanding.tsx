import { useState } from 'react';
import { Link } from 'react-router-dom';
import { ChevronDown } from '@/components/ui/icons';
import { Reveal } from '@/components/motion';
import { BRAND } from '@/lib/brand';
import { cn } from '@/lib/cn';
import { trackCtaClick } from '@/lib/analytics';
import { TalkToUsButton } from '@/components/talk-to-us/TalkToUsButton';
import { resolveAuthHref } from '@/lib/marketing-links';
import { useLandingSession } from '@/hooks/use-landing-session';
import { useLandingPlans, type LandingPlans } from '@/hooks/use-landing-plans';
import { useCookieConsentStore } from '@/store/cookieConsentStore';
import { Glyph, type GlyphName } from './LandingIcons';
import { IntegrationSpread, LANDING_KEYFRAMES } from './LandingMotion';
import { DashboardScreen, InvoiceScreen, LowStockCard, PhoneScreen, ReportBars, StockScreen, WindowFrame } from './LandingScreens';
import { Cta, Eyebrow, Illustration, Marked, OUTLINE_BUTTON, THEME, Tick } from './landing-parts';
import { FaqSection, FinalCtaSection } from './LandingTail';
import { PricingSection } from './PricingSection';
import {
  AREAS,
  FEATURES,
  FLOW,
  GST_TABS,
  HERO,
  INTEGRATIONS,
  PROBLEMS,
  WHO,
  WHO_MANUFACTURERS,
  securityPoints,
  trialName,
  type FeatureVisual,
  type FormField,
} from './landing-copy';

/**
 * The public landing page. Brand colours only: white and slate, the navy for key
 * words, buttons and the bands, and the logo's indigo for the hand-drawn marks.
 * The product mock-ups read the navy through --lp-accent. They are drawn in code with made-up figures, and each has a
 * description for screen readers.
 */

/** A dashed, hand-drawn arrow between two steps. */
function FlowArrow({ flip = false }: { flip?: boolean }) {
  return (
    <svg viewBox="0 0 120 40" className="h-10 w-24 text-[#173e73]/45" aria-hidden>
      <path d={flip ? 'M6 14 C 40 34, 80 34, 108 18' : 'M6 26 C 40 6, 80 6, 108 22'} fill="none" stroke="currentColor" strokeWidth="2.5" strokeDasharray="7 7" strokeLinecap="round" />
      <path d={flip ? 'M98 13 L109 18 L101 27' : 'M99 13 L109 22 L98 28'} fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

/** A small form in the app's style, filled in, for the GST tabs. */
function FormMock({ fields }: { fields: FormField[] }) {
  return (
    <div className="relative">
      <div className="absolute -left-8 -top-8 h-40 w-40 rounded-full bg-[#173e73]/[0.07]" aria-hidden />
      <div className="absolute -right-4 -top-6 grid grid-cols-5 gap-2" aria-hidden>
        {Array.from({ length: 15 }, (_, i) => <span key={i} className="h-1.5 w-1.5 rounded-full bg-[#2d2bb8]/25" />)}
      </div>
      <div className="relative space-y-4 rounded-2xl bg-white p-6 text-left shadow-[0_30px_60px_-35px_rgba(15,23,42,0.45)] ring-1 ring-slate-200 sm:p-8">
        {fields.map((f) => (
          <div key={f.label} className="grid items-center gap-1.5 sm:grid-cols-[9rem_1fr] sm:gap-4">
            <p className="text-[13px] font-medium text-slate-500">{f.label}</p>
            {f.kind === 'radio' ? (
              <div className="flex gap-5 text-[13px] text-slate-700">
                {f.options!.map((o) => (
                  <span key={o} className="inline-flex items-center gap-2">
                    <span className={cn('flex h-4 w-4 items-center justify-center rounded-full ring-1', o === f.value ? 'ring-[#173e73]' : 'ring-slate-300')}>
                      {o === f.value ? <span className="h-2 w-2 rounded-full bg-[#173e73]" /> : null}
                    </span>
                    {o}
                  </span>
                ))}
              </div>
            ) : (
              <div className="flex h-9 items-center justify-between rounded-lg bg-white px-3 text-[13px] text-slate-800 ring-1 ring-slate-200">
                {f.value}
                {f.kind === 'select' ? <ChevronDown className="h-3.5 w-3.5 text-slate-400" aria-hidden /> : null}
              </div>
            )}
          </div>
        ))}
      </div>
    </div>
  );
}

function GstTabs({ ewayPlanPoint }: { ewayPlanPoint: string }) {
  const [active, setActive] = useState(GST_TABS[0].id);
  const tab = GST_TABS.find((t) => t.id === active) ?? GST_TABS[0];
  return (
    <div>
      <div role="tablist" aria-label="GST features" className="mx-auto flex max-w-4xl overflow-x-auto rounded-2xl bg-white p-1.5 shadow-[0_20px_40px_-30px_rgba(15,23,42,0.35)] ring-1 ring-slate-200 [scrollbar-width:none]">
        {GST_TABS.map((t) => (
          <button
            key={t.id}
            type="button"
            role="tab"
            id={`gst-tab-${t.id}`}
            aria-selected={t.id === active}
            aria-controls="gst-panel"
            onClick={() => setActive(t.id)}
            className={cn(
              'flex-1 whitespace-nowrap rounded-xl px-4 py-3 text-[13px] font-semibold uppercase tracking-wide transition focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#173e73] sm:text-sm',
              t.id === active ? 'bg-[#173e73] text-white' : 'text-slate-600 hover:bg-slate-50 hover:text-slate-900',
            )}
          >
            {t.tab}
          </button>
        ))}
      </div>
      <div id="gst-panel" role="tabpanel" aria-labelledby={`gst-tab-${tab.id}`} className="mt-14 max-md:mt-8 grid items-center gap-12 max-md:gap-8 lg:grid-cols-2 lg:gap-20">
        <div className="px-4 sm:px-8">
          <FormMock fields={tab.form} />
        </div>
        <div>
          <h3 className="text-3xl font-bold tracking-[-0.025em] text-[#0f2547] sm:text-[2.2rem] sm:leading-tight">{tab.title}</h3>
          <p className="mt-4 max-w-md text-lg leading-relaxed text-slate-600">{tab.body}</p>
          <ul className="mt-6 space-y-3">
            {(tab.id === 'eway' ? [...tab.points, ewayPlanPoint] : tab.points).map((point) => (
              <li key={point} className="flex items-center gap-3 text-[15px] text-slate-700">
                <Tick />
                {point}
              </li>
            ))}
          </ul>
        </div>
      </div>
    </div>
  );
}

function FeatureVisualBox({ visual }: { visual: FeatureVisual }) {
  if (visual === 'invoice') {
    return (
      <Illustration label="Sample tax invoice with three items, their HSN codes, the CGST and SGST split and the total. The figures are made up." className="mx-auto w-full max-w-md">
        <InvoiceScreen />
      </Illustration>
    );
  }
  if (visual === 'reports') {
    return (
      <Illustration label="Sample bar chart of sales by month, July to December, with December the highest. The figures are made up." className="mx-auto w-full max-w-md">
        <div className="rounded-xl bg-white p-6 text-left shadow-[0_30px_60px_-30px_rgba(15,23,42,0.35)] ring-1 ring-black/5">
          <p className="text-sm font-semibold text-slate-900">Sales by month</p>
          <div className="mt-5">
            <ReportBars />
          </div>
        </div>
      </Illustration>
    );
  }
  return (
    <Illustration label="Sample stock list showing four items in a main store and a branch, with the low ones marked. The figures are made up." className="w-full">
      <WindowFrame className="w-full">
        <StockScreen />
      </WindowFrame>
    </Illustration>
  );
}

const FLOW_ICONS: GlyphName[] = ['clipboard', 'boxIn', 'cart', 'rupee'];
/** Razorpay, Shopify, WooCommerce, Google Sheets, Zoho Books, Google Drive. */
const INTEGRATION_ICONS: GlyphName[] = ['card', 'bag', 'store', 'sheet', 'book', 'cloud'];

/** A card with an icon, a title and a sentence. */
function InfoCard({ title, body, icon }: { title: string; body: string; icon: GlyphName }) {
  return (
    <div className="h-full rounded-2xl bg-white p-7 max-md:grid max-md:grid-cols-[2.5rem_minmax(0,1fr)] max-md:gap-x-3.5 max-md:p-4 ring-1 ring-slate-200 transition hover:shadow-[0_24px_50px_-36px_rgba(15,23,42,0.45)] hover:ring-slate-300">
      <span className="flex h-11 w-11 max-md:row-span-2 max-md:h-10 max-md:w-10 items-center justify-center rounded-xl bg-[#173e73]/[0.08] text-[#173e73]" aria-hidden>
        <Glyph name={icon} className="h-5 w-5" />
      </span>
      <h3 className="mt-5 max-md:mt-0 max-md:text-base text-lg font-semibold text-[#0f2547]">{title}</h3>
      <p className="mt-2 max-md:mt-1 max-md:text-sm text-[15px] leading-relaxed text-slate-600">{body}</p>
    </div>
  );
}

/** What the integrations are limited by, written from the plans that apply; neutral while they are not known. */
function integrationsNote(plans: LandingPlans): string {
  if (plans.status !== 'ready') return 'How many integrations a workspace can connect depends on its plan: see Pricing.';
  const { starter, growth } = plans.names;
  if (plans.catalogue) {
    const lines = (id: 'TRIAL' | 'PRO' | 'PLUS') => plans.catalogue!.plans.find((p) => p.id === id)?.limits.maxIntegrations;
    return `A workspace can connect ${lines('PRO')} integration on ${starter} and ${lines('PLUS')} on ${growth}. Backups to Google Drive are on ${growth}.`;
  }
  return `A workspace can connect 1 integration on ${starter} and 3 on ${growth}. Backups to Google Drive are on ${growth}.`;
}

export function SimpleLanding() {
  const session = useLandingSession();
  const plans = useLandingPlans();
  const openCookiePreferences = useCookieConsentStore((state) => state.setPreferencesOpen);
  const year = new Date().getFullYear();
  const start = session.signedIn
    ? { label: BRAND.dashboardCta, href: session.dashboardHref }
    : { label: `Start ${trialName(plans)}`, href: '/signup?plan=trial' };
  const ewayPlanPoint = plans.status === 'ready' ? `Included with ${plans.names.starter} and ${plans.names.growth}` : 'Included with the paid plans';
  const growthName = plans.status === 'ready' ? plans.names.growth : 'top paid';

  return (
    <div style={THEME} className="relative bg-white text-slate-900">
      <style>{LANDING_KEYFRAMES}</style>
      <header className="sticky top-0 z-50 border-b border-slate-200/70 bg-white/90 backdrop-blur-xl">
        <div className="mx-auto flex h-16 max-w-6xl items-center justify-between px-4 sm:px-6">
          <Link to="/" aria-label={`${BRAND.companyName} home`} className="shrink-0">
            <img src="/LandingPageLogo.svg" alt={BRAND.companyName} width={160} height={40} className="h-8 w-auto" />
          </Link>
          <nav aria-label="Primary" className="flex items-center gap-5 text-sm font-medium text-slate-600 sm:gap-8">
            <a href="#features" className="hidden hover:text-slate-900 md:inline">Features</a>
            <a href="#gst" className="hidden hover:text-slate-900 md:inline">GST</a>
            <a href="#pricing" className="hidden hover:text-slate-900 md:inline">Pricing</a>
            <a href="#faq" className="hidden hover:text-slate-900 lg:inline">FAQ</a>
            {session.signedIn ? (
              <Cta href={session.dashboardHref} label={BRAND.dashboardCta} style="small" location="header" />
            ) : (
              <>
                <Link to={resolveAuthHref('/login')} className="hover:text-slate-900" onClick={() => trackCtaClick('/login', 'header', 'Sign in')}>
                  Sign in
                </Link>
                <Cta href="/signup?plan=trial" label="Start free trial" style="small" location="header" />
              </>
            )}
          </nav>
        </div>
      </header>

      <main id="main">
        {/* What it is, and what it looks like: a tinted band the product sits across. */}
        <section aria-labelledby="hero-heading" className="relative">
          <div className="absolute inset-x-0 top-0 h-[78%] bg-[#eef3fa] sm:h-[72%]" aria-hidden>
            <div className="absolute inset-0 bg-[radial-gradient(rgba(23,62,115,0.09)_1px,transparent_1px)] [background-size:22px_22px] [mask-image:linear-gradient(to_bottom,black,transparent)]" />
          </div>
          <div className="relative mx-auto max-w-6xl px-4 pb-10 pt-16 max-md:pt-9 text-center sm:px-6 sm:pt-24">
            <Reveal>
              <h1 id="hero-heading" className="mx-auto max-w-4xl text-[2.4rem] font-bold leading-[1.08] tracking-[-0.035em] text-[#0f2547] sm:text-[4rem]">
                <span className="block text-balance">{HERO.titleLead}</span>
                <span className="block text-[#173e73]">
                  {HERO.titleAccentBefore}
                  <Marked>{HERO.titleAccentMark}</Marked>
                  {HERO.titleAccentAfter}
                </span>
              </h1>
              <p className="mx-auto mt-6 max-w-2xl text-lg leading-relaxed text-slate-600">{HERO.body}</p>
              <div className="mt-9 flex flex-wrap items-center justify-center gap-3">
                <Cta href={start.href} label={start.label} style="primary" location="hero" />
                {!session.signedIn ? (
                  <TalkToUsButton source="demo_button" analyticsSource="hero_demo" unstyled className={OUTLINE_BUTTON}>Book a live demo</TalkToUsButton>
                ) : null}
              </div>
              {!session.signedIn ? (
                <p className="mt-6 inline-flex items-center gap-1.5 text-[13px] text-slate-500">
                  <Tick />
                  {plans.status === 'ready' ? `${plans.trialDays}-day free trial, no card needed` : 'Free trial, no card needed'}
                </p>
              ) : null}
            </Reveal>
            <Reveal delay={150} className="relative mx-auto mt-14 max-w-5xl text-left sm:mt-16">
              <Illustration label="Sample dashboard with today's sales, purchases, stock value and low stock items, and a chart of sales over the last 14 days. The figures are made up.">
                <WindowFrame>
                  <DashboardScreen />
                </WindowFrame>
              </Illustration>
              <div className="absolute -bottom-10 -right-6 hidden rotate-[3deg] lg:block">
                <Illustration label="Sample phone screen ringing up a sale of three items with a button to charge the customer. The figures are made up.">
                  <PhoneScreen />
                </Illustration>
              </div>
            </Reveal>
            <p className="mt-6 text-xs text-slate-400">Sample screens with made-up figures.</p>
          </div>
        </section>

        {/* What goes wrong without it. */}
        <section aria-labelledby="problems-heading" className="px-4 py-20 max-md:py-12 sm:px-6 sm:py-28">
          <div className="mx-auto max-w-6xl">
            <Reveal className="mx-auto mb-12 max-md:mb-7 max-w-3xl text-center">
              <Eyebrow>The problem</Eyebrow>
              <h2 id="problems-heading" className="mt-4 text-4xl max-md:text-[1.75rem] max-md:leading-tight font-bold tracking-[-0.03em] text-[#0f2547] sm:text-5xl">Where the day goes wrong</h2>
              <p className="mt-4 text-lg text-slate-600">Four things we hear from shops and distributors again and again.</p>
            </Reveal>
            <Reveal delay={80} className="grid gap-5 max-md:gap-3 sm:grid-cols-2">
              {PROBLEMS.map((p) => (
                <InfoCard key={p.title} {...p} />
              ))}
            </Reveal>
            <p className="mx-auto mt-10 max-w-2xl text-center text-lg font-medium text-[#0f2547]">
              SoftdigitIMS keeps one record that every step and every branch shares.
            </p>
          </div>
        </section>

        {/* What it does: eight areas, then the pictures. */}
        <section id="features" aria-labelledby="features-heading" className="scroll-mt-16 bg-slate-50 px-4 py-20 max-md:py-12 sm:px-6 sm:py-28">
          <div className="mx-auto max-w-6xl">
            <Reveal className="mx-auto max-w-2xl text-center">
              <Eyebrow>What it does</Eyebrow>
              <h2 id="features-heading" className="mt-4 text-4xl max-md:text-[1.75rem] max-md:leading-tight font-bold tracking-[-0.03em] text-[#0f2547] sm:text-5xl">
                From the shelf to the books
              </h2>
              <p className="mt-4 text-lg text-slate-600">Stock, buying, selling, GST and accounts share one set of records.</p>
            </Reveal>
            <Reveal delay={80} className="mt-14 max-md:mt-7 grid gap-5 max-md:gap-3 sm:grid-cols-2 lg:grid-cols-4">
              {AREAS.map((a) => (
                <InfoCard key={a.title} {...a} />
              ))}
            </Reveal>
            <div className="mt-20 space-y-20 max-md:mt-12 max-md:space-y-12 sm:mt-24 sm:space-y-28">
              {FEATURES.map((f, i) => (
                <Reveal key={f.title} className={cn('grid items-center gap-10 max-md:gap-7 max-md:grid-cols-[minmax(0,1fr)] lg:grid-cols-2 lg:gap-20', i % 2 === 1 && 'lg:[&>*:first-child]:order-2')}>
                  <div>
                    <Eyebrow>{f.eyebrow}</Eyebrow>
                    <h3 className="mt-3 text-3xl font-bold tracking-[-0.025em] text-[#0f2547] sm:text-[2.2rem] sm:leading-tight">{f.title}</h3>
                    <p className="mt-4 max-w-md text-lg leading-relaxed text-slate-600">{f.body}</p>
                    <ul className="mt-6 space-y-3">
                      {f.points.map((point) => (
                        <li key={point} className="flex items-center gap-3 text-[15px] text-slate-700">
                          <Tick />
                          {point}
                        </li>
                      ))}
                    </ul>
                  </div>
                  <div className="flex min-h-[20rem] max-md:min-h-0 items-center justify-center rounded-3xl bg-[#eef3fa] p-6 max-md:p-4 sm:p-10">
                    <FeatureVisualBox visual={f.visual} />
                  </div>
                </Reveal>
              ))}
            </div>
          </div>
        </section>

        {/* GST, part by part. */}
        <section id="gst" aria-labelledby="gst-heading" className="scroll-mt-16 px-4 py-20 max-md:py-12 sm:px-6 sm:py-28">
          <div className="mx-auto max-w-6xl">
            <Reveal className="mx-auto mb-12 max-md:mb-7 max-w-3xl text-center">
              <Eyebrow>GST</Eyebrow>
              <h2 id="gst-heading" className="mt-4 text-4xl max-md:text-[1.75rem] max-md:leading-tight font-bold tracking-[-0.03em] text-[#0f2547] sm:text-5xl">
                What makes SoftdigitIMS <Marked>GST-ready</Marked>
              </h2>
            </Reveal>
            <Reveal delay={80}>
              <GstTabs ewayPlanPoint={ewayPlanPoint} />
            </Reveal>
          </div>
        </section>

        {/* One connected flow. */}
        <section id="how-it-works" aria-labelledby="flow-heading" className="scroll-mt-16 px-4 sm:px-6">
          <Reveal className="mx-auto max-w-6xl rounded-[2rem] bg-slate-50 px-6 py-14 ring-1 ring-slate-200/70 sm:px-12 sm:py-16">
            <div className="mx-auto max-w-2xl text-center">
              <Eyebrow>How it works</Eyebrow>
              <h2 id="flow-heading" className="mt-4 text-3xl font-bold tracking-[-0.03em] text-[#0f2547] sm:text-4xl">From purchase to payment, one flow</h2>
              <p className="mt-3 text-[17px] text-slate-600">Each step hands off to the next, so you do not key the same entry twice.</p>
            </div>
            <ol className="mt-12 max-md:mt-8 flex flex-col items-center gap-2 max-md:gap-5 md:flex-row md:items-start md:justify-between md:gap-0">
              {FLOW.map((step, i) => {
                const icon = FLOW_ICONS[i];
                return (
                  <li key={step.title} className="contents">
                    <div className="flex w-44 flex-col items-center text-center max-md:grid max-md:w-full max-md:grid-cols-[3.5rem_minmax(0,1fr)] max-md:gap-x-4 max-md:text-left">
                      <span className="flex h-16 w-16 max-md:row-span-2 max-md:h-14 max-md:w-14 items-center justify-center rounded-2xl bg-white text-[#173e73] shadow-[0_14px_30px_-18px_rgba(23,62,115,0.6)] ring-1 ring-slate-200" aria-hidden>
                        <Glyph name={icon} className="h-7 w-7" />
                      </span>
                      <p className="mt-4 max-md:mt-0 max-md:self-end text-lg font-semibold text-[#0f2547]">{step.title}</p>
                      <p className="mt-1 max-md:mt-0 max-md:self-start text-sm text-slate-500">{step.body}</p>
                    </div>
                    {i < FLOW.length - 1 ? (
                      <span className="rotate-90 max-md:hidden md:mt-3 md:rotate-0">
                        <FlowArrow flip={i % 2 === 1} />
                      </span>
                    ) : null}
                  </li>
                );
              })}
            </ol>
          </Reveal>
        </section>

        {/* Who it is for. */}
        <section id="who" aria-labelledby="who-heading" className="scroll-mt-16 px-4 py-20 max-md:py-12 sm:px-6 sm:py-28">
          <div className="mx-auto max-w-6xl">
            <Reveal className="mx-auto mb-12 max-md:mb-7 max-w-3xl text-center">
              <Eyebrow>Who it is for</Eyebrow>
              <h2 id="who-heading" className="mt-4 text-4xl max-md:text-[1.75rem] max-md:leading-tight font-bold tracking-[-0.03em] text-[#0f2547] sm:text-5xl">Built for businesses that move stock</h2>
            </Reveal>
            <Reveal delay={80} className="grid gap-5 max-md:gap-3 sm:grid-cols-2 lg:grid-cols-4">
              {WHO.map((w) => (
                <InfoCard key={w.title} {...w} />
              ))}
            </Reveal>
            <p className="mx-auto mt-8 max-w-3xl text-center text-[15px] leading-relaxed text-slate-600">{WHO_MANUFACTURERS}</p>
          </div>
        </section>

        {/* On the go. */}
        <section aria-labelledby="mobile-heading" className="overflow-hidden bg-[#173e73] px-4 text-white sm:px-6">
          <div className="mx-auto grid max-w-6xl items-center gap-10 py-16 lg:grid-cols-2 lg:py-0">
            <Reveal className="lg:py-20">
              <h2 id="mobile-heading" className="text-4xl font-bold tracking-[-0.03em] sm:text-5xl">Run the counter from your phone</h2>
              <p className="mt-5 max-w-md text-lg leading-relaxed text-white/75">
                It runs in the browser on any phone, tablet or computer. Bill a customer, check stock or approve an order from wherever you are.
              </p>
              <div className="mt-8 flex flex-wrap gap-3">
                <Cta href={start.href} label={start.label} style="onDark" location="mobile_band" />
              </div>
            </Reveal>
            <Reveal delay={120} className="flex items-end justify-center gap-6 lg:py-14">
              <Illustration label="Sample phone screen ringing up a sale of three items. The figures are made up.">
                <PhoneScreen />
              </Illustration>
              <div className="hidden w-64 pb-24 sm:block">
                <Illustration label="Sample low stock alerts for two items, each with an Order link. The figures are made up.">
                  <LowStockCard />
                </Illustration>
              </div>
            </Reveal>
          </div>
        </section>

        {/* Works with what they already use: the tools spread out from the product as you scroll. */}
        <IntegrationSpread
          tools={INTEGRATIONS.map((name, i) => ({ name, icon: INTEGRATION_ICONS[i] }))}
          heading={
            <Reveal>
              <Eyebrow>Integrations</Eyebrow>
              <h2 id="integrations-heading" className="mt-4 text-3xl font-bold tracking-[-0.03em] text-[#0f2547] sm:text-4xl">Works with the tools you already use</h2>
            </Reveal>
          }
          note={integrationsNote(plans)}
        />

        {/* Facts about keeping the data safe. */}
        <section id="security" aria-labelledby="security-heading" className="scroll-mt-16 bg-slate-50 px-4 py-20 max-md:py-12 sm:px-6 sm:py-28">
          <div className="mx-auto max-w-6xl">
            <Reveal className="mx-auto mb-12 max-md:mb-7 max-w-3xl text-center">
              <Eyebrow>Security and reliability</Eyebrow>
              <h2 id="security-heading" className="mt-4 text-4xl max-md:text-[1.75rem] max-md:leading-tight font-bold tracking-[-0.03em] text-[#0f2547] sm:text-5xl">Your data, kept in India and kept apart</h2>
            </Reveal>
            <Reveal delay={80}>
              <ul className="grid gap-5 max-md:gap-3 sm:grid-cols-2 lg:grid-cols-3">
                {securityPoints(growthName).map((p) => (
                  <li key={p.title}>
                    <InfoCard {...p} />
                  </li>
                ))}
              </ul>
            </Reveal>
            <p className="mt-8 text-center text-[15px] text-slate-600">
              Read how we handle your data in the <Link to="/privacy" className="font-semibold text-[#173e73] underline underline-offset-4">Privacy Policy</Link>.
            </p>
          </div>
        </section>

        <PricingSection session={session} location="landing_pricing" />

        <FaqSection />

        <FinalCtaSection session={session} />
      </main>

      <footer className="border-t border-slate-200 bg-white px-4 pb-10 pt-16 max-md:pt-10 text-sm text-slate-500 sm:px-6">
        <div className="mx-auto grid max-w-6xl gap-10 max-md:grid-cols-2 max-md:gap-x-4 max-md:gap-y-8 max-md:[&>:first-child]:col-span-2 sm:grid-cols-2 lg:grid-cols-[1.6fr_1fr_1fr_1fr]">
          <div>
            <img loading="lazy" decoding="async" src="/LandingPageLogo.svg" alt={BRAND.companyName} width={160} height={40} className="h-8 w-auto" />
            <p className="mt-4 max-w-xs">Inventory, sales, purchasing and accounts with GST, for shops, distributors, wholesalers and warehouses.</p>
          </div>
          {[
            {
              heading: 'Product',
              links: [
                { label: 'Features', href: '#features' },
                { label: 'GST', href: '#gst' },
                { label: 'Pricing', href: '#pricing' },
                { label: 'FAQ', href: '#faq' },
                { label: 'Contact us', href: '/contact' },
              ],
            },
            {
              heading: 'Account',
              links: session.signedIn
                ? [{ label: BRAND.dashboardCta, href: session.dashboardHref }]
                : [
                    { label: 'Start free trial', href: '/signup?plan=trial' },
                    { label: 'Sign in', href: '/login' },
                  ],
            },
            {
              heading: 'Legal',
              links: [
                { label: 'Privacy Policy', href: '/privacy' },
                { label: 'Terms of Service', href: '/terms' },
                { label: 'Cancellation Policy', href: '/cancellation' },
                { label: 'Delete your account', href: '/delete-account' },
              ],
            },
          ].map((col) => (
            <nav key={col.heading} aria-label={col.heading}>
              <h3 className="text-xs font-semibold uppercase tracking-[0.16em] text-[#0f2547]">{col.heading}</h3>
              <ul className="mt-4 space-y-2.5">
                {col.links.map((link) => {
                  const href = link.href.startsWith('#') || link.href.startsWith('http') ? link.href : resolveAuthHref(link.href);
                  return (
                    <li key={link.label}>
                      {href.startsWith('/') && !href.startsWith('//') ? (
                        <Link to={href} className="hover:text-[#173e73]">{link.label}</Link>
                      ) : (
                        <a href={href} className="hover:text-[#173e73]">{link.label}</a>
                      )}
                    </li>
                  );
                })}
              </ul>
            </nav>
          ))}
        </div>
        <div className="mx-auto mt-12 flex max-w-6xl flex-col gap-3 border-t border-slate-200 pt-6 text-xs sm:flex-row sm:items-center sm:justify-between">
          <p>{BRAND.copyright(year)}</p>
          <button type="button" onClick={() => openCookiePreferences(true)} className="self-start hover:text-[#173e73] sm:self-auto">
            Cookie preferences
          </button>
        </div>
      </footer>
    </div>
  );
}
