import { assertIdempotentPayload, getIdempotentResult, idempotencyFingerprint, lockIdempotencyKey, setIdempotentResult } from '../../common/utils/idempotency';
import { BadRequestException, ConflictException, Injectable, NotFoundException, Optional } from '@nestjs/common';
import { isPhoneAppRequest } from '../../common/context/phone-app-request';
import { DocumentWhatsAppService } from '../whatsapp-business/document-whatsapp.service';
import { exactUnitRate, toStockLines, type PendingEntry } from '../units/unit-conversion';
import { requireCompanyId } from '../../common/utils/shop-scope';
import { ConfigService } from '@nestjs/config';
import { AuditAction, DocumentEmailTrigger, Prisma, SalesOrderStatus, SalesQuotationStatus } from '@prisma/client';
import { AuditService } from '../audit/audit.service';
import { SalesOrdersService } from '../sales-orders/sales-orders.service';
import { randomBytes } from 'crypto';
import { MailService } from '../../common/mail/mail.service';
import { buildQuotationPortalReviewUrl } from '../../common/mail/portal-url';
import { PrismaService } from '../../prisma/prisma.service';
import type { RequestUser } from '../../common/types/request-user';
import { assertShopScope, shopListWhere } from '../../common/utils/shop-scope';
import { asMoney, roundMoney } from '../../common/utils/money';
import { pageOrWhole, type PageQuery } from '../../common/utils/pagination';
import { searchTerm } from '../../common/utils/list-search';
import { asOf, assertAsOf, recordChanged, unmodifiedSince } from '../../common/utils/record-version';
import { DocumentNumberService } from '../stock/document-number.service';
import { CreateSalesQuotationDto } from './dto/create-sales-quotation.dto';
import { UpdateSalesQuotationDto } from './dto/update-sales-quotation.dto';
import { SubscriptionService } from '../billing/subscription.service';
import { EmailNotificationsService } from '../email-notifications/email-notifications.service';
import { salesQuotationDefaults } from '../email-notifications/email-notifications.outbound';
import { documentRecipient, sendExtras, type DocumentSendOptions } from '../document-email/document-email.compose';
import { DocumentEmailService } from '../document-email/document-email.service';
import type { DocumentEmailSendResult } from '../document-email/document-email.types';
import { baseCurrencyForShop } from '../../common/utils/base-currency';
import { pricingColumns, storedPricing, type LinePricing } from '../pricing/line-pricing';
import { LinePricingService } from '../pricing/line-pricing.service';
import { OutboxService } from '../../common/event-platform/outbox.service';
import { tellCrm, withCrmNews } from './deal-news';

/** A quotation can be changed until it is sent, and again when the customer asks for another price. */
const EDITABLE: SalesQuotationStatus[] = [SalesQuotationStatus.DRAFT, SalesQuotationStatus.USER_REQUESTED];
const QUOTATION_CHANGED = 'This quotation was changed in the meantime. Load it again.';

@Injectable()
export class SalesQuotationsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly numbers: DocumentNumberService,
    private readonly mail: MailService,
    private readonly config: ConfigService,
    private readonly subscriptions: SubscriptionService,
    private readonly emailNotifications: EmailNotificationsService,
    private readonly documentEmail: DocumentEmailService,
    private readonly linePricing: LinePricingService,
    private readonly salesOrders: SalesOrdersService,
    private readonly audit: AuditService,
    /** Customer documents on the workspace's own WhatsApp number; absent in hand-built unit tests. */
    @Optional() private readonly documentWhatsApp?: DocumentWhatsAppService,
    /** Tells the CRM about the quotations of its deals; absent in hand-built unit tests. */
    @Optional() private readonly outbox?: OutboxService,
  ) {}

  /** `pricing`: each line's rate and pricing columns (B2.1c), from LinePricingService. */
  private computeLines(items: CreateSalesQuotationDto['items'], pricing: LinePricing[], entries: (PendingEntry | null)[] = []) {
    let total = new Prisma.Decimal(0);
    const lines = items.map((item, i) => {
      const { unitPrice: priced, ...columns } = pricing[i];
      const quantity = asMoney(item.quantity ?? 0);
      const unitPrice = asMoney(priced ?? item.unitPrice ?? 0);
      const lineValue = roundMoney(quantity.mul(unitPrice));
      total = total.add(lineValue);
      const entry = entries[i];
      return {
        productId: item.productId,
        quantity,
        uom: item.uom ?? 'UNIT',
        unitPrice: roundMoney(unitPrice),
        lineValue,
        ...pricingColumns(columns),
        // B3.1c: what the line was entered as, in another unit of its product.
        ...(entry ? { ...entry, entryRate: entry.entryRate ?? unitPrice.mul(entry.entryFactor).toDecimalPlaces(4) } : {}),
      };
    });
    return { lines, total: roundMoney(total) };
  }

  /** B3.1c: the lines in their stock unit's terms (2 BOX at 600 is 24 at exactly 50). */
  private stockLines(user: RequestUser, items: CreateSalesQuotationDto['items']) {
    return toStockLines(this.prisma, requireCompanyId(user), items);
  }

  private newPortalToken(): string {
    return randomBytes(32).toString('hex');
  }

  private async emailQuotation(
    user: RequestUser,
    row: Awaited<ReturnType<typeof this.get>>,
    options: { portalToken: string; isRevision?: boolean },
    trigger: DocumentEmailTrigger,
    sendOptions?: DocumentSendOptions,
  ): Promise<DocumentEmailSendResult> {
    const customerEmail = documentRecipient(
      row.customer.email,
      sendOptions,
      'Customer has no email address. Add an email on the customer profile before sending.',
    );

    const portalUrl = buildQuotationPortalReviewUrl(this.config, options.portalToken);
    const emailContent = this.mail.buildSalesQuotationEmailContent({
      customerName: row.customer.customerName,
      quoteNumber: row.quoteNumber,
      quoteDate: row.quoteDate,
      validUntil: row.validUntil,
      shopName: row.shop.shopName,
      remarks: row.remarks,
      totalValue: row.totalValue ?? 0,
      items: row.items,
      portalUrl,
      isRevision: options.isRevision ?? false,
    });

    const defaults = salesQuotationDefaults(emailContent);
    const prepared = await this.emailNotifications.prepareTemplateForShop(
      row.shopId,
      'sales_quotation_customer',
      { subject: defaults.subject, text: defaults.text, html: defaults.html },
      defaults.context,
    );
    if (!prepared.enabled) {
      throw new BadRequestException('Sales quotation email notifications are disabled in settings.');
    }

    if (!row.shop.companyId) {
      throw new BadRequestException('Shop is not linked to a company');
    }

    return this.documentEmail.sendSalesQuotationEmail(user, {
      ...sendExtras(sendOptions, { customerId: row.customerId }),
      quoteId: row.id,
      companyId: row.shop.companyId,
      shopId: row.shopId,
      recipient: customerEmail,
      content: emailContent,
      prepared,
      documentNumber: row.quoteNumber,
      trigger,
    });
  }

  /**
   * The customer's number when a quotation can reach them on the shop's WhatsApp. In the phone app a connected
   * number is enough, as the person is sending this one by hand; elsewhere the shop must send quotations there.
   */
  private async whatsAppNumber(quotationId: string): Promise<string | null> {
    return (await this.documentWhatsApp?.deliverableTo('sales-quotation', quotationId, { anyKind: isPhoneAppRequest() })) ?? null;
  }

  /**
   * How a sent quotation reaches the customer: by email when they have an address, and on the
   * shop's WhatsApp (see `whatsAppNumber`). A customer with only a mobile number can be sent a
   * quotation that way; with neither, sending is refused.
   */
  private async whatsAppOnly(row: Awaited<ReturnType<typeof this.get>>): Promise<string | null> {
    if (row.customer.email?.trim()) return null;
    const to = await this.whatsAppNumber(row.id);
    if (!to) {
      throw new BadRequestException(
        'Customer has no email address. Add an email on the customer profile, or send quotations on WhatsApp (Settings → WhatsApp) to a customer with a mobile number.',
      );
    }
    return to;
  }

  private withEmailDelivery<T extends Record<string, unknown>>(
    row: T,
    delivery: DocumentEmailSendResult | null,
    whatsAppTo?: string | null,
  ) {
    return {
      ...row,
      ...(whatsAppTo ? { whatsappDelivery: { to: whatsAppTo } } : {}),
      // Who it went to and how (the workspace's own sender, or the SoftdigitIMS address). The sender's own
      // address is not reported: this used to repeat the recipient as the sender and the reply address.
      emailDelivery: delivery?.sent ? { to: delivery.to, sentVia: delivery.sentVia } : undefined,
    };
  }

  async list(user: RequestUser, query: PageQuery & { customer_id?: string; shop_id?: string; search?: string } = {}) {
    if (query.shop_id) assertShopScope(user, query.shop_id);
    const search = searchTerm(query.search);
    // The newest 500 keep one request bounded; older ones are reached page by page.
    const { paged, args, answer } = pageOrWhole(query, 500);
    const rows = await this.prisma.salesQuotationHeader.findMany({
      where: {
        shop: shopListWhere(user),
        ...(query.shop_id ? { shopId: query.shop_id } : {}),
        ...(query.customer_id ? { customerId: query.customer_id } : {}),
        ...(search
          ? {
              OR: [
                { quoteNumber: { contains: search, mode: 'insensitive' as const } },
                { customer: { customerName: { contains: search, mode: 'insensitive' as const } } },
              ],
            }
          : {}),
      },
      orderBy: paged ? [{ quoteDate: 'desc' }, { createdAt: 'desc' }, { id: 'desc' }] : [{ createdAt: 'desc' }],
      ...args,
      include: {
        customer: {
          select: { id: true, customerCode: true, customerName: true, email: true },
        },
        items: { include: { product: { select: { id: true, productCode: true, description: true } } } },
      },
    });
    return answer(rows);
  }

  async get(user: RequestUser, id: string) {
    const row = await this.prisma.salesQuotationHeader.findUnique({
      where: { id },
      include: {
        customer: true,
        shop: { select: { id: true, shopName: true, shopNumber: true, companyId: true } },
        items: { include: { product: true } },
        salesOrder: { select: { id: true, soNumber: true, status: true } },
      },
    });
    if (!row) throw new NotFoundException('Sales quotation not found');
    assertShopScope(user, row.shopId);
    await this.subscriptions.assertFeatureForShop(row.shopId, 'sales_quotations');
    return row;
  }

  /** A quotation with how it can reach its customer, so a screen offers only what will work. */
  async view(user: RequestUser, id: string) {
    const row = await this.get(user, id);
    const sendBy = row.customer.email?.trim() ? ('email' as const) : (await this.whatsAppNumber(row.id)) ? ('whatsapp' as const) : ('none' as const);
    return { ...row, sendBy };
  }

  /**
   * A quotation as it would be created, without saving it (mobile 3.2, A16): its lines at the server's prices and
   * its total, worked out by the same code as create.
   */
  async preview(user: RequestUser, dto: CreateSalesQuotationDto) {
    const { shopId, lines, total } = await this.workOut(user, dto);
    return this.previewOf(shopId, lines, total);
  }

  /** What a preview answers, of a new quotation and of a changed one. */
  private async previewOf(
    shopId: string,
    lines: { productId: string; quantity: Prisma.Decimal; uom: string; unitPrice: Prisma.Decimal; lineValue: Prisma.Decimal }[],
    total: Prisma.Decimal | null,
  ) {
    const products = await this.prisma.product.findMany({ where: { id: { in: [...new Set(lines.map((l) => l.productId))] } }, select: { id: true, productCode: true, description: true } });
    const productOf = new Map(products.map((p) => [p.id, p]));
    return {
      shopId,
      lines: lines.map((line, index) => ({
        lineNo: index + 1,
        productId: line.productId,
        productCode: productOf.get(line.productId)?.productCode ?? null,
        description: productOf.get(line.productId)?.description ?? null,
        quantity: line.quantity,
        uom: line.uom,
        unitPrice: line.unitPrice,
        lineValue: line.lineValue,
      })),
      totals: { totalValue: total },
    };
  }

  /** The customer and shop checks, and the lines at the server's prices (create and preview). */
  private async workOut(user: RequestUser, dto: CreateSalesQuotationDto) {
    const customer = await this.prisma.customer.findUnique({ where: { id: dto.customerId } });
    if (!customer) throw new NotFoundException('Customer not found');
    const shopId = dto.shopId ?? customer.shopId;
    assertShopScope(user, shopId);
    if (customer.shopId !== shopId) {
      throw new BadRequestException('Customer must belong to the selected shop');
    }
    await this.subscriptions.assertFeatureForShop(shopId, 'sales_quotations');

    const quoteDate = dto.quoteDate ? new Date(dto.quoteDate) : new Date();
    const sent = await this.stockLines(user, dto.items);
    const pricing = await this.linePricing.priceDocumentLines(user, { shopId, customerId: dto.customerId, date: quoteDate }, sent.items);
    const { lines, total } = this.computeLines(sent.items, pricing, sent.entries);
    return { shopId, quoteDate, lines, total };
  }

  async create(user: RequestUser, dto: CreateSalesQuotationDto, crm?: { crmDealId?: string; crmLeadId?: string; salesPersonId?: string | null }) {
    const { shopId, quoteDate, lines, total } = await this.workOut(user, dto);
    const key = dto.idempotencyKey?.trim() || undefined;
    const scope = `sales-quotation:create:company:${requireCompanyId(user)}`;
    const { idempotencyKey: _key, ...payload } = dto;
    const fingerprint = idempotencyFingerprint(crm ? { ...payload, crmDealId: crm.crmDealId, crmLeadId: crm.crmLeadId } : payload);

    return this.prisma.$transaction(async (tx) => {
      // A retry with the same key (the first answer lost on the way) returns the quotation it made.
      await lockIdempotencyKey(tx, key, scope);
      const prior = await getIdempotentResult<{ quotationId: string; fingerprint?: string }>(tx, key, scope);
      assertIdempotentPayload(prior, fingerprint);
      if (prior?.quotationId) {
        const existing = await tx.salesQuotationHeader.findUnique({ where: { id: prior.quotationId }, include: { customer: true, items: { include: { product: true } } } });
        if (existing) {
          assertShopScope(user, existing.shopId);
          return existing;
        }
        throw new ConflictException('This quotation was saved and then deleted. Start a new one.');
      }
      const quoteNumber = await this.numbers.nextConfiguredShopScopedNumber(tx, {
        shopId,
        docType: 'SQT',
        date: quoteDate,
      });

      const created = await tx.salesQuotationHeader.create({
        data: {
          quoteNumber,
          quoteDate,
          validUntil: dto.validUntil ? new Date(dto.validUntil) : null,
          customerId: dto.customerId,
          shopId,
          status: SalesQuotationStatus.DRAFT,
          remarks: dto.remarks ?? null,
          totalValue: total,
          createdById: user.id,
          ...crm,
          items: {
            create: lines.map((line) => ({
              ...line,
              createdById: user.id,
            })),
          },
        },
        include: {
          customer: true,
          items: { include: { product: true } },
        },
      });
      await this.audit.logTenant(
        user,
        {
          action: AuditAction.CREATE,
          entityType: 'SALES_QUOTATION',
          entityId: created.id,
          newValues: { quoteNumber: created.quoteNumber, customerId: created.customerId, totalValue: created.totalValue?.toString() ?? '0', itemCount: lines.length },
        },
        tx,
      );
      await setIdempotentResult(tx, key, { quotationId: created.id, fingerprint }, user.id, scope);
      return created;
    });
  }

  /** A quotation with these changes as it would be saved; without new lines, the ones it has. */
  async previewUpdate(user: RequestUser, id: string, dto: UpdateSalesQuotationDto) {
    const row = await this.get(user, id);
    this.assertEditable(row);
    const computed = await this.workOutUpdate(user, row, dto);
    return computed ? this.previewOf(row.shopId, computed.lines, computed.total) : this.previewOf(row.shopId, row.items, row.totalValue);
  }

  private assertEditable(row: { status: SalesQuotationStatus }) {
    if (!EDITABLE.includes(row.status)) throw new BadRequestException('Only draft or customer-requested quotations can be edited');
  }

  /** The lines and total a changed quotation gets (update and its preview); null when no lines are sent. */
  private async workOutUpdate(user: RequestUser, row: Awaited<ReturnType<SalesQuotationsService['get']>>, dto: UpdateSalesQuotationDto) {
    if (!dto.items?.length) return null;
    const sent = await this.stockLines(user, dto.items);
    // Lines kept as they were keep their suggestion and flags (edits never reprice, B2.1c), matched at their exact rate.
    const pricing = await this.linePricing.priceDocumentLines(
      user,
      { shopId: row.shopId, customerId: row.customerId, date: dto.quoteDate ? new Date(dto.quoteDate) : row.quoteDate },
      sent.items,
      row.items.map((item) => storedPricing({ ...item, unitPrice: exactUnitRate(item) })),
    );
    return this.computeLines(sent.items, pricing, sent.entries);
  }

  /** `ifUnmodifiedSince`: the `updatedAt` the form was opened with; a quotation changed since is refused (RECORD_CHANGED). */
  async update(user: RequestUser, id: string, dto: UpdateSalesQuotationDto, ifUnmodifiedSince?: string) {
    const since = unmodifiedSince(ifUnmodifiedSince);
    const row = await this.get(user, id);
    assertAsOf(row.updatedAt, since, QUOTATION_CHANGED);
    this.assertEditable(row);
    const computed = await this.workOutUpdate(user, row, dto);

    return this.prisma.$transaction(async (tx) => {
      // First of all take the quotation as it was read: one answered or changed meanwhile keeps its lines.
      const claimed = await tx.salesQuotationHeader.updateMany({
        where: { id, status: { in: EDITABLE }, ...asOf(since) },
        data: { updatedById: user.id },
      });
      if (claimed.count === 0) throw recordChanged(QUOTATION_CHANGED);
      if (computed) await tx.salesQuotationItem.deleteMany({ where: { quoteHeaderId: id } });

      const updated = await tx.salesQuotationHeader.update({
        where: { id },
        data: {
          ...(dto.quoteDate ? { quoteDate: new Date(dto.quoteDate) } : {}),
          ...(dto.validUntil !== undefined
            ? { validUntil: dto.validUntil ? new Date(dto.validUntil) : null }
            : {}),
          ...(dto.remarks !== undefined ? { remarks: dto.remarks ?? null } : {}),
          ...(computed ? { totalValue: computed.total } : {}),
          updatedById: user.id,
          ...(computed
            ? {
                items: {
                  create: computed.lines.map((line) => ({
                    ...line,
                    createdById: user.id,
                  })),
                },
              }
            : {}),
        },
        include: {
          customer: true,
          shop: { select: { id: true, shopName: true, shopNumber: true, companyId: true } },
          items: { include: { product: true } },
        },
      });
      const audited = (q: { quoteDate: Date; validUntil: Date | null; remarks: string | null; totalValue: Prisma.Decimal | null }) => ({
        quoteDate: q.quoteDate.toISOString().slice(0, 10),
        validUntil: q.validUntil?.toISOString().slice(0, 10) ?? null,
        remarks: q.remarks,
        totalValue: q.totalValue?.toString() ?? '0',
      });
      await this.audit.logTenant(
        user,
        {
          action: AuditAction.UPDATE,
          entityType: 'SALES_QUOTATION',
          entityId: id,
          oldValues: audited(row),
          newValues: { quoteNumber: updated.quoteNumber, ...audited(updated), ...(computed ? { itemCount: computed.lines.length } : {}) },
        },
        tx,
      );
      return updated;
    });
  }

  async send(user: RequestUser, id: string) {
    const row = await this.get(user, id);
    if (row.status !== SalesQuotationStatus.DRAFT) {
      throw new BadRequestException('Only draft quotations can be sent');
    }

    const portalToken = row.portalToken ?? this.newPortalToken();
    const whatsAppTo = await this.whatsAppOnly(row);
    const delivery = whatsAppTo ? null : await this.emailQuotation(user, row, { portalToken }, DocumentEmailTrigger.MANUAL);
    const byHand = Boolean(whatsAppTo) && isPhoneAppRequest();

    const updated = await withCrmNews(this.prisma, this.outbox, row, async (db) => {
      const data = {
        status: SalesQuotationStatus.SENT,
        portalToken,
        customerRequestedTotal: null,
        customerRequestNote: null,
        customerRespondedAt: null,
        updatedById: user.id,
      };
      const include = {
        customer: true,
        shop: { select: { id: true, shopName: true, shopNumber: true, companyId: true } },
        items: { include: { product: true } },
      } as const;
      if (!byHand) return db.salesQuotationHeader.update({ where: { id }, data, include });
      // A send by hand has no one-per-document guard of its own: only the request that takes it out of draft sends.
      const claimed = await db.salesQuotationHeader.updateMany({ where: { id, status: SalesQuotationStatus.DRAFT }, data });
      if (!claimed.count) throw new BadRequestException('Only draft quotations can be sent');
      return db.salesQuotationHeader.findUniqueOrThrow({ where: { id }, include });
    });

    // The phone app's WhatsApp-only send goes by hand, whether or not the shop sends quotations by itself.
    if (whatsAppTo && isPhoneAppRequest()) {
      const taken = await this.documentWhatsApp!.sendNow(user.id, 'sales-quotation', id).then(
        () => true,
        () => false,
      );
      return this.withEmailDelivery(updated, delivery, taken ? whatsAppTo : null);
    }
    await this.documentWhatsApp?.queueAuto(user.id, 'sales-quotation', id);
    return this.withEmailDelivery(updated, delivery, whatsAppTo);
  }

  async sendEmail(user: RequestUser, id: string, options?: DocumentSendOptions) {
    const row = await this.get(user, id);
    if (row.status === SalesQuotationStatus.DRAFT) {
      if (options?.draft) {
        throw new BadRequestException('Send the quotation to the customer first; the email can be edited when you send it again.');
      }
      return this.send(user, id);
    }

    const portalToken = row.portalToken ?? this.newPortalToken();
    if (!row.portalToken && !options?.draft) {
      await this.prisma.salesQuotationHeader.update({
        where: { id },
        data: { portalToken, updatedById: user.id },
      });
    }

    const trigger = options?.resend ? DocumentEmailTrigger.RESEND : DocumentEmailTrigger.MANUAL;
    return this.emailQuotation(
      user,
      { ...row, portalToken },
      { portalToken, isRevision: row.status === SalesQuotationStatus.USER_REQUESTED },
      trigger,
      options,
    );
  }

  async resend(user: RequestUser, id: string) {
    const row = await this.get(user, id);
    if (row.status !== SalesQuotationStatus.USER_REQUESTED) {
      throw new BadRequestException(
        'Only quotations with a customer pricing request can be resent',
      );
    }

    const portalToken = row.portalToken ?? this.newPortalToken();
    const whatsAppTo = await this.whatsAppOnly(row);
    const delivery = whatsAppTo
      ? null
      : await this.emailQuotation(user, row, { portalToken, isRevision: true }, DocumentEmailTrigger.RESEND);

    const updated = await withCrmNews(this.prisma, this.outbox, row, async (db) => {
      // WhatsApp has no one-per-document guard: only the request that answers the customer's request sends it.
      const claimed = await db.salesQuotationHeader.updateMany({
        where: { id, status: SalesQuotationStatus.USER_REQUESTED },
        data: {
          status: SalesQuotationStatus.SENT,
          portalToken,
          customerRequestedTotal: null,
          customerRequestNote: null,
          customerRespondedAt: null,
          updatedById: user.id,
        },
      });
      if (!claimed.count) throw new BadRequestException('Only quotations with a customer pricing request can be resent');
      return db.salesQuotationHeader.findUniqueOrThrow({
        where: { id },
        include: {
          customer: true,
          shop: { select: { id: true, shopName: true, shopNumber: true, companyId: true } },
          items: { include: { product: true } },
        },
      });
    });

    // The revised quotation goes on WhatsApp too when the shop sends quotations there.
    const revisedTo = whatsAppTo ?? (await this.documentWhatsApp?.deliverableTo('sales-quotation', id)) ?? null;
    if (revisedTo) await this.documentWhatsApp?.sendNow(user.id, 'sales-quotation', id).catch(() => undefined);
    return this.withEmailDelivery(updated, delivery, revisedTo);
  }

  async cancel(user: RequestUser, id: string) {
    const row = await this.get(user, id);
    if (
      row.status !== SalesQuotationStatus.USER_REQUESTED &&
      row.status !== SalesQuotationStatus.SENT
    ) {
      throw new BadRequestException(
        'Only sent quotations or customer pricing requests can be cancelled',
      );
    }

    return withCrmNews(this.prisma, this.outbox, row, (db) =>
      db.salesQuotationHeader.update({
        where: { id },
        data: { status: SalesQuotationStatus.CANCELLED, updatedById: user.id },
        include: {
          customer: true,
          items: { include: { product: true } },
        },
      }),
    );
  }

  /** The lead or deal a quotation was made for is gone: the quotation stays, without the way to it. */
  async forgetCrm(tx: Prisma.TransactionClient, { leadIds, dealIds }: { leadIds: string[]; dealIds: string[] }): Promise<void> {
    await tx.salesQuotationHeader.updateMany({ where: { crmLeadId: { in: leadIds } }, data: { crmLeadId: null } });
    await tx.salesQuotationHeader.updateMany({ where: { crmDealId: { in: dealIds } }, data: { crmDealId: null } });
  }

  /** Two leads or two deals became one: the quotations of the other go to the one that stays. */
  async moveCrm(tx: Prisma.TransactionClient, from: { leadId: string } | { dealId: string }, to: { leadId: string } | { dealId: string }): Promise<void> {
    if ('leadId' in from && 'leadId' in to) await tx.salesQuotationHeader.updateMany({ where: { crmLeadId: from.leadId }, data: { crmLeadId: to.leadId } });
    if ('dealId' in from && 'dealId' in to) await tx.salesQuotationHeader.updateMany({ where: { crmDealId: from.dealId }, data: { crmDealId: to.dealId } });
  }

  /** A draft that was never sent, thrown away. A CRM deal or lead it was made for is told it is cancelled. */
  async remove(user: RequestUser, id: string) {
    const row = await this.get(user, id);
    if (row.status !== SalesQuotationStatus.DRAFT) {
      throw new BadRequestException('Only a draft quotation can be deleted. Cancel one that was sent.');
    }
    await this.prisma.$transaction(async (tx) => {
      const gone = await tx.salesQuotationHeader.deleteMany({ where: { id, status: SalesQuotationStatus.DRAFT } });
      if (gone.count !== 1) throw new ConflictException('The quotation was changed in the meantime');
      await tellCrm(this.outbox, tx, { ...row, status: SalesQuotationStatus.CANCELLED, refusedAt: null }, { deleted: true });
      await this.audit.logTenant(
        user,
        {
          action: AuditAction.DELETE,
          entityType: 'SALES_QUOTATION',
          entityId: id,
          oldValues: { quoteNumber: row.quoteNumber, customerId: row.customerId, totalValue: row.totalValue?.toString() ?? '0' },
        },
        tx,
      );
    });
    return { id, deleted: true };
  }

  /** The customer agreed to a draft face to face: accepted without being sent, and written down as such. */
  private async acceptInPerson(user: RequestUser, row: Awaited<ReturnType<typeof this.get>>) {
    return this.prisma.$transaction(async (tx) => {
      const claimed = await tx.salesQuotationHeader.updateMany({
        where: { id: row.id, status: SalesQuotationStatus.DRAFT },
        data: { status: SalesQuotationStatus.ACCEPTED, updatedById: user.id },
      });
      if (claimed.count !== 1) throw new ConflictException('The quotation was changed in the meantime');
      await this.audit.logTenant(
        user,
        {
          action: AuditAction.UPDATE,
          entityType: 'SALES_QUOTATION',
          entityId: row.id,
          oldValues: { status: SalesQuotationStatus.DRAFT },
          newValues: { status: SalesQuotationStatus.ACCEPTED, agreedInPerson: true },
        },
        tx,
      );
      const accepted = await tx.salesQuotationHeader.findUniqueOrThrow({ where: { id: row.id }, include: { customer: true, items: { include: { product: true } } } });
      await tellCrm(this.outbox, tx, accepted);
      return accepted;
    });
  }

  async accept(user: RequestUser, id: string, options: { agreedInPerson?: boolean } = {}) {
    const row = await this.get(user, id);
    if (options.agreedInPerson && row.status === SalesQuotationStatus.DRAFT) return this.acceptInPerson(user, row);
    if (row.status !== SalesQuotationStatus.SENT) {
      throw new BadRequestException('Only sent quotations can be accepted');
    }
    return withCrmNews(this.prisma, this.outbox, row, (db) =>
      db.salesQuotationHeader.update({
        where: { id },
        data: { status: SalesQuotationStatus.ACCEPTED, updatedById: user.id },
        include: {
          customer: true,
          items: { include: { product: true } },
        },
      }),
    );
  }

  async convertToSalesOrder(user: RequestUser, id: string) {
    const row = await this.get(user, id);
    if (row.status === SalesQuotationStatus.CONVERTED) {
      throw new BadRequestException('Quotation is already converted to a sales order');
    }
    if (row.status !== SalesQuotationStatus.SENT && row.status !== SalesQuotationStatus.ACCEPTED) {
      throw new BadRequestException('Send or accept the quotation before converting to a sales order');
    }
    if (!row.items.length) {
      throw new BadRequestException('Quotation has no line items');
    }

    const orderDate = new Date();
    // GST for the order: quotations carry none, and the order's invoice is taxed at the order's own rates.
    const taxed = await this.salesOrders.taxQuotedLines(
      user,
      row.shopId,
      row.customerId,
      row.items.map((item) => ({ productId: item.productId, quantity: Number(item.quantity), uom: item.uom, unitPrice: Number(exactUnitRate(item)) })),
    );

    return this.prisma.$transaction(async (tx) => {
      // Claim the quotation first: a concurrent conversion finds it already
      // CONVERTED and stops instead of creating a second sales order.
      const claimed = await tx.salesQuotationHeader.updateMany({
        where: {
          id,
          status: { in: [SalesQuotationStatus.SENT, SalesQuotationStatus.ACCEPTED] },
          salesOrderId: null,
        },
        data: { status: SalesQuotationStatus.CONVERTED, updatedById: user.id },
      });
      if (claimed.count === 0) {
        throw new ConflictException('Quotation is already converted to a sales order');
      }

      const soNumber = await this.numbers.nextConfiguredShopScopedNumber(tx, {
        shopId: row.shopId,
        docType: 'SO',
        date: orderDate,
      });

      const salesOrder = await tx.salesOrderHeader.create({
        data: {
          soNumber,
          orderDate,
          customerId: row.customerId,
          // B2.2: the sales person of the deal it was quoted for is credited, else the customer's.
          salesPersonId: row.salesPersonId ?? row.customer.salesPersonId,
          shopId: row.shopId,
          status: SalesOrderStatus.DRAFT,
          // Explicit currency: the column defaults to USD, which is wrong for an INR tenant.
          currency: await baseCurrencyForShop(tx, row.shopId),
          remarks: row.remarks ? `From ${row.quoteNumber}: ${row.remarks}` : `From ${row.quoteNumber}`,
          pricesIncludeTax: taxed.pricesIncludeTax,
          gstSupplyType: taxed.supplyType,
          placeOfSupply: taxed.placeOfSupply,
          discountAmount: taxed.totalDiscount,
          taxAmount: taxed.totalTax,
          totalValue: taxed.total,
          subtotalBeforeTax: taxed.subtotalBeforeTax,
          totalCgst: taxed.totalCgst,
          totalSgst: taxed.totalSgst,
          totalIgst: taxed.totalIgst,
          totalCess: taxed.totalCess,
          createdById: user.id,
          items: {
            create: row.items.map((item, i) => ({
              lineNo: i + 1,
              productId: item.productId,
              quantity: item.quantity,
              uom: item.uom,
              unitPrice: item.unitPrice,
              cgstRate: taxed.lines[i].cgstRate,
              sgstRate: taxed.lines[i].sgstRate,
              igstRate: taxed.lines[i].igstRate,
              taxRate: taxed.lines[i].taxRate,
              taxAmount: taxed.lines[i].taxAmount,
              cessRate: taxed.lines[i].cessRate,
              cessPerUnit: taxed.lines[i].cessPerUnit,
              cessAmount: taxed.lines[i].cessAmount,
              lineValue: taxed.lines[i].lineValue,
              // The quotation's pricing goes with its lines (B2.1c).
              suggestedRate: item.suggestedRate,
              priceListId: item.priceListId,
              pricingRuleIds: item.pricingRuleIds,
              rateManual: item.rateManual,
              isFree: item.isFree,
              // B3.1c: the line as entered goes with it.
              entryUom: item.entryUom,
              entryFactor: item.entryFactor,
              entryQuantity: item.entryQuantity,
              entryRate: item.entryRate,
              createdById: user.id,
            })),
          },
        },
      });

      await this.audit.logTenant(
        user,
        {
          action: AuditAction.CREATE,
          entityType: 'SALES_ORDER',
          entityId: salesOrder.id,
          newValues: { soNumber, customerId: row.customerId, totalValue: taxed.total.toString(), itemCount: row.items.length, fromQuotation: row.quoteNumber },
        },
        tx,
      );

      const converted = await tx.salesQuotationHeader.update({
        where: { id },
        data: {
          status: SalesQuotationStatus.CONVERTED,
          salesOrderId: salesOrder.id,
          updatedById: user.id,
        },
        include: {
          customer: true,
          items: { include: { product: true } },
          salesOrder: { select: { id: true, soNumber: true, status: true } },
        },
      });
      await tellCrm(this.outbox, tx, converted);
      return converted;
    });
  }
}
