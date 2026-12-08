import { Prisma } from '@prisma/client';
import type { RegisterDocument, RegisterLine } from './gst-registers';
import type { Tax } from './gstr2b-itc';
import { isZeroRated } from '../../../common/utils/gst-invoice-type';

const ZERO = new Prisma.Decimal(0);
const money = (v: Prisma.Decimal) => v.toFixed(2);

type Amounts = { taxable: Prisma.Decimal; igst: Prisma.Decimal; cgst: Prisma.Decimal; sgst: Prisma.Decimal; cess: Prisma.Decimal };
const zero = (): Amounts => ({ taxable: ZERO, igst: ZERO, cgst: ZERO, sgst: ZERO, cess: ZERO });
const addTo = (into: Amounts, line: RegisterLine | Amounts, sign = 1, withTaxable = true) => {
  if (withTaxable) into.taxable = into.taxable.add(line.taxable.mul(sign));
  into.igst = into.igst.add(line.igst.mul(sign));
  into.cgst = into.cgst.add(line.cgst.mul(sign));
  into.sgst = into.sgst.add(line.sgst.mul(sign));
  into.cess = into.cess.add(line.cess.mul(sign));
};
const minus = (a: Amounts, b: Amounts): Amounts => ({ taxable: a.taxable.sub(b.taxable), igst: a.igst.sub(b.igst), cgst: a.cgst.sub(b.cgst), sgst: a.sgst.sub(b.sgst), cess: a.cess.sub(b.cess) });

export type Gstr3bAmounts = { taxable: string; igst: string; cgst: string; sgst: string; cess: string };
const fixed = (a: Amounts): Gstr3bAmounts => ({ taxable: money(a.taxable), igst: money(a.igst), cgst: money(a.cgst), sgst: money(a.sgst), cess: money(a.cess) });

export type Gstr3b = {
  /** 3.1: outward supplies, and inward supplies on which tax is paid under reverse charge. */
  outward: { taxable: Gstr3bAmounts; zeroRated: Gstr3bAmounts; nilExempt: Gstr3bAmounts; reverseCharge: Gstr3bAmounts; nonGst: Gstr3bAmounts };
  /** 3.2: of 3.1(a), inter-state supplies to unregistered persons, by place of supply. */
  interStateUnregistered: { placeOfSupply: string; taxable: string; igst: string }[];
  /** 4: input tax credit available, reversed, and net (taxable values are not part of table 4). */
  itc: {
    importGoods: Gstr3bAmounts;
    importServices: Gstr3bAmounts;
    reverseCharge: Gstr3bAmounts;
    isd: Gstr3bAmounts;
    others: Gstr3bAmounts;
    available: Gstr3bAmounts;
    /** 4(B)(1): credit that may not be taken (section 17(5) blocked credit). */
    reversedRules: Gstr3bAmounts;
    /** 4(B)(2): other reversals (from GSTR-2B: credit notes, documents not in the books, tax above the bill). */
    reversedOthers: Gstr3bAmounts;
    net: Gstr3bAmounts;
    /** 4(D)(1): credit reversed under 4(B)(2) in an earlier filed month and taken back now (in 4(A)(5) too). */
    reclaimed: Gstr3bAmounts;
    /** 4(D)(2): credit GSTR-2B says is not available (section 16(4), place of supply), not taken. */
    ineligible: Gstr3bAmounts;
  };
  /** 5: exempt, nil-rated and non-GST inward supplies (0% purchases), inter- and intra-state. */
  inwardExempt: { interState: string; intraState: string };
  /** Tax to pay in cash on reverse charge supplies (it cannot be paid from credit). */
  reverseChargeCash: Gstr3bAmounts;
};

/**
 * Table 4 as the GSTIN's GSTR-2B for the month gives it (slice 9.2), in place of the books' other purchases. With its
 * import section read (slice 9.4b), `importGoods` is 4(A)(1) as the 2B shows it (IMPG and IMPGSEZ) in place of the
 * books' bills of entry, and `importBlocked` the blocked credit of the bills of entry matched to it.
 */
export type Gstr3bItcFromGstr2b = { others: Tax; blocked: Tax; reversed: Tax; ineligible: Tax; importGoods?: Tax; importBlocked?: Tax; reclaimed?: Tax };

/**
 * A bill from a supplier with no tax id at all (an import, a foreign supplier): no GSTR-2B holds it, so in 2B mode its
 * credit stays from the books. A supplier with a tax id that is not a valid GSTIN (mistyped) is still registered: its
 * bills wait for the 2B like any other. Returns are left to the 2B's credit notes.
 */
export const fromSupplierWithoutTaxId = (doc: RegisterDocument) => doc.documentType === 'BILL' && !doc.reverseCharge && !doc.partyGstin && !doc.partyTaxIdGiven;

/**
 * GSTR-3B from a period's sales and purchase documents (the register documents, signed: notes and returns reduce).
 * Outward taxable supplies are the taxed sales lines; 0% sales lines are nil-rated (3.1(c)); purchases under reverse
 * charge are 3.1(d), and their tax is credit (4(A)(3)), or 4(A)(2) for an import of services (a bill from a supplier
 * outside India, slice 9.4). Bills of entry are imports of goods: their IGST and cess are credit (4(A)(1)), never 3.1(d)
 * or table 5. Other purchases' tax is credit (4(A)(5)); tax on lines credit may not be taken on is reversed (4(B)(1)).
 * Exports and supplies to SEZs are zero-rated (3.1(b)); non-GST supplies and ISD credit are not kept and stay at zero.
 * With a GSTR-2B whose import section was read (slice 9.4b), 4(A)(1) and the bills of entry's blocked credit come from
 * it instead.
 *
 * With `fromGstr2b` (the month's GSTR-2B uploaded and reconciled), 4(A)(5), 4(B)(2) and 4(D)(2) come from it, and
 * 4(B)(1) is the reverse charge bills' blocked credit plus that of the bills matched to the 2B. Credit on bills from
 * suppliers with no GSTIN, which no 2B holds, stays from the books in 4(A)(5), with its blocked credit. Credit an
 * earlier filed month reversed under 4(B)(2) and taken back now (`reclaimed`, slice 9.7) is added to 4(A)(5) and shown
 * in 4(D)(1), as Circular 170/02/2022 asks.
 */
export function buildGstr3b(sales: RegisterDocument[], purchases: RegisterDocument[], fromGstr2b?: Gstr3bItcFromGstr2b): Gstr3b {
  const taxableOut = zero();
  const zeroOut = zero();
  const nilOut = zero();
  const interUnreg = new Map<string, Amounts>();
  for (const doc of sales) {
    // Exports and supplies to SEZs (slice 9.3) are zero-rated, 3.1(b): all their lines, and never 3.2.
    if (isZeroRated(doc.invoiceType)) {
      for (const line of doc.lines) addTo(zeroOut, line, doc.sign);
      continue;
    }
    for (const line of doc.lines) {
      if (line.rate.lte(0)) {
        nilOut.taxable = nilOut.taxable.add(line.taxable.mul(doc.sign));
        continue;
      }
      addTo(taxableOut, line, doc.sign);
      if (!doc.partyGstin && doc.interState) {
        const key = doc.placeOfSupply ?? '';
        const row = interUnreg.get(key) ?? zero();
        addTo(row, line, doc.sign);
        interUnreg.set(key, row);
      }
    }
  }

  const rcmInward = zero();
  const rcmItc = zero();
  const importGoods = zero();
  const importServices = zero();
  const importBlocked = zero();
  const otherItc = zero();
  const rcmBlocked = zero();
  const otherBlocked = zero();
  // Of otherItc and otherBlocked: bills from suppliers with no tax id at all, which no GSTR-2B holds.
  const unregisteredItc = zero();
  const unregisteredBlocked = zero();
  let exemptInter = ZERO;
  let exemptIntra = ZERO;
  for (const doc of purchases) {
    const billOfEntry = doc.documentType === 'BILL_OF_ENTRY';
    for (const line of doc.lines) {
      if (line.rate.lte(0)) {
        // Table 5 is inward supplies from suppliers here; imports are not.
        if (billOfEntry || doc.imported) continue;
        if (doc.interState) exemptInter = exemptInter.add(line.taxable.mul(doc.sign));
        else exemptIntra = exemptIntra.add(line.taxable.mul(doc.sign));
        continue;
      }
      if (billOfEntry) {
        addTo(importGoods, line, doc.sign, false);
        if (line.itcEligible === false) addTo(importBlocked, line, doc.sign, false);
        continue;
      }
      if (doc.reverseCharge) {
        addTo(rcmInward, line, doc.sign);
        addTo(doc.imported ? importServices : rcmItc, line, doc.sign, false);
      } else {
        addTo(otherItc, line, doc.sign, false);
        if (fromSupplierWithoutTaxId(doc)) addTo(unregisteredItc, line, doc.sign, false);
      }
      if (line.itcEligible === false) {
        addTo(doc.reverseCharge ? rcmBlocked : otherBlocked, line, doc.sign, false);
        if (fromSupplierWithoutTaxId(doc)) addTo(unregisteredBlocked, line, doc.sign, false);
      }
    }
  }
  const asAmounts = (t: Tax): Amounts => ({ taxable: ZERO, ...t });
  const others = zero();
  // Imports of goods as the 2B shows them (9.4b), else as the books' bills of entry do.
  const importsFrom2b = Boolean(fromGstr2b?.importGoods);
  const importGoodsShown = importsFrom2b ? asAmounts(fromGstr2b!.importGoods!) : importGoods;
  const importBlockedShown = importsFrom2b ? asAmounts(fromGstr2b!.importBlocked ?? { igst: ZERO, cgst: ZERO, sgst: ZERO, cess: ZERO }) : importBlocked;
  const blocked = zero();
  addTo(blocked, rcmBlocked, 1, false);
  addTo(blocked, importBlockedShown, 1, false);
  if (fromGstr2b) {
    addTo(others, asAmounts(fromGstr2b.others), 1, false);
    if (fromGstr2b.reclaimed) addTo(others, asAmounts(fromGstr2b.reclaimed), 1, false);
    addTo(others, unregisteredItc, 1, false);
    addTo(blocked, asAmounts(fromGstr2b.blocked), 1, false);
    addTo(blocked, unregisteredBlocked, 1, false);
  } else {
    addTo(others, otherItc, 1, false);
    addTo(blocked, otherBlocked, 1, false);
  }
  const reversedOthers = fromGstr2b ? asAmounts(fromGstr2b.reversed) : zero();
  const available = zero();
  addTo(available, importGoodsShown, 1, false);
  addTo(available, importServices, 1, false);
  addTo(available, rcmItc, 1, false);
  addTo(available, others, 1, false);
  const none = fixed(zero());
  return {
    outward: { taxable: fixed(taxableOut), zeroRated: fixed(zeroOut), nilExempt: fixed(nilOut), reverseCharge: fixed(rcmInward), nonGst: none },
    interStateUnregistered: [...interUnreg.entries()]
      .filter(([, a]) => !a.taxable.eq(0) || !a.igst.eq(0))
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([placeOfSupply, a]) => ({ placeOfSupply, taxable: money(a.taxable), igst: money(a.igst) })),
    itc: {
      importGoods: fixed(importGoodsShown),
      importServices: fixed(importServices),
      reverseCharge: fixed(rcmItc),
      isd: none,
      others: fixed(others),
      available: fixed(available),
      reversedRules: fixed(blocked),
      reversedOthers: fixed(reversedOthers),
      net: fixed(minus(minus(available, blocked), reversedOthers)),
      reclaimed: fromGstr2b?.reclaimed ? fixed(asAmounts(fromGstr2b.reclaimed)) : none,
      ineligible: fromGstr2b ? fixed(asAmounts(fromGstr2b.ineligible)) : none,
    },
    inwardExempt: { interState: money(exemptInter), intraState: money(exemptIntra) },
    reverseChargeCash: { ...fixed(rcmInward), taxable: money(ZERO) },
  };
}

/**
 * GSTR-3B in the GST portal's JSON: `ret_period` is MMYYYY; sup_details (3.1), inter_sup (3.2), itc_elg (4) and
 * inward_sup (5). Amounts are rupees to the paisa.
 */
export function gstr3bJson(model: Gstr3b, gstin: string, period: string): Record<string, unknown> {
  const n = (v: string) => Number(v);
  const all = (a: Gstr3bAmounts) => ({ txval: n(a.taxable), iamt: n(a.igst), camt: n(a.cgst), samt: n(a.sgst), csamt: n(a.cess) });
  const tax = (a: Gstr3bAmounts) => ({ iamt: n(a.igst), camt: n(a.cgst), samt: n(a.sgst), csamt: n(a.cess) });
  return {
    gstin,
    ret_period: period,
    sup_details: {
      osup_det: all(model.outward.taxable),
      osup_zero: { txval: n(model.outward.zeroRated.taxable), iamt: n(model.outward.zeroRated.igst), csamt: n(model.outward.zeroRated.cess) },
      osup_nil_exmp: { txval: n(model.outward.nilExempt.taxable) },
      isup_rev: all(model.outward.reverseCharge),
      osup_nongst: { txval: n(model.outward.nonGst.taxable) },
    },
    inter_sup: {
      unreg_details: model.interStateUnregistered.map((r) => ({ pos: r.placeOfSupply, txval: n(r.taxable), iamt: n(r.igst) })),
      comp_details: [],
      uin_details: [],
    },
    itc_elg: {
      itc_avl: [
        { ty: 'IMPG', ...tax(model.itc.importGoods) },
        { ty: 'IMPS', ...tax(model.itc.importServices) },
        { ty: 'ISRC', ...tax(model.itc.reverseCharge) },
        { ty: 'ISD', ...tax(model.itc.isd) },
        { ty: 'OTH', ...tax(model.itc.others) },
      ],
      itc_rev: [
        { ty: 'RUL', ...tax(model.itc.reversedRules) },
        { ty: 'OTH', ...tax(model.itc.reversedOthers) },
      ],
      itc_net: tax(model.itc.net),
      // 4(D)(1) and 4(D)(2) keep the schema's old keys (RUL, OTH) since the 2022 change of the table.
      itc_inelg: [
        { ty: 'RUL', ...tax(model.itc.reclaimed) },
        { ty: 'OTH', ...tax(model.itc.ineligible) },
      ],
    },
    inward_sup: {
      isup_details: [
        { ty: 'GST', inter: n(model.inwardExempt.interState), intra: n(model.inwardExempt.intraState) },
        { ty: 'NONGST', inter: 0, intra: 0 },
      ],
    },
  };
}
