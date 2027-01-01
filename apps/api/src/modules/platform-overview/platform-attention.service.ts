import { Injectable, NotFoundException } from '@nestjs/common';
import { LifecycleStage, OnboardingStage, SubscriptionPlan, SubscriptionStatus, SupportStatus } from '@prisma/client';
import { limitsFor, loadLimitOverride, countActiveSkus } from '@/common/plans/plan-override';
import { TenantContext } from '@/common/tenant/tenant-context';
import { PrismaService } from '@/prisma/prisma.service';
import { TRIAL_FEATURE_CHECKLIST } from '../subscription-lifecycle/lifecycle-rules.constants';
import { RevenueFiguresService } from '../platform/revenue-figures.service';
import { paidMemberships } from '../../common/auth/company-members';

const DAY = 86_400_000;
const CLOSED_LEAD = ['won', 'lost'];

export type HealthFilter = 'at_risk' | 'engaged' | 'trial';

/** Which renewal bucket a date falls in: within 7, 15 or 30 days. */
export function renewalBucket(endsAt: Date, now: Date): 7 | 15 | 30 | null {
  const days = (endsAt.getTime() - now.getTime()) / DAY;
  if (days <= 0 || days > 30) return null;
  if (days <= 7) return 7;
  if (days <= 15) return 15;
  return 30;
}

/** Human reason for a shop's health stage, from its daily snapshot. */
export function healthReason(s: { lifecycleStage: LifecycleStage; lastLoginAt: Date | null; loginCount30d: number; featuresUsed: unknown; trialProgressPct: number }, now: Date): string {
  const days = s.lastLoginAt ? Math.floor((now.getTime() - s.lastLoginAt.getTime()) / DAY) : null;
  const used = featureList(s.featuresUsed);
  const signIn = days === null ? 'no sign-in recorded' : days === 0 ? 'signed in today' : `${days} day${days === 1 ? '' : 's'} since sign-in`;
  if (s.lifecycleStage === LifecycleStage.TRIAL) return `Trial ${s.trialProgressPct}% set up (${used.length} of ${TRIAL_FEATURE_CHECKLIST.length} steps); ${signIn}`;
  if (s.lifecycleStage === LifecycleStage.AT_RISK) return `${signIn}; ${used.length} feature${used.length === 1 ? '' : 's'} used`;
  return `${s.loginCount30d} sign-in${s.loginCount30d === 1 ? '' : 's'} in 30 days; ${used.length} feature${used.length === 1 ? '' : 's'} used`;
}

function featureList(raw: unknown): string[] {
  if (!raw || typeof raw !== 'object') return [];
  return Object.entries(raw as Record<string, unknown>).filter(([, v]) => v === true).map(([k]) => k);
}

/** ISO date (Monday, UTC) of the week a date falls in. */
export function weekOf(d: Date): string {
  const day = (d.getUTCDay() + 6) % 7;
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() - day)).toISOString().slice(0, 10);
}

/**
 * What needs the founder's attention: the Today list on the Overview, the shop Health page, the health panel on a
 * shop's page and the sign-up funnel. Read-only and platform-wide (system access, behind PlatformAdminGuard).
 */
@Injectable()
export class PlatformAttentionService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly figures: RevenueFiguresService,
  ) {}

  private sys<T>(fn: () => Promise<T>): Promise<T> {
    return TenantContext.runWithSystemAccess(fn);
  }

  today(now = new Date()) {
    return this.sys(async () => {
      const in7 = new Date(now.getTime() + 7 * DAY);
      const in30 = new Date(now.getTime() + 30 * DAY);
      const since14 = new Date(now.getTime() - 14 * DAY);
      const today = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
      const [trials, renewals, failed, leads, numbers, deletions, support, snapshots] = await Promise.all([
        this.prisma.company.findMany({
          where: { isActive: true, subscriptionPlan: SubscriptionPlan.TRIAL, trialEndsAt: { gt: now, lte: in7 } },
          orderBy: { trialEndsAt: 'asc' },
          take: 50,
          select: { id: true, companyName: true, trialEndsAt: true },
        }),
        this.prisma.company.findMany({
          where: { isActive: true, complimentary: false, subscriptionPlan: { not: SubscriptionPlan.TRIAL }, subscriptionStatus: SubscriptionStatus.ACTIVE, subscriptionEndsAt: { gt: now, lte: in30 } },
          orderBy: { subscriptionEndsAt: 'asc' },
          take: 100,
          select: { id: true, companyName: true, subscriptionPlan: true, subscriptionEndsAt: true },
        }),
        this.prisma.subscriptionPayment.findMany({
          where: { status: 'failed', createdAt: { gte: since14 }, companyId: { not: null } },
          orderBy: { createdAt: 'desc' },
          take: 50,
          select: { id: true, companyId: true, plan: true, amountPaise: true, failureReason: true, createdAt: true, company: { select: { companyName: true } } },
        }),
        this.prisma.salesLead.findMany({
          where: { status: { notIn: CLOSED_LEAD }, followUpOn: { lt: today } },
          orderBy: { followUpOn: 'asc' },
          take: 50,
          select: { id: true, businessName: true, name: true, status: true, followUpOn: true },
        }),
        this.prisma.phoneShareRequest.findMany({ where: { status: 'PENDING' }, orderBy: { createdAt: 'asc' }, take: 50, select: { id: true, phoneE164: true, createdAt: true } }),
        this.prisma.accountDeletionRequest.findMany({ where: { status: 'PENDING' }, orderBy: { dueAt: 'asc' }, take: 50, select: { id: true, scope: true, requestedAt: true, dueAt: true } }),
        this.prisma.supportConversation.findMany({
          where: { status: SupportStatus.WAITING_HUMAN, firstHumanResponseAt: null, firstResponseDueAt: { lt: now } },
          orderBy: { firstResponseDueAt: 'asc' },
          take: 50,
          select: { id: true, subject: true, firstResponseDueAt: true, companyId: true },
        }),
        // The two latest snapshots per shop say whether it just became at risk.
        this.prisma.companyEngagementSnapshot.findMany({
          where: { snapshotDate: { gte: new Date(today.getTime() - 3 * DAY) } },
          orderBy: [{ companyId: 'asc' }, { snapshotDate: 'desc' }],
          select: { companyId: true, snapshotDate: true, lifecycleStage: true, lastLoginAt: true, loginCount30d: true, featuresUsed: true, trialProgressPct: true, company: { select: { companyName: true, isActive: true } } },
        }),
      ]);

      // A failed payment that was followed by a paid one for the same shop is no longer a problem.
      const paidAfter = failed.length
        ? await this.prisma.subscriptionPayment.groupBy({ by: ['companyId'], where: { companyId: { in: failed.map((f) => f.companyId!) }, status: 'paid' }, _max: { createdAt: true } })
        : [];
      const lastPaid = new Map(paidAfter.map((r) => [r.companyId, r._max.createdAt]));
      const openFailed = failed.filter((f) => {
        const paid = lastPaid.get(f.companyId);
        return !paid || paid < f.createdAt;
      });

      const byShop = new Map<string, typeof snapshots>();
      for (const s of snapshots) {
        const list = byShop.get(s.companyId) ?? [];
        list.push(s);
        byShop.set(s.companyId, list);
      }
      const newlyAtRisk = [...byShop.values()]
        .filter((list) => list[0].company.isActive && list[0].lifecycleStage === LifecycleStage.AT_RISK && list[1] && list[1].lifecycleStage !== LifecycleStage.AT_RISK)
        .map((list) => ({ companyId: list[0].companyId, companyName: list[0].company.companyName, since: list[0].snapshotDate.toISOString().slice(0, 10), reason: healthReason(list[0], now) }));

      const items = {
        trialsEnding: trials.map((c) => ({ companyId: c.id, companyName: c.companyName, trialEndsAt: c.trialEndsAt!.toISOString() })),
        renewals: renewals.map((c) => ({ companyId: c.id, companyName: c.companyName, plan: c.subscriptionPlan, renewsAt: c.subscriptionEndsAt!.toISOString(), withinDays: renewalBucket(c.subscriptionEndsAt!, now) })),
        failedPayments: openFailed.map((p) => ({ id: p.id, companyId: p.companyId, companyName: p.company?.companyName ?? '—', plan: p.plan, amountPaise: p.amountPaise, reason: p.failureReason ?? 'No reason given by the gateway', at: p.createdAt.toISOString() })),
        leadFollowUps: leads.map((l) => ({ id: l.id, businessName: l.businessName, name: l.name, status: l.status, followUpOn: l.followUpOn!.toISOString().slice(0, 10) })),
        numberRequests: numbers.map((n) => ({ id: n.id, phone: maskPhone(n.phoneE164), at: n.createdAt.toISOString() })),
        accountDeletions: deletions.map((d) => ({ id: d.id, scope: d.scope, at: d.requestedAt.toISOString(), dueAt: d.dueAt.toISOString() })),
        overdueSupport: support.map((s) => ({ id: s.id, subject: s.subject, dueAt: s.firstResponseDueAt?.toISOString() ?? null, companyId: s.companyId })),
        newlyAtRisk,
      };
      const total = Object.values(items).reduce((n, list) => n + list.length, 0);
      return { generatedAt: now.toISOString(), total, ...items };
    });
  }

  /** The shop Health page: at-risk, engaged and trial shops from their latest daily snapshot, each with its reason. */
  health(filter: HealthFilter, now = new Date()) {
    return this.sys(async () => {
      const stages: LifecycleStage[] = filter === 'at_risk' ? [LifecycleStage.AT_RISK] : filter === 'engaged' ? [LifecycleStage.ENGAGED] : [LifecycleStage.TRIAL];
      const latest = await this.prisma.companyEngagementSnapshot.findMany({
        where: { snapshotDate: { gte: new Date(now.getTime() - 3 * DAY) }, company: { isActive: true } },
        distinct: ['companyId'],
        orderBy: [{ companyId: 'asc' }, { snapshotDate: 'desc' }],
        select: { companyId: true, snapshotDate: true, lifecycleStage: true, lastLoginAt: true, loginCount30d: true, featuresUsed: true, trialProgressPct: true, company: { select: { companyName: true, subscriptionPlan: true, trialEndsAt: true } } },
      });
      const counts = { at_risk: 0, engaged: 0, trial: 0 };
      for (const s of latest) {
        if (s.lifecycleStage === LifecycleStage.AT_RISK) counts.at_risk++;
        else if (s.lifecycleStage === LifecycleStage.ENGAGED) counts.engaged++;
        else if (s.lifecycleStage === LifecycleStage.TRIAL) counts.trial++;
      }
      const lastSnapshotAt = latest.reduce<Date | null>((max, s) => (!max || s.snapshotDate > max ? s.snapshotDate : max), null);
      const rows = latest
        .filter((s) => stages.includes(s.lifecycleStage))
        .map((s) => ({
          companyId: s.companyId,
          companyName: s.company.companyName,
          plan: s.company.subscriptionPlan,
          stage: s.lifecycleStage,
          lastSignInAt: s.lastLoginAt?.toISOString() ?? null,
          daysSinceSignIn: s.lastLoginAt ? Math.floor((now.getTime() - s.lastLoginAt.getTime()) / DAY) : null,
          featuresUsed: featureList(s.featuresUsed),
          trialProgressPct: s.trialProgressPct,
          trialEndsAt: s.company.trialEndsAt?.toISOString() ?? null,
          reason: healthReason(s, now),
        }))
        .sort((a, b) => (b.daysSinceSignIn ?? 9999) - (a.daysSinceSignIn ?? 9999));
      return { generatedAt: now.toISOString(), filter, counts, lastSnapshotAt: lastSnapshotAt?.toISOString().slice(0, 10) ?? null, rows };
    });
  }

  /** The panel on a shop's page: stage, setup checklist, failed jobs, usage against limits, next renewal, coupon. */
  shopPanel(companyId: string, now = new Date()) {
    return this.sys(async () => {
      const company = await this.prisma.company.findUnique({
        where: { id: companyId },
        select: { id: true, subscriptionPlan: true, subscriptionEndsAt: true, trialEndsAt: true, billingCycle: true },
      });
      if (!company) throw new NotFoundException('That tenant does not exist.');
      const [snapshot, failedJobs, seats, shops, integrations, override, skus, lastPaid] = await Promise.all([
        this.prisma.companyEngagementSnapshot.findFirst({ where: { companyId }, orderBy: { snapshotDate: 'desc' } }),
        this.prisma.jobFailure.groupBy({ by: ['queue'], where: { companyId, failedAt: { gte: new Date(now.getTime() - 7 * DAY) } }, _count: { _all: true } }),
        this.prisma.companyMembership.count({ where: paidMemberships(companyId) }),
        this.prisma.shop.count({ where: { companyId, isActive: true } }),
        this.prisma.integrationConnection.count({ where: { companyId } }),
        loadLimitOverride(this.prisma, companyId),
        countActiveSkus(this.prisma, companyId),
        this.prisma.subscriptionPayment.findFirst({
          where: { companyId, status: 'paid' },
          orderBy: { createdAt: 'desc' },
          select: { coupon: { select: { code: true, description: true } }, discountPaise: true, bonusMonths: true },
        }),
      ]);
      const limits = limitsFor(company.subscriptionPlan, override);
      const done = new Set(snapshot ? featureList(snapshot.featuresUsed) : []);
      const revenue = (await this.figures.compute(now, companyId)).perShop.get(companyId);
      return {
        generatedAt: now.toISOString(),
        stage: snapshot?.lifecycleStage ?? null,
        stageReason: snapshot ? healthReason(snapshot, now) : 'The daily health check has not run for this shop yet.',
        snapshotDate: snapshot?.snapshotDate.toISOString().slice(0, 10) ?? null,
        checklist: TRIAL_FEATURE_CHECKLIST.map((key) => ({ key, done: done.has(key) })),
        failedJobs7d: { total: failedJobs.reduce((n, r) => n + r._count._all, 0), byQueue: failedJobs.map((r) => ({ queue: r.queue, count: r._count._all })) },
        usage: [
          { key: 'users', label: 'Users', used: seats, limit: limits.maxUsers },
          { key: 'shops', label: 'Shops', used: shops, limit: limits.maxWarehouses },
          { key: 'skus', label: 'Products', used: skus, limit: limits.maxSkus },
          { key: 'integrations', label: 'Integrations', used: integrations, limit: limits.maxIntegrations },
        ],
        nextRenewal: company.subscriptionPlan === SubscriptionPlan.TRIAL ? null : company.subscriptionEndsAt?.toISOString() ?? null,
        trialEndsAt: company.subscriptionPlan === SubscriptionPlan.TRIAL ? company.trialEndsAt?.toISOString() ?? null : null,
        coupon: lastPaid?.coupon ? { code: lastPaid.coupon.code, description: lastPaid.coupon.description, discountPaise: lastPaid.discountPaise, bonusMonths: lastPaid.bonusMonths } : null,
        revenue: revenue ? { mrrInr: Math.round(revenue.paidMrrPaise / 100), listPriceMrrInr: revenue.listMrrInr, notCounted: revenue.notCounted } : null,
      };
    });
  }

  /**
   * Where new sign-ups stop, by week of sign-up: signed up, finished onboarding, added a product, moved stock, paid.
   * Source and business size come from the optional sign-up survey and are shown as totals only (never per shop).
   */
  funnel(weeks: number, now = new Date()) {
    return this.sys(async () => {
      const from = new Date(Date.parse(weekOf(now)) - (weeks - 1) * 7 * DAY);
      const companies = await this.prisma.company.findMany({
        where: { createdAt: { gte: from } },
        select: { id: true, createdAt: true, paidActivatedAt: true },
      });
      const ids = companies.map((c) => c.id);
      const [members, snaps, surveys] = await Promise.all([
        ids.length
          ? this.prisma.companyMembership.findMany({ where: { companyId: { in: ids } }, select: { companyId: true, user: { select: { onboardingStage: true } } } })
          : Promise.resolve([] as { companyId: string; user: { onboardingStage: OnboardingStage } }[]),
        ids.length
          ? this.prisma.companyEngagementSnapshot.findMany({ where: { companyId: { in: ids } }, distinct: ['companyId'], orderBy: [{ companyId: 'asc' }, { snapshotDate: 'desc' }], select: { companyId: true, productsCount: true, inventoryTxnCount: true } })
          : Promise.resolve([] as { companyId: string; productsCount: number; inventoryTxnCount: number }[]),
        this.prisma.signupSurvey.findMany({ where: { createdAt: { gte: from } }, select: { source: true, businessSize: true } }),
      ]);
      const onboarded = new Set(members.filter((m) => m.user.onboardingStage === OnboardingStage.DONE).map((m) => m.companyId));
      const snap = new Map(snaps.map((s) => [s.companyId, s]));
      const slots = new Map<string, { week: string; signedUp: number; onboarded: number; addedProduct: number; movedStock: number; paid: number }>();
      for (let i = 0; i < weeks; i++) {
        const week = new Date(from.getTime() + i * 7 * DAY).toISOString().slice(0, 10);
        slots.set(week, { week, signedUp: 0, onboarded: 0, addedProduct: 0, movedStock: 0, paid: 0 });
      }
      for (const c of companies) {
        const slot = slots.get(weekOf(c.createdAt));
        if (!slot) continue;
        const s = snap.get(c.id);
        slot.signedUp++;
        if (onboarded.has(c.id)) slot.onboarded++;
        if (s && s.productsCount > 0) slot.addedProduct++;
        if (s && s.inventoryTxnCount > 0) slot.movedStock++;
        if (c.paidActivatedAt) slot.paid++;
      }
      const tally = (values: (string | null)[]) => {
        const m = new Map<string, number>();
        for (const v of values) m.set(v ?? 'not answered', (m.get(v ?? 'not answered') ?? 0) + 1);
        return [...m.entries()].map(([value, count]) => ({ value, count })).sort((a, b) => b.count - a.count);
      };
      return {
        generatedAt: now.toISOString(),
        weeks: [...slots.values()],
        sources: tally(surveys.map((s) => s.source)),
        businessSizes: tally(surveys.map((s) => s.businessSize)),
      };
    });
  }
}

/** Shows only the last 4 digits of a number on the Today list. */
export function maskPhone(e164: string): string {
  return e164.length <= 4 ? e164 : `${'•'.repeat(Math.max(0, e164.length - 4))}${e164.slice(-4)}`;
}
