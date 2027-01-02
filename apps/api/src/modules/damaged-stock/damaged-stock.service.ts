import { BadRequestException, Inject, Injectable, NotFoundException, Optional } from '@nestjs/common';
import { SerialNumberStatus } from '@prisma/client';
import { SerialNumbersService, cleanSerials } from '../serials/serial-numbers.service';
import { AuditAction, DocumentStatus, Prisma, TransactionType } from '@prisma/client';
import * as Handlebars from 'handlebars';
import { PrismaService } from '../../prisma/prisma.service';
import type { RequestUser } from '../../common/types/request-user';
import { assertShopScope, shopListWhere } from '../../common/utils/shop-scope';
import { buildMeta, clampTake } from '../../common/utils/pagination';
import { searchTerm } from '../../common/utils/list-search';
import { assertNotFuture } from '../../common/utils/date-guards';
import { DocumentNumberService } from '../stock/document-number.service';
import { LowStockService } from '../stock/low-stock.service';
import { StockService } from '../stock/stock.service';
import { StockValuationService } from '../stock/stock-valuation.service';
import { DocumentAlreadyPostedException, InsufficientStockException } from '../../common/exceptions/domain.exceptions';
import { AuditService } from '../audit/audit.service';
import { buildStockAdjustmentAudit } from '../../common/state-machines/inventory-audit';
import { LEDGER_PORT, type LedgerPort } from '../../common/ledger-port/ledger-port';
import { stockValuesByCategory } from '../../common/ledger-port/stock-category';
import { holdSave, rememberSave, replayOr, savedId, saveSlot, type SaveSlot } from '../../common/utils/saves';

@Injectable()
export class DamagedStockService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly stock: StockService,
    private readonly numbers: DocumentNumberService,
    private readonly audit: AuditService,
    private readonly valuation: StockValuationService,
    @Inject(LEDGER_PORT) private readonly ledger: LedgerPort,
    /** B3.7c: absent in unit tests that build the service by hand. */
    @Optional() private readonly serials?: SerialNumbersService,
    /** Absent in hand-built unit tests. */
    @Optional() private readonly lowStock?: LowStockService,
  ) {}

  private async available(tx: Prisma.TransactionClient, shopId: string, productId: string) {
    const s = await tx.stockSummary.findUnique({ where: { shopId_productId: { shopId, productId } } });
    return s?.currentStock ?? new Prisma.Decimal(0);
  }

  async list(user: RequestUser, query: { shop_id?: string; search?: string; cursor?: string; take?: number }) {
    const take = clampTake(query.take);
    if (query.shop_id) assertShopScope(user, query.shop_id);

    const where: Prisma.DamagedStockWhereInput = {
      shop: shopListWhere(user),
      ...(query.shop_id ? { shopId: query.shop_id } : {}),
    };
    // A report names no party but one product, so it is found by its number or by that product.
    const search = searchTerm(query.search);
    if (search) {
      where.OR = [
        { damageNumber: { contains: search, mode: 'insensitive' } },
        { product: { productCode: { contains: search, mode: 'insensitive' } } },
        { product: { description: { contains: search, mode: 'insensitive' } } },
      ];
    }

    const rows = await this.prisma.damagedStock.findMany({
      where,
      take: take + 1,
      ...(query.cursor ? { cursor: { id: query.cursor }, skip: 1 } : {}),
      orderBy: [{ damageDate: 'desc' }, { createdAt: 'desc' }, { id: 'desc' }],
      include: { shop: true, product: true },
    });
    const { items, meta } = buildMeta(rows, take);
    return { data: items, meta };
  }

  /** With a key, a send again gives back the report the first one made. */
  async create(
    user: RequestUser,
    dto: { damageDate: string; shopId: string; productId: string; damagedQuantity: number; reason: string; remarks?: string; serialNumbers?: string[] },
    idempotencyKey?: string,
  ) {
    const slot = saveSlot('damage-report', user, idempotencyKey);
    return replayOr(() => this.madeBefore(user, slot), () => this.createNew(user, dto, slot));
  }

  private async madeBefore(user: RequestUser, slot: SaveSlot | undefined) {
    if (!slot) return null;
    const made = await this.prisma.$transaction(async (tx) => {
      const id = await savedId(tx, slot);
      return id ? tx.damagedStock.findUnique({ where: { id }, include: { product: true, shop: true } }) : null;
    });
    if (made) assertShopScope(user, made.shopId);
    return made;
  }

  private async createNew(
    user: RequestUser,
    dto: { damageDate: string; shopId: string; productId: string; damagedQuantity: number; reason: string; remarks?: string; serialNumbers?: string[] },
    slot: SaveSlot | undefined,
  ) {
    assertShopScope(user, dto.shopId);
    const damageDate = new Date(dto.damageDate);
    assertNotFuture(damageDate);
    if (dto.damagedQuantity <= 0) throw new BadRequestException('Quantity must be > 0');

    return this.prisma.$transaction(async (tx) => {
      const held = await holdSave(tx, slot);
      const made = held ? await tx.damagedStock.findUnique({ where: { id: held }, include: { product: true, shop: true } }) : null;
      // Gone when its draft was deleted since: then it is made anew, as a goods issue and a transfer are.
      if (made) return made;
      const avail = await this.available(tx, dto.shopId, dto.productId);
      if (avail.lt(new Prisma.Decimal(dto.damagedQuantity))) {
        const product = await tx.product.findUnique({ where: { id: dto.productId } });
        throw new InsufficientStockException('Insufficient stock', [
          {
            productId: dto.productId,
            productCode: product?.productCode ?? dto.productId,
            available: avail.toString(),
            requested: String(dto.damagedQuantity),
          },
        ]);
      }

      const damageNumber = await this.numbers.nextConfiguredNumber(tx, {
        shopId: dto.shopId,
        docType: 'DM',
        date: damageDate,
      });

      const created = await tx.damagedStock.create({
        data: {
          damageNumber,
          damageDate,
          shopId: dto.shopId,
          productId: dto.productId,
          damagedQuantity: new Prisma.Decimal(dto.damagedQuantity),
          reason: dto.reason.trim(),
          remarks: dto.remarks?.trim(),
          serialNumbers: cleanSerials(dto.serialNumbers),
          status: DocumentStatus.DRAFT,
          createdById: user.id,
        },
        include: { product: true, shop: true },
      });
      await rememberSave(tx, slot, created.id);
      return created;
    });
  }

  async get(user: RequestUser, id: string) {
    const row = await this.prisma.damagedStock.findUnique({
      where: { id },
      include: { product: true, shop: true },
    });
    if (!row) throw new NotFoundException('Not found');
    assertShopScope(user, row.shopId);
    return row;
  }

  async update(
    user: RequestUser,
    id: string,
    dto: Partial<{ damageDate: string; shopId: string; productId: string; damagedQuantity: number; reason: string; remarks?: string; serialNumbers?: string[] }>,
  ) {
    const existing = await this.get(user, id);
    if (existing.status !== DocumentStatus.DRAFT) throw new BadRequestException('Only DRAFT can be edited');
    if (dto.shopId) assertShopScope(user, dto.shopId);

    const damageDate = dto.damageDate ? new Date(dto.damageDate) : existing.damageDate;
    assertNotFuture(damageDate);

    return this.prisma.$transaction(async (tx) => {
      // Lock the report and look again: one that was posted after the read above is not rewritten.
      const stillDraft = await tx.damagedStock.updateMany({ where: { id, status: DocumentStatus.DRAFT }, data: { updatedById: user.id } });
      if (stillDraft.count === 0) throw new BadRequestException('Only DRAFT can be edited');
      // What is not changed here is as another change has left it meanwhile.
      const now = await tx.damagedStock.findUniqueOrThrow({ where: { id } });

      const qty = dto.damagedQuantity ?? Number(now.damagedQuantity);
      const shopId = dto.shopId ?? now.shopId;
      const productId = dto.productId ?? now.productId;
      if (qty <= 0) throw new BadRequestException('Quantity must be > 0');

      const avail = await this.available(tx, shopId, productId);
      if (avail.lt(new Prisma.Decimal(qty))) {
        const product = await tx.product.findUnique({ where: { id: productId } });
        throw new InsufficientStockException('Insufficient stock', [
          {
            productId,
            productCode: product?.productCode ?? productId,
            available: avail.toString(),
            requested: String(qty),
          },
        ]);
      }

      return tx.damagedStock.update({
        where: { id },
        data: {
          damageDate: dto.damageDate ? damageDate : undefined,
          shopId: dto.shopId ?? undefined,
          productId: dto.productId ?? undefined,
          damagedQuantity: dto.damagedQuantity !== undefined ? new Prisma.Decimal(dto.damagedQuantity) : undefined,
          reason: dto.reason?.trim(),
          remarks: dto.remarks?.trim(),
          serialNumbers: dto.serialNumbers === undefined ? undefined : cleanSerials(dto.serialNumbers),
          updatedById: user.id,
        },
        include: { product: true, shop: true },
      });
    });
  }

  async post(user: RequestUser, id: string) {
    const row = await this.get(user, id);
    if (row.status === DocumentStatus.POSTED) throw new DocumentAlreadyPostedException();
    assertNotFuture(row.damageDate);

    return this.prisma.$transaction(async (tx) => {
      // Claim the report before it is read: a change that is on its way ends first, and what is read then is what leaves the stock.
      const transitioned = await tx.damagedStock.updateMany({
        where: { id, status: DocumentStatus.DRAFT },
        data: { status: DocumentStatus.POSTED, postedAt: new Date(), updatedById: user.id },
      });
      if (transitioned.count === 0) {
        throw new DocumentAlreadyPostedException();
      }
      const fresh = await tx.damagedStock.findUniqueOrThrow({ where: { id } });

      const avail = await this.available(tx, fresh.shopId, fresh.productId);
      if (avail.lt(fresh.damagedQuantity)) {
        const product = await tx.product.findUnique({ where: { id: fresh.productId } });
        throw new InsufficientStockException('Insufficient stock for posting', [
          {
            productId: fresh.productId,
            productCode: product?.productCode ?? fresh.productId,
            available: avail.toString(),
            requested: fresh.damagedQuantity.toString(),
          },
        ]);
      }

      const beforeQty = Number(avail);

      // B3.7c: a serialised product is written off by serial.
      if (this.serials) {
        const shop = await tx.shop.findUnique({ where: { id: fresh.shopId }, select: { companyId: true } });
        if (shop?.companyId && (await this.serials.enabled(shop.companyId, fresh.shopId))) {
          await this.serials.move(tx, {
            companyId: shop.companyId,
            productId: fresh.productId,
            quantity: fresh.damagedQuantity,
            serials: fresh.serialNumbers,
            from: [SerialNumberStatus.IN_STOCK],
            fromShopId: fresh.shopId,
            to: { status: SerialNumberStatus.SCRAPPED },
            event: 'SCRAPPED',
            document: { type: 'DAMAGED_STOCK', id: fresh.id, number: fresh.damageNumber },
            userId: user.id,
            label: fresh.damageNumber,
          });
        }
      }
      // Written-off stock leaves at its cost (consumes FIFO layers too).
      const out = await this.valuation.postOutflow(tx, {
        type: TransactionType.DAMAGE,
        ref: fresh.damageNumber,
        date: fresh.damageDate,
        shopId: fresh.shopId,
        productId: fresh.productId,
        qty: new Prisma.Decimal(fresh.damagedQuantity),
        sourceType: 'GOODS_RETURN',
        sourceId: fresh.id,
        idempotencyKey: `dm:${fresh.id}`,
        userId: user.id,
      });
      // Tell the books the stock was written off, at the cost that left.
      const value = out.movement.value ?? new Prisma.Decimal(0);
      await this.ledger.onStockWrittenOff(tx, {
        kind: 'DAMAGED_STOCK',
        shopId: fresh.shopId,
        userId: user.id,
        damageId: fresh.id,
        damageNumber: fresh.damageNumber,
        damageDate: fresh.damageDate,
        reason: fresh.reason,
        value,
        byCategory: await stockValuesByCategory(tx, [{ productId: fresh.productId, value }]),
      });

      // Capture after quantity for audit
      const afterSummary = await tx.stockSummary.findUnique({
        where: { shopId_productId: { shopId: fresh.shopId, productId: fresh.productId } },
      });
      const afterQty = Number(afterSummary?.currentStock ?? 0);
      const delta = -Number(fresh.damagedQuantity);

      const posted = await tx.damagedStock.findUniqueOrThrow({
        where: { id },
        include: { product: true, shop: true },
      });

      // Log stock adjustment audit
      const shop = await tx.shop.findUnique({ where: { id: posted.shopId }, select: { companyId: true } });
      if (shop?.companyId) {
        await this.audit.log(
          buildStockAdjustmentAudit({
            companyId: shop.companyId,
            userId: user.id,
            productId: fresh.productId,
            warehouseId: fresh.shopId,
            adjustmentType: 'LOSS',
            reason: fresh.reason,
            beforeQty,
            delta,
            afterQty,
            referenceNo: fresh.damageNumber,
          }),
          tx,
        );
      }

      await this.audit.logTenant(
        user,
        {
          action: AuditAction.POST,
          entityType: 'DAMAGED_STOCK',
          entityId: posted.id,
          newValues: {
            damageNumber: posted.damageNumber,
            status: posted.status,
            damagedQuantity: posted.damagedQuantity.toString(),
          },
        },
        tx,
      );
      await this.lowStock?.announce(tx, { shopId: fresh.shopId, userId: user.id, document: { type: 'DAMAGED_STOCK', number: fresh.damageNumber }, left: [{ productId: fresh.productId, quantity: fresh.damagedQuantity }] });
      return posted;
    });
  }

  /** Takes a draft away. Nothing has left the stock yet. */
  async remove(user: RequestUser, id: string) {
    const existing = await this.get(user, id);
    if (existing.status !== DocumentStatus.DRAFT) throw new BadRequestException('Only DRAFT can be deleted');
    // Conditional on the status, so a post that commits in between is never deleted.
    const deleted = await this.prisma.damagedStock.deleteMany({ where: { id, status: DocumentStatus.DRAFT } });
    if (deleted.count === 0) throw new BadRequestException('Only DRAFT can be deleted');
    await this.audit.logTenant(user, {
      action: AuditAction.DELETE,
      entityType: 'DAMAGED_STOCK',
      entityId: id,
      oldValues: { damageNumber: existing.damageNumber, shopId: existing.shopId, status: existing.status },
    });
    return { ok: true };
  }

  async print(user: RequestUser, id: string) {
    const row = await this.get(user, id);
    const tpl = Handlebars.compile(`<!doctype html><html><head><meta charset="utf-8"><title>{{no}}</title>
      <style>body{font-family:Arial;padding:24px}</style></head><body>
      <h2>Damaged Stock {{no}}</h2>
      <p>Date: {{d}} | Shop: {{shop}} | Product: {{code}} | Qty: {{this.qty}}</p>
      <p>Reason: {{reason}}</p>
      </body></html>`);
    return tpl({
      no: row.damageNumber,
      d: row.damageDate.toISOString().slice(0, 10),
      shop: row.shop.shopName,
      code: row.product.productCode,
      qty: row.damagedQuantity.toString(),
      reason: row.reason,
    });
  }
}

