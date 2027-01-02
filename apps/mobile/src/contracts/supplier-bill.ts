/** A bill from a supplier (hooks/use-supplier-bills). */
import { amount, list, moment, one, previewTotals, text, z, type Answer } from './shape';

const row = z.object({
  id: text,
  billNumber: text,
  billDate: moment,
  dueDate: z.nullable(moment),
  status: text,
  totalValue: amount,
  paidValue: amount,
  debitedValue: amount,
  tdsAmount: amount,
  /** Null: that of the company. */
  currency: z.nullable(text),
  supplierInvoiceNumber: z.nullable(text),
  supplierInvoiceDate: z.nullable(moment),
  supplier: z.object({ id: text, supplierCode: text, supplierName: text }),
  goodsReceiptId: z.nullable(text),
  shopId: text,
  purchaseOrder: z.nullable(z.object({ oneTimeSupplierName: z.nullable(text) })),
});

const figures = { quantity: amount, uom: text, unitCost: amount, gstRate: amount, lineValue: amount };
/** A line of a receipt can have no words of its own: then those of its product are shown. */
const line = z.object({ lineNo: z.nullable(z.number()), description: z.nullable(text), ...figures, account: z.nullable(z.object({ id: text, code: text, name: text })), product: z.nullable(z.object({ productCode: text })) });

export const supplierBillList = list('supplierBill.list', '/supplier-bills', row);
export const supplierBillOne = one(
  'supplierBill.one',
  'GET',
  '/supplier-bills/:id',
  z.extend(row, {
    updatedAt: moment,
    taxableValue: amount,
    totalCgst: amount,
    totalSgst: amount,
    totalIgst: amount,
    totalCess: amount,
    reverseCharge: z.boolean(),
    remarks: z.nullable(text),
    goodsReceipt: z.nullable(z.object({ id: text, grNumber: text })),
    items: z.array(line),
  }),
);
export const supplierBillCreate = one('supplierBill.create', 'POST', '/supplier-bills', z.object({ id: text, billNumber: text }));
export const supplierBillFromReceipt = one('supplierBill.fromReceipt', 'POST', '/supplier-bills/from-gr/:id', z.object({ id: text, billNumber: text }));

/** What is paid in the end, and what of the GST is another matter (owedRows). */
const owed = {
  tds: z.nullable(z.object({ sectionCode: text, rate: amount, amount })),
  payable: amount,
  reverseCharge: z.boolean(),
  reverseChargeTax: amount,
  blockedTax: amount,
  currency: z.nullable(text),
  totals: previewTotals,
};
export const supplierBillPreview = one(
  'supplierBill.preview',
  'POST',
  '/supplier-bills/preview',
  z.object({ ...owed, pricesIncludeTax: z.boolean(), lines: z.array(z.object({ lineNo: z.number(), description: z.nullable(text), ...figures })) }),
);

export type SupplierBillAnswer = Answer<typeof supplierBillOne>;
