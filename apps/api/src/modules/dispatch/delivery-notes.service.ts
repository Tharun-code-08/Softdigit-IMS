import { assertIdempotentPayload, getIdempotentResult, idempotencyFingerprint, lockIdempotencyKey, setIdempotentResult } from '../../common/utils/idempotency';
import { cleanSerials } from '../serials/serial-numbers.service';
import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { AuditAction, DeliveryNoteStatus, Prisma, SalesOrderStatus } from '@prisma/client';
import type { RequestUser } from '../../common/types/request-user';
import { assertShopScope, requireCompanyId, shopIdsForUser } from '../../common/utils/shop-scope';
import { verifyShopInTenant } from '../../common/utils/shop-access';
import { runSerializableTxWithRetry } from '../../common/utils/serializable-tx';
import { shopToday } from '../../common/utils/tenant-today';
import { pageOrWhole } from '../../common/utils/pagination';
import { searchTerm } from '../../common/utils/list-search';
import { ModuleAccessService } from '../../common/config/module-access.service';
import { assertEntryDecimals } from '../../common/utils/entry-decimals';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { DocumentNumberService } from '../stock/document-number.service';
import { SalesOrdersService } from '../sales-orders/sales-orders.service';
import type { CreateDeliveryNoteDto, DeliveryNoteLineDto, ListDeliveryNotesDto, UpdateDeliveryNoteDto } from './dto/delivery-note.dto';

const DETAIL = {
  shop: { select: { id: true, shopNumber: true, shopName: true } },
  customer: { select: { id: true, customerName: true } },
  salesOrder: { select: { id: true, soNumber: true, status: true } },
  // B3.5c: its invoices.
  invoices: { select: { id: true, invoiceNumber: true, status: true } },
  // B3.5d: its e-way bills.
  ewayBills: { select: { id: true, ewayBillNumber: true, status: true } },
  items: {
    include: {
      product: { select: { id: true, productCode: true, description: true, uom: true, isSerialised: true } },
      salesOrderItem: { select: { id: true, quantity: true, shippedQty: true } },
    },
    // In the order's own line order.
    orderBy: [{ salesOrderItem: { lineNo: 'asc' } }, { id: 'asc' }],
  },
} satisfies Prisma.DeliveryNoteInclude;

/**
 * B3.5b: delivery notes (dispatch module). One is made from a confirmed sales order for what is still to ship (or
 * part of it); posting it ships those quantities through the order (shipped quantity, reservation, stock out at
 * cost, Cost of Goods Sold) exactly once.
 */
@Injectable()
export class DeliveryNotesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly numbers: DocumentNumberService,
    private readonly audit: AuditService,
    private readonly modules: ModuleAccessService,
    private readonly salesOrders: SalesOrdersService,
  ) {}

  async list(user: RequestUser, query: ListDeliveryNotesDto) {
    requireCompanyId(user);
    if (query.shop_id) {
      await verifyShopInTenant(this.prisma, user, query.shop_id);
      assertShopScope(user, query.shop_id);
    }
    const scoped = shopIdsForUser(user);
    const search = searchTerm(query.search);
    const { paged, args, answer } = pageOrWhole(query, 200);
    const rows = await this.prisma.deliveryNote.findMany({
      where: {
        ...(query.shop_id ? { shopId: query.shop_id } : scoped?.length ? { shopId: { in: scoped } } : {}),
        ...(query.status ? { status: query.status } : {}),
        ...(query.sales_order_id ? { salesOrderId: query.sales_order_id } : {}),
        ...(search
          ? {
              OR: [
                { dnNumber: { contains: search, mode: 'insensitive' as const } },
                { customer: { customerName: { contains: search, mode: 'insensitive' as const } } },
                { salesOrder: { soNumber: { contains: search, mode: 'insensitive' as const } } },
              ],
            }
          : {}),
      },
      include: { shop: DETAIL.shop, customer: DETAIL.customer, salesOrder: DETAIL.salesOrder, _count: { select: { items: true } } },
      orderBy: paged ? [{ dnDate: 'desc' }, { createdAt: 'desc' }, { id: 'desc' }] : [{ createdAt: 'desc' }, { id: 'asc' }],
      ...args,
    });
    return answer(rows);
  }

  async get(user: RequestUser, id: string) {
    requireCompanyId(user);
    const note = await this.prisma.deliveryNote.findUnique({ where: { id }, include: DETAIL });
    if (!note) throw new NotFoundException('Delivery note not found');
    assertShopScope(user, note.shopId);
    return note;
  }

  /** A draft delivery note for a confirmed order: the lines given, or everything still to ship. */
  async create(user: RequestUser, dto: CreateDeliveryNoteDto) {
    const companyId = requireCompanyId(user);
    const so = await this.salesOrders.get(user, dto.salesOrderId);
    await this.modules.assertEnabled(companyId, so.shopId, 'dispatch');
    if (so.status !== SalesOrderStatus.CONFIRMED) throw new BadRequestException(`A delivery note is made from a confirmed order; ${so.soNumber} is ${so.status.toLowerCase()}`);
    const left = new Map(so.items.map((item) => [item.id, { item, left: new Prisma.Decimal(item.quantity).sub(item.shippedQty) }]));
    const wanted: DeliveryNoteLineDto[] = dto.items ?? [...left.values()].filter((l) => l.left.gt(0)).map((l) => ({ salesOrderItemId: l.item.id, quantity: Number(l.left) }));
    await assertEntryDecimals(this.prisma, companyId, dto.items ?? []);
    const lines = this.checkLines(left, wanted);
    const dnDate = dto.dnDate ? new Date(dto.dnDate) : await shopToday(this.prisma, so.shopId);
    const key = dto.idempotencyKey?.trim() || undefined;
    const scope = `delivery-note:create:company:${companyId}`;
    const { idempotencyKey: _key, ...payload } = dto;
    const fingerprint = idempotencyFingerprint(payload);
    const created = await runSerializableTxWithRetry(this.prisma, async (tx) => {
      // A retry with the same key (mobile 3.2: the first answer lost on the way) returns the note it made.
      await lockIdempotencyKey(tx, key, scope);
      const prior = await getIdempotentResult<{ deliveryNoteId: string; fingerprint?: string }>(tx, key, scope);
      assertIdempotentPayload(prior, fingerprint);
      if (prior?.deliveryNoteId) return { id: prior.deliveryNoteId };
      const dnNumber = await this.numbers.nextConfiguredNumber(tx, { shopId: so.shopId, docType: 'DLV', date: dnDate });
      const note = await tx.deliveryNote.create({
        data: {
          companyId,
          shopId: so.shopId,
          salesOrderId: so.id,
          customerId: so.customerId,
          dnNumber,
          dnDate,
          notes: dto.notes?.trim() || null,
          createdById: user.id,
          items: { create: lines.map((l) => ({ companyId, salesOrderItemId: l.item.id, productId: l.item.productId, quantity: l.quantity, uom: l.item.uom, serialNumbers: l.serialNumbers })) },
        },
      });
      await this.audit.logTenant(user, { action: AuditAction.CREATE, entityType: 'DELIVERY_NOTE', entityId: note.id, newValues: { dnNumber, salesOrderId: so.id, lines: lines.length } }, tx);
      await setIdempotentResult(tx, key, { deliveryNoteId: note.id, fingerprint }, user.id, scope);
      return note;
    });
    return this.get(user, created.id);
  }

  /** Changes a draft's quantities (a partial delivery) and notes. */
  async update(user: RequestUser, id: string, dto: UpdateDeliveryNoteDto) {
    const companyId = requireCompanyId(user);
    const note = await this.get(user, id);
    if (note.status !== DeliveryNoteStatus.DRAFT) throw new BadRequestException('Only a draft delivery note can be changed');
    const so = await this.salesOrders.get(user, note.salesOrderId);
    const left = new Map(so.items.map((item) => [item.id, { item, left: new Prisma.Decimal(item.quantity).sub(item.shippedQty) }]));
    await assertEntryDecimals(this.prisma, companyId, dto.items);
    const lines = this.checkLines(left, dto.items);
    await this.prisma.$transaction(async (tx) => {
      await tx.deliveryNoteItem.deleteMany({ where: { deliveryNoteId: id } });
      await tx.deliveryNote.update({
        where: { id },
        data: { notes: dto.notes?.trim() || null, items: { create: lines.map((l) => ({ companyId, salesOrderItemId: l.item.id, productId: l.item.productId, quantity: l.quantity, uom: l.item.uom, serialNumbers: l.serialNumbers })) } },
      });
      await this.audit.logTenant(user, { action: AuditAction.UPDATE, entityType: 'DELIVERY_NOTE', entityId: id, newValues: { lines: lines.length } }, tx);
    });
    return this.get(user, id);
  }

  /**
   * Posts the note: ships its quantities through the order. Posting twice (or two posts at once) ships once; the
   * second returns the posted note.
   */
  async post(user: RequestUser, id: string) {
    const note = await this.get(user, id);
    if (note.status === DeliveryNoteStatus.POSTED) return note;
    if (note.status !== DeliveryNoteStatus.DRAFT) throw new BadRequestException(`A ${note.status.toLowerCase()} delivery note can't be posted`);
    await runSerializableTxWithRetry(this.prisma, async (tx) => {
      // One post at a time per order, so two notes can't ship the same remaining quantity.
      await tx.$queryRaw`SELECT id FROM sales_order_header WHERE id = ${note.salesOrderId}::uuid FOR UPDATE`;
      const claimed = await tx.deliveryNote.updateMany({ where: { id, status: DeliveryNoteStatus.DRAFT }, data: { status: DeliveryNoteStatus.POSTED, postedAt: new Date(), postedById: user.id } });
      if (claimed.count !== 1) return; // posted meanwhile: nothing more to do
      const so = await tx.salesOrderHeader.findUniqueOrThrow({ where: { id: note.salesOrderId }, select: { id: true, soNumber: true, shopId: true, status: true } });
      if (so.status !== SalesOrderStatus.CONFIRMED) throw new BadRequestException(`${so.soNumber} is ${so.status.toLowerCase()}; nothing more can be delivered on it`);
      const fulfilment = await this.salesOrders.shipLines(
        tx,
        user,
        so,
        note.items.map((item) => ({ itemId: item.salesOrderItemId, quantity: new Prisma.Decimal(item.quantity), idempotencyKey: `dn-post:${id}:${item.id}`, sourceLineId: item.id, serialNumbers: item.serialNumbers })),
        { remarks: `Delivery note ${note.dnNumber}`, sourceType: 'DELIVERY_NOTE', sourceId: id, documentNumber: note.dnNumber },
      );
      await this.audit.logTenant(user, { action: AuditAction.POST, entityType: 'DELIVERY_NOTE', entityId: id, newValues: { dnNumber: note.dnNumber, salesOrderId: so.id, fulfilment } }, tx);
    });
    return this.get(user, id);
  }

  /**
   * B3.5d: a pick list for one or more notes of a shop: their lines grouped by where each product is kept at the shop
   * (its plant's storage location), the same product on several notes added up. Products with no location come last.
   */
  async pickList(user: RequestUser, ids: string[]) {
    requireCompanyId(user);
    const unique = [...new Set(ids)];
    if (!unique.length || unique.length > 50) throw new BadRequestException('Pick from 1 to 50 delivery notes');
    const notes = await this.prisma.deliveryNote.findMany({
      where: { id: { in: unique } },
      // By number, so each line lists its notes in a fixed order whatever order the rows are stored in.
      orderBy: { dnNumber: 'asc' },
      select: { id: true, dnNumber: true, shopId: true, status: true, customer: { select: { customerName: true } }, shop: { select: { id: true, shopName: true } }, items: { select: { productId: true, quantity: true, uom: true, product: { select: { productCode: true, description: true } } } } },
    });
    if (notes.length !== unique.length) throw new NotFoundException('Delivery note not found');
    const shopIds = [...new Set(notes.map((n) => n.shopId))];
    if (shopIds.length !== 1) throw new BadRequestException("A pick list is for one shop's delivery notes");
    assertShopScope(user, shopIds[0]);
    if (notes.some((n) => n.status === DeliveryNoteStatus.CANCELLED)) throw new BadRequestException('A cancelled delivery note has nothing to pick');
    const productIds = [...new Set(notes.flatMap((n) => n.items.map((i) => i.productId)))];
    const plants = await this.prisma.productPlant.findMany({
      where: { shopId: shopIds[0], productId: { in: productIds } },
      select: { productId: true, storageLocation: { select: { id: true, code: true, name: true } } },
    });
    const locationOf = new Map(plants.map((p) => [p.productId, p.storageLocation]));
    type Line = { productId: string; productCode: string; description: string; uom: string; quantity: Prisma.Decimal; notes: string[] };
    const groups = new Map<string, { location: { id: string; code: string; name: string } | null; lines: Map<string, Line> }>();
    for (const note of notes) {
      for (const item of note.items) {
        const location = locationOf.get(item.productId) ?? null;
        const key = location?.id ?? '';
        const group = groups.get(key) ?? { location, lines: new Map<string, Line>() };
        const line = group.lines.get(item.productId) ?? { productId: item.productId, productCode: item.product.productCode, description: item.product.description, uom: item.uom, quantity: new Prisma.Decimal(0), notes: [] };
        line.quantity = line.quantity.plus(item.quantity);
        if (!line.notes.includes(note.dnNumber)) line.notes.push(note.dnNumber);
        group.lines.set(item.productId, line);
        groups.set(key, group);
      }
    }
    const locations = [...groups.values()]
      .sort((a, b) => (a.location ? (b.location ? a.location.code.localeCompare(b.location.code, undefined, { numeric: true }) : -1) : 1))
      .map((g) => ({ location: g.location, lines: [...g.lines.values()].sort((a, b) => a.productCode.localeCompare(b.productCode, undefined, { numeric: true })) }));
    return {
      shop: notes[0].shop,
      notes: notes.map((n) => ({ id: n.id, dnNumber: n.dnNumber, status: n.status, customerName: n.customer.customerName })).sort((a, b) => a.dnNumber.localeCompare(b.dnNumber)),
      locations,
    };
  }

  /** Cancels a draft; a posted note's goods have left and come back on a return. */
  async cancel(user: RequestUser, id: string) {
    const note = await this.get(user, id);
    if (note.status === DeliveryNoteStatus.CANCELLED) return note;
    if (note.status !== DeliveryNoteStatus.DRAFT) throw new BadRequestException('A posted delivery note can’t be cancelled; take the goods back on a return');
    await this.prisma.deliveryNote.update({ where: { id }, data: { status: DeliveryNoteStatus.CANCELLED, cancelledAt: new Date() } });
    await this.audit.logTenant(user, { action: AuditAction.UPDATE, entityType: 'DELIVERY_NOTE', entityId: id, newValues: { status: DeliveryNoteStatus.CANCELLED } });
    return this.get(user, id);
  }

  /** Each line once, of this order, more than zero and at most what is still to ship. */
  private checkLines<I extends { id: string; productId: string; uom: string }>(left: Map<string, { item: I; left: Prisma.Decimal }>, wanted: DeliveryNoteLineDto[]) {
    if (!wanted.length) throw new BadRequestException('Everything on this order has shipped');
    const ids = wanted.map((w) => w.salesOrderItemId);
    if (new Set(ids).size !== ids.length) throw new BadRequestException('A line is listed twice');
    return wanted.map((w) => {
      const line = left.get(w.salesOrderItemId);
      if (!line) throw new BadRequestException('Every line must be one of the order’s lines');
      const quantity = new Prisma.Decimal(w.quantity);
      if (quantity.gt(line.left)) throw new BadRequestException(`Only ${Prisma.Decimal.max(line.left, 0).toString()} is still to ship on a line`);
      return { item: line.item, quantity, serialNumbers: cleanSerials(w.serialNumbers) };
    });
  }
}
