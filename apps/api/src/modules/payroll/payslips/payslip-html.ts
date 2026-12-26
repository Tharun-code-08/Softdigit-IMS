import { amountInIndianWords, formatDocumentMoney } from '../../../common/pdf/document-pdf.formatters';
import { BRAND, BRAND_FRAME_CSS, brandFrame, escapingHandlebars } from '../../../common/pdf/templates/brand-frame';
import { asMoney, roundMoney } from '../../../common/utils/money';
import { inWords } from '../../hr-setup/refusals';
import { payMonth } from '../month-pay';
import { parseDay } from '../pay-lines';
import type { Money, PaidHours, PrintedLine, PrintedPayslip } from './printed-payslip';

const NOTHING = '-';
const TYPES: Record<PrintedPayslip['type'], string | null> = { MONTHLY: null, LEAVER: 'Final pay', EXTRA: 'Extra pay' };
const FATHER_OR_HUSBAND = { FATHER: "Father's name", HUSBAND: "Husband's name" };

/** What the law asks for when the company keeps no leave here. */
const NO_LEAVE = ['Casual', 'Sick', 'Earned', 'Maternity'].map((name) => ({ name, taken: NOTHING, left: NOTHING }));

const LINE = '<tr><td>{{name}}{{#if note}}<div class="sub">{{note}}</div>{{/if}}</td><td class="num">{{amount}}</td></tr>';

// Handlebars escapes every {{value}} here, those of the header too, so nothing is escaped by hand.
const TEMPLATE = escapingHandlebars.compile(
  `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <title>{{title}}</title>
  <style>${BRAND_FRAME_CSS}
    @page { size: A4; margin: 10mm 13mm; }
    body { padding: 0; }
    .side { display: flex; align-items: flex-start; gap: 10px; margin-bottom: 10px; }
    .side .items { flex: 1; }
    .items .total td { font-weight: 700; }
    .net { border: 1px solid ${BRAND.line}; margin-bottom: 10px; break-inside: avoid; }
    .net .sum { display: flex; justify-content: space-between; padding: 7px 8px; background: ${BRAND.totalBg}; color: #fff; font-size: 11pt; font-weight: 700; }
    .net .words { padding: 6px 8px; font-size: 9pt; }
    .items caption { caption-side: bottom; padding-top: 3px; font-size: 7.5pt; color: ${BRAND.muted}; text-align: left; }
    .signatures { display: flex; justify-content: space-between; margin-top: 60px; font-size: 9pt; break-inside: avoid; }
    .signatures div { width: 40%; border-top: 1px solid ${BRAND.line}; padding-top: 4px; }
    tr { break-inside: avoid; }
  </style>
</head>
<body>
  {{> brandHeader}}
  <div class="party-heading">{{heading}}</div>
  <table class="info">
    <tr>{{#each facts}}<td><table class="rows">{{#each this}}<tr><td class="k">{{label}}:</td><td class="v">{{value}}</td></tr>{{/each}}</table></td>{{/each}}</tr>
  </table>
  <div class="side">
    {{#each pay}}
    <table class="items">
      <thead><tr><th class="left">{{title}}</th><th class="num">Amount (₹)</th></tr></thead>
      <tbody>
        {{#each lines}}${LINE}{{/each}}
        <tr class="total"><td>{{totalName}}</td><td class="num">{{total}}</td></tr>
      </tbody>
    </table>
    {{/each}}
  </div>
  <div class="net">
    <div class="sum"><span>Net pay</span><span>₹{{net}}</span></div>
    <div class="words">{{netInWords}}</div>
  </div>
  <div class="side">
    {{#if rates.length}}
    <table class="items">
      <thead><tr><th class="left">Rate of wages</th><th class="num">Rate (₹)</th></tr></thead>
      <tbody>{{#each rates}}${LINE}{{/each}}</tbody>
    </table>
    {{/if}}
    <table class="items">
      <thead><tr><th class="left">Leave (days)</th><th class="num">Taken</th><th class="num">Left</th></tr></thead>
      <tbody>{{#each leave}}<tr><td>{{name}}</td><td class="num">{{taken}}</td><td class="num">{{left}}</td></tr>{{/each}}</tbody>
    </table>
    {{#if paidByCompany.length}}
    <table class="items">
      <caption>On top of the pay. Not taken from the employee.</caption>
      <thead><tr><th class="left">Paid by the company</th><th class="num">Amount (₹)</th></tr></thead>
      <tbody>{{#each paidByCompany}}${LINE}{{/each}}</tbody>
    </table>
    {{/if}}
  </div>
  {{#if signatures}}<div class="signatures"><div>Signature of the employer</div><div>Signature of the employee</div></div>{{/if}}
  {{> brandCredit}}
</body>
</html>`,
  { preventIndent: true },
);

const day = (text: string) => inWords(parseDay(text));
const month = (text: string) => parseDay(`${text}-01`).toLocaleDateString('en-IN', { month: 'long', year: 'numeric', timeZone: 'UTC' });
const money = (amount: Money) => formatDocumentMoney(roundMoney(asMoney(amount)).toNumber());

function wagePeriod(text: string): string {
  const { start, end } = payMonth(Number(text.slice(0, 4)), Number(text.slice(5)));
  return `${inWords(start)} to ${inWords(end)}`;
}

const counted = (count: number | string, unit: string) => `${count} ${unit}${Number(count) === 1 ? '' : 's'}`;

/** '1 hour 40 minutes' */
function minutesInWords(minutes: number): string {
  const [hours, rest] = [Math.floor(minutes / 60), minutes % 60];
  return [hours && counted(hours, 'hour'), (rest || !hours) && counted(rest, 'minute')].filter(Boolean).join(' ');
}

function hoursNote(entry: PaidHours): string {
  const time = 'minutes' in entry ? minutesInWords(entry.minutes) : counted(entry.hours, 'hour');
  return `${time} at ${entry.double ? 'twice ' : ''}₹${money(entry.rate)} an hour`;
}

function printedLine(line: PrintedLine) {
  const notes = [line.dayOff && `Weekly day off on ${day(line.dayOff)}`, line.hours?.map(hoursNote).join(', '), line.days && `${counted(line.days.count, 'day')} at ₹${money(line.days.rate)} a day`, line.parts?.map((part) => `${part.name} ${money(part.amount)}`).join(', ')];
  return { name: line.month ? `${line.name} for ${month(line.month)}` : line.name, amount: money(line.amount), note: notes.filter(Boolean).join('. ') };
}

function printedRate({ name, amount, per, from }: PrintedPayslip['rates'][number]) {
  return { name, amount: money(amount), note: `${per === 'HOUR' ? 'An hour' : 'A month'}${from ? `, from ${day(from)}` : ''}` };
}

/** The two columns under the heading: who it is, then the period, the numbers and the days. */
function facts({ employee, month: salaryMonth, issue, days }: PrintedPayslip) {
  const { fatherOrHusband, joinedOn, accountLastFour } = employee;
  const columns: [label: string, value: string | number | null][][] = [
    [
      ['Name', employee.name],
      ['Employee number', employee.code],
      [fatherOrHusband?.is ? FATHER_OR_HUSBAND[fatherOrHusband.is] : "Father's or husband's name", fatherOrHusband && fatherOrHusband.name],
      ['Designation', employee.designation],
      ['Department', employee.department],
      ['Shop', employee.shop],
      ['Joined on', joinedOn && day(joinedOn)],
    ],
    [
      ['Wage period', wagePeriod(salaryMonth)],
      ['Date of issue', day(issue.date)],
      ['Version', issue.version],
      ['UAN', employee.uan],
      ['ESI number', employee.esiNumber],
      ['Bank account', accountLastFour && `Ending in ${accountLastFour}`],
      ['Days worked', days.worked],
      ['Days paid', days.paid],
      ['Days unpaid', days.unpaid],
    ],
  ];
  return columns.map((rows) => rows.map(([label, value]) => ({ label, value: String(value ?? NOTHING) })));
}

/**
 * The page of a payslip, from its frozen content alone. Print it with `renderHtmlToPdfBuffer(html, { pageSize: 'css' })`,
 * which also brings the letters for Tamil names. With `signatures` it has a line for the employer and one for the employee.
 */
export function payslipHtml(payslip: PrintedPayslip, { signatures }: { signatures: boolean }): string {
  const { company, type, net, leave } = payslip;
  const heading = [month(payslip.month), TYPES[type]].filter(Boolean).join(', ');
  return TEMPLATE({
    title: `Payslip ${heading}`,
    heading,
    frame: brandFrame({ companyName: company.name, companyLines: company.lines, title: 'Payslip', logoUrl: company.logo }),
    facts: facts(payslip),
    pay: [
      { title: 'Earnings', lines: payslip.earnings.map(printedLine), totalName: 'Gross pay', total: money(payslip.gross) },
      { title: 'Deductions', lines: payslip.deductions.map(printedLine), totalName: 'Total deductions', total: money(payslip.totalDeductions) },
    ],
    net: money(net),
    netInWords: amountInIndianWords(asMoney(net).toNumber(), 'Rupees'),
    rates: payslip.rates.map(printedRate),
    leave: leave.length ? leave.map(({ name, taken, left }) => ({ name, taken: String(taken), left: String(left ?? NOTHING) })) : NO_LEAVE,
    paidByCompany: payslip.paidByCompany.map(printedLine),
    signatures,
  });
}
