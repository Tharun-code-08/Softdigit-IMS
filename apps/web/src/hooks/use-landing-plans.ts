import { GENERATED_CATALOGUE_2027, type Catalogue } from '@/lib/plan-catalogue';
import { TRIAL_DAYS, type PricingVersion } from '@/lib/plans';
import { type FaqPlans } from '@/lib/landing-faq';
import { usePublicPlans } from '@/hooks/use-plan-catalogue';

/**
 * Which plans the public pages (landing, pricing) show, and where that answer comes from.
 *
 * - while GET /public/plans is out: `loading`. The pages draw a neutral skeleton and name no price or plan.
 * - the request answered: the catalogue of its `defaultVersion` (the plans the checkout charges).
 * - the request failed or the reply is not a catalogue: the version the build var VITE_LANDING_PRICING names
 *   ('legacy' unless it says '2027'), with the checked-in copy of the 2027 catalogue when that version is 2027.
 */
export type LandingPlans =
  | { status: 'loading' }
  | {
      status: 'ready';
      /** `server` when the catalogue request answered, `fallback` when the build var decided. */
      source: 'server' | 'fallback';
      version: PricingVersion;
      /** The 2027 catalogue; null under legacy, which the pages draw from PLAN_CATALOG. */
      catalogue: Catalogue | null;
      trialDays: number;
      /** What the paid plans are called: Pro and Plus, or Starter and Growth. */
      names: { starter: string; growth: string };
      faq: FaqPlans;
    };

/** The version the build falls back to when the catalogue request fails. */
export function fallbackVersion(raw: string | undefined = import.meta.env.VITE_LANDING_PRICING): PricingVersion {
  return raw?.trim() === '2027' ? '2027' : 'legacy';
}

export function useLandingPlans(): LandingPlans {
  const { status, data } = usePublicPlans();
  if (status === 'idle' || status === 'loading') return { status: 'loading' };

  const source = status === 'ready' && data ? 'server' : 'fallback';
  const version = source === 'server' && data ? data.defaultVersion : fallbackVersion();
  if (version === '2027') {
    const catalogue = (source === 'server' && data ? data.catalogues['2027'] : null) ?? GENERATED_CATALOGUE_2027;
    const starter = catalogue.plans.find((plan) => plan.id === 'PRO')?.name ?? 'Starter';
    const growth = catalogue.plans.find((plan) => plan.id === 'PLUS')?.name ?? 'Growth';
    return {
      status: 'ready',
      source,
      version,
      catalogue,
      trialDays: catalogue.trialDays,
      names: { starter, growth },
      faq: { version: '2027', catalogue },
    };
  }
  const trialDays = (source === 'server' && data ? data.catalogues.legacy.trialDays : null) ?? TRIAL_DAYS;
  return { status: 'ready', source, version, catalogue: null, trialDays, names: { starter: 'Pro', growth: 'Plus' }, faq: { version: 'legacy', trialDays } };
}
