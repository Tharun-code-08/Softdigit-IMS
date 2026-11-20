import { Prisma } from '@prisma/client';
import { gstr1InvoiceType, isExport, isZeroRated, underLut } from '../../../common/utils/gst-invoice-type';
import { hsnSummary, type HsnRow, type RegisterDocument, type RegisterLine } from './gst-registers';

const ZERO = new Prisma.Decimal(0);
const money = (v: Prisma.Decimal) => v.toFixed(2);

/** An inter-state invoice to an unregistered buyer above this is reported on its own (B2CL); from 1 August 2024, ₹1 lakh. */
export const B2CL_LIMIT = new Prisma.Decimal(100000);

/** A document's taxed lines totalled per rate, as GSTR-1 lists items. */
export type RateItem = { rate: string; taxable: string; igst: string; cgst: string; sgst: string; cess: string };
export type Gstr1Invoice = {
  number: string;
  date: string;
  value: string;
  placeOfSupply: string | null;
  partyName: string;
  partyGstin: string | null;
  items: RateItem[];
  /** B2B and CDNR: regular, SEZ with or without payment of IGST, or deemed export (slice 9.3). */
  invoiceType?: 'R' | 'SEWP' | 'SEWOP' | 'DE';
};
export type Gstr1Note = Gstr1Invoice & { noteType: 'C' | 'D'; against: string | null; /** CDNUR: a note on an export. */ exportType?: 'EXPWP' | 'EXPWOP' };
/** Table 6A: an export, with or without payment of IGST, and its port and shipping bill when known (slice 9.3). */
export type Gstr1Export = {
  exportType: 'WPAY' | 'WOPAY';
  number: string;
  date: string;
  value: string;
  partyName: string;
  portCode: string | null;
  shippingBillNumber: string | null;
  shippingBillDate: string | null;
  items: RateItem[];
};
export type Gstr1B2cs = { supplyType: 'INTRA' | 'INTER'; placeOfSupply: string | null; rate: string; taxable: string; igst: string; cgst: string; sgst: string; cess: string };
export type NilSupplyType = 'INTRB2B' | 'INTRAB2B' | 'INTRB2C' | 'INTRAB2C';
export type Gstr1Nil = { supplyType: NilSupplyType; nilRated: string };
export type DocumentKind = 'INVOICE' | 'DEBIT_NOTE' | 'CREDIT_NOTE';
/** A document issued in the period (for table 13), cancelled ones included. */
export type IssuedDocument = { kind: DocumentKind; number: string; cancelled: boolean };
export type Gstr1DocumentSeries = { kind: DocumentKind; from: string; to: string; total: number; cancelled: number; issued: number };
export type Gstr1SectionTotal = { section: 'B2B' | 'B2CL' | 'B2CS' | 'EXP' | 'CDNR' | 'CDNUR' | 'NIL'; documents: number; taxable: string; igst: string; cgst: string; sgst: string; cess: string };

export type Gstr1 = {
  b2b: Gstr1Invoice[];
  b2cl: Gstr1Invoice[];
  b2cs: Gstr1B2cs[];
  exp: Gstr1Export[];
  cdnr: Gstr1Note[];
  cdnur: Gstr1Note[];
  nil: Gstr1Nil[];
  hsn: { b2b: HsnRow[]; b2c: HsnRow[] };
  documents: Gstr1DocumentSeries[];
  summary: Gstr1SectionTotal[];
  warnings: string[];
};

type Amounts = { taxable: Prisma.Decimal; igst: Prisma.Decimal; cgst: Prisma.Decimal; sgst: Prisma.Decimal; cess: Prisma.Decimal };
const zero = (): Amounts => ({ taxable: ZERO, igst: ZERO, cgst: ZERO, sgst: ZERO, cess: ZERO });
const addTo = (into: Amounts, line: Amounts, sign = 1) => {
  into.taxable = into.taxable.add(line.taxable.mul(sign));
  into.igst = into.igst.add(line.igst.mul(sign));
  into.cgst = into.cgst.add(line.cgst.mul(sign));
  into.sgst = into.sgst.add(line.sgst.mul(sign));
  into.cess = into.cess.add(line.cess.mul(sign));
};
const fixed = (a: Amounts) => ({ taxable: money(a.taxable), igst: money(a.igst), cgst: money(a.cgst), sgst: money(a.sgst), cess: money(a.cess) });
const isZero = (a: Amounts) => [a.taxable, a.igst, a.cgst, a.sgst, a.cess].every((v) => v.eq(0));

/** Taxed lines totalled per rate (rate order); 0% lines are nil-rated and reported apart. */
function rateItems(lines: RegisterLine[], withZeroRate = false): RateItem[] {
  const byRate = new Map<string, Amounts & { rate: Prisma.Decimal }>();
  for (const line of lines) {
    // 0% lines are nil-rated and reported apart, except on a zero-rated supply (slice 9.3).
    if (line.rate.lte(0) && !withZeroRate) continue;
    const key = line.rate.toString();
    const item = byRate.get(key) ?? { rate: line.rate, ...zero() };
    addTo(item, line);
    byRate.set(key, item);
  }
  return [...byRate.values()].sort((a, b) => a.rate.comparedTo(b.rate)).map((i) => ({ rate: i.rate.toString(), ...fixed(i) }));
}

/** The document's value: all its lines with their taxes (unsigned). */
function documentValue(doc: RegisterDocument): Prisma.Decimal {
  return doc.lines.reduce((sum, l) => sum.add(l.taxable).add(l.cgst).add(l.sgst).add(l.igst).add(l.cess), ZERO);
}

/** Table 13: per kind and number series (the number less its trailing digits), the first and last number, how many, and how many cancelled. */
export function documentSeries(issued: IssuedDocument[]): Gstr1DocumentSeries[] {
  const series = new Map<string, { kind: DocumentKind; first: { n: number; number: string }; last: { n: number; number: string }; total: number; cancelled: number }>();
  for (const doc of issued) {
    const match = /^(.*?)(\d+)$/.exec(doc.number);
    const prefix = match ? match[1] : doc.number;
    const n = match ? Number(match[2]) : 0;
    const key = `${doc.kind}|${prefix}`;
    const s = series.get(key);
    if (!s) {
      series.set(key, { kind: doc.kind, first: { n, number: doc.number }, last: { n, number: doc.number }, total: 1, cancelled: doc.cancelled ? 1 : 0 });
      continue;
    }
    if (n < s.first.n) s.first = { n, number: doc.number };
    if (n > s.last.n) s.last = { n, number: doc.number };
    s.total += 1;
    if (doc.cancelled) s.cancelled += 1;
  }
  const order: Record<DocumentKind, number> = { INVOICE: 0, DEBIT_NOTE: 1, CREDIT_NOTE: 2 };
  return [...series.values()]
    .sort((a, b) => order[a.kind] - order[b.kind] || a.first.number.localeCompare(b.first.number))
    .map((s) => ({ kind: s.kind, from: s.first.number, to: s.last.number, total: s.total, cancelled: s.cancelled, issued: s.total - s.cancelled }));
}

/**
 * GSTR-1 from a period's sales documents (one GSTIN's):
 * - B2B: invoices to registered buyers, per invoice and rate.
 * - B2CL: inter-state invoices to unregistered buyers above ₹1 lakh, per invoice.
 * - B2CS: the rest of B2C, totalled by supply type, place of supply and rate, with the notes on them netted in.
 * - CDNR: credit and debit notes to registered buyers; CDNUR: notes to unregistered buyers on B2CL invoices.
 * - EXP (6A): exports, with or without payment of IGST; notes on them are CDNUR (EXPWP, EXPWOP). Supplies to SEZs (6B)
 *   and deemed exports (6C) are B2B, and their notes CDNR, with their invoice type (slice 9.3). All their lines count,
 *   0% ones too, since a zero-rated supply is not nil-rated.
 * - Nil-rated: 0% lines, by inter- or intra-state and B2B or B2C.
 * - HSN summary split B2B and B2C (table 12), and the documents issued (table 13).
 */
export function buildGstr1(docs: RegisterDocument[], issued: IssuedDocument[], options: { hsnDescriptions?: Map<string, string> } = {}): Gstr1 {
  const b2b: Gstr1Invoice[] = [];
  const b2cl: Gstr1Invoice[] = [];
  const cdnr: Gstr1Note[] = [];
  const cdnur: Gstr1Note[] = [];
  const exp: Gstr1Export[] = [];
  const b2cs = new Map<string, Amounts & { supplyType: 'INTRA' | 'INTER'; placeOfSupply: string | null; rate: Prisma.Decimal }>();
  const nil = new Map<NilSupplyType, Prisma.Decimal>();
  const totals = new Map<Gstr1SectionTotal['section'], Amounts & { documents: Set<string> }>();
  const tally = (section: Gstr1SectionTotal['section'], doc: RegisterDocument, lines: RegisterLine[], sign: number) => {
    const t = totals.get(section) ?? { ...zero(), documents: new Set<string>() };
    for (const line of lines) addTo(t, line, sign);
    t.documents.add(doc.documentId);
    totals.set(section, t);
  };
  let withoutHsn = 0;
  let withoutPlace = 0;
  let exportsWithoutShippingBill = 0;

  for (const doc of docs) {
    const zeroRated = isZeroRated(doc.invoiceType);
    const taxed = zeroRated ? doc.lines : doc.lines.filter((l) => l.rate.gt(0));
    const nilLines = zeroRated ? [] : doc.lines.filter((l) => l.rate.lte(0));
    withoutHsn += doc.lines.filter((l) => !l.hsn).length;
    const registered = Boolean(doc.partyGstin);
    if (!registered && !doc.placeOfSupply) withoutPlace += 1;

    if (nilLines.length) {
      const type = `${doc.interState ? 'INTR' : 'INTRA'}${registered ? 'B2B' : 'B2C'}` as NilSupplyType;
      nil.set(type, nilLines.reduce((sum, l) => sum.add(l.taxable.mul(doc.sign)), nil.get(type) ?? ZERO));
      tally('NIL', doc, nilLines, doc.sign);
    }
    if (!taxed.length) continue;

    const entry: Gstr1Invoice = { number: doc.number, date: doc.date, value: money(documentValue(doc)), placeOfSupply: doc.placeOfSupply, partyName: doc.partyName, partyGstin: doc.partyGstin, items: rateItems(taxed, zeroRated) };
    const note = doc.documentType !== 'INVOICE';
    // Exports (6A); notes on them to the unregistered buyer abroad (CDNUR).
    if (isExport(doc.invoiceType)) {
      if (!note) {
        const ship = doc.exportDetails ?? null;
        const goods = doc.lines.some((l) => !l.hsn?.startsWith('99'));
        if (goods && (!ship?.portCode || !ship.shippingBillNumber)) exportsWithoutShippingBill += 1;
        exp.push({
          exportType: underLut(doc.invoiceType) ? 'WOPAY' : 'WPAY',
          number: doc.number,
          date: doc.date,
          value: entry.value,
          partyName: doc.partyName,
          portCode: ship?.portCode ?? null,
          shippingBillNumber: ship?.shippingBillNumber ?? null,
          shippingBillDate: ship?.shippingBillDate ?? null,
          items: entry.items,
        });
        tally('EXP', doc, taxed, 1);
      } else {
        cdnur.push({ ...entry, noteType: doc.documentType === 'CREDIT_NOTE' ? 'C' : 'D', against: doc.reference, exportType: underLut(doc.invoiceType) ? 'EXPWOP' : 'EXPWP' });
        tally('CDNUR', doc, taxed, doc.sign);
      }
      continue;
    }
    if (registered) entry.invoiceType = gstr1InvoiceType(doc.invoiceType);
    if (!note) {
      if (registered) {
        b2b.push(entry);
        tally('B2B', doc, taxed, 1);
        continue;
      }
      if (doc.interState && documentValue(doc).gt(B2CL_LIMIT)) {
        b2cl.push(entry);
        tally('B2CL', doc, taxed, 1);
        continue;
      }
    } else {
      const noteEntry: Gstr1Note = { ...entry, noteType: doc.documentType === 'CREDIT_NOTE' ? 'C' : 'D', against: doc.reference };
      if (registered) {
        cdnr.push(noteEntry);
        tally('CDNR', doc, taxed, doc.sign);
        continue;
      }
      if (doc.interState && doc.referenceValue && doc.referenceValue.gt(B2CL_LIMIT)) {
        cdnur.push(noteEntry);
        tally('CDNUR', doc, taxed, doc.sign);
        continue;
      }
    }
    // B2C small: totalled by supply type, place of supply and rate; notes on such sales net in.
    for (const line of taxed) {
      const supplyType = doc.interState ? 'INTER' : 'INTRA';
      const key = `${supplyType}|${doc.placeOfSupply ?? ''}|${line.rate.toString()}`;
      const row = b2cs.get(key) ?? { supplyType, placeOfSupply: doc.placeOfSupply, rate: line.rate, ...zero() };
      addTo(row, line, doc.sign);
      b2cs.set(key, row);
    }
    tally('B2CS', doc, taxed, doc.sign);
  }

  const hsn = hsnSummary(docs, { splitB2b: true, hsnDescriptions: options.hsnDescriptions });
  const warnings: string[] = [];
  if (withoutHsn) warnings.push(`${withoutHsn} line${withoutHsn === 1 ? ' has' : 's have'} no HSN code; table 12 needs one for every line.`);
  if (withoutPlace) warnings.push(`${withoutPlace} B2C document${withoutPlace === 1 ? ' has' : 's have'} no place of supply.`);
  if (exportsWithoutShippingBill) {
    warnings.push(`${exportsWithoutShippingBill} export${exportsWithoutShippingBill === 1 ? ' of goods has' : 's of goods have'} no port code or shipping bill yet; add them on the invoice before filing.`);
  }
  const sections: Gstr1SectionTotal['section'][] = ['B2B', 'B2CL', 'B2CS', 'EXP', 'CDNR', 'CDNUR', 'NIL'];
  return {
    b2b,
    b2cl,
    b2cs: [...b2cs.values()]
      .filter((r) => !isZero(r))
      .sort((a, b) => a.supplyType.localeCompare(b.supplyType) || (a.placeOfSupply ?? '').localeCompare(b.placeOfSupply ?? '') || a.rate.comparedTo(b.rate))
      .map((r) => ({ supplyType: r.supplyType, placeOfSupply: r.placeOfSupply, rate: r.rate.toString(), ...fixed(r) })),
    exp,
    cdnr,
    cdnur,
    nil: (['INTRB2B', 'INTRAB2B', 'INTRB2C', 'INTRAB2C'] as NilSupplyType[]).filter((t) => nil.has(t)).map((t) => ({ supplyType: t, nilRated: money(nil.get(t)!) })),
    hsn: { b2b: hsn.rows.filter((r) => r.b2b), b2c: hsn.rows.filter((r) => !r.b2b) },
    documents: documentSeries(issued),
    summary: sections.filter((s) => totals.has(s)).map((s) => ({ section: s, documents: totals.get(s)!.documents.size, ...fixed(totals.get(s)!) })),
    warnings,
  };
}

/** GST's unit quantity codes for the units products are kept in; anything else is OTH, and services have none. */
const UQC: Record<string, string> = {
  KG: 'KGS', KGS: 'KGS', KILOGRAM: 'KGS', G: 'GMS', GM: 'GMS', GMS: 'GMS', GRAM: 'GMS', TON: 'TON', MT: 'MTS', QTL: 'QTL',
  L: 'LTR', LT: 'LTR', LTR: 'LTR', LITRE: 'LTR', ML: 'MLT', MLT: 'MLT', KL: 'KLR',
  M: 'MTR', MTR: 'MTR', METRE: 'MTR', CM: 'CMS', CMS: 'CMS', KM: 'KME', SQM: 'SQM', SQFT: 'SQF', SQF: 'SQF', CBM: 'CBM',
  NOS: 'NOS', NO: 'NOS', PCS: 'PCS', PC: 'PCS', PIECE: 'PCS', UNIT: 'UNT', UNT: 'UNT', EA: 'NOS', EACH: 'NOS',
  BOX: 'BOX', BAG: 'BAG', BTL: 'BTL', BOTTLE: 'BTL', CAN: 'CAN', CTN: 'CTN', CARTON: 'CTN', DOZ: 'DOZ', DOZEN: 'DOZ',
  PAC: 'PAC', PACK: 'PAC', PKT: 'PAC', ROL: 'ROL', ROLL: 'ROL', SET: 'SET', PRS: 'PRS', PAIR: 'PRS', TBS: 'TBS', TUB: 'TUB', BDL: 'BDL', BUN: 'BUN',
};
export const uqcFor = (uom: string, hsn: string): string => (hsn.startsWith('99') ? 'NA' : (UQC[uom.trim().toUpperCase()] ?? 'OTH'));

const DOC_NUM: Record<DocumentKind, number> = { INVOICE: 1, DEBIT_NOTE: 4, CREDIT_NOTE: 5 };

/**
 * GSTR-1 in the GST portal's JSON (as the returns offline tool reads it): `fp` is the return period as MMYYYY. Amounts
 * are rupees to the paisa; dates are DD-MM-YYYY. Empty sections are left out.
 */
export function gstr1Json(model: Gstr1, gstin: string, fp: string): Record<string, unknown> {
  const num = (v: string) => Number(v);
  const date = (iso: string) => `${iso.slice(8, 10)}-${iso.slice(5, 7)}-${iso.slice(0, 4)}`;
  const items = (list: RateItem[], interOnly = false) =>
    list.map((it, i) => ({
      num: i + 1,
      itm_det: interOnly
        ? { rt: num(it.rate), txval: num(it.taxable), iamt: num(it.igst), csamt: num(it.cess) }
        : { rt: num(it.rate), txval: num(it.taxable), iamt: num(it.igst), camt: num(it.cgst), samt: num(it.sgst), csamt: num(it.cess) },
    }));
  const byKey = <T>(list: T[], key: (t: T) => string) => {
    const groups = new Map<string, T[]>();
    for (const t of list) groups.set(key(t), [...(groups.get(key(t)) ?? []), t]);
    return [...groups.entries()];
  };
  const json: Record<string, unknown> = { gstin, fp };
  if (model.b2b.length) {
    json.b2b = byKey(model.b2b, (i) => i.partyGstin!).map(([ctin, list]) => ({
      ctin,
      inv: list.map((i) => ({ inum: i.number, idt: date(i.date), val: num(i.value), pos: i.placeOfSupply, rchrg: 'N', inv_typ: i.invoiceType ?? 'R', itms: items(i.items) })),
    }));
  }
  if (model.b2cl.length) {
    json.b2cl = byKey(model.b2cl, (i) => i.placeOfSupply ?? '').map(([pos, list]) => ({ pos, inv: list.map((i) => ({ inum: i.number, idt: date(i.date), val: num(i.value), itms: items(i.items, true) })) }));
  }
  if (model.b2cs.length) {
    json.b2cs = model.b2cs.map((r) => ({
      sply_ty: r.supplyType,
      pos: r.placeOfSupply,
      typ: 'OE',
      rt: num(r.rate),
      txval: num(r.taxable),
      ...(r.supplyType === 'INTER' ? { iamt: num(r.igst) } : { camt: num(r.cgst), samt: num(r.sgst) }),
      csamt: num(r.cess),
    }));
  }
  if (model.cdnr.length) {
    json.cdnr = byKey(model.cdnr, (n) => n.partyGstin!).map(([ctin, list]) => ({
      ctin,
      nt: list.map((n) => ({ ntty: n.noteType, nt_num: n.number, nt_dt: date(n.date), val: num(n.value), pos: n.placeOfSupply, rchrg: 'N', inv_typ: n.invoiceType ?? 'R', itms: items(n.items) })),
    }));
  }
  if (model.cdnur.length) {
    // A note on an export carries no place of supply.
    json.cdnur = model.cdnur.map((n) => ({ typ: n.exportType ?? 'B2CL', ntty: n.noteType, nt_num: n.number, nt_dt: date(n.date), val: num(n.value), ...(n.exportType ? {} : { pos: n.placeOfSupply }), itms: items(n.items, true) }));
  }
  if (model.exp.length) {
    json.exp = byKey(model.exp, (e) => e.exportType).map(([exp_typ, list]) => ({
      exp_typ,
      inv: list.map((e) => ({
        inum: e.number,
        idt: date(e.date),
        val: num(e.value),
        ...(e.portCode ? { sbpcode: e.portCode } : {}),
        ...(e.shippingBillNumber ? { sbnum: e.shippingBillNumber } : {}),
        ...(e.shippingBillDate ? { sbdt: date(e.shippingBillDate) } : {}),
        itms: e.items.map((it) => ({ txval: num(it.taxable), rt: num(it.rate), iamt: num(it.igst), csamt: num(it.cess) })),
      })),
    }));
  }
  if (model.nil.length) {
    json.nil = { inv: model.nil.map((n) => ({ sply_ty: n.supplyType, expt_amt: 0, nil_amt: num(n.nilRated), ngsup_amt: 0 })) };
  }
  const hsnRows = (rows: HsnRow[]) =>
    rows.map((r, i) => ({
      num: i + 1,
      hsn_sc: r.hsn,
      desc: r.description.slice(0, 30),
      uqc: uqcFor(r.uom, r.hsn),
      qty: r.hsn.startsWith('99') ? 0 : num(r.quantity),
      rt: num(r.rate),
      txval: num(r.taxable),
      iamt: num(r.igst),
      camt: num(r.cgst),
      samt: num(r.sgst),
      csamt: num(r.cess),
    }));
  if (model.hsn.b2b.length || model.hsn.b2c.length) json.hsn = { hsn_b2b: hsnRows(model.hsn.b2b), hsn_b2c: hsnRows(model.hsn.b2c) };
  if (model.documents.length) {
    json.doc_issue = {
      doc_det: (['INVOICE', 'DEBIT_NOTE', 'CREDIT_NOTE'] as DocumentKind[])
        .filter((k) => model.documents.some((d) => d.kind === k))
        .map((k) => ({
          doc_num: DOC_NUM[k],
          docs: model.documents.filter((d) => d.kind === k).map((d, i) => ({ num: i + 1, from: d.from, to: d.to, totnum: d.total, cancel: d.cancelled, net_issue: d.issued })),
        })),
    };
  }
  return json;
}
