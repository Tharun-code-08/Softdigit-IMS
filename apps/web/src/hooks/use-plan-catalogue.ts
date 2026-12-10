import { useEffect } from 'react';
import { create } from 'zustand';
import { api } from '@/api/client';
import { apiData } from '@/lib/api-data';
import {
  GENERATED_CATALOGUE_2027,
  parsePublicPlans,
  type Catalogue,
  type PublicPlans,
} from '@/lib/plan-catalogue';
import { TRIAL_DAYS, subscriptionPricingVersion, type PricingVersion, type SubscriptionSnapshot } from '@/lib/plans';

/**
 * The single source of plan facts for the screens that sell plans.
 *
 * Which plans apply:
 * - a signed-in workspace: what its own subscription says (`subscription.pricing.version`). Pass the subscription the
 *   screen already holds; `null` while it is loading or when it failed, which reads as legacy, as today.
 * - a visitor (no subscription passed): the public catalogue's `defaultVersion` (GET /public/plans). Legacy until the
 *   answer is in, and legacy again when the request fails or the reply is not a catalogue.
 * The checked-in 2027 copy never decides the version; it is only the content to paint while the version is already
 * 2027 and the request is still out (or has failed).
 */

type PublicState = { status: 'idle' | 'loading' | 'ready' | 'failed'; data: PublicPlans | null };

const usePublicPlansStore = create<PublicState>(() => ({ status: 'idle', data: null }));
let inflight: Promise<void> | null = null;

/** Fetches GET /public/plans once; a repeat call while it is out, or after it was answered, does nothing. */
export function loadPublicPlans(): Promise<void> {
  if (usePublicPlansStore.getState().status === 'ready') return Promise.resolve();
  if (inflight) return inflight;
  usePublicPlansStore.setState({ status: 'loading' });
  inflight = (async () => {
    try {
      const parsed = parsePublicPlans(apiData(await api.get('/public/plans')));
      usePublicPlansStore.setState(parsed ? { status: 'ready', data: parsed } : { status: 'failed', data: null });
    } catch {
      usePublicPlansStore.setState({ status: 'failed', data: null });
    } finally {
      inflight = null;
    }
  })();
  return inflight;
}

/** Forget the public catalogue (tests). */
export function resetPublicPlans(): void {
  inflight = null;
  usePublicPlansStore.setState({ status: 'idle', data: null });
}

/** Starts the public catalogue request when enabled; the plan step of sign-up passes it after its own first request. */
export function usePublicPlans(enabled = true): PublicState {
  const state = usePublicPlansStore();
  useEffect(() => {
    if (enabled) void loadPublicPlans();
  }, [enabled]);
  return state;
}

type Source = {
  /** The signed-in workspace's subscription (null while it loads or failed). Omit both fields for a visitor. */
  subscription?: Pick<SubscriptionSnapshot, 'pricing'> | null;
  /** A version the caller already settled (a parent that read the subscription); wins over the rest. */
  version?: PricingVersion;
};

/** Which plans apply here; see the file comment. */
export function usePricingVersion({ subscription, version }: Source = {}): PricingVersion {
  const visitor = subscription === undefined && version === undefined;
  const { data } = usePublicPlans(visitor);
  if (version) return version;
  if (!visitor) return subscriptionPricingVersion(subscription);
  return data?.defaultVersion ?? 'legacy';
}

export type PlanCatalogueView = {
  version: PricingVersion;
  /** The 2027 catalogue (the server's when it has answered, else the checked-in copy); null under legacy, which the screens draw from PLAN_CATALOG. */
  catalogue: Catalogue | null;
  gstPercent: number;
  /** Days of the free trial. */
  trialDays: number;
  /** The public catalogue request has not been answered yet. */
  loading: boolean;
};

export function usePlanCatalogue(source: Source = {}): PlanCatalogueView {
  const version = usePricingVersion(source);
  // A signed-in screen reads the public catalogue only for its 2027 copy and GST, never to decide the version.
  const { status, data } = usePublicPlans(version === '2027');
  const catalogue = version === '2027' ? (data?.catalogues['2027'] ?? GENERATED_CATALOGUE_2027) : null;
  return {
    version,
    catalogue,
    gstPercent: catalogue?.gstPercent ?? 0,
    trialDays: catalogue?.trialDays ?? data?.catalogues.legacy.trialDays ?? TRIAL_DAYS,
    loading: status === 'idle' || status === 'loading',
  };
}
