import { BadRequestException, ConflictException, ForbiddenException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { AuditAction, CrmAiState, CrmSetupState, CrmStageKind, CrmStatusKind, Prisma, type CrmAutomationRun } from '@prisma/client';
import { leaveComments } from '../../../common/record-comments/commented';
import { TenantContext } from '../../../common/tenant/tenant-context';
import type { RequestUser } from '../../../common/types/request-user';
import { PrismaService } from '../../../prisma/prisma.service';
import { AuditService } from '../../audit/audit.service';
import { binned, managesShop, visibleDeals } from '../access/crm-access';
import { AutomationRunner, LEAD_DELETED } from '../automations/automation-runner.service';
import { addEvent, refreshFollowUp } from '../leads/lead-store';
import { LeadsService, type Opened } from '../leads/leads.service';
import { lockPerson } from '../people/same-person';
import { BIN_DAYS, putDealIn, takeDealOut } from './bin-store';

type Tx = Prisma.TransactionClient;
export type BinOf = 'leads' | 'deals';

type Waiting = { id: string; deletedAt: Date | null; deletedById: string | null; shop: { id: string; shopName: string } | null; contact: { name: string }; text: string };

const DAY = 86_400_000;
const AT_ONCE = 200;
const dealNotFound = () => new NotFoundException('Deal not found');
const notInBin = () => new NotFoundException('This is not in the Bin');
const count = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`;

/**
 * Deleting a lead or a deal, and taking it back (#1171). Only whoever manages its shop. A record in the Bin keeps its
 * history and is left out everywhere else (`access/crm-access.ts`); after 30 days it is removed for good.
 */
@Injectable()
export class BinService {
  private readonly logger = new Logger(BinService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly leads: LeadsService,
    private readonly runner: AutomationRunner,
    private readonly audit: AuditService,
  ) {}

  // ── the list ──────────────────────────────────────────────────────────────

  async list(user: RequestUser, of: BinOf, page = 1, limit = 25) {
    const { scope } = await this.leads.open(user);
    const where = binned(scope);
    const paged = { orderBy: [{ deletedAt: 'desc' as const }, { id: 'desc' as const }], skip: (page - 1) * limit, take: limit };
    const shared = { id: true, deletedAt: true, deletedById: true, shop: { select: { id: true, shopName: true } }, contact: { select: { name: true } } };
    const [rows, total]: [Waiting[], number] = of === 'leads'
      ? await Promise.all([
        this.prisma.crmLead.findMany({ where, ...paged, select: { ...shared, need: true } }).then((found) => found.map(({ need, ...row }) => ({ ...row, text: need }))),
        this.prisma.crmLead.count({ where }),
      ])
      : await Promise.all([
        this.prisma.crmDeal.findMany({ where, ...paged, select: { ...shared, title: true } }).then((found) => found.map(({ title, ...row }) => ({ ...row, text: title }))),
        this.prisma.crmDeal.count({ where }),
      ]);
    const people = new Map((await this.prisma.user.findMany({ where: { id: { in: rows.flatMap((row) => row.deletedById ?? []) } }, select: { id: true, name: true, email: true } })).map((one) => [one.id, one.name ?? one.email]));
    return {
      items: rows.map((row) => ({
        id: row.id, name: row.contact.name, text: row.text, shop: row.shop && { id: row.shop.id, name: row.shop.shopName },
        deletedAt: row.deletedAt!, deletedBy: row.deletedById ? (people.get(row.deletedById) ?? null) : null, goneOn: new Date(row.deletedAt!.getTime() + BIN_DAYS * DAY),
      })),
      total, page, limit,
    };
  }

  // ── leads ─────────────────────────────────────────────────────────────────

  async deleteLead(user: RequestUser, id: string, withDeals: boolean) {
    await this.leadIn(await this.leads.open(user), id, withDeals);
    await this.audit.logTenant(user, { action: AuditAction.DELETE, entityType: 'crm_lead', entityId: id, metadata: { bin: true } });
    return { id };
  }

  async leadIn({ scope, setup }: Opened, id: string, withDeals: boolean): Promise<void> {
    await this.prisma.$transaction(async (tx) => {
      // The runs first, as the automations do it: the other order could make the two wait for each other.
      const runs = await this.runsOf(tx, { leadId: id });
      const lead = await this.leads.lockVisible(tx, scope, id);
      if (!managesShop(scope, lead.shopId)) throw new ForbiddenException('Only a manager deletes a lead');
      if (lead.statusKind === CrmStatusKind.CONVERTED) throw new BadRequestException('This lead became a customer. It stays as sales history');
      await tx.$queryRaw`SELECT 1 FROM crm_deals WHERE lead_id = ${id}::uuid ORDER BY id FOR UPDATE`;
      const deals = await tx.crmDeal.findMany({ where: { leadId: id, deletedAt: null } });
      if (deals.some((one) => one.stageKind === CrmStageKind.WON)) throw new BadRequestException('This lead has a won deal. It stays as sales history');
      const open = deals.filter((one) => one.stageKind === CrmStageKind.OPEN);
      if (open.length > 0 && !withDeals) throw new ConflictException({ code: 'HAS_DEALS', message: `This lead has ${count(open.length, 'open deal')}`, details: { deals: open.length } });
      const at = new Date();
      await tx.crmLead.update({ where: { id }, data: { deletedAt: at, deletedById: scope.userId, aiDueAt: null } });
      await addEvent(tx, lead, 'DELETED', scope.userId);
      for (const deal of open) await putDealIn(tx, setup, deal, at, scope.userId);
      // The chat stays, answered by people: what the AI asks for would go into a lead that is not there.
      await tx.crmPeriod.updateMany({ where: { leadId: id, aiState: CrmAiState.ON }, data: { aiState: CrmAiState.OFF, aiDueAt: null } });
      for (const run of runs) await this.runner.stop(tx, run, LEAD_DELETED);
    });
  }

  async restoreLead(user: RequestUser, id: string) {
    await this.leadOut(await this.leads.open(user), id);
    await this.audit.logTenant(user, { action: AuditAction.UPDATE, entityType: 'crm_lead', entityId: id, metadata: { restored: true } });
    return { id };
  }

  async leadOut({ scope, setup }: Opened, id: string): Promise<void> {
    await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT 1 FROM crm_leads WHERE id = ${id}::uuid FOR UPDATE`;
      const lead = await tx.crmLead.findFirst({ where: { AND: [binned(scope), { id }] } });
      if (!lead) throw notInBin();
      // Those that went with it, not one that was deleted by itself before.
      const deals = await tx.crmDeal.findMany({ where: { leadId: id, deletedAt: lead.deletedAt } });
      await tx.crmLead.update({ where: { id }, data: { deletedAt: null, deletedById: null } });
      await refreshFollowUp(tx, id);
      await addEvent(tx, lead, 'RESTORED', scope.userId);
      for (const deal of deals) await takeDealOut(tx, setup, deal, scope.userId);
    });
  }

  // ── deals ─────────────────────────────────────────────────────────────────

  async deleteDeal(user: RequestUser, id: string) {
    await this.dealIn(await this.leads.open(user), id);
    await this.audit.logTenant(user, { action: AuditAction.DELETE, entityType: 'crm_deal', entityId: id, metadata: { bin: true } });
    return { id };
  }

  async dealIn({ scope, setup }: Opened, id: string): Promise<void> {
    await this.prisma.$transaction(async (tx) => {
      const runs = await this.runsOf(tx, { dealId: id });
      await tx.$queryRaw`SELECT 1 FROM crm_deals WHERE id = ${id}::uuid FOR UPDATE`;
      const deal = await tx.crmDeal.findFirst({ where: { AND: [visibleDeals(scope), { id }] } });
      if (!deal) throw dealNotFound();
      if (!managesShop(scope, deal.shopId)) throw new ForbiddenException('Only a manager deletes a deal');
      if (deal.stageKind === CrmStageKind.WON) throw new BadRequestException('This deal was won. It stays as sales history');
      await putDealIn(tx, setup, deal, new Date(), scope.userId);
      for (const run of runs) await this.runner.stop(tx, run, 'The deal was deleted');
    });
  }

  async restoreDeal(user: RequestUser, id: string) {
    await this.dealOut(await this.leads.open(user), id);
    await this.audit.logTenant(user, { action: AuditAction.UPDATE, entityType: 'crm_deal', entityId: id, metadata: { restored: true } });
    return { id };
  }

  async dealOut({ scope, setup }: Opened, id: string): Promise<void> {
    await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT 1 FROM crm_deals WHERE id = ${id}::uuid FOR UPDATE`;
      const deal = await tx.crmDeal.findFirst({ where: { AND: [binned(scope), { id }] }, include: { lead: { select: { deletedAt: true } } } });
      if (!deal) throw notInBin();
      if (deal.lead?.deletedAt) throw new ConflictException({ code: 'LEAD_IN_BIN', message: 'Its lead is in the Bin too. Restore the lead first' });
      await takeDealOut(tx, setup, deal, scope.userId);
    });
  }

  private async runsOf(tx: Tx, of: { leadId: string } | { dealId: string }): Promise<CrmAutomationRun[]> {
    const open = { ...of, state: { in: ['RUNNING', 'WAITING', 'APPROVAL'] } };
    const found = await tx.crmAutomationRun.findMany({ where: open, orderBy: { id: 'asc' }, select: { id: true } });
    for (const { id } of found) await tx.$queryRaw`SELECT 1 FROM crm_automation_runs WHERE id = ${id}::uuid FOR UPDATE`;
    return tx.crmAutomationRun.findMany({ where: { ...open, id: { in: found.map((one) => one.id) } } });
  }

  // ── old closed leads, for a shop that wants it ────────────────────────────

  /**
   * Puts leads into the Bin that were closed long ago and never bought anything, after as many months as the company chose.
   * Through the Bin, so that a mistake can be taken back for 30 days. Nothing while the company has not chosen.
   */
  async cleanUp(now = new Date()): Promise<number> {
    const setups = await TenantContext.runWithSystemAccess(() => this.prisma.crmSetupVersion.findMany({ where: { state: CrmSetupState.PUBLISHED }, orderBy: [{ companyId: 'asc' }, { version: 'desc' }], distinct: ['companyId'], select: { companyId: true, document: true } }));
    let binnedNow = 0;
    for (const { companyId, document } of setups) {
      // Only this one choice is read: an odd document of one company must not stop the others.
      const months = (document as { cleanup?: { closedLeadMonths?: unknown } } | null)?.cleanup?.closedLeadMonths;
      if (typeof months !== 'number' || months < 6) continue;
      const before = new Date(now);
      before.setUTCMonth(before.getUTCMonth() - months);
      const old: Prisma.CrmLeadWhereInput = {
        companyId, deletedAt: null, statusKind: CrmStatusKind.CLOSED, statusAt: { lt: before }, convertedAt: null,
        // Nothing was sold or is being sold, and nobody is still at work on it.
        deals: { none: { stageKind: { in: [CrmStageKind.OPEN, CrmStageKind.WON] } } }, activities: { none: { type: 'FOLLOW_UP', doneAt: null } }, tasks: { none: { doneAt: null } },
        meetings: { none: { state: 'PLANNED', endsAt: { gt: now } } }, visits: { none: { checkedOutAt: null, onDay: { gte: new Date(now.getTime() - 86_400_000) } } },
        // One that somebody took back from the Bin is wanted: it waits its time once more.
        events: { none: { type: 'RESTORED', createdAt: { gt: before } } },
      };
      binnedNow += await TenantContext.run({ companyId, inRLSTx: false, systemAccess: false }, async () => {
        let count = 0;
        for (const { id } of await this.prisma.crmLead.findMany({ where: old, orderBy: { statusAt: 'asc' }, take: AT_ONCE, select: { id: true } })) {
          count += await this.tried(id, () => this.prisma.$transaction(async (tx) => {
            await tx.$queryRaw`SELECT 1 FROM crm_leads WHERE id = ${id}::uuid FOR UPDATE`;
            const lead = await tx.crmLead.findFirst({ where: { ...old, id } });
            if (!lead) return false;
            await tx.crmLead.update({ where: { id }, data: { deletedAt: now, deletedById: null, aiDueAt: null } });
            await addEvent(tx, lead, 'DELETED', null, { rule: `Closed more than ${months} months ago` });
            return true;
          }));
        }
        return count;
      });
    }
    return binnedNow;
  }

  // ── after 30 days ─────────────────────────────────────────────────────────

  async sweep(now = new Date()): Promise<number> {
    const due = { deletedAt: { lte: new Date(now.getTime() - BIN_DAYS * DAY) } };
    const companies = await TenantContext.runWithSystemAccess(async () => {
      // What a list changed is kept as long as a deleted record.
      await this.prisma.crmImport.updateMany({ where: { createdAt: due.deletedAt, oldValues: { not: Prisma.DbNull } }, data: { oldValues: Prisma.DbNull } });
      const [leads, deals] = await Promise.all([this.prisma.crmLead.groupBy({ by: ['companyId'], where: due }), this.prisma.crmDeal.groupBy({ by: ['companyId'], where: due })]);
      return [...new Set([...leads, ...deals].map((one) => one.companyId))];
    });
    let removed = 0;
    for (const companyId of companies) {
      removed += await TenantContext.run({ companyId, inRLSTx: false, systemAccess: false }, async () => {
        const of = { companyId, ...due };
        // Leads first: their deals go with them. What one hour does not reach is left for the next.
        const leads = await this.prisma.crmLead.findMany({ where: of, orderBy: { deletedAt: 'asc' }, take: AT_ONCE, select: { id: true, personId: true } });
        let gone = 0;
        for (const lead of leads) gone += await this.tried(lead.id, () => this.prisma.$transaction((tx) => this.removeLead(tx, lead, due)));
        const deals = await this.prisma.crmDeal.findMany({ where: of, orderBy: { deletedAt: 'asc' }, take: AT_ONCE, select: { id: true, contact: { select: { id: true, personId: true } } } });
        for (const deal of deals) gone += await this.tried(deal.id, () => this.prisma.$transaction((tx) => this.removeDeal(tx, deal, due)));
        return gone;
      });
    }
    return removed;
  }

  private async tried(id: string, work: () => Promise<boolean>): Promise<number> {
    try {
      return (await work()) ? 1 : 0;
    } catch (error) {
      this.logger.error(`${id} was not removed from the Bin: ${error instanceof Error ? error.message : String(error)}`);
      return 0;
    }
  }

  private async removeLead(tx: Tx, { id, personId }: { id: string; personId: string }, due: { deletedAt: { lte: Date } }): Promise<boolean> {
    await lockPerson(tx, personId);
    await tx.$queryRaw`SELECT 1 FROM crm_leads WHERE id = ${id}::uuid FOR UPDATE`;
    const lead = await tx.crmLead.findFirst({ where: { id, ...due } });
    if (!lead) return false;
    const deals = { leadId: id, stageKind: { not: CrmStageKind.WON }, ...due };
    for (const deal of await tx.crmDeal.findMany({ where: deals, select: { id: true, deletedAt: true } })) await leaveComments(tx, lead.companyId, 'DEAL', deal.id, deal.deletedAt!);
    await tx.crmDeal.deleteMany({ where: deals });
    await leaveComments(tx, lead.companyId, 'LEAD', id, lead.deletedAt!);
    await tx.crmSubmission.updateMany({ where: { companyId: lead.companyId, leadId: id }, data: { leadId: null } });
    await tx.crmLead.delete({ where: { id } });
    await this.removeAlone(tx, lead.contactId, lead.personId);
    return true;
  }

  private async removeDeal(tx: Tx, { id, contact }: { id: string; contact: { id: string; personId: string } }, due: { deletedAt: { lte: Date } }): Promise<boolean> {
    await lockPerson(tx, contact.personId);
    await tx.$queryRaw`SELECT 1 FROM crm_deals WHERE id = ${id}::uuid FOR UPDATE`;
    const deal = await tx.crmDeal.findFirst({ where: { id, stageKind: { not: CrmStageKind.WON }, ...due }, select: { companyId: true, deletedAt: true } });
    if (!deal) return false;
    await leaveComments(tx, deal.companyId, 'DEAL', id, deal.deletedAt!);
    await tx.crmDeal.delete({ where: { id } });
    await this.removeAlone(tx, contact.id, contact.personId);
    return true;
  }

  /** A person nobody knows anything else about goes too. Never one who was added by themselves, and never one who allowed or stopped messages: that is the proof. */
  private async removeAlone(tx: Tx, contactId: string, personId: string): Promise<void> {
    await tx.crmContact.deleteMany({ where: { id: contactId, customerId: null, createdById: null, leads: { none: {} }, deals: { none: {} }, dealRoles: { none: {} }, tasks: { none: {} }, meetings: { none: {} }, meetingPlaces: { none: {} }, visits: { none: {} }, periods: { none: {} } } });
    await tx.crmPerson.deleteMany({ where: { id: personId, contacts: { none: {} }, leads: { none: {} }, conversations: { none: {} }, mergedFrom: { none: {} }, contactPoints: { none: { permissions: { some: {} } } } } });
  }
}
