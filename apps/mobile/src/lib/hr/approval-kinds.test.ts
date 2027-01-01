import { describe, expect, it } from 'vitest';
import { HR_APPROVAL_KINDS } from './approval-counts';
import { forOwnerWords, kindsOf } from './approval-kinds';

const ALWAYS = ['CORRECTION', 'CHECK_IN', 'CHECK_OUT', 'DAY', 'NEW_PHONE', 'NOTICE'];

describe('the kinds of a company', () => {
  it('has those of the parts that are switched on, in the order of the page', () => {
    expect(kindsOf({ leave: true, permission: true, closesMonths: true, extra: true })).toEqual(HR_APPROVAL_KINDS);
    expect(kindsOf({ leave: false, permission: false, closesMonths: false, extra: false })).toEqual(ALWAYS);
    expect(kindsOf({ leave: true })).toEqual(['CORRECTION', 'CHECK_IN', 'CHECK_OUT', 'DAY', 'LEAVE', 'NEW_PHONE', 'NOTICE']);
  });

  it('keeps the kind of a link until it is known that the company does not have it', () => {
    expect(kindsOf({}, 'LEAVE')).toContain('LEAVE');
    expect(kindsOf({ leave: false }, 'LEAVE')).not.toContain('LEAVE');
    expect(kindsOf({}, 'SOMETHING')).toEqual(ALWAYS);
  });
});

it('says how many only the Owner can decide', () => {
  expect(forOwnerWords(0, true)).toBeNull();
  expect(forOwnerWords(3, true)).toEqual({ text: 'For you alone: 3', button: 'Show them' });
  expect(forOwnerWords(1, false)).toEqual({ text: '1 of these waits for the Owner.', button: 'Show it' });
  expect(forOwnerWords(2, false)?.text).toBe('2 of these wait for the Owner.');
});
