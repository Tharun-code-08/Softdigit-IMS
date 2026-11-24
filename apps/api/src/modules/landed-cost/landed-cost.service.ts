import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { AuditAction, CostingMethod, DocumentStatus, GlAccountType, LandedCostAllocation, LandedCostStatus, Prisma, TransactionType } from '@prisma/client';
import type { RequestUser } from '../../common/types/request-user';
import { assertShopScope, requireCompanyId, shopIdsForUser } from '../../common/utils/shop-scope';
import { verifyShopInTenant } from '../../common/utils/shop-access';
import { runSerializableTxWithRetry } from '../../common/utils/serializable-tx';
import { shopToday } from '../../common/utils/tenant-today';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { DocumentVoucherService, type VoucherLine } from '../accounting/posting/document-voucher.service';
import { DocumentNumberService } from '../stock/document-number.service';
import { StockService } from '../stock/stock.service';
import type { CreateLandedCostDto, ListLandedCostsDto, UpdateLandedCostDto } from './dto/landed-cost.dto';
import { onHandPerLine, splitShare, spreadCharges } from './landed-cost-allocation';

type Db = Prisma.TransactionClient | PrismaService;
const ZERO = new Prisma.Decimal(0);
const DETAIL = {
  shop: { select: { id: true, shopNumber: true, shopName: true } },
  receipts: { include: { goodsReceipt: { select: { id: true, grNumber: true, grDate: true, supplierName: true, totalValue: true } } } },
  charges: { include: { account: { select: { id: true, code: true, name: true } } }, orderBy: { description: 'asc' as const } },
  lines: { include: { product: { select: { id: true, productCode: true, description: true } }, grItem: { select: { id: true, quantity: true, lineValue: true, grHeaderId: true } } } },
} satisfies Prisma.LandedCostVoucherInclude;

/** Accounts a charge may be credited to: not a party's control account or the stock itself. */
const REFUSED_ACCOUNT_TYPES: GlAccountType[] = [GlAccountType.RECEIVABLE, GlAccountType.PAYABLE, GlAccountType.STOCK, GlAccountType.STOCK_RECEIVED_NOT_BILLED];

export type AllocationLine = { grItemId: string; grId: string; grNumber: string; productId: string; productCode: string; quantity: Prisma.Decimal; lineValue: Prisma.Decimal; amount: Prisma.Decimal; onHand: Prisma.Decimal; stockAmount: Prisma.Decimal; cogsAmount: Prisma.Decimal };

/**
 * B3.4a: landed cost vouchers. Charges (freight, duty, insurance) are spread over the lines of posted goods receipts
 * by value or quantity. Posting adds each line's share for goods still on hand to the stock value (a value-only
 * LANDED_COST movement; average cost, or the receipt's FIFO layers, go up with it) and sends the share for goods
 * already sold to Cost of Goods Sold, with Dr Stock In Hand / Dr Cost of Goods Sold / Cr each charge's account.
 */
@Injectable()
export class LandedCostService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly numbers: DocumentNumberService,
    private readonly stock: StockService,
    private readonly vouchers: DocumentVoucherService,
    private readonly audit: AuditService,
  ) {}

  async list(user: RequestUser, query: ListLandedCostsDto) {
    requireCompanyId(user);
    if (query.shop_id) {
      await verifyShopInTenant(this.prisma, user, query.shop_id);
      assertShopScope(user, query.shop_id);
    }
    const scoped = shopIdsForUser(user);
    const rows = await this.prisma.landedCostVoucher.findMany({
      where: { ...(query.shop_id ? { shopId: query.shop_id } : scoped?.length ? { shopId: { in: scoped } } : {}), ...(query.status ? { status: query.status } : {}) },
      include: { shop: DETAIL.shop, charges: { select: { amount: true } }, _count: { select: { receipts: true } } },
      orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
      take: 200,
    });
    return rows.map(({ charges, ...row }) => ({ ...row, total: charges.reduce((a, c) => a.plus(c.amount), ZERO) }));
  }

  /** A voucher, with how its charges would be (or were) spread. */
  async get(user: RequestUser, id: string) {
    requireCompanyId(user);
    const voucher = await this.prisma.landedCostVoucher.findUnique({ where: { id }, include: DETAIL });
    if (!voucher) throw new NotFoundException('Landed cost voucher not found');
    assertShopScope(user, voucher.shopId);
    const total = voucher.charges.reduce((a, c) => a.plus(c.amount), ZERO);
    const preview = voucher.status === LandedCostStatus.DRAFT ? await this.allocate(this.prisma, voucher.id).catch(() => null) : null;
    return { ...voucher, total, preview };
  }

  async create(user: RequestUser, dto: CreateLandedCostDto) {
    const companyId = requireCompanyId(user);
    await verifyShopInTenant(this.prisma, user, dto.shopId);
    assertShopScope(user, dto.shopId);
    await this.check(companyId, dto.shopId, dto);
    return runSerializableTxWithRetry(this.prisma, async (tx) => {
      const voucherNumber = await this.numbers.nextConfiguredNumber(tx, { shopId: dto.shopId, docType: 'LCV', date: new Date(dto.voucherDate) });
      const created = await tx.landedCostVoucher.create({
        data: {
          companyId,
          shopId: dto.shopId,
          voucherNumber,
          voucherDate: new Date(dto.voucherDate),
          allocation: dto.allocation ?? LandedCostAllocation.VALUE,
          notes: dto.notes?.trim() || null,
          createdById: user.id,
          receipts: { create: dto.receiptIds.map((grId) => ({ companyId, grId })) },
          charges: { create: dto.charges.map((c) => ({ companyId, description: c.description.trim(), amount: new Prisma.Decimal(c.amount), accountId: c.accountId ?? null })) },
        },
      });
      await this.audit.logTenant(user, { action: AuditAction.CREATE, entityType: 'LANDED_COST', entityId: created.id, newValues: { voucherNumber, shopId: dto.shopId, receipts: dto.receiptIds.length, charges: dto.charges.length } }, tx);
      return created;
    }).then((created) => this.get(user, created.id));
  }

  async update(user: RequestUser, id: string, dto: UpdateLandedCostDto) {
    const companyId = requireCompanyId(user);
    const current = await this.get(user, id);
    if (current.status !== LandedCostStatus.DRAFT) throw new BadRequestException('Only a draft voucher can be changed');
    if (dto.shopId !== current.shopId) throw new BadRequestException("A voucher's shop cannot be changed");
    await this.check(companyId, current.shopId, dto);
    await this.prisma.$transaction(async (tx) => {
      await tx.landedCostReceipt.deleteMany({ where: { voucherId: id } });
      await tx.landedCostCharge.deleteMany({ where: { voucherId: id } });
      await tx.landedCostVoucher.update({
        where: { id },
        data: {
          voucherDate: new Date(dto.voucherDate),
          allocation: dto.allocation ?? current.allocation,
          notes: dto.notes?.trim() || null,
          receipts: { create: dto.receiptIds.map((grId) => ({ companyId, grId })) },
          charges: { create: dto.charges.map((c) => ({ companyId, description: c.description.trim(), amount: new Prisma.Decimal(c.amount), accountId: c.accountId ?? null })) },
        },
      });
      await this.audit.logTenant(user, { action: AuditAction.UPDATE, entityType: 'LANDED_COST', entityId: id, newValues: { receipts: dto.receiptIds.length, charges: dto.charges.length } }, tx);
    });
    return this.get(user, id);
  }

  async remove(user: RequestUser, id: string) {
    const current = await this.get(user, id);
    if (current.status !== LandedCostStatus.DRAFT) throw new BadRequestException('A posted voucher cannot be deleted');
    await this.prisma.landedCostVoucher.delete({ where: { id } });
    await this.audit.logTenant(user, { action: AuditAction.DELETE, entityType: 'LANDED_COST', entityId: id, oldValues: { voucherNumber: current.voucherNumber } });
    return { id, deleted: true };
  }

  /** Posts the voucher: adds the charges to stock on hand and Cost of Goods Sold, and to the books. */
  async post(user: RequestUser, id: string) {
    const current = await this.get(user, id);
    if (current.status === LandedCostStatus.POSTED) return current;
    const today = await shopToday(this.prisma, current.shopId);
    if (current.voucherDate > today) throw new BadRequestException('The voucher date cannot be in the future');
    await runSerializableTxWithRetry(this.prisma, async (tx) => {
      const claimed = await tx.landedCostVoucher.updateMany({ where: { id, status: LandedCostStatus.DRAFT }, data: { status: LandedCostStatus.POSTED, postedAt: new Date(), postedById: user.id } });
      if (claimed.count !== 1) throw new BadRequestException('This voucher was posted already');
      const lines = await this.allocate(tx, id);
      const stockTotal = lines.reduce((a, l) => a.plus(l.stockAmount), ZERO);
      if (stockTotal.lte(0)) throw new BadRequestException('Everything received on these receipts has been sold or used; book the charges as an expense instead');
      const method = (await tx.shop.findUnique({ where: { id: current.shopId }, select: { costingMethod: true } }))?.costingMethod ?? CostingMethod.AVERAGE;

      for (const line of lines) {
        await tx.landedCostLine.create({ data: { companyId: current.companyId, voucherId: id, grItemId: line.grItemId, productId: line.productId, amount: line.amount, stockAmount: line.stockAmount, cogsAmount: line.cogsAmount } });
        if (line.stockAmount.lte(0)) continue;
        // A value-only movement: the ledger trigger adds it to the stock value.
        await this.stock.postMovementOnce(tx, {
          type: TransactionType.LANDED_COST,
          ref: current.voucherNumber,
          date: current.voucherDate,
          shopId: current.shopId,
          productId: line.productId,
          inQty: 0,
          outQty: 0,
          value: line.stockAmount,
          userId: user.id,
          idempotencyKey: `lc:${id}:${line.grItemId}`,
        });
        if (method === CostingMethod.FIFO) {
          // The receipt's layers still in stock carry the extra cost per unit.
          const layers = await tx.costLayer.findMany({ where: { shopId: current.shopId, productId: line.productId, grId: line.grId, qtyRemaining: { gt: 0 } }, select: { id: true, qtyRemaining: true } });
          const remaining = layers.reduce((a, l) => a.plus(l.qtyRemaining), ZERO);
          if (remaining.gt(0)) {
            const perUnit = line.stockAmount.div(remaining).toDecimalPlaces(4);
            await tx.costLayer.updateMany({ where: { id: { in: layers.map((l) => l.id) } }, data: { unitCost: { increment: perUnit } } });
          }
        }
        // The average cost follows the new stock value.
        await tx.$executeRaw`UPDATE stock_summary SET avg_cost = ROUND(stock_value / current_stock, 4), updated_at = now() WHERE shop_id = ${current.shopId}::uuid AND product_id = ${line.productId}::uuid AND current_stock > 0`;
      }

      const cogsTotal = lines.reduce((a, l) => a.plus(l.cogsAmount), ZERO);
      await this.vouchers.post(tx, {
        shopId: current.shopId,
        sourceType: 'LANDED_COST',
        sourceId: id,
        sourceEvent: 'POST',
        postingDate: current.voucherDate,
        reference: current.voucherNumber,
        description: `Landed cost ${current.voucherNumber}`,
        createdById: user.id,
        lines: async () => {
          const fallback = current.charges.some((c) => !c.accountId) ? await this.valuationAccount(tx, current.companyId) : null;
          const out: VoucherLine[] = [
            { key: 'stock_in_hand', shopId: current.shopId, amount: stockTotal },
            { key: 'cost_of_goods_sold', shopId: current.shopId, amount: cogsTotal },
          ];
          for (const c of current.charges) out.push({ accountId: c.accountId ?? fallback!, shopId: current.shopId, amount: new Prisma.Decimal(c.amount).neg(), remarks: c.description });
          return out;
        },
      });
      await this.audit.logTenant(user, { action: AuditAction.POST, entityType: 'LANDED_COST', entityId: id, newValues: { stock: stockTotal.toString(), cogs: cogsTotal.toString() } }, tx);
    });
    return this.get(user, id);
  }

  /** How the charges spread over the receipt lines, and each share's split between stock on hand and goods sold. */
  async allocate(db: Db, voucherId: string): Promise<AllocationLine[]> {
    const voucher = await db.landedCostVoucher.findUniqueOrThrow({
      where: { id: voucherId },
      select: {
        shopId: true,
        allocation: true,
        charges: { select: { amount: true } },
        receipts: { select: { goodsReceipt: { select: { id: true, grNumber: true, grDate: true, items: { select: { id: true, productId: true, quantity: true, lineValue: true, product: { select: { productCode: true } } } } } } } },
      },
    });
    const total = voucher.charges.reduce((a, c) => a.plus(c.amount), ZERO);
    const items = voucher.receipts.flatMap((r) => r.goodsReceipt.items.map((i) => ({ ...i, gr: r.goodsReceipt })));
    if (!items.length) throw new BadRequestException('The receipts have no lines');
    const weights = items.map((i) => (voucher.allocation === LandedCostAllocation.QUANTITY ? i.quantity : i.lineValue));
    if (weights.every((w) => new Prisma.Decimal(w).lte(0))) throw new BadRequestException(`The receipts have no ${voucher.allocation === LandedCostAllocation.QUANTITY ? 'quantities' : 'values'} to spread the charges over`);
    const shares = spreadCharges(total, weights);

    // What each line still has in stock: its FIFO layers, or for average cost the shop's stock on hand handed to the
    // newest receipts first.
    const method = (await db.shop.findUnique({ where: { id: voucher.shopId }, select: { costingMethod: true } }))?.costingMethod ?? CostingMethod.AVERAGE;
    const onHand = new Map<string, Prisma.Decimal>();
    const groups = new Map<string, typeof items>();
    for (const item of items) {
      const key = method === CostingMethod.FIFO ? `${item.gr.id}:${item.productId}` : item.productId;
      groups.set(key, [...(groups.get(key) ?? []), item]);
    }
    for (const [key, group] of groups) {
      let pool: Prisma.Decimal;
      if (method === CostingMethod.FIFO) {
        const agg = await db.costLayer.aggregate({ where: { shopId: voucher.shopId, productId: group[0].productId, grId: group[0].gr.id }, _sum: { qtyRemaining: true } });
        pool = agg._sum.qtyRemaining ?? ZERO;
      } else {
        const summary = await db.stockSummary.findUnique({ where: { shopId_productId: { shopId: voucher.shopId, productId: key } }, select: { currentStock: true } });
        pool = summary?.currentStock ?? ZERO;
        group.sort((a, b) => b.gr.grDate.getTime() - a.gr.grDate.getTime());
      }
      onHandPerLine(pool, group.map((g) => g.quantity)).forEach((q, i) => onHand.set(group[i].id, q));
    }
    return items.map((item, i) => {
      const held = onHand.get(item.id) ?? ZERO;
      const { stock, cogs } = splitShare(shares[i], held, item.quantity);
      return { grItemId: item.id, grId: item.gr.id, grNumber: item.gr.grNumber, productId: item.productId, productCode: item.product.productCode, quantity: item.quantity, lineValue: item.lineValue, amount: shares[i], onHand: held, stockAmount: stock, cogsAmount: cogs };
    });
  }

  /** The receipts: posted, of this shop, none twice. The charges' accounts: this company's, postable, allowed. */
  private async check(companyId: string, shopId: string, dto: CreateLandedCostDto) {
    if (new Set(dto.receiptIds).size !== dto.receiptIds.length) throw new BadRequestException('A receipt is listed twice');
    const receipts = await this.prisma.goodsReceiptHeader.findMany({ where: { id: { in: dto.receiptIds }, shopId }, select: { id: true, status: true, grDate: true, grNumber: true } });
    if (receipts.length !== dto.receiptIds.length) throw new BadRequestException("Every receipt must be one of this shop's goods receipts");
    const draft = receipts.find((r) => r.status !== DocumentStatus.POSTED);
    if (draft) throw new BadRequestException(`${draft.grNumber} is not posted`);
    const latest = receipts.reduce((d, r) => (r.grDate > d ? r.grDate : d), receipts[0].grDate);
    if (new Date(dto.voucherDate) < latest) throw new BadRequestException('The voucher date cannot be before a receipt it covers');
    const accountIds = [...new Set(dto.charges.map((c) => c.accountId).filter((a): a is string => !!a))];
    if (accountIds.length) {
      const accounts = await this.prisma.glAccount.findMany({ where: { id: { in: accountIds }, companyId, isGroup: false, isActive: true, isFrozen: false }, select: { id: true, accountType: true, name: true } });
      if (accounts.length !== accountIds.length) throw new BadRequestException("Every charge's account must be an active ledger account of this company");
      const refused = accounts.find((a) => a.accountType && REFUSED_ACCOUNT_TYPES.includes(a.accountType));
      if (refused) throw new BadRequestException(`${refused.name} can't take a landed cost charge; for an amount owed to a supplier, use a supplier bill`);
    }
  }

  private async valuationAccount(tx: Db, companyId: string) {
    const account = await tx.glAccount.findFirst({ where: { companyId, accountType: GlAccountType.EXPENSES_INCLUDED_IN_VALUATION, isGroup: false, isActive: true }, select: { id: true } });
    if (!account) throw new BadRequestException('Choose the account each charge is credited to (there is no Expenses Included In Valuation account)');
    return account.id;
  }
}
