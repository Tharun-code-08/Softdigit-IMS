import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { answeredText, answerToDo, BANK_CHOICES, bankToDo, NOTICE_SHOWN, NOTICE_WORDS, notInForceText, notReady, paperProblems } from './notice-text';
import { NOTICE_STATES } from './notice-types';

/** The website's files are read as text: they use its own `@/` names, which lead elsewhere here. */
const website = (file: string) => readFileSync(path.resolve(__dirname, '../../../../web/src', file), 'utf8').replace(/\r/g, '');

const empty = { text: '', textTamil: null, bankText: '', bankTextTamil: null, contactName: '', contactReach: '' };
const { PUBLISH, TAKE_BACK, PAPER, off, noVersion, nobody } = NOTICE_WORDS;
const signedOn = (day: string) => paperProblems({ noticeId: 'n1', signedOn: day, notice: true, bank: 'NONE' }, '2026-12-23').signedOn;
/** A heading and its text stand apart on the website. */
const apart = (text: string) => [text.slice(0, text.indexOf('. ')), text.slice(text.indexOf('. ') + 2)];

describe('the privacy notice has the words of the website', () => {
  it.each<[string, (string | null)[]]>([
    ['notice-text.ts', [...Object.values(notReady(empty)), ...Object.values(notReady({ ...empty, textTamil: 'x' })), ...Object.values(notReady({ ...empty, bankTextTamil: 'x' })), ...NOTICE_SHOWN.map(({ label }) => label)]],
    ['PrivacyNoticePage.tsx', [NOTICE_WORDS.about, NOTICE_WORDS.readOnly, NOTICE_WORDS.first, NOTICE_WORDS.next, ...Object.values(off), ...Object.values(noVersion), notInForceText({ coming: null })]],
    ['NoticeDialogs.tsx', [PUBLISH.subtitle, PUBLISH.hint, PUBLISH.label, PUBLISH.done, ...[PUBLISH.everybody, PUBLISH.bankAgain, PUBLISH.bankStays].flatMap(apart), ...Object.values(TAKE_BACK), ...Object.values(PAPER), signedOn(''), signedOn('2026-12-24'), ...BANK_CHOICES.map(({ label }) => label)]],
    ['NoticeEditor.tsx', [NOTICE_WORDS.editor, NOTICE_WORDS.bank]],
    ['NoticePeople.tsx', Object.values(nobody)],
    ['NoticePreview.tsx', [NOTICE_WORDS.bankAnswer]],
    ['NoticeAnswers.tsx', [answeredText({ version: null, at: null, how: null }), answerToDo({ answer: 'NOT_AGREED' }), bankToDo({ bank: 'NO' })]],
  ])('%s', (file, words) => {
    const text = website(`features/hr/notice/${file}`);
    expect(words.filter((word) => word === null || !text.includes(word))).toEqual([]);
  });

  it('and its answers to filter by', () => {
    expect(website('hooks/use-hr-notice.ts')).toContain(`NoticePeopleFilter = ${NOTICE_STATES.map((state) => `'${state}'`).join(' | ')}`);
    expect(NOTICE_SHOWN.map(({ value }) => value)).toEqual(['', ...NOTICE_STATES]);
  });
});
