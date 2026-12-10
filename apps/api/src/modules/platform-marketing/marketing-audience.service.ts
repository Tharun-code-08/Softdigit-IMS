import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { TenantContext } from '../../common/tenant/tenant-context';
import { PrismaService } from '../../prisma/prisma.service';
import { MARKETING_MAX_AUDIENCE, type MarketingSegment } from './marketing.constants';

/** The workspaces a campaign may reach a person through: live, and not suspended. */
function reachableCompany(segment: MarketingSegment): Prisma.CompanyWhereInput {
  return {
    isActive: true,
    suspendedAt: null,
    ...(segment === 'trial' ? { subscriptionPlan: 'TRIAL' } : segment === 'paid' ? { subscriptionPlan: { in: ['PRO', 'PLUS'] } } : {}),
  };
}

/**
 * Who a campaign may go to. Everyone in this list asked for it themselves (the sign-up box or the
 * switch in their settings, both made while signed in to their own account), and none of these
 * hold:
 * - the account is deleted or switched off;
 * - the person has no active seat in a live workspace of the segment;
 * - ANY active workspace the person belongs to has opted out of platform marketing: someone who works
 *   in two workspaces is left out if one of them said no (the cautious reading).
 *
 * An address on the suppression list (bounced or reported spam before) is left out too, by `resolve`.
 */
export function audienceWhere(segment: MarketingSegment, extra: Prisma.UserWhereInput = {}): Prisma.UserWhereInput {
  return {
    ...extra,
    marketingOptIn: true,
    isActive: true,
    deletedAt: null,
    memberships: { some: { status: 'ACTIVE', company: reachableCompany(segment) } },
    NOT: { memberships: { some: { status: 'ACTIVE', company: { platformMarketingOptOut: true } } } },
  };
}

export type AudienceMember = { id: string; email: string };

export class AudienceTooLargeError extends Error {
  constructor(readonly limit: number) {
    super(`This audience is larger than ${limit} people. Narrow it to a segment, or ask for the limit to be raised.`);
    this.name = 'AudienceTooLargeError';
  }
}

@Injectable()
export class MarketingAudienceService {
  constructor(private readonly prisma: PrismaService) {}

  private sys<T>(fn: () => Promise<T>) {
    return TenantContext.runWithSystemAccess(fn);
  }

  /** Everyone a campaign to this segment would go to right now, without anyone on the suppression list. */
  async resolve(segment: MarketingSegment): Promise<AudienceMember[]> {
    return this.sys(async () => {
      const members: AudienceMember[] = [];
      let cursor: string | undefined;
      for (;;) {
        const page = await this.prisma.user.findMany({
          where: audienceWhere(segment),
          select: { id: true, email: true },
          orderBy: { id: 'asc' },
          take: 500,
          ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
        });
        if (page.length === 0) break;
        cursor = page[page.length - 1].id;
        const emails = page.map((u) => u.email.trim().toLowerCase());
        const blocked = new Set((await this.prisma.emailSuppression.findMany({ where: { email: { in: emails } }, select: { email: true } })).map((r) => r.email));
        for (const user of page) {
          const email = user.email.trim().toLowerCase();
          if (!email || blocked.has(email)) continue;
          members.push({ id: user.id, email });
          if (members.length > MARKETING_MAX_AUDIENCE) throw new AudienceTooLargeError(MARKETING_MAX_AUDIENCE);
        }
        if (page.length < 500) break;
      }
      return members;
    });
  }

  /** Whether this person is still someone a campaign to this segment may go to (checked again just before each send). */
  async isEligible(userId: string, segment: MarketingSegment): Promise<boolean> {
    return this.sys(async () => (await this.prisma.user.count({ where: audienceWhere(segment, { id: userId }) })) > 0);
  }
}
