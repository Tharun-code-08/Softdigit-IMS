import { CanActivate, ExecutionContext, ForbiddenException, Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { MODULE_REGISTRY, type ModuleKey } from '../../../common/config/module-registry';
import { REQUIRES_MODULE_KEY } from '../../../common/config/requires-module.decorator';
import { entitledTo } from '../../../common/plans/feature-grants';
import { lowestPaidPlanWith, planNeededFor, TRIAL_DOCUMENT_CAPS, type PlanFeature, type TrialDocumentKind } from '../../../common/plans/plan-config';
import type { RequestUser } from '../../../common/types/request-user';
import { REQUIRES_PLAN_FEATURE_KEY, type PlanFeatureRequirement } from '../decorators/requires-plan-feature.decorator';
import { TRIAL_DOCUMENT_CAP_KEY } from '../decorators/trial-document-cap.decorator';
import { SubscriptionService } from '../subscription.service';

/** What a gated feature is called in the refusal. */
const FEATURE_LABELS: Partial<Record<PlanFeature, string>> = {
  integrations: 'Integrations',
  audit_rbac: 'Audit logging',
  supplier_portal: 'The supplier portal',
  pos: 'The point of sale',
  accounting_standard: 'This accounting feature',
  accounting_advanced: 'This accounting feature',
  gst_returns: 'GST returns',
  einvoicing: 'E-invoicing',
  enterprise_reports: 'Enterprise reports',
  customization: 'Customization',
  report_export: 'Downloading reports',
};

const READ_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

/**
 * Plan gating for every write route of a plan-gated module (#240). The module
 * comes from the route's @RequiresModule tag and its plan feature from the
 * module registry (`planGate`), so a new route in a gated module is covered
 * without its service remembering to call assertFeature.
 *
 * A controller outside the registry names its feature with @RequiresPlanFeature
 * instead, as the integrations and audit controllers do.
 *
 * Reads are left to the services, so a company that downgrades can still open
 * the documents it created on a higher plan; only a feature whose reads are the
 * feature (audit logs) gates them, with `reads: true`. Runs after
 * SubscriptionWriteGuard, which handles expired subscriptions; this guard only
 * checks the plan tier.
 */
@Injectable()
export class PlanFeatureGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly subscriptions: SubscriptionService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    if (context.getType() !== 'http') return true;
    const req = context.switchToHttp().getRequest<{ method: string; user?: RequestUser }>();
    const targets = [context.getHandler(), context.getClass()];
    // A route outside the module registry names its feature (#240); else its module's plan gate applies.
    const explicit = this.reflector.getAllAndOverride<PlanFeatureRequirement | undefined>(REQUIRES_PLAN_FEATURE_KEY, targets);
    const key = this.reflector.getAllAndOverride<ModuleKey | undefined>(REQUIRES_MODULE_KEY, targets);
    const feature = explicit?.feature ?? (key ? MODULE_REGISTRY[key].planGate : null);
    const cap = this.reflector.get<TrialDocumentKind | undefined>(TRIAL_DOCUMENT_CAP_KEY, context.getHandler());
    if (!feature && !cap) return true;
    if (READ_METHODS.has(req.method) && !explicit?.reads) return true;
    // Public routes and platform-wide users have no tenant plan to apply.
    const companyId = req.user?.companyId;
    if (!companyId) return true;

    const { plan, grants } = await this.subscriptions.entitlements(companyId);
    // The trial's document caps (TRIAL_DOCUMENT_CAPS); paid plans have none.
    if (cap && plan === 'TRIAL') {
      const { limit, label } = TRIAL_DOCUMENT_CAPS[cap];
      if ((await this.subscriptions.trialDocumentCount(companyId, cap)) >= limit) {
        throw new ForbiddenException({
          code: 'PLAN_LIMIT_REACHED',
          message: `The trial allows up to ${limit} ${label}. Subscribe to add more.`,
          details: { limit, plan, document: cap },
        });
      }
    }
    if (feature && plan && !entitledTo(plan, feature, grants)) {
      // Named after what is enforced: the explicit feature, else the module.
      const label = !explicit && key ? MODULE_REGISTRY[key].label : (FEATURE_LABELS[feature] ?? feature);
      throw new ForbiddenException({
        code: 'PLAN_FEATURE_REQUIRED',
        message: `${label} requires ${planNeededFor(feature)}. Upgrade from Settings → Upgrade.`,
        // In details, which the exception filter passes to the client.
        details: { feature, ...(key ? { module: key } : {}), plan, requiredPlan: lowestPaidPlanWith(feature) },
      });
    }
    return true;
  }
}
