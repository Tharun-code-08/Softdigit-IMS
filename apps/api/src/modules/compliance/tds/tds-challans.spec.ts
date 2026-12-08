import { Prisma } from '@prisma/client';
import {
  assessmentYearOf,
  challanHeader,
  challanVoucherLines,
  deducteeReason,
  depositDueDate,
  fiscalYearOf,
  form16aDueDate,
  form26qCsv,
  fiscalYearOfAssessmentYear,
  form26qDueDate,
  isAssessmentYear,
  isValidTan,
  lateDepositInterest,
  quarterOf,
  quarterRange,
  reportingQuarter,
  reportingWindow,
} from './tds-challans';

const D = (v: number | string) => new Prisma.Decimal(v);
const header = { bsrCode: '0510032', challanSerial: '00123', assessmentYear: '2027-28', tds: 2100 };

describe('TDS challans (slice 9.5)', () => {
  it('checks a challan: BSR code, serial number, minor head, assessment year and amounts', () => {
    const c = challanHeader({ ...header, interest: '31.50', fee: 0 });
    expect([c.bsrCode, c.challanSerial, c.minorHead, c.assessmentYear, c.amounts.tds.toFixed(2), c.amounts.interest.toFixed(2), c.total.toFixed(2)]).toEqual(['0510032', '00123', '200', '2027-28', '2100.00', '31.50', '2131.50']);
    expect(() => challanHeader({ ...header, bsrCode: '51003' })).toThrow('is not a BSR code');
    expect(() => challanHeader({ ...header, challanSerial: '123456' })).toThrow('is not a challan serial number');
    expect(() => challanHeader({ ...header, minorHead: '300' })).toThrow('The minor head is 200');
    expect(() => challanHeader({ ...header, assessmentYear: '2027-29' })).toThrow('is not an assessment year');
    expect(() => challanHeader({ ...header, tds: -1 })).toThrow('is a sum of money');
    expect(() => challanHeader({ ...header, tds: '10.005' })).toThrow('in rupees and paise');
    // Interest for late deposit, or a late filing fee, is often paid on a challan of its own: no TDS on it.
    expect(challanHeader({ ...header, tds: 0, interest: 450 }).total.toFixed(2)).toBe('450.00');
    expect(challanHeader({ ...header, tds: 0, fee: 2400 }).total.toFixed(2)).toBe('2400.00');
    // But a challan pays something.
    expect(() => challanHeader({ ...header, tds: 0 })).toThrow('A challan pays something');
  });

  it('posts a challan: Dr TDS Payable for the tax, Dr the expense account for interest and fee, Cr the bank', () => {
    const { amounts } = challanHeader({ ...header, interest: 63, fee: 200 });
    const lines = challanVoucherLines({ shopId: 's', amounts, payableAccountId: 'tds-payable', expenseAccountId: 'interest-fees', bankAccountId: 'bank' });
    expect(lines.map((l) => [l.accountId, l.amount.toFixed(2)])).toEqual([
      ['tds-payable', '2100.00'],
      ['interest-fees', '263.00'],
      ['bank', '-2363.00'],
    ]);
    // Only the tax: no expense line, and none needed.
    const plain = challanVoucherLines({ shopId: 's', amounts: challanHeader(header).amounts, payableAccountId: 'tds-payable', expenseAccountId: null, bankAccountId: 'bank' });
    expect(plain.map((l) => [l.accountId, l.amount.toFixed(2)])).toEqual([
      ['tds-payable', '2100.00'],
      ['bank', '-2100.00'],
    ]);
    expect(() => challanVoucherLines({ shopId: 's', amounts, payableAccountId: 'tds-payable', expenseAccountId: null, bankAccountId: 'bank' })).toThrow('Choose the account interest, fee and other are charged to');
    // A late fee alone clears nothing from TDS Payable.
    const fee = challanVoucherLines({ shopId: 's', amounts: challanHeader({ ...header, tds: 0, fee: 2400 }).amounts, payableAccountId: 'tds-payable', expenseAccountId: 'interest-fees', bankAccountId: 'bank' });
    expect(fee.map((l) => [l.accountId, l.amount.toFixed(2)])).toEqual([
      ['interest-fees', '2400.00'],
      ['bank', '-2400.00'],
    ]);
  });

  it("puts a challan matched to no deduction in the quarter of the TDS due by the day it was paid, in its assessment year's financial year", () => {
    expect(fiscalYearOfAssessmentYear('2027-28')).toBe('2026-27');
    expect([1, 2, 3, 4].map((q) => reportingWindow('2026-27', q))).toEqual([
      { after: null, upTo: '2026-07-07' },
      { after: '2026-07-07', upTo: '2026-10-07' },
      { after: '2026-10-07', upTo: '2027-01-07' },
      { after: '2027-01-07', upTo: null },
    ]);
    // June's TDS is due by 7 July: paid on the 7th, the first quarter's; on the 8th, the second's.
    expect([reportingQuarter('2026-07-07', '2027-28'), reportingQuarter('2026-07-08', '2027-28')]).toEqual([1, 2]);
    // Paid in April under the year that ended in March: March's TDS, the fourth quarter, and so is anything later.
    expect([reportingQuarter('2027-04-30', '2027-28'), reportingQuarter('2027-06-15', '2027-28')]).toEqual([4, 4]);
    // The same April day under the new year: paid early, the first quarter.
    expect(reportingQuarter('2027-04-30', '2028-29')).toBe(1);
  });

  it('tells TANs, assessment years, financial years and quarters', () => {
    expect([isValidTan('BLRA12345B'), isValidTan(' blra12345b '), isValidTan('AAACW1234K'), isValidTan(null)]).toEqual([true, true, false, false]);
    expect([isAssessmentYear('2027-28'), isAssessmentYear('2099-00'), isAssessmentYear('2027-29')]).toEqual([true, true, false]);
    expect([fiscalYearOf('2026-04-01'), fiscalYearOf('2027-03-31'), fiscalYearOf('2026-03-31')]).toEqual(['2026-27', '2026-27', '2025-26']);
    expect(assessmentYearOf('2026-27')).toBe('2027-28');
    expect(['2026-04-01', '2026-09-30', '2026-11-21', '2027-02-01'].map((d) => quarterOf(d))).toEqual([1, 2, 3, 4]);
    expect([quarterRange('2026-27', 1), quarterRange('2026-27', 3), quarterRange('2026-27', 4)]).toEqual([
      { from: '2026-04-01', to: '2026-06-30' },
      { from: '2026-10-01', to: '2026-12-31' },
      { from: '2027-01-01', to: '2027-03-31' },
    ]);
  });

  it('knows when TDS, Form 26Q and Form 16A are due', () => {
    // The 7th of the next month; 30 April for March.
    expect([depositDueDate('2026-11-21'), depositDueDate('2026-12-31'), depositDueDate('2027-03-15')]).toEqual(['2026-12-07', '2027-01-07', '2027-04-30']);
    expect([1, 2, 3, 4].map((q) => form26qDueDate('2026-27', q))).toEqual(['2026-07-31', '2026-10-31', '2027-01-31', '2027-05-31']);
    expect([1, 3, 4].map((q) => form16aDueDate('2026-27', q))).toEqual(['2026-08-15', '2027-02-15', '2027-06-15']);
  });

  it('works out interest on TDS paid late: 1.5% a month or part, both months counted', () => {
    // Paid by the 7th: none.
    expect(lateDepositInterest('2026-11-21', '2026-12-07', 2100).interest.toFixed(0)).toBe('0');
    // Deducted 21 November, paid 8 December: November and December, 2 months.
    expect(lateDepositInterest('2026-11-21', '2026-12-08', 2100)).toEqual({ months: 2, interest: D(63) });
    // Deducted in March, paid 2 May: March, April, May.
    expect(lateDepositInterest('2027-03-10', '2027-05-02', 1000)).toEqual({ months: 3, interest: D(45) });
  });

  it("codes why a deduction is at another rate: A for a lower deduction certificate, C for no PAN", () => {
    expect(deducteeReason({ certificateNumber: 'LDC123', pan: 'AABCT1332L' })).toBe('A');
    expect(deducteeReason({ certificateNumber: null, pan: null })).toBe('C');
    expect(deducteeReason({ certificateNumber: null, pan: 'AABCT1332L' })).toBeNull();
  });

  it("writes Form 26Q's deductions as CSV, with each one's challan", () => {
    const csv = form26qCsv([
      {
        documentType: 'BILL', documentId: 'b1', documentNumber: 'SBILL-00007', supplierId: 's1', supplierName: 'Tumkur Traders', pan: 'AABCT1332L', sectionCode: '194C',
        date: '2026-11-21', amount: '105000.00', rate: '2', tds: '2100.00', deposited: '2100.00', reason: null, certificateNumber: null,
        challan: { id: 'c1', bsrCode: '0510032', challanSerial: '00123', depositDate: '2026-12-05' },
      },
      {
        documentType: 'ADVANCE', documentId: 'p1', documentNumber: 'PAY-00003', supplierId: 's2', supplierName: 'Ravi Kumar', pan: null, sectionCode: '194J(b)',
        date: '2026-12-02', amount: '60000.00', rate: '20', tds: '12000.00', deposited: '0.00', reason: 'C', certificateNumber: null, challan: null,
      },
    ]);
    const [head, first, second] = csv.trim().split('\n');
    expect(head).toContain('"Deductee PAN","Deductee","Section"');
    expect(first).toBe('"AABCT1332L","Tumkur Traders","194C","2026-11-21","105000.00","2","2100.00","2026-11-21","2100.00","","","0510032","00123","2026-12-05","Bill SBILL-00007"');
    expect(second).toBe('"PANNOTAVBL","Ravi Kumar","194J(b)","2026-12-02","60000.00","20","12000.00","2026-12-02","0.00","C","","","","","Advance PAY-00003"');
  });
});
