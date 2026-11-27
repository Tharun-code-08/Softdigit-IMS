import { GlPartyType, GstSupplyType, Prisma } from '@prisma/client';
import { GST_COMPONENTS, type GstComponent } from '../../common/utils/gst-engine';
import { roundMoney } from '../../common/utils/money';
import { partyGstStateCode, shopGstStateCode, supplyTypeFor } from '../../common/utils/place-of-supply';
import type { VoucherLine } from '../accounting/posting/document-voucher.service';
import { taxLine } from '../accounting/posting/sales-lines';
import type { TaxAccounts } from '../accounting/tax/document-tax';
import { loadHsnRates, type ItemTax } from '../accounting/tax/item-tax';
import { billLineTax, blockedInputTax, INPUT_KEYS, RCM_INPUT_KEYS, RCM_OUTPUT_KEYS, supplierIsRegistered, taxOnValue } from './supplier-bill-lines';

const ZERO = new Prisma.Decimal(0);

/** A line going back to the supplier. */
export type ReturnLineInput = {
  goodsReceiptItemId: string | null;
  productId: string;
  quantity: Prisma.Decimal;
  /** The receipt's price for it. */
  unitCost: Prisma.Decimal;
  product?: { hsnCode: string | null; gstRate: Prisma.Decimal } | null;
};

/** What the line is worth to the supplier: their price, and the GST charged on it. lineValue is before GST. */
export type ReturnLineAmounts = {
  unitCost: Prisma.Decimal;
  lineValue: Prisma.Decimal;
  gstRate: Prisma.Decimal;
  cgstAmount: Prisma.Decimal;
  sgstAmount: Prisma.Decimal;
  igstAmount: Prisma.Decimal;
  cessRate: Prisma.Decimal;
  cessPerUnit: Prisma.Decimal;
  cessAmount: Prisma.Decimal;
  itcEligible: boolean;
};

/** totalValue is what the supplier owes back: before GST under reverse charge, else with it. */
export type ReturnTotals = {
  taxableValue: Prisma.Decimal;
  totalCgst: Prisma.Decimal;
  totalSgst: Prisma.Decimal;
  totalIgst: Prisma.Decimal;
  totalCess: Prisma.Decimal;
  totalValue: Prisma.Decimal;
  reverseCharge: boolean;
};

/** The receipt's bill, as a return reads it. */
export type ReturnBill = {
  reverseCharge: boolean;
  /** The bill was entered at MRP: its unit costs include GST (and cess). */
  pricesIncludeTax?: boolean;
  totalIgst: Prisma.Decimal;
  items: {
    grItemId: string | null;
    productId: string | null;
    unitCost: Prisma.Decimal;
    gstRate: Prisma.Decimal;
    cessRate: Prisma.Decimal;
    cessPerUnit: Prisma.Decimal;
    itcEligible: boolean;
  }[];
};

/**
 * What a return to the supplier is worth. Each line is priced as the receipt's bill priced it: the bill line for
 * the same receipt line (else for the same product) gives the supplier's price, the GST rate and cess charged, and
 * whether its input tax was claimed; the return is under reverse charge when the bill was. A line the bill does not
 * cover, or a receipt not billed yet, is at the receipt's price with GST at the item's rate, as a bill would take it
 * (none from a supplier without a GSTIN).
 */
export async function supplierReturnAmounts(
  db: Pick<Prisma.TransactionClient, 'hsnCode'>,
  args: {
    companyId: string | null;
    shop: { taxId?: string | null; gstRegistration?: { stateCode: string } | null } | null;
    supplier: { taxId?: string | null; state?: string | null } | null;
    bill: ReturnBill | null;
    items: ReturnLineInput[];
  },
): Promise<{ rows: ReturnLineAmounts[]; totals: ReturnTotals }> {
  const reverseCharge = Boolean(args.bill?.reverseCharge);
  // The bill's GST split, else the shop's state against the supplier's.
  const billSupply = args.bill && args.bill.totalIgst.gt(0) ? GstSupplyType.INTER_STATE : GstSupplyType.INTRA_STATE;
  const ownSupply = supplyTypeFor(shopGstStateCode(args.shop), partyGstStateCode(args.supplier));
  const supplierRegistered = supplierIsRegistered(args.supplier?.taxId);
  const hsnRates = await loadHsnRates(db, args.companyId);
  const billLines = args.bill?.items ?? [];

  const rows = args.items.map((item, index): ReturnLineAmounts => {
    const at = `Line ${index + 1}`;
    const billed =
      (item.goodsReceiptItemId ? billLines.find((l) => l.grItemId === item.goodsReceiptItemId) : undefined) ??
      billLines.find((l) => l.productId === item.productId);
    // A bill entered at MRP holds GST-inclusive unit costs: take the tax back out so it is not charged twice.
    const inclusive = Boolean(billed && args.bill?.pricesIncludeTax);
    const cost = billed ? (inclusive ? costBeforeTax(billed) : billed.unitCost) : item.unitCost;
    const unitCost = roundMoney(cost);
    // The inclusive cost has four places: price the line from it, not from the rounded figure.
    const lineValue = roundMoney((inclusive ? cost : unitCost).mul(item.quantity));
    const tax: ItemTax = billed
      ? { gstRate: billed.gstRate, cessRate: billed.cessRate, cessPerUnit: billed.cessPerUnit, source: 'LINE', hsnCode: null, rateName: null }
      : billLineTax(hsnRates, { hsnCode: item.product?.hsnCode, productRate: item.product?.gstRate, supplierRegistered, reverseCharge });
    const amounts = taxOnValue(at, lineValue, item.quantity, tax, billed ? billSupply : ownSupply);
    return {
      unitCost,
      lineValue,
      gstRate: amounts.gstRate,
      cgstAmount: amounts.cgstAmount,
      sgstAmount: amounts.sgstAmount,
      igstAmount: amounts.igstAmount,
      cessRate: tax.cessRate,
      cessPerUnit: tax.cessPerUnit,
      cessAmount: amounts.cessAmount,
      itcEligible: billed ? billed.itcEligible : true,
    };
  });

  const sum = (pick: (r: ReturnLineAmounts) => Prisma.Decimal) => roundMoney(rows.reduce((s, r) => s.add(pick(r)), ZERO));
  const taxableValue = sum((r) => r.lineValue);
  const totalCgst = sum((r) => r.cgstAmount);
  const totalSgst = sum((r) => r.sgstAmount);
  const totalIgst = sum((r) => r.igstAmount);
  const totalCess = sum((r) => r.cessAmount);
  const totalValue = reverseCharge ? taxableValue : roundMoney(taxableValue.add(totalCgst).add(totalSgst).add(totalIgst).add(totalCess));
  return { rows, totals: { taxableValue, totalCgst, totalSgst, totalIgst, totalCess, totalValue, reverseCharge } };
}

/** A GST-inclusive unit cost without its GST and cess: (cost - cess per unit) / (1 + (GST% + cess%) / 100). */
function costBeforeTax(line: { unitCost: Prisma.Decimal; gstRate: Prisma.Decimal; cessRate: Prisma.Decimal; cessPerUnit: Prisma.Decimal }): Prisma.Decimal {
  const divisor = new Prisma.Decimal(1).add(line.gstRate.add(line.cessRate).div(100));
  return line.unitCost.sub(line.cessPerUnit).div(divisor).toDecimalPlaces(4, Prisma.Decimal.ROUND_HALF_UP);
}

type ByComponent = Record<GstComponent, Prisma.Decimal>;

/**
 * A return's voucher, the bill's in reverse. The supplier owes back the return's total (Dr Creditors), the stock
 * leaves at its cost (Cr Stock In Hand), and the input tax the bill claimed is given up (Cr Input CGST/SGST/IGST
 * and cess, on the bill's tax accounts, else the default ones). Under reverse charge, the tax comes off the Input
 * RCM accounts and the liability off the Output RCM ones. Purchase Price Variance takes the difference between the
 * stock's cost and the supplier's price, less any tax the bill could not claim (it was a cost then). With no
 * supplier recorded the return reduces Stock Received But Not Billed, without GST.
 */
export function supplierReturnVoucherLines(
  ret: {
    shopId: string;
    supplierId: string | null;
    reverseCharge?: boolean;
    taxableValue: Prisma.Decimal;
    totalValue: Prisma.Decimal;
    totalCgst: Prisma.Decimal;
    totalSgst: Prisma.Decimal;
    totalIgst: Prisma.Decimal;
    totalCess: Prisma.Decimal;
    items: { itcEligible?: boolean | null; cgstAmount?: Prisma.Decimal; sgstAmount?: Prisma.Decimal; igstAmount?: Prisma.Decimal; cessAmount?: Prisma.Decimal }[];
  },
  stockValue: Prisma.Decimal,
  accounts?: TaxAccounts,
): VoucherLine[] {
  const shopId = ret.shopId;
  const stock: VoucherLine = { key: 'stock_in_hand', shopId, amount: stockValue.neg() };
  if (!ret.supplierId) {
    return [
      { key: 'stock_received_not_billed', shopId, amount: ret.taxableValue },
      stock,
      { key: 'purchase_variance', shopId, amount: stockValue.sub(ret.taxableValue) },
    ];
  }
  const reverseCharge = Boolean(ret.reverseCharge);
  const tax: ByComponent = { CGST: ret.totalCgst, SGST: ret.totalSgst, IGST: ret.totalIgst, CESS: ret.totalCess };
  const blocked = blockedInputTax(ret.items);
  const blockedTotal = GST_COMPONENTS.reduce((s, c) => s.add(blocked[c]), ZERO);
  const givenUp = GST_COMPONENTS.map((c): VoucherLine => {
    const claimed = tax[c].sub(blocked[c]).neg();
    return reverseCharge ? { key: RCM_INPUT_KEYS[c], shopId, amount: claimed } : taxLine(accounts, c, INPUT_KEYS[c], shopId, claimed);
  });
  const liabilityBack = reverseCharge ? GST_COMPONENTS.map((c): VoucherLine => ({ key: RCM_OUTPUT_KEYS[c], shopId, amount: tax[c] })) : [];
  return [
    { key: 'creditors', shopId, amount: ret.totalValue, partyType: GlPartyType.SUPPLIER, partyId: ret.supplierId },
    stock,
    { key: 'purchase_variance', shopId, amount: stockValue.sub(ret.taxableValue).sub(blockedTotal) },
    ...givenUp,
    ...liabilityBack,
  ];
}
