import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { CHANGE_WORDS } from './change-words';
import { accountHint, CHOOSE_ACCOUNT, noAccountText } from './money-accounts';
import { changedMarks, kindOf, kindsOf, PART_CALCS, PART_KINDS, WAGE_GROUPS } from './pay-part-text';
import { askedMonth, FIRST_PAY_MONTH, firstMonths, monthOptionsOf } from './pay-setup-text';
import { inOwnersRunText, LEAVE_MAY_BE_OPEN, LINE_STATE, noTotalText, RUN_PARTS, RUN_STATUS } from './payroll-format';
import { offText, PAY_PAGES, payrollTabs, whyNotPayPage, type NewPayPage, type PayPage } from './payroll-pages';
import { allPayslipsName, EMAIL_WORDS, fileText, PAYSLIP_TYPES, payslipFileName, releaseText } from './payslip-text';
import {
  DISABILITY_HELP, ESI_CHOICES, ESI_NOT_TOLD, esiKindIn, esiLineText, esiText, halfYearOf, heldIn, openText, payText, PF_CHOICES, PF_CHOICES_ASKING_BEFORE, PF_SIDES, pfLineText, pfText,
} from './salary-text';

/** The website's files are read as text: they use its own `@/` names, which lead elsewhere here. */
const website = (file: string) => readFileSync(path.resolve(__dirname, '../../../../web/src/features/hr', file), 'utf8').replace(/\r/g, '');
const TAX = { countsForPt: true, taxable: true };

describe('payroll has the words of the website', () => {
  const { before, refusedOn, bankSaved, ...sentences } = CHANGE_WORDS;
  it.each<[string, string[]]>([
    ['payroll/change-words.ts', [...Object.values(sentences), before('${what}' as 'amount'), refusedOn('${day}'), bankSaved('${saved}')]],
    ['payroll/pay-part-text.ts', [...Object.values(WAGE_GROUPS), ...Object.values(PART_CALCS)]],
    ['payroll/payroll-format.ts', [LEAVE_MAY_BE_OPEN, ...Object.values(LINE_STATE), 'No total, because the pay of ', ' is with the Owner.']],
    ['payroll/RunsPage.tsx', [...Object.values(RUN_STATUS), 'run-part', 'leaver-run', 'extra-run', 'owner-run']],
    ['payroll/month/MonthRun.tsx', [`type Part = ${RUN_PARTS.map((part) => `'${part}'`).join(' | ')};`]],
    ['payroll/payments/MoneyAccount.tsx', [CHOOSE_ACCOUNT, noAccountText('BANK').replace('bank', '${kind}'), accountHint('BANK').replace('bank', '${kind}')]],
    ['dues/DueMoney.tsx', [CHOOSE_ACCOUNT, noAccountText('ANY'), accountHint('ANY')]],
    ['payslips/payslip-text.ts', [...Object.values(PAYSLIP_TYPES).flatMap((text) => text ?? []), ...(['MAKING', 'LATE', 'STORAGE_FULL', 'NO_SUBSCRIPTION'] as const).flatMap((file) => fileText(file) ?? []), 'Not released', 'Released on ', 'Opened in the app on ']],
    ['payslips/EmailPayslipDialog.tsx', [EMAIL_WORDS.title, EMAIL_WORDS.done, EMAIL_WORDS.ask, EMAIL_WORDS.noAddress]],
    ['salary/salary-text.ts', [DISABILITY_HELP, ESI_NOT_TOLD, ...[...PF_CHOICES_ASKING_BEFORE, ...ESI_CHOICES].flatMap(({ body }) => body ?? [])]],
  ])('from %s', (file, words) => {
    const text = website(file);
    expect(words.filter((word) => !text.includes(word))).toEqual([]);
  });

  it('for every pay part, with how it counts', () => {
    const marked = (marks: (typeof PART_KINDS)[number]['marks']) => Object.entries(marks ? changedMarks(marks, TAX) : {}).map(([name, value]) => `${name}: ${value}`).join(', ');
    const written = PART_KINDS.map(({ value, label, type, groups, marks }) =>
      type === 'DEDUCTION' ? `deduction('${value}', '${label}')` : `earning('${value}', '${label}', [${groups.map((group) => `'${group}'`).join(', ')}]${marked(marks) && `, { ${marked(marks)} }`})`);
    expect(written).toEqual([...website('payroll/pay-part-text.ts').matchAll(/^ {2}((?:earning|deduction)\('.*\)),$/gm)].map(([, line]) => line));
    expect([kindOf('BONUS')?.label, kindOf('NEW'), kindOf(null), kindsOf('DEDUCTION').length]).toEqual(['Bonus', undefined, undefined, 7]);
    expect([changedMarks(TAX, undefined), changedMarks({ ...TAX, taxable: false }, TAX)]).toEqual([TAX, { taxable: false }]);
  });

  it('on the tabs, in their order', () => {
    const text = website('payroll/PayrollTabs.tsx');
    const shown = text.slice(text.indexOf('function NewTabs'));
    const tabs = payrollTabs({ hasNew: true, isOwner: true, changesWait: true, waiting: 0, openCovers: 0, month: '' });
    const places = tabs.slice(1).map(({ label }) => shown.indexOf(`'${label}'`));
    expect(places).not.toContain(-1);
    expect(places).toEqual([...places].sort((one, other) => one - other));
    const older = payrollTabs({ hasNew: false, isOwner: true, changesWait: false, waiting: 0, openCovers: 0, month: '' });
    expect([...tabs, ...older].filter(({ label, tab }) => !text.includes(`'${label}'`) || !(text.includes(`'${tab}'`) || text.includes(`\`${tab}$`)))).toEqual([]);
  });

  it.each<[NewPayPage, string]>([
    ['advances', 'payroll/owed/AdvancesPage.tsx'], ['giveAdvance', 'payroll/owed/AdvancesPage.tsx'], ['changes', 'payroll/changes/PayChangesPage.tsx'], ['covers', 'salary/CoversPage.tsx'], ['dues', 'dues/DuesPage.tsx'],
    ['reports', 'reports/PayReportPage.tsx'], ['setup', 'payroll/setup/PaySetupPage.tsx'], ['opening', 'payroll/opening/OpeningTotalsPage.tsx'], ['openingImport', 'payroll/opening/OpeningTotalsImportPage.tsx'], ['trial', 'payroll/trial/TrialPage.tsx'],
  ])('in place of the page "%s" without the new payroll', (page, file) => {
    const { title, body } = offText(page);
    expect([title, body].filter((words) => !website(file).includes(`"${words}"`))).toEqual([]);
  });

  it('for whoever may not open a page', () => {
    const { title, body } = whyNotPayPage('changes', { holds: () => true, isOwner: false }) ?? { title: '-', body: '-' };
    expect([title, body].filter((words) => !website('payroll/changes/PayChangesPage.tsx').includes(`"${words}"`))).toEqual([]);
    // The routes of the website ask for the right to change payroll in the same places.
    const routes = website('HrApp.tsx');
    const needsManage = (address: string) => routes.includes(`path="${address}" element={allowed('payroll:manage'`);
    expect([needsManage('payroll/trial'), needsManage('payroll/opening/import'), needsManage('payroll/opening')]).toEqual([true, true, false]);
    expect((['trial', 'openingImport', 'opening'] as const).map((page) => 'needs' in PAY_PAGES[page])).toEqual([true, true, false]);
  });

  it('about what the Owner alone sees', () => {
    for (const file of ['payroll/OwnerOnlyNote.tsx', 'dues/due-text.ts', 'reports/PayReportPage.tsx']) expect(website(file)).toContain("${count === 1 ? 'is' : 'are'} in the Owner's run");
    expect([inOwnersRunText(1).endsWith("is in the Owner's run"), noTotalText(1).startsWith('No total, because the pay of 1 person')]).toEqual([true, true]);
  });
});

it('every page is either of both payrolls or says what stands there without the new one', () => {
  const both: PayPage[] = ['runs', 'run', 'parts', 'structures'];
  expect((Object.keys(PAY_PAGES) as PayPage[]).filter((page) => !('off' in PAY_PAGES[page]))).toEqual(both);
});

describe('the months before the start', () => {
  const months = firstMonths('2027-01-04');

  it('go from the first one that the new payroll can begin with to a year ahead', () => {
    expect([months[0], months[months.length - 1], months.length]).toEqual(['2026-10', '2028-01', 16]);
    expect(website('payroll/setup/setup-text.ts')).toContain(`FIRST_PAY_MONTH = '${FIRST_PAY_MONTH}'`);
    expect(monthOptionsOf(months.slice(0, 2))).toEqual([{ value: '2026-10', label: 'October 2026' }, { value: '2026-11', label: 'November 2026' }]);
  });

  it('are asked about in the address only until the start', () => {
    expect([askedMonth('2027-01', null, months), askedMonth('2026-09', null, months), askedMonth(undefined, null, months), askedMonth('2027-01', '2027-01', months)]).toEqual(['2027-01', '', '', '']);
  });
});

describe('PF, ESI and pay lines', () => {
  it('say who is in, and what both sides pay on', () => {
    expect([pfText({ cover: 'PF_ONLY' }), esiText({ cover: 'IN', until: null }), esiText({ cover: 'UNTIL_PERIOD_END', until: '2027-03-31' })]).toEqual(['in PF, without pension', 'in ESI', 'in ESI until 31 Mar 2027, then out']);
    const pf = (employeeOn: 'CEILING' | 'FULL_PAY', employerOn: 'CEILING' | 'FULL_PAY') => pfLineText({ cover: 'PF_AND_PENSION', employeeOn, employerOn });
    expect([pf('CEILING', 'CEILING'), pf('FULL_PAY', 'CEILING'), pf('FULL_PAY', 'FULL_PAY'), pfLineText({ cover: 'OUT', employeeOn: 'CEILING', employerOn: 'CEILING' })]).toEqual([
      'In PF and in the pension scheme. Both sides pay on at most the PF limit.', 'In PF and in the pension scheme. The employee pays on full pay, the company on at most the PF limit.', 'In PF and in the pension scheme. Both sides pay on full pay.', 'Not in PF.',
    ]);
    expect([PF_CHOICES.map(({ title }) => title), PF_SIDES.map(({ label }) => label)]).toEqual([
      ['In PF and in the pension scheme', 'In PF, without pension', 'Not in PF'], ['Both sides on at most the PF limit', 'The employee on full pay, the company on at most the PF limit', 'Both sides on full pay'],
    ]);
  });

  it('are out of ESI after its last day', () => {
    const line = { state: 'CURRENT', cover: 'UNTIL_PERIOD_END', until: '2027-03-31' } as const;
    expect([esiLineText(line, '2027-04-01'), esiLineText(line, '2027-03-31')]).toEqual(['Not in ESI since 1 Apr 2027.', 'In ESI until 31 Mar 2027, then out.']);
    expect([esiKindIn(line, '2027-04'), esiKindIn(line, '2027-03')]).toEqual(['OUT', 'UNTIL_PERIOD_END']);
  });

  it('find the decision that holds in a month', () => {
    const covers = [{ month: '2027-04' }, { month: '2027-01' }];
    expect([heldIn(covers, '2027-05'), heldIn(covers, '2027-02'), heldIn(covers, '2026-10'), heldIn([], '2026-10')]).toEqual([covers[0], covers[1], covers[1], undefined]);
    const open = { month: '2027-01', until: null, why: '', asksBefore: false };
    expect([openText({ ...open, cover: 'OUT' as const }, pfText), openText({ ...open, cover: null }, pfText)]).toEqual(['From January 2027: not in PF', 'From January 2027: please decide']);
  });

  it('say what a part pays', () => {
    const line = { unit: 'AMOUNT', amount: '18000.00', payType: 'MONTHLY', percentOf: null, inRupees: null, state: 'CURRENT' } as const;
    const percent = { ...line, unit: 'PERCENT', amount: '40', percentOf: 'Basic pay' } as const;
    expect([payText(line), payText({ ...line, amount: '90', payType: 'HOURLY' }), payText({ ...percent, inRupees: '7200.00' }), payText(percent), payText({ ...percent, state: 'ENDED' })]).toEqual([
      '₹18,000 a month', '₹90 an hour', '40% of Basic pay, ₹7,200 a month', '40% of Basic pay, not paid while Basic pay is not paid', '40% of Basic pay',
    ]);
    expect([halfYearOf('2026-10-01'), halfYearOf('2027-04-01')]).toEqual(['October 2026 to March 2027', 'April to September 2027']);
  });
});

it('a payslip says how it stands, and its file does not have the name of the person', () => {
  const released = '2027-02-05T06:00:00.000Z';
  expect([releaseText({ released: null, version: 0, file: null, opened: null }), releaseText({ released: null, version: 2, file: null, opened: null })]).toEqual([{ state: 'Not released', more: null }, { state: 'Not released', more: 'Version 2 was taken back' }]);
  expect([releaseText({ released, version: 1, file: 'MAKING', opened: null }), releaseText({ released, version: 2, file: 'READY', opened: released }), releaseText({ released, version: 1, file: 'READY', opened: null })]).toEqual([
    { state: 'Released on 5 Feb 2027', more: 'The PDF is being made' }, { state: 'Released on 5 Feb 2027, version 2', more: 'Opened in the app on 5 Feb 2027' }, { state: 'Released on 5 Feb 2027', more: null },
  ]);
  expect([payslipFileName({ month: '2027-01', employeeCode: 'EMP/0 1' }, false), payslipFileName({ month: '2027-01', employeeCode: 'EMP-1' }, true), allPayslipsName('2027-01')]).toEqual(['payslip-2027-01-EMP-0-1.pdf', 'payslip-2027-01-EMP-1-to-sign.pdf', 'payslips-2027-01.zip']);
});
