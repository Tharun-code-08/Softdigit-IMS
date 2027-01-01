import { randomUUID } from 'node:crypto';
import { InjectQueue } from '@nestjs/bullmq';
import { Injectable, Logger } from '@nestjs/common';
import { CrmStatusKind, CrmSubmissionState, Prisma, type CrmContact, type CrmForm, type CrmSubmission, type CrmSubmissionVia } from '@prisma/client';
import type { Queue } from 'bullmq';
import { TenantStorageService } from '../../../common/observability/tenant-storage.service';
import { AttachmentStorage } from '../../../common/storage/attachment-storage';
import { TenantContext } from '../../../common/tenant/tenant-context';
import { PrismaService } from '../../../prisma/prisma.service';
import { ChatDeskService } from '../inbox/chat-desk.service';
import { ContactPermissionService } from '../contact/contact-permission.service';
import { INBOX_QUEUE } from '../inbox/inbox.queue';
import { clean } from '../inbox/wa-payload';
import { erasedAmong } from '../erasure/erased-points';
import { Assigner } from '../leads/lead-assignment';
import { statusOf } from '../leads/lead-status';
import { addEvent, dueForAi, judgeAgain } from '../leads/lead-store';
import { LeadsService } from '../leads/leads.service';
import { joinBooking } from '../meetings/meeting-store';
import { marketplaceOf } from '../marketplaces/registry';
import { findOrMakePerson, lockPerson, personWith, pointsOf, reusable, type Point } from '../people/same-person';
import { FACT_STATUS, type CrmSetup } from '../setup/crm-setup.schema';
import { CrmSetupService } from '../setup/crm-setup.service';
import { MetaLeadReader } from '../meta/meta-lead-reader.service';
import { MetaGraphError } from '../../whatsapp-business/meta-graph.client';
import type { Typed } from './form-content';

type Tx = Prisma.TransactionClient;
export type TakenFile = { name: string; contentType: string; content: Buffer };
/** Where it came in: a form, or a shop's connection to a marketplace. */
export type Door = Pick<CrmForm, 'id' | 'companyId' | 'shopId'>;
/**
 * `marketplace`: written down for good as taken, by its `externalId`, so that it is not taken again once it is gone from here.
 * `quiet`: one of many, and the queue is told after the last one.
 */
export type Incoming = { form: Door; via: CrmSubmissionVia; externalId: string; typed: Typed; isTest?: boolean; files?: TakenFile[]; marketplace?: string; quiet?: boolean };

/** Minutes to wait after it came in, by how often it has failed. After the last one it is given up and shown as failed. */
const WAIT_MINUTES = [0, 1, 5, 15, 60, 240, 720, 1440];
const due = (now: Date): Prisma.CrmSubmissionWhereInput => ({
  state: CrmSubmissionState.NEW,
  OR: WAIT_MINUTES.map((minutes, attempts) => ({ attempts, createdAt: { lte: new Date(now.getTime() - minutes * 60_000) } })),
});
const CLOSED: CrmStatusKind[] = [CrmStatusKind.CLOSED, CrmStatusKind.CONVERTED];
/** The same number or email on the same form within this time is the same person pressing Send again. */
const AGAIN_MS = 10 * 60_000;
/** Strangers' files one form stores in an hour. */
const MOST_FILE_BYTES_AN_HOUR = 100 * 1024 * 1024;
/** What of a form is used for its lead. A marketplace has none: what there is to know stands in what it sent, so a lead is made also after disconnecting. */
type FormWords = Pick<CrmForm, 'name' | 'sourceKey' | 'version'>;
const wordsOfMarketplace = ({ marketplace = 'other' }: Typed): FormWords => ({ name: marketplaceOf(marketplace)?.name ?? marketplace, sourceKey: marketplace, version: 0 });
/** Everything that was typed, ticked and attached, in a fixed order: the database reorders the keys of what it keeps. */
const fingerprint = (typed: Typed, files: string[]) =>
  JSON.stringify([typed.name, typed.phone, typed.email, typed.city, typed.message, typed.answers.map((one) => [one.question, one.answer]), typed.ticks.map((one) => `${one.channel}:${one.purpose}`), [...files].sort()]);

/**
 * The one way in for everything strangers send to the CRM (#1092): forms, other systems and ad forms. It is first
 * only kept, and worked through afterwards, so the answer to the sender never depends on who they are.
 *
 * Nobody here is signed in, and anybody can type anybody's number: what is already known about a person, a contact or
 * a lead is never changed by it. What was typed is kept beside the lead for staff to read.
 */
@Injectable()
export class IntakeService {
  private readonly logger = new Logger(IntakeService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly setups: CrmSetupService,
    private readonly permissions: ContactPermissionService,
    private readonly chats: ChatDeskService,
    private readonly leads: LeadsService,
    private readonly storage: AttachmentStorage,
    private readonly accounting: TenantStorageService,
    private readonly metaLeads: MetaLeadReader,
    @InjectQueue(INBOX_QUEUE) private readonly queue: Queue,
  ) {}

  private in<T>(companyId: string, work: () => Promise<T>): Promise<T> {
    return TenantContext.run({ companyId, inRLSTx: false, systemAccess: false }, async () => await work());
  }

  /** How many came in through this door in the last hour. */
  lastHour(form: Door, via: CrmSubmissionVia): Promise<number> {
    return this.in(form.companyId, () => this.prisma.crmSubmission.count({ where: { companyId: form.companyId, formId: form.id, via, createdAt: { gte: new Date(Date.now() - 3_600_000) } } }));
  }

  /** Keeps what came in. False when the same was kept before: the sender gets the same answer either way. */
  async keep({ form, via, externalId, typed, isTest = false, files = [], marketplace, quiet = false }: Incoming): Promise<boolean> {
    const companyId = form.companyId;
    const id = randomUUID();
    const stored: { fileName: string; contentType: string; sizeBytes: number; storageKey: string }[] = [];
    const kept = await this.in(companyId, async () => {
      if (await this.prisma.crmSubmission.count({ where: { companyId, formId: form.id, via, externalId } })) return false;
      if (via === 'FORM' && (await this.sentJustNow(form, typed, files))) return false;
      // The enquiry matters more than its files: what cannot be stored is counted, and staff ask for it again.
      const room = files.length > 0 && (await this.fileBytesLastHour(form)) < MOST_FILE_BYTES_AN_HOUR;
      for (const file of room ? files : []) {
        const storageKey = `tenant-${companyId}/crm-form/${id}/${randomUUID()}`;
        try {
          await this.accounting.store(companyId, this.storage.kind(), storageKey, file.content, () => this.storage.put(storageKey, file.content, file.contentType), () => this.storage.remove(storageKey));
          stored.push({ fileName: file.name, contentType: file.contentType, sizeBytes: file.content.length, storageKey });
        } catch (error) {
          this.logger.warn(`A file sent to form ${form.id} was not kept: ${error instanceof Error ? error.message : String(error)}`);
        }
      }
      try {
        const data = { ...typed, ...(files.length > 0 ? { filesLost: files.length - stored.length } : {}) };
        const row = { data: { id, companyId, formId: form.id, shopId: form.shopId, via, externalId, isTest, data: data as unknown as Prisma.InputJsonValue, files: { create: stored.map((file) => ({ ...file, companyId })) } } };
        if (marketplace) {
          await this.prisma.$transaction(async (tx) => {
            await tx.crmMarketplaceEnquiry.create({ data: { companyId, marketplace, mark: externalId } });
            await tx.crmSubmission.create(row);
          });
        } else await this.prisma.crmSubmission.create(row);
        return true;
      } catch (error) {
        for (const file of stored) await this.accounting.remove(companyId, this.storage.kind(), file.storageKey, () => this.storage.remove(file.storageKey)).catch(() => undefined);
        // Sent twice at the same moment.
        if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') return false;
        throw error;
      }
    });
    if (kept && !quiet) await this.wake();
    return kept;
  }

  /** Keeps what came in with something else that has to stand or fall with it, such as a booked time. `wake` it after the commit. */
  async keepIn(tx: Tx, form: CrmForm, externalId: string, typed: Typed): Promise<string> {
    return (await tx.crmSubmission.create({ data: { companyId: form.companyId, formId: form.id, shopId: form.shopId, via: 'FORM', externalId, data: typed as unknown as Prisma.InputJsonValue }, select: { id: true } })).id;
  }

  /** Worked through at once; the sweep takes what this misses. */
  async wake(): Promise<void> {
    await this.queue.add('crm-intake', {}, { removeOnComplete: true, removeOnFail: true }).catch((error: Error) => this.logger.warn(`The queue was not told of a new lead: ${error.message}`));
  }

  private async sentJustNow(form: Door, typed: Typed, files: TakenFile[]): Promise<boolean> {
    const recent = await this.prisma.crmSubmission.findMany({ where: { companyId: form.companyId, formId: form.id, via: 'FORM', createdAt: { gte: new Date(Date.now() - AGAIN_MS) } }, orderBy: { createdAt: 'desc' }, take: 200, select: { data: true, files: { select: { fileName: true, sizeBytes: true } } } });
    const sent = fingerprint(typed, files.map((file) => `${file.content.length}:${file.name}`));
    return recent.some((row) => fingerprint(row.data as unknown as Typed, row.files.map((file) => `${file.sizeBytes}:${file.fileName}`)) === sent);
  }

  private async fileBytesLastHour(form: Door): Promise<number> {
    const total = await this.prisma.crmSubmissionFile.aggregate({ where: { companyId: form.companyId, submission: { formId: form.id, createdAt: { gte: new Date(Date.now() - 3_600_000) } } }, _sum: { sizeBytes: true } });
    return total._sum.sizeBytes ?? 0;
  }

  /** Works through what is waiting. One that fails is tried again later. Never throws for one row. */
  async sweep(now = new Date()): Promise<void> {
    const oldest = (via: Prisma.CrmSubmissionWhereInput['via']) => this.prisma.crmSubmission.findMany({ where: { ...due(now), via }, orderBy: { createdAt: 'asc' }, take: 500, select: { id: true, companyId: true, attempts: true, via: true } });
    // Meta's leads last, and counted apart: asking Meta takes a while, and nothing else is to wait for that.
    const waiting = await TenantContext.runWithSystemAccess(async () => [...(await oldest({ not: 'META' })), ...(await oldest('META'))]);
    let metaSilent = false;
    for (const row of waiting) {
      if (metaSilent && row.via === 'META') continue;
      await this.in(row.companyId, async () => {
        try {
          // Asked of Meta outside the transaction: it may take a while, or not answer.
          if (row.via === 'META') await this.metaLeads.read(row.id);
          const { document } = await this.setups.live(row.companyId);
          await this.prisma.$transaction((tx) => this.one(tx, document, row.id), { timeout: 30_000 });
        } catch (error) {
          // Not answering, or failing itself: the next one would wait as long. Those keep their turn.
          if (error instanceof MetaGraphError && error.status >= 500) metaSilent = true;
          this.logger.warn(`Submission ${row.id} of company ${row.companyId} was not made a lead: ${error instanceof Error ? error.message : String(error)}`);
          await this.prisma.crmSubmission.updateMany({ where: { id: row.id, state: 'NEW', attempts: row.attempts }, data: { attempts: { increment: 1 }, ...(row.attempts + 1 >= WAIT_MINUTES.length ? { state: 'FAILED' as const } : {}) } });
        }
      });
    }
  }

  private async one(tx: Tx, setup: CrmSetup, id: string): Promise<void> {
    // Two workers at once: the first one does it.
    const free = await tx.$queryRaw<{ id: string }[]>`SELECT id FROM crm_submissions WHERE id = ${id}::uuid AND state = 'NEW' FOR UPDATE SKIP LOCKED`;
    if (free.length === 0) return;
    const row = await tx.crmSubmission.findUniqueOrThrow({ where: { id } });
    const done = { state: CrmSubmissionState.DONE, processedAt: new Date() };
    // A test from an ad system: kept to be seen on the form, and nothing is made of it.
    if (row.isTest) {
      await tx.crmSubmission.update({ where: { id }, data: done });
      return;
    }
    const typed = row.data as unknown as Typed;
    const form: FormWords = row.via === 'MARKETPLACE' ? wordsOfMarketplace(typed) : await tx.crmForm.findUniqueOrThrow({ where: { id: row.formId } });
    const points = pointsOf(typed);
    if (typed.askedAt && (await this.erasedSince(tx, row.companyId, points, new Date(typed.askedAt)))) {
      await tx.crmSubmission.delete({ where: { id } });
      return;
    }
    const known = await personWith(tx, row.companyId, points);
    const personId = known ?? (await findOrMakePerson(tx, row.companyId, points));
    await lockPerson(tx, personId);
    // Only what is this person's already (all of it, for somebody new) goes on their contact and permissions.
    const have = await tx.crmContactPoint.findMany({ where: { companyId: row.companyId, personId }, select: { id: true, kind: true, value: true } });
    const theirs = have.filter((one) => points.some((point) => point.kind === one.kind && point.value === one.value));
    const meeting = await tx.crmMeeting.findUnique({ where: { submissionId: id } });
    const { leadId, contactId, made } = await this.leadFor(tx, setup, row, form, typed, personId, theirs, meeting?.hostId ?? null);
    await this.ticked(tx, row, form, typed, personId, theirs);
    if (meeting) await joinBooking(tx, setup, meeting, { leadId, contactId, email: typed.ticks.length > 0 ? typed.email : null });
    // Only somebody new who ticked WhatsApp themselves; never from an ad system.
    const phone = theirs.find((one) => one.kind === 'PHONE');
    const ticked = typed.ticks.filter((tick) => tick.channel === 'WHATSAPP').map((tick) => tick.purpose);
    if (made && phone && (row.via === 'FORM' || row.via === 'HOOK') && ticked.length > 0) await this.chats.openForForm(tx, setup, leadId, phone.value, ticked);
    await tx.crmSubmission.update({ where: { id }, data: { ...done, personId, leadId } });
  }

  /** An enquiry from before the person had their data deleted, which only arrives now: it is not a new one of theirs. */
  private async erasedSince(tx: Tx, companyId: string, points: Point[], askedAt: Date): Promise<boolean> {
    const erased = await erasedAmong(tx, companyId, points.map((one) => one.value));
    return [...erased.values()].some((at) => at >= askedAt);
  }

  private async leadFor(tx: Tx, setup: CrmSetup, row: CrmSubmission, form: FormWords, typed: Typed, personId: string, theirs: Point[], hostId: string | null): Promise<{ leadId: string; contactId: string; made: boolean }> {
    const { companyId, shopId } = row;
    const sourceKey = row.via === 'GOOGLE' ? 'google_ads' : row.via === 'META' ? (typed.platform ?? 'facebook') : form.sourceKey;
    const enquiryAt = typed.askedAt ? new Date(typed.askedAt) : row.createdAt;
    // A marketplace says what was asked for. What else it says stands beside the lead and is not the need.
    const asked = typed.marketplace ? [typed.product, typed.message].filter(Boolean).join(': ') : '';
    const need = clean(asked || [typed.message, ...typed.answers.map((one) => `${one.question}: ${one.answer}`)].filter(Boolean).join(' · '), 500);
    const data = {
      source: setup.sources.find((one) => one.key === sourceKey)?.name ?? sourceKey,
      form: form.name,
      need: clean(need, 200),
      name: typed.name,
      phone: typed.phone,
      email: typed.email,
      city: typed.city,
      campaign: typed.campaign,
    };

    const open = await tx.crmLead.findFirst({ where: { companyId, personId, shopId, deletedAt: null, statusKind: { notIn: CLOSED } }, orderBy: { createdAt: 'desc' } });
    if (open) {
      // Somebody enquired again: status, owner and what is written on the lead stay as they are.
      await tx.crmLead.update({ where: { id: open.id }, data: { latestSourceKey: sourceKey, ...(open.enquiryAt < enquiryAt ? { enquiryAt } : {}) } });
      await addEvent(tx, open, 'ENQUIRED_AGAIN', null, { data });
      await judgeAgain(tx, setup, open.id);
      return { leadId: open.id, contactId: open.contactId, made: false };
    }

    const contact = await this.contactFor(tx, setup, row, typed, personId, theirs);
    const first = statusOf(setup, FACT_STATUS.created)!;
    const previous = await tx.crmLead.findFirst({ where: { companyId, personId, shopId, deletedAt: null }, orderBy: { createdAt: 'desc' }, select: { id: true } });
    const lead = await tx.crmLead.create({
      data: {
        companyId, shopId, personId, contactId: contact.id, customerId: contact.customerId, need, productGroup: typed.productGroup ?? null, statusKey: first.key, statusKind: first.kind,
        sourceKey, latestSourceKey: sourceKey, campaign: typed.campaign, enquiryAt, previousLeadId: previous?.id ?? null, ...dueForAi(setup, new Date()),
      },
    });
    await addEvent(tx, lead, 'CREATED', null, { toStatusKey: first.key, data });
    // Whoever they booked with has the lead. Everybody else's goes by the rules.
    const owner = hostId ? { userId: hostId, rule: 'Booking page' } : await new Assigner(tx, companyId, setup).ownerFor({ shopId, city: contact.city ?? typed.city, productGroup: typed.productGroup, sourceKey });
    if (owner) await this.leads.giveIn(tx, setup, lead, owner.userId, null, owner.rule);
    return { leadId: lead.id, contactId: contact.id, made: true };
  }

  /** The shop's relationship with the person: a kept one is used as it is, never filled in from here. */
  private async contactFor(tx: Tx, setup: CrmSetup, row: CrmSubmission, typed: Typed, personId: string, theirs: Point[]): Promise<CrmContact> {
    const { companyId, shopId } = row;
    const kept = await tx.crmContact.findFirst({ where: reusable({ companyId, shopId, personId, ownerId: null, shared: setup.shopSeesAll }), orderBy: { createdAt: 'asc' } });
    if (kept) return kept;
    const phone = theirs.some((one) => one.kind === 'PHONE') ? typed.phone : null;
    const email = theirs.some((one) => one.kind === 'EMAIL') ? typed.email : null;
    return tx.crmContact.create({ data: { companyId, shopId, personId, name: typed.name, phone, phoneDigits: phone?.replace(/\D/g, '') ?? null, email, city: typed.city } });
  }

  /** What was ticked, for the number or email that was typed. A stop said before stays: a form cannot take it back. */
  private async ticked(tx: Tx, row: CrmSubmission, form: FormWords, typed: Typed, personId: string, theirs: { id: string; kind: Point['kind']; value: string }[]): Promise<void> {
    if (typed.ticks.length === 0 || theirs.length === 0) return;
    const stops = await this.permissions.stopped(tx, row.companyId, theirs);
    for (const tick of typed.ticks) {
      const point = theirs.find((one) => one.kind === (tick.channel === 'EMAIL' ? 'EMAIL' : 'PHONE'));
      if (!point || stops.has(`${point.id}:${tick.channel}`)) continue;
      await this.permissions.record(
        tx,
        { companyId: row.companyId, shopId: row.shopId, personId, actorId: null },
        [{ channel: tick.channel, purpose: tick.purpose }],
        { given: true, basis: 'PERMISSION', text: tick.text, source: `Lead form "${form.name}", text ${typed.textVersion ?? form.version}`, proof: `submission ${row.id}` },
        point.id,
      );
    }
  }
}
