import { describe, expect, it } from 'vitest';
import type { HrRequest } from './answer-request';
import { publishRequest, saveDraftRequest, signedOnPaperRequest, takeBackNoticeRequest } from './notice-requests';
import {
  answeredText, answerStatus, answerToDo, bankStatus, bankTextChanged, bankToDo, beforePublishing, blocksOf, contactText, editorStart, formOfNotice, isTamilField, languagesText, lastFirstDay, MOST_CHARACTERS,
  noticeProblems, noticeText, notInForceText, NOTICE_WORDS, notReady, openPlaces, otherVersionText, paperAnswer, paperProblems, paperStart, partsOf, publishedText, versionsOf, versionStatus,
} from './notice-text';
import type { NoticeDraft, NoticeState, PublishedNotice } from './notice-types';

const text = { text: '# Why\nTo pay you.', textTamil: null, bankText: 'Only for the salary.', bankTextTamil: null, contactName: 'Asha Rao', contactReach: '+91 90000 00161' };
const first: PublishedNotice = { ...text, id: 'n1', version: 1, bankVersion: 1, from: '2026-09-01', publishedBy: 'Asha Rao', publishedAt: '2026-08-28T10:40:00.000Z' };
const current: PublishedNotice = { ...first, id: 'n2', version: 2, from: '2026-12-01', publishedAt: '2026-11-26T20:15:00.000Z' };
const coming: PublishedNotice = { ...first, id: 'n3', version: 3, from: '2027-01-04' };
const draft: NoticeDraft = { ...text, version: 7 };
const state = (patch: Partial<NoticeState> = {}): NoticeState => ({ draft: null, current, coming: null, earlier: [first], ...patch });
const TODAY = '2026-12-23';

describe('the text', () => {
  it('has headings, paragraphs and places that are still open', () => {
    expect(blocksOf('# Why\nTo pay you.\nAnd to plan.\n\nNothing else.')).toEqual([
      { heading: true, text: 'Why' }, { heading: false, text: 'To pay you.\nAnd to plan.' }, { heading: false, text: 'Nothing else.' },
    ]);
    expect(openPlaces('Ask [[name]] or [[name]].', null, 'By [[')).toEqual(['name', 'an empty place']);
    expect(partsOf('Ask [[name]] first')).toEqual([{ text: 'Ask ', isOpen: false }, { text: '[[name]]', isOpen: true }, { text: ' first', isOpen: false }]);
  });

  it('cannot be published unfinished, and says what is missing', () => {
    expect(notReady(text)).toEqual({});
    expect(notReady({ ...text, contactName: '[[name for complaints]]' })).toEqual({ contactName: 'Fill in: name for complaints.' });
    expect(Object.keys(notReady({ text: ' ', textTamil: null, bankText: '', bankTextTamil: null, contactName: '', contactReach: '' }))).toEqual(['text', 'bankText', 'contactName', 'contactReach']);
    expect([notReady({ ...text, textTamil: 'அ' }), notReady({ ...text, bankTextTamil: 'அ' })].map((found) => Object.keys(found))).toEqual([['bankTextTamil'], ['textTamil']]);
  });

  it('can wait only once', () => {
    expect(beforePublishing(state())).toEqual([]);
    expect(beforePublishing(state({ draft }))).toEqual([]);
    expect(beforePublishing(state({ draft, coming }))).toEqual(['Version 3 is coming on Mon 4 Jan 2027. Only one can wait, so take it back or let it start first.']);
    expect(beforePublishing(state({ draft: { ...draft, text: '' } }))).toEqual(['Write the notice.']);
  });

  it('asks for the yes about the account again only when that part is another one', () => {
    expect([bankTextChanged(draft, current), bankTextChanged({ ...draft, text: 'New', bankText: ' Only for the salary. ' }, current), bankTextChanged({ ...draft, bankText: 'Another use.' }, current), bankTextChanged(draft, null)]).toEqual([false, false, true, true]);
  });
});

describe('the draft', () => {
  it('starts with the newest version, and is saved against the one that was opened', () => {
    expect(editorStart(state({ draft, coming }))).toEqual({ start: draft, version: 7 });
    expect(editorStart(state({ coming }))).toEqual({ start: coming, version: null });
    expect(editorStart({ draft: null, current: null, coming: null, earlier: [] })).toEqual({ start: null, version: null });
    expect(formOfNotice(null)).toEqual({ text: '', textTamil: '', bankText: '', bankTextTamil: '', contactName: '', contactReach: '' });
  });

  it('goes back as it is, and with nothing in place of an empty text in Tamil', () => {
    expect(noticeText(formOfNotice(draft))).toEqual(text);
    expect(noticeText({ ...formOfNotice(draft), textTamil: ' ', contactName: ' Asha ' })).toEqual({ ...text, contactName: 'Asha' });
  });

  it('can be saved unfinished, only not when it is too long', () => {
    expect(noticeProblems(formOfNotice(null))).toEqual({});
    expect(noticeProblems({ ...formOfNotice(draft), textTamil: 'a'.repeat(MOST_CHARACTERS + 1) })).toEqual({ textTamil: 'Use at most 20,000 characters.' });
    expect(['text', 'textTamil', 'bankTextTamil', 'contactName'].map(isTamilField)).toEqual([false, true, true, false]);
  });
});

describe('the versions', () => {
  it('stand newest first, each with how it stands', () => {
    const all = state({ coming });
    expect(versionsOf(all).map((one) => [one.version, versionStatus(one, all)])).toEqual([[3, 'upcoming'], [2, 'current'], [1, 'ended']]);
    expect(versionsOf({ draft, current: null, coming: null, earlier: [] })).toEqual([]);
  });

  it('say when they were published by the clocks of the company, and in which languages', () => {
    // 26 November 20:15 in UTC is the next day in India.
    expect([publishedText(current), publishedText({ ...current, publishedBy: null })]).toEqual(['27 Nov 2026, Asha Rao', '27 Nov 2026']);
    expect([languagesText(current), languagesText({ ...current, textTamil: 'அ' })]).toEqual(['English', 'English, Tamil']);
    expect([notInForceText({ coming }), notInForceText({ coming: null })]).toEqual(['Version 3 starts on Mon 4 Jan 2027.', 'Publish one before people check in with the phone app.']);
    expect(lastFirstDay(TODAY)).toBe('2027-12-23');
  });

  it('name who can be asked', () => {
    expect([contactText(text), contactText({ contactName: '', contactReach: '' })]).toEqual(['For questions and complaints: Asha Rao, +91 90000 00161', 'For questions and complaints: nobody is named yet']);
  });
});

describe('what people answered', () => {
  it('is the answer to the version in force, beside the last one they gave', () => {
    expect([answerStatus({ answer: null }), answerStatus({ answer: 'READ' }), answerStatus({ answer: 'NOT_AGREED' })]).toEqual(['not-read', 'read', 'not-agreed']);
    expect([bankStatus({ bank: null }), bankStatus({ bank: 'YES' }), bankStatus({ bank: 'NO' })]).toEqual(['bank-open', 'bank-yes', 'bank-no']);
    expect([answeredText({ version: 2, at: '2026-12-02', how: 'PAPER' }), answeredText({ version: 1, at: '2026-09-01', how: 'APP' }), answeredText({ version: null, at: null, how: null })]).toEqual(['Version 2, Wed 2 Dec 2026, on paper', 'Version 1, Tue 1 Sep 2026, in the app', 'No version so far']);
  });

  it('asks HR for something after a no, and not to empty an account that is empty', () => {
    expect([answerToDo({ answer: 'READ' }), bankToDo({ bank: 'YES' }), bankToDo({ bank: 'NO', hasAccount: false })]).toEqual([null, null, null]);
    expect(answerToDo({ answer: 'NOT_AGREED' })).toMatch(/^Talk to this person/);
    expect([bankToDo({ bank: 'NO' }), bankToDo({ bank: 'NO', hasAccount: true })]).toEqual(Array(2).fill('Empty the account, or get a new yes on paper.'));
  });
});

describe('a paper', () => {
  const versions = versionsOf(state({ coming }));
  it('starts with the version in force, not with the coming one', () => {
    expect(paperStart(versions, TODAY)).toEqual({ noticeId: 'n2', signedOn: TODAY, notice: true, bank: 'NONE' });
    expect(paperStart([coming], TODAY).noticeId).toBe('n3');
  });

  it('about another version says what that means', () => {
    expect(otherVersionText(versions, 'n2', TODAY)).toBeNull();
    expect(otherVersionText(versions, 'n3', TODAY)).toMatch(/^This version has not started\. It counts from Mon 4 Jan 2027 on\./);
    expect(otherVersionText(versions, 'n1', TODAY)).toMatch(/^This is an older version\./);
  });

  it('has to say something, and was not signed tomorrow', () => {
    const form = { ...paperStart(versions, TODAY), notice: false };
    expect([paperProblems(form, TODAY), paperProblems({ ...form, bank: 'NO' }, TODAY), paperProblems({ ...form, notice: true }, TODAY)]).toEqual([{ notice: NOTICE_WORDS.PAPER.nothing }, {}, {}]);
    expect(paperProblems({ ...form, notice: true, signedOn: '' }, TODAY)).toEqual({ signedOn: 'Choose the day on the paper.' });
    expect(paperProblems({ ...form, signedOn: '2026-12-24' }, TODAY)).toEqual({ signedOn: 'Choose today or an earlier day.', notice: NOTICE_WORDS.PAPER.nothing });
    expect(paperAnswer('e1', { ...form, bank: 'YES' })).toEqual({ employeeId: 'e1', noticeId: 'n2', notice: false, bank: 'YES', signedOn: TODAY });
    expect(paperAnswer('e1', paperStart(versions, TODAY)).bank).toBeNull();
  });
});

it('what goes over the line has the version that was opened', () => {
  const sent = ({ method, path, body }: HrRequest) => [`${method ?? 'POST'} ${path}`, body ?? null];
  expect(sent(saveDraftRequest(text, null))).toEqual(['PUT /hr-notice/draft', { ...text, version: null }]);
  expect(sent(publishRequest({ from: TODAY, version: 7 }))).toEqual(['POST /hr-notice/publish', { from: TODAY, version: 7 }]);
  expect(sent(takeBackNoticeRequest('n3'))).toEqual(['POST /hr-notice/n3/take-back', null]);
  expect(sent(signedOnPaperRequest(paperAnswer('e1', paperStart([current], TODAY))))).toEqual(['POST /hr-notice/paper', { employeeId: 'e1', noticeId: 'n2', notice: true, bank: null, signedOn: TODAY }]);
});
