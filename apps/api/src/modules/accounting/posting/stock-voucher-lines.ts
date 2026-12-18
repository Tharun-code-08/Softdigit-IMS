import { Prisma, TransactionType } from '@prisma/client';
import type {
  CostOfSaleFact,
  CustomerReturnReceivedFact,
  LandedCostPostedFact,
  StockAdjustedFact,
  StockCountedFact,
  StockIssuedFact,
  StockIssueReturnedFact,
  StockReceivedFact,
  StockRevaluedFact,
  StockTransferredFact,
  StockWrittenOffFact,
  SupplierReturnShippedFact,
} from '../../../common/ledger-port/ledger-port';
import type { TaxAccounts } from '../../../common/tax/document-tax';
import { supplierReturnVoucherLines } from '../../supplier-bills/supplier-return-lines';
import { goodsIssueAccount, type AccountKey, type VoucherInput, type VoucherLine } from './document-voucher.service';

/**
 * What each stock fact posts: the voucher for a stock document, as `DocumentVoucherService.post` takes it.
 *
 * The `(sourceType, sourceId, sourceEvent)` of a voucher is its identity: a replay finds the voucher by it, and
 * reversals, reposts and the ledger-health check look vouchers up by it. Change one of them and documents posted
 * before the change are no longer found. `stock-voucher-lines.spec.ts` pins every voucher against what the stock
 * services posted inline before the ledger port existed.
 */

const ZERO = new Prisma.Decimal(0);

/** Goods receipt: Dr Stock In Hand / Cr Stock Received But Not Billed (cleared when the bill is posted). */
export function stockReceivedVoucher(f: StockReceivedFact): VoucherInput {
  return {
    shopId: f.shopId,
    sourceType: 'GOODS_RECEIPT',
    sourceId: f.goodsReceiptId,
    sourceEvent: 'POST',
    postingDate: f.grDate,
    reference: f.grNumber,
    description: `Goods receipt ${f.grNumber} from ${f.supplierName}`,
    createdById: f.userId,
    lines: [
      { key: 'stock_in_hand', shopId: f.shopId, amount: f.stockValue },
      { key: 'stock_received_not_billed', shopId: f.shopId, amount: f.stockValue.neg() },
    ],
  };
}

/** Goods issue: the issue type's account (sales order: cost of goods sold, damage: stock damage, else stock adjustment) / Cr Stock In Hand. */
export function stockIssuedVoucher(f: StockIssuedFact): VoucherInput {
  return {
    shopId: f.shopId,
    sourceType: 'GOODS_ISSUE',
    sourceId: f.issueId,
    sourceEvent: 'POST',
    postingDate: f.giDate,
    reference: f.giNumber,
    description: `Goods issue ${f.giNumber} (${f.issueType})`,
    createdById: f.userId,
    lines: [
      { key: goodsIssueAccount(f.issueType), shopId: f.shopId, amount: f.issuedValue },
      { key: 'stock_in_hand', shopId: f.shopId, amount: f.issuedValue.neg() },
    ],
  };
}

/**
 * Unused stock back against goods issues: Dr Stock In Hand / Cr the account each issue was charged to (by issue type),
 * at the cost it left at; what came back damaged or expired then leaves to Stock Damage.
 */
export function stockIssueReturnedVoucher(f: StockIssueReturnedFact): VoucherInput {
  const total = f.returned.reduce((sum, r) => sum.add(r.value), ZERO);
  return {
    shopId: f.shopId,
    sourceType: 'GOODS_ISSUE_RETURN',
    sourceId: f.returnId,
    sourceEvent: 'POST',
    postingDate: f.returnDate,
    reference: f.returnNumber,
    description: `Goods issue return ${f.returnNumber}: stock back at cost`,
    createdById: f.userId,
    lines: [
      { key: 'stock_in_hand', shopId: f.shopId, amount: total },
      ...f.returned.map((r) => ({ key: goodsIssueAccount(r.issueType), shopId: f.shopId, amount: r.value.neg() })),
      { key: 'stock_damage', shopId: f.shopId, amount: f.writtenOffValue },
      { key: 'stock_in_hand', shopId: f.shopId, amount: f.writtenOffValue.neg() },
    ],
  };
}

/**
 * Stock transfer: Dr Stock In Hand at the destination / Cr Stock In Hand at the source. Each side is what that
 * shop's stock ledger recorded; a rounding paisa between them goes to Stock Adjustment.
 */
export function stockTransferredVoucher(f: StockTransferredFact): VoucherInput {
  return {
    shopId: f.fromShopId,
    sourceType: 'STOCK_TRANSFER',
    sourceId: f.transferId,
    sourceEvent: 'POST',
    postingDate: f.transferDate,
    reference: f.transferNumber,
    description: `Stock transfer ${f.transferNumber}`,
    createdById: f.userId,
    lines: [
      { key: 'stock_in_hand', shopId: f.toShopId, amount: f.valueIn },
      { key: 'stock_in_hand', shopId: f.fromShopId, amount: f.valueOut.neg() },
      { key: 'stock_adjustment', shopId: f.toShopId, amount: f.valueOut.sub(f.valueIn) },
    ],
  };
}

/** Stocktake: a net surplus is Dr Stock In Hand / Cr Stock Adjustment; a net shortfall the reverse. */
export function stockCountedVoucher(f: StockCountedFact): VoucherInput {
  return {
    shopId: f.shopId,
    sourceType: 'STOCKTAKE',
    sourceId: f.sessionId,
    sourceEvent: 'POST',
    reference: f.sessionNumber,
    description: `Stocktake ${f.sessionNumber} variances`,
    createdById: f.userId,
    lines: [
      { key: 'stock_in_hand', shopId: f.shopId, amount: f.netValue },
      { key: 'stock_adjustment', shopId: f.shopId, amount: f.netValue.neg() },
    ],
  };
}

/** Damaged stock and a scrapped lot: Dr Stock Damage / Cr Stock In Hand, at the cost that left. A lot is dated today. */
export function stockWrittenOffVoucher(f: StockWrittenOffFact): VoucherInput {
  const lines: VoucherLine[] = [
    { key: 'stock_damage', shopId: f.shopId, amount: f.value },
    { key: 'stock_in_hand', shopId: f.shopId, amount: f.value.neg() },
  ];
  if (f.kind === 'DAMAGED_STOCK') {
    return {
      shopId: f.shopId,
      sourceType: 'DAMAGED_STOCK',
      sourceId: f.damageId,
      sourceEvent: 'POST',
      postingDate: f.damageDate,
      reference: f.damageNumber,
      description: `Damaged stock ${f.damageNumber}${f.reason ? `: ${f.reason}` : ''}`.slice(0, 500),
      createdById: f.userId,
      lines,
    };
  }
  return {
    shopId: f.shopId,
    sourceType: 'INVENTORY_LOT',
    sourceId: f.lotId,
    sourceEvent: 'SCRAP',
    reference: `LOT-SCRAP:${f.lotNumber}`,
    description: `Lot ${f.lotNumber} scrapped${f.reason ? `: ${f.reason}` : ''}`.slice(0, 500),
    createdById: f.userId,
    lines,
  };
}

/** Stock added or removed outside a receipt or issue: stock up is Dr Stock In Hand / Cr Stock Adjustment, stock down the reverse. */
export function stockAdjustedVoucher(f: StockAdjustedFact): VoucherInput {
  return {
    shopId: f.shopId,
    sourceType: 'STOCK_MOVEMENT',
    sourceId: f.movementId,
    sourceEvent: f.kind === 'BULK_SYNC' ? 'BULK_SYNC' : 'OPENING_STOCK',
    reference: f.reference,
    description: f.kind === 'BULK_SYNC' ? `Bulk import stock sync for ${f.productCode}` : f.remarks,
    createdById: f.userId,
    lines: [
      { key: 'stock_in_hand', shopId: f.shopId, amount: f.value },
      { key: 'stock_adjustment', shopId: f.shopId, amount: f.value.neg() },
    ],
  };
}

/** Cost of a shipment or a counter sale: Dr Cost of Goods Sold / Cr Stock In Hand, at the cost that left. */
export function costOfSaleVoucher(f: CostOfSaleFact): VoucherInput {
  const lines: VoucherLine[] = [
    { key: 'cost_of_goods_sold', shopId: f.shopId, amount: f.cost },
    { key: 'stock_in_hand', shopId: f.shopId, amount: f.cost.neg() },
  ];
  if (f.kind === 'SALES_ORDER_SHIPMENT') {
    return {
      shopId: f.shopId,
      sourceType: 'SALES_ORDER_SHIPMENT',
      sourceId: f.movementId,
      sourceEvent: 'POST',
      reference: f.soNumber,
      description: `Cost of goods shipped on ${f.soNumber}`,
      createdById: f.userId,
      lines,
    };
  }
  return {
    shopId: f.shopId,
    sourceType: 'POS_SALE',
    sourceId: f.orderId,
    sourceEvent: 'COST_OF_SALES',
    reference: f.soNumber,
    description: `Cost of POS sale ${f.soNumber}`,
    createdById: f.userId,
    lines,
  };
}

/**
 * Landed cost: Dr Stock In Hand and Dr Cost of Goods Sold / Cr each charge's account. A charge with no account
 * is credited to `valuationAccount()`, looked up only when the books are active and a charge needs it.
 */
export function landedCostPostedVoucher(f: LandedCostPostedFact, valuationAccount: () => Promise<string>): VoucherInput {
  return {
    shopId: f.shopId,
    sourceType: 'LANDED_COST',
    sourceId: f.voucherId,
    sourceEvent: 'POST',
    postingDate: f.voucherDate,
    reference: f.voucherNumber,
    description: `Landed cost ${f.voucherNumber}`,
    createdById: f.userId,
    lines: async () => {
      const fallback = f.charges.some((c) => !c.accountId) ? await valuationAccount() : null;
      const out: VoucherLine[] = [
        { key: 'stock_in_hand', shopId: f.shopId, amount: f.stockValue },
        { key: 'cost_of_goods_sold', shopId: f.shopId, amount: f.costOfSalesValue },
      ];
      for (const c of f.charges) out.push({ accountId: c.accountId ?? fallback!, shopId: f.shopId, amount: new Prisma.Decimal(c.amount).neg(), remarks: c.description });
      return out;
    },
  };
}

/** The account an outflow's cost was charged to, which takes its share of a revaluation. */
export function repostAccount(type: TransactionType): 'stock_damage' | 'stock_adjustment' | 'cost_of_goods_sold' {
  if (type === TransactionType.DAMAGE) return 'stock_damage';
  if (type === TransactionType.ADJUSTMENT) return 'stock_adjustment';
  return 'cost_of_goods_sold';
}

/**
 * Revaluation: Dr/Cr Stock In Hand by the difference. Each outflow's share goes back to the account it was charged
 * to; anything left (an earlier revaluation the replay worked out again) to `rest`: Cost of Goods Sold, or
 * Temporary Opening for stock that moved before the books did.
 */
export function stockRevaluedVoucher(f: StockRevaluedFact, rest: 'cost_of_goods_sold' | 'temporary_opening' = 'cost_of_goods_sold'): VoucherInput {
  const byAccount = new Map<AccountKey, Prisma.Decimal>();
  for (const { transactionType, share } of f.shares) {
    const key = repostAccount(transactionType);
    byAccount.set(key, (byAccount.get(key) ?? ZERO).add(share));
  }
  const shared = [...byAccount.values()].reduce((a, v) => a.add(v), ZERO);
  byAccount.set(rest, (byAccount.get(rest) ?? ZERO).add(f.difference.sub(shared)));
  const lines: VoucherLine[] = [{ key: 'stock_in_hand', shopId: f.shopId, amount: f.difference }];
  for (const [key, amount] of byAccount) lines.push({ key, shopId: f.shopId, amount: amount.neg() });
  return {
    shopId: f.shopId,
    sourceType: 'STOCK_REPOST',
    sourceId: f.requestId,
    sourceEvent: 'POST',
    postingDate: f.postingDate,
    reference: f.reference,
    description: `Stock revalued after a movement dated ${f.fromDate.toISOString().slice(0, 10)}`,
    createdById: f.userId,
    lines,
  };
}

/**
 * Customer return, stock side: the stock comes back at cost against Cost of Goods Sold (Dr Stock In Hand / Cr Cost
 * of Goods Sold); damaged lines then leave to Stock Damage. The credit note's sales side is a separate voucher.
 */
export function customerReturnReceivedVoucher(f: CustomerReturnReceivedFact): VoucherInput {
  return {
    shopId: f.shopId,
    sourceType: 'CUSTOMER_RETURN',
    sourceId: f.returnId,
    sourceEvent: 'POST',
    postingDate: f.returnDate,
    reference: f.returnNumber,
    description: `Customer return ${f.returnNumber}: stock back at cost`,
    createdById: f.userId,
    lines: [
      { key: 'stock_in_hand', shopId: f.shopId, amount: f.returnedValue },
      { key: 'cost_of_goods_sold', shopId: f.shopId, amount: f.returnedValue.neg() },
      { key: 'stock_damage', shopId: f.shopId, amount: f.writtenOffValue },
      { key: 'stock_in_hand', shopId: f.shopId, amount: f.writtenOffValue.neg() },
    ],
  };
}

/**
 * Supplier return: the supplier owes the return back (Dr Creditors, whether or not a bill took it yet), the stock
 * leaves at cost (Cr Stock In Hand), the input tax the bill claimed is given up on its tax accounts (under reverse
 * charge both RCM sides reverse), and the difference is a purchase variance. With no supplier recorded the return
 * reduces Stock Received But Not Billed. `taxAccounts()` runs only when the books are active.
 */
export function supplierReturnShippedVoucher(f: SupplierReturnShippedFact, taxAccounts: () => Promise<TaxAccounts | undefined>): VoucherInput {
  return {
    shopId: f.shopId,
    sourceType: 'SUPPLIER_RETURN',
    sourceId: f.returnId,
    sourceEvent: 'POST',
    postingDate: f.returnDate,
    reference: f.returnNumber,
    description: `Supplier return ${f.returnNumber} to ${f.supplierName}`,
    createdById: f.userId,
    lines: async () =>
      supplierReturnVoucherLines(
        {
          shopId: f.shopId,
          supplierId: f.supplierId,
          reverseCharge: f.pricing.reverseCharge,
          taxableValue: f.pricing.taxableValue,
          totalValue: f.pricing.totalValue,
          totalCgst: f.pricing.totalCgst,
          totalSgst: f.pricing.totalSgst,
          totalIgst: f.pricing.totalIgst,
          totalCess: f.pricing.totalCess,
          items: f.pricing.items,
        },
        f.stockValue,
        await taxAccounts(),
      ),
  };
}
