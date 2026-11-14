import { GlPartyType, Prisma } from '@prisma/client';
import { isInterStateSupply, resolveGstSupplyType } from '../../../common/utils/gst-supply-type';
import { roundMoney } from '../../../common/utils/money';
import type { VoucherLine } from './document-voucher.service';

const ZERO = new Prisma.Decimal(0);
const D = (v: Prisma.Decimal.Value | null | undefined) => new Prisma.Decimal(v ?? 0);

/** A document's tax by component: GST (CGST + SGST, or IGST) and cess. */
export type GstSplit = { cgst: Prisma.Decimal; sgst: Prisma.Decimal; igst: Prisma.Decimal; cess?: Prisma.Decimal };

/** A tax amount split by supply type: across states all IGST; within a state half CGST, the rest SGST. */
export function splitTax(taxAmount: Prisma.Decimal.Value, interState: boolean): GstSplit {
  const tax = roundMoney(D(taxAmount));
  if (interState) return { cgst: ZERO, sgst: ZERO, igst: tax, cess: ZERO };
  const cgst = roundMoney(tax.div(2));
  return { cgst, sgst: tax.sub(cgst), igst: ZERO, cess: ZERO };
}

/** Output-tax lines for a split (credits when sign is -1), plus the total. */
function outputTax(shopId: string, split: GstSplit, sign: 1 | -1): { lines: VoucherLine[]; total: Prisma.Decimal } {
  const cess = split.cess ?? ZERO;
  const lines: VoucherLine[] = [
    { key: 'output_cgst', shopId, amount: split.cgst.mul(sign) },
    { key: 'output_sgst', shopId, amount: split.sgst.mul(sign) },
    { key: 'output_igst', shopId, amount: split.igst.mul(sign) },
    { key: 'output_cess', shopId, amount: cess.mul(sign) },
  ];
  return { lines, total: split.cgst.add(split.sgst).add(split.igst).add(cess) };
}

/**
 * A customer invoice's tax: the split recorded on the invoice (from its lines
 * or its sales order); for older invoices without one, the sales order's own
 * CGST/SGST/IGST and cess, otherwise the tax amount split by the GSTIN states.
 */
export async function invoiceGst(
  tx: Prisma.TransactionClient,
  invoice: {
    shopId: string;
    customerId: string;
    salesOrderId: string | null;
    taxAmount: Prisma.Decimal.Value;
    totalCgst?: Prisma.Decimal.Value;
    totalSgst?: Prisma.Decimal.Value;
    totalIgst?: Prisma.Decimal.Value;
    totalCess?: Prisma.Decimal.Value;
  },
): Promise<GstSplit> {
  const recorded = { cgst: D(invoice.totalCgst), sgst: D(invoice.totalSgst), igst: D(invoice.totalIgst), cess: D(invoice.totalCess) };
  if (recorded.cgst.add(recorded.sgst).add(recorded.igst).add(recorded.cess).gt(0)) return recorded;
  if (invoice.salesOrderId) {
    const so = await tx.salesOrderHeader.findUnique({ where: { id: invoice.salesOrderId }, select: { totalCgst: true, totalSgst: true, totalIgst: true, totalCess: true } });
    if (so) return { cgst: D(so.totalCgst), sgst: D(so.totalSgst), igst: D(so.totalIgst), cess: D(so.totalCess) };
  }
  if (D(invoice.taxAmount).lte(0)) return { cgst: ZERO, sgst: ZERO, igst: ZERO, cess: ZERO };
  const [shop, customer] = await Promise.all([
    tx.shop.findUnique({ where: { id: invoice.shopId }, select: { taxId: true } }),
    tx.customer.findUnique({ where: { id: invoice.customerId }, select: { taxId: true } }),
  ]);
  return splitTax(invoice.taxAmount, isInterStateSupply(resolveGstSupplyType({ shopTaxId: shop?.taxId, customerTaxId: customer?.taxId })));
}

/** Invoice: Dr Debtors (customer, shop) total / Cr Output GST and Cess / Cr Sales for the rest. */
export function invoiceLines(invoice: { shopId: string; customerId: string; totalValue: Prisma.Decimal.Value }, gst: GstSplit): VoucherLine[] {
  const total = roundMoney(D(invoice.totalValue));
  const tax = outputTax(invoice.shopId, gst, -1);
  return [
    { key: 'debtors', shopId: invoice.shopId, amount: total, partyType: GlPartyType.CUSTOMER, partyId: invoice.customerId },
    ...tax.lines,
    { key: 'sales', shopId: invoice.shopId, amount: total.sub(tax.total).neg() },
  ];
}

/**
 * Credit note: Dr Sales Returns (taxable value) and Dr Output GST and Cess (the
 * tax it reverses) / Cr Debtors (customer, shop) for the amount; a paisa of
 * rounding between them goes to Round Off.
 */
export function creditNoteLines(note: {
  shopId: string;
  customerId: string;
  amount: Prisma.Decimal.Value;
  taxableValue: Prisma.Decimal.Value;
  cgstAmount: Prisma.Decimal.Value;
  sgstAmount: Prisma.Decimal.Value;
  igstAmount: Prisma.Decimal.Value;
  cessAmount?: Prisma.Decimal.Value;
}): VoucherLine[] {
  const amount = roundMoney(D(note.amount));
  const tax = outputTax(note.shopId, { cgst: D(note.cgstAmount), sgst: D(note.sgstAmount), igst: D(note.igstAmount), cess: D(note.cessAmount) }, 1);
  // Notes without a taxable value recorded put everything but the tax to sales returns.
  const taxable = D(note.taxableValue).gt(0) ? roundMoney(D(note.taxableValue)) : amount.sub(tax.total);
  return [
    { key: 'sales_returns', shopId: note.shopId, amount: taxable },
    ...tax.lines,
    { key: 'round_off', shopId: note.shopId, amount: amount.sub(taxable).sub(tax.total) },
    { key: 'debtors', shopId: note.shopId, amount: amount.neg(), partyType: GlPartyType.CUSTOMER, partyId: note.customerId },
  ];
}

/** Receipt: Dr Cash or Bank / Cr Debtors (customer, shop). */
export function receiptLines(
  receipt: { shopId: string; amount: Prisma.Decimal.Value },
  customerId: string,
  receivedInto: Pick<VoucherLine, 'key' | 'accountId'>,
): VoucherLine[] {
  const amount = roundMoney(D(receipt.amount));
  return [
    { ...receivedInto, shopId: receipt.shopId, amount },
    { key: 'debtors', shopId: receipt.shopId, amount: amount.neg(), partyType: GlPartyType.CUSTOMER, partyId: customerId },
  ];
}
