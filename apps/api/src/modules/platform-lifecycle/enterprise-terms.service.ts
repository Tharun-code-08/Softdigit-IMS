import { Injectable, Logger } from '@nestjs/common';
import type { CompanyPlanOverride } from '@prisma/client';
import { PlanOverrideService } from '../billing/plan-override.service';
import { WorkspaceNoticesService } from '../email-senders/workspace-notices.service';

type Terms = Pick<CompanyPlanOverride, 'label' | 'maxUsers' | 'maxShops' | 'maxSkus' | 'maxIntegrations' | 'agreedYearlyPaise' | 'notes'>;

const TERM_FIELDS = ['label', 'maxUsers', 'maxShops', 'maxSkus', 'maxIntegrations', 'agreedYearlyPaise', 'notes'] as const;

/** The terms as kept in the history: the fields that make the deal, nothing else. */
export function termsOf(o: Terms | null | undefined): Record<string, unknown> | null {
  if (!o) return null;
  return Object.fromEntries(TERM_FIELDS.map((f) => [f, o[f] ?? null]));
}

/**
 * What the customer is told. The internal note is never in the mail. A limit left empty reads "As the plan".
 */
export function noticeTerms(o: Terms): [string, string | null][] {
  const limit = (n: number | null) => (n == null ? 'As the plan' : n.toLocaleString('en-IN'));
  return [
    ['Shown as', o.label ?? null],
    ['Users', limit(o.maxUsers)],
    ['Plants', limit(o.maxShops)],
    ['Products', limit(o.maxSkus)],
    ['Integrations', limit(o.maxIntegrations)],
    ['Agreed yearly price', o.agreedYearlyPaise == null ? 'As the plan' : `INR ${(o.agreedYearlyPaise / 100).toLocaleString('en-IN', { maximumFractionDigits: 2 })} + GST`],
  ];
}

/**
 * Enterprise terms changes (release 13): each change is kept in company_plan_override_history with the admin's reason,
 * and the workspace's owners, administrators and billing contact are told. A failed notice never undoes the change;
 * the history says how many people it went to.
 */
@Injectable()
export class EnterpriseTermsService {
  private readonly logger = new Logger(EnterpriseTermsService.name);

  constructor(
    private readonly overrides: PlanOverrideService,
    private readonly notices: WorkspaceNoticesService,
  ) {}

  async record(args: { companyId: string; change: 'set' | 'clear'; before: Terms | null; after: Terms | null; reason: string; adminEmail: string }) {
    const noticeSentTo = await this.notices
      .notify(args.companyId, args.change === 'clear' || !args.after ? { type: 'enterprise_terms_changed', removed: true, terms: [] } : { type: 'enterprise_terms_changed', removed: false, terms: noticeTerms(args.after) })
      .catch((err: unknown) => {
        this.logger.warn(`Enterprise terms notice for ${args.companyId} was not sent: ${(err as Error).message}`);
        return 0;
      });
    return this.overrides.recordHistory({
      companyId: args.companyId,
      change: args.change,
      before: termsOf(args.before),
      after: termsOf(args.after),
      reason: args.reason,
      changedByEmail: args.adminEmail,
      noticeSentTo,
    });
  }

  history(companyId: string) {
    return this.overrides.history(companyId);
  }
}
