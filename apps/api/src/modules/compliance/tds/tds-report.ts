import { Prisma } from '@prisma/client';
import { reportCsvCell } from '../../reports/report-csv';
import { isIndividualPan } from '../../../common/tax/tds';

const ZERO = new Prisma.Decimal(0);

/** Whose rate applied: an individual's or HUF's PAN, anyone else's, or no PAN (the higher 206AA rate). */
export type PanKind = 'INDIVIDUAL' | 'OTHER' | 'NO_PAN';

export const panKind = (pan: string | null): PanKind => (!pan ? 'NO_PAN' : isIndividualPan(pan) ? 'INDIVIDUAL' : 'OTHER');

/** One bill or advance under a TDS section: what it paid or credited, what TDS was worked out on, and the TDS. */
export type TdsReportRow = {
  date: string;
  documentType: 'BILL' | 'ADVANCE';
  documentId: string;
  documentNumber: string;
  /** The supplier's own invoice number on a bill, the payment's reference on an advance. */
  reference: string | null;
  supplierId: string;
  supplierName: string;
  pan: string | null;
  panKind: PanKind;
  sectionId: string;
  sectionCode: string;
  /** The amount paid or credited (value before GST). */
  amount: string;
  /** Of it, what was already taxed when paid in advance (bills only). */
  taxedOnAdvance: string;
  /** What this document's TDS was worked out on: the amount less what advances were taxed on. */
  taxable: string;
  rate: string;
  tds: string;
  certificateNumber: string | null;
};

export type TdsReportSupplier = { supplierId: string; supplierName: string; pan: string | null; panKind: PanKind; documents: number; taxable: string; tds: string };
export type TdsReportSection = { sectionId: string; sectionCode: string; sectionName: string; documents: number; taxable: string; tds: string; suppliers: TdsReportSupplier[] };

/** Totals per section, and within each per supplier (by name), from the report's rows. */
export function summarizeTds(rows: TdsReportRow[], sectionNames: Map<string, string>): { sections: TdsReportSection[]; totals: { documents: number; taxable: string; tds: string } } {
  type Tally = { documents: number; taxable: Prisma.Decimal; tds: Prisma.Decimal };
  const sections = new Map<string, Tally & { code: string; suppliers: Map<string, Tally & { name: string; pan: string | null; panKind: PanKind }> }>();
  const total: Tally = { documents: 0, taxable: ZERO, tds: ZERO };
  const add = (t: Tally, row: TdsReportRow) => {
    t.documents += 1;
    t.taxable = t.taxable.add(row.taxable);
    t.tds = t.tds.add(row.tds);
  };
  for (const row of rows) {
    let section = sections.get(row.sectionId);
    if (!section) {
      section = { code: row.sectionCode, documents: 0, taxable: ZERO, tds: ZERO, suppliers: new Map() };
      sections.set(row.sectionId, section);
    }
    let supplier = section.suppliers.get(row.supplierId);
    if (!supplier) {
      supplier = { name: row.supplierName, pan: row.pan, panKind: row.panKind, documents: 0, taxable: ZERO, tds: ZERO };
      section.suppliers.set(row.supplierId, supplier);
    }
    add(section, row);
    add(supplier, row);
    add(total, row);
  }
  return {
    sections: [...sections.entries()]
      .map(([sectionId, s]) => ({
        sectionId,
        sectionCode: s.code,
        sectionName: sectionNames.get(sectionId) ?? '',
        documents: s.documents,
        taxable: s.taxable.toFixed(2),
        tds: s.tds.toFixed(2),
        suppliers: [...s.suppliers.entries()]
          .map(([supplierId, v]) => ({ supplierId, supplierName: v.name, pan: v.pan, panKind: v.panKind, documents: v.documents, taxable: v.taxable.toFixed(2), tds: v.tds.toFixed(2) }))
          .sort((a, b) => a.supplierName.localeCompare(b.supplierName)),
      }))
      .sort((a, b) => a.sectionCode.localeCompare(b.sectionCode)),
    totals: { documents: total.documents, taxable: total.taxable.toFixed(2), tds: total.tds.toFixed(2) },
  };
}

/** The report's rows as CSV, one line per bill or advance, for working on the quarterly TDS return. */
export function tdsReportCsv(rows: TdsReportRow[]): string {
  const header = ['Date', 'Document', 'Number', 'Supplier reference', 'Supplier', 'PAN', 'PAN type', 'Section', 'Amount', 'Taxed on advance', 'Taxable', 'Rate %', 'TDS', 'Certificate'];
  const kind: Record<PanKind, string> = { INDIVIDUAL: 'Individual/HUF', OTHER: 'Other', NO_PAN: 'No PAN' };
  const lines = rows.map((r) => [
    r.date,
    r.documentType === 'BILL' ? 'Bill' : 'Advance',
    r.documentNumber,
    r.reference ?? '',
    r.supplierName,
    r.pan ?? '',
    kind[r.panKind],
    r.sectionCode,
    r.amount,
    r.taxedOnAdvance,
    r.taxable,
    r.rate,
    r.tds,
    r.certificateNumber ?? '',
  ]);
  return `${[header, ...lines].map((line) => line.map((cell) => reportCsvCell(cell)).join(',')).join('\n')}\n`;
}
