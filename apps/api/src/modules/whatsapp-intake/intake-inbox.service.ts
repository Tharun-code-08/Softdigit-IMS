import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { InjectQueue } from '@nestjs/bullmq';
import { Prisma, WhatsAppIntakeDocType, WhatsAppIntakeSenderKind, WhatsAppIntakeStatus } from '@prisma/client';
import { Queue } from 'bullmq';
import { StorageService } from '../../common/storage/storage.service';
import type { RequestUser } from '../../common/types/request-user';
import { requireCompanyId } from '../../common/utils/shop-scope';
import { PrismaService } from '../../prisma/prisma.service';
import { IntakeApplyService } from './intake-apply.service';
import type { IntakeMatches, ManualChoices } from './intake-evaluate.service';
import { IntakeService } from './intake.service';
import { SUPPORTED_TYPES, WHATSAPP_INTAKE_QUEUE, type IntakeJob } from './intake.constants';
import { validateData } from './intake.schemas';

export type InboxQuery = { status?: string; since?: string; limit?: number };
export type CorrectionInput = { docType?: WhatsAppIntakeDocType; data?: unknown; manual?: ManualChoices };
export type SettingsInput = { enabled?: boolean; allowCustomers?: boolean; autoConfirmTypes?: WhatsAppIntakeDocType[] };
export type SenderInput = { phoneNumber: string; kind: WhatsAppIntakeSenderKind; userId?: string | null; customerId?: string | null; label?: string | null };

/** Statuses a person can still change in the Inbox. */
const EDITABLE: WhatsAppIntakeStatus[] = [
  WhatsAppIntakeStatus.RECEIVED,
  // Read but not yet checked: normally a moment, but left here if checking kept failing.
  WhatsAppIntakeStatus.EXTRACTED,
  WhatsAppIntakeStatus.VALIDATED,
  WhatsAppIntakeStatus.AWAITING_CONFIRMATION,
  WhatsAppIntakeStatus.NEEDS_REVIEW,
  WhatsAppIntakeStatus.FAILED,
];

/** "919876543210" from "+91 98765 43210", "09876543210" or "9876543210": the form Meta's webhook uses. */
export function waNumber(raw: string): string | null {
  const digits = String(raw ?? '').replace(/\D/g, '');
  if (digits.length === 10) return `91${digits}`;
  if (digits.length === 11 && digits.startsWith('0')) return `91${digits.slice(1)}`;
  return digits.length >= 11 && digits.length <= 15 && !digits.startsWith('0') ? digits : null;
}

const masked = (phone: string) => `+${phone.slice(0, 2)} •••••${phone.slice(-4)}`;
const micros = (v: bigint | number | null | undefined) => Number(v ?? 0);

/** The website side of the engine: the WhatsApp Inbox (look, correct, approve, reject) and its settings. */
@Injectable()
export class IntakeInboxService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly storage: StorageService,
    private readonly engine: IntakeService,
    @InjectQueue(WHATSAPP_INTAKE_QUEUE) private readonly queue: Queue<IntakeJob>,
  ) {}

  async list(user: RequestUser, query: InboxQuery) {
    const companyId = requireCompanyId(user);
    const statuses = (query.status ?? '')
      .split(',')
      .map((s) => s.trim())
      .filter((s): s is WhatsAppIntakeStatus => (Object.values(WhatsAppIntakeStatus) as string[]).includes(s));
    const since = query.since && !Number.isNaN(Date.parse(query.since)) ? new Date(query.since) : null;
    const rows = await this.prisma.whatsAppIntakeDocument.findMany({
      where: { companyId, ...(statuses.length ? { status: { in: statuses } } : {}), ...(since ? { updatedAt: { gt: since } } : {}) },
      orderBy: { createdAt: 'desc' },
      take: Math.min(Math.max(Number(query.limit) || 50, 1), 200),
      select: {
        id: true,
        docType: true,
        status: true,
        confidence: true,
        summary: true,
        phoneNumber: true,
        senderKind: true,
        senderUserId: true,
        senderCustomerId: true,
        error: true,
        createdAt: true,
        updatedAt: true,
        aiCostMicros: true,
      },
    });
    const names = await this.senderNames(rows);
    const counts = await this.prisma.whatsAppIntakeDocument.groupBy({ by: ['status'], where: { companyId }, _count: { _all: true } });
    return {
      items: rows.map((r) => ({
        ...r,
        confidence: r.confidence === null ? null : Number(r.confidence),
        phoneNumber: masked(r.phoneNumber),
        sender: names.get(r.senderUserId ?? r.senderCustomerId ?? '') ?? null,
        aiCostMicros: micros(r.aiCostMicros),
      })),
      counts: Object.fromEntries(counts.map((c) => [c.status, c._count._all])),
      serverTime: new Date().toISOString(),
    };
  }

  async get(user: RequestUser, id: string) {
    const doc = await this.find(user, id);
    const events = await this.prisma.whatsAppIntakeEvent.findMany({ where: { documentId: id }, orderBy: { createdAt: 'asc' }, take: 200 });
    const names = await this.senderNames([doc]);
    const supported = doc.docType ? SUPPORTED_TYPES.includes(doc.docType) : false;
    return {
      ...doc,
      confidence: doc.confidence === null ? null : Number(doc.confidence),
      phoneNumber: masked(doc.phoneNumber),
      sender: names.get(doc.senderUserId ?? doc.senderCustomerId ?? '') ?? null,
      aiCostMicros: micros(doc.aiCostMicros),
      supported,
      canApply: supported && EDITABLE.includes(doc.status) && doc.status !== WhatsAppIntakeStatus.RECEIVED,
      missingPermission: doc.docType && doc.matches ? IntakeApplyService.missingPermission(user, { docType: doc.docType, matches: doc.matches as unknown as IntakeMatches }) : null,
      events,
    };
  }

  /** The stored photo or PDF, streamed through the API (only to this workspace's users). */
  async media(user: RequestUser, id: string): Promise<{ buffer: Buffer; mime: string }> {
    const doc = await this.find(user, id);
    if (!doc.mediaKey) throw new NotFoundException('The file was not stored.');
    return { buffer: await this.storage.readBuffer(doc.mediaKey), mime: doc.mediaMime };
  }

  /**
   * A person's corrections: the type (a photo still waiting for one, or read as the wrong kind), the data (checked
   * against the same schema the AI must meet), and choices such as the product for a line. Then it is checked again.
   */
  async correct(user: RequestUser, id: string, input: CorrectionInput) {
    const doc = await this.find(user, id);
    if (!EDITABLE.includes(doc.status)) throw new ConflictException(`This document is ${doc.status.toLowerCase()} and can no longer be changed.`);
    if (doc.appliedRefs && Object.keys(doc.appliedRefs as object).length) throw new ConflictException('Part of this document is already applied; it can only be applied the rest of the way.');

    if (input.docType && input.docType !== doc.docType) {
      if (!SUPPORTED_TYPES.includes(input.docType)) throw new BadRequestException('That document type cannot be read yet.');
      if (doc.senderKind === WhatsAppIntakeSenderKind.CUSTOMER && input.docType !== WhatsAppIntakeDocType.PAYMENT_RECEIPT) {
        throw new BadRequestException("A customer's number can send only payment receipts.");
      }
      if (!doc.mediaKey) throw new BadRequestException('The file was not stored; ask the sender to send it again.');
      // A new type means reading it again from the start.
      await this.engine.transition(id, WhatsAppIntakeStatus.CLASSIFIED, {
        actorUserId: user.id,
        note: `Type set to ${input.docType} in the Inbox`,
        patch: { docType: input.docType, extracted: Prisma.JsonNull, corrected: Prisma.JsonNull, matches: Prisma.JsonNull, validation: Prisma.JsonNull, confidence: null, summary: null, error: null },
      });
      await this.queue.add('extract', { kind: 'extract', companyId: doc.companyId, documentId: id }, { jobId: `ex-${id}-${Date.now()}` });
      return this.get(user, id);
    }
    if (!doc.docType || !doc.extracted) throw new BadRequestException('This document has not been read yet.');

    let corrected: Prisma.InputJsonValue | undefined;
    if (input.data !== undefined) {
      const parsed = validateData(doc.docType, input.data);
      if (!parsed.ok) throw new BadRequestException({ message: 'Some values are not valid.', issues: parsed.issues });
      corrected = parsed.data as Prisma.InputJsonValue;
    }
    const manual = input.manual ? this.cleanManual(input.manual) : undefined;
    if (corrected !== undefined) {
      await this.prisma.whatsAppIntakeDocument.update({ where: { id }, data: { corrected } });
    }
    const previous = ((doc.matches as { manual?: ManualChoices } | null)?.manual ?? {}) as ManualChoices;
    await this.engine.check(id, manual ? { ...previous, ...manual } : previous);
    // A person is on it now: it waits for their approval here (a WhatsApp "Confirm" no longer applies it).
    await this.engine.transition(id, WhatsAppIntakeStatus.NEEDS_REVIEW, {
      actorUserId: user.id,
      note: 'Corrected in the Inbox',
      data: { fields: corrected !== undefined, choices: manual ? Object.keys(manual) : [] },
    });
    return this.get(user, id);
  }

  /** Approves from the Inbox: checked now (problems are refused here, not later), then applied in the background. */
  async approve(user: RequestUser, id: string) {
    const doc = await this.find(user, id);
    if (doc.status === WhatsAppIntakeStatus.APPLIED) return this.get(user, id);
    if (doc.status === WhatsAppIntakeStatus.RECEIVED || !doc.docType) throw new BadRequestException('Choose the document type first.');
    if (!SUPPORTED_TYPES.includes(doc.docType)) throw new BadRequestException('This document type cannot be applied yet.');
    if (!EDITABLE.includes(doc.status) && doc.status !== WhatsAppIntakeStatus.APPLYING) throw new ConflictException(`This document is ${doc.status.toLowerCase()}.`);
    if (!doc.matches) throw new BadRequestException('This document has not been checked yet.');
    const missing = IntakeApplyService.missingPermission(user, { docType: doc.docType, matches: doc.matches as unknown as IntakeMatches });
    if (missing) throw new ForbiddenException(`You need the ${missing} permission to apply this document.`);
    const started = Object.keys((doc.appliedRefs ?? {}) as object).length > 0;
    if (!started) {
      const checked = await this.engine.check(id);
      if (!checked) throw new BadRequestException('This document has not been read yet.');
      if (checked.errors) {
        throw new BadRequestException({ message: 'Fix these first.', issues: checked.issues.filter((i) => i.severity === 'error').map((i) => i.message) });
      }
    }
    await this.engine.enqueueApply({ kind: 'apply', companyId: doc.companyId, documentId: id, actorUserId: user.id, via: 'WEB' });
    return this.get(user, id);
  }

  async reject(user: RequestUser, id: string, reason: string | undefined) {
    const doc = await this.find(user, id);
    if (doc.status === WhatsAppIntakeStatus.REJECTED) return this.get(user, id);
    if (doc.status === WhatsAppIntakeStatus.APPLIED || doc.status === WhatsAppIntakeStatus.APPLYING) throw new ConflictException('This document is already applied.');
    if (doc.appliedRefs && Object.keys(doc.appliedRefs as object).length) {
      throw new ConflictException('Part of this document is already applied (see its history). Reverse those records first, or apply the rest.');
    }
    await this.engine.transition(id, WhatsAppIntakeStatus.REJECTED, { actorUserId: user.id, note: 'Rejected in the Inbox', patch: { rejectedReason: reason?.trim().slice(0, 500) || 'Rejected' } });
    return this.get(user, id);
  }

  async settings(user: RequestUser) {
    const companyId = requireCompanyId(user);
    const row = await this.prisma.whatsAppIntakeSettings.findUnique({ where: { companyId } });
    return { enabled: row?.enabled ?? false, allowCustomers: row?.allowCustomers ?? false, autoConfirmTypes: row?.autoConfirmTypes ?? [], supportedTypes: SUPPORTED_TYPES };
  }

  async updateSettings(user: RequestUser, input: SettingsInput) {
    const companyId = requireCompanyId(user);
    const types = (input.autoConfirmTypes ?? []).filter((t) => SUPPORTED_TYPES.includes(t));
    await this.prisma.whatsAppIntakeSettings.upsert({
      where: { companyId },
      create: { companyId, enabled: input.enabled ?? false, allowCustomers: input.allowCustomers ?? false, autoConfirmTypes: types, updatedById: user.id },
      update: {
        ...(input.enabled !== undefined ? { enabled: input.enabled } : {}),
        ...(input.allowCustomers !== undefined ? { allowCustomers: input.allowCustomers } : {}),
        ...(input.autoConfirmTypes !== undefined ? { autoConfirmTypes: types } : {}),
        updatedById: user.id,
      },
    });
    return this.settings(user);
  }

  async listSenders(user: RequestUser) {
    const companyId = requireCompanyId(user);
    const rows = await this.prisma.whatsAppIntakeSender.findMany({ where: { companyId }, orderBy: { createdAt: 'asc' } });
    const names = await this.senderNames(rows.map((r) => ({ senderUserId: r.userId, senderCustomerId: r.customerId })));
    return rows.map((r) => ({ ...r, name: names.get(r.userId ?? r.customerId ?? '') ?? null }));
  }

  async addSender(user: RequestUser, input: SenderInput) {
    const companyId = requireCompanyId(user);
    const phoneNumber = waNumber(input.phoneNumber);
    if (!phoneNumber) throw new BadRequestException('Enter the WhatsApp number with its country code, e.g. +91 98765 43210.');
    if (input.kind === WhatsAppIntakeSenderKind.STAFF) {
      if (!input.userId) throw new BadRequestException('Choose the staff member.');
      const member = await this.prisma.companyMembership.findFirst({ where: { companyId, userId: input.userId }, select: { id: true } });
      if (!member) throw new BadRequestException('That person is not a member of this workspace.');
    } else {
      if (!input.customerId) throw new BadRequestException('Choose the customer.');
      const customer = await this.prisma.customer.findFirst({ where: { id: input.customerId, shop: { companyId } }, select: { id: true } });
      if (!customer) throw new BadRequestException('That customer was not found.');
    }
    try {
      return await this.prisma.whatsAppIntakeSender.create({
        data: {
          companyId,
          phoneNumber,
          kind: input.kind,
          userId: input.kind === WhatsAppIntakeSenderKind.STAFF ? input.userId! : null,
          customerId: input.kind === WhatsAppIntakeSenderKind.CUSTOMER ? input.customerId! : null,
          label: input.label?.trim().slice(0, 100) || null,
          createdById: user.id,
        },
      });
    } catch (err) {
      if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') throw new ConflictException('That number is already mapped.');
      throw err;
    }
  }

  async removeSender(user: RequestUser, id: string) {
    const companyId = requireCompanyId(user);
    const { count } = await this.prisma.whatsAppIntakeSender.deleteMany({ where: { id, companyId } });
    if (!count) throw new NotFoundException('That number is not mapped.');
    return { removed: true };
  }

  private async find(user: RequestUser, id: string) {
    const companyId = requireCompanyId(user);
    const doc = await this.prisma.whatsAppIntakeDocument.findFirst({ where: { id, companyId } });
    if (!doc) throw new NotFoundException('Document not found.');
    return doc;
  }

  /** Only ids are kept from a person's choices; the evaluator checks each one belongs to this workspace. */
  private cleanManual(manual: ManualChoices): ManualChoices {
    const uuid = (v: unknown) => (typeof v === 'string' && /^[0-9a-f-]{36}$/i.test(v) ? v : null);
    const out: ManualChoices = {};
    if (manual.supplierId !== undefined) out.supplierId = uuid(manual.supplierId);
    if (manual.customerId !== undefined) out.customerId = uuid(manual.customerId);
    if (manual.invoiceId !== undefined) out.invoiceId = uuid(manual.invoiceId);
    if (manual.storageLocationId !== undefined) out.storageLocationId = uuid(manual.storageLocationId);
    if (Array.isArray(manual.lineProducts)) out.lineProducts = manual.lineProducts.slice(0, 200).map(uuid);
    if (manual.createNew !== undefined) out.createNew = Boolean(manual.createNew);
    if (manual.newSupplier !== undefined) out.newSupplier = Boolean(manual.newSupplier);
    if (manual.noInvoiceNumber !== undefined) out.noInvoiceNumber = Boolean(manual.noInvoiceNumber);
    if (manual.acceptTotals !== undefined) out.acceptTotals = Boolean(manual.acceptTotals);
    if (Array.isArray(manual.linePacks)) out.linePacks = manual.linePacks.slice(0, 200).map((n) => (typeof n === 'number' && n > 0 && n <= 100_000 ? n : null));
    if (Array.isArray(manual.newProducts)) out.newProducts = manual.newProducts.slice(0, 200).map(Boolean);
    return out;
  }

  private async senderNames(rows: Array<{ senderUserId: string | null; senderCustomerId: string | null }>): Promise<Map<string, string>> {
    const userIds = [...new Set(rows.map((r) => r.senderUserId).filter((v): v is string => Boolean(v)))];
    const customerIds = [...new Set(rows.map((r) => r.senderCustomerId).filter((v): v is string => Boolean(v)))];
    const [users, customers] = await Promise.all([
      userIds.length ? this.prisma.user.findMany({ where: { id: { in: userIds } }, select: { id: true, name: true, email: true } }) : [],
      customerIds.length ? this.prisma.customer.findMany({ where: { id: { in: customerIds } }, select: { id: true, customerName: true } }) : [],
    ]);
    const names = new Map<string, string>();
    for (const u of users) names.set(u.id, u.name?.trim() || u.email);
    for (const c of customers) names.set(c.id, c.customerName);
    return names;
  }
}
