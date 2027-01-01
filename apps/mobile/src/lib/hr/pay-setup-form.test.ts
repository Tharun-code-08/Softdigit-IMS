import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  backRequest, backText, bringBackLabel, notBroughtText, numbersProblems, numbersRequest, numbersStart, peopleInTheWay, placeOf, pointsOf, readyText, registrationText, SETUP_WORDS, shopsToChoose, START_FORM, startedText, startQuestions, startRequest,
  startStands, startText,
} from './pay-setup-form';
import { PLACE_KINDS } from './pay-setup-text';
import type { PaySetup } from './pay-types';

const website = (...files: string[]) => files.map((file) => readFileSync(path.resolve(__dirname, '../../../../web/src/features/hr/payroll/setup', file), 'utf8').replace(/\r/g, '')).join('\n');
const setup = (more: Partial<PaySetup> = {}): PaySetup => ({
  version: 4, firstMonth: null, month: '2027-01', missing: [], tellsCovers: true, warnings: [], endedPeople: null, defaultShopId: null, pfRegistered: null, pfCode: null, pfSince: null, esiRegistered: null, esiCode: null, esiSince: null, ...more,
});
const refusal = (code: string, details: object) => ({ response: { status: 409, data: { error: { code, message: 'No.', details } } } });
const POINT = { code: 'PF_ESI', text: 'Say whether the company is registered for PF and for ESI.', link: null };

it('the start has the words of the website', () => {
  const text = website('StartCard.tsx', 'StartDialogs.tsx', 'NumbersCard.tsx', 'PaySetupPage.tsx')
    // A month and a number in it, as the words below have them.
    .replace(/\$?\{formatMonth\((?:firstMonth|month|setup\.month)\)\}|\$\{month\}|\{month\}/g, 'January 2027').replace(/\$\{people\(endedPeople\)\}|\{people\(endedPeople\)\}/g, '3 people').replace(/\$\{formatDate\(dayBefore\(`January 2027-01`\)\)\}/g, '31 Dec 2026');
  const [old, drafts] = startQuestions('2027-01');
  const said = [
    ...Object.values(SETUP_WORDS), startedText('2027-01'), readyText('2027-01'), startText('2027-01'), old.label, drafts.label, `'${old.code}'`, `'${drafts.code}'`, backText('2027-01'), bringBackLabel(3, '2027-01'), bringBackLabel(null, '2027-01'),
    'without the deductions that the start has ended.', `'${registrationText(null, null, null)}'`, `'${registrationText(false, null, null)}'`, 'Registered since ', ...Object.values(numbersProblems({ ...numbersStart(setup(), []), pfRegistered: 'yes' })),
  ];
  expect(said.filter((words) => !text.includes(words))).toEqual([]);
  const choices = website('setup-text.ts');
  expect(PLACE_KINDS.filter(({ value, title, body }) => !choices.includes(`{ value: '${value}', title: '${title}', body: '${body}' }`))).toEqual([]);
});

describe('what is missing', () => {
  it('never reads as done to somebody who is not told about everybody', () => {
    expect([startStands(setup({ missing: [POINT] })), startStands(setup({ tellsCovers: false })), startStands(setup()), startStands(setup({ firstMonth: '2027-01' })), startStands(setup({ firstMonth: '2027-01', tellsCovers: false }))]).toEqual(['MISSING', 'TOLD_LESS', 'READY', 'STARTED', 'TOLD_LESS']);
  });

  it('leads to the part of this page where it is put right, and never away from a link of the server', () => {
    expect([placeOf(POINT), placeOf({ code: 'BOOK_ACCOUNTS', link: null }), placeOf({ code: 'DAYS_FROM', link: null }), placeOf({ code: 'PLACE_OPEN', link: null })]).toEqual(['NUMBERS', 'ACCOUNTS', 'SETTINGS', 'PLACES']);
    expect([placeOf({ code: 'COVERS_OPEN', link: '/hr/payroll/covers' }), placeOf({ code: 'SOMETHING_NEW', link: null })]).toEqual([undefined, undefined]);
  });
});

describe('the start', () => {
  it('goes for the month and the version that were shown, and takes nothing away that nobody agreed to', () => {
    expect(startRequest(setup(), START_FORM)).toEqual({ path: '/payroll/start', body: { firstMonth: '2027-01', endOldDeductions: false, deleteDrafts: false, version: 4 } });
    expect(startQuestions('2027-01').map(({ field, label }) => [field, label])).toEqual([['endOldDeductions', 'End the old deductions on 31 Dec 2026'], ['deleteDrafts', 'Delete the drafts for January 2027 and later, with everything typed into them']]);
  });

  it('names what stops it', () => {
    expect([pointsOf(refusal('NOT_READY', { open: [POINT] })), pointsOf(refusal('ALREADY_STARTED', {})), pointsOf(new Error('x'))]).toEqual([[POINT], [], []]);
  });

  it('is taken back with the deductions or without them', () => {
    expect(backRequest(setup(), false)).toEqual({ method: 'DELETE', path: '/payroll/start', params: { bringBack: false, version: 4 } });
    expect([notBroughtText(3, false), notBroughtText(1, false), notBroughtText(3, true), notBroughtText(0, false)]).toEqual(['3 people then stay without the deductions that the start has ended.', '1 person then stays without the deductions that the start has ended.', null, null]);
  });

  it('leads to whoever stands in the way of that', () => {
    const people = [{ id: 'e1', name: 'Asha Rao' }];
    expect(peopleInTheWay(refusal('PERCENT_LINES', { people }))).toEqual([{ code: 'e1', text: 'Asha Rao', link: '/hr/employees/e1?tab=salary' }]);
    expect(peopleInTheWay(refusal('ADVANCES_OPEN', { people }))[0].link).toBe('/hr/advances');
    expect(peopleInTheWay(refusal('RUN_NOT_DRAFT', {}))).toEqual([]);
  });
});

describe('PF, ESI and the default shop', () => {
  const shops = [{ id: 's1', name: 'T. Nagar', isActive: true }, { id: 's2', name: 'Velachery', isActive: false }];

  it('say what is there', () => {
    expect([registrationText(true, '2024-04-01', 'TN1'), registrationText(false, null, null), registrationText(null, null, null)]).toEqual(['Registered since 1 Apr 2024, code TN1', 'Not registered', 'Nobody has said it yet']);
  });

  it('offer the shops in use and the one of now, and choose the only one', () => {
    expect([shopsToChoose(shops, { defaultShopId: null }).length, shopsToChoose(shops, { defaultShopId: 's2' }).length]).toEqual([1, 2]);
    expect([numbersStart(setup(), [{ value: 's1' }]).defaultShopId, numbersStart(setup(), [{ value: 's1' }, { value: 's2' }]).defaultShopId, numbersStart(setup({ defaultShopId: 's2' }), [{ value: 's1' }]).defaultShopId]).toEqual(['s1', '', 's2']);
  });

  it('need a code and a day with a registration', () => {
    const start = numbersStart(setup(), []);
    expect(numbersProblems(start)).toEqual({});
    expect(numbersProblems({ ...start, pfRegistered: 'yes', pfCode: ' ', esiRegistered: 'yes', esiCode: '51', esiSince: '2024-04-01' })).toEqual({ pfCode: 'Enter the code.', pfSince: 'Choose the day.' });
  });

  it('are all sent, without a code and a day where there is no registration', () => {
    const typed = { ...numbersStart(setup(), []), pfRegistered: 'yes' as const, pfCode: ' TN1 ', pfSince: '2024-04-01', esiRegistered: 'no' as const, esiCode: 'left over', esiSince: '2024-04-01' };
    expect(numbersRequest(typed)).toEqual({ method: 'PATCH', path: '/payroll/setup', body: { defaultShopId: null, pfRegistered: true, pfCode: 'TN1', pfSince: '2024-04-01', esiRegistered: false, esiCode: null, esiSince: null, version: 4 } });
    expect(numbersRequest(numbersStart(setup(), [])).body).toMatchObject({ pfRegistered: null, esiRegistered: null });
  });
});
