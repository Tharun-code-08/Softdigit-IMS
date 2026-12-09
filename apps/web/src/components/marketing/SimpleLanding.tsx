import { useState, type CSSProperties, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { ArrowRight, Check, ChevronDown } from '@/components/ui/icons';
import { Reveal } from '@/components/motion';
import { BRAND } from '@/lib/brand';
import { cn } from '@/lib/cn';
import { trackCtaClick } from '@/lib/analytics';
import { ENTERPRISE_PLAN, PLAN_CATALOG, planPrice, yearlySavingsLabel, type BillingInterval, type PlanId } from '@/lib/plans';
import { TalkToUsButton } from '@/components/talk-to-us/TalkToUsButton';
import { resolveAuthHref } from '@/lib/marketing-links';
import { useLandingSession, type LandingSession } from '@/hooks/use-landing-session';
import { useCookieConsentStore } from '@/store/cookieConsentStore';
import { Glyph, type GlyphName } from './LandingIcons';
import { IntegrationSpread, LANDING_KEYFRAMES } from './LandingMotion';
import { DashboardScreen, InvoiceScreen, LowStockCard, PhoneScreen, StockScreen, WindowFrame } from './LandingScreens';
import { FAQ, FEATURES, FINAL_CTA, FLOW, GST_TABS, HERO, INTEGRATIONS, MORE, type FeatureVisual, type FormField } from './landing-copy';

/**
 * The public landing page. Brand colours only: white and slate, the navy for key
 * words, buttons and the bands, and the logo's indigo for the hand-drawn marks.
 * The product mock-ups read the navy through --lp-accent.
 */

const NAVY = '#173e73';
const THEME = { '--lp-accent': NAVY, '--lp-on-accent': '#ffffff' } as CSSProperties;

type CtaStyle = 'primary' | 'outline' | 'onDark' | 'onDarkOutline' | 'small';

/** The look of the outline link, for a button that opens the Talk to us form instead of a page. */
const OUTLINE_BUTTON =
  'inline-flex items-center justify-center gap-2 rounded-full bg-white px-6 py-3 text-[15px] font-semibold text-[#173e73] ring-1 ring-[#173e73]/30 transition hover:ring-[#173e73] focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#173e73]';

/** A sign-in / sign-up / in-page link; auth paths move to the app host on the marketing domain. */
function Cta({ href, label, style, location, className }: { href: string; label: string; style: CtaStyle; location: string; className?: string }) {
  const resolved = href.startsWith('#') ? href : resolveAuthHref(href);
  const classes = cn(
    'inline-flex items-center justify-center gap-2 rounded-full font-semibold transition focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-offset-2',
    style === 'primary' && 'bg-[#173e73] px-6 py-3 text-[15px] text-white shadow-[0_12px_24px_-12px_rgba(23,62,115,0.7)] hover:bg-[#1f4d8c] focus-visible:outline-[#173e73]',
    style === 'outline' && 'bg-white px-6 py-3 text-[15px] text-[#173e73] ring-1 ring-[#173e73]/30 hover:ring-[#173e73] focus-visible:outline-[#173e73]',
    style === 'onDark' && 'bg-white px-6 py-3 text-[15px] text-[#173e73] hover:bg-slate-100 focus-visible:outline-white',
    style === 'onDarkOutline' && 'px-6 py-3 text-[15px] text-white ring-1 ring-white/40 hover:bg-white/10 focus-visible:outline-white',
    style === 'small' && 'bg-[#173e73] px-4 py-2 text-[13px] text-white hover:bg-[#1f4d8c] focus-visible:outline-[#173e73]',
    className,
  );
  const onClick = () => trackCtaClick(href, location, label);
  const content = (
    <>
      {label}
      {style === 'primary' || style === 'onDark' ? <ArrowRight className="h-4 w-4" aria-hidden /> : null}
    </>
  );
  if (resolved.startsWith('/') && !resolved.startsWith('//')) {
    return <Link to={resolved} className={classes} onClick={onClick}>{content}</Link>;
  }
  return <a href={resolved} className={classes} onClick={onClick}>{content}</a>;
}

function Eyebrow({ children, className }: { children: ReactNode; className?: string }) {
  return <p className={cn('text-[13px] font-semibold uppercase tracking-[0.16em] text-[#173e73]', className)}>{children}</p>;
}

function Tick({ className }: { className?: string }) {
  return (
    <span className={cn('flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-[#173e73]/10 text-[#173e73]', className)} aria-hidden>
      <Check className="h-3 w-3" />
    </span>
  );
}

/** A marker stroke under a word, drawn by hand. */
function Marked({ children }: { children: ReactNode }) {
  return (
    <span className="relative inline-block whitespace-nowrap">
      <span className="relative z-10">{children}</span>
      <svg viewBox="0 0 200 20" preserveAspectRatio="none" className="absolute -bottom-[0.12em] left-[-2%] z-0 h-[0.32em] w-[104%] text-[#2d2bb8]/35" aria-hidden>
        <path d="M3 13 C 45 5, 110 4, 197 9" fill="none" stroke="currentColor" strokeWidth="9" strokeLinecap="round" />
      </svg>
    </span>
  );
}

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

function GstTabs() {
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
              'flex-1 whitespace-nowrap rounded-xl px-4 py-3 text-[13px] font-semibold uppercase tracking-wide transition sm:text-sm',
              t.id === active ? 'bg-[#173e73] text-white' : 'text-slate-600 hover:bg-slate-50 hover:text-slate-900',
            )}
          >
            {t.tab}
          </button>
        ))}
      </div>
      <div id="gst-panel" role="tabpanel" aria-labelledby={`gst-tab-${tab.id}`} className="mt-14 grid items-center gap-12 lg:grid-cols-2 lg:gap-20">
        <div className="px-4 sm:px-8">
          <FormMock fields={tab.form} />
        </div>
        <div>
          <h3 className="text-3xl font-bold tracking-[-0.025em] text-[#0f2547] sm:text-[2.2rem] sm:leading-tight">{tab.title}</h3>
          <p className="mt-4 max-w-md text-lg leading-relaxed text-slate-600">{tab.body}</p>
          <ul className="mt-6 space-y-3">
            {tab.points.map((point) => (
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
      <div className="mx-auto w-full max-w-md">
        <InvoiceScreen />
      </div>
    );
  }
  return (
    <WindowFrame className="w-full">
      <StockScreen />
    </WindowFrame>
  );
}

const FLOW_ICONS: GlyphName[] = ['clipboard', 'boxIn', 'cart', 'rupee'];
const MORE_ICONS: GlyphName[] = ['clipboard', 'warehouse', 'barcode', 'chart'];
/** Razorpay, Shopify, WooCommerce, Google Sheets, Zoho Books, Google Drive. */
const INTEGRATION_ICONS: GlyphName[] = ['card', 'bag', 'store', 'sheet', 'book', 'cloud'];
const PLAN_ORDER: PlanId[] = ['trial', 'pro', 'plus'];

/** Four lines per plan here; the full comparison lives on the pricing page after sign-in. */
function PlanCard({ id, session, billing }: { id: PlanId; session: LandingSession; billing: BillingInterval }) {
  const plan = PLAN_CATALOG[id];
  const featured = id === 'pro';
  const price = id === 'trial' ? 0 : planPrice(id, billing);
  const href = session.signedIn ? session.dashboardHref : id === 'trial' ? '/signup?plan=trial' : `/signup?plan=${id}&billing=${billing}`;
  const label = session.signedIn ? BRAND.dashboardCta : id === 'trial' ? 'Start free' : `Choose ${plan.name}`;
  return (
    <div className={cn('relative flex flex-col rounded-2xl bg-white p-7', featured ? 'ring-2 ring-[#173e73] shadow-[0_30px_60px_-40px_rgba(23,62,115,0.6)]' : 'ring-1 ring-slate-200')}>
      {featured ? <span className="absolute -top-3 left-7 rounded-full bg-[#173e73] px-3 py-1 text-[11px] font-semibold uppercase tracking-wide text-white">{plan.badge}</span> : null}
      <h3 className="text-lg font-semibold text-slate-900">{plan.name}</h3>
      <p className="mt-4 flex items-baseline gap-2">
        <span className="text-4xl font-bold tracking-tight text-slate-900">₹{price}</span>
        {id !== 'trial' && plan.originalMonthly ? <span className="text-sm text-slate-400 line-through">₹{plan.originalMonthly}</span> : null}
      </p>
      <p className="mt-1 text-sm text-slate-500">{id === 'trial' ? plan.badge : billing === 'yearly' ? 'a month, billed yearly' : 'a month, billed monthly'}</p>
      <ul className="mt-6 flex-1 space-y-3 text-[14px] text-slate-700">
        {plan.features.filter((f) => f.included).slice(0, 4).map((f) => (
          <li key={f.label} className="flex items-start gap-2.5">
            <Tick className="mt-0.5" />
            {f.label}
          </li>
        ))}
      </ul>
      <Cta href={href} label={label} style={featured ? 'primary' : 'outline'} location={`pricing_${id}`} className="mt-7 w-full" />
    </div>
  );
}

/** Not a plan to buy: the team quotes it, so its button opens the Talk to us form. */
function EnterpriseCard() {
  return (
    <div className="mx-auto mt-6 flex max-w-5xl flex-col gap-6 rounded-2xl bg-white p-7 ring-1 ring-slate-200 md:flex-row md:items-center md:justify-between">
      <div>
        <h3 className="text-lg font-semibold text-slate-900">{ENTERPRISE_PLAN.name}</h3>
        <p className="mt-1 text-2xl font-bold tracking-tight text-slate-900">{ENTERPRISE_PLAN.price}</p>
        <ul className="mt-4 grid gap-x-8 gap-y-2.5 text-[14px] text-slate-700 sm:grid-cols-2">
          {ENTERPRISE_PLAN.features.map((feature) => (
            <li key={feature} className="flex items-start gap-2.5">
              <Tick className="mt-0.5" />
              {feature}
            </li>
          ))}
        </ul>
      </div>
      <TalkToUsButton source="enterprise_card" unstyled className={cn(OUTLINE_BUTTON, 'shrink-0')}>{ENTERPRISE_PLAN.cta}</TalkToUsButton>
    </div>
  );
}

function Pricing({ session }: { session: LandingSession }) {
  const [billing, setBilling] = useState<BillingInterval>('monthly');
  return (
    <>
      <div className="mt-8 flex justify-center">
        <div role="radiogroup" aria-label="Billing" className="inline-flex items-center gap-1 rounded-full bg-white p-1 ring-1 ring-slate-200">
          {(['monthly', 'yearly'] as const).map((b) => (
            <button
              key={b}
              type="button"
              role="radio"
              aria-checked={billing === b}
              onClick={() => setBilling(b)}
              className={cn('rounded-full px-5 py-2 text-sm font-semibold transition', billing === b ? 'bg-[#173e73] text-white' : 'text-slate-600 hover:text-slate-900')}
            >
              {b === 'monthly' ? 'Monthly' : 'Yearly'}
              {b === 'yearly' ? <span className={cn('ml-2 rounded-full px-2 py-0.5 text-[11px]', billing === b ? 'bg-white/20' : 'bg-emerald-50 text-emerald-700')}>{yearlySavingsLabel()}</span> : null}
            </button>
          ))}
        </div>
      </div>
      <div className="mx-auto mt-12 grid max-w-5xl gap-6 md:grid-cols-3">
        {PLAN_ORDER.map((id) => <PlanCard key={id} id={id} session={session} billing={billing} />)}
      </div>
      <EnterpriseCard />
      <p className="mt-6 text-center text-xs text-slate-500">Prices are in rupees and exclude GST.</p>
    </>
  );
}

export function SimpleLanding() {
  const session = useLandingSession();
  const openCookiePreferences = useCookieConsentStore((state) => state.setPreferencesOpen);
  const year = new Date().getFullYear();
  const start = session.signedIn
    ? { label: BRAND.dashboardCta, href: session.dashboardHref }
    : { label: 'Start free', href: '/signup?plan=trial' };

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
                <Cta href="/signup?plan=trial" label="Start free" style="small" location="header" />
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
          <div className="relative mx-auto max-w-6xl px-4 pb-10 pt-16 text-center sm:px-6 sm:pt-24">
            <Reveal>
              <h1 id="hero-heading" className="mx-auto max-w-4xl text-[2.6rem] font-bold leading-[1.06] tracking-[-0.035em] text-[#0f2547] sm:text-[4.4rem]">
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
                <Cta href="#pricing" label="See pricing" style="outline" location="hero" />
                {!session.signedIn ? <TalkToUsButton source="demo_button" unstyled className={OUTLINE_BUTTON}>Book a demo</TalkToUsButton> : null}
              </div>
              {!session.signedIn ? (
                <ul className="mt-6 flex flex-wrap justify-center gap-x-6 gap-y-2 text-[13px] text-slate-500">
                  {HERO.reassurance.map((r) => (
                    <li key={r} className="inline-flex items-center gap-1.5">
                      <Check className="h-4 w-4 text-emerald-600" aria-hidden />
                      {r}
                    </li>
                  ))}
                </ul>
              ) : null}
            </Reveal>
            <Reveal delay={150} className="relative mx-auto mt-14 max-w-5xl text-left sm:mt-16">
              <WindowFrame>
                <DashboardScreen />
              </WindowFrame>
              <div className="absolute -bottom-10 -right-6 hidden rotate-[3deg] lg:block">
                <PhoneScreen />
              </div>
            </Reveal>
          </div>
        </section>

        {/* GST, part by part. */}
        <section id="gst" aria-labelledby="gst-heading" className="scroll-mt-16 px-4 py-20 sm:px-6 sm:py-28">
          <div className="mx-auto max-w-6xl">
            <Reveal className="mx-auto mb-12 max-w-3xl text-center">
              <Eyebrow>GST</Eyebrow>
              <h2 id="gst-heading" className="mt-4 text-4xl font-bold tracking-[-0.03em] text-[#0f2547] sm:text-5xl">
                What makes SoftdigitIMS <Marked>GST-ready</Marked>
              </h2>
            </Reveal>
            <Reveal delay={80}>
              <GstTabs />
            </Reveal>
          </div>
        </section>

        {/* One connected flow. */}
        <section id="how-it-works" aria-labelledby="flow-heading" className="scroll-mt-16 px-4 sm:px-6">
          <Reveal className="mx-auto max-w-6xl rounded-[2rem] bg-slate-50 px-6 py-14 ring-1 ring-slate-200/70 sm:px-12 sm:py-16">
            <div className="mx-auto max-w-2xl text-center">
              <Eyebrow>How it works</Eyebrow>
              <h2 id="flow-heading" className="mt-4 text-3xl font-bold tracking-[-0.03em] text-[#0f2547] sm:text-4xl">From purchase to payment, one flow</h2>
              <p className="mt-3 text-[17px] text-slate-600">Every step hands off to the next. Nothing is typed twice.</p>
            </div>
            <ol className="mt-12 flex flex-col items-center gap-2 md:flex-row md:items-start md:justify-between md:gap-0">
              {FLOW.map((step, i) => {
                const icon = FLOW_ICONS[i];
                return (
                  <li key={step.title} className="contents">
                    <div className="flex w-44 flex-col items-center text-center">
                      <span className="flex h-16 w-16 items-center justify-center rounded-2xl bg-white text-[#173e73] shadow-[0_14px_30px_-18px_rgba(23,62,115,0.6)] ring-1 ring-slate-200" aria-hidden>
                        <Glyph name={icon} className="h-7 w-7" />
                      </span>
                      <p className="mt-4 text-lg font-semibold text-[#0f2547]">{step.title}</p>
                      <p className="mt-1 text-sm text-slate-500">{step.body}</p>
                    </div>
                    {i < FLOW.length - 1 ? (
                      <span className="rotate-90 md:mt-3 md:rotate-0">
                        <FlowArrow flip={i % 2 === 1} />
                      </span>
                    ) : null}
                  </li>
                );
              })}
            </ol>
          </Reveal>
        </section>

        {/* The two jobs people do every day, one picture each. */}
        <section id="features" aria-labelledby="features-heading" className="scroll-mt-16 px-4 py-20 sm:px-6 sm:py-28">
          <div className="mx-auto max-w-6xl">
            <Reveal className="mx-auto max-w-2xl text-center">
              <Eyebrow>Features</Eyebrow>
              <h2 id="features-heading" className="mt-4 text-4xl font-bold tracking-[-0.03em] text-[#0f2547] sm:text-5xl">
                Everything a shop needs. Nothing it doesn’t.
              </h2>
            </Reveal>
            <div className="mt-16 space-y-20 sm:mt-20 sm:space-y-28">
              {FEATURES.map((f, i) => (
                <Reveal key={f.title} className={cn('grid items-center gap-10 lg:grid-cols-2 lg:gap-20', i % 2 === 1 && 'lg:[&>*:first-child]:order-2')}>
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
                  <div className="flex min-h-[20rem] items-center justify-center rounded-3xl bg-[#eef3fa] p-6 sm:p-10">
                    <FeatureVisualBox visual={f.visual} />
                  </div>
                </Reveal>
              ))}
            </div>

            {/* The rest of the box. */}
            <Reveal className="mt-24 grid gap-5 sm:grid-cols-2">
              {MORE.map((m, i) => {
                const icon = MORE_ICONS[i];
                return (
                  <div key={m.title} className="rounded-2xl bg-white p-8 ring-1 ring-slate-200 transition hover:shadow-[0_24px_50px_-36px_rgba(15,23,42,0.45)] hover:ring-slate-300">
                    <div className="flex items-center gap-3">
                      <span className="flex h-11 w-11 items-center justify-center rounded-xl bg-[#173e73]/[0.08] text-[#173e73]" aria-hidden>
                        <Glyph name={icon} className="h-5 w-5" />
                      </span>
                      <h3 className="text-xl font-semibold text-[#0f2547]">{m.title}</h3>
                    </div>
                    <p className="mt-4 text-[15px] leading-relaxed text-slate-600">{m.body}</p>
                  </div>
                );
              })}
            </Reveal>

            {/* One feature worth calling out. */}
            <Reveal className="mt-10 flex flex-col items-center gap-6 rounded-3xl bg-[#eef3fa] px-8 py-10 text-center sm:flex-row sm:text-left">
              <span className="flex h-20 w-20 shrink-0 items-center justify-center rounded-2xl bg-white text-[#173e73] shadow-[0_14px_30px_-18px_rgba(23,62,115,0.6)]" aria-hidden>
                <Glyph name="qr" className="h-10 w-10" />
              </span>
              <div className="flex-1">
                <h3 className="text-2xl font-bold tracking-[-0.02em] text-[#0f2547]">E-invoicing and e-way bills</h3>
                <p className="mt-2 text-[15px] leading-relaxed text-slate-600">Keep your invoices ready for the GST e-invoicing rules and prepare e-way bills from them. E-way bills come with Pro and Plus, e-invoicing with Plus.</p>
              </div>
              <Cta href="#pricing" label="See plans" style="primary" location="einvoice_banner" />
            </Reveal>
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
              <PhoneScreen />
              <div className="hidden w-64 pb-24 sm:block">
                <LowStockCard />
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
          note="Integrations come with the Pro and Plus plans. Backups to Google Drive are on Plus."
        />

        {/* The price, plainly. */}
        <section id="pricing" aria-labelledby="pricing-heading" className="scroll-mt-16 bg-[#eef3fa] px-4 py-20 sm:px-6 sm:py-28">
          <div className="mx-auto max-w-6xl">
            <Reveal className="mx-auto max-w-2xl text-center">
              <Eyebrow>Pricing</Eyebrow>
              <h2 id="pricing-heading" className="mt-4 text-4xl font-bold tracking-[-0.03em] text-[#0f2547] sm:text-5xl">
                Simple pricing. <span className="text-[#173e73]"><Marked>No surprises.</Marked></span>
              </h2>
              <p className="mt-4 text-lg text-slate-600">Start free and upgrade when your team grows. No setup fee.</p>
            </Reveal>
            <Reveal delay={80}>
              <Pricing session={session} />
            </Reveal>
          </div>
        </section>

        {/* What still holds people back. */}
        <section id="faq" aria-labelledby="faq-heading" className="scroll-mt-16 px-4 py-20 sm:px-6 sm:py-28">
          <div className="mx-auto grid max-w-6xl gap-12 lg:grid-cols-[1fr_1.7fr]">
            <Reveal>
              <Eyebrow>FAQ</Eyebrow>
              <h2 id="faq-heading" className="mt-4 text-4xl font-bold tracking-[-0.03em] text-[#0f2547] sm:text-5xl">Questions, answered</h2>
            </Reveal>
            <Reveal delay={80}>
              <div className="divide-y divide-slate-200 border-y border-slate-200">
                {FAQ.map((item) => (
                  <details key={item.q} className="group">
                    <summary className="flex cursor-pointer list-none items-center justify-between gap-4 py-5 text-[17px] font-semibold [&::-webkit-details-marker]:hidden">
                      {item.q}
                      <ChevronDown className="h-5 w-5 shrink-0 text-slate-400 transition group-open:rotate-180" aria-hidden />
                    </summary>
                    <p className="-mt-1 pb-5 text-[15px] leading-relaxed text-slate-600">{item.a}</p>
                  </details>
                ))}
              </div>
            </Reveal>
          </div>
        </section>

        {/* One last ask. */}
        <section aria-labelledby="final-heading" className="px-4 pb-20 sm:px-6 sm:pb-28">
          <Reveal className="relative mx-auto flex max-w-6xl flex-col items-start gap-8 overflow-hidden rounded-[2rem] bg-[#173e73] px-8 py-14 text-white sm:px-14 md:flex-row md:items-center md:justify-between">
            <div className="absolute -right-16 -top-16 h-64 w-64 rounded-full bg-white/[0.06]" aria-hidden />
            <div className="relative">
              <h2 id="final-heading" className="text-3xl font-bold tracking-[-0.03em] sm:text-4xl">{FINAL_CTA.title}</h2>
              <p className="mt-3 text-lg text-white/75">{session.signedIn ? 'Your workspace is ready.' : FINAL_CTA.body}</p>
            </div>
            <div className="relative flex flex-wrap gap-3">
              <Cta href={start.href} label={start.label} style="onDark" location="final_cta" />
              {!session.signedIn ? <Cta href="#pricing" label="See pricing" style="onDarkOutline" location="final_cta" /> : null}
            </div>
          </Reveal>
        </section>
      </main>

      <footer className="border-t border-slate-200 bg-white px-4 pb-10 pt-16 text-sm text-slate-500 sm:px-6">
        <div className="mx-auto grid max-w-6xl gap-10 sm:grid-cols-2 lg:grid-cols-[1.6fr_1fr_1fr_1fr]">
          <div>
            <img src="/LandingPageLogo.svg" alt={BRAND.companyName} width={160} height={40} className="h-8 w-auto" />
            <p className="mt-4 max-w-xs">Inventory, billing and GST for shops, distributors and retail chains.</p>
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
