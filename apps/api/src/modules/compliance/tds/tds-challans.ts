import { BadRequestException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { roundMoney } from '../../../common/utils/money';
import type { VoucherLine } from '../../accounting/posting/document-voucher.service';
import { reportCsvCell } from '../../reports/report-csv';

/**
 * TDS challans and Form 26Q (accounting roadmap 2, slice 9.5), the part with no database.
 *
 * TDS deducted in a month is paid to the government by the 7th of the next month (30 April for March), on a challan
 * (ITNS 281) that carries a BSR code (the bank branch), a serial number and the date of deposit: together its challan
 * identification number. Each challan is for one nature of payment (a TDS section). The quarterly return, Form 26Q, lists
 * the challans and, for each, the deductions it paid: the deductee's PAN, what was paid or credited, when, and the TDS.
 * TDS paid late carries interest of 1.5% a month or part of a month from the date of deduction (section 201(1A)).
 */

const ZERO = new Prisma.Decimal(0);

export const TAN_PATTERN = /^[A-Z]{4}[0-9]{5}[A-Z]$/;
/** A TAN: four letters, five digits and a letter (e.g. BLRA12345B). */
export const isValidTan = (tan: string | null | undefined): boolean => TAN_PATTERN.test((tan ?? '').trim().toUpperCase());

export const MINOR_HEADS = ['200', '400'] as const;
export type MinorHead = (typeof MINOR_HEADS)[number];

export type ChallanAmounts = { tds: Prisma.Decimal; surcharge: Prisma.Decimal; cess: Prisma.Decimal; interest: Prisma.Decimal; fee: Prisma.Decimal; other: Prisma.Decimal };
export const CHALLAN_PARTS = ['tds', 'surcharge', 'cess', 'interest', 'fee', 'other'] as const;

export type ChallanHeaderInput = {
  bsrCode: string;
  challanSerial: string;
  minorHead?: string | null;
  assessmentYear: string;
} & Partial<Record<(typeof CHALLAN_PARTS)[number], number | string | null>>;

/** An assessment year as challans write it: 2027-28, the second year the first's next. */
export function isAssessmentYear(value: string): boolean {
  const match = /^(\d{4})-(\d{2})$/.exec(value);
  return Boolean(match) && (Number(match![1]) + 1) % 100 === Number(match![2]);
}

/**
 * A challan as recorded: its BSR code (7 digits), serial number (5 digits), minor head (200 or 400) and assessment year
 * checked, and its amounts in rupees and paise, none negative, together above nothing. A challan may pay no TDS: interest
 * for late deposit (section 201(1A)) or a late filing fee (section 234E) is often paid on a challan of its own.
 */
export function challanHeader(input: ChallanHeaderInput): { bsrCode: string; challanSerial: string; minorHead: MinorHead; assessmentYear: string; amounts: ChallanAmounts; total: Prisma.Decimal } {
  const bsrCode = (input.bsrCode ?? '').trim();
  const challanSerial = (input.challanSerial ?? '').trim();
  if (!/^\d{7}$/.test(bsrCode)) throw new BadRequestException(`${bsrCode || 'The BSR code'} is not a BSR code: it is the 7 digits of the bank branch on the challan`);
  if (!/^\d{5}$/.test(challanSerial)) throw new BadRequestException(`${challanSerial || 'The challan serial number'} is not a challan serial number: it is 5 digits`);
  const minorHead = (input.minorHead?.trim() || '200') as MinorHead;
  if (!MINOR_HEADS.includes(minorHead)) throw new BadRequestException('The minor head is 200 (TDS payable by the taxpayer) or 400 (on regular assessment)');
  const assessmentYear = (input.assessmentYear ?? '').trim();
  if (!isAssessmentYear(assessmentYear)) throw new BadRequestException(`${assessmentYear || 'The assessment year'} is not an assessment year, e.g. 2027-28`);
  const amounts = {} as ChallanAmounts;
  for (const part of CHALLAN_PARTS) {
    const raw = input[part];
    const value = raw === undefined || raw === null || raw === '' ? ZERO : new Prisma.Decimal(raw);
    if (value.isNaN() || value.lt(0)) throw new BadRequestException(`The ${part === 'tds' ? 'TDS' : part} on a challan is a sum of money, not ${raw}`);
    if (value.decimalPlaces() > 2) throw new BadRequestException(`The ${part === 'tds' ? 'TDS' : part} is in rupees and paise: ${raw}`);
    amounts[part] = value;
  }
  const total = CHALLAN_PARTS.reduce((sum, part) => sum.add(amounts[part]), ZERO);
  if (total.lte(0)) throw new BadRequestException('A challan pays something: TDS, interest, a fee or other');
  return { bsrCode, challanSerial, minorHead, assessmentYear, amounts, total };
}

/** The tax a challan pays over: its TDS, surcharge and cess, which clear TDS Payable. */
export const challanTax = (a: Pick<ChallanAmounts, 'tds' | 'surcharge' | 'cess'>) => a.tds.add(a.surcharge).add(a.cess);

/**
 * A challan's voucher: Dr TDS Payable (the section's account, else the default) for the tax, Dr the expense account for
 * interest, fee and other, Cr the account it was paid from for the total. A challan of interest or a fee alone has no
 * TDS Payable line.
 */
export function challanVoucherLines(args: { shopId: string; amounts: ChallanAmounts; payableAccountId: string; expenseAccountId: string | null; bankAccountId: string; remarks?: string }): VoucherLine[] {
  const tax = challanTax(args.amounts);
  const charges = args.amounts.interest.add(args.amounts.fee).add(args.amounts.other);
  if (charges.gt(0) && !args.expenseAccountId) throw new BadRequestException('Choose the account interest, fee and other are charged to');
  const line = (part: Omit<VoucherLine, 'shopId'>): VoucherLine => ({ shopId: args.shopId, remarks: args.remarks, ...part });
  return [
    ...(tax.gt(0) ? [line({ accountId: args.payableAccountId, amount: roundMoney(tax) })] : []),
    ...(charges.gt(0) ? [line({ accountId: args.expenseAccountId!, amount: roundMoney(charges) })] : []),
    line({ accountId: args.bankAccountId, amount: roundMoney(tax.add(charges)).neg() }),
  ];
}

// ------------------------------------------------------------------------------------------------- years and quarters

const iso = (d: Date) => d.toISOString().slice(0, 10);
const utc = (y: number, m: number, d: number) => new Date(Date.UTC(y, m, d));

/** The financial year (April to March) a day is in: 2026-27 for any day from 1 April 2026 to 31 March 2027. */
export function fiscalYearOf(date: string | Date): string {
  const d = typeof date === 'string' ? new Date(`${date.slice(0, 10)}T00:00:00Z`) : date;
  const start = d.getUTCMonth() >= 3 ? d.getUTCFullYear() : d.getUTCFullYear() - 1;
  return `${start}-${String((start + 1) % 100).padStart(2, '0')}`;
}

/** The assessment year of a financial year's TDS: the next one (2027-28 for 2026-27). */
export function assessmentYearOf(fiscalYear: string): string {
  const start = Number(fiscalYear.slice(0, 4)) + 1;
  return `${start}-${String((start + 1) % 100).padStart(2, '0')}`;
}

export function isFiscalYear(value: string): boolean {
  return isAssessmentYear(value);
}

/** The financial year an assessment year is for: the one before it (2026-27 for 2027-28). */
export function fiscalYearOfAssessmentYear(assessmentYear: string): string {
  const start = Number(assessmentYear.slice(0, 4)) - 1;
  return `${start}-${String((start + 1) % 100).padStart(2, '0')}`;
}

/**
 * Which quarter's Form 26Q a challan matched to no deduction belongs in, by when it was paid, within its assessment
 * year's financial year: that of the TDS due by then. Paid by 7 July, the first; by 7 October, the second; by 7 January,
 * the third; after it, the fourth (March's TDS is due by 30 April, and anything later is late payment for the year).
 * As a window: the day after the previous quarter's last day (`after`, none for the first) to `upTo` (none for the
 * fourth).
 */
export function reportingWindow(fiscalYear: string, quarter: number): { after: string | null; upTo: string | null } {
  const start = Number(fiscalYear.slice(0, 4));
  const ends = [`${start}-07-07`, `${start}-10-07`, `${start + 1}-01-07`];
  return { after: quarter > 1 ? ends[quarter - 2] : null, upTo: quarter < 4 ? ends[quarter - 1] : null };
}

/** The quarter `reportingWindow` puts a challan paid on a day in, for its assessment year. */
export function reportingQuarter(depositDate: string, assessmentYear: string): 1 | 2 | 3 | 4 {
  const fiscalYear = fiscalYearOfAssessmentYear(assessmentYear);
  const day = depositDate.slice(0, 10);
  for (const quarter of [1, 2, 3] as const) {
    const { upTo } = reportingWindow(fiscalYear, quarter);
    if (day <= upTo!) return quarter;
  }
  return 4;
}

/** The quarter of the financial year a day is in: 1 April to June, 2 July to September, 3 October to December, 4 January to March. */
export function quarterOf(date: string | Date): 1 | 2 | 3 | 4 {
  const d = typeof date === 'string' ? new Date(`${date.slice(0, 10)}T00:00:00Z`) : date;
  return ([4, 4, 4, 1, 1, 1, 2, 2, 2, 3, 3, 3] as const)[d.getUTCMonth()];
}

/** A quarter's first and last days. */
export function quarterRange(fiscalYear: string, quarter: number): { from: string; to: string } {
  const start = Number(fiscalYear.slice(0, 4));
  const firstMonth = [3, 6, 9, 12][quarter - 1];
  return { from: iso(utc(start, firstMonth, 1)), to: iso(utc(start, firstMonth + 3, 0)) };
}

/** When the quarter's Form 26Q is due: 31 July, 31 October, 31 January and 31 May. */
export function form26qDueDate(fiscalYear: string, quarter: number): string {
  const start = Number(fiscalYear.slice(0, 4));
  return iso([utc(start, 6, 31), utc(start, 9, 31), utc(start + 1, 0, 31), utc(start + 1, 4, 31)][quarter - 1]);
}

/** When the quarter's Form 16A is due to the deductees: 15 days after Form 26Q's due date. */
export function form16aDueDate(fiscalYear: string, quarter: number): string {
  const due = new Date(`${form26qDueDate(fiscalYear, quarter)}T00:00:00Z`);
  return iso(new Date(due.getTime() + 15 * 86_400_000));
}

/** When TDS deducted on a day is due to the government: the 7th of the next month, or 30 April for March. */
export function depositDueDate(deductedOn: string): string {
  const d = new Date(`${deductedOn.slice(0, 10)}T00:00:00Z`);
  if (d.getUTCMonth() === 2) return iso(utc(d.getUTCFullYear(), 3, 30));
  return iso(utc(d.getUTCFullYear(), d.getUTCMonth() + 1, 7));
}

/**
 * Interest on TDS paid after its due date (section 201(1A)): 1.5% for every month or part of a month from the date it
 * was deducted to the date it was paid, counting both months; nothing when paid in time. In whole rupees.
 */
export function lateDepositInterest(deductedOn: string, depositedOn: string, tds: Prisma.Decimal.Value): { months: number; interest: Prisma.Decimal } {
  if (depositedOn.slice(0, 10) <= depositDueDate(deductedOn)) return { months: 0, interest: ZERO };
  const from = new Date(`${deductedOn.slice(0, 10)}T00:00:00Z`);
  const to = new Date(`${depositedOn.slice(0, 10)}T00:00:00Z`);
  const months = (to.getUTCFullYear() - from.getUTCFullYear()) * 12 + (to.getUTCMonth() - from.getUTCMonth()) + 1;
  return { months, interest: new Prisma.Decimal(tds).mul(months).mul('0.015').toDecimalPlaces(0, Prisma.Decimal.ROUND_HALF_UP) };
}

// ------------------------------------------------------------------------------------------------- Form 26Q

/**
 * Why a deduction is not at the section's normal rate, as Form 26Q codes it: A for a lower deduction certificate
 * (section 197), C for the higher rate when the deductee gave no PAN (section 206AA).
 */
export function deducteeReason(row: { certificateNumber: string | null; pan: string | null }): 'A' | 'C' | null {
  if (row.certificateNumber) return 'A';
  if (!row.pan) return 'C';
  return null;
}

export type Form26qDeductee = {
  documentType: 'BILL' | 'ADVANCE';
  documentId: string;
  documentNumber: string;
  supplierId: string;
  supplierName: string;
  pan: string | null;
  sectionCode: string;
  /** The date it was paid or credited, which is the date the TDS was deducted. */
  date: string;
  amount: string;
  rate: string;
  tds: string;
  /** The TDS deposited on its challan; 0.00 while it is on none. */
  deposited: string;
  reason: 'A' | 'C' | null;
  certificateNumber: string | null;
  challan: { id: string; bsrCode: string; challanSerial: string; depositDate: string } | null;
};

/** Form 26Q's deductee rows as CSV, with each one's challan, to fill the return from. */
export function form26qCsv(rows: Form26qDeductee[]): string {
  const header = ['Deductee PAN', 'Deductee', 'Section', 'Date paid or credited', 'Amount paid or credited', 'Rate %', 'TDS deducted', 'Date deducted', 'TDS deposited', 'Reason', 'Certificate', 'BSR code', 'Challan serial', 'Date deposited', 'Document'];
  const lines = rows.map((r) => [
    r.pan ?? 'PANNOTAVBL',
    r.supplierName,
    r.sectionCode,
    r.date,
    r.amount,
    r.rate,
    r.tds,
    r.date,
    r.deposited,
    r.reason ?? '',
    r.certificateNumber ?? '',
    r.challan?.bsrCode ?? '',
    r.challan?.challanSerial ?? '',
    r.challan?.depositDate ?? '',
    `${r.documentType === 'BILL' ? 'Bill' : 'Advance'} ${r.documentNumber}`,
  ]);
  return `${[header, ...lines].map((line) => line.map((cell) => reportCsvCell(cell)).join(',')).join('\n')}\n`;
}
