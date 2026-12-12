/**
 * The questions and answers of the public site, written once.
 *
 * Three things read this file: the landing and pricing pages (the visible FAQ), the build (the FAQPage structured data
 * in the page head, see seo-render.ts) and the tests that check the two agree. It loads in Node, so it imports nothing
 * through the "@/" alias.
 *
 * Every answer that names a plan or a price follows the plans that apply (`FaqPlans`). With `null` (the visitor's
 * plans are not known yet) those answers stay neutral and name no price.
 */
import { GENERATED_CATALOGUE_2027, formatRupees, type Catalogue, type CataloguePlan } from './plan-catalogue.ts';
import { PLAN_CATALOG, TRIAL_DAYS } from './plans.ts';
import { SUPPORT_EMAIL } from './seo.ts';

export type FaqPlans = { version: 'legacy'; trialDays: number } | { version: '2027'; catalogue: Catalogue };

export type FaqItem = {
  q: string;
  /** Plain text: the page shows it, and the structured data carries the same words. */
  a: string;
  /** A page the answer points to; the page shows it as a link under the answer, the structured data leaves it out. */
  link?: { href: string; label: string };
};

/** The plans the build var VITE_LANDING_PRICING names, for the structured data. '2027' reads the checked-in catalogue. */
export function faqPlansForBuild(version: 'legacy' | '2027'): FaqPlans {
  return version === '2027' ? { version: '2027', catalogue: GENERATED_CATALOGUE_2027 } : { version: 'legacy', trialDays: TRIAL_DAYS };
}

const lowerFirst = (text: string) => text.charAt(0).toLowerCase() + text.slice(1);

/** "3 warehouses" or "Up to 3 users" in today's plan list, as the number. */
function legacyShops(id: 'pro' | 'plus'): number | null {
  for (const feature of PLAN_CATALOG[id].features) {
    const match = /^(?:Up to )?(\d+) warehouses?$/.exec(feature.label);
    if (match) return Number(match[1]);
  }
  return null;
}

function paidPlans(catalogue: Catalogue): { starter: CataloguePlan; growth: CataloguePlan } {
  const starter = catalogue.plans.find((p) => p.id === 'PRO') ?? catalogue.plans[1];
  const growth = catalogue.plans.find((p) => p.id === 'PLUS') ?? catalogue.plans[2];
  return { starter, growth };
}

function costAnswer(plans: FaqPlans | null): string {
  if (!plans) return 'Start with a free trial, no card needed. The plans and their prices are in the pricing section of this page.';
  if (plans.version === 'legacy') {
    const { pro, plus } = PLAN_CATALOG;
    return `It is free for ${plans.trialDays} days. After that, ${pro.name} is ₹${pro.monthlyDisplay} a month and ${plus.name} is ₹${plus.monthlyDisplay} a month. Paying yearly costs less. No setup fee. Enterprise is priced for your business: ask us for a quote.`;
  }
  const { catalogue } = plans;
  const { starter, growth } = paidPlans(catalogue);
  const perYear = (plan: CataloguePlan) => `${formatRupees(plan.yearlyPaise ?? 0)} a year (${formatRupees((plan.perMonthRupees ?? 0) * 100)} a month, billed annually)`;
  return `It is free for ${catalogue.trialDays} days, no card needed. After that, ${starter.name} is ${perYear(starter)} and ${growth.name} is ${perYear(growth)}, plus ${catalogue.gstPercent}% GST. Plans are billed yearly. Enterprise is priced for your business: ask us for a quote.`;
}

function trialAnswer(plans: FaqPlans | null): string {
  if (!plans) return 'No. Start a free trial without a card, then choose a plan only if you want to keep going.';
  const days = plans.version === 'legacy' ? plans.trialDays : plans.catalogue.trialDays;
  return `No. Try it free for ${days} days without a card, then choose a plan only if you want to keep going.`;
}

function gstAnswer(plans: FaqPlans | null): string {
  if (!plans) return 'The pricing section shows how GST applies to each plan.';
  if (plans.version === 'legacy') return 'Prices are in rupees. No GST is added on top at checkout.';
  const { gstPercent } = plans.catalogue;
  return `Prices are shown before GST. ${gstPercent}% GST is added at checkout, and you receive a GST invoice for the payment.`;
}

function shopsAnswer(plans: FaqPlans | null): string {
  const base = 'Yes. Each shop and storage area keeps its own stock, and you see them all together.';
  if (!plans) return `${base} How many shops a plan allows is shown in the pricing section.`;
  if (plans.version === 'legacy') {
    const pro = legacyShops('pro');
    const plus = legacyShops('plus');
    return pro && plus ? `${base} ${PLAN_CATALOG.pro.name} allows ${pro} shops and ${PLAN_CATALOG.plus.name} allows ${plus}. Enterprise is for more.` : base;
  }
  const { starter, growth } = paidPlans(plans.catalogue);
  return `${base} ${starter.name} allows ${starter.limits.maxWarehouses} shops and ${growth.name} allows ${growth.limits.maxWarehouses}. Enterprise is for more.`;
}

function supportAnswer(plans: FaqPlans | null): string {
  if (plans?.version === '2027') {
    const { starter, growth } = paidPlans(plans.catalogue);
    if (starter.support && growth.support) {
      const line = (plan: CataloguePlan) => `${plan.name}: ${lowerFirst(plan.support!.firstReply)} and ${lowerFirst(plan.support!.training)}.`;
      return `Support is available ${starter.support.hours}. ${line(starter)} ${line(growth)} ${starter.support.dataMigration}.`;
    }
  }
  return 'Reach us from the contact page. Our team answers Monday to Saturday, 10 am to 7 pm India time.';
}

/** The FAQ for the plans that apply; `null` while they are not known. */
export function landingFaq(plans: FaqPlans | null): FaqItem[] {
  return [
    { q: 'How much does it cost?', a: costAnswer(plans) },
    { q: 'Do I need a card to start?', a: trialAnswer(plans) },
    { q: 'Do the prices include GST?', a: gstAnswer(plans) },
    {
      q: 'Can you move my existing data?',
      a: 'You can import products, customers and suppliers from an Excel or CSV sheet yourself. If you would rather have us move your data from Tally, Excel or another tool, data migration is a paid service. Tell us what you use today through Book a demo or the contact page, and we will send you a quote.',
    },
    { q: 'Can I manage more than one shop?', a: shopsAnswer(plans) },
    { q: 'What support do I get?', a: supportAnswer(plans) },
    {
      q: 'Is my data safe?',
      a: 'Your data is hosted in India, on AWS in Mumbai. Each business’s data is kept apart from every other business’s in the database, each person signs in with their own login and sees only what their role allows, and you can add a second step at sign-in. You can take a backup yourself and download your data and reports on every plan while your plan or trial is active.',
    },
    {
      q: 'Does my plan renew by itself?',
      a:
        plans?.version === '2027'
          ? 'No. A yearly plan does not renew by itself and nothing is charged automatically. You renew by hand when you are ready, and we email you reminders starting 30 days before it ends.'
          : 'No. A plan does not renew by itself and nothing is charged automatically. You renew by hand when you are ready, and we email you reminders before it ends.',
    },
    {
      q: 'What happens when my plan ends?',
      a: 'A paid plan has a 3-day grace period after its end date. After that the workspace becomes read-only: you can still sign in and view your records, but adding or changing them is paused until you renew. A free trial that ends is read-only straight away.',
    },
    {
      q: 'How do I cancel?',
      a: `Write to us at ${SUPPORT_EMAIL} and we will process it within one business day. The cancellation policy explains refunds and what happens to your data.`,
      link: { href: '/cancellation', label: 'Read the cancellation policy' },
    },
  ];
}

/** The same questions as FAQPage structured data. */
export function faqStructuredData(items: readonly FaqItem[]): object {
  return {
    '@context': 'https://schema.org',
    '@type': 'FAQPage',
    mainEntity: items.map((item) => ({ '@type': 'Question', name: item.q, acceptedAnswer: { '@type': 'Answer', text: item.a } })),
  };
}
