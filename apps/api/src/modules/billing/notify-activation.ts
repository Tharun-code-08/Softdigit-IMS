import { Logger } from '@nestjs/common';
import type { BillingCycle, SubscriptionPlan } from '@prisma/client';
import type { BillingDetails } from './billing-details';
import type { LifecycleOrchestratorService } from '../subscription-lifecycle/lifecycle-orchestrator.service';

const activationLogger = new Logger('SubscriptionActivation');

/** Sends the "plan activated" email and invoice to the organisation owner (fire-and-forget). */
export async function notifySubscriptionActivated(
  lifecycle: LifecycleOrchestratorService,
  companyId: string,
  payment: {
    id: string;
    plan: SubscriptionPlan;
    billingCycle: BillingCycle;
    /** What was charged: the price before GST plus the GST. */
    amountPaise: number;
    netPaise?: number | null;
    taxPaise?: number;
    gstPercent?: number;
    billingDetails?: unknown;
    periodStartsAt?: Date | null;
    periodEndsAt?: Date | null;
  },
): Promise<void> {
  const owner = await lifecycle.resolveOwnerEmail(companyId);
  if (!owner) return;
  void lifecycle.onSubscriptionActivated({
    companyId,
    ownerEmail: owner.email,
    companyName: owner.companyName,
    plan: payment.plan,
    billingCycle: payment.billingCycle,
    amountPaise: payment.amountPaise,
    netPaise: payment.netPaise ?? undefined,
    taxPaise: payment.taxPaise ?? 0,
    gstPercent: payment.gstPercent ?? 0,
    billingDetails: (payment.billingDetails ?? null) as BillingDetails | null,
    periodStartsAt: payment.periodStartsAt ?? null,
    periodEndsAt: payment.periodEndsAt ?? null,
    paymentId: payment.id,
  }).catch((err: unknown) => {
    // Fire-and-forget: a failure here must not become an unhandled rejection.
    activationLogger.error(`Activation follow-up for company ${companyId} failed: ${(err as Error)?.message ?? err}`);
  });
}
