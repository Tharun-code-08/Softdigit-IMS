import { readFileSync } from 'node:fs';
import path from 'node:path';
import { expect, it } from 'vitest';
import { ACCOUNT_WORDS, accountFormOf, accountProblems, BANK_WORDS } from './account-text';
import { COVER_WORDS, FACT_WORDS, notPaidOptions, notRegisteredText } from './cover-form';
import { PAY_WORDS, payFormWords, WHY_ENDED, WHY_PAY_CHANGES, WRONG_PERCENT } from './pay-line-form';
import { WAITING_WORDS } from './pay-change-steps';
import { PAYSLIP_WORDS } from './person-payslips';
import { TAX_WORDS } from './tax-text';

/** The website's files are read as text: they use its own `@/` names, which lead elsewhere here. */
const website = (file: string) => readFileSync(path.resolve(__dirname, '../../../../web/src/features/hr', file), 'utf8').replace(/\r/g, '');
// The website has no words for a lost answer.
const { noAnswer: _noAnswer, ...waiting } = WAITING_WORDS;
const { howYes, justChanged, staysOut, takenBack, ...ofBankCard } = BANK_WORDS;
const { nothingOpen, notDecided, accepted, ...ofCoverWindow } = COVER_WORDS;
const { decided, onTime, rest, tick, chooseAmount, writeWhy, ...ofTaxCard } = TAX_WORDS;
const noHoursAndHow = PAY_WORDS.noHours.split('employee record');
const yesAndHow = howYes.split('Login and phones');
const empty = accountFormOf({ version: 1, canChange: true, yes: 'GIVEN', lines: [] }, '');

it.each<[string, string[]]>([
  ['salary/SalaryTab.tsx', [PAY_WORDS.monthly, PAY_WORDS.hourly, PAY_WORDS.own, PAY_WORDS.earningPerHour, PAY_WORDS.noLines, ...noHoursAndHow]],
  ['salary/SetPayDialog.tsx', [PAY_WORDS.fromHelp, PAY_WORDS.reasonHelp, WRONG_PERCENT, WHY_PAY_CHANGES, ...Object.values(payFormWords(true))]],
  ['payroll/StructuresPage.tsx', [PAY_WORDS.amountPerHour, PAY_WORDS.ownLines, PAY_WORDS.noLines, ...noHoursAndHow, ...Object.values(payFormWords(false))]],
  ['payroll/EndPayLineDialog.tsx', [PAY_WORDS.notConfirmed, PAY_WORDS.mistakeDone, PAY_WORDS.reasonHelp, WHY_PAY_CHANGES, ...WHY_ENDED.flatMap(({ title, body }) => [title, ...(body ? [body] : [])])]],
  ['salary/CoverCard.tsx', [nothingOpen, notDecided, accepted, notRegisteredText('PF').replace('PF', '{scheme}')]],
  ['salary/CoverDialogs.tsx', Object.values(ofCoverWindow)],
  ['salary/FactsCard.tsx', [...Object.values(FACT_WORDS), notPaidOptions([], null)[0].label]],
  ['salary/TaxCard.tsx', Object.values(ofTaxCard)],
  ['salary/TaxDialog.tsx', [decided, onTime, rest, tick, chooseAmount, writeWhy]],
  ['accounts/account-text.ts', Object.entries(ACCOUNT_WORDS).map(([way, { title, enter, one, none, saved }]) => `${way}: { title: '${title}', enter: '${enter}', one: '${one}', none: '${none}', saved: '${saved}' },`)],
  ['accounts/BankCard.tsx', [...Object.values(ofBankCard), ...yesAndHow]],
  ['accounts/AccountDialogs.tsx', [staysOut, takenBack, ...(['BANK', 'UPI'] as const).flatMap((way) => Object.values(accountProblems(way, empty)))]],
  ['employees/HiddenNumber.tsx', [justChanged]],
  ['payroll/changes/PayChangesPage.tsx', Object.values(waiting)],
  ['payslips/PayslipsTab.tsx', Object.values(PAYSLIP_WORDS)],
])('the pay of a person has the words of the website: %s', (file, words) => {
  const text = website(file);
  expect(words.length).toBeGreaterThan(0);
  expect(words.filter((word) => !text.includes(word))).toEqual([]);
});
