import { assertIdempotentPayload, getIdempotentResult, idempotencyFingerprint, lockIdempotencyKey, setIdempotentResult } from '../../common/utils/idempotency';
import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { toBase } from '../accounting/fx/exchange-rates';
import { documentRate } from '../accounting/posting/document-fx';
import { partyGstStateCode, shopGstStateCode } from '../../common/utils/place-of-supply';
import { linesFromDeliveryNote } from '../invoices/invoice-lines';
import { isExport } from '../../common/utils/gst-invoice-type';
import { isGstStateCode } from '../../common/utils/gst-states';
import { DeliveryNoteStatus, EwayBillStatus, EwayDocumentType, EwaySubType, EwaySupplyType, EwayTransactionType, EwayVehicleType, GstInvoiceType, Prisma } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import type { RequestUser } from '../../common/types/request-user';
import { pageOrWhole } from '../../common/utils/pagination';
import { searchTerm } from '../../common/utils/list-search';
import { assertShopScope, isShopScopedRole, requireCompanyId, shopIdsForUser } from '../../common/utils/shop-scope';
import {
  CreateEwayBillDto,
  UpdateEwayBillDto,
  GenerateFromInvoiceDto,
  GenerateFromDeliveryNoteDto,
  EwayBillFilterDto,
  RecordEwayBillNumberDto,
  EwayBillItemDto,
} from './dto/eway-bill.dto';

/** The lines in the same order in every answer: by name, as a saved bill is shown. */
export const EWAY_LINES = { items: { orderBy: [{ productName: 'asc' }, { id: 'asc' }] } } satisfies Prisma.EwayBillInclude;

@Injectable()
export class EwayBillsService {
  constructor(private readonly prisma: PrismaService) {}

  // ─── Scope ──────────────────────────────────────────────────────────────────

  private scopeWhere(user: RequestUser): Prisma.EwayBillWhereInput {
    // B6.1a: a shop-scoped role sees the shops it may act in (none matches nothing), never the company's.
    if (isShopScopedRole(user.role)) return { shopId: { in: shopIdsForUser(user) ?? [] } };
    if (user.shopId) return { shopId: user.shopId };
    if (user.tenantShopIds.length) return { shopId: { in: user.tenantShopIds } };
    return { shopId: '00000000-0000-0000-0000-000000000000' };
  }

  /** One bill is found in every shop that the person may act in. Only the list goes by the shop of the request. */
  private reachWhere(user: RequestUser): Prisma.EwayBillWhereInput {
    return { shopId: { in: shopIdsForUser(user) ?? [] } };
  }

  // ─── List ───────────────────────────────────────────────────────────────────

  async list(user: RequestUser, filter: EwayBillFilterDto) {
    const search = searchTerm(filter.search);
    const { paged, args, answer } = pageOrWhole(filter);
    const where: Prisma.EwayBillWhereInput = {
      ...this.scopeWhere(user),
      ...(filter.status ? { status: filter.status } : {}),
      ...(filter.customerId ? { customerId: filter.customerId } : {}),
      ...(filter.fromDate || filter.toDate
        ? {
            documentDate: {
              ...(filter.fromDate ? { gte: new Date(filter.fromDate) } : {}),
              ...(filter.toDate ? { lte: new Date(filter.toDate) } : {}),
            },
          }
        : {}),
      ...(search
        ? {
            OR: [
              { ewayBillNumber: { contains: search, mode: 'insensitive' as const } },
              { documentNumber: { contains: search, mode: 'insensitive' as const } },
              { toName: { contains: search, mode: 'insensitive' as const } },
              // Goods coming in are from the other party.
              { supplyType: EwaySupplyType.INWARD, fromName: { contains: search, mode: 'insensitive' as const } },
            ],
          }
        : {}),
    };

    const rows = await this.prisma.ewayBill.findMany({
      where,
      orderBy: paged ? [{ documentDate: 'desc' }, { createdAt: 'desc' }, { id: 'desc' }] : [{ createdAt: 'desc' }],
      ...args,
      include: {
        invoice: { select: { invoiceNumber: true } },
        ...EWAY_LINES,
      },
    });
    return answer(rows);
  }

  // ─── Get ────────────────────────────────────────────────────────────────────

  async get(user: RequestUser, id: string) {
    const bill = await this.prisma.ewayBill.findFirst({
      where: { id, ...this.reachWhere(user) },
      include: {
        invoice: { select: { invoiceNumber: true } },
        shop: { select: { shopName: true } },
        ...EWAY_LINES,
      },
    });
    if (!bill) throw new NotFoundException('E-way bill not found');
    return bill;
  }

  // ─── Create ─────────────────────────────────────────────────────────────────

  /** Linked invoice, sales order and customer must all belong to the bill's shop. */
  private async assertReferencesInShop(
    shopId: string,
    dto: { invoiceId?: string | null; salesOrderId?: string | null; customerId?: string | null },
  ) {
    const checks: Array<Promise<{ shopId: string } | null>> = [
      dto.invoiceId
        ? this.prisma.invoiceHeader.findUnique({ where: { id: dto.invoiceId }, select: { shopId: true } })
        : Promise.resolve({ shopId }),
      dto.salesOrderId
        ? this.prisma.salesOrderHeader.findUnique({ where: { id: dto.salesOrderId }, select: { shopId: true } })
        : Promise.resolve({ shopId }),
      dto.customerId
        ? this.prisma.customer.findUnique({ where: { id: dto.customerId }, select: { shopId: true } })
        : Promise.resolve({ shopId }),
    ];
    const rows = await Promise.all(checks);
    if (rows.some((row) => !row || row.shopId !== shopId)) {
      throw new BadRequestException('Invoice, sales order and customer must belong to the selected shop');
    }
  }

  /**
   * Where a shop's goods leave from, to prefill the hand-made e-way bill form (go-live gate 2): the same
   * sender details an e-way bill made from an invoice takes.
   */
  async dispatchFrom(user: RequestUser, shopId?: string) {
    const id = shopId ?? user.shopId;
    if (!id) throw new BadRequestException('Choose the shop the goods leave from');
    assertShopScope(user, id);
    const shop = await this.prisma.shop.findUnique({
      where: { id },
      select: { id: true, shopName: true, taxId: true, address: true, gstRegistration: { select: { gstin: true, stateCode: true, legalName: true, address: true, location: true, pincode: true } } },
    });
    if (!shop) throw new NotFoundException('Shop not found');
    return { shopId: shop.id, ...dispatchFromShop(shop) };
  }

  async create(user: RequestUser, dto: CreateEwayBillDto) {
    const shopId = dto.shopId ?? user.shopId;
    if (!shopId) throw new BadRequestException('shopId is required');
    assertShopScope(user, shopId);
    await this.assertReferencesInShop(shopId, dto);

    const summary = this.summariseItems(dto.items ?? []);

    return this.prisma.ewayBill.create({
      data: {
        ewayBillNumber: this.draftNumber(),
        shopId,
        invoiceId: dto.invoiceId ?? null,
        salesOrderId: dto.salesOrderId ?? null,
        customerId: dto.customerId ?? null,
        status: EwayBillStatus.DRAFT,
        supplyType: dto.supplyType ?? 'OUTWARD',
        subType: dto.subType ?? EwaySubType.SUPPLY,
        transactionType: dto.transactionType ?? EwayTransactionType.REGULAR,
        documentType: dto.documentType ?? EwayDocumentType.TAX_INVOICE,
        documentNumber: dto.documentNumber,
        documentDate: new Date(dto.documentDate),
        fromGstin: dto.fromGstin ?? null,
        fromName: dto.fromName,
        fromAddress1: dto.fromAddress1 ?? null,
        fromAddress2: dto.fromAddress2 ?? null,
        fromPlace: dto.fromPlace ?? null,
        fromPincode: dto.fromPincode ?? null,
        fromStateCode: dto.fromStateCode ?? null,
        toGstin: dto.toGstin ?? null,
        toName: dto.toName,
        toAddress1: dto.toAddress1 ?? null,
        toAddress2: dto.toAddress2 ?? null,
        toPlace: dto.toPlace ?? null,
        toPincode: dto.toPincode ?? null,
        toStateCode: dto.toStateCode ?? null,
        transporterGstin: dto.transporterGstin ?? null,
        transporterName: dto.transporterName ?? null,
        transporterId: dto.transporterId ?? null,
        transportMode: dto.transportMode ?? 'ROAD',
        transDocNumber: dto.transDocNumber ?? null,
        transDocDate: dto.transDocDate ? new Date(dto.transDocDate) : null,
        vehicleNumber: dto.vehicleNumber ?? null,
        vehicleType: dto.vehicleType ?? EwayVehicleType.REGULAR,
        distanceKm: dto.distanceKm ?? null,
        taxableValue: summary.taxableValue,
        cgstValue: summary.cgst,
        sgstValue: summary.sgst,
        igstValue: summary.igst,
        cessValue: summary.cess,
        totalValue: summary.total,
        remarks: dto.remarks ?? null,
        createdById: user.id,
        items: {
          create: (dto.items ?? []).map(this.mapItem),
        },
      },
      include: EWAY_LINES,
    });
  }

  // ─── Create from Invoice ────────────────────────────────────────────────────

  /**
   * Mobile 3.4: a draft made once per idempotency key. The key is locked for the transaction, so a retry sent while the
   * first is still running waits and then returns the e-way bill it made; a key reused for another request is refused.
   */
  private async onceForKey(user: RequestUser, kind: string, dto: { idempotencyKey?: string }, make: () => Promise<{ id: string }>) {
    const key = dto.idempotencyKey?.trim() || undefined;
    if (!key) return make();
    const scope = `eway-bill:${kind}:company:${requireCompanyId(user)}`;
    const { idempotencyKey: _key, ...payload } = dto;
    const fingerprint = idempotencyFingerprint(payload);
    return this.prisma.$transaction(async (tx) => {
      await lockIdempotencyKey(tx, key, scope);
      const prior = await getIdempotentResult<{ ewayBillId: string; fingerprint?: string }>(tx, key, scope);
      assertIdempotentPayload(prior, fingerprint);
      if (prior?.ewayBillId) {
        const existing = await tx.ewayBill.findUnique({ where: { id: prior.ewayBillId }, include: EWAY_LINES });
        if (existing) {
          assertShopScope(user, existing.shopId);
          return existing;
        }
      }
      const created = await make();
      await setIdempotentResult(tx, key, { ewayBillId: created.id, fingerprint }, user.id, scope);
      return created;
    }, { timeout: 15_000 });
  }

  async createFromInvoice(user: RequestUser, dto: GenerateFromInvoiceDto & { idempotencyKey?: string }) {
    return this.onceForKey(user, 'createFromInvoice', dto, () => this.createFromInvoiceDraft(user, dto));
  }

  private async createFromInvoiceDraft(user: RequestUser, dto: GenerateFromInvoiceDto) {
    const invoice = await this.prisma.invoiceHeader.findFirst({
      where: {
        id: dto.invoiceId,
        ...(user.shopId
          ? { shopId: user.shopId }
          : user.tenantShopIds.length
          ? { shopId: { in: user.tenantShopIds } }
          : {}),
      },
      include: {
        customer: true,
        shop: { include: { gstRegistration: { select: { gstin: true, stateCode: true, legalName: true, address: true, location: true, pincode: true } } } },
        items: { orderBy: { lineNo: 'asc' } },
        salesOrder: { select: { totalCgst: true, totalSgst: true, totalIgst: true, totalCess: true } },
      },
    });
    if (!invoice) throw new NotFoundException('Invoice not found');
    assertShopScope(user, invoice.shopId);
    // An export (slice 9.3b) is billed to the buyer abroad (URP, "Other Country", state 99) and delivered to the port of
    // export, whose place, PIN code and state the request gives.
    const exported = isExport(invoice.invoiceType);
    if (exported) {
      if (!dto.portPlace?.trim() || !dto.portPincode || !dto.portStateCode) {
        throw new BadRequestException(`${invoice.invoiceNumber} is an export: its e-way bill takes the goods to the port of export, so give the port's place, PIN code and state`);
      }
      if (!isGstStateCode(dto.portStateCode)) throw new BadRequestException(`${dto.portStateCode} is not a GST state code`);
    }
    // An SEZ supply under a LUT carries no IGST, and the e-way bill tells an inter-state supply by its IGST: it would go
    // out as intra-state CGST and SGST. Made by hand for now. (With IGST, and deemed exports taxed as usual, the rates
    // come out right.)
    if (invoice.invoiceType === GstInvoiceType.SEZ_UNDER_LUT) {
      throw new BadRequestException(`${invoice.invoiceNumber} is a supply to an SEZ under a letter of undertaking: make its e-way bill by hand`);
    }

    // The invoice's own lines, with their HSN codes, GST and cess; an invoice without lines becomes one
    // line for its total, split as the invoice records it (else its sales order).
    const lineItems: EwayBillItemDto[] = invoice.items.length
      ? invoice.items.map((item) => ({
          productId: item.productId ?? undefined,
          productName: item.description.slice(0, 200),
          hsnCode: item.hsnCode ?? '',
          quantity: Number(item.quantity),
          unit: item.uom,
          taxableAmount: Number(item.taxableValue),
          gstRate: Number(item.gstRate),
          cgst: Number(item.cgstAmount),
          sgst: Number(item.sgstAmount),
          igst: Number(item.igstAmount),
          cess: Number(item.cessAmount),
          total: Number(item.lineValue),
        }))
      : [this.summaryLine(invoice)];
    // An e-way bill's values are in rupees: a foreign-currency invoice's at its rate (accounting roadmap 6.1b).
    const rate = documentRate(invoice);
    if (!rate.eq(1)) {
      const inr = (v: number) => toBase(v, rate).toNumber();
      for (const item of lineItems) Object.assign(item, { taxableAmount: inr(item.taxableAmount), cgst: inr(item.cgst ?? 0), sgst: inr(item.sgst ?? 0), igst: inr(item.igst ?? 0), cess: inr(item.cess ?? 0), total: inr(item.total ?? 0) });
    }

    const summary = this.summariseItems(lineItems);

    return this.prisma.ewayBill.create({
      data: {
        ewayBillNumber: this.draftNumber(),
        shopId: invoice.shopId,
        invoiceId: invoice.id,
        customerId: invoice.customerId ?? null,
        status: EwayBillStatus.DRAFT,
        supplyType: 'OUTWARD',
        subType: exported ? EwaySubType.EXPORT : EwaySubType.SUPPLY,
        transactionType: exported ? EwayTransactionType.BILL_TO_SHIP_TO : EwayTransactionType.REGULAR,
        documentType: EwayDocumentType.TAX_INVOICE,
        documentNumber: invoice.invoiceNumber,
        documentDate: invoice.invoiceDate,
        // Dispatched from the shop, under its GSTIN, in its registration's city and PIN code.
        ...dispatchFromShop(invoice.shop),
        ...(exported
          ? {
              toGstin: null,
              toName: invoice.customer.customerName,
              toAddress1: dto.portAddress?.trim() || `Port of export${invoice.exportPortCode ? ` ${invoice.exportPortCode}` : ''}`,
              toPlace: dto.portPlace!.trim(),
              toPincode: dto.portPincode!,
              toStateCode: '99',
              actualToStateCode: dto.portStateCode!,
            }
          : {
              toGstin: invoice.customer.taxId ?? null,
              toName: invoice.customer.customerName,
              toAddress1: invoice.customer.street ?? null,
              toPlace: invoice.customer.city ?? null,
              toPincode: invoice.customer.postalCode ?? null,
              // Where the goods go: the invoice's place of supply, else the customer's GST state.
              toStateCode: invoice.placeOfSupply ?? partyGstStateCode(invoice.customer),
            }),
        transporterGstin: dto.transporterGstin ?? null,
        transporterName: dto.transporterName ?? null,
        transportMode: dto.transportMode ?? 'ROAD',
        transDocNumber: dto.transDocNumber ?? null,
        transDocDate: dto.transDocDate ? new Date(dto.transDocDate) : null,
        vehicleNumber: dto.vehicleNumber ?? null,
        vehicleType: dto.vehicleType ?? EwayVehicleType.REGULAR,
        distanceKm: dto.distanceKm ?? null,
        taxableValue: summary.taxableValue,
        cgstValue: summary.cgst,
        sgstValue: summary.sgst,
        igstValue: summary.igst,
        cessValue: summary.cess,
        totalValue: summary.total,
        createdById: user.id,
        items: { create: lineItems.map(this.mapItem) },
      },
      include: EWAY_LINES,
    });
  }

  /**
   * B3.5d: a draft e-way bill for a delivery note's goods, as a delivery challan: its lines at the order's prices and
   * tax (in rupees), from the shop to the customer. One live e-way bill per note.
   */
  async createFromDeliveryNote(user: RequestUser, dto: GenerateFromDeliveryNoteDto & { idempotencyKey?: string }) {
    return this.onceForKey(user, 'createFromDeliveryNote', dto, () => this.createFromDeliveryNoteDraft(user, dto));
  }

  private async createFromDeliveryNoteDraft(user: RequestUser, dto: GenerateFromDeliveryNoteDto) {
    const note = await this.prisma.deliveryNote.findUnique({
      where: { id: dto.deliveryNoteId },
      include: {
        customer: true,
        shop: { include: { gstRegistration: { select: { gstin: true, stateCode: true, legalName: true, address: true, location: true, pincode: true } } } },
        salesOrder: { select: { placeOfSupply: true, currency: true, fxRateUsed: true } },
        ewayBills: { select: { id: true, status: true } },
      },
    });
    if (!note) throw new NotFoundException('Delivery note not found');
    assertShopScope(user, note.shopId);
    if (note.status === DeliveryNoteStatus.CANCELLED) throw new BadRequestException(`${note.dnNumber} is cancelled`);
    if (note.ewayBills.some((b) => b.status !== EwayBillStatus.CANCELLED)) throw new BadRequestException(`${note.dnNumber} already has an e-way bill`);

    const rows = await this.prisma.$transaction((tx) => linesFromDeliveryNote(tx, note.id));
    // In rupees: an order in another currency at its rate.
    const rate = note.salesOrder.fxRateUsed && !new Prisma.Decimal(note.salesOrder.fxRateUsed).eq(1) ? new Prisma.Decimal(note.salesOrder.fxRateUsed) : null;
    const inr = (v: Prisma.Decimal) => (rate ? toBase(v, rate).toNumber() : Number(v));
    const lineItems: EwayBillItemDto[] = rows.map((row) => ({
      productId: row.productId ?? undefined,
      productName: row.description.slice(0, 200),
      hsnCode: row.hsnCode ?? '',
      quantity: Number(row.quantity),
      unit: row.uom,
      taxableAmount: inr(row.taxableValue),
      gstRate: Number(row.gstRate),
      cgst: inr(row.cgstAmount),
      sgst: inr(row.sgstAmount),
      igst: inr(row.igstAmount),
      cess: inr(row.cessAmount),
      total: inr(row.lineValue),
    }));
    const summary = this.summariseItems(lineItems);

    return this.prisma.ewayBill.create({
      data: {
        ewayBillNumber: this.draftNumber(),
        shopId: note.shopId,
        salesOrderId: note.salesOrderId,
        deliveryNoteId: note.id,
        customerId: note.customerId,
        status: EwayBillStatus.DRAFT,
        supplyType: 'OUTWARD',
        subType: EwaySubType.SUPPLY,
        transactionType: EwayTransactionType.REGULAR,
        documentType: EwayDocumentType.DELIVERY_CHALLAN,
        documentNumber: note.dnNumber,
        documentDate: note.dnDate,
        ...dispatchFromShop(note.shop),
        toGstin: note.customer.taxId ?? null,
        toName: note.customer.customerName,
        toAddress1: note.customer.street ?? null,
        toPlace: note.customer.city ?? null,
        toPincode: note.customer.postalCode ?? null,
        // Where the goods go: the order's place of supply, else the customer's GST state.
        toStateCode: note.salesOrder.placeOfSupply ?? partyGstStateCode(note.customer),
        transporterGstin: dto.transporterGstin ?? null,
        transporterName: dto.transporterName ?? null,
        transportMode: dto.transportMode ?? 'ROAD',
        transDocNumber: dto.transDocNumber ?? null,
        transDocDate: dto.transDocDate ? new Date(dto.transDocDate) : null,
        vehicleNumber: dto.vehicleNumber ?? null,
        vehicleType: dto.vehicleType ?? EwayVehicleType.REGULAR,
        distanceKm: dto.distanceKm ?? null,
        taxableValue: summary.taxableValue,
        cgstValue: summary.cgst,
        sgstValue: summary.sgst,
        igstValue: summary.igst,
        cessValue: summary.cess,
        totalValue: summary.total,
        createdById: user.id,
        items: { create: lineItems.map(this.mapItem) },
      },
      include: EWAY_LINES,
    });
  }

  // ─── Update ─────────────────────────────────────────────────────────────────

  async update(user: RequestUser, id: string, dto: UpdateEwayBillDto) {
    const bill = await this.get(user, id);
    if (bill.status !== EwayBillStatus.DRAFT) {
      throw new BadRequestException('Only draft e-way bills can be edited');
    }

    const summary = dto.items ? this.summariseItems(dto.items) : null;

    return this.prisma.$transaction(async (tx) => {
      if (dto.items) {
        await tx.ewayBillItem.deleteMany({ where: { ewayBillId: id } });
      }

      return tx.ewayBill.update({
        where: { id },
        data: {
          supplyType: dto.supplyType ?? undefined,
          subType: dto.subType ?? undefined,
          transactionType: dto.transactionType ?? undefined,
          documentType: dto.documentType ?? undefined,
          documentNumber: dto.documentNumber ?? undefined,
          documentDate: dto.documentDate ? new Date(dto.documentDate) : undefined,
          fromGstin: dto.fromGstin ?? undefined,
          fromName: dto.fromName ?? undefined,
          fromAddress1: dto.fromAddress1 ?? undefined,
          fromAddress2: dto.fromAddress2 ?? undefined,
          fromPlace: dto.fromPlace ?? undefined,
          fromPincode: dto.fromPincode ?? undefined,
          fromStateCode: dto.fromStateCode ?? undefined,
          toGstin: dto.toGstin ?? undefined,
          toName: dto.toName ?? undefined,
          toAddress1: dto.toAddress1 ?? undefined,
          toAddress2: dto.toAddress2 ?? undefined,
          toPlace: dto.toPlace ?? undefined,
          toPincode: dto.toPincode ?? undefined,
          toStateCode: dto.toStateCode ?? undefined,
          transporterGstin: dto.transporterGstin ?? undefined,
          transporterName: dto.transporterName ?? undefined,
          transporterId: dto.transporterId ?? undefined,
          transportMode: dto.transportMode ?? undefined,
          transDocNumber: dto.transDocNumber ?? undefined,
          transDocDate: dto.transDocDate ? new Date(dto.transDocDate) : undefined,
          vehicleNumber: dto.vehicleNumber ?? undefined,
          vehicleType: dto.vehicleType ?? undefined,
          distanceKm: dto.distanceKm ?? undefined,
          ...(summary
            ? {
                taxableValue: summary.taxableValue,
                cgstValue: summary.cgst,
                sgstValue: summary.sgst,
                igstValue: summary.igst,
                cessValue: summary.cess,
                totalValue: summary.total,
              }
            : {}),
          remarks: dto.remarks ?? undefined,
          updatedById: user.id,
          ...(dto.items
            ? { items: { create: dto.items.map(this.mapItem) } }
            : {}),
        },
        include: EWAY_LINES,
      });
    });
  }

  // ─── Generate ───────────────────────────────────────────────────────────────

  /**
   * Records the e-way bill number issued by the GST e-way bill portal
   * (ewaybillgst.gov.in). This app does not talk to the portal, so it never
   * invents a number: the bill stays a draft until the real number is entered.
   */
  async generate(user: RequestUser, id: string, dto: RecordEwayBillNumberDto) {
    const bill = await this.get(user, id);

    if (bill.status !== EwayBillStatus.DRAFT) {
      throw new BadRequestException('E-way bill has already been generated or cancelled');
    }
    this.validateForGeneration(bill);

    const taken = await this.prisma.ewayBill.findFirst({
      where: { ewayBillNumber: dto.ewayBillNumber, id: { not: id } },
      select: { id: true },
    });
    if (taken) {
      throw new BadRequestException('This e-way bill number is already recorded on another bill');
    }

    const generatedAt = dto.generatedAt ? new Date(dto.generatedAt) : new Date();
    // The status guard makes the transition atomic: a double submit can't
    // record two different numbers.
    const { count } = await this.prisma.ewayBill.updateMany({
      where: { id, ...this.reachWhere(user), status: EwayBillStatus.DRAFT },
      data: {
        status: EwayBillStatus.GENERATED,
        ewayBillNumber: dto.ewayBillNumber,
        generatedAt,
        validUpto: dto.validUpto ? new Date(dto.validUpto) : this.validUpto(bill.distanceKm, generatedAt),
        updatedById: user.id,
      },
    });
    if (count === 0) {
      throw new BadRequestException('E-way bill has already been generated or cancelled');
    }
    return this.prisma.ewayBill.findUnique({ where: { id }, include: EWAY_LINES });
  }

  // ─── Cancel ─────────────────────────────────────────────────────────────────

  async cancel(user: RequestUser, id: string, reason: string) {
    const bill = await this.get(user, id);
    if (bill.status === EwayBillStatus.CANCELLED) {
      throw new BadRequestException('E-way bill is already cancelled');
    }
    // One generated through the GST portal is cancelled there, or the portal would still hold it live.
    if (bill.status === EwayBillStatus.GENERATED && bill.provider) {
      throw new BadRequestException('This e-way bill was generated through the GST portal: cancel it there (within 24 hours)');
    }
    return this.prisma.ewayBill.update({
      where: { id },
      data: {
        status: EwayBillStatus.CANCELLED,
        cancelledAt: new Date(),
        cancelReason: reason,
        updatedById: user.id,
      },
    });
  }

  // ─── Stats ──────────────────────────────────────────────────────────────────

  async stats(user: RequestUser) {
    const grouped = await this.prisma.ewayBill.groupBy({
      by: ['status'],
      where: this.scopeWhere(user),
      _count: { _all: true },
    });
    const out = { draft: 0, generated: 0, cancelled: 0, expired: 0 };
    for (const row of grouped) {
      if (row.status === 'DRAFT') out.draft = row._count._all;
      else if (row.status === 'GENERATED') out.generated = row._count._all;
      else if (row.status === 'CANCELLED') out.cancelled = row._count._all;
      else if (row.status === 'EXPIRED') out.expired = row._count._all;
    }
    return out;
  }

  // ─── Private helpers ────────────────────────────────────────────────────────

  /** One line for an invoice without lines: its total, split as the invoice records it (else its sales order, else all IGST). */
  private summaryLine(invoice: {
    invoiceNumber: string;
    totalValue: Prisma.Decimal;
    taxAmount: Prisma.Decimal;
    totalCgst: Prisma.Decimal;
    totalSgst: Prisma.Decimal;
    totalIgst: Prisma.Decimal;
    totalCess: Prisma.Decimal;
    salesOrder: { totalCgst: Prisma.Decimal; totalSgst: Prisma.Decimal; totalIgst: Prisma.Decimal; totalCess: Prisma.Decimal } | null;
  }): EwayBillItemDto {
    const taxable = Number(invoice.totalValue) - Number(invoice.taxAmount);
    const own = { cgst: Number(invoice.totalCgst), sgst: Number(invoice.totalSgst), igst: Number(invoice.totalIgst), cess: Number(invoice.totalCess) };
    const so = invoice.salesOrder;
    const fromOrder = so ? { cgst: Number(so.totalCgst), sgst: Number(so.totalSgst), igst: Number(so.totalIgst), cess: Number(so.totalCess) } : null;
    const split =
      own.cgst + own.sgst + own.igst + own.cess > 0
        ? own
        : fromOrder && fromOrder.cgst + fromOrder.sgst + fromOrder.igst + fromOrder.cess > 0
          ? fromOrder
          : { cgst: 0, sgst: 0, igst: Number(invoice.taxAmount), cess: 0 };
    const gst = split.cgst + split.sgst + split.igst;
    return {
      productName: `Invoice ${invoice.invoiceNumber}`,
      hsnCode: '',
      quantity: 1,
      unit: 'PCS',
      taxableAmount: taxable,
      gstRate: taxable > 0 ? Math.round((gst / taxable) * 10000) / 100 : 0,
      igst: split.igst,
      cgst: split.cgst,
      sgst: split.sgst,
      cess: split.cess,
      total: Number(invoice.totalValue),
    };
  }

  private mapItem(item: EwayBillItemDto) {
    return {
      productId: item.productId ?? null,
      productName: item.productName,
      description: item.description ?? null,
      hsnCode: item.hsnCode,
      quantity: item.quantity,
      unit: item.unit,
      taxableAmount: item.taxableAmount,
      gstRate: item.gstRate,
      cgst: item.cgst ?? 0,
      sgst: item.sgst ?? 0,
      igst: item.igst ?? 0,
      cess: item.cess ?? 0,
      total: item.total,
    };
  }

  private summariseItems(items: EwayBillItemDto[]) {
    return items.reduce(
      (acc, i) => ({
        taxableValue: acc.taxableValue + i.taxableAmount,
        cgst: acc.cgst + (i.cgst ?? 0),
        sgst: acc.sgst + (i.sgst ?? 0),
        igst: acc.igst + (i.igst ?? 0),
        cess: acc.cess + (i.cess ?? 0),
        total: acc.total + i.total,
      }),
      { taxableValue: 0, cgst: 0, sgst: 0, igst: 0, cess: 0, total: 0 },
    );
  }

  private validateForGeneration(bill: Awaited<ReturnType<typeof this.get>>) {
    const errors: string[] = [];

    // Transaction
    if (!bill.documentNumber) errors.push('Document number is required');
    if (!bill.documentDate) errors.push('Document date is required');

    // GST
    if (!bill.fromGstin) errors.push('Dispatch From GSTIN is required');
    if (!bill.fromPincode) errors.push('Dispatch From PIN code is required (type it on the draft, or set it on the shop’s GST registration)');
    if (!bill.fromStateCode) errors.push('Dispatch From state is required');
    if (!bill.toPincode) errors.push('Ship To PIN code is required');
    if (!bill.toStateCode) errors.push('Ship To state is required');

    // Items
    if (!bill.items?.length) errors.push('At least one item is required');
    const blankHsn = bill.items?.filter((i) => !i.hsnCode);
    if (blankHsn?.length) errors.push(`HSN code missing on ${blankHsn.length} item(s)`);
    const zeroQty = bill.items?.filter((i) => Number(i.quantity) <= 0);
    if (zeroQty?.length) errors.push(`Quantity must be > 0 on ${zeroQty.length} item(s)`);
    if (Number(bill.taxableValue) <= 0) errors.push('Taxable value must be > 0');

    // Transport
    if (!bill.transportMode) errors.push('Transport mode is required');
    if (bill.transportMode === 'ROAD' && !bill.vehicleNumber) {
      errors.push('Vehicle number is required for road transport');
    }
    if (!bill.distanceKm || bill.distanceKm <= 0) errors.push('Distance (km) is required');

    if (errors.length) {
      // In the message: an error answer carries `message` and `details`, and nothing else.
      throw new BadRequestException({ message: `The e-way bill is not ready: ${errors.join('; ')}.`, details: errors });
    }
  }

  private draftNumber(): string {
    return `DRFT-${Date.now().toString(36).toUpperCase()}-${Math.floor(Math.random() * 1000)
      .toString()
      .padStart(3, '0')}`;
  }

  /** Fallback when the portal's validity isn't entered: 1 day per 200 km (min 1 day). */
  private validUpto(distanceKm: number | null, from: Date): Date {
    const days = Math.max(1, Math.ceil((distanceKm ?? 0) / 200));
    const d = new Date(from);
    d.setDate(d.getDate() + days);
    return d;
  }

  async generatePdf(user: RequestUser, billId: string): Promise<Buffer> {
    const bill = await this.get(user, billId);
    if (!bill) throw new NotFoundException('E-Way Bill not found');

    const { renderHtmlToPdfBuffer } = await import('../../common/pdf/html-to-pdf.service');
    const { generateEwayBillHtml } = await import('./eway-bills.pdf');

    const html = generateEwayBillHtml(bill);
    const pdf = await renderHtmlToPdfBuffer(html);

    return pdf;
  }
}

type DispatchShop = {
  shopName: string;
  taxId: string | null;
  address: string | null;
  gstRegistration: { gstin: string; stateCode: string; legalName: string | null; address: string | null; location: string | null; pincode: string | null } | null;
};

/**
 * Dispatched from the shop: under its GSTIN, as the business registered for GST (else the shop's name),
 * in its registration's city and PIN code.
 */
export function dispatchFromShop(shop: DispatchShop) {
  return {
    fromGstin: shop.gstRegistration?.gstin ?? shop.taxId ?? null,
    fromStateCode: shopGstStateCode(shop),
    fromName: shop.gstRegistration?.legalName || shop.shopName,
    fromAddress1: shop.address || shop.gstRegistration?.address || null,
    fromPlace: shop.gstRegistration?.location ?? null,
    fromPincode: shop.gstRegistration?.pincode ?? null,
  };
}
