import { readFileSync } from 'node:fs';
import path from 'node:path';
import { expect, it } from 'vitest';
import { COVERS_WORDS } from './cover-list';
import { OWED_STEPS, OWED_WORDS } from './owed-steps';
import { HOW } from './owed-text';

/** The website's files are read as text: they use its own `@/` names, which lead elsewhere here. */
const website = (file: string) => readFileSync(path.resolve(__dirname, '../../../../web/src/features/hr', file), 'utf8').replace(/\r/g, '');
// The website has an empty list of months in its place.
const { noMonth: _noMonth, ...words } = OWED_WORDS;
const { canChange, ...ofCovers } = COVERS_WORDS;

const FILES: [string, string[]][] = [
  ['payroll/owed/AdvancesPage.tsx', [words.about, words.nobody, words.nothingHere, words.noneYet, words.give, words.gone]],
  ['payroll/owed/OwedDrawer.tsx', [
    words.gone, words.before, words.ownerOnly, words.noMoves, words.moves, words.noRun, words.collect, words.leaverRun, words.whatFits, ...Object.values(OWED_STEPS),
    'Still open', 'Open at the start of the new payroll', 'Taken by payroll', 'Given up', 'Planned a month', 'Next planned cut', 'Skipped', 'entered by ', 'Number: ', 'Taken back by ',
  ]],
  ['payroll/owed/OwedDialogs.tsx', [
    words.whoReads, words.writeWhy, words.chooseDay, words.cutHelp, words.sameCut, words.skipHelp, words.planDone, words.paidOn, words.number, words.writeNumber, words.onlyOnceThere, words.neverGiven, words.staysInBooks, words.lastTry, words.meanwhile,
    words.mistakeDone, words.givenUpDone, words.takenBackDone, OWED_STEPS.CUT, OWED_STEPS.SKIP, OWED_STEPS.PAID_BACK, 'Entered by mistake?', 'Give up the rest?', 'Close it', 'Give it up', 'Take it back?', 'Skipped before: ', '. That cannot change any more.',
    ' will not be asked for any more.', ' is open again then. The entry stays in the list, with your reason.', ' is still open.', ' recorded as paid back',
  ]],
  ['payroll/owed/GiveAdvanceDialog.tsx', [words.choosePerson, words.chooseMonth, words.chooseDay, words.writeWhy, words.givenOnHelp, words.cutHelp, words.firstCut, words.whoReads, words.payYourself, 'Advance written down for ', ' of other advances is still open.', 'Planned: ', ' are possible.']],
  ['payroll/owed/OwedAccount.tsx', [words.inBooks]],
  ['payroll/owed/owed-text.ts', [
    ...Object.values(HOW), ', which is not approved yet', ' of this is cut by ', ' not approved yet.', 'Was it entered by mistake, or is all of it paid back?', 'Is all of it paid back?', ' back to draft first.',
  ]],
  // What is a tab of the person there is a page here.
  ['salary/CoversPage.tsx', [canChange.replace('the page Salary', 'the tab Salary'), ...Object.values(ofCovers), 'Nothing to decide', 'Not decided yet', 'please decide', 'Accept the proposals for ', 'Not saved for ', 'Accepted for ', 'From which month', 'To decide', 'Everybody', 'A full month', ' counts', 'Nobody works here from ']],
];

it.each(FILES)('advances, and PF, ESI and tax of everybody have the words of the website: %s', (file, said) => {
  const text = website(file);
  expect(said.filter((word) => !text.includes(word))).toEqual([]);
});

it('every sentence about what is owed is held to one of its files', () => {
  const held = new Set(FILES.flatMap(([, said]) => said));
  expect(Object.values(words).filter((word) => !held.has(word))).toEqual([]);
});
