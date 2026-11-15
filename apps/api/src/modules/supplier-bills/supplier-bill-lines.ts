import { BadRequestException } from '@nestjs/common';
import { GlAccountType, GlPartyType, GlRootType, GstSupplyType, Prisma } from '@prisma/client';
import { GST_COMPONENTS, type GstComponent } from '../../common/utils/gst-engine';
import { gstStateCodeFromTaxId } from '../../common/utils/gst-supply-type';
import { roundMoney } from '../../common/utils/money';
import { partyGstStateCode, shopGstStateCode, supplyTypeFor } from '../../common/utils/place-of-supply';
import { computeSalesOrderLineTotals, forLine, productGstRateToLinePercents } from '../../common/utils/sales-order-gst';
import type { AccountKey, VoucherLine } from '../accounting/posting/document-voucher.service';
import { taxLine } from '../accounting/posting/sales-lines';
import type { TaxAccounts } from '../accounting/tax/document-tax';
import { itemTaxFor, loadHsnRates, type HsnRates, type ItemTax, type ItemTaxSource } from '../accounting/tax/item-tax';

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

/** A supplier is GST-registered when its tax id is a GSTIN (it starts with a state code). */
export function supplierIsRegistered(taxId: string | null | undefined): boolean {
  return gstStateCodeFromTaxId(taxId) !== null;
}

/**
 * A bill line's GST rate and cess. A rate given on the line always applies (with the line's own cess).
 * Otherwise the line takes its item's rate (its HSN code's, else the product's own) when the supplier is
 * GST-registered or the bill is under reverse charge. A supplier without a GSTIN cannot charge GST, so
 * its lines carry none unless one is given.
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
  },
): ItemTax {
  const given = input.lineRate !== undefined && input.lineRate !== null;
  if (!given && !input.supplierRegistered && !input.reverseCharge) {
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

/**
 * The lines of a bill without a goods receipt. Each line's GST rate comes from billLineTax. The GST is
 * split into CGST + SGST or IGST by the shop's and supplier's GSTIN states, and the amounts are worked
 * out as for sales lines. Under reverse charge a line is owed to the supplier before GST. Each line is
 * charged to an expense or asset account; once the books are active every line must name one.
 */
export async function buildBillLines(
  tx: Prisma.TransactionClient,
  args: { shopId: string; supplierId: string; items: BillLineInput[]; requireAccounts: boolean; reverseCharge?: boolean },
): Promise<{ rows: BillLineRow[]; totals: BillTotals; supplyType: GstSupplyType; supplierRegistered: boolean }> {
  const [shop, supplier] = await Promise.all([
    tx.shop.findUnique({ where: { id: args.shopId }, select: { taxId: true, companyId: true, gstRegistration: { select: { stateCode: true } } } }),
    tx.supplier.findUnique({ where: { id: args.supplierId }, select: { taxId: true, state: true } }),
  ]);
  const reverseCharge = Boolean(args.reverseCharge);
  const supplierRegistered = supplierIsRegistered(supplier?.taxId);
  // In-state or out-of-state: the shop's GST state against the supplier's (its GSTIN's, else its address's).
  const supplyType = supplyTypeFor(shopGstStateCode(shop), partyGstStateCode(supplier));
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
    const tax = billLineTax(hsnRates, { lineRate: item.gstRate, lineCessRate: item.cessRate, lineCessPerUnit: item.cessPerUnit, hsnCode, supplierRegistered, reverseCharge });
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
        },
        supplyType,
      ),
    );
    if (computed.quantity.lte(0)) throw new BadRequestException(`${at}: quantity must be more than zero`);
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
    };
  });
  return { rows, totals: billTotals(rows), supplyType, supplierRegistered };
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
    items: ReceiptBillItem[];
    lines?: ReceiptBillLineInput[];
  },
): Promise<{ rows: ReceiptBillRow[]; totals: BillTotals; supplyType: GstSupplyType; supplierRegistered: boolean; receiptValue: Prisma.Decimal; varianceAmount: Prisma.Decimal }> {
  const reverseCharge = Boolean(args.reverseCharge);
  const supplierRegistered = supplierIsRegistered(args.supplierTaxId);
  const supplyType = supplyTypeFor(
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
    const unitCost = priced ? new Prisma.Decimal(line.unitCost!) : item.purchaseRate;
    const taxable = priced ? roundMoney(unitCost.mul(item.quantity)) : roundMoney(item.lineValue);
    const tax = billLineTax(hsnRates, {
      lineRate: line?.gstRate,
      lineCessRate: line?.cessRate,
      lineCessPerUnit: line?.cessPerUnit,
      hsnCode: item.product?.hsnCode,
      productRate: item.product?.gstRate,
      supplierRegistered,
      reverseCharge,
    });
    const amounts = taxOnValue(at, taxable, item.quantity, tax, supplyType);
    return {
      lineNo: index + 1,
      grItemId: item.id,
      productId: item.productId,
      hsnCode: tax.hsnCode,
      quantity: item.quantity,
      uom: item.uom,
      unitCost: roundMoney(unitCost),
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
  return { rows, totals, supplyType, supplierRegistered, receiptValue, varianceAmount: roundMoney(totals.taxableValue.sub(receiptValue)) };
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

type BillTaxItem = TaxedLine & { accountId: string | null; taxableValue: Prisma.Decimal };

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
 *  - Without one: Dr each line's account, before GST.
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
      { key: 'purchase_variance', shopId, amount: bill.varianceAmount.add(sumOf(blocked)) },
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
      .map((i): VoucherLine => ({ accountId: i.accountId!, shopId, amount: i.itcEligible === false ? i.taxableValue.add(sumOf(itemTax(i))) : i.taxableValue })),
    ...inputs,
    ...owedOnReverseCharge,
    ...withheld,
    creditors,
  ];
}
