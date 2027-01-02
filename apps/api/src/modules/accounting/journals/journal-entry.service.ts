import { BadRequestException, ConflictException, Injectable, NotFoundException, Optional } from '@nestjs/common';
import { ApprovalService } from '../..//approvals/services/approval.service';

import {
  ApprovalStatus,
  ApprovalType,
  AuditAction,
  GlPartyType,
  GlVoucherType,
  JournalEntryStatus,
  JournalEntryType,
  Prisma,
} from '@prisma/client';
import { PrismaService } from '../../../prisma/prisma.service';
import type { RequestUser } from '../../../common/types/request-user';
import { holdsPermission } from '../../../common/auth/permission-catalog';
import { resolveRolePermissions } from '../../../common/auth/role-permissions';
import { businessDate, DEFAULT_TIME_ZONE, isValidTimeZone } from '../../../common/utils/business-date';
import { AuditService } from '../../audit/audit.service';
import { DocumentNumberService } from '../../stock/document-number.service';
import { BudgetControlService } from '../budgets/budget-control.service';
import { assertBooksSetUp, assertCanApprove } from '../core/books-guards';
import { assertJournalDimensions } from '../dimensions/dimension-rules';
import { LedgerPostingService, type NormalisedLine, type PostLine, toLedgerHttpError } from '../ledger/ledger-posting.service';
import { assertDrawerOpen } from './cash-drawer';
import type { CancelJournalEntryDto, ListJournalEntriesDto, SaveJournalEntryDto, SubmitJournalEntryDto } from './dto/journal-entry.dto';
import { memberOf, roleInCompany } from '../../../common/auth/company-members';

const withItems = { items: { orderBy: { lineNo: 'asc' } } } satisfies Prisma.JournalEntryInclude;
export type JournalEntryWithItems = Prisma.JournalEntryGetPayload<{ include: typeof withItems }>;

function dateOnly(iso: string): Date {
  return new Date(`${iso.slice(0, 10)}T00:00:00.000Z`);
}

/**
 * Journal entries: made as drafts, submitted to post to the ledger (or, at or
 * above the company's threshold, to wait for someone else to approve), and
 * cancelled by a reversing voucher. Posting goes through LedgerPostingService
 * in the same transaction as the entry's status change.
 */
@Injectable()
export class JournalEntryService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly ledger: LedgerPostingService,
    private readonly numbers: DocumentNumberService,
    private readonly budgets: BudgetControlService,
    /** S17: tells the approver (absent in hand-built unit tests). */
    @Optional() private readonly approvals?: ApprovalService,
  ) {}

  /**
   * The newest 200 entries as a plain list; with `page`, one page of every match as
   * `{ rows, pagination }`, searchable by number, remarks and reference (`q`).
   */
  async list(companyId: string, query: ListJournalEntriesDto) {
    const q = query.q?.trim();
    const where: Prisma.JournalEntryWhereInput = {
      companyId,
      ...(query.status ? { status: query.status } : {}),
      ...(query.from || query.to
        ? { postingDate: { ...(query.from ? { gte: dateOnly(query.from) } : {}), ...(query.to ? { lte: dateOnly(query.to) } : {}) } }
        : {}),
      ...(query.page && q
        ? {
            OR: [
              { entryNumber: { contains: q, mode: 'insensitive' } },
              { remarks: { contains: q, mode: 'insensitive' } },
              { reference: { contains: q, mode: 'insensitive' } },
            ],
          }
        : {}),
    };
    const orderBy: Prisma.JournalEntryOrderByWithRelationInput[] = [{ postingDate: 'desc' }, { entryNumber: 'desc' }];
    if (!query.page) return this.prisma.journalEntry.findMany({ where, orderBy, take: 200 });
    const limit = Math.min(query.limit ?? 50, 200);
    const [rows, totalCount] = await Promise.all([
      this.prisma.journalEntry.findMany({ where, orderBy, skip: (query.page - 1) * limit, take: limit }),
      this.prisma.journalEntry.count({ where }),
    ]);
    return { rows, pagination: { page: query.page, limit, totalCount } };
  }

  /** Active users of the company who may approve journal entries (accounting:approve), other than `excludeUserId`. */
  async approvers(companyId: string, excludeUserId: string): Promise<{ id: string; name: string; email: string; role: string }[]> {
    const users = await this.prisma.user.findMany({
      where: { isActive: true, deletedAt: null, ...memberOf(companyId), NOT: { id: excludeUserId } },
      select: { id: true, name: true, email: true, role: true, memberships: { where: { companyId }, select: { role: true }, take: 1 } },
      orderBy: { name: 'asc' },
    });
    const allowed: { id: string; name: string; email: string; role: string }[] = [];
    const byRole = new Map<string, boolean>();
    for (const user of users) {
      // The role they hold in THIS company (their membership), not their last-used one.
      const role = roleInCompany(user);
      let may = byRole.get(role.name);
      if (may === undefined) {
        may = holdsPermission(await resolveRolePermissions(this.prisma as never, companyId, role), 'accounting:approve');
        byRole.set(role.name, may);
      }
      if (may) allowed.push({ id: user.id, name: user.name, email: user.email, role: role.name });
    }
    return allowed;
  }

  async get(companyId: string, id: string): Promise<JournalEntryWithItems> {
    const entry = await this.prisma.journalEntry.findFirst({ where: { id, companyId }, include: withItems });
    if (!entry) throw new NotFoundException('Journal entry not found');
    return entry;
  }

  async create(user: RequestUser, companyId: string, dto: SaveJournalEntryDto): Promise<JournalEntryWithItems> {
    return this.run(async (tx) => {
      await assertBooksSetUp(tx, companyId);
      return this.createDraftInTx(tx, user, companyId, dto);
    });
  }

  /** Save a draft inside the caller's transaction; `generatedBy` marks drafts a tool made. */
  async createDraftInTx(
    tx: Prisma.TransactionClient,
    user: RequestUser,
    companyId: string,
    dto: SaveJournalEntryDto,
    generatedBy: string | null = null,
  ): Promise<JournalEntryWithItems> {
    const postingDate = dto.postingDate ? dateOnly(dto.postingDate) : await this.today(tx, companyId);
    const lines = await this.checkLines(tx, companyId, dto.lines, dto.entryType ?? JournalEntryType.JOURNAL);
    const entryNumber = await this.nextNumber(tx, companyId, postingDate);
    const entry = await tx.journalEntry.create({
      data: {
        companyId,
        entryNumber,
        entryType: dto.entryType ?? JournalEntryType.JOURNAL,
        postingDate,
        reference: dto.reference?.trim() || null,
        remarks: dto.remarks?.trim() || null,
        generatedBy,
        ...this.totals(lines),
        createdById: user.id,
        items: { create: this.itemRows(companyId, lines) },
      },
      include: withItems,
    });
    await this.audit.logTenant(
      user,
      {
        action: AuditAction.CREATE,
        entityType: 'JOURNAL_ENTRY',
        entityId: entry.id,
        newValues: { entryNumber, total: entry.totalDebit.toString(), ...(generatedBy ? { generatedBy } : {}) },
      },
      tx,
    );
    return entry;
  }

  async update(user: RequestUser, companyId: string, id: string, dto: SaveJournalEntryDto): Promise<JournalEntryWithItems> {
    return this.run(async (tx) => {
      const current = await tx.journalEntry.findFirst({ where: { id, companyId } });
      if (!current) throw new NotFoundException('Journal entry not found');
      if (current.status !== JournalEntryStatus.DRAFT) throw new ConflictException('Only a draft can be edited');
      const lines = await this.checkLines(tx, companyId, dto.lines, dto.entryType ?? current.entryType);
      const updated = await tx.journalEntry.updateMany({
        where: { id, status: JournalEntryStatus.DRAFT, updatedAt: current.updatedAt },
        data: {
          entryType: dto.entryType ?? current.entryType,
          postingDate: dto.postingDate ? dateOnly(dto.postingDate) : current.postingDate,
          reference: dto.reference !== undefined ? dto.reference.trim() || null : current.reference,
          remarks: dto.remarks !== undefined ? dto.remarks.trim() || null : current.remarks,
          ...this.totals(lines),
          rejectionReason: null,
          updatedById: user.id,
        },
      });
      if (updated.count !== 1) throw new ConflictException('The journal entry changed meanwhile; refresh and retry');
      await tx.journalEntryItem.deleteMany({ where: { entryId: id } });
      await tx.journalEntryItem.createMany({ data: this.itemRows(companyId, lines).map((row) => ({ ...row, entryId: id })) });
      await this.audit.logTenant(user, { action: AuditAction.UPDATE, entityType: 'JOURNAL_ENTRY', entityId: id, newValues: { lines: lines.length } }, tx);
      return tx.journalEntry.findUniqueOrThrow({ where: { id }, include: withItems });
    });
  }

  async remove(user: RequestUser, companyId: string, id: string): Promise<{ deleted: true }> {
    return this.run(async (tx) => {
      const current = await tx.journalEntry.findFirst({ where: { id, companyId } });
      if (!current) throw new NotFoundException('Journal entry not found');
      const deleted = await tx.journalEntry.deleteMany({ where: { id, status: JournalEntryStatus.DRAFT } });
      if (deleted.count !== 1) throw new ConflictException('Only a draft can be deleted; cancel a posted entry instead');
      await this.audit.logTenant(user, { action: AuditAction.DELETE, entityType: 'JOURNAL_ENTRY', entityId: id, oldValues: { entryNumber: current.entryNumber } }, tx);
      return { deleted: true };
    });
  }

  /**
   * Post a draft to the ledger, or, if its total reaches the approval
   * threshold, send it to the named approver (who must be someone else with
   * accounting:approve).
   */
  async submit(user: RequestUser, companyId: string, id: string, dto: SubmitJournalEntryDto): Promise<JournalEntryWithItems> {
    return this.run((tx) => this.submitInTx(tx, user, companyId, id, dto));
  }

  /** Submit a draft inside the caller's transaction (recurring journals post the drafts they make this way). */
  async submitInTx(tx: Prisma.TransactionClient, user: RequestUser, companyId: string, id: string, dto: SubmitJournalEntryDto): Promise<JournalEntryWithItems> {
    const settings = await assertBooksSetUp(tx, companyId);
    const entry = await tx.journalEntry.findFirst({ where: { id, companyId }, include: withItems });
    if (!entry) throw new NotFoundException('Journal entry not found');
    if (entry.status !== JournalEntryStatus.DRAFT) throw new ConflictException(`A ${entry.status.toLowerCase().replace('_', ' ')} entry cannot be submitted`);
    await assertDrawerOpen(tx, companyId, entry, 'Choose another day, or pay from another account.');
    // Accounts may have been frozen or deactivated since the draft was saved; dimension values too, or made required.
    const checked = await this.ledger.validate(tx, companyId, this.postLines(entry));
    await assertJournalDimensions(tx, companyId, checked, entry.entryType);

    const threshold = settings.journalApprovalThreshold;
    if (threshold && entry.totalDebit.gte(threshold)) {
      if (!dto.approverId) throw new BadRequestException({ code: 'APPROVER_REQUIRED', message: `Entries of ${threshold.toFixed(2)} or more need an approver` });
      await assertCanApprove(tx, companyId, dto.approverId, user.id);
      const approval = await tx.approvalRequest.create({
        data: {
          companyId,
          requestedBy: user.id,
          assignedTo: dto.approverId,
          approvalType: ApprovalType.JOURNAL_ENTRY,
          referenceId: entry.id,
          documentNumber: entry.entryNumber,
          amount: entry.totalDebit,
          description: `Journal entry ${entry.entryNumber}${entry.remarks ? `: ${entry.remarks}` : ''}`,
          status: ApprovalStatus.PENDING,
        },
      });
      await this.approvals?.notifyRequested(tx, approval);
      const moved = await tx.journalEntry.updateMany({
        where: { id, status: JournalEntryStatus.DRAFT },
        data: {
          status: JournalEntryStatus.PENDING_APPROVAL,
          approvalId: approval.id,
          approverId: dto.approverId,
          submittedAt: new Date(),
          submittedById: user.id,
          updatedById: user.id,
        },
      });
      if (moved.count !== 1) throw new ConflictException('The journal entry changed meanwhile; refresh and retry');
      await this.audit.logTenant(user, { action: AuditAction.UPDATE, entityType: 'JOURNAL_ENTRY', entityId: id, newValues: { status: 'PENDING_APPROVAL', approverId: dto.approverId } }, tx);
      // Nothing posts until it is approved, when budgets are checked for real; say now what it would go over.
      if (entry.entryType !== JournalEntryType.OPENING) {
        await this.budgets.warnAhead(tx, companyId, entry.postingDate, this.postLines(entry), 'When approved, this goes over budget: ');
      }
      return tx.journalEntry.findUniqueOrThrow({ where: { id }, include: withItems });
    }

    const moved = await tx.journalEntry.updateMany({
      where: { id, status: JournalEntryStatus.DRAFT },
      data: { submittedAt: new Date(), submittedById: user.id },
    });
    if (moved.count !== 1) throw new ConflictException('The journal entry changed meanwhile; refresh and retry');
    return this.postInTx(tx, entry, user.id, JournalEntryStatus.DRAFT, user);
  }

  /** Check journal lines as a draft would be checked (balance, accounts, branch and party rules, the company's shops). */
  validateLinesInTx(tx: Prisma.TransactionClient, companyId: string, lines: SaveJournalEntryDto['lines'], entryType?: JournalEntryType): Promise<NormalisedLine[]> {
    return this.checkLines(tx, companyId, lines, entryType);
  }

  /** Cancel a posted entry: post its reversal dated today, and keep the entry as CANCELLED. */
  async cancel(user: RequestUser, companyId: string, id: string, dto: CancelJournalEntryDto): Promise<JournalEntryWithItems> {
    return this.run(async (tx) => {
      const entry = await tx.journalEntry.findFirst({ where: { id, companyId }, include: withItems });
      if (!entry) throw new NotFoundException('Journal entry not found');
      if (entry.status !== JournalEntryStatus.POSTED || !entry.voucherId) throw new ConflictException('Only a posted entry can be cancelled');
      await assertDrawerOpen(tx, companyId, entry, 'This expense is part of the count and cannot be cancelled. Correct it with a journal entry.');
      const reversal = await this.ledger.reverse(tx, {
        companyId,
        voucherId: entry.voucherId,
        postingDate: await this.today(tx, companyId),
        description: `Cancellation of ${entry.entryNumber}: ${dto.reason.trim()}`,
        createdById: user.id,
      });
      const moved = await tx.journalEntry.updateMany({
        where: { id, status: JournalEntryStatus.POSTED },
        data: {
          status: JournalEntryStatus.CANCELLED,
          reversalVoucherId: reversal.voucher.id,
          cancelReason: dto.reason.trim(),
          cancelledAt: new Date(),
          cancelledById: user.id,
          updatedById: user.id,
        },
      });
      if (moved.count !== 1) throw new ConflictException('The journal entry changed meanwhile; refresh and retry');
      await this.audit.logTenant(user, { action: AuditAction.UPDATE, entityType: 'JOURNAL_ENTRY', entityId: id, newValues: { status: 'CANCELLED', reason: dto.reason.trim() } }, tx);
      return tx.journalEntry.findUniqueOrThrow({ where: { id }, include: withItems });
    });
  }

  /** Called by the approvals inbox (JournalEntryApprovalHandler) inside the decision's transaction. */
  async approveInTx(tx: Prisma.TransactionClient, companyId: string, entryId: string, approverId: string, approvalId: string): Promise<void> {
    const entry = await tx.journalEntry.findFirst({ where: { id: entryId, companyId }, include: withItems });
    if (!entry) throw new NotFoundException('Journal entry not found');
    if (entry.status !== JournalEntryStatus.PENDING_APPROVAL) throw new ConflictException('The journal entry is no longer waiting for approval');
    // Only the request raised when the entry was submitted decides it, never one made up to point at it.
    if (entry.approvalId !== approvalId) throw new ConflictException('This approval request is not the one the journal entry is waiting on');
    if (entry.createdById === approverId || entry.submittedById === approverId) {
      throw new BadRequestException('A journal entry must be approved by someone other than who made it');
    }
    // The approver must still hold accounting:approve when deciding, not only when chosen.
    await assertCanApprove(tx, companyId, approverId, entry.createdById ?? '');
    try {
      await this.postInTx(tx, entry, approverId, JournalEntryStatus.PENDING_APPROVAL, null);
    } catch (error) {
      throw toLedgerHttpError(error);
    }
  }

  async rejectInTx(tx: Prisma.TransactionClient, companyId: string, entryId: string, approverId: string, approvalId: string, reason: string): Promise<void> {
    const moved = await tx.journalEntry.updateMany({
      where: { id: entryId, companyId, status: JournalEntryStatus.PENDING_APPROVAL, approvalId },
      data: { status: JournalEntryStatus.DRAFT, rejectionReason: reason, approvalId: null, updatedById: approverId },
    });
    if (moved.count !== 1) throw new ConflictException('The journal entry is no longer waiting for approval');
  }

  private async postInTx(
    tx: Prisma.TransactionClient,
    entry: JournalEntryWithItems,
    actorId: string,
    fromStatus: JournalEntryStatus,
    user: RequestUser | null,
  ): Promise<JournalEntryWithItems> {
    const { voucher, replayed } = await this.ledger.post(tx, {
      companyId: entry.companyId,
      voucherType: entry.entryType === JournalEntryType.OPENING ? GlVoucherType.OPENING : GlVoucherType.JOURNAL,
      sourceType: 'JOURNAL_ENTRY',
      sourceId: entry.id,
      sourceEvent: 'POST',
      postingDate: entry.postingDate,
      reference: entry.entryNumber,
      description: entry.remarks,
      lines: this.postLines(entry),
      createdById: actorId,
    });
    // Over a budget set to stop: refused (the whole transaction rolls back); set to warn: posted, with a warning.
    // Opening balances stand for what came before the books, so no budget applies to them.
    if (!replayed && entry.entryType !== JournalEntryType.OPENING) await this.budgets.checkPosted(tx, voucher.id);
    const moved = await tx.journalEntry.updateMany({
      where: { id: entry.id, status: fromStatus },
      data: { status: JournalEntryStatus.POSTED, voucherId: voucher.id, postedAt: new Date(), updatedById: actorId },
    });
    if (moved.count !== 1) throw new ConflictException('The journal entry changed meanwhile; refresh and retry');
    if (user) {
      await this.audit.logTenant(user, { action: AuditAction.POST, entityType: 'JOURNAL_ENTRY', entityId: entry.id, newValues: { status: 'POSTED', voucherId: voucher.id } }, tx);
    }
    return tx.journalEntry.findUniqueOrThrow({ where: { id: entry.id }, include: withItems });
  }

  /** Check lines as the ledger will, and that shops, cost centers and parties belong to the company. */
  private async checkLines(tx: Prisma.TransactionClient, companyId: string, input: SaveJournalEntryDto['lines'], entryType?: JournalEntryType): Promise<NormalisedLine[]> {
    const lines = await this.ledger.validate(tx, companyId, input as PostLine[]);
    await assertJournalDimensions(tx, companyId, lines, entryType);
    const shopIds = [...new Set(lines.map((l) => l.shopId).filter((v): v is string => Boolean(v)))];
    if (shopIds.length && (await tx.shop.count({ where: { companyId, id: { in: shopIds } } })) !== shopIds.length) {
      throw new BadRequestException('A line names a shop outside this company');
    }
    const costCenterIds = [...new Set(lines.map((l) => l.costCenterId).filter((v): v is string => Boolean(v)))];
    if (costCenterIds.length && (await tx.costCenter.count({ where: { companyId, id: { in: costCenterIds }, isGroup: false } })) !== costCenterIds.length) {
      throw new BadRequestException('A line names a cost center outside this company, or a cost-center group');
    }
    // One query per party type, not per line: generated entries can have hundreds of lines.
    const wanted = (type: GlPartyType) => [...new Set(lines.filter((l) => l.partyId && l.partyType === type).map((l) => l.partyId!))];
    const customerIds = wanted(GlPartyType.CUSTOMER);
    const supplierIds = wanted(GlPartyType.SUPPLIER);
    const [customers, suppliers] = await Promise.all([
      customerIds.length ? tx.customer.findMany({ where: { id: { in: customerIds }, shop: { companyId } }, select: { id: true } }) : [],
      supplierIds.length ? tx.supplier.findMany({ where: { id: { in: supplierIds }, companyId }, select: { id: true } }) : [],
    ]);
    const known = new Set([...customers, ...suppliers].map((p) => p.id));
    for (const [index, line] of lines.entries()) {
      if (line.partyId && !known.has(line.partyId)) {
        throw new BadRequestException(`Line ${index + 1}: ${line.partyType?.toLowerCase()} not found in this company`);
      }
    }
    return lines;
  }

  private postLines(entry: JournalEntryWithItems): PostLine[] {
    return entry.items.map((item) => ({
      accountId: item.accountId,
      debit: item.debit,
      credit: item.credit,
      shopId: item.shopId,
      costCenterId: item.costCenterId,
      partyType: item.partyType,
      partyId: item.partyId,
      remarks: item.remarks,
      dimensions: (item.dimensions ?? {}) as Record<string, string>,
    }));
  }

  private itemRows(companyId: string, lines: NormalisedLine[]) {
    return lines.map((line, index) => ({
      companyId,
      lineNo: index + 1,
      accountId: line.accountId,
      shopId: line.shopId,
      costCenterId: line.costCenterId,
      partyType: line.partyType,
      partyId: line.partyId,
      debit: line.debit,
      credit: line.credit,
      remarks: line.remarks,
      dimensions: line.dimensions,
    }));
  }

  private totals(lines: NormalisedLine[]) {
    const total = lines.reduce((sum, line) => sum.add(line.debit), new Prisma.Decimal(0));
    return { totalDebit: total, totalCredit: total };
  }

  /** JV numbers restart each fiscal year; numbering is company-wide, so any shop of the company resolves it. */
  private async nextNumber(tx: Prisma.TransactionClient, companyId: string, date: Date): Promise<string> {
    const shop = await tx.shop.findFirst({ where: { companyId }, orderBy: { shopNumber: 'asc' }, select: { id: true } });
    if (!shop) throw new BadRequestException('The company needs at least one shop before journal entries can be numbered');
    return this.numbers.nextConfiguredNumber(tx, { shopId: shop.id, docType: 'JV', date });
  }

  private async today(tx: Prisma.TransactionClient, companyId: string): Promise<Date> {
    const regional = await tx.tenantRegionalSettings.findUnique({ where: { companyId }, select: { timeZone: true } });
    return businessDate(new Date(), isValidTimeZone(regional?.timeZone) ? regional!.timeZone : DEFAULT_TIME_ZONE);
  }

  /** Run in a transaction, turning ledger trigger errors (including the balance check at commit) into HTTP errors. */
  private async run<T>(work: (tx: Prisma.TransactionClient) => Promise<T>): Promise<T> {
    try {
      return await this.prisma.$transaction(work, { timeout: 20_000, maxWait: 10_000 });
    } catch (error) {
      throw toLedgerHttpError(error);
    }
  }
}
