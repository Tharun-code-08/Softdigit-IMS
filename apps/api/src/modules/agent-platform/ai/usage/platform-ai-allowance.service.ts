import { ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { AuditAction, MembershipStatus, Prisma } from '@prisma/client';
import { TenantContext } from '@/common/tenant/tenant-context';
import type { RequestUser } from '@/common/types/request-user';
import { PlatformAuditService } from '@/modules/platform/platform-audit.service';
import { PrismaService } from '@/prisma/prisma.service';
import { allowanceMonthStart, allowanceNextMonthStart, toAllowanceView, UserAllowanceService } from './user-allowance.service';

/** Bounds, in US cents. A company default may be 0 (no AI for its members unless another company gives some). */
export const COMPANY_DEFAULT_MAX_CENTS = 50_000;
export const TOP_UP_MIN_CENTS = 100;
export const TOP_UP_MAX_CENTS = 10_000;
/** All of one person's top-ups in one month together. */
export const TOP_UP_MONTH_MAX_CENTS = 50_000;
export const MEMBERS_PAGE_SIZE = 50;

const MICROS_PER_CENT = 10_000;
const toCents = (micros: number | bigint) => Math.round(Number(micros) / MICROS_PER_CENT);

export type TopUpView = { id: string; cents: number; note: string | null; grantedAt: string; grantedBy: string | null; fromThisCompany: boolean };
export type MemberAllowanceView = {
  userId: string;
  name: string;
  email: string;
  status: 'active' | 'suspended';
  percentUsed: number;
  /** Spending this month across all the person's companies, as the limit is. */
  spentCents: number;
  limitCents: number;
  baseCents: number;
  topUps: TopUpView[];
};
export type TenantAllowanceView = {
  platformDefaultCents: number;
  /** What each member gets on this workspace's plan when it has no allowance of its own. */
  planDefaultCents: number;
  /** The workspace's plan (internal id: TRIAL, PRO, PLUS). */
  plan: string;
  companyDefaultCents: number | null;
  monthStart: string;
  resetsAt: string;
  topUpLimits: { minCents: number; maxCents: number; monthMaxCents: number };
  members: MemberAllowanceView[];
  nextCursor: string | null;
};

const GRANT_SELECT = {
  id: true,
  companyId: true,
  extraMicros: true,
  note: true,
  createdAt: true,
  grantedBy: { select: { name: true } },
} satisfies Prisma.AiAllowanceGrantSelect;

/**
 * Platform admins set a company's monthly AI allowance and give people one-off top-ups for the current month, when
 * they ask. Everything runs with system access (a person's limit spans their companies); every change and every look
 * at the member list is written to the platform audit log. Money is shown here because the platform pays for AI; the
 * people using the assistant only ever see a percentage.
 */
@Injectable()
export class PlatformAiAllowanceService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly allowance: UserAllowanceService,
    private readonly platformAudit: PlatformAuditService,
  ) {}

  async view(companyId: string, query: { q?: string; cursor?: string }, actor: RequestUser, now = new Date()): Promise<TenantAllowanceView> {
    return TenantContext.runWithSystemAccess(async () => {
      const company = await this.requireCompany(companyId);
      const q = query.q?.trim();
      const memberships = await this.prisma.companyMembership.findMany({
        where: {
          companyId,
          status: { in: [MembershipStatus.ACTIVE, MembershipStatus.SUSPENDED] },
          user: {
            deletedAt: null,
            ...(q ? { OR: [{ name: { contains: q, mode: 'insensitive' } }, { email: { contains: q, mode: 'insensitive' } }] } : {}),
          },
        },
        orderBy: [{ user: { name: 'asc' } }, { id: 'asc' }],
        take: MEMBERS_PAGE_SIZE + 1,
        ...(query.cursor ? { cursor: { id: query.cursor }, skip: 1 } : {}),
        select: { id: true, status: true, user: { select: { id: true, name: true, email: true } } },
      });
      const page = memberships.slice(0, MEMBERS_PAGE_SIZE);
      const userIds = page.map((m) => m.user.id);
      const [limits, spent, grants] = await Promise.all([
        this.allowance.limitsFor(userIds, now),
        this.allowance.spentFor(userIds, now),
        this.prisma.aiAllowanceGrant.findMany({
          where: { userId: { in: userIds }, monthStart: allowanceMonthStart(now), revokedAt: null },
          orderBy: { createdAt: 'asc' },
          select: { ...GRANT_SELECT, userId: true },
        }),
      ]);

      await this.platformAudit.logPlatformAction({
        userId: actor.id,
        adminEmail: actor.email,
        companyId,
        action: 'platform_ai_allowance_view',
        entityType: 'AiAllowance',
        entityId: companyId,
        extra: { members: page.length, search: Boolean(q) },
        // Looking changes nothing for the workspace: recorded on the platform trail only, as other views are.
        tenantCopy: false,
      });

      return {
        platformDefaultCents: toCents(this.allowance.platformDefaultMicros()),
        planDefaultCents: toCents(this.allowance.planDefaultMicros(company.subscriptionPlan)),
        plan: company.subscriptionPlan,
        companyDefaultCents: company.aiAllowanceLimit ? toCents(company.aiAllowanceLimit.limitMicros) : null,
        monthStart: allowanceMonthStart(now).toISOString(),
        resetsAt: allowanceNextMonthStart(now).toISOString(),
        topUpLimits: { minCents: TOP_UP_MIN_CENTS, maxCents: TOP_UP_MAX_CENTS, monthMaxCents: TOP_UP_MONTH_MAX_CENTS },
        members: page.map((m) => {
          const limit = limits.get(m.user.id)!;
          const used = spent.get(m.user.id) ?? 0;
          return {
            userId: m.user.id,
            name: m.user.name,
            email: m.user.email,
            status: m.status === MembershipStatus.ACTIVE ? 'active' : 'suspended',
            percentUsed: toAllowanceView(used, 0, limit.limitMicros, now).percentUsed,
            spentCents: toCents(used),
            limitCents: toCents(limit.limitMicros),
            baseCents: toCents(limit.baseMicros),
            topUps: grants.filter((g) => g.userId === m.user.id).map((g) => toTopUpView(g, companyId)),
          };
        }),
        nextCursor: memberships.length > MEMBERS_PAGE_SIZE ? page[page.length - 1].id : null,
      };
    });
  }

  /** Sets the company's monthly allowance for each member, or (null) goes back to its plan's allowance. */
  async setDefault(companyId: string, limitCents: number | null, actor: RequestUser): Promise<{ companyDefaultCents: number | null }> {
    return TenantContext.runWithSystemAccess(async () => {
      const company = await this.requireCompany(companyId);
      const previous = company.aiAllowanceLimit ? toCents(company.aiAllowanceLimit.limitMicros) : null;
      if (limitCents === null) {
        await this.prisma.aiAllowanceCompanyLimit.deleteMany({ where: { companyId } });
      } else {
        const limitMicros = BigInt(limitCents * MICROS_PER_CENT);
        await this.prisma.aiAllowanceCompanyLimit.upsert({
          where: { companyId },
          create: { companyId, limitMicros, updatedById: actor.id },
          update: { limitMicros, updatedById: actor.id },
        });
      }
      await this.platformAudit.logPlatformAction({
        userId: actor.id,
        adminEmail: actor.email,
        companyId,
        action: 'platform_ai_allowance_default_set',
        auditAction: AuditAction.UPDATE,
        entityType: 'AiAllowance',
        entityId: companyId,
        oldValues: { companyDefaultCents: previous },
        extra: { companyDefaultCents: limitCents },
      });
      return { companyDefaultCents: limitCents };
    });
  }

  /**
   * Adds to a person's allowance for the current month only. The person must be an active member of the company. The
   * same requestId gives back the same top-up, so a repeated click or a retried request adds nothing more.
   */
  async topUp(
    companyId: string,
    userId: string,
    input: { cents: number; note?: string | null; requestId: string },
    actor: RequestUser,
    now = new Date(),
  ): Promise<{ topUp: TopUpView }> {
    return TenantContext.runWithSystemAccess(async () => {
      await this.requireCompany(companyId);
      await this.requireActiveMember(companyId, userId);
      const note = input.note?.trim() || null;
      const monthStart = allowanceMonthStart(now);

      const outcome = await this.prisma
        .$transaction(async (tx) => {
          // The allowance's own per-person lock: a top-up and a question never pass each other half-way.
          await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`ai-allowance:${userId}`}))`;
          const existing = await tx.aiAllowanceGrant.findUnique({ where: { requestId: input.requestId }, select: { ...GRANT_SELECT, userId: true } });
          if (existing) return { kind: 'existing' as const, grant: existing };
          const month = await tx.aiAllowanceGrant.aggregate({ where: { userId, monthStart, revokedAt: null }, _sum: { extraMicros: true } });
          const given = toCents(month._sum.extraMicros ?? 0n);
          if (given + input.cents > TOP_UP_MONTH_MAX_CENTS) return { kind: 'over' as const, given };
          const grant = await tx.aiAllowanceGrant.create({
            data: { userId, companyId, monthStart, extraMicros: BigInt(input.cents * MICROS_PER_CENT), note, grantedById: actor.id, requestId: input.requestId },
            select: { ...GRANT_SELECT, userId: true },
          });
          return { kind: 'created' as const, grant };
        })
        .catch(async (err: unknown) => {
          // Requests for one person queue on the lock; this is the same requestId sent for two different people at once.
          if (!(err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002')) throw err;
          const grant = await this.prisma.aiAllowanceGrant.findUniqueOrThrow({ where: { requestId: input.requestId }, select: { ...GRANT_SELECT, userId: true } });
          return { kind: 'existing' as const, grant };
        });

      if (outcome.kind === 'over') {
        throw new ConflictException({
          code: 'TOP_UP_MONTH_LIMIT',
          message: `This person has USD ${(outcome.given / 100).toFixed(2)} in top-ups this month; together they can be at most USD ${TOP_UP_MONTH_MAX_CENTS / 100}.`,
        });
      }
      if (outcome.kind === 'existing') {
        if (outcome.grant.userId !== userId || outcome.grant.companyId !== companyId) {
          throw new ConflictException({ code: 'REQUEST_ID_REUSED', message: 'This request was already used for another top-up. Open the dialog again.' });
        }
        return { topUp: toTopUpView(outcome.grant, companyId) };
      }
      await this.platformAudit.logPlatformAction({
        userId: actor.id,
        adminEmail: actor.email,
        companyId,
        action: 'platform_ai_allowance_top_up',
        auditAction: AuditAction.CREATE,
        entityType: 'AiAllowanceGrant',
        entityId: outcome.grant.id,
        extra: { userId, cents: input.cents, monthStart: monthStart.toISOString(), note },
        // The note is the admin's own.
        tenantValues: { extra: { userId, cents: input.cents, monthStart: monthStart.toISOString() } },
      });
      return { topUp: toTopUpView(outcome.grant, companyId) };
    });
  }

  /** Takes back a top-up given from this company this month. Earlier months' top-ups have ended and stay as they were. */
  async revoke(companyId: string, userId: string, grantId: string, actor: RequestUser, now = new Date()): Promise<{ revoked: true }> {
    return TenantContext.runWithSystemAccess(async () => {
      await this.requireCompany(companyId);
      const grant = await this.prisma.aiAllowanceGrant.findFirst({
        where: { id: grantId, userId, companyId, revokedAt: null },
        select: { id: true, monthStart: true, extraMicros: true },
      });
      if (!grant) throw new NotFoundException({ code: 'TOP_UP_NOT_FOUND', message: 'That top-up was not found.' });
      if (grant.monthStart.getTime() !== allowanceMonthStart(now).getTime()) {
        throw new ConflictException({ code: 'TOP_UP_ENDED', message: 'That top-up was for an earlier month and has already ended.' });
      }
      const { count } = await this.prisma.aiAllowanceGrant.updateMany({
        where: { id: grant.id, revokedAt: null },
        data: { revokedAt: now, revokedById: actor.id },
      });
      if (count === 0) return { revoked: true as const };
      await this.platformAudit.logPlatformAction({
        userId: actor.id,
        adminEmail: actor.email,
        companyId,
        action: 'platform_ai_allowance_top_up_revoke',
        auditAction: AuditAction.DELETE,
        entityType: 'AiAllowanceGrant',
        entityId: grant.id,
        oldValues: { cents: toCents(grant.extraMicros) },
        extra: { userId },
      });
      return { revoked: true as const };
    });
  }

  private async requireCompany(companyId: string) {
    const company = await this.prisma.company.findUnique({ where: { id: companyId }, select: { id: true, subscriptionPlan: true, aiAllowanceLimit: { select: { limitMicros: true } } } });
    if (!company) throw new NotFoundException({ code: 'TENANT_NOT_FOUND', message: 'Organisation not found' });
    return company;
  }

  private async requireActiveMember(companyId: string, userId: string) {
    const membership = await this.prisma.companyMembership.findFirst({
      where: { companyId, userId, status: MembershipStatus.ACTIVE, user: { deletedAt: null } },
      select: { id: true },
    });
    if (!membership) throw new NotFoundException({ code: 'MEMBER_NOT_FOUND', message: 'That person is not an active member of this organisation.' });
  }
}

function toTopUpView(
  grant: { id: string; companyId: string; extraMicros: bigint; note: string | null; createdAt: Date; grantedBy: { name: string } | null },
  companyId: string,
): TopUpView {
  return {
    id: grant.id,
    cents: toCents(grant.extraMicros),
    note: grant.note,
    grantedAt: grant.createdAt.toISOString(),
    grantedBy: grant.grantedBy?.name ?? null,
    fromThisCompany: grant.companyId === companyId,
  };
}
