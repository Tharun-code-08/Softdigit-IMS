import { Prisma } from '@prisma/client';
import { isValidPan } from '../core/required-accounts';

const ZERO = new Prisma.Decimal(0);
const D = (v: Prisma.Decimal.Value) => new Prisma.Decimal(v);

/** A TDS section's rates and thresholds, as the computation reads them. */
export type TdsSectionRates = {
  code: string;
  rateIndividual: Prisma.Decimal.Value;
  rateOther: Prisma.Decimal.Value;
  rateNoPan: Prisma.Decimal.Value;
  singleThreshold: Prisma.Decimal.Value | null;
  annualThreshold: Prisma.Decimal.Value | null;
  onExcessOnly: boolean;
};

/**
 * The sections a company starts with (rates and thresholds in force for FY 2025-26; editable, since budgets change
 * them). Rent thresholds are per month from 2025, which a bill per month meets as its single-bill threshold.
 */
export const STANDARD_TDS_SECTIONS: (Omit<TdsSectionRates, 'rateIndividual' | 'rateOther' | 'rateNoPan' | 'singleThreshold' | 'annualThreshold'> & {
  name: string;
  rateIndividual: string;
  rateOther: string;
  rateNoPan: string;
  singleThreshold: string | null;
  annualThreshold: string | null;
})[] = [
  { code: '194C', name: 'Payment to contractors', rateIndividual: '1', rateOther: '2', rateNoPan: '20', singleThreshold: '30000', annualThreshold: '100000', onExcessOnly: false },
  { code: '194J(a)', name: 'Fees for technical services', rateIndividual: '2', rateOther: '2', rateNoPan: '20', singleThreshold: null, annualThreshold: '50000', onExcessOnly: false },
  { code: '194J(b)', name: 'Fees for professional services', rateIndividual: '10', rateOther: '10', rateNoPan: '20', singleThreshold: null, annualThreshold: '50000', onExcessOnly: false },
  { code: '194H', name: 'Commission or brokerage', rateIndividual: '2', rateOther: '2', rateNoPan: '20', singleThreshold: null, annualThreshold: '20000', onExcessOnly: false },
  { code: '194I(a)', name: 'Rent of plant, machinery or equipment', rateIndividual: '2', rateOther: '2', rateNoPan: '20', singleThreshold: '50000', annualThreshold: null, onExcessOnly: false },
  { code: '194I(b)', name: 'Rent of land, building or furniture', rateIndividual: '10', rateOther: '10', rateNoPan: '20', singleThreshold: '50000', annualThreshold: null, onExcessOnly: false },
  { code: '194Q', name: 'Purchase of goods', rateIndividual: '0.1', rateOther: '0.1', rateNoPan: '5', singleThreshold: null, annualThreshold: '5000000', onExcessOnly: true },
];

/** A supplier's PAN: the one the supplier form records (vatNumber), else the one inside its GSTIN (characters 3 to 12). */
export function supplierPan(supplier: { vatNumber?: string | null; taxId?: string | null } | null | undefined): string | null {
  const recorded = supplier?.vatNumber?.trim().toUpperCase() ?? '';
  if (isValidPan(recorded)) return recorded;
  const fromGstin = supplier?.taxId?.trim().toUpperCase().slice(2, 12) ?? '';
  return isValidPan(fromGstin) ? fromGstin : null;
}

/** An individual's or HUF's PAN (its fourth letter P or H) takes the individual rate. */
export function isIndividualPan(pan: string): boolean {
  return ['P', 'H'].includes(pan.charAt(3));
}

/** TDS is deducted in whole rupees. */
function rupees(value: Prisma.Decimal): Prisma.Decimal {
  return value.toDecimalPlaces(0, Prisma.Decimal.ROUND_HALF_UP);
}

export type TdsResult = {
  /** The rate applied: the certificate's when it covered the bill, else the section's for this supplier. */
  rate: Prisma.Decimal;
  amount: Prisma.Decimal;
  /** A lower deduction certificate's rate applied (to the part its limit still covered). */
  certificateUsed: boolean;
  /** What happened, for the bill form ("below the thresholds", "includes 400 on earlier bills"). */
  note: string;
};

/**
 * The TDS on a bill under a section. It applies when the bill is above the single-bill threshold, or the supplier's
 * total this fiscal year (earlier bills plus this one) passes the yearly threshold; a section with neither applies to
 * every bill. Once the yearly threshold is passed, TDS is due on the year so far, so the bill also takes what earlier
 * bills did not deduct (catch-up). A section taxing only the excess (194Q) takes the part of this bill above the
 * yearly threshold. The rate is the section's for an individual/HUF or for others, or the no-PAN rate; a lower
 * deduction certificate's rate applies, instead, to the part its limit still covers (only with a PAN). In whole rupees.
 *
 * `taxedBefore` is the part of a bill's base already taxed when it was paid in advance: it counts towards the year
 * once (with the advance) and is not taxed again, though the bill's whole value still meets the single-bill threshold.
 * The same rules work out TDS on an advance itself, with nothing taxed before.
 */
export function computeTds(
  section: TdsSectionRates,
  args: {
    pan: string | null;
    base: Prisma.Decimal;
    taxedBefore?: Prisma.Decimal;
    priorBase: Prisma.Decimal;
    priorTds: Prisma.Decimal;
    certificate?: { rate: Prisma.Decimal.Value; remaining: Prisma.Decimal.Value } | null;
  },
): TdsResult {
  const normalRate = D(!args.pan ? section.rateNoPan : isIndividualPan(args.pan) ? section.rateIndividual : section.rateOther);
  const single = section.singleThreshold === null ? null : D(section.singleThreshold);
  const annual = section.annualThreshold === null ? null : D(section.annualThreshold);
  const taxedBefore = Prisma.Decimal.min(args.base, Prisma.Decimal.max(ZERO, args.taxedBefore ?? ZERO));
  const taxable = args.base.sub(taxedBefore);
  const advanced = taxedBefore.gt(0) ? `; ${taxedBefore.toFixed(2)} was taxed when paid in advance` : '';
  const total = args.priorBase.add(taxable);
  const crossesSingle = single !== null && args.base.gt(single);
  const crossesAnnual = annual !== null && total.gt(annual);
  if (single !== null || annual !== null) {
    if (!crossesSingle && !crossesAnnual) return { rate: normalRate, amount: ZERO, certificateUsed: false, note: `below the ${section.code} thresholds${advanced}` };
  }

  const certificate = args.pan && args.certificate && D(args.certificate.remaining).gt(0) ? args.certificate : null;
  /** TDS on an amount: the certificate's rate on what it still covers, the normal rate on the rest. */
  const on = (amount: Prisma.Decimal) => {
    if (!certificate) return amount.mul(normalRate).div(100);
    const covered = Prisma.Decimal.min(amount, D(certificate.remaining));
    return covered.mul(certificate.rate).div(100).add(amount.sub(covered).mul(normalRate).div(100));
  };
  const rate = certificate ? D(certificate.rate) : normalRate;

  if (section.onExcessOnly && annual !== null) {
    const excess = Prisma.Decimal.max(ZERO, total.sub(annual)).sub(Prisma.Decimal.max(ZERO, args.priorBase.sub(annual)));
    return { rate, amount: rupees(on(excess)), certificateUsed: Boolean(certificate), note: `${section.code} on ${excess.toFixed(2)} above the ${annual.toFixed(0)} threshold${advanced}` };
  }
  if (crossesAnnual && !certificate) {
    // The year so far is due once the yearly threshold is passed; earlier deductions come off.
    const due = Prisma.Decimal.max(ZERO, rupees(total.mul(normalRate).div(100)).sub(args.priorTds));
    const own = rupees(taxable.mul(normalRate).div(100));
    const catchUp = due.sub(own);
    return {
      rate,
      amount: due,
      certificateUsed: false,
      note: `${section.code} at ${normalRate.toString()}%${catchUp.gt(0) ? `, with ${catchUp.toFixed(2)} on earlier bills this year` : ''}${advanced}`,
    };
  }
  return { rate, amount: rupees(on(taxable)), certificateUsed: Boolean(certificate), note: `${section.code} at ${rate.toString()}%${certificate ? ' (lower deduction certificate)' : ''}${advanced}` };
}
