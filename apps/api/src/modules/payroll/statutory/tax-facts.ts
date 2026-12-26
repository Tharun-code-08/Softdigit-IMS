import { type Employee, Prisma } from '@prisma/client';
import { formatDay } from '../pay-lines';
import { halfYearStart, monthsLater } from '../pay-months';
import { groupBy } from '../run-staff';
import { taxYearStart } from './half-years';
import type { FinishedTax, TaxPerson, TaxShop } from './professional-tax';

type Tx = Prisma.TransactionClient;

/** What professional tax needs to know of a person beside the record. `choices`: also who decided, and why. */
export type PersonTaxFacts = Pick<TaxPerson, 'homeShops' | 'totals' | 'finishedTax'> & {
  choices: Prisma.HrPtChoiceGetPayload<object>[];
  hasPan: boolean;
};
/** `isOwners`: the pay of the person is in the hands of the Owner. Otherwise the pay of the months that a run of the Owner's holds is not known. */
export type TaxFacts = { shops: ReadonlyMap<string, TaxShop>; of: (person: Pick<Employee, 'id' | 'shopId'>, isOwners: boolean) => PersonTaxFacts };

/** The run that something is read for, and when it was sent for review; null for a draft. */
type But = { runId: string | null; reviewedBefore: Date | null };
type TaxRow = Omit<FinishedTax, 'ptIncome' | 'taxablePay'> & { employeeId: string; ofOwner: boolean; ptIncome: Prisma.Decimal; taxablePay: Prisma.Decimal; holds: boolean };
/**
 * The finished payslips of each person and month, added up for the runs of HR and for those of the Owner's, from the tax year before that of
 * the half-year before a month on. `holds`: whether one of them has the pay of the month, as held.ts in run says it. Arrears say themselves
 * how much of them counts. `runId`: a run that does not count, and with `reviewedBefore` neither does one that was sent for review since.
 */
const finishedTaxes = (db: Pick<Tx, '$queryRaw'>, companyId: string, month: Date, { runId, reviewedBefore }: But, employeeIds: string[] | null) => {
  const from = formatDay(monthsLater(taxYearStart(monthsLater(halfYearStart(month), -6)), -12));
  return db.$queryRaw<TaxRow[]>`
    SELECT p.employee_id AS "employeeId", make_date(p.for_year, p.for_month, 1) AS month, r.owner_only AS "ofOwner", bool_or(p.holds_month IS NOT NULL) AS holds,
      COALESCE(sum(line.pt_income), 0) AS "ptIncome", COALESCE(sum(line.taxable), 0) AS "taxablePay", sum(own.tax) AS tax, sum(own.tax_before) AS "taxBefore"
    FROM payslips p
    JOIN payroll_runs r ON r.id = p.run_id AND r.method = 'FULL' AND r.status <> 'DRAFT'
    JOIN (
      SELECT payslip_id, sum(professional_tax) AS tax, sum(professional_tax_before) AS tax_before
      FROM payslip_statutory WHERE company_id = ${companyId}::uuid GROUP BY payslip_id
    ) own ON own.payslip_id = p.id
    LEFT JOIN LATERAL (
      SELECT sum(CASE WHEN kind = 'ARREARS' THEN (detail->>'forPt')::numeric ELSE amount END) FILTER (WHERE counts_for_pt) AS pt_income,
        sum(CASE WHEN kind = 'ARREARS' THEN (detail->>'taxable')::numeric ELSE amount END) FILTER (WHERE taxable) AS taxable
      FROM payslip_lines WHERE payslip_id = p.id
    ) line ON true
    WHERE p.company_id = ${companyId}::uuid AND make_date(p.for_year, p.for_month, 1) >= ${from}::date
      AND (${runId}::uuid IS NULL OR r.id <> ${runId}::uuid) AND (${reviewedBefore}::timestamptz IS NULL OR r.reviewed_at < ${reviewedBefore}::timestamptz)
      AND (${employeeIds}::uuid[] IS NULL OR p.employee_id = ANY(${employeeIds}::uuid[]))
    GROUP BY p.employee_id, p.for_year, p.for_month, r.owner_only`;
};

/**
 * The months of one person that are finished: some payslip has the pay of each. What was taken counts whoever took it. The pay in a run of
 * the Owner's is told only while the pay of the person is in the hands of the Owner.
 */
export function finishedTaxOf(rows: readonly Omit<TaxRow, 'employeeId'>[], isOwners: boolean): FinishedTax[] {
  return [...groupBy([...rows], ({ month }) => formatDay(month)).values()].flatMap((ofMonth) => {
    const holder = ofMonth.find(({ holds }) => holds);
    if (!holder) return [];
    const sumOf = (of: 'ptIncome' | 'taxablePay' | 'tax' | 'taxBefore', some = ofMonth) => some.reduce((sum, row) => sum.plus(row[of]), new Prisma.Decimal(0));
    const told = isOwners ? ofMonth : ofMonth.filter(({ ofOwner }) => !ofOwner);
    const isTold = isOwners || !holder.ofOwner;
    return [{ month: holder.month, ptIncome: isTold ? sumOf('ptIncome', told) : null, taxablePay: isTold ? sumOf('taxablePay', told) : null, tax: sumOf('tax'), taxBefore: sumOf('taxBefore') }];
  });
}

/** In as many queries for 200 people as for one. `month`: the first one that is looked at. `employeeIds`: only these people. */
export async function loadTaxFacts(db: Tx, companyId: string, month: Date, { runId = null, reviewedBefore = null, employeeIds = null }: Partial<But> & { employeeIds?: string[] | null } = {}): Promise<TaxFacts> {
  const theirs = { companyId, ...(employeeIds && { employeeId: { in: employeeIds } }) };
  const [shops, places, homeShops, totals, choices, finished, pans] = await Promise.all([
    db.shop.findMany({ where: { companyId }, select: { id: true, shopName: true, hrRules: { select: { state: true, localBodyId: true } } } }),
    db.hrLocalBody.findMany({ where: { companyId }, select: { id: true, name: true, kind: true, rates: { select: { validFrom: true, amounts: true } } } }),
    db.hrHomeShop.findMany({ where: theirs, select: { employeeId: true, validFrom: true, shopId: true } }),
    db.hrOpeningTotals.findMany({ where: theirs, select: { employeeId: true, firstMonth: true, pay: true, payWithoutBonus: true, lastYearPay: true, ptFirstHalf: true, ptSecondHalf: true } }),
    db.hrPtChoice.findMany({ where: theirs }),
    finishedTaxes(db, companyId, month, { runId, reviewedBefore }, employeeIds),
    db.employeeSecret.findMany({ where: { ...theirs, kind: 'PAN' }, select: { employeeId: true } }),
  ]);
  const placeOf = new Map(places.map((place) => [place.id, place]));
  const byPerson = <T extends { employeeId: string }>(rows: T[]) => {
    const groups = groupBy(rows, (row) => row.employeeId);
    return (id: string) => groups.get(id) ?? [];
  };
  const [homesOf, totalsOf, choicesOf, finishedOf, pansOf] = [byPerson(homeShops), byPerson(totals), byPerson(choices), byPerson(finished), byPerson(pans)];
  return {
    shops: new Map(shops.map(({ id, shopName, hrRules }) => [id, { id, name: shopName, state: hrRules?.state ?? null, place: placeOf.get(hrRules?.localBodyId ?? '') ?? null }])),
    of: ({ id, shopId }, isOwners) => {
      const homes = homesOf(id);
      return {
        // As loadRoster does it: without lines the shop of the record holds on every day.
        homeShops: homes.length ? homes : [{ validFrom: null, shopId }],
        totals: totalsOf(id)[0] ?? null, choices: choicesOf(id),
        finishedTax: finishedTaxOf(finishedOf(id), isOwners), hasPan: pansOf(id).length > 0,
      };
    },
  };
}
