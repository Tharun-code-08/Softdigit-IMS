import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { bankAnswer, noticeAnswer, NOTHING_SIGNED, otherVersionText, PAPER_BANK, paperBody, paperFormOf, paperProblems, versionLabel, type NoticePerson, type NoticeVersion } from './notice-answer';

const today = '2026-12-24';
const person = (patch: Partial<NoticePerson> = {}): NoticePerson => ({ employeeId: 'e1', name: 'Asha Rao', answer: null, version: null, at: null, how: null, bank: null, hasAccount: true, ...patch });
const versions: NoticeVersion[] = [{ id: 'n3', version: 3, from: '2027-01-01' }, { id: 'n2', version: 2, from: '2026-06-01' }, { id: 'n1', version: 1, from: '2026-01-01' }];

describe('the answer of a person', () => {
  it('names the version, the day and how it came', () => {
    expect(noticeAnswer(person())).toEqual({ status: 'not-read', text: 'No version so far', next: null });
    expect(noticeAnswer(person({ answer: 'READ', version: 2, at: '2026-12-21', how: 'PAPER' }))).toEqual({ status: 'read', text: 'Version 2, Mon 21 Dec 2026, on paper', next: null });
    expect(noticeAnswer(person({ answer: 'NOT_AGREED', version: 2, at: '2026-12-21', how: 'APP' }))).toMatchObject({ status: 'not-agreed', text: 'Version 2, Mon 21 Dec 2026, in the app', next: 'Talk to this person, then mark their days yourself.' });
  });

  it('about the bank account says what to do after a no, while there is an account', () => {
    expect([bankAnswer(person()).status, bankAnswer(person({ bank: 'YES' })).status]).toEqual(['bank-open', 'bank-yes']);
    expect([bankAnswer(person({ bank: 'NO' })).next, bankAnswer(person({ bank: 'NO', hasAccount: false })).next]).toEqual(['Empty the account, or get a new yes on paper.', null]);
  });
});

describe('signed on paper', () => {
  const form = paperFormOf(versions, today);

  it('begins with the version and the day of today', () => {
    expect(form).toEqual({ noticeId: 'n2', signedOn: today, notice: true, bank: 'NONE' });
    // Only one that is still to come.
    expect(paperFormOf(versions.slice(0, 1), today).noticeId).toBe('n3');
    expect(versionLabel(versions[1])).toBe('Version 2, from Mon 1 Jun 2026');
  });

  it('needs the day on the paper, and something that was signed', () => {
    expect(paperProblems(form, today)).toEqual({});
    expect(paperProblems({ ...form, signedOn: '' }, today)).toEqual({ signedOn: 'Choose the day on the paper.' });
    expect(paperProblems({ ...form, signedOn: '2026-12-25', notice: false }, today)).toEqual({ signedOn: 'Choose today or an earlier day.', notice: NOTHING_SIGNED });
    expect(paperProblems({ ...form, notice: false, bank: 'NO' }, today)).toEqual({});
  });

  it('sends nothing about the bank account when the paper says nothing of it', () => {
    expect(paperBody('e1', form)).toEqual({ employeeId: 'e1', noticeId: 'n2', notice: true, bank: null, signedOn: today });
    expect(paperBody('e1', { ...form, bank: 'YES' }).bank).toBe('YES');
  });

  it('says that the version of today still has to be read', () => {
    expect(otherVersionText(versions, 'n2', today)).toBeNull();
    expect(otherVersionText(versions, 'n3', today)).toContain('It counts from Fri 1 Jan 2027 on.');
    expect(otherVersionText(versions, 'n1', today)).toContain('This is an older version.');
  });
});

it('has the words of the website', () => {
  const website = ['NoticeAnswers.tsx', 'NoticeDialogs.tsx'].map((file) => readFileSync(path.resolve(__dirname, '../../../../web/src/features/hr/notice', file), 'utf8')).join('\n');
  const said = [
    ...PAPER_BANK.map(({ label }) => label), NOTHING_SIGNED, 'No version so far', noticeAnswer(person({ answer: 'NOT_AGREED' })).next, bankAnswer(person({ bank: 'NO' })).next, 'Choose the day on the paper.', 'Choose today or an earlier day.',
    'Until then the person still has to read the version of today.', 'It is recorded, but the person still has to read the version of today.',
  ];
  expect(said.filter((words) => !words || !website.includes(words))).toEqual([]);
});
