import { describe, expect, it } from 'vitest';
import { allowedShops, checkInProblems, NO_HOME_SHOP, otherRulesText, ruleText, setCheckInRequest, shopChoices, startCheckIn, takeBackCheckInRequest, type PersonCheckInRule, type PersonCheckInRules } from './check-in-text';

const main = { id: 's1', name: 'Main shop' };
const town = { id: 's2', name: 'Town shop' };
const rule = (patch: Partial<PersonCheckInRule> = {}): PersonCheckInRule => ({ id: 'r1', way: 'PHONE', shops: [main, town], outside: true, from: '2026-12-01', reason: 'Field staff', ...patch });
const rules = (patch: Partial<PersonCheckInRules> = {}): PersonCheckInRules => ({ now: rule(), coming: [], earlier: [], under18: false, birthDateKnown: true, homeShop: main, ...patch });
const marked = rule({ id: 'r2', way: 'HR_MARKS', shops: [], outside: false, from: '2027-01-04' });

describe('the way of checking in', () => {
  it('names the other shops, not the home shop, which is always allowed', () => {
    expect(ruleText(rule(), main)).toBe('By phone, also at Town shop, also outside the shop');
    expect(ruleText(rule({ shops: [], outside: false }), main)).toBe('By phone');
    expect(ruleText(marked, main)).toBe('HR marks the days');
    expect(allowedShops(rules())).toBe('Main shop (home shop, always allowed), Town shop');
    expect(allowedShops(rules({ now: null }))).toBe('Main shop (home shop, always allowed)');
  });

  it('is anywhere for somebody without a home shop', () => expect(allowedShops(rules({ homeShop: null }))).toBe(NO_HOME_SHOP));
});

describe('the window', () => {
  it('starts with what holds now, from today on', () => {
    expect(startCheckIn(rules(), '2026-12-23')).toEqual({ way: 'PHONE', shopIds: ['s2'], outside: true, from: '2026-12-23', reason: '' });
    expect(startCheckIn(rules({ now: null }), '2026-12-23')).toEqual({ way: 'PHONE', shopIds: [], outside: false, from: '2026-12-23', reason: '' });
  });

  it('asks for a day and a reason', () => {
    const form = startCheckIn(rules(), '2026-12-23');
    expect(checkInProblems({ ...form, from: '', reason: ' ' })).toEqual({ from: 'Choose the first day.', reason: 'Write why.' });
    expect(checkInProblems({ ...form, reason: 'Moved' })).toEqual({});
  });

  it('offers every other shop, also a closed one that the rule still names', () => {
    expect(shopChoices([main, { id: 's3', name: 'Beach shop' }], rules())).toEqual([{ id: 's3', name: 'Beach shop' }, town]);
    expect(shopChoices([main, town], rules())).toEqual([town]);
  });

  it('sends shops only for somebody who checks in by phone', () => {
    const form = { ...startCheckIn(rules(), '2026-12-23'), reason: ' Moved ' };
    expect(setCheckInRequest('e1', form)).toEqual({ path: '/check-in-rules/e1', isOne: true, body: { way: 'PHONE', shopIds: ['s2'], outside: true, from: '2026-12-23', reason: 'Moved' } });
    expect(setCheckInRequest('e1', { ...form, way: 'NOT_NEEDED' }).body).toMatchObject({ way: 'NOT_NEEDED', shopIds: [], outside: false });
    expect(takeBackCheckInRequest('e1', 'r2')).toEqual({ method: 'DELETE', path: '/check-in-rules/e1/r2', isOne: true });
  });

  it('says what becomes of the other lines', () => {
    const all = rules({ now: rule({ shops: [], outside: false }), coming: [marked], earlier: [rule({ id: 'r0', way: 'NOT_NEEDED', from: '2026-11-10' })] });
    expect(otherRulesText(all, '2026-12-23')).toBe('Already set: from 4 Jan 2027 “HR marks the days”. That stays.');
    expect(otherRulesText(all, '2027-01-04')).toBe('This replaces the change already set for 4 Jan 2027: “HR marks the days”.');
    expect(otherRulesText(all, '2026-11-15')).toBe('From 1 Dec 2026 “By phone” stays. To replace it, choose that day. Already set: from 4 Jan 2027 “HR marks the days”. That stays.');
    expect(otherRulesText(all, '2026-11-10')).toMatch(/^This replaces the line of 10 Nov 2026: “No check-in needed”\. From 1 Dec 2026/);
    expect(otherRulesText(rules(), '2026-12-23')).toBe('');
  });
});
