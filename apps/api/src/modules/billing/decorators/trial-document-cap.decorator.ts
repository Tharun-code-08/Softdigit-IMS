import { SetMetadata } from '@nestjs/common';
import type { TrialDocumentKind } from '../../../common/plans/plan-config';

export const TRIAL_DOCUMENT_CAP_KEY = 'trialDocumentCap';

/**
 * Caps how many documents of `kind` a company on the trial may create through this route
 * (TRIAL_DOCUMENT_CAPS). PlanFeatureGuard refuses the request with 403 PLAN_LIMIT_REACHED
 * once the company has that many; paid plans are not capped.
 */
export const TrialDocumentCap = (kind: TrialDocumentKind) => SetMetadata(TRIAL_DOCUMENT_CAP_KEY, kind);
