import { closePdfBrowser, renderHtmlToPdfBuffer } from '../../../common/pdf/html-to-pdf.service';
import { payslipHtml } from './payslip-html';
import type { PrintedPayslip } from './printed-payslip';

/** November 2026 with one and a half unpaid days, three hours of extra time and a raise for October. */
const payslip: PrintedPayslip = {
  company: { name: 'Example Stores', lines: ['1, Sample Street', 'Example Nagar 600000', 'Phone: 044 0000 0000'], logo: null },
  month: '2026-11',
  type: 'MONTHLY',
  issue: { version: 1, date: '2026-12-04' },
  employee: {
    name: 'தேன்மொழி மாதிரி', code: 'EX-007', fatherOrHusband: { name: 'மாதிரி அப்பா', is: 'FATHER' },
    designation: 'Cashier', department: 'Billing', shop: 'Example Nagar', joinedOn: '2025-06-02',
    uan: '000000000001', esiNumber: '0000000001', accountLastFour: '4321',
  },
  days: { worked: 23.5, paid: 28.5, unpaid: 1.5 },
  rates: [{ name: 'Basic', amount: '15000.00', per: 'MONTH', from: null }, { name: 'House rent', amount: '5000.00', per: 'MONTH', from: null }],
  earnings: [
    { name: 'Basic', amount: '14250.00' },
    { name: 'House rent', amount: '4750.00' },
    { name: 'Extra time', amount: '588.24', hours: [{ minutes: 180, rate: '98.0392', double: true }] },
    { name: 'Arrears', amount: '1000.00', month: '2026-10', parts: [{ name: 'Basic', amount: '1250.00' }, { name: 'House rent', amount: '-250.00' }] },
  ],
  deductions: [
    { name: 'Provident fund', amount: '1710.00' },
    { name: 'Provident fund', amount: '150.00', month: '2026-10' },
    { name: 'ESI', amount: '107.00' },
    { name: 'Advance', amount: '1500.00' },
  ],
  paidByCompany: [
    { name: 'Provident fund', amount: '523.00' },
    { name: 'Pension', amount: '1187.00' },
    { name: 'Insurance', amount: '71.00' },
    { name: 'ESI', amount: '464.00' },
  ],
  gross: '20588.24',
  totalDeductions: '3467.00',
  net: '17121.24',
  leave: [
    { name: 'Casual', taken: 1, left: 4.5 }, { name: 'Sick', taken: 0, left: 12 },
    { name: 'Earned', taken: 0, left: 9 }, { name: 'Maternity', taken: 0, left: null },
  ],
};

const htmlOf = (changes: Partial<PrintedPayslip> = {}, signatures = false) => payslipHtml({ ...payslip, ...changes }, { signatures });
const forEmployee = (changes: Partial<PrintedPayslip['employee']>) => htmlOf({ employee: { ...payslip.employee, ...changes } });
/** What a reader sees, on one line. */
const textOf = (html: string) =>
  html.replace(/<style>.*?<\/style>/s, '').replace(/<[^>]+>/g, ' ').replaceAll('&#x27;', "'").replace(/\s+/g, ' ');
/** The text between two words of the page. */
const between = (text: string, from: string, to: string) => text.slice(text.indexOf(from), text.indexOf(to));

/** The same content with one more text in every place that somebody can type. */
function withText(value: unknown, extra: string, key = ''): unknown {
  if (Array.isArray(value)) return value.map((one) => withText(one, extra, key));
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([name, one]) => [name, withText(one, extra, name)]));
  const typed = ['name', 'lines', 'code', 'designation', 'department', 'shop', 'uan', 'esiNumber', 'accountLastFour', 'logo'];
  return typeof value === 'string' && typed.includes(key) ? `${value}${extra}` : value;
}

describe('the page of a payslip', () => {
  const text = textOf(htmlOf());

  it('says whose payslip it is, for which month, and when it was issued', () => {
    for (const fact of [
      'Example Stores', 'Name: தேன்மொழி மாதிரி', 'Employee number: EX-007', "Father's name: மாதிரி அப்பா", 'Designation: Cashier', 'Department: Billing',
      'Shop: Example Nagar', 'Joined on: 2 June 2025', 'Wage period: 1 November 2026 to 30 November 2026', 'Date of issue: 4 December 2026', 'Version: 1',
      'UAN: 000000000001', 'ESI number: 0000000001', 'Bank account: Ending in 4321', 'Days worked: 23.5', 'Days paid: 28.5', 'Days unpaid: 1.5',
    ]) expect(text).toContain(fact);
  });

  it('shows each rate, earning and deduction, and the three totals', () => {
    expect(text).toContain('Basic A month 15,000.00');
    expect(between(text, 'Earnings', 'Deductions')).toContain('Basic 14,250.00 House rent 4,750.00');
    expect(text).toContain('Gross pay 20,588.24');
    expect(between(text, 'Deductions', 'Total deductions')).toContain('ESI 107.00 Advance 1,500.00');
    expect(text).toContain('Total deductions 3,467.00');
    expect(text).toContain('Net pay ₹17,121.24 Rupees Seventeen Thousand One Hundred Twenty One and Twenty Four Paise Only');
  });

  it('groups large amounts the Indian way, in figures and in words', () => {
    const large = textOf(htmlOf({ net: '1234567.50' }));
    expect(large).toContain('₹12,34,567.50 Rupees Twelve Lakh Thirty Four Thousand Five Hundred Sixty Seven and Fifty Paise Only');
    expect(textOf(htmlOf({ net: '0.00' }))).toContain('₹0.00 Rupees Zero Only');
  });

  it('names the month of arrears, and of what is taken on them', () => {
    expect(text).toContain('Arrears for October 2026 Basic 1,250.00, House rent -250.00 1,000.00');
    expect(text).toContain('Provident fund for October 2026 150.00');
  });

  it('shows the hours and the rate of extra time and of pay by the hour', () => {
    expect(text).toContain('Extra time 3 hours at twice ₹98.04 an hour 588.24');
    const hourly = textOf(htmlOf({
      rates: [{ name: 'Hourly pay', amount: '95.00', per: 'HOUR', from: '2026-11-16' }],
      earnings: [{ name: 'Hourly pay', amount: '95.00', hours: [{ hours: '1', rate: '95', double: false }] }],
    }));
    expect(hourly).toContain('Hourly pay 1 hour at ₹95.00 an hour 95.00');
    expect(hourly).toContain('Hourly pay An hour, from 16 November 2026 95.00');
  });

  it('shows every rate when it changed inside the month', () => {
    const hours = [{ minutes: 120, rate: '98.0392', double: true }, { minutes: 60, rate: '110', double: true }];
    expect(textOf(htmlOf({ earnings: [{ name: 'Extra time', amount: '612.16', hours }] }))).toContain(
      'Extra time 2 hours at twice ₹98.04 an hour, 1 hour at twice ₹110.00 an hour 612.16',
    );
  });

  it.each([
    [{ minutes: 40 }, '40 minutes'], [{ minutes: 60 }, '1 hour'], [{ minutes: 100 }, '1 hour 40 minutes'], [{ minutes: 121 }, '2 hours 1 minute'],
    [{ hours: '1.67' }, '1.67 hours'],
  ])('writes the time %j as "%s"', (time, words) => {
    const earnings = [{ name: 'Hourly pay', amount: '95.00', hours: [{ ...time, rate: '95', double: false }] }];
    expect(textOf(htmlOf({ earnings }))).toContain(`Hourly pay ${words} at ₹95.00 an hour`);
  });

  it('keeps what the company pays apart from the deductions', () => {
    expect(between(text, 'Deductions', 'Net pay')).not.toMatch(/Pension|Insurance|523\.00|464\.00/);
    expect(text.slice(text.indexOf('Not taken from the employee.'))).toContain(
      'Paid by the company Amount (₹) Provident fund 523.00 Pension 1,187.00 Insurance 71.00 ESI 464.00',
    );
  });

  it('shows the leave that was taken and what is left, and dashes when no leave is kept', () => {
    expect(text).toContain('Leave (days) Taken Left Casual 1 4.5 Sick 0 12 Earned 0 9 Maternity 0 -');
    expect(textOf(htmlOf({ leave: [] }))).toContain('Leave (days) Taken Left Casual - - Sick - - Earned - - Maternity - -');
  });

  it('keeps the name of a field that has no value', () => {
    const empty = textOf(forEmployee({ fatherOrHusband: null, designation: null, joinedOn: null, uan: null, esiNumber: null, accountLastFour: null }));
    for (const field of ["Father's or husband's name", 'Designation', 'Joined on', 'UAN', 'ESI number', 'Bank account']) expect(empty).toContain(`${field}: - `);
    expect(textOf(htmlOf({ days: { worked: null, paid: 30, unpaid: 0 } }))).toContain('Days worked: - Days paid: 30 Days unpaid: 0');
    expect(textOf(forEmployee({ fatherOrHusband: { name: 'Example Person', is: 'HUSBAND' } }))).toContain("Husband's name: Example Person");
  });

  it('says when it is final or extra pay, and which version it is', () => {
    expect(text).toContain('Payslip November 2026 ');
    expect(textOf(htmlOf({ type: 'LEAVER' }))).toContain('November 2026, Final pay');
    expect(textOf(htmlOf({ type: 'EXTRA', issue: { version: 2, date: '2026-12-09' } }))).toMatch(/November 2026, Extra pay.*Version: 2 /);
  });

  it('has lines for signatures only when they are asked for', () => {
    expect(text).not.toContain('Signature');
    expect(textOf(htmlOf({}, true))).toContain('Signature of the employer Signature of the employee');
  });

  it('escapes every text that somebody can type, once', () => {
    const extra = `"><script>'&`;
    const typed = { ...payslip, company: { ...payslip.company, logo: 'data:image/png;base64,AAAA' as const } };
    const html = payslipHtml(withText(typed, extra) as PrintedPayslip, { signatures: true });
    const places = JSON.stringify(withText(typed, '§')).split('§').length - 1;
    expect(places).toBeGreaterThan(30);
    expect(html).not.toContain('<script');
    expect(html).not.toContain('&amp;amp;');
    // The name of the company stands there twice, because the logo has it too.
    expect(html.split('&quot;&gt;&lt;script&gt;&#x27;&amp;')).toHaveLength(places + 2);
  });

  it.each([['invoice', 'payslip'], ['payslip', 'invoice']])('escapes the header once when the first page is the %s and the next the %s', (...order) => {
    // Fresh modules, because Handlebars keeps what the first page did.
    jest.isolateModules(() => {
      const layout = jest.requireActual<typeof import('../../../common/pdf/templates/document-layout.template')>('../../../common/pdf/templates/document-layout.template');
      const own = jest.requireActual<typeof import('./payslip-html')>('./payslip-html');
      const name = 'Salt & <Pepper>';
      const pages: Record<string, () => string> = {
        invoice: () => layout.buildDocumentLayoutHtml({
          documentTitle: 'TAX INVOICE', documentNumber: 'INV-1', documentDate: '26 Nov 2026', companyName: name, companyLines: [], partyLabel: 'Bill To', partyName: 'Example Buyer',
          partyLines: [], metaRows: [], showExtraColumn: false, extraColumnHeader: '', lines: [], totals: [], padRowCount: 0,
        }),
        payslip: () => own.payslipHtml({ ...payslip, company: { ...payslip.company, name } }, { signatures: false }),
      };
      for (const page of order) expect(pages[page]()).toContain('<div class="co-name">Salt &amp; &lt;Pepper&gt;</div>');
    });
  });

  it('prints on one sheet with the letters for Tamil names', async () => {
    try {
      const pdf = (await renderHtmlToPdfBuffer(htmlOf({}, true), { pageSize: 'css' })).toString('latin1');
      expect(pdf.startsWith('%PDF')).toBe(true);
      expect(pdf).toMatch(/NotoSansTamil/i);
      expect(pdf.match(/\/Type\s*\/Page\b/g)).toHaveLength(1);
    } finally {
      await closePdfBrowser();
    }
  }, 120_000);
});
