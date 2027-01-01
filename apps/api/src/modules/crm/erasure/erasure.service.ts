import { ForbiddenException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { ApprovalStatus, AuditAction, CrmStageKind, Prisma, RoleName } from '@prisma/client';
import { TenantStorageService } from '../../../common/observability/tenant-storage.service';
import { AttachmentStorage } from '../../../common/storage/attachment-storage';
import { StorageService } from '../../../common/storage/storage.service';
import { OutboxService } from '../../../common/event-platform/outbox.service';
import type { RequestUser } from '../../../common/types/request-user';
import { requireCompanyId } from '../../../common/utils/shop-scope';
import { PrismaService } from '../../../prisma/prisma.service';
import { AuditService } from '../../audit/audit.service';
import { MailRepliesService } from '../../mail-inbox/mail-replies.service';
import { SalesQuotationsService } from '../../sales-quotations/sales-quotations.service';
import { NOT_WAITING } from '../deals/deal-move';
import { lockPerson, pointsOf } from '../people/same-person';
import { markErased } from './erased-points';
import { saysPoint } from './says-point';
import type { EraseDto } from './erasure.dto';

type Tx = Prisma.TransactionClient;
type Db = Tx;

/** What stands in place of the name where a figure of a past month has to stay. */
export const DELETED_PERSON = 'Deleted person';

/** Everything that hangs on one person, in every shop of the company. */
type Found = Awaited<ReturnType<ErasureService['find']>>;
export type Removed = Record<'leads' | 'openDeals' | 'closedDeals' | 'chats' | 'messages' | 'emails' | 'comments' | 'files' | 'tasks' | 'meetings' | 'visits' | 'forms' | 'campaigns' | 'afterSale', number>;

/**
 * Deletes one person's data on request (#1171). Only the Owner. Invoices and other tax documents stay, with the customer
 * record they need; won and lost deals stay as numbers without a name. A mark of each number and email stays too, which
 * cannot be read back: nobody writes to the person first again (`erased-points.ts`, `contact-permission.service.ts`).
 * A new CRM table that holds something of a person has to be dealt with here, or `erasure-tables.spec.ts` fails.
 */
@Injectable()
export class ErasureService {
  private readonly logger = new Logger(ErasureService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly files: AttachmentStorage,
    private readonly mailFiles: StorageService,
    private readonly accounting: TenantStorageService,
    private readonly audit: AuditService,
    private readonly mails: MailRepliesService,
    private readonly quotations: SalesQuotationsService,
    private readonly outbox: OutboxService,
  ) {}

  private only(user: RequestUser): string {
    if (user.role !== RoleName.OWNER || user.apiKeyId || user.supportSessionId) throw new ForbiddenException('Only the owner deletes the data of a person');
    return requireCompanyId(user);
  }

  /** What would go, before anything does. */
  async preview(user: RequestUser, contactId: string): Promise<{ removed: Removed; staysCustomer: boolean }> {
    const companyId = this.only(user);
    const found = await this.find(this.prisma, companyId, contactId);
    return { removed: this.counts(found), staysCustomer: found.customerIds.length > 0 };
  }

  /** The requests that were carried out. Nothing of them says who the person was. */
  async list(user: RequestUser) {
    const companyId = this.only(user);
    const rows = await this.prisma.crmErasure.findMany({ where: { companyId }, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], take: 100 });
    const people = new Map((await this.prisma.user.findMany({ where: { id: { in: rows.flatMap((one) => one.doneById ?? []) } }, select: { id: true, name: true, email: true } })).map((one) => [one.id, one.name ?? one.email]));
    return rows.map((one) => ({ id: one.id, askedBy: one.askedBy, at: one.createdAt, by: one.doneById ? (people.get(one.doneById) ?? null) : null, removed: one.removed }));
  }

  async erase(user: RequestUser, contactId: string, { askedBy }: EraseDto): Promise<{ id: string; removed: Removed }> {
    const companyId = this.only(user);
    const { id, removed, found } = await this.prisma.$transaction(
      async (tx) => {
        const first = await this.find(tx, companyId, contactId);
        for (const personId of [...first.personIds].sort()) await lockPerson(tx, personId);
        // Again, now that nobody adds to them.
        const found = await this.find(tx, companyId, contactId);
        const removed = this.counts(found);
        const erasure = await tx.crmErasure.create({ data: { companyId, askedBy, removed, doneById: user.id }, select: { id: true } });
        await markErased(tx, companyId, erasure.id, found.values);
        await this.remove(tx, companyId, found);
        return { id: erasure.id, removed, found };
      },
      { timeout: 60_000, maxWait: 15_000 },
    );
    await this.audit.logTenant(user, { action: AuditAction.DELETE, entityType: 'crm_erasure', entityId: id, metadata: { askedBy, removed } });
    await this.removeFiles(companyId, found);
    return { id, removed };
  }

  // ── what there is ─────────────────────────────────────────────────────────

  private async find(db: Db, companyId: string, contactId: string) {
    const contact = await db.crmContact.findFirst({ where: { id: contactId, companyId }, select: { personId: true } });
    if (!contact) throw new NotFoundException('Person not found');
    // Somebody who was merged into this person is this person.
    const personIds = [contact.personId];
    for (let level = personIds; level.length > 0; personIds.push(...level)) level = (await db.crmPerson.findMany({ where: { companyId, mergedIntoId: { in: level }, id: { notIn: personIds } }, select: { id: true } })).map((one) => one.id);

    const contacts = await db.crmContact.findMany({ where: { companyId, personId: { in: personIds } }, select: { id: true, shopId: true, name: true, phone: true, email: true, customerId: true, organisationId: true } });
    const contactIds = contacts.map((one) => one.id);
    const points = await db.crmContactPoint.findMany({ where: { companyId, personId: { in: personIds } }, select: { value: true } });
    const values = [...new Set([...points.map((one) => one.value), ...contacts.flatMap((one) => pointsOf(one).map((point) => point.value))])];
    const [emails, phones] = [values.filter((one) => one.includes('@')), values.filter((one) => !one.includes('@'))];

    const leads = await db.crmLead.findMany({ where: { companyId, OR: [{ personId: { in: personIds } }, { contactId: { in: contactIds } }] }, select: { id: true } });
    const leadIds = leads.map((one) => one.id);
    const deals = await db.crmDeal.findMany({ where: { companyId, OR: [{ contactId: { in: contactIds } }, { leadId: { in: leadIds } }] }, select: { id: true, shopId: true, stageKind: true } });
    const openDeals = deals.filter((one) => one.stageKind === CrmStageKind.OPEN).map((one) => one.id);
    const closedDeals = deals.filter((one) => one.stageKind !== CrmStageKind.OPEN);
    const dealIds = deals.map((one) => one.id);
    const conversations = (await db.crmConversation.findMany({ where: { companyId, OR: [{ personId: { in: personIds } }, { address: { in: values } }] }, select: { id: true } })).map((one) => one.id);
    const periods = (await db.crmPeriod.findMany({ where: { companyId, conversationId: { in: conversations } }, select: { id: true } })).map((one) => one.id);
    const chatFiles = (await db.crmMessage.findMany({ where: { companyId, conversationId: { in: conversations }, storageKey: { not: null } }, select: { storageKey: true } })).map((one) => one.storageKey!);
    const customerIds = [...new Set(contacts.flatMap((one) => one.customerId ?? []))];
    // A customer that other people stand for too keeps its after-sale records.
    const shared = new Set((await db.crmContact.findMany({ where: { companyId, customerId: { in: customerIds }, personId: { notIn: personIds } }, select: { customerId: true } })).map((one) => one.customerId));
    const aloneCustomers = customerIds.filter((one) => !shared.has(one));

    // Tickets about them: as the only one behind a customer, as somebody who is no customer, or from their chat.
    const tickets = (await db.crmComplaint.findMany({ where: { companyId, OR: [{ customerId: { in: aloneCustomers } }, { contactId: { in: contactIds } }, { periodId: { in: periods } }] }, select: { id: true } })).map((one) => one.id);
    const comments = (await db.recordComment.findMany({ where: { companyId, OR: [{ recordType: 'LEAD', recordId: { in: leadIds } }, { recordType: 'DEAL', recordId: { in: dealIds } }, { recordType: 'TICKET', recordId: { in: tickets } }] }, select: { id: true } })).map((one) => one.id);
    const commentFiles = (await db.recordAttachment.findMany({ where: { companyId, commentId: { in: comments }, storageKey: { not: null }, fileRemovedAt: null }, select: { storageKey: true } })).map((one) => one.storageKey!);
    const tasks = (await db.crmTask.findMany({ where: { companyId, OR: [{ leadId: { in: leadIds } }, { dealId: { in: dealIds } }, { contactId: { in: contactIds } }] }, select: { id: true } })).map((one) => one.id);
    const submissions = await this.submissions(db, companyId, { personIds, leadIds, emails, phones });
    const meetings = (await db.crmMeeting.findMany({ where: { companyId, OR: [{ leadId: { in: leadIds } }, { dealId: { in: dealIds } }, { contactId: { in: contactIds } }, { submissionId: { in: submissions } }] }, select: { id: true } })).map((one) => one.id);
    const formFiles = (await db.crmSubmissionFile.findMany({ where: { companyId, submissionId: { in: submissions } }, select: { storageKey: true } })).map((one) => one.storageKey);
    const mails = await this.mails.of(db, companyId, emails);
    const recipients = (await db.crmCampaignRecipient.findMany({ where: { companyId, address: { in: values } }, select: { id: true } })).map((one) => one.id);

    const afterSale = (await db.crmCareItem.count({ where: { companyId, customerId: { in: aloneCustomers } } })) + tickets.length;

    const visits = (await db.crmVisit.findMany({ where: { companyId, OR: [{ leadId: { in: leadIds } }, { contactId: { in: contactIds } }, { customerId: { in: aloneCustomers } }] }, select: { id: true } })).map((one) => one.id);

    return {
      personIds, contacts, contactIds, values, leadIds, openDeals, closedDeals, dealIds, conversations, periods, tickets, comments, tasks, meetings, visits, submissions, recipients, customerIds, aloneCustomers, afterSale,
      messages: await db.crmMessage.count({ where: { companyId, conversationId: { in: conversations } } }),
      mails, mailFiles: mails.flatMap((one) => one.files),
      keptFiles: [...chatFiles, ...commentFiles, ...formFiles],
    };
  }

  /** What was sent in on a form: known by the person or the lead, else by the number or email in it, however it was typed. */
  private async submissions(db: Db, companyId: string, { personIds, leadIds, emails, phones }: { personIds: string[]; leadIds: string[]; emails: string[]; phones: string[] }): Promise<string[]> {
    const known = await db.crmSubmission.findMany({ where: { companyId, OR: [{ personId: { in: personIds } }, { leadId: { in: leadIds } }] }, select: { id: true } });
    const patterns = [...emails.map((one) => one.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')), ...phones.map((one) => one.replace(/\D/g, '').slice(-10).split('').join('[ ().-]*'))];
    // The database finds what may hold them; whether it does is looked at value by value, or a longer address would go too.
    const maybe = patterns.length > 0 ? await db.$queryRaw<{ id: string; data: unknown }[]>(Prisma.sql`SELECT id, data FROM crm_submissions WHERE company_id = ${companyId}::uuid AND data::text ~* ${patterns.join('|')}`) : [];
    const typed = maybe.filter((one) => saysPoint(one.data, [...emails, ...phones]));
    return [...new Set([...known, ...typed].map((one) => one.id))];
  }

  private counts(found: Found): Removed {
    return {
      leads: found.leadIds.length, openDeals: found.openDeals.length, closedDeals: found.closedDeals.length, chats: found.conversations.length, messages: found.messages, emails: found.mails.length, comments: found.comments.length,
      files: found.keptFiles.length + found.mailFiles.length, tasks: found.tasks.length, meetings: found.meetings.length, visits: found.visits.length, forms: found.submissions.length, campaigns: found.recipients.length, afterSale: found.afterSale,
    };
  }

  // ── removing ──────────────────────────────────────────────────────────────

  private async remove(tx: Tx, companyId: string, found: Found): Promise<void> {
    const of = { companyId };
    await this.closeApprovals(tx, companyId, found);
    const toldOf = [...found.leadIds, ...found.dealIds, ...found.periods, ...found.tasks, ...found.meetings, ...found.tickets];
    // The news first, then the notices made of it: in the other order one that is on its way would arrive afterwards.
    await this.outbox.forget(tx, companyId, toldOf);
    await tx.notification.deleteMany({ where: { ...of, referenceId: { in: toldOf } } });
    await tx.crmTask.deleteMany({ where: { ...of, id: { in: found.tasks } } });
    await tx.crmMeeting.deleteMany({ where: { ...of, id: { in: found.meetings } } });
    await tx.crmVisit.deleteMany({ where: { ...of, id: { in: found.visits } } });
    // Points are figures of the customer's invoices, which stay. What staff typed beside them goes.
    await tx.crmLoyaltyEntry.updateMany({ where: { ...of, customerId: { in: found.aloneCustomers } }, data: { note: null } });
    await tx.recordComment.deleteMany({ where: { ...of, id: { in: found.comments } } });
    await tx.crmSubmission.deleteMany({ where: { ...of, id: { in: found.submissions } } });
    // The figures of a campaign stay, its people do not.
    for (const id of found.recipients) await tx.crmCampaignRecipient.update({ where: { id }, data: { name: DELETED_PERSON, address: `deleted:${id}`, customerId: null, body: null, note: null, externalId: null } });
    await tx.crmComplaint.deleteMany({ where: { ...of, id: { in: found.tickets } } });
    await tx.crmCareItem.deleteMany({ where: { ...of, customerId: { in: found.aloneCustomers } } });
    await this.quotations.forgetCrm(tx, { leadIds: found.leadIds, dealIds: found.openDeals });

    // A deal of somebody else in which this person had a say: its history names them.
    for (const { name } of found.contacts) await tx.crmDealEvent.updateMany({ where: { ...of, deal: { contacts: { some: { contactId: { in: found.contactIds } } } }, data: { path: ['person'], equals: name } }, data: { data: { person: DELETED_PERSON } } });
    await tx.crmDeal.deleteMany({ where: { ...of, id: { in: found.openDeals } } });
    await this.keepFigures(tx, companyId, found);
    await tx.crmLead.deleteMany({ where: { ...of, id: { in: found.leadIds } } });

    await tx.crmConversation.deleteMany({ where: { ...of, id: { in: found.conversations } } });
    await this.mails.forget(tx, companyId, found.mails);
    await this.forgetOldValues(tx, companyId, new Set(found.contactIds));

    await tx.crmContact.deleteMany({ where: { ...of, id: { in: found.contactIds } } });
    // A company that came along with this person only, and nobody else uses.
    await tx.crmOrganisation.deleteMany({ where: { ...of, id: { in: found.contacts.flatMap((one) => one.organisationId ?? []) }, createdById: null, importId: null, contacts: { none: {} }, parts: { none: {} }, tasks: { none: {} } } });
    await tx.crmPerson.deleteMany({ where: { ...of, id: { in: found.personIds } } });
  }

  private async closeApprovals(tx: Tx, companyId: string, { leadIds, dealIds }: Found): Promise<void> {
    const where: Prisma.ApprovalRequestWhereInput = { companyId, OR: [{ approvalType: 'CRM_DEAL', referenceId: { in: dealIds } }, { approvalType: 'CRM_AUTOMATION', referenceId: { in: leadIds } }] };
    const requests = (await tx.approvalRequest.findMany({ where, select: { id: true } })).map((one) => one.id);
    await this.outbox.forget(tx, companyId, requests);
    await tx.notification.deleteMany({ where: { companyId, referenceId: { in: requests } } });
    await tx.approvalComment.deleteMany({ where: { approvalId: { in: requests } } });
    await tx.approvalRequest.updateMany({ where: { id: { in: requests } }, data: { documentNumber: DELETED_PERSON, description: null, rejectionReason: null } });
    await tx.approvalRequest.updateMany({ where: { id: { in: requests }, status: ApprovalStatus.PENDING }, data: { status: ApprovalStatus.REJECTED, rejectedAt: new Date() } });
  }

  /** Won and lost deals stay in the reports as numbers: on one nameless contact of the shop, without a word about the person. */
  private async keepFigures(tx: Tx, companyId: string, { closedDeals }: Found): Promise<void> {
    for (const shopId of new Set(closedDeals.map((one) => one.shopId))) {
      const ids = closedDeals.filter((one) => one.shopId === shopId).map((one) => one.id);
      const known = await tx.crmContact.findFirst({ where: { companyId, shopId, name: DELETED_PERSON, phone: null, email: null, person: { contactPoints: { none: {} } } }, select: { id: true } });
      const contactId = known?.id ?? (await tx.crmContact.create({ data: { company: { connect: { id: companyId } }, shop: { connect: { id: shopId } }, person: { create: { companyId } }, name: DELETED_PERSON }, select: { id: true } })).id;
      await tx.crmDealContact.deleteMany({ where: { dealId: { in: ids } } });
      await tx.crmDeal.updateMany({ where: { id: { in: ids } }, data: { contactId, leadId: null, title: DELETED_PERSON, lostNote: null, answers: {}, ...NOT_WAITING } });
      await tx.crmDealEvent.updateMany({ where: { dealId: { in: ids } }, data: { data: {} } });
    }
  }

  /** The file with old values that a list of the last 30 days left behind. */
  private async forgetOldValues(tx: Tx, companyId: string, contactIds: ReadonlySet<string>): Promise<void> {
    for (const { id, oldValues } of await tx.crmImport.findMany({ where: { companyId, oldValues: { not: Prisma.DbNull } }, select: { id: true, oldValues: true } })) {
      const rows = oldValues as { id: string }[];
      const kept = rows.filter((one) => !contactIds.has(one.id));
      if (kept.length < rows.length) await tx.crmImport.update({ where: { id }, data: { oldValues: kept.length > 0 ? kept : Prisma.DbNull } });
    }
  }

  /** After the rows are gone for sure. A file that cannot be removed now is found by the daily clean-up of unused files. */
  private async removeFiles(companyId: string, { keptFiles, mailFiles }: Found): Promise<void> {
    const tried = async (key: string, remove: () => Promise<unknown>) => {
      await remove().catch((error) => this.logger.warn(`A file of a deleted person in company ${companyId} was not removed yet (${key.split('/').at(-1)}): ${error instanceof Error ? error.message : String(error)}`));
    };
    for (const key of keptFiles) await tried(key, () => this.accounting.remove(companyId, this.files.kind(), key, () => this.files.remove(key)));
    for (const key of mailFiles) await tried(key, () => this.mailFiles.deleteObject(key));
  }
}
