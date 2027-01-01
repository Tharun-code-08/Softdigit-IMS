import { describe, expect, it } from 'vitest';
import { lead } from './fixtures';
import { amountOf, checkHint, checkOf, emptyLead, isLeadTyped, knownPerson, leadBody, leadProblems } from './lead-form';
import type { CheckAnswer } from './types';
import { NOT_PLANNED, toMoment } from './when';

const NOW = new Date(2027, 0, 2, 10);
const typed = (more = {}) => ({ ...emptyLead(NOT_PLANNED), name: 'Ravi', sourceKey: 'walk_in', ...more });
const answer = (more: Partial<CheckAnswer> = {}): CheckAnswer => ({ valid: true, leads: [], colleague: false, knownElsewhere: false, ...more });

describe('adding a lead', () => {
  it('needs a name, a source and a shop, and nothing else', () => {
    expect(leadProblems(emptyLead(NOT_PLANNED), { shopId: '', mayBeWithoutShop: false })).toEqual({ name: 'Type the name', sourceKey: 'Choose where they came from', shop: 'Choose a shop' });
    expect(leadProblems(typed(), { shopId: 's1', mayBeWithoutShop: false })).toEqual({});
    expect(leadProblems(typed(), { shopId: '', mayBeWithoutShop: true })).toEqual({});
    expect(leadProblems(typed({ budget: 'a lot', email: 'ravi@', followUp: { day: '2027-01-02', time: '09:00' } }), { shopId: 's1', mayBeWithoutShop: false, now: NOW })).toEqual({
      budget: 'Type the budget as a number', email: 'Check the email address', followUp: 'Choose a time that is still to come',
    });
  });

  it('sends what was typed and leaves out the rest', () => {
    const followUp = { day: '2027-01-03', time: '10:00' };
    expect(JSON.parse(JSON.stringify(leadBody(typed({ name: ' Ravi ', phone: ' 98000 00001 ', budget: '₹ 1,20,000', agreed: [true, false, true], followUp }), 's1')))).toEqual({
      name: 'Ravi', phone: '98000 00001', budget: 120000, sourceKey: 'walk_in', shopId: 's1', owner: 'me', followUpAt: toMoment(followUp),
      agreed: [{ channel: 'PHONE', purpose: 'ENQUIRY' }, { channel: 'WHATSAPP', purpose: 'PROMOTION' }],
    });
    // Somebody from whom the budget is hidden is refused when it is named at all.
    expect(JSON.parse(JSON.stringify(leadBody(typed(), '')))).toEqual({ name: 'Ravi', sourceKey: 'walk_in', shopId: null, owner: 'rule', agreed: [] });
    expect([amountOf(''), amountOf('1200.50'), amountOf('12k')]).toEqual([undefined, 1200.5, null]);
  });

  it('can be left without a question while there is only what the form has suggested', () => {
    const start = emptyLead({ day: '2027-01-03', time: '10:00' });
    expect(isLeadTyped({ ...start, agreed: [...start.agreed], followUp: { ...start.followUp } }, start)).toBe(false);
    for (const more of [{ phone: '98' }, { need: 'Chairs' }, { sourceKey: 'walk_in' }, { agreed: [true, false, false] }, { followUp: NOT_PLANNED }]) expect(isLeadTyped({ ...start, ...more }, start)).toBe(true);
    // Typed and taken out again.
    expect(isLeadTyped({ ...start, name: '' }, start)).toBe(false);
  });

  it('asks about a number only once it can be one', () => {
    expect(checkOf({ phone: '98000', email: '' })).toBeNull();
    expect(checkOf({ phone: '98000 00001', email: 'ravi' })).toEqual({ phone: '98000 00001' });
    expect(checkOf({ phone: '', email: 'ravi@example.com' })).toEqual({ email: 'ravi@example.com' });
  });

  it('says who the number belongs to, as far as this person may know', () => {
    expect(knownPerson(answer())).toEqual([]);
    expect(knownPerson(answer({ leads: [lead()] }))[0]).toMatchObject({ title: 'Ravi already has an open lead', text: '20 chairs. Owner: Priya', lead: { id: 'l1' } });
    expect(knownPerson(answer({ colleague: true, knownElsewhere: true })).map((one) => one.title)).toEqual(['A colleague already works with this person', 'Already known in the company']);
  });

  it('can be saved when the check does not work', () => {
    const hint = (more: object) => checkHint({ asked: true, checking: false, failed: false, answer: undefined, ...more });
    expect([hint({ asked: false }), hint({ checking: true }), hint({ answer: answer() }), hint({ answer: answer({ valid: false }) })].map((one) => one.split(/[.…,]/)[0])).toEqual(['Checked while you type', 'Checking', 'Not known yet', 'This is not a mobile number']);
    expect(hint({ failed: true })).toBe('Could not check this number now. You can still save.');
  });
});
