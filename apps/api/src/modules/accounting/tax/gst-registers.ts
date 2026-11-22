import { type GstInvoiceType, Prisma } from '@prisma/client';
import { reportCsvCell } from '../../reports/report-csv';

const ZERO = new Prisma.Decimal(0);
const D = (v: Prisma.Decimal.Value | null | undefined) => new Prisma.Decimal(v ?? 0);

/** One line of a GST document as the registers read it: what was supplied, its value before GST and its taxes. */
export type RegisterLine = {
  hsn: string | null;
  description: string;
  quantity: Prisma.Decimal;
  uom: string;
  /** The GST rate (CGST + SGST, or IGST), %. */
  rate: Prisma.Decimal;
  taxable: Prisma.Decimal;
  cgst: Prisma.Decimal;
  sgst: Prisma.Decimal;
  igst: Prisma.Decimal;
  cess: Prisma.Decimal;
  /** Purchases: whether input tax credit may be taken on the line's tax. */
  itcEligible?: boolean;
};

export type SalesDocumentType = 'INVOICE' | 'DEBIT_NOTE' | 'CREDIT_NOTE';
/** A bill of entry (slice 9.4) is the customs document for imported goods, with the IGST paid on them. */
export type PurchaseDocumentType = 'BILL' | 'RETURN' | 'BILL_OF_ENTRY';

/** A sales or purchase document under GST, signed: credit notes and returns to suppliers take tax back. */
export type RegisterDocument = {
  date: string;
  documentType: SalesDocumentType | PurchaseDocumentType;
  documentId: string;
  number: string;
  /** The invoice a note is against, or the supplier's own invoice number on a bill. */
  reference: string | null;
  /** A note's invoice value (GSTR-1 reports notes on large inter-state B2C invoices apart). */
  referenceValue?: Prisma.Decimal | null;
  partyId: string | null;
  partyName: string;
  /** The party's GSTIN, when it is a valid one (B2B); otherwise unregistered. */
  partyGstin: string | null;
  /** Purchases: the supplier has a tax id on record, valid or not (a mistyped GSTIN is still a registered supplier's). */
  partyTaxIdGiven?: boolean;
  /** The registered GSTIN the document was issued or received under. */
  ownGstin: string | null;
  placeOfSupply: string | null;
  interState: boolean;
  reverseCharge: boolean;
  /**
   * Purchases: an import (slice 9.4), a bill from a supplier outside India (under reverse charge, an import of services)
   * or a bill of entry (an import of goods).
   */
  imported?: boolean;
  sign: 1 | -1;
  lines: RegisterLine[];
  /** Sales: an export, SEZ supply or deemed export (slice 9.3); a note takes its invoice's. Regular when absent. */
  invoiceType?: GstInvoiceType;
  /** Exports: the port and shipping bill GSTR-1 table 6A reports, once known. */
  exportDetails?: { portCode: string | null; shippingBillNumber: string | null; shippingBillDate: string | null } | null;
};

type Amounts = { taxable: Prisma.Decimal; cgst: Prisma.Decimal; sgst: Prisma.Decimal; igst: Prisma.Decimal; cess: Prisma.Decimal };
const zero = (): Amounts => ({ taxable: ZERO, cgst: ZERO, sgst: ZERO, igst: ZERO, cess: ZERO });
const addTo = (into: Amounts, from: Amounts, sign = 1) => {
  into.taxable = into.taxable.add(from.taxable.mul(sign));
  into.cgst = into.cgst.add(from.cgst.mul(sign));
  into.sgst = into.sgst.add(from.sgst.mul(sign));
  into.igst = into.igst.add(from.igst.mul(sign));
  into.cess = into.cess.add(from.cess.mul(sign));
};
const tax = (a: Amounts) => a.cgst.add(a.sgst).add(a.igst).add(a.cess);
const money = (v: Prisma.Decimal) => v.toFixed(2);

/**
 * A sales order line as an invoice line (POS sales, and invoices made before invoices kept their own lines): its tax
 * is GST plus cess; the GST was rounded once, CGST from the taxable value and SGST taking the rest (as
 * computeSalesOrderLineTotals priced it).
 */
export function salesOrderLine(line: {
  quantity: Prisma.Decimal.Value;
  uom: string;
  lineValue: Prisma.Decimal.Value;
  taxAmount: Prisma.Decimal.Value;
  cgstRate: Prisma.Decimal.Value;
  sgstRate: Prisma.Decimal.Value;
  igstRate: Prisma.Decimal.Value;
  cessAmount?: Prisma.Decimal.Value;
  product?: { hsnCode?: string | null; description?: string | null } | null;
}): RegisterLine {
  const cess = D(line.cessAmount);
  const gst = D(line.taxAmount).sub(cess);
  const taxable = D(line.lineValue).sub(line.taxAmount);
  const base = { hsn: line.product?.hsnCode?.trim() || null, description: line.product?.description ?? '', quantity: D(line.quantity), uom: line.uom, taxable, cess };
  if (D(line.igstRate).gt(0)) return { ...base, rate: D(line.igstRate), cgst: ZERO, sgst: ZERO, igst: gst };
  let cgst = taxable.mul(line.cgstRate).div(100).toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP);
  if (cgst.gt(gst)) cgst = gst;
  return { ...base, rate: D(line.cgstRate).add(line.sgstRate), cgst, sgst: gst.sub(cgst), igst: ZERO };
}

/** A document line stored with its own GST columns (invoice, credit note, bill or return lines). */
export function storedLine(line: {
  hsnCode?: string | null;
  description?: string | null;
  quantity: Prisma.Decimal.Value;
  uom: string;
  gstRate: Prisma.Decimal.Value;
  taxable: Prisma.Decimal.Value;
  cgstAmount: Prisma.Decimal.Value;
  sgstAmount: Prisma.Decimal.Value;
  igstAmount: Prisma.Decimal.Value;
  cessAmount: Prisma.Decimal.Value;
  itcEligible?: boolean;
  product?: { hsnCode?: string | null; description?: string | null } | null;
}): RegisterLine {
  return {
    hsn: line.hsnCode?.trim() || line.product?.hsnCode?.trim() || null,
    description: line.description?.trim() || line.product?.description || '',
    quantity: D(line.quantity),
    uom: line.uom,
    rate: D(line.gstRate),
    taxable: D(line.taxable),
    cgst: D(line.cgstAmount),
    sgst: D(line.sgstAmount),
    igst: D(line.igstAmount),
    cess: D(line.cessAmount),
    ...(line.itcEligible === undefined ? {} : { itcEligible: line.itcEligible }),
  };
}

/**
 * An import of goods' lines as the GST registers keep them (slice 9.4): those without GST are left out, because the
 * goods are on the import's bill of entry with the IGST paid at customs, and counting them on the bill too would count
 * them twice (in the purchase register's totals and the inward HSN summary). Lines with GST stay: a bill in a foreign
 * currency could carry IGST before 9.4, and its credit was taken from the bill.
 */
export function importOfGoodsLines(lines: RegisterLine[], importOfGoods: boolean): RegisterLine[] {
  if (!importOfGoods) return lines;
  return lines.filter((l) => l.rate.gt(0) || l.igst.gt(0) || l.cgst.gt(0) || l.sgst.gt(0) || l.cess.gt(0));
}

/** A document with no lines of its own, as one line from its header totals (no HSN). */
export function headerLine(header: { taxable: Prisma.Decimal.Value; cgst: Prisma.Decimal.Value; sgst: Prisma.Decimal.Value; igst: Prisma.Decimal.Value; cess: Prisma.Decimal.Value }): RegisterLine {
  const taxable = D(header.taxable);
  const gst = D(header.cgst).add(header.sgst).add(header.igst);
  const rate = taxable.gt(0) ? gst.mul(100).div(taxable).toDecimalPlaces(2) : ZERO;
  return { hsn: null, description: '', quantity: ZERO, uom: '', rate, taxable, cgst: D(header.cgst), sgst: D(header.sgst), igst: D(header.igst), cess: D(header.cess) };
}

/** What a document's lines add up to (unsigned). */
function documentAmounts(doc: RegisterDocument): Amounts {
  const sum = zero();
  for (const line of doc.lines) addTo(sum, line);
  return sum;
}

export type DocumentRow = {
  date: string;
  documentType: RegisterDocument['documentType'];
  documentId: string;
  number: string;
  reference: string | null;
  partyName: string;
  partyGstin: string | null;
  ownGstin: string | null;
  placeOfSupply: string | null;
  interState: boolean;
  reverseCharge: boolean;
  taxable: string;
  cgst: string;
  sgst: string;
  igst: string;
  cess: string;
  /** The document's value: taxable value and taxes (under reverse charge, the supplier charges no tax). */
  total: string;
  /** Purchases: tax on lines input tax credit may be taken on, and on the rest. */
  itcEligible?: string;
  itcIneligible?: string;
  /** Sales: export, SEZ supply or deemed export (slice 9.3). */
  invoiceType?: GstInvoiceType;
};

export type RegisterTotals = { documents: number; taxable: string; cgst: string; sgst: string; igst: string; cess: string; total: string; itcEligible?: string; itcIneligible?: string };

/** One row per document, signed, with totals. `purchases` adds what input tax credit may be taken on. */
export function documentRegister(docs: RegisterDocument[], purchases = false): { rows: DocumentRow[]; totals: RegisterTotals } {
  const all = zero();
  let total = ZERO;
  let eligibleAll = ZERO;
  let ineligibleAll = ZERO;
  const rows = docs.map((doc) => {
    const a = documentAmounts(doc);
    const docTotal = doc.reverseCharge ? a.taxable : a.taxable.add(tax(a));
    addTo(all, a, doc.sign);
    total = total.add(docTotal.mul(doc.sign));
    const row: DocumentRow = {
      date: doc.date,
      documentType: doc.documentType,
      documentId: doc.documentId,
      number: doc.number,
      reference: doc.reference,
      partyName: doc.partyName,
      partyGstin: doc.partyGstin,
      ownGstin: doc.ownGstin,
      placeOfSupply: doc.placeOfSupply,
      interState: doc.interState,
      reverseCharge: doc.reverseCharge,
      taxable: money(a.taxable.mul(doc.sign)),
      cgst: money(a.cgst.mul(doc.sign)),
      sgst: money(a.sgst.mul(doc.sign)),
      igst: money(a.igst.mul(doc.sign)),
      cess: money(a.cess.mul(doc.sign)),
      total: money(docTotal.mul(doc.sign)),
      ...(doc.invoiceType ? { invoiceType: doc.invoiceType } : {}),
    };
    if (purchases) {
      const eligible = doc.lines.filter((l) => l.itcEligible !== false).reduce((s, l) => s.add(l.cgst).add(l.sgst).add(l.igst).add(l.cess), ZERO).mul(doc.sign);
      const ineligible = tax(a).mul(doc.sign).sub(eligible);
      eligibleAll = eligibleAll.add(eligible);
      ineligibleAll = ineligibleAll.add(ineligible);
      row.itcEligible = money(eligible);
      row.itcIneligible = money(ineligible);
    }
    return row;
  });
  const totals: RegisterTotals = {
    documents: docs.length,
    taxable: money(all.taxable),
    cgst: money(all.cgst),
    sgst: money(all.sgst),
    igst: money(all.igst),
    cess: money(all.cess),
    total: money(total),
    ...(purchases ? { itcEligible: money(eligibleAll), itcIneligible: money(ineligibleAll) } : {}),
  };
  return { rows, totals };
}

export type ItemRow = {
  date: string;
  documentType: RegisterDocument['documentType'];
  documentId: string;
  number: string;
  partyName: string;
  partyGstin: string | null;
  hsn: string | null;
  description: string;
  quantity: string;
  uom: string;
  rate: string;
  taxable: string;
  cgst: string;
  sgst: string;
  igst: string;
  cess: string;
  itcEligible?: boolean;
};

/** One row per document line, signed, with totals. */
export function itemRegister(docs: RegisterDocument[], purchases = false): { rows: ItemRow[]; totals: RegisterTotals } {
  const all = zero();
  let total = ZERO;
  const rows: ItemRow[] = [];
  for (const doc of docs) {
    for (const line of doc.lines) {
      addTo(all, line, doc.sign);
      total = total.add((doc.reverseCharge ? line.taxable : line.taxable.add(tax(line))).mul(doc.sign));
      rows.push({
        date: doc.date,
        documentType: doc.documentType,
        documentId: doc.documentId,
        number: doc.number,
        partyName: doc.partyName,
        partyGstin: doc.partyGstin,
        hsn: line.hsn,
        description: line.description,
        quantity: line.quantity.mul(doc.sign).toString(),
        uom: line.uom,
        rate: line.rate.toString(),
        taxable: money(line.taxable.mul(doc.sign)),
        cgst: money(line.cgst.mul(doc.sign)),
        sgst: money(line.sgst.mul(doc.sign)),
        igst: money(line.igst.mul(doc.sign)),
        cess: money(line.cess.mul(doc.sign)),
        ...(purchases ? { itcEligible: line.itcEligible !== false } : {}),
      });
    }
  }
  return {
    rows,
    totals: { documents: docs.length, taxable: money(all.taxable), cgst: money(all.cgst), sgst: money(all.sgst), igst: money(all.igst), cess: money(all.cess), total: money(total) },
  };
}

export type HsnRow = {
  /** Outward only: whether the supplies were to registered persons (B2B) or not (B2C), as GSTR-1 table 12 splits them. */
  b2b?: boolean;
  hsn: string;
  description: string;
  uom: string;
  rate: string;
  quantity: string;
  taxable: string;
  igst: string;
  cgst: string;
  sgst: string;
  cess: string;
  total: string;
};

/**
 * Lines grouped by HSN code, rate and unit (outward supplies also by B2B or B2C), net of notes: credit notes and returns
 * take their lines off. A line with no HSN code is grouped under "Not given". Descriptions come from the company's HSN
 * codes, else the first line's.
 */
export function hsnSummary(docs: RegisterDocument[], options: { splitB2b: boolean; hsnDescriptions?: Map<string, string> }): { rows: HsnRow[]; totals: Omit<HsnRow, 'b2b' | 'hsn' | 'description' | 'uom' | 'rate'> } {
  type Group = Amounts & { b2b?: boolean; hsn: string; description: string; uom: string; rate: Prisma.Decimal; quantity: Prisma.Decimal; total: Prisma.Decimal };
  const groups = new Map<string, Group>();
  const all = zero();
  let quantity = ZERO;
  let total = ZERO;
  for (const doc of docs) {
    const b2b = Boolean(doc.partyGstin);
    for (const line of doc.lines) {
      const hsn = line.hsn ?? 'Not given';
      const key = `${options.splitB2b ? (b2b ? 'B2B' : 'B2C') : ''}|${hsn}|${line.rate.toString()}|${line.uom.toUpperCase()}`;
      let group = groups.get(key);
      if (!group) {
        group = {
          ...(options.splitB2b ? { b2b } : {}),
          hsn,
          description: options.hsnDescriptions?.get(hsn) ?? line.description,
          uom: line.uom.toUpperCase(),
          rate: line.rate,
          quantity: ZERO,
          total: ZERO,
          ...zero(),
        };
        groups.set(key, group);
      }
      const lineTotal = (doc.reverseCharge ? line.taxable : line.taxable.add(tax(line))).mul(doc.sign);
      addTo(group, line, doc.sign);
      group.quantity = group.quantity.add(line.quantity.mul(doc.sign));
      group.total = group.total.add(lineTotal);
      addTo(all, line, doc.sign);
      quantity = quantity.add(line.quantity.mul(doc.sign));
      total = total.add(lineTotal);
    }
  }
  const rows = [...groups.values()]
    .sort((a, b) => Number(Boolean(b.b2b)) - Number(Boolean(a.b2b)) || a.hsn.localeCompare(b.hsn) || a.rate.comparedTo(b.rate) || a.uom.localeCompare(b.uom))
    .map((g) => ({
      ...(options.splitB2b ? { b2b: g.b2b } : {}),
      hsn: g.hsn,
      description: g.description,
      uom: g.uom,
      rate: g.rate.toString(),
      quantity: g.quantity.toString(),
      taxable: money(g.taxable),
      igst: money(g.igst),
      cgst: money(g.cgst),
      sgst: money(g.sgst),
      cess: money(g.cess),
      total: money(g.total),
    }));
  return {
    rows,
    totals: { quantity: quantity.toString(), taxable: money(all.taxable), igst: money(all.igst), cgst: money(all.cgst), sgst: money(all.sgst), cess: money(all.cess), total: money(total) },
  };
}

const TYPE_LABEL: Record<RegisterDocument['documentType'], string> = { INVOICE: 'Invoice', DEBIT_NOTE: 'Debit note', CREDIT_NOTE: 'Credit note', BILL: 'Bill', RETURN: 'Return to supplier', BILL_OF_ENTRY: 'Bill of entry' };

/** Rows as CSV: the header, then one quoted line per row (formulas neutralised). */
function csv(header: string[], lines: (string | number | boolean | null)[][]): string {
  return `${[header, ...lines].map((line) => line.map((cell) => reportCsvCell(cell ?? '')).join(',')).join('\n')}\n`;
}

export function documentRegisterCsv(rows: DocumentRow[], purchases: boolean): string {
  const header = [
    'Date',
    'Document',
    'Number',
    purchases ? 'Supplier invoice' : 'Against',
    purchases ? 'Supplier' : 'Customer',
    'GSTIN',
    'Our GSTIN',
    'Place of supply',
    'Inter-state',
    'Reverse charge',
    'Taxable',
    'CGST',
    'SGST',
    'IGST',
    'Cess',
    'Total',
    ...(purchases ? ['ITC eligible', 'ITC not eligible'] : []),
  ];
  return csv(
    header,
    rows.map((r) => [
      r.date,
      TYPE_LABEL[r.documentType],
      r.number,
      r.reference,
      r.partyName,
      r.partyGstin,
      r.ownGstin,
      r.placeOfSupply,
      r.interState ? 'Yes' : 'No',
      r.reverseCharge ? 'Yes' : 'No',
      r.taxable,
      r.cgst,
      r.sgst,
      r.igst,
      r.cess,
      r.total,
      ...(purchases ? [r.itcEligible ?? '', r.itcIneligible ?? ''] : []),
    ]),
  );
}

export function itemRegisterCsv(rows: ItemRow[], purchases: boolean): string {
  const header = ['Date', 'Document', 'Number', purchases ? 'Supplier' : 'Customer', 'GSTIN', 'HSN', 'Description', 'Quantity', 'Unit', 'Rate %', 'Taxable', 'CGST', 'SGST', 'IGST', 'Cess', ...(purchases ? ['ITC eligible'] : [])];
  return csv(
    header,
    rows.map((r) => [
      r.date,
      TYPE_LABEL[r.documentType],
      r.number,
      r.partyName,
      r.partyGstin,
      r.hsn,
      r.description,
      r.quantity,
      r.uom,
      r.rate,
      r.taxable,
      r.cgst,
      r.sgst,
      r.igst,
      r.cess,
      ...(purchases ? [r.itcEligible ? 'Yes' : 'No'] : []),
    ]),
  );
}

export function hsnSummaryCsv(rows: HsnRow[], splitB2b: boolean): string {
  const header = [...(splitB2b ? ['Supply'] : []), 'HSN', 'Description', 'Unit', 'Rate %', 'Quantity', 'Taxable', 'IGST', 'CGST', 'SGST', 'Cess', 'Total'];
  return csv(
    header,
    rows.map((r) => [...(splitB2b ? [r.b2b ? 'B2B' : 'B2C'] : []), r.hsn, r.description, r.uom, r.rate, r.quantity, r.taxable, r.igst, r.cgst, r.sgst, r.cess, r.total]),
  );
}
