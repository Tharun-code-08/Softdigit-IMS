import { vi } from 'vitest';
import type { api as Api } from '@/api/client';
import { resetPublicPlans } from '@/hooks/use-plan-catalogue';
import { GENERATED_CATALOGUE_2027, type Catalogue } from '@/lib/plan-catalogue';

/** Test helpers for the public pages: what GET /public/plans answers, and how a test sets it. */

export const LEGACY_CATALOGUE: Catalogue = { ...GENERATED_CATALOGUE_2027, version: 'legacy', trialDays: 7, gstPercent: 0 };

/** The reply of GET /public/plans in the API's envelope. */
export const publicPlansReply = (defaultVersion: 'legacy' | '2027', catalogue2027: Catalogue = GENERATED_CATALOGUE_2027) => ({
  data: { data: { defaultVersion, catalogues: { legacy: LEGACY_CATALOGUE, '2027': catalogue2027 } } },
});

/**
 * Sets what the public plans request does: the default version it answers, an error, or never answering (a request
 * that stays out, which is how a test sees the loading state).
 */
export function mockPublicPlans(api: Pick<typeof Api, 'get'>, behaviour: 'legacy' | '2027' | 'fail' | 'pending', catalogue2027?: Catalogue) {
  resetPublicPlans();
  const get = vi.mocked(api.get);
  if (behaviour === 'fail') get.mockRejectedValue(new Error('offline'));
  else if (behaviour === 'pending') get.mockReturnValue(new Promise(() => undefined));
  else get.mockResolvedValue(publicPlansReply(behaviour, catalogue2027));
}
