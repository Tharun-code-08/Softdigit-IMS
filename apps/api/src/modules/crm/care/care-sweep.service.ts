import { createHash, randomBytes } from 'node:crypto';
import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Prisma, type CrmCareItem, type CrmWaTemplate } from '@prisma/client';
import { ModuleAccessService } from '../../../common/config/module-access.service';
import { toE164 } from '../../../common/otp/phone';
import { TenantContext } from '../../../common/tenant/tenant-context';
import { businessDate } from '../../../common/utils/business-date';
import { companyTimeZone } from '../../../common/utils/tenant-today';
import { PrismaService } from '../../../prisma/prisma.service';
import { WhatsAppBusinessService } from '../../whatsapp-business/whatsapp-business.service';
import { nextWorkingMoment } from '../automations/working-hours';
import { CampaignSender, type Account } from '../campaigns/campaign-sender.service';
import { TemplatesService } from '../inbox/templates.service';
import { timed } from '../report-builder/report-limits';
import { CrmSetupService } from '../setup/crm-setup.service';
import type { CrmSetup } from '../setup/crm-setup.schema';
import { dueFor } from './care-due';
import { CARE_LIMITS, LATE_DAYS, LINK_DAYS, asks, purposeOf, unsent } from './care-kinds';
import { askedTicket } from './tickets';

const ITEM = { rule: { include: { template: true, shop: { select: { shopName: true } }, company: { select: { companyName: true } } } }, customer: { select: { customerName: true, phone: true } } } satisfies Prisma.CrmCareItemInclude;
type Item = Prisma.CrmCareItemGetPayload<{ include: typeof ITEM }>;
/** What it is about is over, or it waited through a pause or behind a full day: a message now would only puzzle. */
const late = (item: Pick<Item, 'kind' | 'aboutDate' | 'createdAt'>, now: Date, today: Date) =>
  ((item.kind === 'WARRANTY' || item.kind === 'RENEWAL' || item.kind === 'BIRTHDAY') && item.aboutDate !== null && item.aboutDate < today) || item.createdAt.getTime() < now.getTime() - LATE_DAYS * 86_400_000;
export const hashOfToken = (token: string) => createHash('sha256').update(token).digest('hex');

/**
 * Finds the customers a shop's rules have something for, and writes to those who agreed (#1098). For everybody else
 * there is a task for staff, so that nobody is forgotten because they never ticked a box.
 */
@Injectable()
export class CareSweep {
  private readonly logger = new Logger(CareSweep.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly setups: CrmSetupService,
    private readonly modules: ModuleAccessService,
    private readonly business: WhatsAppBusinessService,
    private readonly templates: TemplatesService,
    private readonly sender: CampaignSender,
    private readonly config: ConfigService,
  ) {}

  /** Where the pages of this server are for people outside, or null when it was not set up. */
  base(): string | null {
    return this.config.get<string>('PUBLIC_API_URL')?.trim().replace(/\/$/, '') || null;
  }

  async sweep(now = new Date()): Promise<void> {
    const companies = await TenantContext.runWithSystemAccess(async () => await this.prisma.$queryRaw<{ id: string }[]>`
      SELECT company_id AS id FROM crm_care_rules WHERE active UNION SELECT company_id FROM crm_care_items WHERE state IN ('WAITING', 'SENDING')`);
    for (const { id } of companies) await this.company(id, now);
  }

  async company(companyId: string, now = new Date()): Promise<void> {
    await TenantContext.run({ companyId, inRLSTx: false, systemAccess: false }, async () => {
      try {
        await this.hung(companyId, now);
        const { document: setup } = await this.setups.live(companyId);
        if (!setup.features.care || !(await this.modules.isEnabled(companyId, null, 'crm'))) return;
        const timeZone = await companyTimeZone(this.prisma, companyId);
        const today = businessDate(now, timeZone);
        for (const rule of await this.prisma.crmCareRule.findMany({ where: { companyId, active: true, ...(setup.features.loyalty ? {} : { kind: { not: 'BIRTHDAY' } }) } })) {
          if (rule.kind === 'SOLVED' && !setup.features.serviceDesk) continue;
          const since = businessDate(rule.activeSince ?? now, timeZone);
          const found = await timed(this.prisma, 15_000, (tx) => dueFor(tx, rule, today, since, CARE_LIMITS.found, timeZone), 'Took too long');
          if (found.length > 0) await this.prisma.crmCareItem.createMany({ data: found.map((one) => ({ companyId, shopId: rule.shopId, ruleId: rule.id, kind: rule.kind, customerId: one.customerId, about: one.about.slice(0, 200), aboutDate: one.aboutDate, sourceKey: one.key })), skipDuplicates: true });
        }
        const atWork = nextWorkingMoment(now, setup.workingHours, timeZone).getTime() <= now.getTime();
        await this.settle(companyId, setup, atWork, now, today);
      } catch (error) {
        this.logger.error(`Care after the sale was not worked on for ${companyId}: ${error instanceof Error ? error.message : String(error)}`);
      }
    });
  }

  /** Nobody knows whether these went: they are not sent again, and staff can ask. */
  private async hung(companyId: string, now: Date): Promise<void> {
    const rows = await this.prisma.crmCareItem.findMany({ where: { companyId, state: 'SENDING', updatedAt: { lt: new Date(now.getTime() - CARE_LIMITS.hungMs) } }, select: { id: true, kind: true } });
    for (const { id, kind } of rows) {
      await this.prisma.crmCampaignRecipient.updateMany({ where: { careItemId: id, state: 'SENDING' }, data: { state: 'UNKNOWN' } });
      await this.prisma.crmCareItem.updateMany({ where: { id, state: 'SENDING' }, data: { state: unsent(kind), note: 'A message may or may not have gone' } });
    }
  }

  private async settle(companyId: string, setup: CrmSetup, atWork: boolean, now: Date, today: Date): Promise<void> {
    const waiting = await this.prisma.crmCareItem.findMany({ where: { companyId, state: 'WAITING', OR: [{ ruleId: null }, { rule: { active: true } }] }, include: ITEM, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }], take: CARE_LIMITS.found });
    if (waiting.length === 0) return;
    const account = setup.features.inbox ? await this.business.ownSender(companyId) : null;
    let left = Math.min(CARE_LIMITS.perRound, setup.whatsapp.campaignsADay - (await this.sender.sentToday(companyId, now)));
    /** Asked of Meta once in a round: a message can be stopped at any time. */
    const asked = new Map<string, CrmWaTemplate>();
    for (const item of waiting) {
      const address = item.customer.phone ? toE164(item.customer.phone) : null;
      // Meant for staff from the start: there is nothing to explain.
      if (item.rule && !item.rule.template) {
        await this.pass(item, null);
        continue;
      }
      const why = late(item, now, today) ? 'It waited too long to be sent' : await this.cannot(item, setup, account, address);
      if (why) {
        await this.pass(item, why);
        continue;
      }
      if (!atWork || left <= 0) continue;
      const stored = item.rule!.template!;
      const template = asked.get(stored.id) ?? (await this.templates.asOfNow(stored, account!.accessToken()));
      asked.set(stored.id, template);
      if (template.status !== 'APPROVED') {
        await this.pass(item, 'WhatsApp does not approve the message any more');
        continue;
      }
      // Meta may have filed it as an offer since: then a yes to service messages is not enough any more.
      const purpose = purposeOf(item.kind, template.category);
      const refused = purpose === purposeOf(item.kind, stored.category) ? null : await this.sender.notAllowed({ companyId, shopId: item.shopId, address: address! }, purpose);
      if (refused) {
        await this.pass(item, refused);
        continue;
      }
      left -= 1;
      if (!(await this.write(item, template, account!, address!))) return;
    }
  }

  /** Why this customer is not written to by the program, or null. */
  private async cannot(item: Item, setup: CrmSetup, account: Account | null, address: string | null): Promise<string | null> {
    if (!item.rule) return 'The reminder was deleted';
    if (item.kind === 'SOLVED') {
      const { id, solvedAt } = askedTicket(item.sourceKey);
      const ticket = setup.features.serviceDesk ? await this.prisma.crmComplaint.findFirst({ where: { id, companyId: item.companyId, state: 'SOLVED' }, select: { solvedAt: true } }) : null;
      if (ticket?.solvedAt?.getTime() !== solvedAt) return 'The ticket was opened again';
    }
    if (!setup.features.inbox) return 'The WhatsApp inbox is switched off';
    if (!account || account.businessAccountId !== item.rule.template!.wabaId) return 'No WhatsApp number is connected for this message';
    if (!address) return 'No mobile number';
    return this.sender.notAllowed({ companyId: item.companyId, shopId: item.shopId, address }, purposeOf(item.kind, item.rule.template!.category));
  }

  /** Over to staff, or to nobody. */
  private async pass(item: CrmCareItem, note: string | null): Promise<void> {
    await this.prisma.crmCareItem.updateMany({ where: { id: item.id, state: 'WAITING' }, data: { state: unsent(item.kind, note?.startsWith('Asked for no more')), note } });
  }

  /** False when this round should end. */
  private async write(item: Item, template: CrmWaTemplate, account: Account, address: string): Promise<boolean> {
    const token = asks(item.kind) ? randomBytes(24).toString('base64url') : null;
    const base = this.base();
    if (token && !base) {
      await this.pass(item, 'The address of the feedback page is not set up');
      return true;
    }
    const recipient = await this.prisma.$transaction(async (tx) => {
      // Taken once, and only while the rule is on.
      const mine = await tx.crmCareItem.updateMany({ where: { id: item.id, state: 'WAITING', rule: { active: true } }, data: { state: 'SENDING' } });
      if (mine.count === 0) return null;
      if (token) {
        const data = { tokenHash: hashOfToken(token), expiresAt: new Date(Date.now() + LINK_DAYS * 86_400_000) };
        await tx.crmFeedback.upsert({ where: { itemId: item.id }, create: { ...data, companyId: item.companyId, shopId: item.shopId, itemId: item.id, customerId: item.customerId }, update: data });
      }
      return tx.crmCampaignRecipient.create({ data: { companyId: item.companyId, shopId: item.shopId, careItemId: item.id, customerId: item.customerId, name: item.customer.customerName, address, state: 'SENDING', claimedAt: new Date() } });
    });
    if (!recipient) return true;
    const date = item.aboutDate?.toLocaleDateString('en-IN', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });
    const result = await this.sender.deliver(recipient, template, account, { name: item.customer.customerName, company: item.rule!.company.companyName, shop: item.rule!.shop.shopName, about: item.about, ...(date ? { date } : {}), ...(token ? { link: `${base}/api/v1/public/crm/feedback/${token}` } : {}) });
    const settle = (state: string, note: string | null) => this.prisma.crmCareItem.updateMany({ where: { id: item.id, state: 'SENDING' }, data: { state, note } });
    if (result.went === 'sent') {
      await settle('SENT', null);
      return true;
    }
    if (result.went === 'unknown') {
      await settle(unsent(item.kind), 'A message may or may not have gone');
      return false;
    }
    const { kind, reason } = result;
    if (kind === 'slower') {
      await settle('WAITING', null);
      return false;
    }
    if (kind === 'person' || kind === 'stopped') {
      await settle(unsent(item.kind, kind === 'stopped'), reason);
      return true;
    }
    await settle(unsent(item.kind), reason);
    await this.prisma.crmCareRule.updateMany({ where: { id: item.ruleId!, active: true }, data: { active: false, stopReason: `WhatsApp: ${reason}`.slice(0, 300) } });
    return false;
  }
}
