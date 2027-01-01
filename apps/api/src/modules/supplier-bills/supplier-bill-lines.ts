import { BadRequestException } from '@nestjs/common';
import { GlAccountType, GlPartyType, GlRootType, GstSupplyType, Prisma } from '@prisma/client';
import { GST_COMPONENTS, type GstComponent } from '../../common/utils/gst-engine';
import { looksLikeGstin } from '../../common/utils/gstin';
import { roundMoney } from '../../common/utils/money';
import { partyGstStateCode, shopGstStateCode, supplyTypeFor } from '../../common/utils/place-of-supply';
import { computeSalesOrderLineTotals, forLine, productGstRateToLinePercents } from '../../common/utils/sales-order-gst';
import { servicePeriod } from '../accounting/deferred/deferred-schedule';
import { toBase } from '../accounting/fx/exchange-rates';
import { tagged } from '../accounting/dimensions/dimension-rules';
import { linesInBase } from '../accounting/posting/document-fx';
import type { AccountKey, VoucherLine } from '../accounting/posting/document-voucher.service';
import { taxLine } from '../accounting/posting/sales-lines';
import type { TaxAccounts } from '../../common/tax/document-tax';
import { itemTaxFor, loadHsnRates, type HsnRates, type ItemTax, type ItemTaxSource } from '../../common/tax/item-tax';

const ZERO = new Prisma.Decimal(0);

export type BillLineInput = {
  description: string;
  accountId?: string;
  quantity: number;
  uom?: string;
  unitCost: number;
  discountAmount?: number;
  /** Combined GST %; defaults to the HSN code's rate (GST setup) as billLineTax decides, else 0. */
  gstRate?: number;
  /** Cess % of the taxable value; only with gstRate (otherwise the HSN code's cess applies). */
  cessRate?: number;
  /** Cess per unit; only with gstRate. */
  cessPerUnit?: number;
  hsnCode?: string;
  /** Its input tax can be claimed (default); false for blocked credit, which is charged to the line's account. */
  itcEligible?: boolean;
  /** A service over a period (6.4b): both dates or neither; its cost is deferred and recognized over them. */
  serviceStartDate?: string;
  serviceEndDate?: string;
  /** Accounting dimensions (10.1b) of this line, over the bill's: { dimensionId: valueId }, checked by the service. */
  dimensions?: Record<string, string>;
};

export type BillLineRow = {
  lineNo: number;
  description: string;
  accountId: string | null;
  hsnCode: string | null;
  quantity: Prisma.Decimal;
  uom: string;
  unitCost: Prisma.Decimal;
  gstRate: Prisma.Decimal;
  taxableValue: Prisma.Decimal;
  cgstAmount: Prisma.Decimal;
  sgstAmount: Prisma.Decimal;
  igstAmount: Prisma.Decimal;
  cessRate: Prisma.Decimal;
  cessPerUnit: Prisma.Decimal;
  cessAmount: Prisma.Decimal;
  lineValue: Prisma.Decimal;
  itcEligible: boolean;
  serviceStartDate?: Date | null;
  serviceEndDate?: Date | null;
  dimensions?: Record<string, string>;
};

export type BillTotals = { totalValue: Prisma.Decimal; taxableValue: Prisma.Decimal; totalCgst: Prisma.Decimal; totalSgst: Prisma.Decimal; totalIgst: Prisma.Decimal; totalCess: Prisma.Decimal };

/** The bill's totals from its lines. totalValue is what the supplier is owed: the lines' values (before GST under reverse charge). */
export function billTotals(rows: Pick<BillLineRow, 'taxableValue' | 'cgstAmount' | 'sgstAmount' | 'igstAmount' | 'cessAmount' | 'lineValue'>[]): BillTotals {
  const sum = (pick: (r: (typeof rows)[number]) => Prisma.Decimal) => roundMoney(rows.reduce((s, r) => s.add(pick(r)), ZERO));
  return {
    totalValue: sum((r) => r.lineValue),
    taxableValue: sum((r) => r.taxableValue),
    totalCgst: sum((r) => r.cgstAmount),
    totalSgst: sum((r) => r.sgstAmount),
    totalIgst: sum((r) => r.igstAmount),
    totalCess: sum((r) => r.cessAmount),
  };
}

/**
 * A supplier is GST-registered when its tax id reads as a GSTIN: a state code and a PAN. A foreign tax id starting with
 * digits (a UEN, an EIN) is not one.
 */
export function supplierIsRegistered(taxId: string | null | undefined): boolean {
  return looksLikeGstin(taxId);
}

/** How India may be written as a supplier's country (any case, dots dropped). */
const INDIA = new Set(['india', 'in', 'ind', 'bharat', 'republic of india']);

/** A supplier outside India (slice 9.4): no Indian GSTIN, and a country that is given and is not India. */
export function supplierAbroad(supplier: { taxId?: string | null; country?: string | null } | null | undefined): boolean {
  if (!supplier || supplierIsRegistered(supplier.taxId)) return false;
  const country = (supplier.country ?? '').trim().toLowerCase().replace(/\./g, '');
  return country !== '' && !INDIA.has(country);
}

/**
 * Whether a bill is an import (slice 9.4): as the request says, else when it is in a foreign currency or its supplier is
 * outside India.
 */
export function billIsImport(asked: boolean | null | undefined, foreignCurrency: boolean, supplier: { taxId?: string | null; country?: string | null } | null | undefined): boolean {
  if (asked !== undefined && asked !== null) return asked;
  return foreignCurrency || supplierAbroad(supplier);
}

/**
 * An import of goods carries no GST: a supplier outside India charges none, and the IGST on the goods is paid at customs,
 * on the bill of entry. Services from abroad are an import of services, under reverse charge.
 */
export function assertNoGstOnImportedGoods(
  rows: Pick<BillLineRow, 'cgstAmount' | 'sgstAmount' | 'igstAmount' | 'cessAmount'>[],
  bill: { isImport: boolean; reverseCharge: boolean },
): void {
  if (!bill.isImport || bill.reverseCharge) return;
  const index = rows.findIndex((r) => r.cgstAmount.gt(0) || r.sgstAmount.gt(0) || r.igstAmount.gt(0) || r.cessAmount.gt(0));
  if (index >= 0) {
    throw new BadRequestException(
      `Line ${index + 1}: a supplier outside India charges no GST. On goods the IGST is paid at customs: record it on the bill of entry. On services, mark the bill reverse charge (an import of services).`,
    );
  }
}

/**
 * A bill line's GST rate and cess. A rate given on the line always applies (with the line's own cess).
 * Otherwise the line takes its item's rate (its HSN code's, else the product's own) when the supplier is
 * GST-registered or the bill is under reverse charge. A supplier without a GSTIN cannot charge GST, so
 * its lines carry none unless one is given; nor do imported goods (slice 9.4: their IGST is paid at customs).
 */
export function billLineTax(
  hsnRates: HsnRates,
  input: {
    lineRate?: number | null;
    lineCessRate?: number | null;
    lineCessPerUnit?: number | null;
    hsnCode?: string | null;
    productRate?: Prisma.Decimal.Value | null;
    supplierRegistered: boolean;
    reverseCharge: boolean;
    /** An import of goods (not under reverse charge): no GST unless given, whatever the supplier's tax id says. */
    imported?: boolean;
  },
): ItemTax {
  const given = input.lineRate !== undefined && input.lineRate !== null;
  if (!given && (!input.supplierRegistered || input.imported) && !input.reverseCharge) {
    return { gstRate: ZERO, cessRate: ZERO, cessPerUnit: ZERO, source: 'NONE', hsnCode: input.hsnCode?.trim() || null, rateName: null };
  }
  return itemTaxFor(hsnRates, {
    lineRate: input.lineRate,
    lineCessRate: input.lineCessRate,
    lineCessPerUnit: input.lineCessPerUnit,
    hsnCode: input.hsnCode,
    productRate: input.productRate,
  });
}

/**
 * GST and cess on a line's value before GST, kept exactly as given (a goods-receipt line's value), split
 * into CGST + SGST or IGST. Worked out as one unit at that value, so the GST is on exactly that value,
 * with the cess per unit taken over the real quantity.
 */
export function taxOnValue(at: string, taxable: Prisma.Decimal, quantity: Prisma.Decimal, tax: ItemTax, supplyType: GstSupplyType) {
  const gst = forLine(at, () => productGstRateToLinePercents(Number(tax.gstRate), supplyType));
  const computed = forLine(at, () =>
    computeSalesOrderLineTotals(
      {
        quantity: 1,
        unitPrice: Number(taxable),
        cgstRate: gst.cgstPercent,
        sgstRate: gst.sgstPercent,
        igstRate: gst.igstPercent,
        cessRate: Number(tax.cessRate),
        cessPerUnit: Number(tax.cessPerUnit.mul(quantity)),
      },
      supplyType,
    ),
  );
  return {
    gstRate: computed.cgstRate.add(computed.sgstRate).add(computed.igstRate),
    cgstAmount: computed.cgstAmount,
    sgstAmount: computed.sgstAmount,
    igstAmount: computed.igstAmount,
    cessAmount: computed.cessAmount,
    taxAmount: computed.taxAmount,
  };
}

/** Account types a bill line may not be charged to: those other documents keep in step (stock, parties, money, tax, clearing). */
const NOT_FOR_BILL_LINES = new Set<GlAccountType>([
  GlAccountType.STOCK,
  GlAccountType.RECEIVABLE,
  GlAccountType.PAYABLE,
  GlAccountType.CASH,
  GlAccountType.BANK,
  GlAccountType.TAX,
  GlAccountType.STOCK_RECEIVED_NOT_BILLED,
  GlAccountType.TEMPORARY,
]);

/** The accounts a line of a bill without a goods receipt can be charged to: expense or asset, postable, not a control account. */
export async function billLineAccounts(tx: Prisma.TransactionClient, companyId: string) {
  const accounts = await tx.glAccount.findMany({
    where: { companyId, isGroup: false, isActive: true, isFrozen: false, rootType: { in: [GlRootType.EXPENSE, GlRootType.ASSET] } },
    select: { id: true, code: true, name: true, rootType: true, accountType: true },
  });
  return accounts
    .filter((a) => !(a.accountType && NOT_FOR_BILL_LINES.has(a.accountType)))
    .sort((a, b) => a.code.localeCompare(b.code, undefined, { numeric: true }));
}

/**
 * The lines of a bill without a goods receipt. Each line's GST rate comes from billLineTax. The GST is
 * split into CGST + SGST or IGST by the shop's and supplier's GSTIN states, and the amounts are worked
 * out as for sales lines. Under reverse charge a line is owed to the supplier before GST. Each line is
 * charged to an expense or asset account; once the books are active every line must name one.
 */
export async function buildBillLines(
  tx: Prisma.TransactionClient,
  args: {
    shopId: string;
    supplierId: string;
    items: BillLineInput[];
    requireAccounts: boolean;
    reverseCharge?: boolean;
    imported?: boolean;
    /** MRP pricing: the unit costs include GST. Never under reverse charge or on an import, whose GST is not in the price. */
    pricesIncludeTax?: boolean;
  },
): Promise<{ rows: BillLineRow[]; totals: BillTotals; supplyType: GstSupplyType; supplierRegistered: boolean; pricesIncludeTax: boolean }> {
  const [shop, supplier] = await Promise.all([
    tx.shop.findUnique({ where: { id: args.shopId }, select: { taxId: true, companyId: true, gstRegistration: { select: { stateCode: true } } } }),
    tx.supplier.findUnique({ where: { id: args.supplierId }, select: { taxId: true, state: true } }),
  ]);
  const reverseCharge = Boolean(args.reverseCharge);
  const pricesIncludeTax = Boolean(args.pricesIncludeTax) && !reverseCharge && !args.imported;
  const supplierRegistered = supplierIsRegistered(supplier?.taxId);
  // In-state or out-of-state: the shop's GST state against the supplier's (its GSTIN's, else its address's). An
  // import (slice 9.4: from a supplier outside India) is an inter-state supply: IGST.
  const supplyType = args.imported ? GstSupplyType.INTER_STATE : supplyTypeFor(shopGstStateCode(shop), partyGstStateCode(supplier));
  const hsnRates = await loadHsnRates(tx, shop?.companyId);
  const accountIds = [...new Set(args.items.map((i) => i.accountId).filter((v): v is string => Boolean(v)))];
  const accounts = accountIds.length
    ? await tx.glAccount.findMany({ where: { id: { in: accountIds }, companyId: shop?.companyId ?? undefined }, select: { id: true, name: true, rootType: true, accountType: true, isGroup: true, isActive: true, isFrozen: true } })
    : [];
  const accountOf = new Map(accounts.map((a) => [a.id, a]));

  const rows = args.items.map((item, index): BillLineRow => {
    const at = `Line ${index + 1}`;
    const description = item.description.trim();
    if (!description) throw new BadRequestException(`${at}: give a description`);
    if (item.accountId) {
      const account = accountOf.get(item.accountId);
      if (!account) throw new BadRequestException(`${at}: account not found`);
      if (account.isGroup || !account.isActive || account.isFrozen) throw new BadRequestException(`${at}: ${account.name} cannot be posted to`);
      const rootOk = account.rootType === GlRootType.EXPENSE || account.rootType === GlRootType.ASSET;
      if (!rootOk || (account.accountType && NOT_FOR_BILL_LINES.has(account.accountType))) {
        throw new BadRequestException(`${at}: charge it to an expense or asset account, not ${account.name}`);
      }
    } else if (args.requireAccounts) {
      throw new BadRequestException(`${at}: choose the account it is charged to`);
    }
    if (item.gstRate === undefined && (item.cessRate !== undefined || item.cessPerUnit !== undefined)) {
      throw new BadRequestException(`${at}: give the GST rate with the cess`);
    }
    const hsnCode = item.hsnCode?.trim() || null;
    const tax = billLineTax(hsnRates, { lineRate: item.gstRate, lineCessRate: item.cessRate, lineCessPerUnit: item.cessPerUnit, hsnCode, supplierRegistered, reverseCharge, imported: args.imported });
    const gst = forLine(at, () => productGstRateToLinePercents(Number(tax.gstRate), supplyType));
    const computed = forLine(at, () =>
      computeSalesOrderLineTotals(
        {
          quantity: item.quantity,
          unitPrice: item.unitCost,
          discountAmount: item.discountAmount ?? 0,
          cgstRate: gst.cgstPercent,
          sgstRate: gst.sgstPercent,
          igstRate: gst.igstPercent,
          cessRate: Number(tax.cessRate),
          cessPerUnit: Number(tax.cessPerUnit),
          pricesIncludeTax,
        },
        supplyType,
      ),
    );
    if (computed.quantity.lte(0)) throw new BadRequestException(`${at}: quantity must be more than zero`);
    const service = servicePeriod(item.serviceStartDate, item.serviceEndDate, at);
    if (service && !item.accountId) throw new BadRequestException(`${at}: a service period needs the account its cost is recognized into`);
    return {
      lineNo: index + 1,
      description,
      accountId: item.accountId ?? null,
      hsnCode,
      quantity: computed.quantity,
      uom: (item.uom ?? 'NOS').trim() || 'NOS',
      unitCost: computed.unitPrice,
      gstRate: computed.cgstRate.add(computed.sgstRate).add(computed.igstRate),
      taxableValue: computed.taxable,
      cgstAmount: computed.cgstAmount,
      sgstAmount: computed.sgstAmount,
      igstAmount: computed.igstAmount,
      cessRate: computed.cessRate,
      cessPerUnit: computed.cessPerUnit,
      cessAmount: computed.cessAmount,
      lineValue: reverseCharge ? computed.taxable : computed.lineValue,
      itcEligible: item.itcEligible ?? true,
      serviceStartDate: service?.start ?? null,
      serviceEndDate: service?.end ?? null,
      dimensions: item.dimensions ?? {},
    };
  });
  return { rows, totals: billTotals(rows), supplyType, supplierRegistered, pricesIncludeTax };
}

/** One goods-receipt line on its bill: the supplier's price where it differs, and the GST they charged. */
export type ReceiptBillLineInput = {
  grItemId: string;
  unitCost?: number;
  gstRate?: number;
  cessRate?: number;
  cessPerUnit?: number;
  itcEligible?: boolean;
};

export type ReceiptBillItem = {
  id: string;
  productId: string;
  quantity: Prisma.Decimal;
  uom: string;
  purchaseRate: Prisma.Decimal;
  lineValue: Prisma.Decimal;
  product?: { hsnCode: string | null; gstRate: Prisma.Decimal } | null;
};

export type ReceiptBillRow = Omit<BillLineRow, 'description' | 'accountId'> & {
  grItemId: string;
  productId: string;
  /** The receipt's price for the line. */
  receiptRate: Prisma.Decimal;
  /** Where the GST rate came from: given on the line, the HSN code, the product, or none. */
  rateSource: ItemTaxSource;
};

/**
 * The lines of a bill from a goods receipt. Each line is the receipt line at the receipt's value, or at
 * the supplier's price where one is given. Its GST is on that value, at the rate billLineTax decides (the
 * product's HSN code, else its own rate), split by the shop's and supplier's states. Under reverse charge
 * a line is owed to the supplier before GST. The variance is the bill's value before GST less the
 * receipt's value.
 *
 * In a foreign currency (`rate`, 6.1c) the lines are in that currency: a line without the supplier's price is the
 * receipt's price converted at the rate, and the variance is in the base currency (the bill's value before GST there,
 * as its voucher posts it, less the receipt's value), so its voucher clears exactly what the receipt put into Stock
 * Received But Not Billed. An import's GST is IGST.
 */
export async function buildReceiptBillLines(
  db: Pick<Prisma.TransactionClient, 'hsnCode'>,
  args: {
    companyId: string;
    shopTaxId?: string | null;
    /** The state of the shop's GST registration, used when the shop has no GSTIN of its own. */
    shopRegistrationState?: string | null;
    supplierTaxId?: string | null;
    /** The state in the supplier's address, used when it has no GSTIN. */
    supplierState?: string | null;
    reverseCharge?: boolean;
    /** A foreign-currency bill's rate to the base currency. */
    rate?: Prisma.Decimal | null;
    /** An import (slice 9.4): IGST, as for a foreign-currency bill. */
    imported?: boolean;
    items: ReceiptBillItem[];
    lines?: ReceiptBillLineInput[];
  },
): Promise<{ rows: ReceiptBillRow[]; totals: BillTotals; supplyType: GstSupplyType; supplierRegistered: boolean; receiptValue: Prisma.Decimal; varianceAmount: Prisma.Decimal; beforeTaxInBase: Prisma.Decimal }> {
  const reverseCharge = Boolean(args.reverseCharge);
  const supplierRegistered = supplierIsRegistered(args.supplierTaxId);
  const rate = args.rate ?? null;
  const supplyType = rate || args.imported
    ? GstSupplyType.INTER_STATE
    : supplyTypeFor(
        shopGstStateCode({ taxId: args.shopTaxId, gstRegistration: args.shopRegistrationState ? { stateCode: args.shopRegistrationState } : null }),
        partyGstStateCode({ taxId: args.supplierTaxId, state: args.supplierState }),
      );
  const given = new Map<string, ReceiptBillLineInput>();
  for (const line of args.lines ?? []) {
    if (!args.items.some((item) => item.id === line.grItemId)) throw new BadRequestException('A bill line names a line that is not on this goods receipt');
    if (given.has(line.grItemId)) throw new BadRequestException('Give each goods-receipt line once');
    given.set(line.grItemId, line);
  }
  const hsnRates = await loadHsnRates(db, args.companyId);

  const rows = args.items.map((item, index): ReceiptBillRow => {
    const at = `Line ${index + 1}`;
    const line = given.get(item.id);
    if (line?.gstRate === undefined && (line?.cessRate !== undefined || line?.cessPerUnit !== undefined)) {
      throw new BadRequestException(`${at}: give the GST rate with the cess`);
    }
    const priced = line?.unitCost !== undefined;
    // Unpriced: the receipt's price (and value), in a foreign currency converted at the rate.
    const unitCost = priced ? new Prisma.Decimal(line.unitCost!) : rate ? item.purchaseRate.div(rate).toDecimalPlaces(4, Prisma.Decimal.ROUND_HALF_UP) : item.purchaseRate;
    const taxable = priced ? roundMoney(unitCost.mul(item.quantity)) : roundMoney(rate ? new Prisma.Decimal(item.lineValue).div(rate) : item.lineValue);
    const tax = billLineTax(hsnRates, {
      lineRate: line?.gstRate,
      lineCessRate: line?.cessRate,
      lineCessPerUnit: line?.cessPerUnit,
      hsnCode: item.product?.hsnCode,
      productRate: item.product?.gstRate,
      supplierRegistered,
      reverseCharge,
      imported: args.imported,
    });
    const amounts = taxOnValue(at, taxable, item.quantity, tax, supplyType);
    return {
      lineNo: index + 1,
      grItemId: item.id,
      productId: item.productId,
      hsnCode: tax.hsnCode,
      quantity: item.quantity,
      uom: item.uom,
      unitCost: rate && !priced ? roundMoney(unitCost) : unitCost,
      receiptRate: item.purchaseRate,
      gstRate: amounts.gstRate,
      rateSource: tax.source,
      taxableValue: taxable,
      cgstAmount: amounts.cgstAmount,
      sgstAmount: amounts.sgstAmount,
      igstAmount: amounts.igstAmount,
      cessRate: tax.cessRate,
      cessPerUnit: tax.cessPerUnit,
      cessAmount: amounts.cessAmount,
      lineValue: reverseCharge ? taxable : roundMoney(taxable.add(amounts.taxAmount)),
      itcEligible: line?.itcEligible ?? true,
    };
  });
  const receiptValue = roundMoney(args.items.reduce((sum, item) => sum.add(item.lineValue), ZERO));
  const totals = billTotals(rows);
  const beforeTaxInBase = rate ? billTotalsInBase(totals, rate, reverseCharge).beforeTax : totals.taxableValue;
  return { rows, totals, supplyType, supplierRegistered, receiptValue, varianceAmount: roundMoney(beforeTaxInBase.sub(receiptValue)), beforeTaxInBase };
}

/**
 * A foreign-currency bill's money in the base currency, the way its voucher posts it (6.1c): the total and each tax
 * component converted on their own (half up); its value before GST is what is left of the total (all of it under
 * reverse charge, where the supplier is owed the value before GST), so the voucher balances to the paisa.
 */
export function billTotalsInBase(
  totals: { totalValue: Prisma.Decimal; totalCgst: Prisma.Decimal; totalSgst: Prisma.Decimal; totalIgst: Prisma.Decimal; totalCess?: Prisma.Decimal },
  rate: Prisma.Decimal.Value,
  reverseCharge: boolean,
) {
  const totalValue = toBase(totals.totalValue, rate);
  const tax: ByComponent = { CGST: toBase(totals.totalCgst, rate), SGST: toBase(totals.totalSgst, rate), IGST: toBase(totals.totalIgst, rate), CESS: toBase(totals.totalCess ?? ZERO, rate) };
  const beforeTax = reverseCharge ? totalValue : totalValue.sub(tax.CGST).sub(tax.SGST).sub(tax.IGST).sub(tax.CESS);
  return { totalValue, tax, beforeTax };
}

/** The key that records one supplier invoice number once per supplier: case, spaces and punctuation ignored. */
export function supplierInvoiceKey(supplierId: string, supplierInvoiceNumber: string | null | undefined): string | null {
  const normalised = (supplierInvoiceNumber ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '');
  return normalised ? `${supplierId}:${normalised}` : null;
}

type TaxedLine = {
  itcEligible?: boolean | null;
  cgstAmount?: Prisma.Decimal;
  sgstAmount?: Prisma.Decimal;
  igstAmount?: Prisma.Decimal;
  cessAmount?: Prisma.Decimal;
};

type BillTaxItem = TaxedLine & { accountId: string | null; taxableValue: Prisma.Decimal; serviceStartDate?: Date | null; dimensions?: unknown };

/** What a line of a bill without a goods receipt costs: its value before GST, plus its tax when it cannot be claimed. */
export function billLineCost(item: TaxedLine & { taxableValue: Prisma.Decimal }): Prisma.Decimal {
  return item.itcEligible === false ? item.taxableValue.add(sumOf(itemTax(item))) : item.taxableValue;
}

type ByComponent = Record<GstComponent, Prisma.Decimal>;

export const INPUT_KEYS: Record<GstComponent, AccountKey> = { CGST: 'input_cgst', SGST: 'input_sgst', IGST: 'input_igst', CESS: 'input_cess' };
/** Reverse charge has no cess ledgers of its own: its cess posts to the input and output cess accounts. */
export const RCM_INPUT_KEYS: Record<GstComponent, AccountKey> = { CGST: 'input_cgst_rcm', SGST: 'input_sgst_rcm', IGST: 'input_igst_rcm', CESS: 'input_cess' };
export const RCM_OUTPUT_KEYS: Record<GstComponent, AccountKey> = { CGST: 'output_cgst_rcm', SGST: 'output_sgst_rcm', IGST: 'output_igst_rcm', CESS: 'output_cess' };

function itemTax(item: TaxedLine): ByComponent {
  return { CGST: item.cgstAmount ?? ZERO, SGST: item.sgstAmount ?? ZERO, IGST: item.igstAmount ?? ZERO, CESS: item.cessAmount ?? ZERO };
}

function sumOf(byComponent: ByComponent): Prisma.Decimal {
  return GST_COMPONENTS.reduce((sum, c) => sum.add(byComponent[c]), ZERO);
}

/** The input tax a bill's lines cannot claim (blocked credit), by component. */
export function blockedInputTax(items: TaxedLine[]): ByComponent {
  const blocked: ByComponent = { CGST: ZERO, SGST: ZERO, IGST: ZERO, CESS: ZERO };
  for (const item of items) {
    if (item.itcEligible !== false) continue;
    const tax = itemTax(item);
    for (const c of GST_COMPONENTS) blocked[c] = blocked[c].add(tax[c]);
  }
  return blocked;
}

/**
 * A bill's voucher.
 *  - From a goods receipt: Dr Stock Received But Not Billed at the receipt's value, with the difference
 *    in the supplier's prices to Purchase Price Variance.
 *  - Without one: Dr each line's account, before GST, with its dimensions over the bill's (10.1b).
 *  - Input tax: Dr Input CGST/SGST/IGST and Input Cess, on the accounts of the bill's tax template, else
 *    the default ones.
 *  - Blocked credit: a line whose input tax cannot be claimed carries its tax as cost, on its own account
 *    or (from a goods receipt, whose stock is already valued) Purchase Price Variance.
 *  - Reverse charge: the input tax goes to the Input RCM accounts and the same tax is owed on the Output
 *    RCM accounts; the supplier is owed the value before GST.
 *  - TDS: what the bill deducts is owed to the government (Cr TDS Payable, on the section's account), not
 *    to the supplier.
 *  - Cr Creditors at the bill total, less its TDS.
 */
export function billVoucherLines(bill: {
  shopId: string;
  supplierId: string;
  goodsReceiptId: string | null;
  totalValue: Prisma.Decimal;
  varianceAmount: Prisma.Decimal;
  totalCgst: Prisma.Decimal;
  totalSgst: Prisma.Decimal;
  totalIgst: Prisma.Decimal;
  totalCess?: Prisma.Decimal;
  reverseCharge?: boolean;
  tdsAmount?: Prisma.Decimal;
  dimensions?: unknown;
  items: BillTaxItem[];
}, accounts?: TaxAccounts, tdsAccountId?: string | null): VoucherLine[] {
  const shopId = bill.shopId;
  const reverseCharge = Boolean(bill.reverseCharge);
  const tax: ByComponent = { CGST: bill.totalCgst, SGST: bill.totalSgst, IGST: bill.totalIgst, CESS: bill.totalCess ?? ZERO };
  const blocked = blockedInputTax(bill.items);
  const inputs = GST_COMPONENTS.map((c): VoucherLine => {
    const claimed = tax[c].sub(blocked[c]);
    return reverseCharge ? { key: RCM_INPUT_KEYS[c], shopId, amount: claimed } : taxLine(accounts, c, INPUT_KEYS[c], shopId, claimed);
  });
  const owedOnReverseCharge = reverseCharge ? GST_COMPONENTS.map((c): VoucherLine => ({ key: RCM_OUTPUT_KEYS[c], shopId, amount: tax[c].neg() })) : [];
  const tds = bill.tdsAmount ?? ZERO;
  const withheld: VoucherLine[] = tds.gt(0) ? [tdsAccountId ? { accountId: tdsAccountId, shopId, amount: tds.neg() } : { key: 'tds_payable', shopId, amount: tds.neg() }] : [];
  const creditors: VoucherLine = { key: 'creditors', shopId, amount: bill.totalValue.sub(tds).neg(), partyType: GlPartyType.SUPPLIER, partyId: bill.supplierId };

  if (bill.goodsReceiptId) {
    const beforeTax = reverseCharge ? bill.totalValue : bill.totalValue.sub(sumOf(tax));
    return [
      { key: 'stock_received_not_billed', shopId, amount: beforeTax.sub(bill.varianceAmount) },
      // The bill's dimensions (10.1b) go on the variance, its only expense; the receipt's stock is not split by them.
      { key: 'purchase_variance', shopId, amount: bill.varianceAmount.add(sumOf(blocked)), ...tagged(bill.dimensions) },
      ...inputs,
      ...owedOnReverseCharge,
      ...withheld,
      creditors,
    ];
  }
  const missing = bill.items.filter((i) => !i.accountId && !i.taxableValue.eq(0));
  if (missing.length) throw new BadRequestException('Every line of this bill needs the account it is charged to before it can be posted');
  return [
    ...bill.items
      .filter((i) => i.accountId)
      // A service over a period waits in Deferred Expense (6.4b), recognized month by month into its own account.
      // Each line carries its dimensions (10.1b), over the bill's.
      .map((i): VoucherLine =>
        i.serviceStartDate
          ? { key: 'deferred_expense', shopId, amount: billLineCost(i), ...tagged(bill.dimensions, i.dimensions) }
          : { accountId: i.accountId!, shopId, amount: billLineCost(i), ...tagged(bill.dimensions, i.dimensions) },
      ),
    ...inputs,
    ...owedOnReverseCharge,
    ...withheld,
    creditors,
  ];
}

/**
 * A foreign-currency bill's voucher, in the base currency (accounting roadmap 6.1c).
 *  - Without a goods receipt: each line converted (half up), the rounding on the first line charged to an account,
 *    so Creditors is exactly the bill's total at its rate (what its payments take off, to the paisa).
 *  - From a goods receipt: the bill's money converted as billTotalsInBase works it out, with its variance already in
 *    the base currency, so Stock Received But Not Billed clears at exactly the receipt's value.
 */
export function foreignBillVoucherLines(
  bill: Parameters<typeof billVoucherLines>[0],
  rate: Prisma.Decimal.Value,
  accounts?: TaxAccounts,
  tdsAccountId?: string | null,
): VoucherLine[] {
  if (!bill.goodsReceiptId) return linesInBase(billVoucherLines(bill, accounts, tdsAccountId), rate, (line) => Boolean(line.accountId) && !line.key);
  const inBase = billTotalsInBase(bill, rate, Boolean(bill.reverseCharge));
  const convert = (value: Prisma.Decimal | undefined) => (value === undefined ? undefined : toBase(value, rate));
  return billVoucherLines(
    {
      ...bill,
      totalValue: inBase.totalValue,
      totalCgst: inBase.tax.CGST,
      totalSgst: inBase.tax.SGST,
      totalIgst: inBase.tax.IGST,
      totalCess: inBase.tax.CESS,
      tdsAmount: convert(bill.tdsAmount),
      items: bill.items.map((item) => ({
        ...item,
        taxableValue: toBase(item.taxableValue, rate),
        cgstAmount: convert(item.cgstAmount),
        sgstAmount: convert(item.sgstAmount),
        igstAmount: convert(item.igstAmount),
        cessAmount: convert(item.cessAmount),
      })),
    },
    accounts,
    tdsAccountId,
  );
}
