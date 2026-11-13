import { SetMetadata } from '@nestjs/common';
import type { PlanFeature } from '../../../common/plans/plan-config';

export const REQUIRES_PLAN_FEATURE_KEY = 'requiresPlanFeature';

export type PlanFeatureRequirement = {
  readonly feature: PlanFeature;
  /** Gate reads too. By default only writes are gated, so a company that downgrades can still open what it made. */
  readonly reads: boolean;
};

/**
 * Plan gating for a controller or route outside the module registry (#240):
 * PlanFeatureGuard refuses its writes (and its reads with `reads: true`) with
 * 403 PLAN_FEATURE_REQUIRED unless the company's plan allows `feature`.
 */
export const RequiresPlanFeature = (feature: PlanFeature, options: { reads?: boolean } = {}) =>
  SetMetadata(REQUIRES_PLAN_FEATURE_KEY, { feature, reads: options.reads ?? false } satisfies PlanFeatureRequirement);
