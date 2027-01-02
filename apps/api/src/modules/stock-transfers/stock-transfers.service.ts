import { SerialNumbersService, cleanSerials } from '../serials/serial-numbers.service';
import { BadRequestException, ForbiddenException, Inject, Injectable, NotFoundException, Optional } from '@nestjs/common';
import { AuditAction, CostingMethod, DocumentStatus, Prisma, SerialNumberStatus, TransactionType } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import type { RequestUser } from '../../common/types/request-user';
import { assertShopScope, shopListWhere } from '../../common/utils/shop-scope';
import { MaterialRequestLinksService } from '../material-requests/links/material-request-links.service';
import { buildMeta, clampTake } from '../../common/utils/pagination';
import { searchTerm } from '../../common/utils/list-search';
import { assertIdempotentPayload, getIdempotentResult, idempotencyFingerprint, setIdempotentResult } from '../../common/utils/idempotency';
import { assertNotFuture } from '../../common/utils/date-guards';
import { runSerializableTxWithRetry } from '../../common/utils/serializable-tx';
import { DocumentNumberService } from '../stock/document-number.service';
import { LowStockService } from '../stock/low-stock.service';
import { StockService } from '../stock/stock.service';
import { StockValuationService } from '../stock/stock-valuation.service';
import { DocumentAlreadyPostedException, InsufficientStockException } from '../../common/exceptions/domain.exceptions';
import { AuditService } from '../audit/audit.service';
import { buildTransferStockAudit } from '../../common/state-machines/inventory-audit';
import type { CreateStockTransferDto } from './dto/create-stock-transfer.dto';
import { LEDGER_PORT, type LedgerPort } from '../../common/ledger-port/ledger-port';
import { stockValuesByCategory } from '../../common/ledger-port/stock-category';
import type { ListStockTransfersDto } from './dto/list-stock-transfers.dto';
import type { UpdateStockTransferDto } from './dto/update-stock-transfer.dto';
import {
  assertProductsInShopCompany,
  isReplayedPost,
  postIdempotency,
  postIdempotencyResult,
} from '../stock/stock-document-guards';

type StockTransferListRow = Prisma.StockTransferHeaderGetPayload<{
  include: {
    fromShop: true;
    toShop: true;
    _count: { select: { items: true } };
  };
}>;

@Injectable()
export class StockTransfersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly stock: StockService,
    private readonly numbers: DocumentNumberService,
    private readonly audit: AuditService,
    private readonly valuation: StockValuationService,
    @Inject(LEDGER_PORT) private readonly ledger: LedgerPort,
    private readonly materialRequests: MaterialRequestLinksService,
    /** B3.7d: absent in unit tests that build the service by hand. */
    @Optional() private readonly serials?: SerialNumbersService,
    /** Absent in hand-built unit tests. */
    @Optional() private readonly lowStock?: LowStockService,
  ) {}

  private serializeListRow(row: StockTransferListRow) {
    return {
      id: row.id,
      transferNumber: row.transferNumber,
      transferDate: row.transferDate.toISOString().slice(0, 10),
      fromShopId: row.fromShopId,
      toShopId: row.toShopId,
      fromStorageLocationId: row.fromStorageLocationId,
      toStorageLocationId: row.toStorageLocationId,
      status: row.status,
      notes: row.notes,
      postedAt: row.postedAt?.toISOString() ?? null,
      createdAt: row.createdAt.toISOString(),
      updatedAt: row.updatedAt.toISOString(),
      itemCount: row._count.items,
      fromShop: row.fromShop
        ? {
            id: row.fromShop.id,
            shopName: row.fromShop.shopName,
            shopNumber: row.fromShop.shopNumber,
          }
        : undefined,
      toShop: row.toShop
        ? {
            id: row.toShop.id,
            shopName: row.toShop.shopName,
            shopNumber: row.toShop.shopNumber,
          }
        : undefined,
    };
  }

  /** Stock on hand of each product in the shop, for all of a document's lines at once. */
  private available(tx: Prisma.TransactionClient, shopId: string, lines: Array<{ productId: string }>) {
    return this.stock.resolveBalances(tx, shopId, lines.map((line) => line.productId));
  }

  private userCanAccessShop(user: RequestUser, shopId: string): boolean {
    try {
      assertShopScope(user, shopId);
      return true;
    } catch {
      return false;
    }
  }

  private assertTransferReadable(user: RequestUser, fromShopId: string, toShopId: string) {
    if (!this.userCanAccessShop(user, fromShopId) && !this.userCanAccessShop(user, toShopId)) {
      throw new ForbiddenException('Shop scope mismatch');
    }
  }

  private async assertSameCompanyShops(
    tx: Prisma.TransactionClient,
    fromShopId: string,
    toShopId: string,
  ) {
    const shops = await tx.shop.findMany({
      where: { id: { in: [fromShopId, toShopId] } },
      select: { id: true, companyId: true },
    });
    if (shops.length !== 2) {
      throw new BadRequestException('Invalid shop selection');
    }
    const [fromShop, toShop] = shops.sort((a, b) => a.id.localeCompare(b.id));
    if (fromShop.companyId !== toShop.companyId) {
      throw new BadRequestException('Transfers are only allowed between shops in the same company');
    }
  }

  private async assertStorageLocation(
    tx: Prisma.TransactionClient,
    storageLocationId: string | undefined,
    shopId: string,
    label: 'from' | 'to',
  ) {
    if (!storageLocationId) return;
    const location = await tx.storageLocation.findUnique({ where: { id: storageLocationId } });
    if (!location || location.shopId !== shopId || !location.isActive) {
      throw new BadRequestException(`Invalid ${label} storage location`);
    }
  }

  async list(user: RequestUser, query: ListStockTransfersDto) {
    const take = clampTake(query.take);
    if (query.from_shop_id) assertShopScope(user, query.from_shop_id);
    if (query.to_shop_id) assertShopScope(user, query.to_shop_id);

    const shopScope = shopListWhere(user);
    const where: Prisma.StockTransferHeaderWhereInput = {
      OR: [{ fromShop: shopScope }, { toShop: shopScope }],
      ...(query.from_shop_id ? { fromShopId: query.from_shop_id } : {}),
      ...(query.to_shop_id ? { toShopId: query.to_shop_id } : {}),
    };
    if (query.status) where.status = query.status;
    if (query.date_from || query.date_to) {
      where.transferDate = {};
      if (query.date_from) where.transferDate.gte = new Date(query.date_from);
      if (query.date_to) where.transferDate.lte = new Date(query.date_to);
    }
    const search = searchTerm(query.search);
    if (search) {
      // Beside the OR above, which keeps the list to this person's shops.
      where.AND = {
        OR: [
          { transferNumber: { contains: search, mode: 'insensitive' } },
          { fromShop: { shopName: { contains: search, mode: 'insensitive' } } },
          { toShop: { shopName: { contains: search, mode: 'insensitive' } } },
        ],
      };
    }

    const rows = await this.prisma.stockTransferHeader.findMany({
      where,
      take: take + 1,
      ...(query.cursor ? { cursor: { id: query.cursor }, skip: 1 } : {}),
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      include: {
        fromShop: true,
        toShop: true,
        _count: { select: { items: true } },
      },
    });
    const { items, meta } = buildMeta(rows, take);
    return { data: items.map((row) => this.serializeListRow(row)), meta };
  }

  async create(user: RequestUser, dto: CreateStockTransferDto) {
    assertShopScope(user, dto.fromShopId);
    assertShopScope(user, dto.toShopId);
    if (dto.fromShopId === dto.toShopId) {
      throw new BadRequestException('Source and destination shops must differ');
    }

    const transferDate = new Date(dto.transferDate);
    assertNotFuture(transferDate);
    for (const line of dto.items) {
      if (line.quantity <= 0) throw new BadRequestException('Line quantities must be > 0');
    }

    const idempotencyScope = user.companyId
      ? `company:${user.companyId}`
      : user.shopId
        ? `shop:${user.shopId}`
        : 'global';
    const idempotencyCacheKey = dto.idempotencyKey?.trim()
      ? `st:create:${dto.idempotencyKey.trim()}`
      : undefined;
    // The key itself is not part of the payload it guards.
    const fingerprint = idempotencyFingerprint({ ...dto, idempotencyKey: undefined });

    // Serializable, like goods receipt / goods issue create: two concurrent requests
    // with the same key cannot both miss the replay record and create two transfers
    // (the loser retries and replays). A broken replay store fails the request
    // rather than silently creating a duplicate.
    return runSerializableTxWithRetry(this.prisma, async (tx) => {
      const existing = await getIdempotentResult<{ stId: string; fingerprint?: string }>(
        tx,
        idempotencyCacheKey,
        idempotencyScope,
      );
      assertIdempotentPayload(existing, fingerprint);
      if (existing?.stId) {
        const prior = await tx.stockTransferHeader.findUnique({
          where: { id: existing.stId },
          include: {
            items: { include: { product: true } },
            fromShop: true,
            toShop: true,
            fromStorageLocation: true,
            toStorageLocation: true,
          },
        });
        if (prior) {
          this.assertTransferReadable(user, prior.fromShopId, prior.toShopId);
          return prior;
        }
      }

      await this.assertSameCompanyShops(tx, dto.fromShopId, dto.toShopId);
      await this.assertStorageLocation(tx, dto.fromStorageLocationId, dto.fromShopId, 'from');
      await this.assertStorageLocation(tx, dto.toStorageLocationId, dto.toShopId, 'to');
      await assertProductsInShopCompany(tx, dto.fromShopId, dto.items.map((line) => line.productId));
      // B3.3c: the material request (to move goods to the destination shop) it fills.
      const materialRequestId = await this.materialRequests.resolve(tx, { companyId: user.companyId ?? '', materialRequestId: dto.materialRequestId, purpose: 'TRANSFER', shopId: dto.toShopId });

      const transferNumber = await this.numbers.nextShopScopedNumber(tx, {
        shopId: dto.fromShopId,
        docType: 'ST',
        basePrefix: 'ST',
        date: transferDate,
      });

      const lines = dto.items.map((line) => ({
        productId: line.productId,
        quantity: new Prisma.Decimal(line.quantity),
        uom: line.uom,
        serialNumbers: cleanSerials(line.serialNumbers),
      }));

      const header = await tx.stockTransferHeader.create({
        data: {
          transferNumber,
          transferDate,
          fromShopId: dto.fromShopId,
          toShopId: dto.toShopId,
          fromStorageLocationId: dto.fromStorageLocationId ?? null,
          toStorageLocationId: dto.toStorageLocationId ?? null,
          notes: dto.notes?.trim(),
          materialRequestId,
          status: DocumentStatus.DRAFT,
          createdById: user.id,
          items: { create: lines },
        },
        include: {
          items: { include: { product: true } },
          fromShop: true,
          toShop: true,
          fromStorageLocation: true,
          toStorageLocation: true,
        },
      });

      if (materialRequestId) await this.materialRequests.refresh(tx, materialRequestId);
      await this.audit.logTenant(
        user,
        {
          action: AuditAction.CREATE,
          entityType: 'STOCK_TRANSFER',
          entityId: header.id,
          newValues: {
            transferNumber: header.transferNumber,
            fromShopId: header.fromShopId,
            toShopId: header.toShopId,
            itemCount: dto.items.length,
          },
        },
        tx,
      );

      await setIdempotentResult(
        tx,
        idempotencyCacheKey,
        { stId: header.id, fingerprint },
        user.id,
        idempotencyScope,
      );

      return header;
    });
  }

  async get(user: RequestUser, id: string) {
    const transfer = await this.prisma.stockTransferHeader.findUnique({
      where: { id },
      include: {
        items: { include: { product: true } },
        fromShop: true,
        toShop: true,
        fromStorageLocation: true,
        toStorageLocation: true,
      },
    });
    if (!transfer) throw new NotFoundException('Stock transfer not found');
    this.assertTransferReadable(user, transfer.fromShopId, transfer.toShopId);
    return transfer;
  }

  /**
   * Edits a draft. Nothing has moved yet, so its plants, storage locations, date, notes and lines can all change; lines
   * sent replace the old ones whole. Like making, posting and deleting one, it needs both shops, the old and the new.
   * A posted transfer stays as it is. One made from a material request keeps the shop the request asked for.
   */
  async update(user: RequestUser, id: string, dto: UpdateStockTransferDto) {
    const existing = await this.get(user, id);
    assertShopScope(user, existing.fromShopId);
    assertShopScope(user, existing.toShopId);
    if (existing.status !== DocumentStatus.DRAFT) throw new BadRequestException('Only DRAFT can be edited');

    const fromShopId = dto.fromShopId ?? existing.fromShopId;
    const toShopId = dto.toShopId ?? existing.toShopId;
    assertShopScope(user, fromShopId);
    assertShopScope(user, toShopId);
    if (fromShopId === toShopId) throw new BadRequestException('Source and destination shops must differ');
    if (existing.materialRequestId && toShopId !== existing.toShopId) {
      throw new BadRequestException('This transfer fills a material request, so it keeps going to the shop that asked for it');
    }
    // A plant that changes takes its storage location with it, unless a new one is given.
    const fromStorageLocationId =
      dto.fromStorageLocationId !== undefined ? dto.fromStorageLocationId || null : fromShopId === existing.fromShopId ? existing.fromStorageLocationId : null;
    const toStorageLocationId =
      dto.toStorageLocationId !== undefined ? dto.toStorageLocationId || null : toShopId === existing.toShopId ? existing.toStorageLocationId : null;
    const transferDate = dto.transferDate ? new Date(dto.transferDate) : existing.transferDate;
    assertNotFuture(transferDate);
    for (const line of dto.items ?? []) {
      if (line.quantity <= 0) throw new BadRequestException('Line quantities must be > 0');
    }

    return runSerializableTxWithRetry(this.prisma, async (tx) => {
      // Conditional on the status, so a post that commits in between keeps the lines it moved.
      const stillDraft = await tx.stockTransferHeader.updateMany({ where: { id, status: DocumentStatus.DRAFT }, data: { updatedById: user.id } });
      if (stillDraft.count === 0) throw new BadRequestException('Only DRAFT can be edited');

      await this.assertSameCompanyShops(tx, fromShopId, toShopId);
      await this.assertStorageLocation(tx, fromStorageLocationId ?? undefined, fromShopId, 'from');
      await this.assertStorageLocation(tx, toStorageLocationId ?? undefined, toShopId, 'to');
      const productIds = (dto.items ?? existing.items).map((line) => line.productId);
      await assertProductsInShopCompany(tx, fromShopId, productIds);

      if (dto.items) {
        await tx.stockTransferItem.deleteMany({ where: { transferId: id } });
        await tx.stockTransferItem.createMany({
          data: dto.items.map((line) => ({
            transferId: id,
            productId: line.productId,
            quantity: new Prisma.Decimal(line.quantity),
            uom: line.uom,
            serialNumbers: cleanSerials(line.serialNumbers),
          })),
        });
      }

      const updated = await tx.stockTransferHeader.update({
        where: { id },
        data: {
          fromShopId,
          toShopId,
          fromStorageLocationId,
          toStorageLocationId,
          transferDate,
          ...(dto.notes !== undefined ? { notes: dto.notes.trim() || null } : {}),
          updatedById: user.id,
        },
        include: {
          items: { include: { product: true } },
          fromShop: true,
          toShop: true,
          fromStorageLocation: true,
          toStorageLocation: true,
        },
      });

      if (existing.materialRequestId) await this.materialRequests.refresh(tx, existing.materialRequestId);
      await this.audit.logTenant(
        user,
        {
          action: AuditAction.UPDATE,
          entityType: 'STOCK_TRANSFER',
          entityId: id,
          oldValues: {
            fromShopId: existing.fromShopId,
            toShopId: existing.toShopId,
            transferDate: existing.transferDate.toISOString().slice(0, 10),
            itemCount: existing.items.length,
          },
          newValues: {
            fromShopId: updated.fromShopId,
            toShopId: updated.toShopId,
            transferDate: updated.transferDate.toISOString().slice(0, 10),
            itemCount: updated.items.length,
          },
        },
        tx,
      );
      return updated;
    });
  }

  async post(user: RequestUser, id: string, idempotencyKey?: string, serialLines: { itemId: string; serialNumbers: string[] }[] = []) {
    const header = await this.get(user, id);
    // Posting moves stock out of one plant and into the other: both must be the user's.
    assertShopScope(user, header.fromShopId);
    assertShopScope(user, header.toShopId);
    const idem = postIdempotency(user, 'stock-transfer', id, idempotencyKey);
    if (header.status === DocumentStatus.POSTED) {
      // A retried post (same client key) gets the posted transfer, not a conflict.
      if (await isReplayedPost(this.prisma, idem)) return header;
      throw new DocumentAlreadyPostedException();
    }
    assertNotFuture(header.transferDate);

    try {
      return await this.postInTransaction(user, id, idem, serialLines);
    } catch (error) {
      // Lost the race to a concurrent post carrying the same key: that post committed first.
      if (error instanceof DocumentAlreadyPostedException && (await isReplayedPost(this.prisma, idem))) {
        return this.get(user, id);
      }
      throw error;
    }
  }

  private async postInTransaction(user: RequestUser, id: string, idem: ReturnType<typeof postIdempotency>, serialLines: { itemId: string; serialNumbers: string[] }[] = []) {
    return runSerializableTxWithRetry(this.prisma, async (tx) => {
      const fresh = await tx.stockTransferHeader.findUnique({
        where: { id },
        include: { items: true },
      });
      if (!fresh || fresh.status !== DocumentStatus.DRAFT) {
        throw new DocumentAlreadyPostedException();
      }
      // B3.7d: serials given at post (a draft made without them, e.g. from a material request) are kept on its lines.
      for (const given of serialLines) {
        const line = fresh.items.find((item) => item.id === given.itemId);
        if (!line) throw new BadRequestException('A serial line is not one of this transfer’s lines');
        line.serialNumbers = cleanSerials(given.serialNumbers);
        await tx.stockTransferItem.update({ where: { id: line.id }, data: { serialNumbers: line.serialNumbers } });
      }

      await this.assertSameCompanyShops(tx, fresh.fromShopId, fresh.toShopId);

      const failures: { productId: string; productCode: string; available: string; requested: string }[] = [];
      const onHand = await this.available(tx, fresh.fromShopId, fresh.items);
      const short = fresh.items.filter((line) => (onHand.get(line.productId) ?? new Prisma.Decimal(0)).lt(line.quantity));
      if (short.length) {
        const products = await tx.product.findMany({ where: { id: { in: short.map((line) => line.productId) } }, select: { id: true, productCode: true } });
        const codeOf = new Map(products.map((product) => [product.id, product.productCode]));
        for (const line of short) {
          failures.push({
            productId: line.productId,
            productCode: codeOf.get(line.productId) ?? line.productId,
            available: (onHand.get(line.productId) ?? new Prisma.Decimal(0)).toString(),
            requested: line.quantity.toString(),
          });
        }
      }
      if (failures.length) {
        throw new InsufficientStockException('Insufficient stock for posting', failures);
      }

      // Capture before quantities for both shops
      const beforeQtyMapFrom = new Map<string, number>();
      const beforeQtyMapTo = new Map<string, number>();
      const summaries = await tx.stockSummary.findMany({
        where: { shopId: { in: [fresh.fromShopId, fresh.toShopId] }, productId: { in: fresh.items.map((line) => line.productId) } },
        select: { shopId: true, productId: true, currentStock: true },
      });
      for (const summary of summaries) {
        (summary.shopId === fresh.fromShopId ? beforeQtyMapFrom : beforeQtyMapTo).set(summary.productId, Number(summary.currentStock));
      }

      const transitioned = await tx.stockTransferHeader.updateMany({
        where: { id, status: DocumentStatus.DRAFT },
        data: { status: DocumentStatus.POSTED, postedAt: new Date(), updatedById: user.id },
      });
      if (transitioned.count === 0) {
        throw new DocumentAlreadyPostedException();
      }

      const shops = await tx.shop.findMany({
        where: { id: { in: [fresh.fromShopId, fresh.toShopId] } },
        select: { id: true, companyId: true, costingMethod: true },
      });
      const companyId = shops[0]?.companyId;
      const methodOf = (shopId: string) =>
        shops.find((s) => s.id === shopId)?.costingMethod ?? CostingMethod.AVERAGE;

      let valueOut = new Prisma.Decimal(0);
      let valueIn = new Prisma.Decimal(0);
      // The values by product on each side, so the books can split the stock account by category.
      const outByProduct = new Map<string, Prisma.Decimal>();
      const inByProduct = new Map<string, Prisma.Decimal>();
      // B3.7d: a serialised product moves by serial, to the destination shop and storage location.
      const serialsCompany = this.serials ? await this.serials.companyFor(tx, fresh.fromShopId) : null;
      for (const line of fresh.items) {
        if (serialsCompany) {
          await this.serials!.move(tx, {
            companyId: serialsCompany,
            productId: line.productId,
            quantity: line.quantity,
            serials: line.serialNumbers,
            from: [SerialNumberStatus.IN_STOCK],
            fromShopId: fresh.fromShopId,
            to: { status: SerialNumberStatus.IN_STOCK, shopId: fresh.toShopId, storageLocationId: fresh.toStorageLocationId ?? null },
            event: 'TRANSFERRED',
            document: { type: 'STOCK_TRANSFER', id: fresh.id, number: fresh.transferNumber },
            userId: user.id,
            label: fresh.transferNumber,
          });
        }
        const qty = new Prisma.Decimal(line.quantity);
        // Stock leaves the source at its cost and arrives at the destination
        // at that same cost, so both plants' valuation stays right.
        const out = await this.valuation.postOutflow(tx, {
          type: TransactionType.STOCK_TRANSFER_OUT,
          ref: fresh.transferNumber,
          date: fresh.transferDate,
          shopId: fresh.fromShopId,
          productId: line.productId,
          qty,
          method: methodOf(fresh.fromShopId),
          sourceType: 'STOCK_TRANSFER',
          sourceId: fresh.id,
          sourceLineId: line.id,
          idempotencyKey: `st:out:${fresh.id}:${line.id}`,
          userId: user.id,
        });
        // The destination needs a product/plant row to show and reorder it.
        await tx.productPlant.createMany({
          data: [{ productId: line.productId, shopId: fresh.toShopId, createdById: user.id }],
          skipDuplicates: true,
        });
        // Arrives at the exact cost that left the source (4-decimal unit cost).
        const arrived = await this.valuation.postInflow(tx, {
          type: TransactionType.STOCK_TRANSFER_IN,
          ref: fresh.transferNumber,
          date: fresh.transferDate,
          shopId: fresh.toShopId,
          productId: line.productId,
          qty,
          unitCost: qty.gt(0) ? out.totalCost.div(qty) : out.unitCost,
          method: methodOf(fresh.toShopId),
          sourceType: 'STOCK_TRANSFER',
          sourceId: fresh.id,
          sourceLineId: line.id,
          idempotencyKey: `st:in:${fresh.id}:${line.id}`,
          userId: user.id,
        });
        valueOut = valueOut.add(out.movement.value ?? 0);
        valueIn = valueIn.add(arrived.movement.value ?? 0);
        outByProduct.set(line.productId, (outByProduct.get(line.productId) ?? new Prisma.Decimal(0)).add(out.movement.value ?? 0));
        inByProduct.set(line.productId, (inByProduct.get(line.productId) ?? new Prisma.Decimal(0)).add(arrived.movement.value ?? 0));

        // Capture after quantities for audit
        const afterFromSummary = await tx.stockSummary.findUnique({
          where: { shopId_productId: { shopId: fresh.fromShopId, productId: line.productId } },
        });
        const afterToSummary = await tx.stockSummary.findUnique({
          where: { shopId_productId: { shopId: fresh.toShopId, productId: line.productId } },
        });
        const beforeFromQty = beforeQtyMapFrom.get(line.productId) ?? 0;
        const afterFromQty = Number(afterFromSummary?.currentStock ?? 0);
        const beforeToQty = beforeQtyMapTo.get(line.productId) ?? 0;
        const afterToQty = Number(afterToSummary?.currentStock ?? 0);

        // Log transfer stock audit
        if (companyId) {
          await this.audit.log(
            buildTransferStockAudit({
              companyId,
              userId: user.id,
              productId: line.productId,
              fromWarehouse: fresh.fromShopId,
              toWarehouse: fresh.toShopId,
              qty: Number(line.quantity),
              beforeFromQty,
              afterFromQty,
              beforeToQty,
              afterToQty,
              referenceNo: fresh.transferNumber,
            }),
            tx,
          );
        }
      }

      // Tell the books: each side is what that shop's stock ledger recorded (the rounding paisa between them is theirs).
      await this.ledger.onStockTransferred(tx, {
        fromShopId: fresh.fromShopId,
        toShopId: fresh.toShopId,
        userId: user.id,
        transferId: fresh.id,
        transferNumber: fresh.transferNumber,
        transferDate: fresh.transferDate,
        valueOut,
        valueIn,
        outByCategory: await stockValuesByCategory(tx, [...outByProduct].map(([productId, value]) => ({ productId, value }))),
        inByCategory: await stockValuesByCategory(tx, [...inByProduct].map(([productId, value]) => ({ productId, value }))),
      });

      const posted = await tx.stockTransferHeader.findUniqueOrThrow({
        where: { id },
        include: {
          items: { include: { product: true } },
          fromShop: true,
          toShop: true,
          fromStorageLocation: true,
          toStorageLocation: true,
        },
      });
      await this.audit.logTenant(
        user,
        {
          action: AuditAction.POST,
          entityType: 'STOCK_TRANSFER',
          entityId: posted.id,
          newValues: {
            transferNumber: posted.transferNumber,
            status: posted.status,
            itemCount: posted.items.length,
            fromShopId: posted.fromShopId,
            toShopId: posted.toShopId,
          },
        },
        tx,
      );
      await setIdempotentResult(tx, idem.key, postIdempotencyResult(idem), user.id, idem.scope);
      // The shop it leaves. In the other one the goods have just come.
      await this.lowStock?.announce(tx, { shopId: fresh.fromShopId, userId: user.id, document: { type: 'STOCK_TRANSFER', number: fresh.transferNumber }, left: fresh.items });
      return posted;
    });
  }

  /**
   * Takes a draft away. Like making and posting one, this needs both shops. A draft counts on the material request it was
   * made from as ordered, so the request is counted again and is open once more.
   */
  async remove(user: RequestUser, id: string) {
    const existing = await this.get(user, id);
    assertShopScope(user, existing.fromShopId);
    assertShopScope(user, existing.toShopId);
    if (existing.status !== DocumentStatus.DRAFT) throw new BadRequestException('Only DRAFT can be deleted');
    return runSerializableTxWithRetry(this.prisma, async (tx) => {
      // Conditional on the status, so a post that commits in between is never deleted.
      const deleted = await tx.stockTransferHeader.deleteMany({ where: { id, status: DocumentStatus.DRAFT } });
      if (deleted.count === 0) throw new BadRequestException('Only DRAFT can be deleted');
      if (existing.materialRequestId) await this.materialRequests.refresh(tx, existing.materialRequestId);
      await this.audit.logTenant(
        user,
        {
          action: AuditAction.DELETE,
          entityType: 'STOCK_TRANSFER',
          entityId: id,
          oldValues: { transferNumber: existing.transferNumber, fromShopId: existing.fromShopId, toShopId: existing.toShopId, status: existing.status },
        },
        tx,
      );
      return { ok: true };
    });
  }
}
