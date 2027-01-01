import { Processor, WorkerHost } from '@nestjs/bullmq';
import { Logger } from '@nestjs/common';
import { Job } from 'bullmq';
import { isClosedOnRequest } from '../../common/auth/account-deletion';
import { MailService } from '../../common/mail/mail.service';
import { FeatureFlagsService } from '../../common/workflow-engine/ops/feature-flags.service';
import { PrismaService } from '../../prisma/prisma.service';
import { EngagementTrackerService } from './engagement-tracker.service';
import { LifecycleOrchestratorService } from './lifecycle-orchestrator.service';
import { PlatformLifecycleMailService } from './platform-lifecycle-mail.service';
import { applyDuePlanSwitches } from './plan-switch';
import { SUBSCRIPTION_LIFECYCLE_QUEUE } from './subscription-lifecycle.constants';
import { TenantContext } from '../../common/tenant/tenant-context';

@Processor(SUBSCRIPTION_LIFECYCLE_QUEUE)
export class SubscriptionLifecycleProcessor extends WorkerHost {
  private readonly logger = new Logger(SubscriptionLifecycleProcessor.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly mail: MailService,
    private readonly engagement: EngagementTrackerService,
    private readonly lifecycleMail: PlatformLifecycleMailService,
    private readonly orchestrator: LifecycleOrchestratorService,
    private readonly flags: FeatureFlagsService,
  ) {
    super();
  }

  /**
   * Background job with no request: system access is explicit rather than the
   * implicit no-context fallback (#239).
   */
  process(_job: Job) {
    return TenantContext.runWithSystemAccess(() => this.handle(_job));
  }

  private async handle(_job: Job) {
    void _job;
    // Not an email job: a plan paid for in advance must start on time even where mail is not set up.
    try {
      const switched = await applyDuePlanSwitches(this.prisma);
      if (switched.length > 0) this.logger.log(`Started the paid-for plan of ${switched.length} workspace(s)`);
    } catch (err) {
      this.logger.error(`Plan switch run failed: ${(err as Error).message}`);
    }
    const today = new Date();
    // Shop health and trial expiry are not email: they must run even where mail is not set up, or the Health page
    // goes stale and trials never end.
    await this.engagement.runDailySnapshot(today);
    const expiredTrialIds = await this.engagement.expireTrialsPastEnd(today);

    if (!this.mail.isConfigured()) {
      this.logger.warn(`Lifecycle emails skipped: SMTP not configured (health recorded, ${expiredTrialIds.length} trial(s) ended)`);
      return { sent: 0, skipped: 'SMTP not configured', trialsEnded: expiredTrialIds.length };
    }

    // One failing company or email must not stop the rest of the run.
    let failed = 0;
    for (const companyId of expiredTrialIds) {
      try {
        const owner = await this.orchestrator.resolveOwnerEmail(companyId);
        if (owner) {
          await this.orchestrator.onTrialExpired({
            companyId,
            ownerEmail: owner.email,
            companyName: owner.companyName,
          });
        }
      } catch (err) {
        failed += 1;
        this.logger.error(`Trial-ended email for company ${companyId} failed: ${(err as Error).message}`);
      }
    }

    const companies = await this.prisma.company.findMany({
      where: { isActive: true },
      select: {
        id: true,
        companyName: true,
        subscriptionPlan: true,
        subscriptionStatus: true,
        trialStartsAt: true,
        trialEndsAt: true,
        subscriptionEndsAt: true,
        billingCycle: true,
        paidActivatedAt: true,
        createdAt: true,
        platformMarketingOptOut: true,
        suspendedAt: true,
        suspendedReason: true,
      },
    });

    const snapshotDate = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate()));
    let sent = 0;
    const snapshots = await this.prisma.companyEngagementSnapshot.findMany({
      where: { snapshotDate, companyId: { in: companies.map((company) => company.id) } },
      select: { companyId: true, lastLoginAt: true, featuresUsed: true },
    });
    const snapshotOf = new Map(snapshots.map((snapshot) => [snapshot.companyId, snapshot]));

    // A workspace its owner closed (account deletion) is not written to about its plan.
    for (const company of companies.filter((c) => !isClosedOnRequest(c))) {
      let keys: string[];
      let owner: { email: string; companyName: string } | null;
      try {
        const snapshot = snapshotOf.get(company.id);

        keys = this.engagement.eligibleCampaignKeys(
          company,
          today,
          snapshot
            ? {
                lastLoginAt: snapshot.lastLoginAt,
                featuresUsed: snapshot.featuresUsed as Record<string, boolean>,
              }
            : undefined,
        );
        // The data-deletion warnings belong to the 2027 terms: they go only to workspaces on the new pricing, so
        // deploying this code does not start warning customers whose published terms say nothing is deleted.
        if (keys.some((k) => k.startsWith('data_deletion_warning_')) && !(await this.flags.isEnabled(company.id, 'new-pricing'))) {
          keys = keys.filter((k) => !k.startsWith('data_deletion_warning_'));
        }
        if (keys.length === 0) continue;
        owner = await this.orchestrator.resolveOwnerEmail(company.id);
      } catch (err) {
        failed += 1;
        this.logger.error(`Lifecycle check for company ${company.id} failed: ${(err as Error).message}`);
        continue;
      }
      if (!owner) continue;

      const endsOn = company.subscriptionEndsAt
        ? company.subscriptionEndsAt.toLocaleDateString('en-IN', {
            day: 'numeric',
            month: 'short',
            year: 'numeric',
            timeZone: 'Asia/Kolkata',
          })
        : undefined;

      for (const campaignKey of keys) {
        try {
          const result = await this.lifecycleMail.sendCampaignEmail({
            companyId: company.id,
            companyName: company.companyName,
            recipient: owner.email,
            campaignKey,
            marketingOptOut: company.platformMarketingOptOut,
            context: { endsOn },
          });
          if (result.sent) sent += 1;
        } catch (err) {
          failed += 1;
          this.logger.error(`Lifecycle email ${campaignKey} for company ${company.id} failed: ${(err as Error).message}`);
        }
      }
    }

    // Payment reminders follow the order, not the workspace snapshot, so they run on their own.
    try {
      const reminders = await this.orchestrator.sendPaymentFollowUps(today);
      sent += reminders.sent;
      failed += reminders.failed;
    } catch (err) {
      failed += 1;
      this.logger.error(`Payment reminders failed: ${(err as Error).message}`);
    }

    this.logger.log(`Lifecycle daily job complete: ${sent} emails sent, ${failed} failed`);
    return { sent, failed, expiredTrials: expiredTrialIds.length };
  }
}
