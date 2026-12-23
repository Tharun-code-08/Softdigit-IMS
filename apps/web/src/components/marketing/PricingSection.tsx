import { useState, type ReactNode } from 'react';
import { Reveal } from '@/components/motion';
import { TalkToUsButton } from '@/components/talk-to-us/TalkToUsButton';
import { WhatsAppButton } from '@/components/talk-to-us/WhatsAppButton';
import { X } from '@/components/ui/icons';
import { useLandingPlans, type LandingPlans } from '@/hooks/use-landing-plans';
import { BRAND } from '@/lib/brand';
import { cn } from '@/lib/cn';
import { activeLaunchOffer, launchOfferText } from '@/lib/launch-offer';
import {
  formatRupees,
  limitLines,
  supportLines,
  yearlyLine,
  type Catalogue,
  type CataloguePlan,
} from '@/lib/plan-catalogue';
import {
  ENTERPRISE_PLAN,
  PLAN_CATALOG,
  planPrice,
  yearlySavingsLabel,
  type BillingInterval,
  type PlanId,
} from '@/lib/plans';
import type { LandingSession } from '@/hooks/use-landing-session';
import { Cta, Eyebrow, Marked, OUTLINE_BUTTON, Tick } from './landing-parts';
import {
  catalogueComparison,
  catalogueSupportTable,
  isUnsafeLegacyLine,
  legacyComparison,
  type PlanTable,
  type TableCell,
} from './pricing-model';

/**
 * The pricing section of the landing page and of the public /pricing page: four cards (Trial, the two paid plans and
 * Enterprise), the launch ribbon when the offer is on, a comparison table and the support table.
 *
 * Which plans it shows (see use-landing-plans.ts): nothing but a skeleton while the plan catalogue loads, then the
 * catalogue's default version, or the build's fallback version when the request fails. It never shows a price the
 * checkout does not charge.
 */

/**
 * Height reserved for the cards while the catalogue loads, so the page below does not jump when they arrive. The cards of
 * the 2027 plans are the tallest; these are measured with the 2027 catalogue at 375, 768, 1024 and 1280 px wide (one column
 * below 1024 px, three above). Re-measure when the catalogue's lists grow.
 */
const CARDS_RESERVE = 'min-h-[200rem] lg:min-h-[78rem]';

type Location = 'landing_pricing' | 'pricing_page';

function LaunchRibbon() {
  const offer = activeLaunchOffer();
  if (!offer) return null;
  return (
    <p className="mx-auto mb-8 max-w-3xl rounded-2xl bg-[#173e73] px-5 py-3 text-center text-[15px] font-semibold leading-snug text-white shadow-[0_14px_30px_-18px_rgba(23,62,115,0.8)]">
      {launchOfferText(offer.code)}
    </p>
  );
}

function CellView({ cell }: { cell: TableCell }) {
  if (typeof cell === 'string') return <>{cell}</>;
  return (
    <ul className="space-y-1.5">
      {cell.map((line) => (
        <li key={line}>{line}</li>
      ))}
    </ul>
  );
}

/**
 * A table of plans that stays readable on a phone: it scrolls sideways inside its own box (the page itself never
 * scrolls sideways) and the first column stays in view.
 */
export function PlanTableView({ table }: { table: PlanTable }) {
  return (
    <div
      role="region"
      aria-label={table.caption}
      tabIndex={0}
      className="overflow-x-auto rounded-2xl bg-white ring-1 ring-slate-200 focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#173e73]"
    >
      <table data-mobile="off" className="w-full min-w-[40rem] border-separate border-spacing-0 text-left text-[13px] text-slate-700">
        <caption className="sr-only">{table.caption}</caption>
        <thead>
          <tr>
            <th scope="col" className="sticky left-0 z-10 w-28 border-b border-slate-200 bg-white px-4 py-3 text-[12px] font-semibold uppercase tracking-wide text-slate-500 sm:w-36">
              <span className="sr-only">Feature</span>
            </th>
            {table.columns.map((name) => (
              <th key={name} scope="col" className="border-b border-slate-200 px-4 py-3 text-[15px] font-semibold text-[#0f2547]">
                {name}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {table.rows.map((row, i) => (
            <tr key={row.label}>
              <th
                scope="row"
                className={cn('sticky left-0 z-10 bg-white px-4 py-3 align-top text-[13px] font-semibold text-slate-900', i < table.rows.length - 1 && 'border-b border-slate-100')}
              >
                {row.label}
              </th>
              {row.cells.map((cell, j) => (
                <td key={`${row.label}-${j}`} className={cn('px-4 py-3 align-top', i < table.rows.length - 1 && 'border-b border-slate-100')}>
                  <CellView cell={cell} />
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function CardShell({ featured, name, badge, children }: { featured?: boolean; name: string; badge?: string | null; children: ReactNode }) {
  return (
    <article
      aria-label={name}
      className={cn('relative flex h-full flex-col rounded-2xl bg-white p-6', featured ? 'ring-2 ring-[#173e73] shadow-[0_30px_60px_-40px_rgba(23,62,115,0.6)]' : 'ring-1 ring-slate-200')}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-xl font-semibold text-[#0f2547]">{name}</h3>
        {badge ? (
          <span className={cn('rounded-full px-2.5 py-1 text-[11px] font-semibold', featured ? 'bg-[#173e73] text-white' : 'bg-[#173e73]/[0.08] text-[#173e73]')}>{badge}</span>
        ) : null}
      </div>
      {children}
    </article>
  );
}

function BulletList({ lines, muted }: { lines: string[]; muted?: boolean }) {
  return (
    <ul className="space-y-2.5 text-[13px] text-slate-700">
      {lines.map((line) => (
        <li key={line} className={cn('flex items-start gap-2.5', muted && 'text-slate-500')}>
          {muted ? <X className="mt-0.5 h-4 w-4 shrink-0 text-slate-400" aria-hidden /> : <Tick className="mt-0.5" />}
          <span>{line}</span>
        </li>
      ))}
    </ul>
  );
}

function CardTitle({ children }: { children: ReactNode }) {
  return <h4 className="mb-2.5 mt-5 text-[11px] font-semibold uppercase tracking-[0.14em] text-slate-500">{children}</h4>;
}

/** Start (or Go to Dashboard when signed in) and Book a demo, the same on every plan. */
function CardActions({ id, label, href, primary, session, location }: { id: string; label: string; href: string; primary: boolean; session: LandingSession; location: Location }) {
  const start = session.signedIn ? { label: BRAND.dashboardCta, href: session.dashboardHref } : { label, href };
  return (
    <div className="mt-7 flex flex-col gap-2.5">
      <Cta href={start.href} label={start.label} style={primary ? 'primary' : 'outline'} location={location} plan={id} className="w-full" />
      <TalkToUsButton source="pricing_page" analyticsSource={`${location}_${id}`} unstyled className={cn(OUTLINE_BUTTON, 'w-full')}>
        Book a demo
      </TalkToUsButton>
    </div>
  );
}

/** Not a plan to buy: the team quotes it, so its button opens the Talk to us form. A wide card under the three plans. */
function EnterpriseCard({ name, price, summary, included, location }: { name: string; price: string; summary: string; included: readonly string[]; location: Location }) {
  return (
    <article aria-label={name} className="flex flex-col gap-6 rounded-2xl bg-white p-6 ring-1 ring-slate-200 md:flex-row md:items-center md:justify-between md:gap-10">
      <div className="md:w-1/3">
        <div className="flex flex-wrap items-center gap-2">
          <h3 className="text-xl font-semibold text-[#0f2547]">{name}</h3>
          <span className="rounded-full bg-[#173e73]/[0.08] px-2.5 py-1 text-[11px] font-semibold text-[#173e73]">Custom</span>
        </div>
        <p className="mt-3 text-3xl font-bold tracking-tight text-[#0f2547]">{price}</p>
        <p className="mt-1 text-[13px] text-slate-500">{summary}</p>
      </div>
      <ul className="grid flex-1 gap-x-8 gap-y-2.5 text-[13px] text-slate-700 sm:grid-cols-2">
        {included.map((line) => (
          <li key={line} className="flex items-start gap-2.5">
            <Tick className="mt-0.5" />
            <span>{line}</span>
          </li>
        ))}
      </ul>
      <TalkToUsButton source="enterprise_card" analyticsSource={`${location}_enterprise`} unstyled className={cn(OUTLINE_BUTTON, 'shrink-0')}>
        {ENTERPRISE_PLAN.cta}
      </TalkToUsButton>
    </article>
  );
}

function CataloguePlanCard({ plan, catalogue, session, location }: { plan: CataloguePlan; catalogue: Catalogue; session: LandingSession; location: Location }) {
  const featured = plan.id === 'PRO';
  const id = plan.id.toLowerCase();
  const href = plan.id === 'TRIAL' ? '/signup?plan=trial' : `/signup?plan=${id}&billing=yearly`;
  const label = plan.id === 'TRIAL' ? `Start ${catalogue.trialDays}-day free trial` : `Get ${plan.name}`;
  const support = supportLines(plan.support);
  return (
    <CardShell featured={featured} name={plan.name} badge={plan.badge}>
      <div className="mt-5">
        {plan.id === 'TRIAL' ? (
          <p className="text-4xl font-bold tracking-tight text-[#0f2547]">
            ₹0 <span className="text-[15px] font-medium text-slate-500">free for {catalogue.trialDays} days</span>
          </p>
        ) : (
          <>
            <p className="text-4xl font-bold tracking-tight text-[#0f2547]">
              {formatRupees((plan.perMonthRupees ?? 0) * 100)}{' '}
              <span className="block text-[15px] font-medium text-slate-500">a month, billed annually</span>
            </p>
            <p className="mt-1 text-[13px] font-medium text-slate-700">{yearlyLine(plan)}</p>
          </>
        )}
      </div>
      <CardTitle>Limits</CardTitle>
      <BulletList lines={limitLines(plan.limits)} />
      <CardTitle>Included</CardTitle>
      <BulletList lines={plan.included} />
      {plan.notIncluded.length > 0 ? <div className="mt-3"><BulletList lines={plan.notIncluded} muted /></div> : null}
      {support.length > 0 ? (
        <>
          <CardTitle>Support</CardTitle>
          <BulletList lines={support} />
        </>
      ) : null}
      <div className="flex-1" />
      <CardActions id={id} label={label} href={href} primary={featured} session={session} location={location} />
    </CardShell>
  );
}

function Cards2027({ catalogue, session, location }: { catalogue: Catalogue; session: LandingSession; location: Location }) {
  return (
    <div className={cn('space-y-6', CARDS_RESERVE)}>
      <div className="grid gap-6 lg:grid-cols-3">
        {catalogue.plans.map((plan) => (
          <CataloguePlanCard key={plan.id} plan={plan} catalogue={catalogue} session={session} location={location} />
        ))}
      </div>
      <EnterpriseCard name={catalogue.enterprise.name} price="Custom price" summary={catalogue.enterprise.summary} included={catalogue.enterprise.included} location={location} />
    </div>
  );
}

const LEGACY_ORDER: PlanId[] = ['trial', 'pro', 'plus'];

function LegacyPlanCard({ id, billing, session, location }: { id: PlanId; billing: BillingInterval; session: LandingSession; location: Location }) {
  const plan = PLAN_CATALOG[id];
  const featured = id === 'pro';
  const price = id === 'trial' ? 0 : planPrice(id, billing);
  const included = plan.features.filter((f) => f.included && !isUnsafeLegacyLine(f.label)).map((f) => f.label);
  const notIncluded = plan.features.filter((f) => !f.included).map((f) => f.label);
  const href = id === 'trial' ? '/signup?plan=trial' : `/signup?plan=${id}&billing=${billing}`;
  return (
    <CardShell featured={featured} name={plan.name} badge={plan.badge}>
      <p className="mt-5 flex items-baseline gap-2">
        <span className="text-4xl font-bold tracking-tight text-[#0f2547]">₹{price}</span>
        {id !== 'trial' && plan.originalMonthly ? <span className="text-sm text-slate-400 line-through">₹{plan.originalMonthly}</span> : null}
      </p>
      <p className="mt-1 text-[13px] text-slate-500">{id === 'trial' ? plan.badge : billing === 'yearly' ? 'a month, billed yearly' : 'a month, billed monthly'}</p>
      <CardTitle>Included</CardTitle>
      <BulletList lines={included} />
      {notIncluded.length > 0 ? <div className="mt-3"><BulletList lines={notIncluded} muted /></div> : null}
      <div className="flex-1" />
      <CardActions id={id} label={id === 'trial' ? 'Start free trial' : `Choose ${plan.name}`} href={href} primary={featured} session={session} location={location} />
    </CardShell>
  );
}

/** Today's plans: monthly or yearly, as the cards were before the 2027 plans. */
function CardsLegacy({ session, location }: { session: LandingSession; location: Location }) {
  const [billing, setBilling] = useState<BillingInterval>('monthly');
  return (
    <>
      <div className="mb-8 max-md:mb-6 flex justify-center">
        <div role="radiogroup" aria-label="Billing" className="inline-flex items-center gap-1 rounded-full bg-white p-1 ring-1 ring-slate-200">
          {(['monthly', 'yearly'] as const).map((b) => (
            <button
              key={b}
              type="button"
              role="radio"
              aria-checked={billing === b}
              onClick={() => setBilling(b)}
              className={cn('rounded-full px-5 py-2 max-md:min-h-10 text-sm font-semibold transition focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#173e73]', billing === b ? 'bg-[#173e73] text-white' : 'text-slate-600 hover:text-slate-900')}
            >
              {b === 'monthly' ? 'Monthly' : 'Yearly'}
              {b === 'yearly' ? <span className={cn('ml-2 rounded-full px-2 py-0.5 text-[11px]', billing === b ? 'bg-white/20' : 'bg-emerald-50 text-emerald-700')}>{yearlySavingsLabel()}</span> : null}
            </button>
          ))}
        </div>
      </div>
      <div className={cn('space-y-6 max-md:min-h-0!', CARDS_RESERVE)}>
        <div className="grid gap-6 lg:grid-cols-3">
          {LEGACY_ORDER.map((id) => (
            <LegacyPlanCard key={id} id={id} billing={billing} session={session} location={location} />
          ))}
        </div>
        <EnterpriseCard name={ENTERPRISE_PLAN.name} price={ENTERPRISE_PLAN.price} summary={ENTERPRISE_PLAN.note} included={ENTERPRISE_PLAN.features} location={location} />
      </div>
    </>
  );
}

/** Shapes where the cards will be. Names no price and no plan. */
export function PricingSkeleton() {
  return (
    <div role="status" aria-busy="true" aria-live="polite">
      <span className="sr-only">Loading plans…</span>
      <div className={cn('space-y-6 motion-safe:animate-pulse', CARDS_RESERVE)} aria-hidden>
        <div className="grid gap-6 lg:grid-cols-3">
          {[0, 1, 2].map((i) => (
            <div key={i} className="flex h-[58rem] flex-col rounded-2xl bg-white p-6 ring-1 ring-slate-200 md:h-[54rem] lg:h-[66rem]">
              <div className="h-6 w-28 rounded-full bg-[#173e73]/[0.08]" />
              <div className="mt-6 h-10 w-44 rounded-full bg-[#173e73]/[0.08]" />
              <div className="mt-3 h-3 w-32 rounded-full bg-[#173e73]/[0.08]" />
              <div className="mt-8 space-y-3">
                {[0, 1, 2, 3, 4, 5].map((n) => (
                  <div key={n} className="h-3 rounded-full bg-[#173e73]/[0.06]" style={{ width: `${88 - n * 6}%` }} />
                ))}
              </div>
              <div className="flex-1" />
              <div className="mt-8 h-12 rounded-full bg-[#173e73]/[0.08]" />
            </div>
          ))}
        </div>
        <div className="h-[26rem] rounded-2xl bg-white ring-1 ring-slate-200 md:h-[18rem] lg:h-[10.5rem]" />
      </div>
    </div>
  );
}

function subtitle(plans: LandingPlans): string {
  if (plans.status === 'ready' && plans.version === '2027') {
    return 'Start free and upgrade when your team grows. Plans are billed yearly, and GST is added at checkout.';
  }
  if (plans.status === 'ready') return 'Start free and upgrade when your team grows. No setup fee.';
  return 'Start free and upgrade when your team grows.';
}

function gstNote(plans: LandingPlans): string | null {
  if (plans.status !== 'ready') return null;
  if (plans.version === '2027' && plans.catalogue) return `Prices are in rupees and before GST. ${plans.catalogue.gstPercent}% GST is added at checkout.`;
  return 'Prices are in rupees.';
}

type PricingSectionProps = {
  session: LandingSession;
  location: Location;
  /** The page title is this section's heading on /pricing (h1); on the landing page it is a section heading (h2). */
  headingLevel?: 'h1' | 'h2';
};

export function PricingSection({ session, location, headingLevel = 'h2' }: PricingSectionProps) {
  const plans = useLandingPlans();
  const Heading = headingLevel;
  const comparison = plans.status === 'ready' ? (plans.catalogue ? catalogueComparison(plans.catalogue) : legacyComparison()) : null;
  const support = plans.status === 'ready' && plans.catalogue ? catalogueSupportTable(plans.catalogue) : null;
  const note = gstNote(plans);

  return (
    <section id="pricing" aria-labelledby="pricing-heading" className="scroll-mt-16 bg-[#eef3fa] px-4 py-20 max-md:py-12 sm:px-6 sm:py-28">
      <div className="mx-auto max-w-6xl">
        <Reveal className="mx-auto mb-12 max-w-2xl text-center">
          <Eyebrow>Pricing</Eyebrow>
          <Heading id="pricing-heading" className="mt-4 text-4xl font-bold tracking-[-0.03em] text-[#0f2547] sm:text-5xl">
            Simple pricing. <span className="text-[#173e73]"><Marked>No surprises.</Marked></span>
          </Heading>
          <p className="mt-4 text-lg text-slate-600">{subtitle(plans)}</p>
        </Reveal>

        <LaunchRibbon />

        {plans.status === 'loading' ? (
          <PricingSkeleton />
        ) : plans.catalogue ? (
          <Cards2027 catalogue={plans.catalogue} session={session} location={location} />
        ) : (
          <CardsLegacy session={session} location={location} />
        )}

        {note ? <p className="mt-6 text-center text-xs text-slate-500">{note}</p> : null}

        {comparison ? (
          <div className="mt-16">
            <h3 className="text-2xl font-bold tracking-[-0.02em] text-[#0f2547]">Compare the plans</h3>
            <div className="mt-5">
              <PlanTableView table={comparison} />
            </div>
          </div>
        ) : null}

        {support ? (
          <div className="mt-12">
            <h3 className="text-2xl font-bold tracking-[-0.02em] text-[#0f2547]">Support</h3>
            <div className="mt-5">
              <PlanTableView table={support} />
            </div>
            <p className="mt-3 text-[13px] text-slate-500">Enterprise customers get a written reply-time agreement.</p>
          </div>
        ) : null}

        <div className="mt-12 flex flex-col items-center gap-3 text-center">
          <p className="text-[15px] text-slate-600">Not sure which plan fits? Book a live demo and we will go through it with you.</p>
          <div className="flex flex-wrap items-center justify-center gap-3">
            <TalkToUsButton source="pricing_page" analyticsSource={`${location}_help`} unstyled className={OUTLINE_BUTTON}>
              Book a live demo
            </TalkToUsButton>
            <WhatsAppButton location={location} className="h-[46px] rounded-full px-6 text-[15px] font-semibold text-[#173e73]" />
          </div>
        </div>
      </div>
    </section>
  );
}
