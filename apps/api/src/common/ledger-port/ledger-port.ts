import type { Prisma, TransactionType } from '@prisma/client';

/**
 * What Inventory tells the books when a stock document changes stock.
 *
 * Inventory code states what happened to the stock ("received", "written off", "counted") and what it was worth,
 * and never says which accounts that touches: the mapping from a stock fact to ledger lines lives in Accounting
 * (`modules/accounting/posting/stock-ledger.adapter.ts`), which provides `LEDGER_PORT`. Inventory modules import
 * this file and nothing from Accounting or Compliance (`common/architecture/import-direction.spec.ts` checks it).
 *
 * Every method runs inside the caller's database transaction and returns nothing:
 * - it does nothing for a company whose books are not active, so a workspace without accounting behaves as before;
 * - it never catches. A posting the books refuse (a closed period, a frozen account) throws, the caller's
 *   transaction rolls back, and the stock document is not saved. The books never lag and never drift.
 *
 * Values are what the stock ledger recorded when the movement was written (`movement.value`), never recomputed.
 */
export const LEDGER_PORT = Symbol('LEDGER_PORT');

export type LedgerTx = Prisma.TransactionClient;

type Money = Prisma.Decimal;

/** Who the books record as the creator: the user who acted, or nobody for a background job. */
type Actor = string | null;

/** How a stock fact's value splits by the product's category text (as the product carries it). The books pick the stock account for each; `null` is a product with no category and the default takes it. */
export interface StockCategoryValue {
  category: string | null;
  value: Money;
}

/** A goods receipt was posted: stock came in at what the receipt cost. */
export interface StockReceivedFact {
  shopId: string;
  userId: Actor;
  goodsReceiptId: string;
  grNumber: string;
  grDate: Date;
  supplierName: string;
  /** What the stock ledger recorded for the receipt's lines. */
  stockValue: Money;
  /** How that value splits by product category, when the receipt says (Stock In Hand takes the whole sum otherwise). */
  byCategory?: StockCategoryValue[];
}

/** A goods issue was posted: stock left at its cost. */
export interface StockIssuedFact {
  shopId: string;
  userId: Actor;
  issueId: string;
  giNumber: string;
  giDate: Date;
  /** The issue form's free-text type ("Sales Order", "Damage", ...): it decides where the cost is charged. */
  issueType: string | null;
  /** The cost that left. */
  issuedValue: Money;
  /** How that cost splits by product category, when the issue says (Stock In Hand takes the whole sum otherwise). */
  byCategory?: StockCategoryValue[];
}

/** Unused stock came back against goods issues: it returns at what it cost, against the account each issue was charged to. */
export interface StockIssueReturnedFact {
  shopId: string;
  userId: Actor;
  returnId: string;
  returnNumber: string;
  returnDate: Date;
  /** What came back at cost, by the issue type of the issue it came back against (that issue's account is credited). */
  returned: Array<{ issueType: string | null; value: Money }>;
  /** How what came back splits by product category. */
  returnedByCategory?: StockCategoryValue[];
  /** The part of it written off as damaged or expired straight away. */
  writtenOffValue: Money;
  /** How the written-off part splits by product category. */
  writtenOffByCategory?: StockCategoryValue[];
}

/** A stock transfer was posted: stock left one store at its cost and arrived in the other at what it cost there. */
export interface StockTransferredFact {
  fromShopId: string;
  toShopId: string;
  userId: Actor;
  transferId: string;
  transferNumber: string;
  transferDate: Date;
  /** What the sending store's stock ledger recorded going out. */
  valueOut: Money;
  /** How the outgoing value splits by product category. */
  outByCategory?: StockCategoryValue[];
  /** What the receiving store's stock ledger recorded coming in. A rounding paisa against `valueOut` is possible. */
  valueIn: Money;
  /** How the incoming value splits by product category. */
  inByCategory?: StockCategoryValue[];
}

/** A stocktake was posted: its variances moved stock. */
export interface StockCountedFact {
  shopId: string;
  userId: Actor;
  sessionId: string;
  sessionNumber: string;
  /** Book value the count added (surpluses) less what it removed (shortfalls); negative for a net shortfall. */
  netValue: Money;
  /** How that net value splits by product category. */
  byCategory?: StockCategoryValue[];
}

/** Stock was written off at its cost: a damaged-stock document, or a scrapped lot. */
export type StockWrittenOffFact = {
  shopId: string;
  userId: Actor;
  /** The cost that left. */
  value: Money;
  /** How that cost splits by product category. */
  byCategory?: StockCategoryValue[];
} & (
  | { kind: 'DAMAGED_STOCK'; damageId: string; damageNumber: string; damageDate: Date; reason: string | null }
  | { kind: 'LOT_SCRAP'; lotId: string; lotNumber: string; reason: string | undefined }
);

/** Stock changed outside any receipt or issue: a bulk import's sync to a target level, or an opening-stock entry. */
export type StockAdjustedFact = {
  shopId: string;
  userId: Actor;
  /** The stock ledger row the change wrote. */
  movementId: string;
  reference: string;
  /** What the movement was worth: positive when stock came in, negative when it left. */
  value: Money;
  /** How that value splits by product category. */
  byCategory?: StockCategoryValue[];
} & (
  | { kind: 'BULK_SYNC'; productCode: string }
  | { kind: 'OPENING_STOCK'; remarks: string }
);

/** Stock left to a customer at its cost: a sales-order shipment, or a counter sale. */
export type CostOfSaleFact = {
  shopId: string;
  userId: Actor;
  soNumber: string;
  /** The cost that left. */
  cost: Money;
  /** How that cost splits by product category. */
  byCategory?: StockCategoryValue[];
} & (
  /** One per shipment, keyed by its stock ledger row, so a replayed shipment posts nothing twice. */
  | { kind: 'SALES_ORDER_SHIPMENT'; movementId: string }
  | { kind: 'POS_SALE'; orderId: string }
);

/** A landed cost voucher was posted: its charges were added to the stock on hand and to the cost of what was sold. */
export interface LandedCostPostedFact {
  shopId: string;
  companyId: string;
  userId: Actor;
  voucherId: string;
  voucherNumber: string;
  voucherDate: Date;
  /** The share of the charges that went into stock still on hand. */
  stockValue: Money;
  /** The share that belongs to goods already sold. */
  costOfSalesValue: Money;
  /** What each charge was credited to. A charge with no account falls back to the company's valuation account. */
  charges: { accountId: string | null; amount: Money; description: string }[];
}

/**
 * Stock was revalued after an earlier-dated movement: the stock value moved by `difference`, and each outflow's
 * share of it goes back to the account that outflow was charged to.
 */
export interface StockRevaluedFact {
  shopId: string;
  userId: Actor;
  requestId: string;
  reference: string;
  /** The day the revaluation is booked, in the shop's calendar. */
  postingDate: Date;
  /** The category text of the product revalued (a repost plays one shop and product): the books post the difference to its account when one is mapped, Stock In Hand otherwise. */
  category?: string | null;
  /** The date of the movement that triggered the repost. */
  fromDate: Date;
  /** When the repost was asked for. */
  queuedAt: Date;
  /** Replayed value less the book value. Never zero: nothing is announced for a repost that changes nothing. */
  difference: Money;
  /** Each outflow whose cost changed, by the kind of movement it was and when it was recorded. Zero shares are left out. */
  shares: { transactionType: TransactionType; share: Money; movedAt: Date }[];
}

/** Goods came back from a customer: stock returned at its cost, part of it written off as damaged. */
export interface CustomerReturnReceivedFact {
  shopId: string;
  userId: Actor;
  returnId: string;
  returnNumber: string;
  returnDate: Date;
  /** The cost the returned stock came back at (all lines, damaged ones included). */
  returnedValue: Money;
  /** How the returned value splits by product category. */
  returnedByCategory?: StockCategoryValue[];
  /** The part of it written off as damaged straight away. */
  writtenOffValue: Money;
  /** How the written-off part splits by product category. */
  writtenOffByCategory?: StockCategoryValue[];
}

/** What a return to a supplier is worth to the supplier, before and after GST. */
export interface SupplierReturnPricing {
  reverseCharge: boolean;
  taxableValue: Money;
  /** What the supplier owes back: before GST under reverse charge, else with it. */
  totalValue: Money;
  totalCgst: Money;
  totalSgst: Money;
  totalIgst: Money;
  totalCess: Money;
  items: { itcEligible?: boolean | null; cgstAmount?: Money; sgstAmount?: Money; igstAmount?: Money; cessAmount?: Money }[];
}

/** Goods went back to a supplier: stock left at its cost, and the supplier owes the return's worth. */
export interface SupplierReturnShippedFact {
  shopId: string;
  userId: Actor;
  returnId: string;
  returnNumber: string;
  returnDate: Date;
  /** Null for a return with no supplier recorded. */
  supplierId: string | null;
  supplierName: string;
  /** The cost that left. */
  stockValue: Money;
  /** How that cost splits by product category. */
  stockByCategory?: StockCategoryValue[];
  pricing: SupplierReturnPricing;
  /** The tax template of the supplier's bill for the receipt, whose accounts take the tax given up. */
  taxTemplateId: string | null;
}

export interface LedgerPort {
  onStockReceived(tx: LedgerTx, fact: StockReceivedFact): Promise<void>;
  onStockIssued(tx: LedgerTx, fact: StockIssuedFact): Promise<void>;
  onStockIssueReturned(tx: LedgerTx, fact: StockIssueReturnedFact): Promise<void>;
  onStockTransferred(tx: LedgerTx, fact: StockTransferredFact): Promise<void>;
  onStockCounted(tx: LedgerTx, fact: StockCountedFact): Promise<void>;
  onStockWrittenOff(tx: LedgerTx, fact: StockWrittenOffFact): Promise<void>;
  onStockAdjusted(tx: LedgerTx, fact: StockAdjustedFact): Promise<void>;
  onCostOfSale(tx: LedgerTx, fact: CostOfSaleFact): Promise<void>;
  onLandedCostPosted(tx: LedgerTx, fact: LandedCostPostedFact): Promise<void>;
  onStockRevalued(tx: LedgerTx, fact: StockRevaluedFact): Promise<void>;
  onCustomerReturnReceived(tx: LedgerTx, fact: CustomerReturnReceivedFact): Promise<void>;
  onSupplierReturnShipped(tx: LedgerTx, fact: SupplierReturnShippedFact): Promise<void>;
}
