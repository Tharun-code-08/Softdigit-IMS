import { expect, it } from 'vitest';
import { confirmFaceRequest, FACE_STATES, faceAgainRequest, notTheFirstText } from './face-text';
import { statusWord } from './status-words';

it('has a word for every way somebody can stand with it', () => {
  expect(Object.values(FACE_STATES).map(({ status }) => statusWord(status))).toEqual(['Not registered yet', 'Refused', 'To confirm', 'Registered', 'To register again']);
});

it('confirms, or takes away, the picture that was looked at', () => {
  expect(confirmFaceRequest('e1', 'f1')).toEqual({ path: '/attendance/faces/e1/confirm', body: { id: 'f1' }, isOne: true });
  expect(faceAgainRequest('e1', 'f1', 'Not them')).toEqual({ path: '/attendance/faces/e1/again', body: { id: 'f1', reason: 'Not them' }, isOne: true });
});

it('warns when a picture took the place of another one', () => {
  expect(notTheFirstText('1 Dec 2026, 09:00')).toBe('HR confirmed an earlier one on 1 Dec 2026, 09:00, which is gone. Look closely whether this is the same person.');
});
