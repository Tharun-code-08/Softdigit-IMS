import type { PrismaService } from '../../../prisma/prisma.service';
import { documentPdfFilename, formatDocumentCurrency, formatDocumentDate } from '../document-pdf.formatters';
import { buildDocumentLayoutHtml, type DocumentLayoutViewModel } from '../templates/document-layout.template';
import { customerPartyLines, loadShopCompanyContext, supplierPartyLines } from './shop-company';

export type StatementForPdf = {
  party: { customerName?: string; customerCode?: string; shopId?: string; email?: string | null; phone?: string | null };
  period: { from: Date; to: Date };
  openingBalance: number;
  closingBalance: number;
  entries: { date: Date; type: string; reference: string; description: string; debit: number; credit: number; balance: number }[];
};

const TYPE_LABEL: Record<string, string> = { INVOICE: 'Invoice', PAYMENT: 'Payment', CREDIT_NOTE: 'Credit note', OPENING_BALANCE: 'Opening balance', BILL: 'Bill', RETURN: 'Return', TDS: 'TDS deducted', REFUND: 'Refund' };

/** How a statement reads for each kind of party (customer: what they owe us; supplier: what we owe them). */
type PartyWording = { label: string; charged: string; settled: string; owed: string; inFavour: string };
const CUSTOMER_WORDING: PartyWording = { label: 'Customer', charged: 'Invoiced', settled: 'Paid and credited', owed: 'Balance due', inFavour: 'In your favour' };
const SUPPLIER_WORDING: PartyWording = { label: 'Supplier', charged: 'Billed', settled: 'Paid, returned and TDS', owed: 'Balance due to you', inFavour: 'In our favour' };

/** A customer's statement of account as a document: every invoice, payment and credit in the period, with a running balance. */
export async function buildStatementPdfViewModel(prisma: PrismaService, shopId: string, statement: StatementForPdf, customer: Parameters<typeof customerPartyLines>[0]): Promise<DocumentLayoutViewModel> {
  return statementViewModel(prisma, shopId, statement, customerPartyLines(customer), CUSTOMER_WORDING);
}

/**
 * A supplier's statement of account (mobile roadmap A13): every bill, payment, return and TDS
 * deduction in the period, with a running balance of what is owed to the supplier.
 */
export async function buildSupplierStatementPdfViewModel(prisma: PrismaService, shopId: string, statement: StatementForPdf, supplier: Parameters<typeof supplierPartyLines>[0]): Promise<DocumentLayoutViewModel> {
  return statementViewModel(prisma, shopId, statement, supplierPartyLines(supplier), SUPPLIER_WORDING);
}

async function statementViewModel(prisma: PrismaService, shopId: string, statement: StatementForPdf, partyLines: string[], wording: PartyWording): Promise<DocumentLayoutViewModel> {
  const ctx = await loadShopCompanyContext(prisma, shopId);
  const money = (n: number) => (n ? formatDocumentCurrency(n) : '');
  const lines = [
    { code: '', description: 'Opening balance', qty: formatDocumentDate(statement.period.from), unitPrice: '', amount: formatDocumentCurrency(statement.openingBalance), extra: '' },
    ...statement.entries.map((e) => ({
      code: e.reference,
      description: `${TYPE_LABEL[e.type] ?? e.type}${e.description && e.description !== TYPE_LABEL[e.type] ? ` · ${e.description}` : ''}`,
      qty: formatDocumentDate(e.date),
      unitPrice: money(e.debit),
      extra: money(e.credit),
      amount: formatDocumentCurrency(e.balance),
    })),
  ];
  // Money handed back is a debit, but nothing was billed: it has its own total.
  const handedBack = statement.entries.reduce((s, e) => s + (e.type === 'REFUND' ? e.debit : 0), 0);
  const charged = statement.entries.reduce((s, e) => s + (e.type === 'REFUND' ? 0 : e.debit), 0);
  const settled = statement.entries.reduce((s, e) => s + e.credit, 0);
  return {
    documentTitle: 'STATEMENT OF ACCOUNT',
    documentNumber: statement.party.customerCode ?? '',
    documentDate: formatDocumentDate(statement.period.to),
    companyName: ctx.companyName,
    companyLines: ctx.companyLines,
    partyLabel: wording.label,
    partyName: statement.party.customerName ?? '—',
    partyLines,
    metaRows: [
      { label: 'Period', value: `${formatDocumentDate(statement.period.from)} – ${formatDocumentDate(statement.period.to)}` },
      { label: 'Plant', value: ctx.shopName },
    ],
    lines,
    showExtraColumn: true,
    extraColumnHeader: 'Credit',
    columnHeaders: { code: 'Reference', description: 'Details', qty: 'Date', unitPrice: 'Debit', amount: 'Balance' },
    padRowCount: Math.max(0, 6 - lines.length),
    totals: [
      { label: 'Opening balance', value: formatDocumentCurrency(statement.openingBalance) },
      { label: wording.charged, value: formatDocumentCurrency(charged) },
      { label: wording.settled, value: formatDocumentCurrency(settled) },
      ...(handedBack ? [{ label: 'Money handed back', value: formatDocumentCurrency(handedBack) }] : []),
      { label: statement.closingBalance >= 0 ? wording.owed : wording.inFavour, value: formatDocumentCurrency(Math.abs(statement.closingBalance)), bold: true },
    ],
    footerNote: 'This statement was generated by SoftdigitIMS. Please let us know of any difference.',
  };
}

export function statementPdfFilename(customerCode: string, to: Date): string {
  return documentPdfFilename('statement', `${customerCode}-${to.toISOString().slice(0, 10)}`);
}

export function renderStatementHtml(viewModel: DocumentLayoutViewModel): string {
  return buildDocumentLayoutHtml(viewModel);
}
