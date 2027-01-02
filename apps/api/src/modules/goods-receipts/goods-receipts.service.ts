import { SerialNumbersService, cleanSerials } from '../serials/serial-numbers.service';
import { ONE_TIME_SUPPLIER_SELECT, type OneTimeSupplierFields } from '../../common/utils/casual-parties';
import { BadRequestException, Inject, Injectable, Logger, NotFoundException, Optional } from '@nestjs/common';
import { AuditAction, CostingMethod, DocumentEmailTrigger, DocumentStatus, Prisma, TransactionType } from '@prisma/client';
import { NotificationService } from '../notifications/services/notification.service';
import * as Handlebars from 'handlebars';
import { formatEmailDate, formatEmailMoney } from '../../common/mail/email-formatters';
import type { GoodsReceiptSupplierEmailContent } from '../../common/mail/transactional-email.templates';
import { DocumentPdfService } from '../../common/pdf/document-pdf.service';
import { PrismaService } from '../../prisma/prisma.service';
import type { RequestUser } from '../../common/types/request-user';
import { assertCompanyId } from '../../common/utils/assert-company-id';
import { assertShopScope, shopListWhere } from '../../common/utils/shop-scope';
import { buildMeta, clampTake } from '../../common/utils/pagination';
import { searchTerm } from '../../common/utils/list-search';
import { assertNotFuture } from '../../common/utils/date-guards';
import { DocumentNumberService } from '../stock/document-number.service';
import { StockService } from '../stock/stock.service';
import { CostingService } from '../stock/costing.service';
import { LEDGER_PORT, type LedgerPort } from '../../common/ledger-port/ledger-port';
import { stockValuesByCategory } from '../../common/ledger-port/stock-category';
import { DocumentAlreadyPostedException } from '../../common/exceptions/domain.exceptions';
import { AuditService } from '../audit/audit.service';
import { runSerializableTxWithRetry } from '../../common/utils/serializable-tx';
import { assertIdempotentPayload, getIdempotentResult, idempotencyFingerprint, setIdempotentResult } from '../../common/utils/idempotency';
import { CreateGoodsReceiptDto } from './dto/create-goods-receipt.dto';
import { UpdateGoodsReceiptDto } from './dto/update-goods-receipt.dto';
import type { GoodsReceiptLineDto } from './dto/create-goods-receipt.dto';
import { convertLine, loadProductUnits, stockUnitCost, unitsAsOrdered, type ConvertedLine } from '../units/unit-conversion';
import { unitCode } from '../units/units.service';
import { EmailNotificationsService } from '../email-notifications/email-notifications.service';
import { goodsReceiptSupplierDefaults } from '../email-notifications/email-notifications.outbound';
import { documentRecipient, sendExtras, type DocumentSendOptions } from '../document-email/document-email.compose';
import { DocumentEmailService } from '../document-email/document-email.service';
import { assertGrAction } from '../../common/state-machines/assert-action';
import { assertGrTransition } from '../../common/state-machines/assert-transition';
import { GrAction } from '../../common/state-machines/document-actions';
import { buildStatusTransitionAudit } from '../../common/state-machines/document-audit';
import { buildReceiveGoodsAudit } from '../../common/state-machines/inventory-audit';
import { assertGrMutationAllowed } from '../../common/utils/procurement-downstream';
import { OutboxService } from '../../common/event-platform/outbox.service';
import { orderProgress, RETURN_HAS_LEFT } from '../../common/purchasing/order-progress';
import { customFieldsInput } from '../../common/config/custom-field-values';
import { withCustomFieldFilter } from '../../common/config/custom-field-values';
import {
  assertProductsInShopCompany,
  isReplayedPost,
  postIdempotency,
  postIdempotencyResult,
} from '../stock/stock-document-guards';

@Injectable()
export class GoodsReceiptsService {
  private readonly logger = new Logger(GoodsReceiptsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly stock: StockService,
    private readonly numbers: DocumentNumberService,
    private readonly audit: AuditService,
    private readonly costing: CostingService,
    private readonly emailNotifications: EmailNotificationsService,
    private readonly documentPdf: DocumentPdfService,
    private readonly documentEmail: DocumentEmailService,
    private readonly notifications: NotificationService,
    private readonly outbox: OutboxService,
    @Inject(LEDGER_PORT) private readonly ledger: LedgerPort,
    /** B3.7a: absent in unit tests that build the service by hand. */
    @Optional() private readonly serials?: SerialNumbersService,
  ) {}

  private async assertStorageLocationsForShop(
    shopId: string,
    items: Array<{ storageLocationId: string }>,
  ) {
    const valid = await this.activeLocations(this.prisma, shopId, items);
    if (items.some((line) => !valid.has(line.storageLocationId))) {
      throw new BadRequestException('Invalid storage location for this plant');
    }
  }

  /** Which of the lines' storage locations are active ones of this shop. */
  private async activeLocations(
    db: Pick<Prisma.TransactionClient, 'storageLocation'>,
    shopId: string,
    items: Array<{ storageLocationId: string | null }>,
  ): Promise<Set<string>> {
    const ids = [...new Set(items.map((line) => line.storageLocationId).filter((id): id is string => Boolean(id)))];
    if (!ids.length) return new Set();
    const locations = await db.storageLocation.findMany({ where: { id: { in: ids }, shopId, isActive: true }, select: { id: true } });
    return new Set(locations.map((location) => location.id));
  }

  /**
   * B3.1b: the lines in the stock unit; a line entered in another unit of its product is converted. Against an order the order's sizes count,
   * and of a receipt that is changed its own: a line that nobody touched comes back as it was, whatever became of the product's box meanwhile.
   */
  private async stockLines(tx: Prisma.TransactionClient, user: RequestUser, items: GoodsReceiptLineDto[], { purchaseOrderId, saved = [] }: { purchaseOrderId: string | null; saved?: Parameters<typeof unitsAsOrdered>[1] }) {
    let units = await loadProductUnits(tx, assertCompanyId(user), items.map((i) => i.productId));
    const inOthers = items.filter(({ productId, uom }) => units.has(productId) && unitCode(uom) !== units.get(productId)!.stockCode);
    if (purchaseOrderId && inOthers.length) {
      const ordered = await tx.purchaseOrderItem.findMany({
        where: { poHeaderId: purchaseOrderId, productId: { in: inOthers.map((i) => i.productId) } },
        select: { productId: true, entryUom: true, entryFactor: true },
      });
      units = unitsAsOrdered(units, ordered);
    }
    units = unitsAsOrdered(units, saved);
    return items.map((input, index) => ({
      input,
      line: convertLine(units.get(input.productId), { quantity: input.quantity, uom: input.uom, rate: input.purchaseRate }, `Line ${index + 1}`),
    }));
  }

  private lineData(user: RequestUser, { input, line }: { input: GoodsReceiptLineDto; line: ConvertedLine }) {
    return {
      productId: input.productId,
      quantity: line.quantity,
      uom: line.uom,
      purchaseRate: line.rate,
      lineValue: line.lineValue,
      ...(line.entry ?? {}),
      batchNumber: input.batchNumber?.trim() || null,
      serialNumber: input.serialNumber?.trim() || null,
      serialNumbers: cleanSerials(input.serialNumbers),
      expiryDate: input.expiryDate ? new Date(input.expiryDate) : null,
      storageLocationId: input.storageLocationId ?? null,
      createdById: user.id,
    };
  }

  private async validateAgainstPurchaseOrder(
    tx: Prisma.TransactionClient,
    headerId: string | null,
    purchaseOrderId: string,
    items: Array<{ productId: string; quantity: Prisma.Decimal }>,
    shopId: string,
  ) {
    // Serialize concurrent receipt validations against the same PO so two
    // posts cannot both pass the partial-receipt guard and over-receive.
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${'po:' + purchaseOrderId}::text))`;

    const po = await tx.purchaseOrderHeader.findUnique({
      where: { id: purchaseOrderId },
      include: { items: { include: { product: { select: { productCode: true } } } } },
    });
    if (!po) {
      throw new BadRequestException('Purchase order not found');
    }
    if (po.shopId !== shopId) {
      throw new BadRequestException('Goods receipt must be for the purchase order\'s plant');
    }
    const poLifecycle = (po as { lifecycleStatus?: string }).lifecycleStatus ?? po.status;
    if (poLifecycle !== 'CONFIRMED' && poLifecycle !== 'PARTIALLY_RECEIVED') {
      throw new BadRequestException(
        'Goods receipt can be created only for CONFIRMED or PARTIALLY_RECEIVED purchase orders',
      );
    }

    const postedReceipts = await tx.goodsReceiptHeader.findMany({
      where: {
        purchaseOrderId,
        status: DocumentStatus.POSTED,
        ...(headerId ? { id: { not: headerId } } : {}),
      },
      include: { items: true },
    });

    // Goods that went back to the supplier are to come again, on this order.
    const supplierReturns = await tx.supplierReturn.findMany({
      where: { purchaseOrderId, status: { in: RETURN_HAS_LEFT } },
      select: { status: true, items: { select: { productId: true, quantity: true } } },
    });

    // Compare per product: a receipt may split a product across lines, and a
    // PO may order the same product on more than one line.
    const progress = orderProgress({ items: po.items, goodsReceipts: postedReceipts, supplierReturns });
    const codeOf = new Map(po.items.map((poLine) => [poLine.productId, poLine.product.productCode]));
    const receivingByProduct = new Map<string, Prisma.Decimal>();
    for (const line of items) {
      receivingByProduct.set(
        line.productId,
        (receivingByProduct.get(line.productId) ?? new Prisma.Decimal(0)).add(line.quantity),
      );
    }

    for (const [productId, receiving] of receivingByProduct) {
      const ordered = progress.get(productId);
      if (!ordered) {
        throw new BadRequestException('Received product does not belong to selected purchase order');
      }
      if (receiving.gt(ordered.stillToCome)) {
        throw new BadRequestException(
          `Partial GR exceeds PO quantity for product ${codeOf.get(productId)}. Remaining qty: ${ordered.stillToCome.toString()}`,
        );
      }
    }
  }

  /** Ensure warehouse can show on-hand qty at the receiving plant after posting. */
  private async ensureProductPlantForReceipt(
    tx: Prisma.TransactionClient,
    user: RequestUser,
    params: { productId: string; shopId: string; storageLocationId: string | null },
  ) {
    const existing = await tx.productPlant.findUnique({
      where: {
        productId_shopId: { productId: params.productId, shopId: params.shopId },
      },
    });
    if (existing) {
      if (!existing.storageLocationId && params.storageLocationId) {
        await tx.productPlant.update({
          where: { id: existing.id },
          data: {
            storageLocationId: params.storageLocationId,
            updatedById: user.id,
          },
        });
      }
      return;
    }

    const template = await tx.productPlant.findFirst({
      where: { productId: params.productId },
      orderBy: { createdAt: 'asc' },
    });

    await tx.productPlant.create({
      data: {
        productId: params.productId,
        shopId: params.shopId,
        storageLocationId: params.storageLocationId,
        openingStock: new Prisma.Decimal(0),
        minStockLevel: template?.minStockLevel ?? new Prisma.Decimal(0),
        maxStockLevel: template?.maxStockLevel ?? null,
        reorderQty: template?.reorderQty ?? null,
        isActive: true,
        createdById: user.id,
      },
    });
  }

  async list(
    user: RequestUser,
    query: { cf?: string; shop_id?: string; search?: string; date_from?: string; date_to?: string; status?: DocumentStatus; cursor?: string; take?: number },
  ) {
    const take = clampTake(query.take);
    if (query.shop_id) assertShopScope(user, query.shop_id);

    const where: Prisma.GoodsReceiptHeaderWhereInput = {
      shop: shopListWhere(user),
      ...(query.shop_id ? { shopId: query.shop_id } : {}),
    };
    if (query.status) where.status = query.status;
    if (query.date_from || query.date_to) {
      where.grDate = {};
      if (query.date_from) where.grDate.gte = new Date(query.date_from);
      if (query.date_to) where.grDate.lte = new Date(query.date_to);
    }
    const search = searchTerm(query.search);
    if (search) {
      where.OR = [
        { grNumber: { contains: search, mode: 'insensitive' } },
        { supplierName: { contains: search, mode: 'insensitive' } },
        { purchaseOrder: { oneTimeSupplierName: { contains: search, mode: 'insensitive' } } },
      ];
    }

    const rows = await this.prisma.goodsReceiptHeader.findMany({
      where: withCustomFieldFilter(where, query.cf) as Prisma.GoodsReceiptHeaderWhereInput,
      take: take + 1,
      ...(query.cursor ? { cursor: { id: query.cursor }, skip: 1 } : {}),
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      include: {
        shop: true,
        // A receipt against a one-time supplier's order shows the seller's own name.
        purchaseOrder: { select: { poNumber: true, ...ONE_TIME_SUPPLIER_SELECT } },
        items: {
          select: {
            id: true,
            productId: true,
            quantity: true,
            uom: true,
            purchaseRate: true,
            lineValue: true,
            batchNumber: true,
            serialNumber: true,
            expiryDate: true,
            storageLocationId: true,
            product: {
              select: {
                id: true,
                productCode: true,
                description: true,
              },
            },
          },
        },
      },
    });
    const { items, meta } = buildMeta(rows, take);
    const normalized = items.map((row) => {
      const computedTotal = row.items.reduce((sum, line) => sum.add(line.lineValue), new Prisma.Decimal(0));
      return {
        ...row,
        totalValue: row.totalValue ?? computedTotal,
      };
    });
    return { data: normalized, meta };
  }

  async create(user: RequestUser, dto: CreateGoodsReceiptDto) {
    assertShopScope(user, dto.shopId);

    // Same idempotency contract as PO/SO create: a retried request (or an
    // agent task step re-run) returns the already-created GR, not a duplicate.
    const idempotencyScope = user.companyId
      ? `company:${user.companyId}`
      : user.shopId
        ? `shop:${user.shopId}`
        : 'global';
    const idempotencyCacheKey = dto.idempotencyKey?.trim()
      ? `gr:create:${dto.idempotencyKey.trim()}`
      : undefined;

    const fingerprint = idempotencyFingerprint(dto);
    const receiptOfKey = async (tx: Prisma.TransactionClient) => {
      const existing = await getIdempotentResult<{ grId: string; fingerprint?: string }>(
        tx,
        idempotencyCacheKey,
        idempotencyScope,
      );
      assertIdempotentPayload(existing, fingerprint);
      if (!existing?.grId) return null;
      const prior = await tx.goodsReceiptHeader.findUnique({
        where: { id: existing.grId },
        include: { items: true, shop: true },
      });
      if (prior) assertShopScope(user, prior.shopId);
      return prior;
    };
    // The key is looked up before anything else is checked: a send again gets its receipt even when a check would now
    // refuse it (a storage place switched off meanwhile).
    const made = idempotencyCacheKey ? await this.prisma.$transaction(receiptOfKey) : null;
    if (made) return made;

    const grDate = new Date(dto.grDate);
    assertNotFuture(grDate);
    for (const line of dto.items) {
      if (line.quantity <= 0) throw new BadRequestException('Line quantities must be > 0');
      if (!line.storageLocationId) {
        throw new BadRequestException('Storage location is required on each line');
      }
    }
    await this.assertStorageLocationsForShop(dto.shopId, dto.items);

    return runSerializableTxWithRetry(this.prisma, async (tx) => {
      const prior = await receiptOfKey(tx);
      if (prior) return prior;

      await assertProductsInShopCompany(tx, dto.shopId, dto.items.map((i) => i.productId));

      const resolvedReceiptSource =
        dto.receiptSource ?? (dto.purchaseOrderId ? 'PURCHASE_ORDER' : 'OUTSIDE');
      const resolvedPurchaseOrderId =
        resolvedReceiptSource === 'OUTSIDE' ? null : dto.purchaseOrderId ?? null;
      // B3.1b: a line entered in another unit of the product (2 BOX) is kept in the stock unit (24 PCS).
      const lines = await this.stockLines(tx, user, dto.items, { purchaseOrderId: resolvedPurchaseOrderId });
      const normalizedItems = lines.map(({ input, line }) => ({
        productId: input.productId,
        quantity: line.quantity,
      }));

      if (resolvedReceiptSource === 'PURCHASE_ORDER') {
        if (!resolvedPurchaseOrderId) {
          throw new BadRequestException('Purchase order is required for PO-linked receipts');
        }
        await this.validateAgainstPurchaseOrder(tx, null, resolvedPurchaseOrderId, normalizedItems, dto.shopId);
      }

      // The sequence counter can fall behind existing gr_numbers (imported
      // data, series reconfiguration). A collision would abort the tx and
      // roll back the counter bump too, wedging every retry on the same
      // number — so advance within the tx until a free number is found.
      const grShop = await tx.shop.findUnique({ where: { id: dto.shopId }, select: { companyId: true } });
      let grNumber = '';
      for (let attempt = 0; attempt < 50; attempt++) {
        grNumber = await this.numbers.nextConfiguredShopScopedNumber(tx, {
          shopId: dto.shopId,
          docType: 'GR',
          date: grDate,
        });
        const taken = await tx.goodsReceiptHeader.findFirst({
          where: { grNumber, shop: { companyId: grShop?.companyId ?? undefined } },
          select: { id: true },
        });
        if (!taken) break;
        grNumber = '';
      }
      if (!grNumber) {
        throw new BadRequestException(
          'Could not allocate a goods receipt number. Check the GR document series configuration.',
        );
      }

      const header = await tx.goodsReceiptHeader.create({
        data: {
          customFields: customFieldsInput(dto.customFields),
          grNumber,
          grDate,
          shopId: dto.shopId,
          purchaseOrderId: resolvedPurchaseOrderId,
          receiptType: dto.receiptType,
          receiptSource: resolvedReceiptSource,
          inwardShift: dto.inwardShift ?? null,
          supplierName: dto.supplierName.trim(),
          supplierRef: dto.supplierRef?.trim(),
          remarks: dto.remarks?.trim(),
          status: DocumentStatus.DRAFT,
          createdById: user.id,
          items: {
            create: lines.map((line) => this.lineData(user, line)),
          },
        },
        include: { items: true, shop: true },
      });

      await this.audit.logTenant(
        user,
        {
          action: AuditAction.CREATE,
          entityType: 'GOODS_RECEIPT',
          entityId: header.id,
          newValues: {
            grNumber: header.grNumber,
            supplierName: header.supplierName,
            itemCount: dto.items.length,
          },
        },
        tx,
      );

      await setIdempotentResult(
        tx,
        idempotencyCacheKey,
        { grId: header.id, fingerprint },
        user.id,
        idempotencyScope,
      );

      return header;
    });
  }

  async get(user: RequestUser, id: string) {
    const gr = await this.prisma.goodsReceiptHeader.findUnique({
      where: { id },
      include: {
        items: { include: { product: true, storageLocation: true } },
        shop: true,
        purchaseOrder: { select: { poNumber: true, ...ONE_TIME_SUPPLIER_SELECT } },
        // Apps plan S14: bills raised on this receipt (void ones left out), for "View bill".
        supplierBills: { where: { status: { not: 'VOID' } }, select: { id: true, billNumber: true, billDate: true, status: true, totalValue: true }, orderBy: { billDate: 'asc' } },
      },
    });
    if (!gr) throw new NotFoundException('Goods receipt not found');
    assertShopScope(user, gr.shopId);
    return gr;
  }

  async update(user: RequestUser, id: string, dto: UpdateGoodsReceiptDto) {
    const existing = await this.get(user, id);
    assertGrAction(existing.status, GrAction.EDIT);
    await assertGrMutationAllowed(this.prisma, { grId: id, action: 'update' });
    if (dto.shopId) assertShopScope(user, dto.shopId);

    const grDate = dto.grDate ? new Date(dto.grDate) : existing.grDate;
    assertNotFuture(grDate);
    const resolvedShopId = dto.shopId ?? existing.shopId;
    if (dto.items) {
      for (const line of dto.items) {
        if (line.quantity <= 0) throw new BadRequestException('Line quantities must be > 0');
        if (!line.storageLocationId) {
          throw new BadRequestException('Storage location is required on each line');
        }
      }
      await this.assertStorageLocationsForShop(resolvedShopId, dto.items);
    }

    return runSerializableTxWithRetry(this.prisma, async (tx) => {
      // Re-read the status inside the transaction: a post that committed after the
      // read above must not have its lines rewritten (a concurrent one now conflicts
      // on the header row and the retry sees POSTED).
      const current = await tx.goodsReceiptHeader.findUnique({ where: { id }, select: { status: true } });
      if (!current) throw new NotFoundException('Goods receipt not found');
      assertGrAction(current.status, GrAction.EDIT);
      if (dto.items) {
        await assertProductsInShopCompany(tx, resolvedShopId, dto.items.map((i) => i.productId));
      }
      const resolvedReceiptSource =
        dto.receiptSource ??
        existing.receiptSource ??
        (dto.purchaseOrderId ?? existing.purchaseOrderId ? 'PURCHASE_ORDER' : 'OUTSIDE');
      const nextPoId =
        resolvedReceiptSource === 'OUTSIDE'
          ? null
          : dto.purchaseOrderId ?? existing.purchaseOrderId;
      const lines = dto.items ? await this.stockLines(tx, user, dto.items, { purchaseOrderId: nextPoId, saved: existing.items }) : null;
      // In the stock unit, as the purchase order's quantities are.
      const nextItems = lines
        ? lines.map(({ input, line }) => ({ productId: input.productId, quantity: line.quantity }))
        : existing.items.map((line) => ({ productId: line.productId, quantity: line.quantity }));

      if (resolvedReceiptSource === 'PURCHASE_ORDER') {
        if (!nextPoId) {
          throw new BadRequestException('Purchase order is required for PO-linked receipts');
        }
        if (dto.purchaseOrderId !== undefined || dto.items) {
          await this.validateAgainstPurchaseOrder(
            tx,
            id,
            nextPoId,
            nextItems.map((line) => ({
              productId: line.productId,
              quantity: new Prisma.Decimal(line.quantity),
            })),
            resolvedShopId,
          );
        }
      }

      if (dto.items) {
        await tx.goodsReceiptItem.deleteMany({ where: { grHeaderId: id } });
      }

      return tx.goodsReceiptHeader.update({
        where: { id },
        data: {
          customFields: customFieldsInput(dto.customFields),
          grDate,
          shopId: dto.shopId ?? undefined,
          purchaseOrderId: nextPoId ?? undefined,
          receiptType: dto.receiptType ?? undefined,
          receiptSource: resolvedReceiptSource,
          inwardShift: dto.inwardShift ?? undefined,
          supplierName: dto.supplierName?.trim(),
          supplierRef: dto.supplierRef?.trim(),
          remarks: dto.remarks?.trim(),
          updatedById: user.id,
          ...(lines
            ? {
                items: {
                  create: lines.map((line) => this.lineData(user, line)),
                },
              }
            : {}),
        },
        include: { items: true, shop: true },
      });
    });
  }

  async post(user: RequestUser, id: string, idempotencyKey?: string) {
    const header = await this.get(user, id);
    const idem = postIdempotency(user, 'goods-receipt', id, idempotencyKey);
    if (header.status === DocumentStatus.POSTED) {
      // A retried post (same client key) gets the posted document, not a conflict.
      if (await isReplayedPost(this.prisma, idem)) return header;
      throw new DocumentAlreadyPostedException();
    }
    assertGrAction(header.status, GrAction.POST);
    assertGrTransition(header.status, DocumentStatus.POSTED);
    const grDate = header.grDate;
    assertNotFuture(grDate);

    return runSerializableTxWithRetry(this.prisma, async (tx) => {
      const fresh = await tx.goodsReceiptHeader.findUnique({
        where: { id },
        include: { items: true },
      });
      if (!fresh || fresh.status !== DocumentStatus.DRAFT) {
        throw new DocumentAlreadyPostedException();
      }

      if (fresh.purchaseOrderId) {
        await this.validateAgainstPurchaseOrder(
          tx,
          fresh.id,
          fresh.purchaseOrderId,
          fresh.items.map((i) => ({ productId: i.productId, quantity: i.quantity })),
          fresh.shopId,
        );
      }

      const validLocations = await this.activeLocations(tx, fresh.shopId, fresh.items);
      // As for opening stock: an expiry date is needed only where the product says its expiry dates are required.
      const dated = new Set((await tx.product.findMany({ where: { id: { in: fresh.items.map((i) => i.productId) }, expiryTracking: 'MANDATORY' }, select: { id: true } })).map((p) => p.id));
      for (const line of fresh.items) {
        if (!line.storageLocationId) {
          throw new BadRequestException('Storage location is required on each line before posting');
        }
        if (!line.expiryDate && dated.has(line.productId)) {
          throw new BadRequestException('Expiry date is required before posting for products whose expiry dates are tracked');
        }
        if (!validLocations.has(line.storageLocationId)) {
          throw new BadRequestException('Invalid storage location for this plant');
        }
      }

      // Resolve the shop costing method once per posting; cost layers and
      // the avgCost on stock_summary both depend on it.
      const shop = await tx.shop.findUnique({
        where: { id: fresh.shopId },
        select: { costingMethod: true, companyId: true },
      });
      // B3.7a: with the serials module on, each serialised product's units come in with their serials.
      const serialLines =
        this.serials && shop?.companyId && (await this.serials.enabled(shop.companyId, fresh.shopId))
          ? await this.serials.checkReceipt(tx, shop.companyId, fresh.items)
          : [];
      const method = shop?.costingMethod ?? CostingMethod.AVERAGE;

      // Capture before quantities for all products
      const summaries = await tx.stockSummary.findMany({
        where: { shopId: fresh.shopId, productId: { in: fresh.items.map((line) => line.productId) } },
        select: { productId: true, currentStock: true },
      });
      const beforeQtyMap = new Map(summaries.map((summary) => [summary.productId, Number(summary.currentStock)]));

      let total = new Prisma.Decimal(0);
      // What the stock ledger recorded, which the ledger voucher posts (never recomputed).
      let stockValue = new Prisma.Decimal(0);
      // The same value by product, so the books can split the stock account by category.
      const valuesByProduct = new Map<string, Prisma.Decimal>();
      const addProductValue = (productId: string, value: Prisma.Decimal | null | undefined) =>
        valuesByProduct.set(productId, (valuesByProduct.get(productId) ?? new Prisma.Decimal(0)).add(value ?? 0));
      for (const line of fresh.items) {
        const beforeQty = beforeQtyMap.get(line.productId) ?? 0;

        const movement = await this.stock.postMovementOnce(tx, {
          type: TransactionType.GOODS_RECEIPT,
          ref: fresh.grNumber,
          date: fresh.grDate,
          shopId: fresh.shopId,
          productId: line.productId,
          inQty: Number(line.quantity),
          outQty: 0,
          // B3.1b: a line entered in another unit costs its value over its stock quantity, exactly.
          unitRate: stockUnitCost(line),
          sourceType: 'GOODS_RECEIPT',
          sourceId: fresh.id,
          sourceLineId: line.id,
          idempotencyKey: `gr:${fresh.id}:${line.id}`,
          userId: user.id,
          remarks: [
            line.batchNumber?.trim() ? `batch:${line.batchNumber.trim()}` : null,
            line.serialNumber?.trim() ? `serial:${line.serialNumber.trim()}` : null,
          ]
            .filter(Boolean)
            .join(' ') || undefined,
        });
        stockValue = stockValue.add(movement.value ?? 0);
        addProductValue(line.productId, movement.value);

        // Capture after quantity for audit
        const afterSummary = await tx.stockSummary.findUnique({
          where: { shopId_productId: { shopId: fresh.shopId, productId: line.productId } },
        });
        const afterQty = Number(afterSummary?.currentStock ?? 0);
        const delta = Number(line.quantity);

        await this.ensureProductPlantForReceipt(tx, user, {
          productId: line.productId,
          shopId: fresh.shopId,
          storageLocationId: line.storageLocationId,
        });
        await this.costing.recordInflow(tx, {
          shopId: fresh.shopId,
          productId: line.productId,
          qty: new Prisma.Decimal(line.quantity),
          unitCost: stockUnitCost(line),
          grId: fresh.id,
          method,
        });

        // Log inventory movement audit
        if (shop?.companyId) {
          await this.audit.log(
            buildReceiveGoodsAudit({
              companyId: shop.companyId,
              userId: user.id,
              productId: line.productId,
              warehouseId: fresh.shopId,
              batchId: line.batchNumber?.trim(),
              referenceNo: fresh.grNumber,
              beforeQty,
              delta,
              afterQty,
            }),
            tx,
          );
        }

        total = total.add(line.lineValue);
      }

      for (const { line, serials } of serialLines) {
        await this.serials!.receive(tx, { companyId: shop!.companyId!, shopId: fresh.shopId, userId: user.id, grId: fresh.id, grNumber: fresh.grNumber, line, serials });
      }

      // Atomic state transition guard so concurrent posts on the same GR
      // cannot both run side-effects.
      const transitioned = await tx.goodsReceiptHeader.updateMany({
        where: { id, status: DocumentStatus.DRAFT },
        data: {
          status: DocumentStatus.POSTED,
          postedAt: new Date(),
          totalValue: total,
          updatedById: user.id,
        },
      });
      if (transitioned.count === 0) {
        throw new DocumentAlreadyPostedException();
      }

      // Tell the books the stock came in. A no-op unless they are active; a refusal rolls this receipt back.
      await this.ledger.onStockReceived(tx, {
        shopId: fresh.shopId,
        userId: user.id,
        goodsReceiptId: fresh.id,
        grNumber: fresh.grNumber,
        grDate: fresh.grDate,
        supplierName: fresh.supplierName,
        stockValue,
        byCategory: await stockValuesByCategory(tx, [...valuesByProduct].map(([productId, value]) => ({ productId, value }))),
      });

      const posted = await tx.goodsReceiptHeader.findUniqueOrThrow({
        where: { id },
        include: {
          items: { include: { product: true, storageLocation: true } },
          shop: true,
          purchaseOrder: { select: { poNumber: true, ...ONE_TIME_SUPPLIER_SELECT } },
        },
      });
      await this.audit.log(
        buildStatusTransitionAudit({
          companyId: assertCompanyId(user),
          userId: user.id,
          entityType: 'GOODS_RECEIPT',
          entityId: posted.id,
          fromStatus: DocumentStatus.DRAFT,
          toStatus: DocumentStatus.POSTED,
          action: AuditAction.POST,
        }),
        tx,
      );

      // Emit the domain event atomically with the posting. The Workflow /
      // Notification Engine consumes this (in-app fan-out to the procurement/
      // inventory team) via the outbox → relay → EventBus path, replacing the
      // former direct notifyRoles call below.
      if (shop?.companyId) {
        const emitPayload: Record<string, unknown> = {
          goodsReceiptId: posted.id,
          grNumber: posted.grNumber,
          supplierName: posted.supplierName,
          shopId: posted.shopId,
          createdBy: user.id,
        };
        if (posted.purchaseOrder?.poNumber) emitPayload.poNumber = posted.purchaseOrder.poNumber;
        await this.outbox.emit(tx, {
          eventType: 'goods-receipt.created',
          eventVersion: 1,
          aggregateType: 'goods-receipt',
          aggregateId: posted.id,
          companyId: shop.companyId,
          payload: emitPayload,
        });
      }
      await setIdempotentResult(tx, idem.key, postIdempotencyResult(idem), user.id, idem.scope);
      return posted;
    }).then(async (posted) => {
      let alertAttachments: Array<{ filename: string; content: Buffer }> = [];
      try {
        const pdf = await this.documentPdf.renderGoodsReceiptPdfById(posted.id);
        alertAttachments = [{ filename: pdf.filename, content: pdf.buffer }];
      } catch (err) {
        // The internal alert still goes out without the attachment. Rendering
        // also pins the document's branding, so a failure here must be visible.
        this.logger.warn(`Goods receipt ${posted.grNumber} posted without its PDF: ${(err as Error).message}`);
      }

      await this.emailNotifications
        .sendInternalAlert({
          shopId: posted.shopId,
          alertKey: 'goodsReceiptPosted',
          title: `Goods receipt posted: ${posted.grNumber}`,
          message: `${posted.supplierName} — ${posted.shop?.shopName ?? posted.shopId}`,
          attachments: alertAttachments.length ? alertAttachments : undefined,
          dedupe: {
            templateId: 'goods_receipt_posted',
            entityType: 'goods-receipt',
            entityId: posted.id,
          },
        })
        .catch(() => undefined);

      await this.autoSendGoodsReceiptEmail(user, posted).catch(() => undefined);

      // In-app "Goods Received" fan-out now flows through the Workflow /
      // Notification Engine, driven by the goods-receipt.created event emitted
      // inside the posting transaction above. See WorkflowEngineConsumer.
      return posted;
    }, async (error: unknown) => {
      // Lost the race to a concurrent post carrying the same key: that post committed
      // first, and its post-commit alerts already went out.
      if (error instanceof DocumentAlreadyPostedException && (await isReplayedPost(this.prisma, idem))) {
        return this.get(user, id);
      }
      throw error;
    });
  }

  private buildGoodsReceiptEmailContent(
    gr: {
      grNumber: string;
      grDate: Date;
      supplierName: string;
      totalValue: Prisma.Decimal | null;
      shop: { shopName: string } | null;
      purchaseOrder?: ({ poNumber: string } & OneTimeSupplierFields) | null;
    },
    companyName: string,
  ): GoodsReceiptSupplierEmailContent {
    return {
      // A one-time supplier is addressed by their own name.
      supplierName: gr.purchaseOrder?.oneTimeSupplierName ?? gr.supplierName,
      grNumber: gr.grNumber,
      grDate: formatEmailDate(gr.grDate),
      shopName: gr.shop?.shopName ?? 'Plant',
      totalAmount: formatEmailMoney(gr.totalValue ?? 0),
      poNumber: gr.purchaseOrder?.poNumber ?? '—',
      companyName,
    };
  }

  async sendToSupplier(user: RequestUser, id: string, options?: DocumentSendOptions) {
    const gr = await this.get(user, id);
    assertGrAction(gr.status, GrAction.SEND);

    const shopRow = await this.prisma.shop.findUnique({
      where: { id: gr.shopId },
      select: { companyId: true, company: { select: { companyName: true } } },
    });
    if (!shopRow?.companyId) {
      throw new BadRequestException('Shop not linked to a company');
    }

    const purchaseOrder = gr.purchaseOrder ?? null;

    // A one-time supplier's receipt goes to the email on their purchase order.
    const oneTimeName = purchaseOrder?.oneTimeSupplierName;
    const supplier = oneTimeName
      ? { email: purchaseOrder?.oneTimeSupplierEmail ?? null, supplierName: oneTimeName }
      : await this.prisma.supplier.findFirst({
          where: {
            companyId: shopRow.companyId,
            supplierName: { equals: gr.supplierName.trim(), mode: 'insensitive' },
          },
          // The id lets the composer suggest the addresses of the supplier's contacts.
          select: { id: true, email: true, supplierName: true },
        });
    const email = documentRecipient(
      supplier?.email,
      options,
      oneTimeName
        ? `No email for the one-time supplier "${oneTimeName}". Add it on purchase order ${purchaseOrder?.poNumber ?? ''} and try again.`
        : `Supplier email is missing for "${gr.supplierName}". Open Suppliers, add an email, and try again.`,
    );

    const content = this.buildGoodsReceiptEmailContent(
      { ...gr, purchaseOrder, shop: gr.shop },
      shopRow.company?.companyName ?? 'Company',
    );
    const defaults = goodsReceiptSupplierDefaults(content);
    const prepared = await this.emailNotifications.prepareTemplateForShop(
      gr.shopId,
      'goods_receipt_supplier',
      { subject: defaults.subject, text: defaults.text, html: defaults.html },
      defaults.context,
    );
    if (!prepared.enabled) {
      throw new BadRequestException('Goods receipt email notifications are disabled in settings.');
    }

    const trigger = options?.resend ? DocumentEmailTrigger.RESEND : DocumentEmailTrigger.MANUAL;
    return this.documentEmail.sendGoodsReceiptEmail(user, {
      ...sendExtras(options, { supplierId: (supplier as { id?: string } | null)?.id ?? null }),
      grId: id,
      companyId: shopRow.companyId,
      shopId: gr.shopId,
      recipient: email,
      content,
      prepared,
      documentNumber: gr.grNumber,
      trigger,
    });
  }

  private async autoSendGoodsReceiptEmail(
    user: RequestUser,
    gr: {
      id: string;
      grNumber: string;
      grDate: Date;
      shopId: string;
      supplierName: string;
      totalValue: Prisma.Decimal | null;
      shop: { shopName: string } | null;
      purchaseOrder?: ({ poNumber: string } & OneTimeSupplierFields) | null;
    },
  ) {
    const shopRow = await this.prisma.shop.findUnique({
      where: { id: gr.shopId },
      select: { companyId: true, company: { select: { companyName: true } } },
    });
    if (!shopRow?.companyId) return;

    // A one-time supplier's receipt goes to the email on their purchase order, if any.
    const supplier = gr.purchaseOrder?.oneTimeSupplierName
      ? { email: gr.purchaseOrder.oneTimeSupplierEmail ?? null }
      : await this.prisma.supplier.findFirst({
          where: {
            companyId: shopRow.companyId,
            supplierName: { equals: gr.supplierName.trim(), mode: 'insensitive' },
          },
          select: { email: true },
        });
    const recipient = supplier?.email?.trim();
    if (!recipient) return;

    const content = this.buildGoodsReceiptEmailContent(
      gr,
      shopRow.company?.companyName ?? 'Company',
    );
    const defaults = goodsReceiptSupplierDefaults(content);
    const prepared = await this.emailNotifications.prepareTemplateForShop(
      gr.shopId,
      'goods_receipt_supplier',
      { subject: defaults.subject, text: defaults.text, html: defaults.html },
      defaults.context,
    );
    if (!prepared.enabled) return;

    await this.documentEmail.sendGoodsReceiptEmail(user, {
      grId: gr.id,
      companyId: shopRow.companyId,
      shopId: gr.shopId,
      recipient,
      content,
      prepared,
      documentNumber: gr.grNumber,
      trigger: DocumentEmailTrigger.AUTO,
    });
  }

  async print(user: RequestUser, id: string) {
    const gr = await this.get(user, id);
    const tpl = Handlebars.compile(`<!doctype html><html><head><meta charset="utf-8"><title>{{grNumber}}</title>
      <style>body{font-family:Arial;padding:24px} table{width:100%;border-collapse:collapse} td,th{border:1px solid #ccc;padding:8px}</style>
      </head><body>
      <h2>Goods Receipt {{grNumber}}</h2>
      <p>Date: {{grDate}} | Shop: {{shopName}}</p>
      <p>Supplier: {{supplierName}}</p>
      <table><thead><tr><th>Product</th><th>Qty</th><th>Rate</th><th>Value</th></tr></thead><tbody>
      {{#each lines}}<tr><td>{{code}}</td><td>{{this.qty}}</td><td>{{rate}}</td><td>{{value}}</td></tr>{{/each}}
      </tbody></table>
      </body></html>`);
    return tpl({
      grNumber: gr.grNumber,
      grDate: gr.grDate.toISOString().slice(0, 10),
      shopName: gr.shop.shopName,
      supplierName: gr.supplierName,
      lines: gr.items.map((i) => ({
        code: i.product.productCode,
        qty: i.quantity.toString(),
        rate: i.purchaseRate.toString(),
        value: i.lineValue.toString(),
      })),
    });
  }

  async remove(user: RequestUser, id: string) {
    const existing = await this.get(user, id);
    assertGrAction(existing.status, GrAction.DELETE);
    await assertGrMutationAllowed(this.prisma, { grId: id, action: 'delete' });
    // Conditional on the status read above, so a post that commits in between is never deleted.
    const deleted = await this.prisma.goodsReceiptHeader.deleteMany({ where: { id, status: existing.status } });
    if (deleted.count === 0) throw new BadRequestException('Goods receipt changed while deleting; reload and try again');
    await this.audit.logTenant(user, {
      action: AuditAction.DELETE,
      entityType: 'GOODS_RECEIPT',
      entityId: id,
      oldValues: { grNumber: existing.grNumber, shopId: existing.shopId, status: existing.status },
    });
    return { ok: true };
  }
}

