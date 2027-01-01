import { describe, expect, it } from 'vitest';
import { HR_APPROVAL_KINDS } from './approval-counts';
import { forOwnerWords, kindsOf, tabsOf } from './approval-kinds';

const ALWAYS = ['CORRECTION', 'CHECK_IN', 'CHECK_OUT', 'DAY', 'NEW_PHONE', 'NOTICE'];
const ALL = { leave: true, permission: true, closesMonths: true, extra: true };

describe('the kinds of a company', () => {
  it('has those of the parts that are switched on, in the order of the page', () => {
    expect(kindsOf(ALL)).toEqual(HR_APPROVAL_KINDS);
    expect(kindsOf({ leave: false, permission: false, closesMonths: false, extra: false })).toEqual(ALWAYS);
    expect(kindsOf({ leave: true })).toEqual(['CORRECTION', 'CHECK_IN', 'CHECK_OUT', 'DAY', 'LEAVE', 'NEW_PHONE', 'NOTICE']);
  });

  it('keeps the kind of a link until it is known that the company does not have it', () => {
    expect(kindsOf({}, 'LEAVE')).toContain('LEAVE');
    expect(kindsOf({ leave: false }, 'LEAVE')).not.toContain('LEAVE');
    expect(kindsOf({}, 'SOMETHING')).toEqual(ALWAYS);
  });

  it('has only what managers answer, and what this page decides', () => {
    expect(kindsOf(ALL, undefined, 'MANAGERS')).toEqual(['CORRECTION', 'LEAVE', 'PERMISSION']);
    expect(kindsOf({ ...ALL, permission: false }, undefined, 'MANAGERS')).toEqual(['CORRECTION', 'LEAVE']);
    const decided = kindsOf(ALL, undefined, 'DECIDED');
    expect([decided.length, decided.includes('NOTICE'), decided.includes('AFTER_LOCK')]).toEqual([HR_APPROVAL_KINDS.length - 2, false, false]);
  });
});

describe('the lists of the page', () => {
  it('has one for managers only with leave', () => {
    expect(tabsOf(true, undefined)).toEqual({ tabs: ['WAITING', 'MANAGERS', 'DECIDED'], tab: 'WAITING' });
    expect(tabsOf(false, 'managers')).toEqual({ tabs: ['WAITING', 'DECIDED'], tab: 'WAITING' });
  });

  it('opens the one of the address, also while it is not known whether the company has it', () => {
    expect([tabsOf(true, 'managers').tab, tabsOf(undefined, 'managers').tab, tabsOf(false, 'decided').tab, tabsOf(true, 'toString').tab]).toEqual(['MANAGERS', 'MANAGERS', 'DECIDED', 'WAITING']);
    expect(tabsOf(undefined, undefined).tabs).toEqual(['WAITING', 'DECIDED']);
  });
});

it('says how many only the Owner can decide', () => {
  expect(forOwnerWords(0, true)).toBeNull();
  expect(forOwnerWords(3, true)).toEqual({ text: 'For you alone: 3', button: 'Show them' });
  expect(forOwnerWords(1, false)).toEqual({ text: '1 of these waits for the Owner.', button: 'Show it' });
  expect(forOwnerWords(2, false)?.text).toBe('2 of these wait for the Owner.');
});
