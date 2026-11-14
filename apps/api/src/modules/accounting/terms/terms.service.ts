import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { AuditAction, GlAccountType, GlPartyType, ModeOfPaymentType, PaymentAllocationDocType, Prisma } from '@prisma/client';
import { PrismaService } from '../../../prisma/prisma.service';
import type { RequestUser } from '../../../common/types/request-user';
import { AuditService } from '../../audit/audit.service';
import { assertBooksSetUp } from '../core/books-guards';
import { buildSchedule, checkTermsItems, DEFAULT_TERMS, scheduleWithPaid, type TermsItem } from '../posting/payment-terms-rules';
import type { AssignTermsDto, SaveModeOfPaymentDto, SaveTermsDto } from './terms.dto';

const withItems = { items: { orderBy: { lineNo: 'asc' } } } satisfies Prisma.PaymentTermsTemplateInclude;
const isUnique = (e: unknown) => e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002';

/**
 * Payment terms templates, who uses them by default, the schedules they gave
 * documents, and modes of payment (a method's name and the account it moves
 * money through).
 */
@Injectable()
export class TermsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  // ------------------------------------------------------------ templates

  list(companyId: string) {
    return this.prisma.paymentTermsTemplate.findMany({ where: { companyId }, include: withItems, orderBy: [{ isActive: 'desc' }, { name: 'asc' }] });
  }

  async create(user: RequestUser, companyId: string, dto: SaveTermsDto) {
    return this.prisma.$transaction(async (tx) => {
      await assertBooksSetUp(tx, companyId);
      const items = this.items(dto);
      try {
        const created = await tx.paymentTermsTemplate.create({
          data: { companyId, name: dto.name.trim(), isActive: dto.isActive ?? true, createdById: user.id, updatedById: user.id, items: { create: items } },
          include: withItems,
        });
        await this.audit.logTenant(user, { action: AuditAction.CREATE, entityType: 'PAYMENT_TERMS', entityId: created.id, newValues: { name: created.name } }, tx);
        return created;
      } catch (e) {
        if (isUnique(e)) throw new ConflictException(`Payment terms named "${dto.name.trim()}" already exist`);
        throw e;
      }
    });
  }

  /** Replace a template's name, lines and whether it is in use. Documents already scheduled keep their schedules. */
  async update(user: RequestUser, companyId: string, id: string, dto: SaveTermsDto) {
    return this.prisma.$transaction(async (tx) => {
      const current = await tx.paymentTermsTemplate.findFirst({ where: { id, companyId } });
      if (!current) throw new NotFoundException('Payment terms not found');
      const items = this.items(dto);
      await tx.paymentTermsTemplateItem.deleteMany({ where: { templateId: id } });
      try {
        const updated = await tx.paymentTermsTemplate.update({
          where: { id },
          data: { name: dto.name.trim(), isActive: dto.isActive ?? current.isActive, updatedById: user.id, items: { create: items } },
          include: withItems,
        });
        await this.audit.logTenant(user, { action: AuditAction.UPDATE, entityType: 'PAYMENT_TERMS', entityId: id, oldValues: { name: current.name }, newValues: { name: updated.name, isActive: updated.isActive } }, tx);
        return updated;
      } catch (e) {
        if (isUnique(e)) throw new ConflictException(`Payment terms named "${dto.name.trim()}" already exist`);
        throw e;
      }
    });
  }

  /** Add the starting templates the company does not have yet (by name). */
  async addDefaults(user: RequestUser, companyId: string) {
    return this.prisma.$transaction(async (tx) => {
      await assertBooksSetUp(tx, companyId);
      return this.seedDefaults(tx, companyId, user.id);
    });
  }

  /** Used by setup and addDefaults: the starting templates and a Cash mode of payment. */
  async seedDefaults(tx: Prisma.TransactionClient, companyId: string, userId: string): Promise<{ added: number }> {
    const existing = new Set((await tx.paymentTermsTemplate.findMany({ where: { companyId }, select: { name: true } })).map((t) => t.name.toLowerCase()));
    let added = 0;
    for (const terms of DEFAULT_TERMS) {
      if (existing.has(terms.name.toLowerCase())) continue;
      await tx.paymentTermsTemplate.create({
        data: { companyId, name: terms.name, createdById: userId, updatedById: userId, items: { create: terms.items.map((item, i) => this.itemRow(item, i)) } },
      });
      added++;
    }
    const cash = await tx.glAccount.findFirst({ where: { companyId, templateKey: 'cash' }, select: { id: true } });
    if (cash) {
      await tx.modeOfPayment.upsert({
        where: { companyId_name: { companyId, name: 'Cash' } },
        create: { companyId, name: 'Cash', type: ModeOfPaymentType.CASH, accountId: cash.id, createdById: userId, updatedById: userId },
        update: {},
      });
    }
    return { added };
  }

  /** The schedule a template would give a document of this date and amount (nothing is saved). */
  async preview(companyId: string, id: string, documentDate: string, amount: number) {
    const template = await this.prisma.paymentTermsTemplate.findFirst({ where: { id, companyId }, include: withItems });
    if (!template) throw new NotFoundException('Payment terms not found');
    return buildSchedule(template.items, new Date(`${documentDate}T00:00:00.000Z`), new Prisma.Decimal(amount).toDecimalPlaces(2)).map((row) => ({
      ...row,
      dueDate: row.dueDate.toISOString().slice(0, 10),
      portionPercent: row.portionPercent.toFixed(4),
      amount: row.amount.toFixed(2),
    }));
  }

  // ------------------------------------------------------------ party defaults

  /** Customers or suppliers with default terms of their own. */
  async assignments(companyId: string, partyType?: GlPartyType) {
    const profiles = await this.prisma.partyFinanceProfile.findMany({
      where: { companyId, partyType, paymentTermsTemplateId: { not: null } },
      include: { paymentTermsTemplate: { select: { id: true, name: true } } },
    });
    const customerIds = profiles.filter((p) => p.partyType === GlPartyType.CUSTOMER).map((p) => p.partyId);
    const supplierIds = profiles.filter((p) => p.partyType === GlPartyType.SUPPLIER).map((p) => p.partyId);
    const [customers, suppliers] = await Promise.all([
      customerIds.length ? this.prisma.customer.findMany({ where: { id: { in: customerIds } }, select: { id: true, customerName: true } }) : [],
      supplierIds.length ? this.prisma.supplier.findMany({ where: { id: { in: supplierIds } }, select: { id: true, supplierName: true } }) : [],
    ]);
    const names = new Map<string, string>([...customers.map((c) => [c.id, c.customerName] as const), ...suppliers.map((s) => [s.id, s.supplierName] as const)]);
    return profiles
      .map((p) => ({ partyType: p.partyType, partyId: p.partyId, partyName: names.get(p.partyId) ?? 'Unknown', template: p.paymentTermsTemplate! }))
      .sort((a, b) => a.partyName.localeCompare(b.partyName));
  }

  async assign(user: RequestUser, companyId: string, dto: AssignTermsDto) {
    return this.prisma.$transaction(async (tx) => {
      await assertBooksSetUp(tx, companyId);
      const party =
        dto.partyType === GlPartyType.CUSTOMER
          ? await tx.customer.findFirst({ where: { id: dto.partyId, shop: { companyId } }, select: { id: true } })
          : await tx.supplier.findFirst({ where: { id: dto.partyId, companyId }, select: { id: true } });
      if (!party) throw new NotFoundException(`${dto.partyType === GlPartyType.CUSTOMER ? 'Customer' : 'Supplier'} not found in this company`);
      if (dto.paymentTermsTemplateId) await this.activeTemplate(tx, companyId, dto.paymentTermsTemplateId);
      const profile = await tx.partyFinanceProfile.upsert({
        where: { companyId_partyType_partyId: { companyId, partyType: dto.partyType, partyId: dto.partyId } },
        create: { companyId, partyType: dto.partyType, partyId: dto.partyId, paymentTermsTemplateId: dto.paymentTermsTemplateId, updatedById: user.id },
        update: { paymentTermsTemplateId: dto.paymentTermsTemplateId, updatedById: user.id },
      });
      await this.audit.logTenant(user, { action: AuditAction.UPDATE, entityType: 'PARTY_FINANCE_PROFILE', entityId: profile.id, newValues: { partyType: dto.partyType, partyId: dto.partyId, paymentTermsTemplateId: dto.paymentTermsTemplateId } }, tx);
      return profile;
    });
  }

  /** An active template of the company (for defaults and assignments). */
  async activeTemplate(tx: Prisma.TransactionClient, companyId: string, id: string) {
    const template = await tx.paymentTermsTemplate.findFirst({ where: { id, companyId }, select: { id: true, isActive: true, name: true } });
    if (!template) throw new BadRequestException('Payment terms not found');
    if (!template.isActive) throw new BadRequestException(`The payment terms "${template.name}" are not in use`);
    return template;
  }

  // ------------------------------------------------------------ schedules

  /** A document's schedule, each instalment with what is paid of it (settled money pays the earliest first). */
  async schedule(companyId: string, documentType: PaymentAllocationDocType, documentId: string) {
    const doc =
      documentType === PaymentAllocationDocType.INVOICE
        ? await this.prisma.invoiceHeader.findFirst({ where: { id: documentId, shop: { companyId } }, select: { paidValue: true, creditedValue: true } })
        : await this.prisma.supplierBillHeader.findFirst({ where: { id: documentId, shop: { companyId } }, select: { paidValue: true, debitedValue: true } });
    if (!doc) throw new NotFoundException('Document not found');
    const settled = new Prisma.Decimal(doc.paidValue).add('creditedValue' in doc ? doc.creditedValue : doc.debitedValue);
    const rows = await this.prisma.paymentSchedule.findMany({ where: { companyId, documentType, documentId }, orderBy: { lineNo: 'asc' }, include: { template: { select: { name: true } } } });
    return scheduleWithPaid(rows, settled).map((row) => ({
      lineNo: row.lineNo,
      description: row.description,
      dueDate: row.dueDate.toISOString().slice(0, 10),
      portionPercent: row.portionPercent.toFixed(4),
      amount: new Prisma.Decimal(row.amount).toFixed(2),
      paid: row.paid.toFixed(2),
      outstanding: row.outstanding.toFixed(2),
      terms: row.template?.name ?? null,
    }));
  }

  // ------------------------------------------------------------ modes of payment

  listModes(companyId: string) {
    return this.prisma.modeOfPayment.findMany({ where: { companyId }, include: { account: { select: { id: true, code: true, name: true } } }, orderBy: [{ isActive: 'desc' }, { name: 'asc' }] });
  }

  async createMode(user: RequestUser, companyId: string, dto: SaveModeOfPaymentDto) {
    return this.prisma.$transaction(async (tx) => {
      await assertBooksSetUp(tx, companyId);
      await this.checkModeAccount(tx, companyId, dto);
      try {
        const mode = await tx.modeOfPayment.create({
          data: { companyId, name: dto.name.trim(), type: dto.type, accountId: dto.accountId ?? null, isActive: dto.isActive ?? true, createdById: user.id, updatedById: user.id },
          include: { account: { select: { id: true, code: true, name: true } } },
        });
        await this.audit.logTenant(user, { action: AuditAction.CREATE, entityType: 'MODE_OF_PAYMENT', entityId: mode.id, newValues: { name: mode.name, accountId: mode.accountId } }, tx);
        return mode;
      } catch (e) {
        if (isUnique(e)) throw new ConflictException(`A mode of payment named "${dto.name.trim()}" already exists`);
        throw e;
      }
    });
  }

  async updateMode(user: RequestUser, companyId: string, id: string, dto: SaveModeOfPaymentDto) {
    return this.prisma.$transaction(async (tx) => {
      const current = await tx.modeOfPayment.findFirst({ where: { id, companyId } });
      if (!current) throw new NotFoundException('Mode of payment not found');
      await this.checkModeAccount(tx, companyId, dto);
      try {
        const mode = await tx.modeOfPayment.update({
          where: { id },
          data: { name: dto.name.trim(), type: dto.type, accountId: dto.accountId ?? null, isActive: dto.isActive ?? current.isActive, updatedById: user.id },
          include: { account: { select: { id: true, code: true, name: true } } },
        });
        await this.audit.logTenant(user, { action: AuditAction.UPDATE, entityType: 'MODE_OF_PAYMENT', entityId: id, oldValues: { name: current.name, accountId: current.accountId }, newValues: { name: mode.name, accountId: mode.accountId } }, tx);
        return mode;
      } catch (e) {
        if (isUnique(e)) throw new ConflictException(`A mode of payment named "${dto.name.trim()}" already exists`);
        throw e;
      }
    });
  }

  /** A mode's account must be an active, postable cash or bank account of the company. */
  private async checkModeAccount(tx: Prisma.TransactionClient, companyId: string, dto: SaveModeOfPaymentDto) {
    if (!dto.accountId) return;
    const account = await tx.glAccount.findFirst({
      where: { id: dto.accountId, companyId, isGroup: false, isActive: true, accountType: { in: [GlAccountType.CASH, GlAccountType.BANK] } },
      select: { id: true },
    });
    if (!account) throw new BadRequestException('Choose an active cash or bank account');
  }

  private items(dto: SaveTermsDto) {
    const items: TermsItem[] = dto.items.map((i) => ({ description: i.description?.trim() || null, portionPercent: i.portionPercent, dueBasis: i.dueBasis ?? 'DAYS_AFTER_DOCUMENT', creditDays: i.creditDays }));
    checkTermsItems(items);
    return items.map((item, i) => this.itemRow(item, i));
  }

  private itemRow(item: TermsItem, index: number) {
    return { lineNo: index + 1, description: item.description ?? null, portionPercent: new Prisma.Decimal(item.portionPercent), dueBasis: item.dueBasis, creditDays: item.creditDays };
  }
}
