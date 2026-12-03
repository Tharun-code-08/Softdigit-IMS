import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../../prisma/prisma.service';
import { monthName } from './gstr2b';
import { noTax, type Tax, taxTotal } from './gstr2b-itc';
import { Gstr2bService } from './gstr2b.service';
import { addTax, type FiledLine, overLedger, type ReclaimDocument, type Reclaims, reclaimsFor, type SourceMonth, subTax } from './gstr3b-reclaims';

const month = (d: Date) => d.toISOString().slice(0, 7);
const taxOf = (l: { igst: Prisma.Decimal; cgst: Prisma.Decimal; sgst: Prisma.Decimal; cess: Prisma.Decimal }): Tax => ({ igst: l.igst, cgst: l.cgst, sgst: l.sgst, cess: l.cess });

/** The month `n` months before a YYYY-MM month. */
export const monthsBack = (m: string, n: number) => {
  const [y, mm] = m.split('-').map(Number);
  return new Date(Date.UTC(y, mm - 1 - n, 1)).toISOString().slice(0, 7);
};
/** The month before a YYYY-MM month. */
export const previousMonth = (m: string) => monthsBack(m, 1);
/** How far back a month's 4(D)(1) looks for credit to take back. */
const OLDEST_SOURCE_MONTHS = 24;

export type FilingWithLines = Prisma.Gstr3bFilingGetPayload<{ include: { lines: true } }>;

export type MonthReclaims = {
  /** The month's filing, when it is marked as filed. */
  filing: FilingWithLines | null;
  /** What the month takes back under 4(D)(1): as recorded when filed, else as it stands today. */
  reclaims: Reclaims;
  /** The reclaim ledger's balance before the month (months marked as filed here), and heads 4(D)(1) is above it by. */
  balanceBefore: Tax;
  over: string[];
};

/**
 * GSTR-3B 4(D)(1) (accounting roadmap 2, slice 9.7): the GSTIN's filed months, and what a month takes back of the
 * credit earlier filed months reversed under 4(B)(2). Read only; marking a month as filed is Gstr3bFilingsService's.
 */
@Injectable()
export class Gstr3bReclaimsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly gstr2b: Gstr2bService,
  ) {}

  /** The GSTIN's filed months, oldest first, with their lines. */
  filings(companyId: string, gstin: string): Promise<FilingWithLines[]> {
    return this.prisma.gstr3bFiling.findMany({ where: { companyId, gstin }, include: { lines: true }, orderBy: { period: 'asc' } });
  }

  /**
   * The month's filing and what it takes back. `fromGstr2b` says whether the month's credit comes from its GSTR-2B
   * (credit is taken back only then); `reversedNow` is the month's own reclaimable 4(B)(2), for the portal's check.
   */
  async forMonth(companyId: string, gstin: string, forMonth: string, fromGstr2b: boolean, reversedNow: Tax): Promise<MonthReclaims> {
    const filings = await this.filings(companyId, gstin);
    const filing = filings.find((f) => month(f.period) === forMonth) ?? null;
    const lines = filings.flatMap((f) => f.lines.map((l) => filedLine(month(f.period), l)));
    const before = lines.filter((l) => l.filedMonth < forMonth);
    const balanceBefore = before.reduce((b, l) => (l.kind === 'REVERSED' ? addTax(b, l.tax) : subTax(b, l.tax)), noTax());
    const notes: string[] = [];
    let reclaims: Reclaims;

    if (filing && fromGstr2b) {
      reclaims = recorded(forMonth, lines);
    } else if (!fromGstr2b) {
      reclaims = { total: noTax(), documents: [], notes: [] };
      if (!filing && taxTotal(balanceBefore).gt(0)) notes.push('Credit reversed in earlier months and still owed is taken back (4(D)(1)) only when input tax credit comes from the GSTR-2B');
    } else {
      // Credit is taken back within the time limit for input tax credit (section 16(4): at most about 20 months after
      // the start of the document's financial year), so 2B months more than two years back are not read again.
      const cutoff = monthsBack(forMonth, OLDEST_SOURCE_MONTHS);
      const recent = before.filter((l) => l.sourceMonth >= cutoff);
      if (before.some((l) => l.sourceMonth < cutoff && l.kind === 'REVERSED')) {
        notes.push(`Credit reversed before ${monthName(cutoff)} is past the time limit for input tax credit and is not checked for taking back`);
      }
      const sources = await this.sources(companyId, gstin, recent);
      const uploads = await this.prisma.gstr2bImport.findMany({ where: { companyId, gstin }, select: { period: true } });
      const months2b = new Set(uploads.map((u) => month(u.period)));
      const filedSource = new Map(filings.map((f) => [month(f.period), f.itcSource]));
      // A bill's credit was taken from the books in its month: that month was filed from the books, or (before the
      // first month marked as filed here) had no GSTR-2B uploaded.
      const takenFromBooks = (bookMonth: string) => (filedSource.has(bookMonth) ? filedSource.get(bookMonth) === 'BOOKS' : !months2b.has(bookMonth));
      reclaims = reclaimsFor(forMonth, recent, sources, takenFromBooks);
      const previous = previousMonth(forMonth);
      if (filings.some((f) => month(f.period) < forMonth) && !filedSource.has(previous)) {
        notes.push(`${monthName(previous)} is not marked as filed here, so credit it took back is not known: mark it as filed first, or the same credit may be taken back twice`);
      }
    }
    const over = overLedger(reclaims.total, balanceBefore, reversedNow);
    if (over.length) {
      notes.push(`4(D)(1) is more than the credit reversed earlier and not yet taken back (${over.map((h) => h.toUpperCase()).join(', ')}). The GST portal checks it against your Electronic Credit Reversal and Re-claimed Statement: check that statement before filing`);
    }
    return { filing, reclaims: { ...reclaims, notes: [...reclaims.notes, ...notes] }, balanceBefore, over };
  }

  /** Each 2B month still owed credit, as it stands today: undefined when that month's 2B is no longer uploaded. */
  private async sources(companyId: string, gstin: string, lines: FiledLine[]): Promise<Map<string, SourceMonth>> {
    const owed = new Map<string, Tax>();
    for (const l of lines) {
      const k = `${l.sourceMonth}#${l.documentKey}`;
      owed.set(k, l.kind === 'REVERSED' ? addTax(owed.get(k) ?? noTax(), l.tax) : subTax(owed.get(k) ?? noTax(), l.tax));
    }
    const months = new Set<string>();
    for (const [k, t] of owed) if ([t.igst, t.cgst, t.sgst, t.cess].some((v) => v.gt(0))) months.add(k.split('#')[0]);
    // Credit taken back and reversed again is named: its month is read too, while anything was taken back from it.
    for (const l of lines) if (l.kind === 'RECLAIMED') months.add(l.sourceMonth);
    const sources = new Map<string, SourceMonth>();
    for (const m of [...months].sort()) {
      const itc = await this.gstr2b.itcForReturn(companyId, gstin, m);
      sources.set(m, itc ? itc.documents : undefined);
    }
    return sources;
  }
}

function filedLine(filedMonth: string, l: Prisma.Gstr3bFilingLineGetPayload<object>): FiledLine {
  return { kind: l.kind as FiledLine['kind'], filedMonth, sourceMonth: month(l.sourcePeriod), documentKey: l.documentKey, label: l.label, reason: l.reason, tax: taxOf(l) };
}

/** What a filed month took back, as its filing recorded it, with what each document reversed and had taken back before. */
function recorded(forMonth: string, lines: FiledLine[]): Reclaims {
  const documents: ReclaimDocument[] = [];
  let total = noTax();
  for (const l of lines) {
    if (l.filedMonth !== forMonth || l.kind !== 'RECLAIMED') continue;
    const same = (x: FiledLine) => x.sourceMonth === l.sourceMonth && x.documentKey === l.documentKey && x.filedMonth < forMonth;
    const reversedLine = lines.find((x) => same(x) && x.kind === 'REVERSED');
    const reversed = lines.filter((x) => same(x) && x.kind === 'REVERSED').reduce((t, x) => addTax(t, x.tax), noTax());
    const reclaimedBefore = lines.filter((x) => same(x) && x.kind === 'RECLAIMED').reduce((t, x) => addTax(t, x.tax), noTax());
    total = addTax(total, l.tax);
    documents.push({ sourceMonth: l.sourceMonth, documentKey: l.documentKey, label: l.label, reason: reversedLine?.reason ?? l.reason, reversed, reclaimedBefore, reclaimed: l.tax });
  }
  const notes = documents.length ? [`4(D)(1) is as recorded when this month was marked as filed: credit on ${documents.length} document${documents.length === 1 ? '' : 's'} taken back`] : [];
  return { total, documents, notes };
}
