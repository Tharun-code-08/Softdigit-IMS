import { BadRequestException, Injectable } from '@nestjs/common';
import { companyToday } from '../../../common/utils/tenant-today';
import { toE164 } from '../../../common/otp/phone';
import { PrismaService } from '../../../prisma/prisma.service';
import { BusinessMailService } from '../../business-mail/business-mail.service';
import { visibleLeads, type CrmScope } from '../access/crm-access';
import { ContactPermissionService } from '../contact/contact-permission.service';
import { isEmailAddress } from '../people/email-address';
import { timed } from '../report-builder/report-limits';
import { CAMPAIGN_LIMITS, type CampaignChannel } from './campaign-limits';
import { ofLeads, type SegmentDefinition } from './segment-definition';
import { segmentCustomers, segmentLeads } from './segment-query';

export type Member = { customerId: string | null; leadId: string | null; name: string; address: string };
export type Audience = {
  /** Customers, or open leads, in the group. */
  customers: number;
  /** Those who may be written to, each number or address once. */
  members: Member[];
  /** Why the others may not. `cameBack`: mail to them bounced, or they reported it as spam. */
  without: { noNumber: number; notAsked: number; stopped: number; sameNumber: number; cameBack: number };
};

const addressOn = (channel: CampaignChannel, { phone, email }: { phone: string | null; email: string | null }): string | null => {
  if (channel === 'WHATSAPP') return phone ? toE164(phone) : null;
  const mail = email?.trim().toLowerCase();
  return mail && isEmailAddress(mail) ? mail : null;
};

/** Who is in a group at this moment, and who of them agreed to offers on this channel. */
@Injectable()
export class AudienceService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly permissions: ContactPermissionService,
    private readonly mails: BusinessMailService,
  ) {}

  /** Of leads, only those the person behind `scope` may see. */
  async of(scope: CrmScope, shopId: string, definition: SegmentDefinition, channel: CampaignChannel): Promise<Audience> {
    const { companyId } = scope;
    const today = await companyToday(this.prisma, companyId);
    const most = CAMPAIGN_LIMITS.people + 1;
    const leads = ofLeads(definition);
    const rows = await timed(this.prisma, CAMPAIGN_LIMITS.timeoutMs, (tx) => (leads ? segmentLeads(tx, { seen: visibleLeads(scope), shopId, now: new Date(), most }, definition) : segmentCustomers(tx, { companyId, shopId, today, most }, definition)), 'This group takes too long to work out. Choose fewer days or fewer conditions.');
    if (rows.length > CAMPAIGN_LIMITS.people) throw new BadRequestException(`This group has more than ${CAMPAIGN_LIMITS.people} ${leads ? 'leads' : 'customers'}. Narrow it down.`);

    const without = { noNumber: 0, notAsked: 0, stopped: 0, sameNumber: 0, cameBack: 0 };
    const byAddress = new Map<string, Member>();
    for (const row of rows) {
      const address = addressOn(channel, row);
      if (!address) without.noNumber += 1;
      else if (byAddress.has(address)) without.sameNumber += 1;
      else byAddress.set(address, { customerId: leads ? null : row.id, leadId: leads ? row.id : null, name: row.name, address });
    }
    const addresses = [...byAddress.keys()];
    const [said, cameBack] = await Promise.all([this.permissions.offersTo(companyId, shopId, addresses, channel), channel === 'EMAIL' ? this.mails.suppressedAmong(companyId, addresses) : new Set<string>()]);
    const members: Member[] = [];
    for (const member of byAddress.values()) {
      const answer = said.get(member.address) ?? 'NOT_ASKED';
      if (answer === 'STOPPED') without.stopped += 1;
      else if (answer !== 'YES') without.notAsked += 1;
      else if (cameBack.has(member.address)) without.cameBack += 1;
      else members.push(member);
    }
    return { customers: rows.length, members, without };
  }
}
