import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { AuditAction, GlAccountType, GlRootType, GlVoucherType, InvoiceDiscountingStatus, InvoiceKind, InvoiceStatus, Prisma } from '@prisma/client';
import type { RequestUser } from '../../../common/types/request-user';
import { baseCurrencyFor } from '../../../common/utils/base-currency';
import { businessDate, DEFAULT_TIME_ZONE, isValidTimeZone } from '../../../common/utils/business-date';
import { invoiceOpenBalance } from '../../../common/utils/invoice-balance';
import { assertShopScope } from '../../../common/utils/shop-scope';
import { PrismaService } from '../../../prisma/prisma.service';
import { AuditService } from '../../audit/audit.service';
import { DocumentNumberService } from '../../stock/document-number.service';
import { assertBooksActive, assertBooksSetUp } from '../core/books-guards';
import { baseCurrencyInvoiceWhere } from '../posting/document-fx';
import { LedgerPostingService, toLedgerHttpError } from '../ledger/ledger-posting.service';
import type { SaveInvoiceDiscountingDto, SettleInvoiceDiscountingDto } from './dto/invoice-discounting.dto';
import { coverage, discountingFigures, disbursementLines, type DiscountingLine, settlementLines, termsProblem } from './invoice-discounting';

const iso = (d: Date) => d.toISOString().slice(0, 10);
const dateOnly = (value: string) => new Date(`${value.slice(0, 10)}T00:00:00.000Z`);
const TX = { timeout: 20_000, maxWait: 10_000 };
const { DRAFT, DISBURSED, SETTLED, CANCELLED } = InvoiceDiscountingStatus;
const OPEN = [InvoiceStatus.ISSUED, InvoiceStatus.PARTIALLY_PAID];
const SOURCE = 'INVOICE_DISCOUNTING';

const invoiceFields = {
  id: true,
  invoiceNumber: true,
  invoiceDate: true,
  dueDate: true,
  status: true,
  totalValue: true,
  paidValue: true,
  creditedValue: true,
  customer: { select: { id: true, customerName: true } },
} satisfies Prisma.InvoiceHeaderSelect;
type InvoiceRow = Prisma.InvoiceHeaderGetPayload<{ select: typeof invoiceFields }>;

const accountRef = { select: { id: true, code: true, name: true } } as const;
const withInvoices = {
  shop: { select: { id: true, shopName: true } },
  bankAccount: accountRef,
  loanAccount: accountRef,
  chargesAccount: accountRef,
  settlementAccount: accountRef,
  interestAccount: accountRef,
  invoices: { include: { invoice: { select: invoiceFields } }, orderBy: { invoice: { invoiceNumber: 'asc' } } },
} satisfies Prisma.InvoiceDiscountingInclude;
type DiscountingRow = Prisma.InvoiceDiscountingGetPayload<{ include: typeof withInvoices }>;

type Account = { id: string; code: string; name: string; rootType: GlRootType; accountType: GlAccountType | null; isGroup: boolean; isActive: boolean };

/**
 * Invoice discounting (accounting roadmap 7.4): open sales invoices pledged to a bank or financier for an advance, with
 * recourse. The invoices stay in Debtors (the customers still owe them, and pay them as usual); the advance is a loan:
 *
 * - **Disbursed** (posted on the day it was received): the net into the bank, the charges kept back to expense, the
 *   whole advance owed on the loan account.
 * - **Settled** (posted on the day it was repaid): the loan cleared, any further interest to expense, out of the bank.
 * - **Cancelled**: a draft simply; a disbursed one reverses its disbursement.
 *
 * An invoice is pledged to one live discounting at a time and cannot be voided while it is.
 */
@Injectable()
export class InvoiceDiscountingService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly numbers: DocumentNumberService,
    private readonly ledger: LedgerPostingService,
  ) {}

  async list(companyId: string) {
    const [rows, today] = await Promise.all([
      this.prisma.invoiceDiscounting.findMany({ where: { companyId }, include: withInvoices, orderBy: [{ status: 'asc' }, { discountingNumber: 'desc' }] }),
      this.today(companyId),
    ]);
    return rows.map((row) => view(row, today));
  }

  async get(companyId: string, id: string) {
    const row = await this.prisma.invoiceDiscounting.findFirst({ where: { id, companyId }, include: withInvoices });
    if (!row) throw new NotFoundException('Invoice discounting not found');
    return view(row, await this.today(companyId));
  }

  /** The shop's invoices that can be pledged: open, in the base currency, with something outstanding, not pledged elsewhere. */
  async openInvoices(user: RequestUser, companyId: string, shopId: string) {
    assertShopScope(user, shopId);
    const base = await baseCurrencyFor(this.prisma, companyId);
    const rows = await this.prisma.invoiceHeader.findMany({
      where: { shopId, shop: { companyId }, kind: InvoiceKind.INVOICE, status: { in: OPEN }, ...baseCurrencyInvoiceWhere(base), discountings: { none: { liveInvoiceId: { not: null } } } },
      select: invoiceFields,
      orderBy: [{ dueDate: 'asc' }, { invoiceNumber: 'asc' }],
      take: 500,
    });
    return rows.map(invoiceView).filter((i) => Number(i.outstanding) > 0);
  }

  async create(user: RequestUser, companyId: string, dto: SaveInvoiceDiscountingDto) {
    return this.write(async (tx) => {
      await assertBooksSetUp(tx, companyId);
      const checked = await this.check(tx, user, companyId, dto, null);
      const discountingNumber = await this.numbers.nextConfiguredNumber(tx, { shopId: dto.shopId, docType: 'INVD', date: new Date() });
      const created = await tx.invoiceDiscounting.create({
        data: { companyId, discountingNumber, ...checked.fields, status: DRAFT, createdById: user.id, invoices: { create: checked.invoiceRows(companyId) } },
        include: withInvoices,
      });
      await this.audit.logTenant(
        user,
        { action: AuditAction.CREATE, entityType: 'INVOICE_DISCOUNTING', entityId: created.id, newValues: { discountingNumber, financier: created.financier, invoices: dto.invoiceIds.length, loanAmount: created.loanAmount.toFixed(2) } },
        tx,
      );
      return view(created, await this.today(companyId));
    });
  }

  /** Changes a draft (the whole of it is sent). */
  async update(user: RequestUser, companyId: string, id: string, dto: SaveInvoiceDiscountingDto) {
    return this.write(async (tx) => {
      const current = await this.load(tx, companyId, id, user);
      if (current.status !== DRAFT) throw new ConflictException('Only a draft can be changed');
      const checked = await this.check(tx, user, companyId, dto, id);
      await tx.invoiceDiscountingInvoice.deleteMany({ where: { discountingId: id } });
      const updated = await tx.invoiceDiscounting.update({ where: { id }, data: { ...checked.fields, updatedById: user.id, invoices: { create: checked.invoiceRows(companyId) } }, include: withInvoices });
      await this.audit.logTenant(user, { action: AuditAction.UPDATE, entityType: 'INVOICE_DISCOUNTING', entityId: id, newValues: { invoices: dto.invoiceIds.length, loanAmount: updated.loanAmount.toFixed(2) } }, tx);
      return view(updated, await this.today(companyId));
    });
  }

  /** Deletes a draft (nothing was posted). */
  async remove(user: RequestUser, companyId: string, id: string) {
    return this.write(async (tx) => {
      const current = await this.load(tx, companyId, id, user);
      if (current.status !== DRAFT) throw new ConflictException('Only a draft can be deleted; cancel it instead');
      await tx.invoiceDiscounting.delete({ where: { id } });
      await this.audit.logTenant(user, { action: AuditAction.DELETE, entityType: 'INVOICE_DISCOUNTING', entityId: id, oldValues: { discountingNumber: current.discountingNumber } }, tx);
      return { deleted: true };
    });
  }

  /**
   * The advance received: the invoices are checked again (each still open, what they owe now), and the voucher is
   * posted on the discount date.
   */
  async disburse(user: RequestUser, companyId: string, id: string) {
    return this.write(async (tx) => {
      const current = await this.load(tx, companyId, id, user);
      if (current.status !== DRAFT) throw new ConflictException(`A discounting that is ${current.status.toLowerCase()} cannot be disbursed`);
      await assertBooksActive(tx, companyId);
      if (current.discountDate.getTime() > (await this.today(companyId)).getTime()) throw new BadRequestException('The advance is disbursed on the day it is received: today or earlier');

      // What the invoices owe now: each must still be open.
      let invoiceTotal = new Prisma.Decimal(0);
      for (const line of current.invoices) {
        const owed = invoiceOpenBalance(line.invoice);
        if (!OPEN.includes(line.invoice.status as (typeof OPEN)[number]) || owed.lte(0)) {
          throw new ConflictException(`Invoice ${line.invoice.invoiceNumber} is ${owed.lte(0) ? 'paid up' : line.invoice.status.toLowerCase()}: take it out of the discounting first`);
        }
        if (!owed.equals(line.outstanding)) await tx.invoiceDiscountingInvoice.update({ where: { id: line.id }, data: { outstanding: owed } });
        invoiceTotal = invoiceTotal.add(owed);
      }
      const problem = termsProblem({ invoiceTotal, loanAmount: current.loanAmount, charges: current.charges, discountDate: current.discountDate, dueDate: current.dueDate });
      if (problem) throw new BadRequestException(`${problem}. Change the draft first`);

      const voucherId = await this.post(tx, user, companyId, current, 'DISBURSE', current.discountDate, disbursementLines({ invoiceTotal, loanAmount: current.loanAmount, charges: current.charges }), {
        BANK: current.bankAccountId,
        LOAN: current.loanAccountId,
        CHARGES: current.chargesAccountId,
      });
      await this.move(tx, id, DRAFT, { status: DISBURSED, invoiceTotal, disbursementVoucherId: voucherId, disbursedAt: new Date(), updatedById: user.id });
      await this.audit.logTenant(user, { action: AuditAction.UPDATE, entityType: 'INVOICE_DISCOUNTING', entityId: id, newValues: { status: DISBURSED, loanAmount: current.loanAmount.toFixed(2), charges: current.charges.toFixed(2) } }, tx);
      return view(await this.load(tx, companyId, id), await this.today(companyId));
    });
  }

  /** The advance repaid, with any further interest: posted on the day it was repaid. The invoices are free again. */
  async settle(user: RequestUser, companyId: string, id: string, dto: SettleInvoiceDiscountingDto) {
    const settledDate = dateOnly(dto.settledDate);
    return this.write(async (tx) => {
      const current = await this.load(tx, companyId, id, user);
      if (current.status !== DISBURSED) throw new ConflictException(`A discounting that is ${current.status.toLowerCase()} cannot be settled`);
      if (settledDate.getTime() < current.discountDate.getTime()) throw new BadRequestException('The advance cannot be repaid before it was received');
      if (settledDate.getTime() > (await this.today(companyId)).getTime()) throw new BadRequestException('The repayment cannot be dated after today');
      const interest = new Prisma.Decimal(dto.interest ?? 0);
      const accounts = await this.accounts(tx, companyId, [dto.accountId, dto.interestAccountId]);
      assertBank(accounts.get(dto.accountId), 'The advance is repaid from a bank account');
      const interestAccountId = interest.gt(0) ? (dto.interestAccountId ?? (await this.defaultCharges(tx, companyId))) : null;
      if (interestAccountId) assertExpense(accounts.get(interestAccountId) ?? (await this.accounts(tx, companyId, [interestAccountId])).get(interestAccountId), 'The interest goes to an expense account');

      const voucherId = await this.post(tx, user, companyId, current, 'SETTLE', settledDate, settlementLines({ loanAmount: current.loanAmount, interest }), {
        BANK: dto.accountId,
        LOAN: current.loanAccountId,
        INTEREST: interestAccountId,
      });
      await this.move(tx, id, DISBURSED, {
        status: SETTLED,
        settledDate,
        settlementAccountId: dto.accountId,
        interest: interest.gt(0) ? interest : null,
        interestAccountId,
        settlementVoucherId: voucherId,
        updatedById: user.id,
      });
      await tx.invoiceDiscountingInvoice.updateMany({ where: { discountingId: id }, data: { liveInvoiceId: null } });
      await this.audit.logTenant(user, { action: AuditAction.UPDATE, entityType: 'INVOICE_DISCOUNTING', entityId: id, newValues: { status: SETTLED, settledDate: iso(settledDate), interest: interest.toFixed(2) } }, tx);
      return view(await this.load(tx, companyId, id), await this.today(companyId));
    });
  }

  /** A draft is cancelled as it is; a disbursed one reverses its disbursement today. The invoices are free again. */
  async cancel(user: RequestUser, companyId: string, id: string, reason: string) {
    return this.write(async (tx) => {
      const current = await this.load(tx, companyId, id, user);
      if (current.status !== DRAFT && current.status !== DISBURSED) throw new ConflictException(`A discounting that is ${current.status.toLowerCase()} cannot be cancelled`);
      if (current.status === DISBURSED && current.disbursementVoucherId) {
        await this.ledger.reverse(tx, { companyId, voucherId: current.disbursementVoucherId, postingDate: await this.today(companyId), description: `${current.discountingNumber} cancelled: ${reason.trim()}`.slice(0, 500), createdById: user.id });
      }
      await this.move(tx, id, current.status, { status: CANCELLED, cancelledAt: new Date(), cancelReason: reason.trim(), updatedById: user.id });
      await tx.invoiceDiscountingInvoice.updateMany({ where: { discountingId: id }, data: { liveInvoiceId: null } });
      await this.audit.logTenant(user, { action: AuditAction.UPDATE, entityType: 'INVOICE_DISCOUNTING', entityId: id, oldValues: { status: current.status }, newValues: { status: CANCELLED, reason: reason.trim() } }, tx);
      return view(await this.load(tx, companyId, id), await this.today(companyId));
    });
  }

  async today(companyId: string): Promise<Date> {
    const regional = await this.prisma.tenantRegionalSettings.findUnique({ where: { companyId }, select: { timeZone: true } });
    return businessDate(new Date(), isValidTimeZone(regional?.timeZone) ? regional!.timeZone : DEFAULT_TIME_ZONE);
  }

  // ---------------------------------------------------------------------------------------------------------------

  private async write<T>(work: (tx: Prisma.TransactionClient) => Promise<T>): Promise<T> {
    try {
      return await this.prisma.$transaction(work, TX);
    } catch (error) {
      // Two discountings racing for one invoice: its live key is unique.
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') throw new ConflictException('An invoice was pledged in another discounting meanwhile; refresh');
      throw toLedgerHttpError(error);
    }
  }

  private async load(tx: Prisma.TransactionClient, companyId: string, id: string, user?: RequestUser) {
    const row = await tx.invoiceDiscounting.findFirst({ where: { id, companyId }, include: withInvoices });
    if (!row) throw new NotFoundException('Invoice discounting not found');
    if (user) assertShopScope(user, row.shopId);
    return row;
  }

  /** Moves the status on, guarded on the status just read, so two people cannot both disburse or settle it. */
  private async move(tx: Prisma.TransactionClient, id: string, from: InvoiceDiscountingStatus, data: Prisma.InvoiceDiscountingUncheckedUpdateManyInput) {
    const moved = await tx.invoiceDiscounting.updateMany({ where: { id, status: from }, data });
    if (moved.count !== 1) throw new ConflictException('The discounting changed meanwhile; refresh and retry');
  }

  private async post(
    tx: Prisma.TransactionClient,
    user: RequestUser,
    companyId: string,
    row: DiscountingRow,
    event: 'DISBURSE' | 'SETTLE',
    postingDate: Date,
    lines: DiscountingLine[],
    accountOf: Partial<Record<DiscountingLine['account'], string | null>>,
  ): Promise<string> {
    const { voucher } = await this.ledger.post(tx, {
      companyId,
      voucherType: GlVoucherType.SYSTEM,
      sourceType: SOURCE,
      sourceId: row.id,
      sourceEvent: event,
      postingDate,
      reference: row.reference ? `${row.discountingNumber} (${row.reference})` : row.discountingNumber,
      description: `${row.discountingNumber}: ${event === 'DISBURSE' ? 'advance from' : 'repaid to'} ${row.financier}`.slice(0, 500),
      lines: lines.map((line) => ({
        accountId: accountOf[line.account]!,
        debit: line.amount.gt(0) ? line.amount : undefined,
        credit: line.amount.lt(0) ? line.amount.neg() : undefined,
        // Expense lines are the shop's; bank and loan lines are the company's.
        shopId: line.account === 'CHARGES' || line.account === 'INTEREST' ? row.shopId : null,
      })),
      createdById: user.id,
    });
    return voucher.id;
  }

  /** The invoices (the shop's, open, in the base currency, with something outstanding) and the accounts. */
  private async check(tx: Prisma.TransactionClient, user: RequestUser, companyId: string, dto: SaveInvoiceDiscountingDto, discountingId: string | null) {
    assertShopScope(user, dto.shopId);
    const shop = await tx.shop.findFirst({ where: { id: dto.shopId, companyId }, select: { id: true } });
    if (!shop) throw new BadRequestException('Shop not found');
    const base = await baseCurrencyFor(tx, companyId);
    const invoices = await tx.invoiceHeader.findMany({
      where: { id: { in: dto.invoiceIds }, shopId: dto.shopId, shop: { companyId }, kind: InvoiceKind.INVOICE, ...baseCurrencyInvoiceWhere(base) },
      select: { ...invoiceFields, discountings: { where: { liveInvoiceId: { not: null }, ...(discountingId ? { discountingId: { not: discountingId } } : {}) }, select: { discounting: { select: { discountingNumber: true } } } } },
    });
    if (invoices.length !== dto.invoiceIds.length) throw new BadRequestException("Every invoice must be one of the shop's sales invoices in the base currency");
    let invoiceTotal = new Prisma.Decimal(0);
    const outstanding = new Map<string, Prisma.Decimal>();
    for (const invoice of invoices) {
      const pledged = invoice.discountings[0];
      if (pledged) throw new ConflictException(`Invoice ${invoice.invoiceNumber} is pledged in ${pledged.discounting.discountingNumber} already`);
      const owed = invoiceOpenBalance(invoice);
      if (!OPEN.includes(invoice.status as (typeof OPEN)[number]) || owed.lte(0)) throw new BadRequestException(`Invoice ${invoice.invoiceNumber} has nothing outstanding`);
      outstanding.set(invoice.id, owed);
      invoiceTotal = invoiceTotal.add(owed);
    }

    const discountDate = dateOnly(dto.discountDate);
    const dueDate = dateOnly(dto.dueDate);
    const charges = new Prisma.Decimal(dto.charges ?? 0);
    const problem = termsProblem({ invoiceTotal, loanAmount: dto.loanAmount, charges, discountDate, dueDate });
    if (problem) throw new BadRequestException(problem);

    const chargesAccountId = charges.gt(0) ? (dto.chargesAccountId ?? (await this.defaultCharges(tx, companyId))) : (dto.chargesAccountId ?? null);
    const accounts = await this.accounts(tx, companyId, [dto.bankAccountId, dto.loanAccountId, chargesAccountId]);
    assertBank(accounts.get(dto.bankAccountId), 'The advance comes into a bank account');
    const loan = accounts.get(dto.loanAccountId);
    if (!loan || loan.isGroup || !loan.isActive || loan.rootType !== GlRootType.LIABILITY || loan.accountType === GlAccountType.PAYABLE || loan.accountType === GlAccountType.TAX) {
      throw new BadRequestException('The advance is owed on a loan (liability) account');
    }
    if (chargesAccountId) assertExpense(accounts.get(chargesAccountId), 'The charges go to an expense account');

    return {
      fields: {
        shopId: dto.shopId,
        financier: dto.financier.trim(),
        reference: dto.reference?.trim() || null,
        discountDate,
        dueDate,
        invoiceTotal,
        loanAmount: new Prisma.Decimal(dto.loanAmount),
        charges,
        bankAccountId: dto.bankAccountId,
        loanAccountId: dto.loanAccountId,
        chargesAccountId,
        remarks: dto.remarks?.trim() || null,
      },
      invoiceRows: (company: string) => dto.invoiceIds.map((invoiceId) => ({ companyId: company, invoiceId, outstanding: outstanding.get(invoiceId)!, liveInvoiceId: invoiceId })),
    };
  }

  private async accounts(tx: Prisma.TransactionClient, companyId: string, ids: (string | null | undefined)[]): Promise<Map<string, Account>> {
    const wanted = ids.filter((id): id is string => Boolean(id));
    const rows = await tx.glAccount.findMany({ where: { companyId, id: { in: wanted } }, select: { id: true, code: true, name: true, rootType: true, accountType: true, isGroup: true, isActive: true } });
    return new Map(rows.map((a) => [a.id, a]));
  }

  private async defaultCharges(tx: Prisma.TransactionClient, companyId: string): Promise<string> {
    const account = await tx.glAccount.findFirst({ where: { companyId, templateKey: 'bank_charges' }, select: { id: true } });
    if (!account) throw new BadRequestException('Choose the expense account for the charges');
    return account.id;
  }
}

function assertBank(account: Account | undefined, message: string) {
  if (!account || account.isGroup || !account.isActive || account.accountType !== GlAccountType.BANK) throw new BadRequestException(message);
}

function assertExpense(account: Account | undefined, message: string) {
  if (!account || account.isGroup || !account.isActive || account.rootType !== GlRootType.EXPENSE) throw new BadRequestException(message);
}

function invoiceView(invoice: InvoiceRow) {
  return {
    id: invoice.id,
    invoiceNumber: invoice.invoiceNumber,
    invoiceDate: iso(invoice.invoiceDate),
    dueDate: invoice.dueDate ? iso(invoice.dueDate) : null,
    status: invoice.status,
    customer: { id: invoice.customer.id, name: invoice.customer.customerName },
    total: invoice.totalValue.toFixed(2),
    outstanding: invoiceOpenBalance(invoice).toFixed(2),
  };
}

const accountView = (a: { id: string; code: string; name: string } | null) => (a ? { id: a.id, code: a.code, name: a.name } : null);

function view(row: DiscountingRow, today: Date) {
  const figures = discountingFigures(row);
  const live = row.status === DRAFT || row.status === DISBURSED;
  const cover = coverage(
    row.invoices.map((line) => ({ pledged: line.outstanding, outstanding: invoiceOpenBalance(line.invoice), dueDate: line.invoice.dueDate })),
    row.loanAmount,
    today,
  );
  return {
    id: row.id,
    discountingNumber: row.discountingNumber,
    shop: { id: row.shop.id, name: row.shop.shopName },
    financier: row.financier,
    reference: row.reference,
    status: row.status,
    discountDate: iso(row.discountDate),
    dueDate: iso(row.dueDate),
    invoiceTotal: figures.invoiceTotal.toFixed(2),
    loanAmount: figures.loanAmount.toFixed(2),
    charges: figures.charges.toFixed(2),
    /** What reaches the bank: the advance less the charges. */
    net: figures.net.toFixed(2),
    advancePercent: figures.advancePercent,
    bankAccount: accountView(row.bankAccount),
    loanAccount: accountView(row.loanAccount),
    chargesAccount: accountView(row.chargesAccount),
    settledDate: row.settledDate ? iso(row.settledDate) : null,
    settlementAccount: accountView(row.settlementAccount),
    interest: row.interest ? row.interest.toFixed(2) : null,
    interestAccount: accountView(row.interestAccount),
    remarks: row.remarks,
    cancelledAt: row.cancelledAt,
    cancelReason: row.cancelReason,
    /** Disbursed and not repaid by its due date. */
    overdue: row.status === DISBURSED && row.dueDate.getTime() < today.getTime(),
    /** While live: what the customers have paid since pledging, still owe, and owe past due. */
    coverage: live ? { collected: cover.collected.toFixed(2), open: cover.open.toFixed(2), overdue: cover.overdue.toFixed(2), paidUp: cover.paidUp, covered: cover.covered } : null,
    invoices: row.invoices.map((line) => ({ ...invoiceView(line.invoice), pledged: line.outstanding.toFixed(2) })),
  };
}
