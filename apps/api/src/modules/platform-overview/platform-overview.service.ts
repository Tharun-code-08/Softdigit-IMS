import { Injectable, NotFoundException } from '@nestjs/common';
import { AiUsagePurpose, AuditAction, MembershipStatus, SubscriptionPlan, SubscriptionStatus, SupportStatus } from '@prisma/client';
import { TenantContext } from '@/common/tenant/tenant-context';
import { FeatureFlagsService } from '@/common/workflow-engine/ops/feature-flags.service';
import { PrismaService } from '@/prisma/prisma.service';
import { RevenueFiguresService } from '../platform/revenue-figures.service';

const DAY = 86_400_000;
/** Below this many items a share or median is "not enough data" (docs/platform-admin/metrics.md). */
export const MIN_SAMPLE = 5;
const ACTIVE_WINDOW_DAYS = 30;
/** Billing states that make a workspace read-only. An admin suspension (suspendedAt) is a separate, full block. */
const BILLING_SUSPENDED: SubscriptionStatus[] = [SubscriptionStatus.SUSPENDED, SubscriptionStatus.CANCELLED];
const OPEN_SUPPORT: SupportStatus[] = [SupportStatus.BOT, SupportStatus.WAITING_HUMAN, SupportStatus.HUMAN, SupportStatus.PENDING_CUSTOMER];

/** India is UTC+5:30 all year, so its calendar day is a fixed shift from UTC. */
const IST_MS = 5.5 * 3_600_000;
const indiaDay = (at: Date) => Math.floor((at.getTime() + IST_MS) / DAY);
const startOfUtcMonth = (now: Date) => new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));

export type Signal = { key: string; tone: 'danger' | 'warning' | 'info'; label: string };
export type TimelineItem = { at: string; kind: 'platform' | 'support' | 'payment' | 'lifecycle'; text: string; link?: string };

/**
 * Read-only figures for the Control Center: the platform overview cards and one tenant's 360 view. Every figure follows
 * docs/platform-admin/metrics.md. Platform-wide reads, so they run with system access (behind PlatformAdminGuard).
 */
@Injectable()
export class PlatformOverviewService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly flags: FeatureFlagsService,
    private readonly figures: RevenueFiguresService,
  ) {}

  private sys<T>(fn: () => Promise<T>): Promise<T> {
    return TenantContext.runWithSystemAccess(fn);
  }

  /** Companies whose people signed in (a LOGIN audit row) since `since`. */
  private async signedInCompanies(since: Date, companyId?: string): Promise<Set<string>> {
    const rows = await this.prisma.auditLog.findMany({
      where: { action: AuditAction.LOGIN, createdAt: { gte: since }, companyId: companyId ?? { not: null } },
      distinct: ['companyId'],
      select: { companyId: true },
    });
    return new Set(rows.map((r) => r.companyId!).filter(Boolean));
  }

  /** Tenants card: active, dormant and suspended counts, sign-ups, running trials and trial conversion. */
  tenants(days: number, now = new Date()) {
    return this.sys(async () => {
      const from = new Date(now.getTime() - days * DAY);
      const companies = await this.prisma.company.findMany({
        select: { id: true, isActive: true, suspendedAt: true, subscriptionPlan: true, subscriptionStatus: true, trialEndsAt: true, paidActivatedAt: true, createdAt: true },
      });
      const signedIn = await this.signedInCompanies(new Date(now.getTime() - ACTIVE_WINDOW_DAYS * DAY));
      let active = 0;
      let dormant = 0;
      let suspended = 0;
      let billingSuspended = 0;
      let trialsRunning = 0;
      let trialsEnding7d = 0;
      let trialsEnded = 0;
      let trialsConverted = 0;
      let newInRange = 0;
      for (const c of companies) {
        if (c.createdAt >= from) newInRange++;
        if (!c.isActive || c.suspendedAt) {
          suspended++;
        } else if (BILLING_SUSPENDED.includes(c.subscriptionStatus)) {
          billingSuspended++;
        } else if (signedIn.has(c.id)) active++;
        else dormant++;
        const trialEnd = c.trialEndsAt?.getTime();
        if (c.subscriptionPlan === SubscriptionPlan.TRIAL && trialEnd && trialEnd > now.getTime()) {
          trialsRunning++;
          if (trialEnd <= now.getTime() + 7 * DAY) trialsEnding7d++;
        }
        // Trials that ended in the period; converted = paid within 7 days of the trial end.
        if (trialEnd && trialEnd >= from.getTime() && trialEnd <= now.getTime()) {
          trialsEnded++;
          if (c.paidActivatedAt && c.paidActivatedAt.getTime() <= trialEnd + 7 * DAY) trialsConverted++;
        }
      }
      return {
        generatedAt: now.toISOString(),
        rangeDays: days,
        total: companies.length,
        active,
        dormant,
        suspended,
        billingSuspended,
        newInRange,
        trials: { running: trialsRunning, endingIn7Days: trialsEnding7d },
        conversion: {
          ended: trialsEnded,
          converted: trialsConverted,
          rate: trialsEnded >= MIN_SAMPLE ? Math.round((1000 * trialsConverted) / trialsEnded) / 10 : null,
        },
      };
    });
  }

  /**
   * What happened over the range, for the overview's small charts: shops created, shops with a sign-in and money
   * received, by India day (by week for 90 days). Only dated events are counted. Past plan states are not kept, so no
   * past "active" or MRR figure is worked out.
   */
  trends(days: number, now = new Date()) {
    return this.sys(async () => {
      const bucketDays = days > 30 ? 7 : 1;
      const count = Math.ceil(days / bucketDays);
      const firstDay = indiaDay(now) - count * bucketDays + 1;
      const from = new Date(firstDay * DAY - IST_MS);
      const [companies, signIns, payments] = await Promise.all([
        this.prisma.company.findMany({ where: { createdAt: { gte: from } }, select: { createdAt: true } }),
        this.prisma.auditLog.findMany({ where: { action: AuditAction.LOGIN, createdAt: { gte: from }, companyId: { not: null } }, select: { companyId: true, createdAt: true } }),
        this.prisma.subscriptionPayment.findMany({ where: { status: 'paid', consumedAt: { gte: from } }, select: { consumedAt: true, amountPaise: true, refundedPaise: true } }),
      ]);
      const buckets = Array.from({ length: count }, (_, i) => ({
        start: new Date((firstDay + i * bucketDays) * DAY).toISOString().slice(0, 10),
        newShops: 0,
        collectedPaise: 0,
        signedIn: new Set<string>(),
      }));
      const bucket = (at: Date) => buckets[Math.floor((indiaDay(at) - firstDay) / bucketDays)];
      for (const c of companies) {
        const b = bucket(c.createdAt);
        if (b) b.newShops++;
      }
      for (const s of signIns) {
        const b = bucket(s.createdAt);
        if (b && s.companyId) b.signedIn.add(s.companyId);
      }
      for (const p of payments) {
        const b = p.consumedAt ? bucket(p.consumedAt) : undefined;
        if (b) b.collectedPaise += p.amountPaise - p.refundedPaise;
      }
      return {
        generatedAt: now.toISOString(),
        rangeDays: days,
        bucketDays,
        points: buckets.map(({ signedIn, ...b }) => ({ ...b, signedInShops: signedIn.size })),
      };
    });
  }

  /**
   * One tenant at a glance: identity and lifecycle, people and sign-ins, configuration, AI spend, support, payments,
   * recent platform actions, health signals (each shown on its own, never a combined score) and a merged timeline.
   */
  tenant(companyId: string, now = new Date()) {
    return this.sys(async () => {
      const company = await this.prisma.company.findUnique({
        where: { id: companyId },
        select: {
          id: true,
          companyName: true,
          companyCode: true,
          createdAt: true,
          isActive: true,
          subscriptionPlan: true,
          subscriptionStatus: true,
          billingCycle: true,
          trialStartsAt: true,
          trialEndsAt: true,
          subscriptionEndsAt: true,
          paidActivatedAt: true,
          suspendedAt: true,
          suspendedReason: true,
          complimentary: true,
        },
      });
      if (!company) throw new NotFoundException('That tenant does not exist.');
      const since30 = new Date(now.getTime() - 30 * DAY);
      const monthStart = startOfUtcMonth(now);
      const [members, signIns, signedInUsers, shops, config, flags, ai, supportOpen, supportOverdue, supportTotal, supportRecent, failedPayments, actions, payments] = await Promise.all([
        this.prisma.companyMembership.count({ where: { companyId, status: MembershipStatus.ACTIVE } }),
        this.prisma.auditLog.findMany({
          where: { companyId, action: AuditAction.LOGIN },
          orderBy: { createdAt: 'desc' },
          take: 5,
          select: { createdAt: true, user: { select: { id: true, name: true } } },
        }),
        this.prisma.auditLog.findMany({ where: { companyId, action: AuditAction.LOGIN, createdAt: { gte: since30 } }, distinct: ['userId'], select: { userId: true } }),
        this.prisma.shop.groupBy({ by: ['isActive'], where: { companyId }, _count: { _all: true } }),
        this.prisma.configVersion.findFirst({ where: { companyId }, orderBy: { version: 'desc' }, select: { version: true, publishedAt: true } }),
        this.flags.list(companyId),
        this.prisma.aiUsageLog.groupBy({ by: ['purpose'], where: { companyId, createdAt: { gte: monthStart } }, _sum: { costMicros: true } }),
        this.prisma.supportConversation.count({ where: { companyId, status: { in: OPEN_SUPPORT } } }),
        this.prisma.supportConversation.count({ where: { companyId, status: SupportStatus.WAITING_HUMAN, firstHumanResponseAt: null, firstResponseDueAt: { lt: now } } }),
        this.prisma.supportConversation.count({ where: { companyId } }),
        this.prisma.supportConversation.findMany({
          where: { companyId },
          orderBy: { lastMessageAt: 'desc' },
          take: 5,
          select: { id: true, subject: true, status: true, priority: true, lastMessageAt: true, createdAt: true },
        }),
        this.prisma.subscriptionPayment.count({ where: { companyId, status: 'failed', createdAt: { gte: since30 } } }),
        this.prisma.platformAuditLog.findMany({
          where: { companyId },
          orderBy: { createdAt: 'desc' },
          take: 10,
          select: { id: true, platformAction: true, adminEmail: true, reason: true, outcome: true, createdAt: true },
        }),
        this.prisma.subscriptionPayment.findMany({
          where: { companyId },
          orderBy: { createdAt: 'desc' },
          take: 10,
          select: { id: true, plan: true, amountPaise: true, status: true, createdAt: true },
        }),
      ]);
      const revenue = (await this.figures.compute(now, companyId)).perShop.get(companyId);
      const lastSignInAt = signIns[0]?.createdAt ?? null;
      const shopCount = shops.reduce((sum, s) => sum + s._count._all, 0);
      const activeShops = shops.find((s) => s.isActive)?._count._all ?? 0;
      const micros = (purpose: AiUsagePurpose) => Number(ai.find((r) => r.purpose === purpose)?._sum.costMicros ?? 0);

      const signals: Signal[] = [];
      if (company.suspendedAt) {
        signals.push({ key: 'suspended', tone: 'danger', label: `Suspended by SoftDigit on ${company.suspendedAt.toISOString().slice(0, 10)}: no one can sign in` });
      } else if (!company.isActive) {
        signals.push({ key: 'inactive', tone: 'danger', label: 'Deleted workspace: no one can sign in' });
      } else if (BILLING_SUSPENDED.includes(company.subscriptionStatus)) {
        signals.push({ key: 'billing_suspended', tone: 'warning', label: 'Billing suspended: the workspace is read-only' });
      }
      if (company.subscriptionStatus === SubscriptionStatus.EXPIRED) signals.push({ key: 'expired', tone: 'danger', label: 'Subscription expired' });
      if (!lastSignInAt || lastSignInAt.getTime() < now.getTime() - 14 * DAY) {
        signals.push({ key: 'no_sign_in', tone: 'warning', label: lastSignInAt ? 'No sign-in for more than 14 days' : 'No sign-in recorded' });
      }
      const trialEnd = company.trialEndsAt?.getTime();
      if (company.subscriptionPlan === SubscriptionPlan.TRIAL && trialEnd && trialEnd > now.getTime() && trialEnd <= now.getTime() + 7 * DAY) {
        signals.push({ key: 'trial_ending', tone: 'info', label: `Trial ends ${company.trialEndsAt!.toISOString().slice(0, 10)}` });
      }
      if (failedPayments > 0) signals.push({ key: 'failed_payment', tone: 'warning', label: `${failedPayments} failed payment${failedPayments === 1 ? '' : 's'} in 30 days` });
      if (supportOverdue > 0) signals.push({ key: 'support_overdue', tone: 'danger', label: `${supportOverdue} support chat${supportOverdue === 1 ? '' : 's'} overdue` });
      else if (supportOpen > 0) signals.push({ key: 'support_open', tone: 'info', label: `${supportOpen} open support chat${supportOpen === 1 ? '' : 's'}` });

      const timeline: TimelineItem[] = [
        { at: company.createdAt.toISOString(), kind: 'lifecycle' as const, text: 'Company created' },
        ...(company.trialStartsAt ? [{ at: company.trialStartsAt.toISOString(), kind: 'lifecycle' as const, text: 'Trial started' }] : []),
        ...(company.paidActivatedAt ? [{ at: company.paidActivatedAt.toISOString(), kind: 'lifecycle' as const, text: 'First paid plan' }] : []),
        ...actions.map((a) => ({ at: a.createdAt.toISOString(), kind: 'platform' as const, text: `Admin action: ${a.platformAction.replace(/^platform_/, '').replace(/_/g, ' ')}${a.outcome !== 'success' ? ` (${a.outcome})` : ''}` })),
        ...supportRecent.map((s) => ({ at: s.createdAt.toISOString(), kind: 'support' as const, text: `Support chat started${s.subject ? `: ${s.subject.slice(0, 80)}` : ''}`, link: `/support/${s.id}` })),
        ...payments.map((p) => ({ at: p.createdAt.toISOString(), kind: 'payment' as const, text: `Payment ${p.status}: ${p.plan} INR ${(p.amountPaise / 100).toLocaleString('en-IN')}` })),
      ]
        .sort((a, b) => b.at.localeCompare(a.at))
        .slice(0, 25);

      return {
        generatedAt: now.toISOString(),
        company: { ...company, mrrInr: Math.round((revenue?.paidMrrPaise ?? 0) / 100), listPriceMrrInr: revenue?.listMrrInr ?? 0, mrrNotCounted: revenue?.notCounted ?? false },
        users: { active: members, signedIn30d: signedInUsers.length, lastSignInAt },
        recentSignIns: signIns.map((s) => ({ at: s.createdAt, userId: s.user?.id ?? null, name: s.user?.name ?? null })),
        shops: { total: shopCount, active: activeShops },
        config: config ? { version: config.version, publishedAt: config.publishedAt } : null,
        flags: flags.map((f) => ({ feature: f.feature, enabled: f.enabled, source: f.source })),
        ai: { monthStart: monthStart.toISOString(), assistantMicros: micros(AiUsagePurpose.ASSISTANT), supportMicros: micros(AiUsagePurpose.SUPPORT) },
        support: { open: supportOpen, overdue: supportOverdue, total: supportTotal, recent: supportRecent },
        payments: { failed30d: failedPayments, recent: payments },
        platformActions: actions,
        signals,
        timeline,
      };
    });
  }
}
