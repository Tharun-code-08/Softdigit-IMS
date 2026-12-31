import { BadRequestException, Injectable } from '@nestjs/common';
import { companyToday } from '../../../common/utils/tenant-today';
import { toE164 } from '../../../common/otp/phone';
import { PrismaService } from '../../../prisma/prisma.service';
import { ContactPermissionService } from '../contact/contact-permission.service';
import { timed } from '../report-builder/report-limits';
import { CAMPAIGN_LIMITS } from './campaign-limits';
import type { SegmentDefinition } from './segment-definition';
import { segmentCustomers } from './segment-query';

export type Member = { customerId: string; name: string; address: string };
export type Audience = {
  /** Customers in the group. */
  customers: number;
  /** Those who may be written to, each number once. */
  members: Member[];
  /** Why the others may not. */
  without: { noNumber: number; notAsked: number; stopped: number; sameNumber: number };
};

/** Who is in a group at this moment, and who of them agreed to offers. */
@Injectable()
export class AudienceService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly permissions: ContactPermissionService,
  ) {}

  async of(companyId: string, shopId: string, definition: SegmentDefinition): Promise<Audience> {
    const today = await companyToday(this.prisma, companyId);
    const rows = await timed(this.prisma, CAMPAIGN_LIMITS.timeoutMs, (tx) => segmentCustomers(tx, { companyId, shopId, today, most: CAMPAIGN_LIMITS.people + 1 }, definition), 'This group takes too long to work out. Choose fewer days or fewer conditions.');
    if (rows.length > CAMPAIGN_LIMITS.people) throw new BadRequestException(`This group has more than ${CAMPAIGN_LIMITS.people} customers. Narrow it down.`);

    const without = { noNumber: 0, notAsked: 0, stopped: 0, sameNumber: 0 };
    const byNumber = new Map<string, Member>();
    for (const row of rows) {
      const address = row.phone ? toE164(row.phone) : null;
      if (!address) without.noNumber += 1;
      else if (byNumber.has(address)) without.sameNumber += 1;
      else byNumber.set(address, { customerId: row.id, name: row.name, address });
    }
    const said = await this.permissions.offersTo(companyId, shopId, [...byNumber.keys()]);
    const members: Member[] = [];
    for (const member of byNumber.values()) {
      const answer = said.get(member.address) ?? 'NOT_ASKED';
      if (answer === 'YES') members.push(member);
      else if (answer === 'STOPPED') without.stopped += 1;
      else without.notAsked += 1;
    }
    return { customers: rows.length, members, without };
  }
}
