import { expect, it } from 'vitest';
import { describeError, NotSentError } from '@/lib/errors';
import { lostAs, notHandedOn, PAY_FILE_WORDS } from './pay-file-text';

const FAILED = 'The file was not made';
const said = (error: unknown) => describeError(error, FAILED).message;

it('a file that had come is never said not to be made', () => {
  // What lib/hr/share-file throws when the phone could not write or share it: an error without words.
  const nameless = said(new Error(''));
  expect(nameless).toBe(FAILED);
  expect(notHandedOn(nameless, FAILED)).toBe('The file was made and is written into the change history. This phone could not share or save it.');
  expect(notHandedOn(said(new NotSentError('This phone cannot share files.')), FAILED)).toBe('The file was made and is written into the change history. This phone cannot share files.');
});

it('a file without an answer may have been made, and one that was refused or never asked for was not', () => {
  const lost = (error: unknown) => said(lostAs(PAY_FILE_WORDS.lost)(error));
  const answered = (status: number, message: string) => ({ response: { status, data: { error: { code: 'X', message } } } });
  expect([lost({ isAxiosError: true, request: {}, message: 'Network Error' }), lost(answered(500, 'Internal server error')), lost(answered(504, 'Gateway timeout'))]).toEqual(Array(3).fill(PAY_FILE_WORDS.lost));
  expect([lost(answered(409, 'Nobody has to go into this file any more.')), lost(new NotSentError('No signal'))]).toEqual(['Nobody has to go into this file any more.', 'No signal']);
});
