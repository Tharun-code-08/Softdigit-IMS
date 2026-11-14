import { BadRequestException } from '@nestjs/common';
import { GlAccountType, GlPartyType, GlRootType, GstSupplyType, Prisma } from '@prisma/client';
import { resolveGstSupplyType } from '../../common/utils/gst-supply-type';
import { roundMoney } from '../../common/utils/money';
import { computeSalesOrderLineTotals, forLine, productGstRateToLinePercents } from '../../common/utils/sales-order-gst';
import type { VoucherLine } from '../accounting/posting/document-voucher.service';
import { taxLine } from '../accounting/posting/sales-lines';
import type { TaxAccounts } from '../accounting/tax/document-tax';
import { itemTaxFor, loadHsnRates } from '../accounting/tax/item-tax';

const ZERO = new Prisma.Decimal(0);

export type BillLineInput = {
  description: string;
  accountId?: string;
  quantity: number;
  uom?: string;
  unitCost: number;
  discountAmount?: number;
  /** Combined GST %; defaults to the HSN code's rate (GST setup), else 0. */
  gstRate?: number;
  /** Cess % of the taxable value; only with gstRate (otherwise the HSN code's cess applies). */
  cessRate?: number;
  /** Cess per unit; only with gstRate. */
  cessPerUnit?: number;
  hsnCode?: string;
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
};

export type BillTotals = { totalValue: Prisma.Decimal; taxableValue: Prisma.Decimal; totalCgst: Prisma.Decimal; totalSgst: Prisma.Decimal; totalIgst: Prisma.Decimal; totalCess: Prisma.Decimal };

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
 * The lines of a bill without a goods receipt: the GST rate given on the line,
 * else its HSN code's rate and cess (GST setup); GST split into CGST + SGST or
 * IGST by the shop's and supplier's GSTIN states, amounts worked out as for
 * sales lines. Each line is charged to an expense or asset account; once the
 * books are active every line must name one.
 */
export async function buildBillLines(
  tx: Prisma.TransactionClient,
  args: { shopId: string; supplierId: string; items: BillLineInput[]; requireAccounts: boolean },
): Promise<{ rows: BillLineRow[]; totals: BillTotals; supplyType: GstSupplyType }> {
  const [shop, supplier] = await Promise.all([
    tx.shop.findUnique({ where: { id: args.shopId }, select: { taxId: true, companyId: true } }),
    tx.supplier.findUnique({ where: { id: args.supplierId }, select: { taxId: true } }),
  ]);
  const supplyType = resolveGstSupplyType({ shopTaxId: shop?.taxId, customerTaxId: supplier?.taxId });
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
    const tax = itemTaxFor(hsnRates, { lineRate: item.gstRate, lineCessRate: item.cessRate, lineCessPerUnit: item.cessPerUnit, hsnCode });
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
      lineValue: computed.lineValue,
    };
  });
  return { rows, totals: billTotals(rows), supplyType };
}

/** The key that records one supplier invoice number once per supplier: case, spaces and punctuation ignored. */
export function supplierInvoiceKey(supplierId: string, supplierInvoiceNumber: string | null | undefined): string | null {
  const normalised = (supplierInvoiceNumber ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '');
  return normalised ? `${supplierId}:${normalised}` : null;
}

/**
 * A bill's voucher. From a goods receipt: Dr Stock Received But Not Billed at
 * the receipt's value, the difference to Purchase Price Variance, Cr Creditors
 * at the bill total. Without one: Dr each line's account (before GST), Dr Input
 * CGST/SGST/IGST and Input Cess (on the accounts of the bill's tax template, else
 * the default ones), Cr Creditors at the total.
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
  items: { accountId: string | null; taxableValue: Prisma.Decimal }[];
}, accounts?: TaxAccounts): VoucherLine[] {
  const creditors: VoucherLine = { key: 'creditors', shopId: bill.shopId, amount: bill.totalValue.neg(), partyType: GlPartyType.SUPPLIER, partyId: bill.supplierId };
  if (bill.goodsReceiptId) {
    return [
      { key: 'stock_received_not_billed', shopId: bill.shopId, amount: bill.totalValue.sub(bill.varianceAmount) },
      { key: 'purchase_variance', shopId: bill.shopId, amount: bill.varianceAmount },
      creditors,
    ];
  }
  const missing = bill.items.filter((i) => !i.accountId && !i.taxableValue.eq(0));
  if (missing.length) throw new BadRequestException('Every line of this bill needs the account it is charged to before it can be posted');
  return [
    ...bill.items.filter((i) => i.accountId).map((i) => ({ accountId: i.accountId!, shopId: bill.shopId, amount: i.taxableValue })),
    taxLine(accounts, 'CGST', 'input_cgst', bill.shopId, bill.totalCgst),
    taxLine(accounts, 'SGST', 'input_sgst', bill.shopId, bill.totalSgst),
    taxLine(accounts, 'IGST', 'input_igst', bill.shopId, bill.totalIgst),
    taxLine(accounts, 'CESS', 'input_cess', bill.shopId, bill.totalCess ?? ZERO),
    creditors,
  ];
}
