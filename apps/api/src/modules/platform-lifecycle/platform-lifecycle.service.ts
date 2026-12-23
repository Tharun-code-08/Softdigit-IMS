import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { AuditAction, BillingCycle, MembershipStatus, Prisma, SubscriptionPlan, SubscriptionStatus } from '@prisma/client';
import { clearSuspensionCache } from '@/common/auth/company-suspension';
import { PLAN_LIMITS } from '@/common/plans/plan-config';
import { TenantContext } from '@/common/tenant/tenant-context';
import type { RequestUser } from '@/common/types/request-user';
import { assertIdempotentPayload, getIdempotentResult, idempotencyFingerprint, lockIdempotencyKey, setIdempotentResult } from '@/common/utils/idempotency';
import { PrismaService } from '@/prisma/prisma.service';
import { AuthService } from '../auth/auth.service';
import { SubscriptionService } from '../billing/subscription.service';
import { WorkspaceNoticesService, formatNoticeTime } from '../email-senders/workspace-notices.service';
import { PlatformAuditService, type PlatformAuditAction } from '../platform/platform-audit.service';
import { isPlatformAdminEmail, parsePlatformAdminEmailsFromConfig } from '../platform/platform-admin.util';
import type { ChangePlanDto, ExtendTrialDto, PreviewDto, ReactivateDto, SuspendDto } from './platform-lifecycle.dto';
import { paidMemberships } from '../../common/auth/company-members';

const DAY = 86_400_000;
const SCOPE = 'platform-lifecycle';
/** The platform actions that make up a tenant's lifecycle history. */
export const LIFECYCLE_AUDIT_ACTIONS: PlatformAuditAction[] = ['platform_tenant_suspend', 'platform_tenant_reactivate', 'platform_tenant_plan_change', 'platform_tenant_trial_extend', 'platform_tenant_note'];

const COMPANY_SELECT = {
  id: true,
  companyCode: true,
  companyName: true,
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
  suspendedById: true,
  complimentary: true,
} satisfies Prisma.CompanySelect;
type LifecycleCompany = Prisma.CompanyGetPayload<{ select: typeof COMPANY_SELECT }>;

/** What an action changes, as the audit trail records it. */
type Change = { before: Record<string, unknown>; after: Record<string, unknown>; data?: Prisma.CompanyUpdateInput };
type LifecycleResult = { action: string; company: { id: string; companyCode: string } & Record<string, unknown> };
type StoredResult = { fingerprint: string; result: LifecycleResult };

const iso = (d: Date | null | undefined) => (d ? d.toISOString() : null);
const snapshot = (c: LifecycleCompany) => ({
  subscriptionPlan: c.subscriptionPlan,
  billingCycle: c.billingCycle,
  subscriptionStatus: c.subscriptionStatus,
  trialEndsAt: iso(c.trialEndsAt),
  subscriptionEndsAt: iso(c.subscriptionEndsAt),
  complimentary: c.complimentary,
  suspendedAt: iso(c.suspendedAt),
});

/** A paid plan whose period has ended or that billing marked as stopped. */
function isLapsed(c: LifecycleCompany, now: Date): boolean {
  if (c.subscriptionPlan === SubscriptionPlan.TRIAL) return false;
  if (c.subscriptionStatus === SubscriptionStatus.EXPIRED || c.subscriptionStatus === SubscriptionStatus.SUSPENDED) return true;
  return !c.subscriptionEndsAt || c.subscriptionEndsAt.getTime() < now.getTime();
}

/**
 * Platform-admin lifecycle actions on one tenant: suspend, reactivate, change plan, extend trial. Each runs in one
 * transaction holding the company row, is idempotent per dialog (requestId), and is audited with before and after
 * values and the admin's reason. Billing's own state is never overwritten by a suspension (separate fields).
 */
@Injectable()
export class PlatformLifecycleService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService,
    private readonly audit: PlatformAuditService,
    private readonly subscriptions: SubscriptionService,
    private readonly auth: AuthService,
    private readonly notices: WorkspaceNoticesService,
  ) {}

  private sys<T>(fn: () => Promise<T>): Promise<T> {
    return TenantContext.runWithSystemAccess(fn);
  }

  private async load(companyId: string, tx: Prisma.TransactionClient = this.prisma): Promise<LifecycleCompany> {
    const company = await tx.company.findUnique({ where: { id: companyId }, select: COMPANY_SELECT });
    if (!company) throw new NotFoundException('That tenant does not exist.');
    return company;
  }

  // ---- rules: each returns the change it would make, or throws why it cannot (shared by preview and apply) ----

  private async suspendChange(c: LifecycleCompany, admin: RequestUser, reason: string, now: Date, tx: Prisma.TransactionClient): Promise<Change> {
    if (c.suspendedAt) throw new ConflictException({ code: 'TENANT_ALREADY_SUSPENDED', message: 'This tenant is already suspended.' });
    // An admin must never lock the Control Center out: refuse a company an allowlisted admin works in.
    const allow = parsePlatformAdminEmailsFromConfig(this.config);
    const members = await tx.companyMembership.findMany({ where: { companyId: c.id, status: MembershipStatus.ACTIVE }, select: { user: { select: { email: true } } } });
    if (members.some((m) => isPlatformAdminEmail(m.user.email, allow))) {
      throw new ConflictException({ code: 'TENANT_HAS_PLATFORM_ADMIN', message: 'A platform admin works in this tenant. Suspending it would lock the Control Center out.' });
    }
    return {
      before: { suspendedAt: null },
      after: { suspendedAt: now.toISOString(), suspendedReason: reason },
      data: { suspendedAt: now, suspendedReason: reason, suspendedById: admin.id },
    };
  }

  private reactivateChange(c: LifecycleCompany): Change {
    if (!c.suspendedAt) throw new ConflictException({ code: 'TENANT_NOT_SUSPENDED', message: 'This tenant is not suspended.' });
    return {
      before: { suspendedAt: iso(c.suspendedAt), suspendedReason: c.suspendedReason },
      after: { suspendedAt: null },
      data: { suspendedAt: null, suspendedReason: null, suspendedById: null },
    };
  }

  private planChange(c: LifecycleCompany, plan: SubscriptionPlan, billingCycle: BillingCycle, complimentaryUntil: string | undefined, now: Date): Change {
    const needsComp = c.subscriptionPlan === SubscriptionPlan.TRIAL || isLapsed(c, now);
    if (plan === c.subscriptionPlan && billingCycle === c.billingCycle && !complimentaryUntil) {
      throw new BadRequestException({ code: 'PLAN_UNCHANGED', message: 'The tenant is already on this plan and cycle.' });
    }
    const data: Prisma.CompanyUpdateInput = { subscriptionPlan: plan, billingCycle };
    if (complimentaryUntil) {
      if (!needsComp && !c.complimentary) {
        throw new BadRequestException({ code: 'COMP_NOT_ALLOWED', message: 'This tenant pays for its plan; its paid-until date comes from its payments.' });
      }
      const until = new Date(complimentaryUntil);
      const days = (until.getTime() - now.getTime()) / DAY;
      if (!(days >= 1 && days <= 366)) throw new BadRequestException({ code: 'COMP_DATE_RANGE', message: 'The complimentary end date must be 1 to 366 days from today.' });
      Object.assign(data, { subscriptionEndsAt: until, trialEndsAt: null, subscriptionStatus: SubscriptionStatus.ACTIVE, complimentary: true });
    } else if (needsComp) {
      throw new BadRequestException({ code: 'COMP_REQUIRED', message: 'This tenant has no paid period. Set a complimentary end date.' });
    }
    const after = {
      subscriptionPlan: plan,
      billingCycle,
      ...(complimentaryUntil ? { subscriptionEndsAt: new Date(complimentaryUntil).toISOString(), trialEndsAt: null, subscriptionStatus: SubscriptionStatus.ACTIVE, complimentary: true } : {}),
    };
    const before = Object.fromEntries(Object.keys(after).map((k) => [k, (snapshot(c) as Record<string, unknown>)[k]]));
    return { before, after, data };
  }

  private trialChange(c: LifecycleCompany, days: number, now: Date): Change {
    if (c.subscriptionPlan !== SubscriptionPlan.TRIAL) throw new BadRequestException({ code: 'NOT_A_TRIAL', message: 'Only a trial can be extended. Change the plan instead.' });
    const from = Math.max(now.getTime(), c.trialEndsAt?.getTime() ?? 0);
    const trialEndsAt = new Date(from + days * DAY);
    // The daily expiry job only looks at ACTIVE trials, so an expired one must be made ACTIVE to run again.
    const data: Prisma.CompanyUpdateInput = { trialEndsAt, subscriptionStatus: SubscriptionStatus.ACTIVE };
    return {
      before: { trialEndsAt: iso(c.trialEndsAt), subscriptionStatus: c.subscriptionStatus },
      after: { trialEndsAt: trialEndsAt.toISOString(), subscriptionStatus: SubscriptionStatus.ACTIVE, days },
      data,
    };
  }

  /** What an action would do, without doing it: the change, who is affected, and plan limits a downgrade would exceed. */
  preview(companyId: string, admin: RequestUser, dto: PreviewDto, now = new Date()) {
    return this.sys(async () => {
      const c = await this.load(companyId);
      let change: Change | null = null;
      let blocked: { code: string; message: string } | null = null;
      try {
        if (dto.action === 'suspend') change = await this.suspendChange(c, admin, '(preview)', now, this.prisma);
        else if (dto.action === 'reactivate') change = this.reactivateChange(c);
        else if (dto.action === 'plan') change = this.planChange(c, dto.plan ?? 'PRO', dto.billingCycle ?? BillingCycle.MONTHLY, dto.complimentaryUntil, now);
        else change = this.trialChange(c, dto.days ?? 7, now);
      } catch (err) {
        const body = (err as { getResponse?: () => unknown }).getResponse?.() as { code?: string; message?: string } | undefined;
        if (!body?.code) throw err;
        blocked = { code: body.code, message: body.message ?? 'Not allowed.' };
      }
      const [members, sessions, shops, products] = await Promise.all([
        this.prisma.companyMembership.count({ where: paidMemberships(companyId) }),
        this.prisma.session.count({ where: { activeCompanyId: companyId, revokedAt: null, OR: [{ expiresAt: null }, { expiresAt: { gt: now } }] } }),
        this.prisma.shop.count({ where: { companyId, isActive: true } }),
        this.prisma.product.count({ where: { companyId, isActive: true } }),
      ]);
      const exceeded: { limit: string; current: number; max: number }[] = [];
      if (dto.action === 'plan' && dto.plan) {
        const limits = PLAN_LIMITS[dto.plan];
        const check = (limit: string, current: number, max: number | null) => {
          if (max !== null && current > max) exceeded.push({ limit, current, max });
        };
        check('users', members, limits.maxUsers);
        check('plants', shops, limits.maxWarehouses);
        check('products', products, limits.maxSkus);
      }
      return {
        company: { id: c.id, companyCode: c.companyCode, companyName: c.companyName, ...snapshot(c), paidActivatedAt: iso(c.paidActivatedAt), suspendedReason: c.suspendedReason },
        action: dto.action,
        change: change ? { before: change.before, after: change.after } : null,
        blocked,
        impact: { members, activeSessions: sessions, plants: shops, products, exceeded },
      };
    });
  }

  suspend(companyId: string, admin: RequestUser, dto: SuspendDto) {
    return this.apply(companyId, admin, 'suspend', dto, async (c, tx, now) => {
      if (dto.confirmCode.trim().toLowerCase() !== c.companyCode.toLowerCase()) {
        throw new BadRequestException({ code: 'CONFIRM_CODE_MISMATCH', message: "The code typed does not match this tenant's code." });
      }
      return this.suspendChange(c, admin, dto.reason, now, tx);
    });
  }

  reactivate(companyId: string, admin: RequestUser, dto: ReactivateDto) {
    return this.apply(companyId, admin, 'reactivate', dto, async (c) => this.reactivateChange(c));
  }

  changePlan(companyId: string, admin: RequestUser, dto: ChangePlanDto) {
    return this.apply(companyId, admin, 'plan', dto, async (c, _tx, now) => this.planChange(c, dto.plan, dto.billingCycle, dto.complimentaryUntil, now));
  }

  extendTrial(companyId: string, admin: RequestUser, dto: ExtendTrialDto) {
    return this.apply(companyId, admin, 'trial_extend', dto, async (c, _tx, now) => this.trialChange(c, dto.days, now));
  }

  /**
   * The shared write path: lock the request id and the company row, replay a repeated request, apply the change, store
   * the result, then (after commit) clear caches, end sessions on suspend, and write the audit trail.
   */
  private async apply(
    companyId: string,
    admin: RequestUser,
    action: 'suspend' | 'reactivate' | 'plan' | 'trial_extend',
    dto: { reason: string; requestId: string },
    rule: (c: LifecycleCompany, tx: Prisma.TransactionClient, now: Date) => Promise<Change>,
  ) {
    const key = `${companyId}:${dto.requestId}`;
    const fingerprint = idempotencyFingerprint({ action, companyId, ...(dto as object) });
    const outcome = await this.sys(() =>
      this.prisma.$transaction(async (tx) => {
        await lockIdempotencyKey(tx, key, SCOPE);
        const prior = await getIdempotentResult<StoredResult>(tx, key, SCOPE);
        if (prior) {
          assertIdempotentPayload(prior, fingerprint);
          return { replayed: true, result: prior.result, change: null as Change | null };
        }
        await tx.$queryRaw`SELECT id FROM companies WHERE id = ${companyId}::uuid FOR UPDATE`;
        const company = await this.load(companyId, tx);
        const now = new Date();
        const change = await rule(company, tx, now);
        const updated = await tx.company.update({ where: { id: companyId }, data: change.data ?? {}, select: COMPANY_SELECT });
        const result: LifecycleResult = { action, company: { id: updated.id, companyCode: updated.companyCode, ...snapshot(updated) } };
        await setIdempotentResult(tx, key, { fingerprint, result } as unknown as Prisma.InputJsonValue, admin.id, SCOPE);
        return { replayed: false, result, change };
      }),
    );
    if (outcome.replayed || !outcome.change) return { ...outcome.result, replayed: true };
    const change = outcome.change;

    clearSuspensionCache(companyId);
    this.subscriptions.clearWriteBlockCache(companyId);
    let revoked: number | undefined;
    if (action === 'suspend') revoked = (await this.sys(() => this.auth.revokeAllForCompany(companyId))).revoked;

    const names: Record<typeof action, PlatformAuditAction> = {
      suspend: 'platform_tenant_suspend',
      reactivate: 'platform_tenant_reactivate',
      plan: 'platform_tenant_plan_change',
      trial_extend: 'platform_tenant_trial_extend',
    };
    // System access: the tenant's own copy is written into another company than the admin's request scope.
    await this.sys(() => this.audit.logPlatformAction({
      userId: admin.id,
      adminEmail: admin.email,
      companyId,
      action: names[action],
      entityType: 'Company',
      entityId: companyId,
      recordCode: String(outcome.result.company.companyCode),
      auditAction: AuditAction.UPDATE,
      reason: dto.reason,
      oldValues: change.before,
      extra: { ...change.after, ...(revoked !== undefined ? { sessionsEnded: revoked } : {}), requestId: dto.requestId },
    }));
    // The workspace's owners, administrators and billing contact hear about it. Never fails the action.
    await this.tellWorkspace(companyId, action, outcome.result.company, change.after);
    return { ...outcome.result, replayed: false, ...(revoked !== undefined ? { sessionsEnded: revoked } : {}) };
  }

  /** The mail that goes with each action. The admin's reason stays internal: it is not in the mail. */
  private async tellWorkspace(companyId: string, action: 'suspend' | 'reactivate' | 'plan' | 'trial_extend', company: Record<string, unknown>, after: Record<string, unknown>) {
    const date = (value: unknown) =>
      typeof value === 'string' ? new Date(value).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Asia/Kolkata' }) : null;
    if (action === 'suspend') return this.notices.notify(companyId, { type: 'account_suspended', at: formatNoticeTime(new Date()) });
    if (action === 'reactivate') return this.notices.notify(companyId, { type: 'account_reactivated' });
    if (action === 'plan') {
      const plan = String(company.subscriptionPlan ?? '');
      const cycle = company.billingCycle ? String(company.billingCycle) : null;
      return this.notices.notify(companyId, {
        type: 'plan_changed',
        planName: plan.charAt(0) + plan.slice(1).toLowerCase(),
        billingCycle: cycle ? cycle.charAt(0) + cycle.slice(1).toLowerCase() : null,
        until: date(company.subscriptionEndsAt),
        complimentary: company.complimentary === true,
      });
    }
    const trialEndsOn = date(company.trialEndsAt);
    const days = Number(after.days);
    if (trialEndsOn && days > 0) return this.notices.notify(companyId, { type: 'trial_extended', days, trialEndsOn });
  }

  // ---- notes and history ----

  addNote(companyId: string, admin: RequestUser, body: string) {
    return this.sys(async () => {
      await this.load(companyId);
      const note = await this.prisma.companyNote.create({ data: { companyId, authorId: admin.id, body: body.trim() } });
      // Platform trail only: the note is for admins and the tenant must not learn of it. The text is not copied.
      await this.audit.logPlatformAction({ userId: admin.id, adminEmail: admin.email, companyId, action: 'platform_tenant_note', entityType: 'CompanyNote', entityId: note.id, auditAction: AuditAction.CREATE, tenantCopy: false });
      const author = await this.prisma.user.findUnique({ where: { id: admin.id }, select: { name: true } });
      return { ...note, authorName: author?.name ?? null };
    });
  }

  /** Lifecycle history: admin lifecycle actions, notes and the company's own milestones, newest first. */
  history(companyId: string) {
    return this.sys(async () => {
      const c = await this.load(companyId);
      const created = await this.prisma.company.findUniqueOrThrow({ where: { id: companyId }, select: { createdAt: true } });
      const [actions, notes] = await Promise.all([
        this.prisma.platformAuditLog.findMany({
          where: { companyId, platformAction: { in: LIFECYCLE_AUDIT_ACTIONS.filter((a) => a !== 'platform_tenant_note') } },
          orderBy: { createdAt: 'desc' },
          take: 100,
          select: { id: true, createdAt: true, platformAction: true, reason: true, outcome: true, oldValues: true, newValues: true, user: { select: { name: true } } },
        }),
        this.prisma.companyNote.findMany({ where: { companyId }, orderBy: { createdAt: 'desc' }, take: 100 }),
      ]);
      const authors = await this.prisma.user.findMany({ where: { id: { in: [...new Set(notes.map((n) => n.authorId))] } }, select: { id: true, name: true } });
      const nameOf = new Map(authors.map((a) => [a.id, a.name]));
      const milestones = [
        { at: created.createdAt, label: 'Workspace created' },
        ...(c.trialStartsAt ? [{ at: c.trialStartsAt, label: 'Trial started' }] : []),
        ...(c.paidActivatedAt ? [{ at: c.paidActivatedAt, label: 'First paid plan' }] : []),
      ];
      return {
        company: { id: c.id, companyCode: c.companyCode, companyName: c.companyName, ...snapshot(c), suspendedReason: c.suspendedReason },
        actions: actions.map((a) => ({ ...a, adminName: a.user?.name ?? null, user: undefined })),
        notes: notes.map((n) => ({ ...n, authorName: nameOf.get(n.authorId) ?? null })),
        milestones,
      };
    });
  }
}
