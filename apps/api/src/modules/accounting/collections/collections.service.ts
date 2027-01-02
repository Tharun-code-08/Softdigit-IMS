import { BadRequestException, ConflictException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { AuditAction, DocumentEmailTrigger, InvoiceStatus, Prisma } from '@prisma/client';
import { MailService } from '../../../common/mail/mail.service';
import { paymentRequestEmail, statementEmail } from '../../../common/mail/transactional-email.templates';
import { renderHtmlToPdfBuffer } from '../../../common/pdf/html-to-pdf.service';
import { buildStatementPdfViewModel, buildSupplierStatementPdfViewModel, renderStatementHtml, statementPdfFilename, type StatementForPdf } from '../../../common/pdf/builders/statement.builder';
import type { RequestUser } from '../../../common/types/request-user';
import { stoppedInCrm } from '../../../common/contact/crm-stops';
import { invoiceOpenBalance } from '../../../common/utils/invoice-balance';
import { recordChanged } from '../../../common/utils/record-version';
import { assertShopScope } from '../../../common/utils/shop-scope';
import { businessDate, DEFAULT_TIME_ZONE, isValidTimeZone } from '../../../common/utils/business-date';
import { PrismaService } from '../../../prisma/prisma.service';
import { AuditService } from '../../audit/audit.service';
import { BusinessMailService } from '../../business-mail/business-mail.service';
import { StatementsService } from '../../statements/statements.service';
import { DocumentEmailService } from '../../document-email/document-email.service';
import { documentRecipient, sendExtras, type DocumentSendOptions } from '../../document-email/document-email.compose';
import { EmailNotificationsService } from '../../email-notifications/email-notifications.service';
import { partyStatementDefaults } from '../../email-notifications/email-notifications.outbound';
import { holdSave, rememberSave, replayOr, savedId, saveSlot, type SaveSlot } from '../../../common/utils/saves';

const MAX_RUN_CUSTOMERS = 500;
const money = (n: Prisma.Decimal.Value) => new Prisma.Decimal(n).toNumber().toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const iso = (d: Date) => d.toISOString().slice(0, 10);

type PaymentRequestInput = { invoiceId: string; amount?: number; message?: string; recipient?: string };
/** What a person was shown before they said yes: the whole amount open on the bill, the address, and the last request for that bill. */
export type RequestAsSeen = { open: Prisma.Decimal.Value; recipient: string; lastRequestId: string | null };

/**
 * Getting paid: customer statements (one, or a run for every customer, each
 * emailed with its PDF) and payment requests (an email asking a customer to pay
 * an invoice, counted as paid once the invoice is).
 */
@Injectable()
export class CollectionsService {
  private readonly logger = new Logger(CollectionsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly statements: StatementsService,
    private readonly mail: MailService,
    private readonly businessMail: BusinessMailService,
    private readonly documentEmail: DocumentEmailService,
    private readonly emailNotifications: EmailNotificationsService,
  ) {}

  // ---------------------------------------------------------------- statements

  /** One customer's statement PDF for a period (default: this month to date). */
  async statementPdf(user: RequestUser, companyId: string, customerId: string, from?: string, to?: string) {
    const period = await this.period(companyId, from, to);
    const { pdf } = await this.renderStatement(user, customerId, period);
    return pdf;
  }

  /**
   * One supplier's statement PDF for a period (default: this month to date), mobile roadmap A13:
   * every bill, payment, return and TDS deduction with a running balance of what is owed to them.
   * Same template as a customer's; the supplier's statement data comes from the statements service.
   */
  async supplierStatementPdf(user: RequestUser, companyId: string, supplierId: string, from?: string, to?: string) {
    const period = await this.period(companyId, from, to);
    const supplier = await this.prisma.supplier.findFirst({
      where: { id: supplierId, companyId },
      select: { id: true, supplierCode: true, supplierName: true, contactPerson: true, street: true, city: true, state: true, postalCode: true, country: true, phone: true, email: true, taxId: true, vatNumber: true },
    });
    if (!supplier) throw new NotFoundException('Supplier not found');
    const shopId = user.shopId;
    if (!shopId) throw new BadRequestException('Choose a shop to print a supplier statement');
    const raw = await this.statements.supplier(user, supplierId, { shopId, from: iso(period.from), to: iso(period.to) });
    const statement: StatementForPdf = {
      party: { customerName: supplier.supplierName, customerCode: supplier.supplierCode },
      period,
      openingBalance: Number(raw.openingBalance),
      closingBalance: Number(raw.closingBalance),
      entries: raw.entries.map((e) => ({ date: e.date, type: e.type, reference: e.reference, description: e.description, debit: e.debit, credit: e.credit, balance: e.balance })),
    };
    const viewModel = await buildSupplierStatementPdfViewModel(this.prisma, shopId, statement, supplier);
    return { buffer: await renderHtmlToPdfBuffer(renderStatementHtml(viewModel)), filename: statementPdfFilename(supplier.supplierCode, period.to) };
  }

  /** Emails one customer their statement for a period (default: this month to date), with its PDF. */
  async sendCustomerStatement(user: RequestUser, companyId: string, customerId: string, dto: { from?: string; to?: string }, options?: DocumentSendOptions) {
    const period = await this.period(companyId, dto.from, dto.to);
    const rendered = await this.renderStatement(user, customerId, period);
    const { customer, statement } = rendered;
    const company = await this.prisma.company.findUnique({ where: { id: companyId }, select: { companyName: true } });
    const companyName = company?.companyName ?? 'Company';
    const defaults = partyStatementDefaults({
      side: 'customer',
      partyName: customer.customerName,
      period: `${iso(period.from)} to ${iso(period.to)}`,
      openingBalance: money(statement.openingBalance),
      closingBalance: money(statement.closingBalance),
      companyName,
    });
    return this.sendStatement(user, {
      options,
      companyId,
      companyName,
      shopId: customer.shopId,
      entityType: 'customer-statement',
      entityId: customer.id,
      documentNumber: `${customer.customerCode} ${iso(period.to)}`,
      templateId: 'customer_statement',
      recipient: customer.email?.trim() || null,
      partyLabel: customer.customerName,
      party: { customerId: customer.id },
      defaults,
      pdf: async () => rendered.pdf,
    });
  }

  /** Emails one supplier the statement of what is owed to them for a period, with its PDF. */
  async sendSupplierStatement(user: RequestUser, companyId: string, supplierId: string, dto: { from?: string; to?: string }, options?: DocumentSendOptions) {
    const period = await this.period(companyId, dto.from, dto.to);
    const supplier = await this.prisma.supplier.findFirst({ where: { id: supplierId, companyId }, select: { id: true, supplierName: true, supplierCode: true, email: true } });
    if (!supplier) throw new NotFoundException('Supplier not found');
    const shopId = user.shopId;
    if (!shopId) throw new BadRequestException('Choose a shop to email a supplier statement');
    const raw = await this.statements.supplier(user, supplierId, { shopId, from: iso(period.from), to: iso(period.to) });
    const company = await this.prisma.company.findUnique({ where: { id: companyId }, select: { companyName: true } });
    const companyName = company?.companyName ?? 'Company';
    const defaults = partyStatementDefaults({
      side: 'supplier',
      partyName: supplier.supplierName,
      period: `${iso(period.from)} to ${iso(period.to)}`,
      openingBalance: money(Number(raw.openingBalance)),
      closingBalance: money(Number(raw.closingBalance)),
      companyName,
    });
    return this.sendStatement(user, {
      options,
      companyId,
      companyName,
      shopId,
      entityType: 'supplier-statement',
      entityId: supplier.id,
      documentNumber: `${supplier.supplierCode} ${iso(period.to)}`,
      templateId: 'supplier_statement',
      recipient: supplier.email?.trim() || null,
      partyLabel: supplier.supplierName,
      party: { supplierId: supplier.id },
      defaults,
      pdf: () => this.supplierStatementPdf(user, companyId, supplierId, dto.from, dto.to),
    });
  }

  private async sendStatement(
    user: RequestUser,
    args: {
      options?: DocumentSendOptions;
      companyId: string;
      companyName: string;
      shopId: string;
      entityType: string;
      entityId: string;
      documentNumber: string;
      templateId: 'customer_statement' | 'supplier_statement';
      recipient: string | null;
      partyLabel: string;
      party: { customerId?: string; supplierId?: string };
      defaults: ReturnType<typeof partyStatementDefaults>;
      pdf: () => Promise<{ buffer: Buffer; filename: string }>;
    },
  ) {
    const recipient = documentRecipient(args.recipient, args.options, `${args.partyLabel} has no email address. Add one on their record.`);
    const prepared = await this.emailNotifications.prepareTemplateForShop(
      args.shopId,
      args.templateId,
      { subject: args.defaults.subject, text: args.defaults.text, html: args.defaults.html },
      args.defaults.context,
    );
    if (!prepared.enabled) throw new BadRequestException('Statement email notifications are disabled in settings.');
    return this.documentEmail.sendRenderedDocument(user, {
      ...sendExtras(args.options, args.party),
      entityType: args.entityType,
      entityId: args.entityId,
      documentNumber: args.documentNumber,
      templateId: args.templateId,
      companyId: args.companyId,
      shopId: args.shopId,
      recipient,
      prepared,
      fromName: args.companyName,
      trigger: args.options?.resend ? DocumentEmailTrigger.RESEND : DocumentEmailTrigger.MANUAL,
      pdf: args.pdf,
    });
  }

  /**
   * Statements for every customer with something to report (a balance, or
   * entries in the period), each emailed with its PDF to the customer's email.
   * Customers with no email, or nothing to report, are skipped; each outcome is kept.
   */
  async runStatements(user: RequestUser, companyId: string, dto: { from?: string; to?: string; shopId?: string; includeZero?: boolean }) {
    const period = await this.period(companyId, dto.from, dto.to);
    if (dto.shopId) assertShopScope(user, dto.shopId);
    const customers = await this.prisma.customer.findMany({
      where: { shop: { companyId }, shopId: dto.shopId, invoices: { some: { status: { not: InvoiceStatus.VOID } } } },
      select: { id: true },
      orderBy: { customerName: 'asc' },
      take: MAX_RUN_CUSTOMERS + 1,
    });
    if (customers.length > MAX_RUN_CUSTOMERS) throw new BadRequestException(`A run covers at most ${MAX_RUN_CUSTOMERS} customers; choose a shop`);
    const company = await this.prisma.company.findUnique({ where: { id: companyId }, select: { companyName: true } });

    const items: Prisma.StatementRunItemCreateManyRunInput[] = [];
    for (const { id } of customers) {
      try {
        const { statement, pdf, customer } = await this.renderStatement(user, id, period);
        const nothing = Math.abs(statement.closingBalance) < 0.005 && statement.entries.length === 0;
        const base = { companyId, customerId: id, closingBalance: new Prisma.Decimal(statement.closingBalance.toFixed(2)) };
        if (nothing && !dto.includeZero) {
          items.push({ ...base, status: 'SKIPPED', detail: 'Nothing to report' });
          continue;
        }
        const to = customer.email?.trim();
        if (!to) {
          items.push({ ...base, status: 'SKIPPED', detail: 'No email address' });
          continue;
        }
        const email = statementEmail({
          customerName: customer.customerName,
          periodFrom: iso(period.from),
          periodTo: iso(period.to),
          closingBalance: money(Math.abs(statement.closingBalance)),
          inFavourOfCustomer: statement.closingBalance < 0,
          companyName: company?.companyName ?? '',
        });
        const outcome = await this.businessMail.deliver({
          companyId,
          sentById: user.id,
          entityType: 'statement',
          entityId: id,
          documentNumber: `${iso(period.from)} to ${iso(period.to)}`,
          templateId: 'customer_statement',
          trigger: DocumentEmailTrigger.MANUAL,
          message: { to, ...email, fromName: company?.companyName, attachments: [{ filename: pdf.filename, content: pdf.buffer, contentType: 'application/pdf' }] },
        });
        if (!outcome.sent && !outcome.queued) {
          items.push({ ...base, recipient: to, status: 'FAILED', detail: (outcome.error ?? 'The email could not be sent').slice(0, 300) });
          continue;
        }
        items.push({ ...base, recipient: to, status: 'SENT' });
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        this.logger.warn(`Statement for customer ${id} failed: ${message}`);
        items.push({ companyId, customerId: id, closingBalance: new Prisma.Decimal(0), status: 'FAILED', detail: message.slice(0, 300) });
      }
    }

    const count = (status: string) => items.filter((i) => i.status === status).length;
    const run = await this.prisma.statementRun.create({
      data: {
        companyId,
        periodFrom: period.from,
        periodTo: period.to,
        sent: count('SENT'),
        skipped: count('SKIPPED'),
        failed: count('FAILED'),
        createdById: user.id,
        items: { createMany: { data: items } },
      },
    });
    await this.audit.logTenant(user, { action: AuditAction.CREATE, entityType: 'STATEMENT_RUN', entityId: run.id, newValues: { from: iso(period.from), to: iso(period.to), sent: run.sent, skipped: run.skipped, failed: run.failed } });
    return this.getRun(companyId, run.id);
  }

  listRuns(companyId: string) {
    return this.prisma.statementRun.findMany({ where: { companyId }, orderBy: { createdAt: 'desc' }, take: 50 });
  }

  async getRun(companyId: string, id: string) {
    const run = await this.prisma.statementRun.findFirst({ where: { id, companyId }, include: { items: true } });
    if (!run) throw new NotFoundException('Statement run not found');
    const names = new Map(
      (await this.prisma.customer.findMany({ where: { id: { in: run.items.map((i) => i.customerId) } }, select: { id: true, customerName: true } })).map((c) => [c.id, c.customerName]),
    );
    return {
      ...run,
      items: run.items
        .map((i) => ({ ...i, closingBalance: i.closingBalance.toFixed(2), customerName: names.get(i.customerId) ?? 'Unknown' }))
        .sort((a, b) => a.customerName.localeCompare(b.customerName)),
    };
  }

  // ---------------------------------------------------------------- payment requests

  /**
   * Email a customer asking them to pay an invoice (its open balance, or part of it). With `seen`, only as it was shown: another
   * open balance, another address or a request made since is refused with RECORD_CHANGED, and nothing is sent.
   */
  async requestPayment(user: RequestUser, companyId: string, dto: PaymentRequestInput, idempotencyKey?: string, seen?: RequestAsSeen) {
    // With a key, a send again gives back the request the first one made: the customer is mailed once.
    const slot = saveSlot('payment-request', user, idempotencyKey);
    return replayOr(() => this.requestMadeBefore(companyId, slot), () => this.sendPaymentRequest(user, companyId, dto, slot, seen));
  }

  /** Why an address gets no request for payment, in words for the shop; null when it may get one. */
  async mayNotAsk(companyId: string, customer: { id: string; name: string }, address: string): Promise<string | null> {
    const email = address.trim().toLowerCase();
    const [blocked, optedOut, stopped] = await Promise.all([
      this.businessMail.suppressedAmong(companyId, [email]),
      this.prisma.customerContactChannel.findFirst({
        where: { companyId, channel: 'EMAIL', consentState: 'OPTED_OUT', OR: [{ customerId: customer.id }, { address: { equals: email, mode: 'insensitive' } }] },
        select: { id: true },
      }),
      // Said to staff in the CRM (common/contact/crm-stops.ts).
      stoppedInCrm(this.prisma, companyId, 'EMAIL', email),
    ]);
    if (optedOut || stopped) return `${customer.name} asked not to get emails.`;
    if (blocked.has(email)) return `${address} no longer receives email from your workspace: an earlier email to it bounced or was reported as spam. Check the address, or remove it from the blocked list in Email Activity.`;
    return null;
  }

  private async requestMadeBefore(companyId: string, slot: SaveSlot | undefined) {
    if (!slot) return null;
    const id = await this.prisma.$transaction((tx) => savedId(tx, slot));
    return id ? ((await this.requests(companyId, { id }))[0] ?? null) : null;
  }

  private async sendPaymentRequest(user: RequestUser, companyId: string, dto: PaymentRequestInput, slot: SaveSlot | undefined, seen: RequestAsSeen | undefined) {
    const invoice = await this.prisma.invoiceHeader.findFirst({
      where: { id: dto.invoiceId, shop: { companyId } },
      include: { customer: { select: { customerName: true, email: true } } },
    });
    if (!invoice) throw new NotFoundException('Invoice not found');
    assertShopScope(user, invoice.shopId);
    if (invoice.status !== InvoiceStatus.ISSUED && invoice.status !== InvoiceStatus.PARTIALLY_PAID) throw new ConflictException(`Invoice ${invoice.invoiceNumber} is ${invoice.status.toLowerCase().replace('_', ' ')}`);
    const open = invoiceOpenBalance(invoice);
    const amount = dto.amount === undefined ? open : new Prisma.Decimal(dto.amount).toDecimalPlaces(2);
    if (amount.lte(0) || amount.gt(open)) throw new BadRequestException(`Ask for more than nothing and at most the ${open.toFixed(2)} open`);
    const recipient = dto.recipient?.trim() || invoice.customer.email?.trim();
    if (!recipient) throw new BadRequestException(`${invoice.customer.customerName} has no email address; give one`);
    // Also when a part is asked for: what was paid meanwhile may be that part.
    if (seen && !open.eq(seen.open)) throw recordChanged(`${money(open)} is open on ${invoice.invoiceNumber} now, and ${money(seen.open)} was shown before. Nothing was sent.`);
    if (seen && recipient.toLowerCase() !== seen.recipient.trim().toLowerCase()) throw recordChanged(`The email address of ${invoice.customer.customerName} was changed meanwhile. Nothing was sent.`);
    if (seen) {
      const last = await this.prisma.paymentRequest.findFirst({ where: { companyId, invoiceId: invoice.id }, orderBy: { sentAt: 'desc' }, select: { id: true } });
      if ((last?.id ?? null) !== seen.lastRequestId) throw recordChanged(`${invoice.customer.customerName} was asked to pay ${invoice.invoiceNumber} meanwhile. Nothing was sent.`);
    }
    const refused = await this.mayNotAsk(companyId, { id: invoice.customerId, name: invoice.customer.customerName }, recipient);
    if (refused) throw new BadRequestException(refused);
    const company = await this.prisma.company.findUnique({ where: { id: companyId }, select: { companyName: true } });
    const message = dto.message?.trim() || null;

    const outcome = await this.businessMail.deliver({
      companyId,
      shopId: invoice.shopId,
      sentById: user.id,
      entityType: 'payment-request',
      entityId: invoice.id,
      documentNumber: invoice.invoiceNumber,
      templateId: 'payment_request',
      trigger: DocumentEmailTrigger.MANUAL,
      // Two sends of one key at once give one mail. One that failed for good does not hold the key: the person may put
      // the address right and send again.
      idempotencyKey: slot ? `payment-request:${invoice.id}:${slot.key}` : undefined,
      resendFailed: true,
      message: {
        to: recipient,
        ...paymentRequestEmail({
          customerName: invoice.customer.customerName,
          invoiceNumber: invoice.invoiceNumber,
          amount: money(amount),
          dueDate: invoice.dueDate ? iso(invoice.dueDate) : null,
          message,
          companyName: company?.companyName ?? '',
        }),
        fromName: company?.companyName,
      },
    });
    // Another send of this key has not said how its mail went: a request recorded now could be one nobody was told of.
    if (outcome.inFlight) throw new ConflictException({ code: 'SAVE_IN_PROGRESS', message: 'This is still being sent. Check again in a moment.' });
    if (!outcome.sent && !outcome.queued) throw new BadRequestException(outcome.error ?? 'The email could not be sent');
    const create = (db: Prisma.TransactionClient) => db.paymentRequest.create({ data: { companyId, invoiceId: invoice.id, amount, recipient, message, createdById: user.id } });
    const { id, isNew } = !slot
      ? { id: (await create(this.prisma)).id, isNew: true }
      : await this.prisma.$transaction(async (tx) => {
          const held = await holdSave(tx, slot);
          if (held) return { id: held, isNew: false };
          const made = await create(tx);
          await rememberSave(tx, slot, made.id);
          return { id: made.id, isNew: true };
        });
    if (isNew) await this.audit.logTenant(user, { action: AuditAction.CREATE, entityType: 'PAYMENT_REQUEST', entityId: id, newValues: { invoiceId: invoice.id, amount: amount.toFixed(2), recipient } });
    return (await this.requests(companyId, { id }))[0];
  }

  /** Payment requests, newest first; a request is PAID once its invoice has nothing open. */
  async requests(companyId: string, filter: { id?: string; invoiceId?: string } = {}) {
    const rows = await this.prisma.paymentRequest.findMany({
      where: { companyId, id: filter.id, invoiceId: filter.invoiceId },
      orderBy: { sentAt: 'desc' },
      take: 200,
      include: { invoice: { select: { invoiceNumber: true, totalValue: true, paidValue: true, creditedValue: true, status: true, customer: { select: { customerName: true } } } } },
    });
    return rows.map(({ invoice, ...r }) => {
      const open = invoiceOpenBalance(invoice);
      return {
        ...r,
        amount: r.amount.toFixed(2),
        status: r.status === 'CANCELLED' ? 'CANCELLED' : open.lte(0) || invoice.status === InvoiceStatus.PAID ? 'PAID' : 'OPEN',
        invoiceNumber: invoice.invoiceNumber,
        customerName: invoice.customer.customerName,
        invoiceOpen: open.toFixed(2),
      };
    });
  }

  async cancelRequest(user: RequestUser, companyId: string, id: string) {
    const moved = await this.prisma.paymentRequest.updateMany({ where: { id, companyId, status: 'OPEN' }, data: { status: 'CANCELLED', cancelledAt: new Date() } });
    if (moved.count !== 1) throw new ConflictException('Only an open payment request can be cancelled');
    await this.audit.logTenant(user, { action: AuditAction.UPDATE, entityType: 'PAYMENT_REQUEST', entityId: id, newValues: { status: 'CANCELLED' } });
    return (await this.requests(companyId, { id }))[0];
  }

  // ---------------------------------------------------------------- internals

  private async renderStatement(user: RequestUser, customerId: string, period: { from: Date; to: Date }) {
    const customer = await this.prisma.customer.findUnique({
      where: { id: customerId },
      select: { id: true, shopId: true, customerCode: true, customerName: true, email: true, phone: true, street: true, city: true, state: true, postalCode: true, country: true, taxId: true },
    });
    if (!customer) throw new NotFoundException('Customer not found');
    const raw = await this.statements.customer(user, customerId, { from: iso(period.from), to: iso(period.to) });
    const statement: StatementForPdf = {
      party: { customerName: customer.customerName, customerCode: customer.customerCode },
      period,
      openingBalance: Number(raw.openingBalance),
      closingBalance: Number(raw.closingBalance),
      entries: raw.entries.map((e) => ({ date: e.date, type: e.type, reference: e.reference, description: e.description, debit: e.debit, credit: e.credit, balance: e.balance })),
    };
    const viewModel = await buildStatementPdfViewModel(this.prisma, customer.shopId, statement, customer);
    return {
      statement,
      customer,
      pdf: { buffer: await renderHtmlToPdfBuffer(renderStatementHtml(viewModel)), filename: statementPdfFilename(customer.customerCode, period.to) },
    };
  }

  /** The statement period: the dates given, or the first of this month to today (company time zone). */
  private async period(companyId: string, from?: string, to?: string): Promise<{ from: Date; to: Date }> {
    const regional = await this.prisma.tenantRegionalSettings.findUnique({ where: { companyId }, select: { timeZone: true } });
    const today = businessDate(new Date(), isValidTimeZone(regional?.timeZone) ? regional!.timeZone : DEFAULT_TIME_ZONE);
    const end = to ? new Date(`${to}T00:00:00.000Z`) : today;
    const start = from ? new Date(`${from}T00:00:00.000Z`) : new Date(Date.UTC(end.getUTCFullYear(), end.getUTCMonth(), 1));
    if (end < start) throw new BadRequestException('The end date is before the start date');
    return { from: start, to: end };
  }
}
