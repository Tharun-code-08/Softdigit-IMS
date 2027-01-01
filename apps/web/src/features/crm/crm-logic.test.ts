import { describe, expect, it } from 'vitest';
import { readListState, writeListState } from './filters';
import { historyOf } from './history';
import { newKey } from './setup/draft';
import { setup } from './test-kit';
import type { TimelineEntry } from './types';
import { agoText, dayText, followUpProblem, fromMoment, isOverdue, plannedFor, toMoment } from './when';

const now = new Date(2026, 11, 29, 11, 0);
const at = (month: number, day: number, hour = 9, minute = 0) => new Date(2026, month - 1, day, hour, minute).toISOString();

describe('when', () => {
  it('keeps a typed day and time as the moment in the time of this place', () => {
    const typed = { day: '2026-12-31', time: '16:00' };
    expect(toMoment(typed)).toBe(at(12, 31, 16));
    expect(fromMoment(at(12, 31, 16))).toEqual(typed);
    expect(toMoment({ day: '2026-12-31', time: '' })).toBeNull();
  });

  it('plans today for four, or the next hour once that is over', () => {
    expect(plannedFor('2026-12-29', now).time).toBe('16:00');
    expect(plannedFor('2026-12-29', new Date(2026, 11, 29, 16, 20)).time).toBe('17:00');
    expect(plannedFor('2026-12-29', new Date(2026, 11, 29, 23, 20)).time).toBe('23:59');
    expect(plannedFor('2026-12-30', now).time).toBe('10:00');
  });

  it('counts a follow-up as overdue when its day is over, not its hour', () => {
    expect(isOverdue(at(12, 29, 8), now)).toBe(false);
    expect(isOverdue(at(12, 28, 23, 59), now)).toBe(true);
    expect([dayText(at(12, 28), now), dayText(at(12, 29), now), dayText(at(12, 30), now), dayText(at(12, 5), now)]).toEqual(['Yesterday', 'Today', 'Tomorrow', '5 Dec']);
    expect(agoText(at(12, 29, 10, 50), now)).toBe('10 minutes ago');
  });

  it('refuses a follow-up in the past or without a time', () => {
    expect(followUpProblem({ day: '', time: '' }, now)).toBeNull();
    expect(followUpProblem({ day: '2026-12-29', time: '10:00' }, now)).toMatch(/still to come/);
    expect(followUpProblem({ day: '2026-12-29', time: '' }, now)).toMatch(/Choose a time/);
    expect(followUpProblem({ day: '2026-12-29', time: '12:00' }, now)).toBeNull();
  });
});

describe('the address of the list', () => {
  it('comes back the same, and an odd one is read as the plain list', () => {
    const state = { board: true, page: 3, filters: { quick: 'today' as const, q: 'chairs & tables', status: 'new', source: 'walk_in', ownerId: 'u', shopId: 'none', closed: true } };
    expect(readListState(new URLSearchParams(writeListState(state)))).toEqual(state);
    expect(readListState(new URLSearchParams('view=x&quick=y&page=-4'))).toMatchObject({ board: false, page: 1, filters: { quick: undefined } });
  });
});

describe('the history', () => {
  const event = (id: string, type: string, moment: string, more: object = {}): TimelineEntry => ({ kind: 'EVENT', id, type, at: moment, by: 'Priya S', fromStatusKey: null, toStatusKey: null, rule: null, undone: false, data: {}, ...more });

  it('names what was taken back, and offers it only where the program can still undo', () => {
    const items = historyOf([
      event('back', 'UNDO', at(12, 29, 10), { data: { what: 'label' } }),
      event('made', 'CHANGED', at(12, 29, 9), { data: { fields: 'labels' }, canUndo: true }),
    ], setup());
    expect(items.map((one) => [one.title, one.canUndo])).toEqual([['Label taken back', false], ['Details changed', true]]);
    const said = historyOf([
      event('label', 'CHANGED', at(12, 29, 8), { data: { fields: 'labels', label: 'VIP' } }),
      event('points', 'CHANGED', at(12, 29, 7), { data: { fields: 'points', points: -20 } }),
      event('ai', 'CHANGED', at(12, 29, 6), { data: { fields: 'budget', ai: true } }),
    ], setup());
    expect(said.map((one) => one.title)).toEqual(['Label added: VIP', 'Points -20', 'Filled in by the AI']);
  });

  it('says what happened to a quotation made without a deal', () => {
    const items = historyOf([
      event('told', 'QUOTATION', at(12, 29, 10), { data: { number: 'SQT-2', state: 'ACCEPTED' } }),
      event('made', 'QUOTATION', at(12, 29, 9), { data: { number: 'SQT-2' } }),
    ], setup());
    expect(items.map((one) => one.title)).toEqual(['The customer accepted quotation SQT-2', 'Quotation SQT-2']);
  });

  it('shows a status the program set on the call that caused it, and one set by hand on its own', () => {
    const items = historyOf([
      event('hand', 'STATUS', at(12, 29, 10), { toStatusKey: 'nurturing' }),
      event('rule', 'STATUS', at(12, 29, 9), { toStatusKey: 'contacted', rule: 'The person answered' }),
      { kind: 'ACTIVITY', id: 'call', type: 'CALL', at: at(12, 29, 9), by: 'Priya S', outcome: 'WANTS_PRICE', body: '20 chairs', dueAt: null, doneAt: null },
      event('given', 'OWNER', at(12, 28, 10), { rule: 'Rule 1', data: { to: 'Priya S' } }),
      event('made', 'CREATED', at(12, 28, 9), { toStatusKey: 'new', data: { source: 'Walk-in', need: 'Chairs' } }),
    ], setup());
    expect(items.map(({ title, text, statusKey }) => [title, text, statusKey])).toEqual([
      ['Status changed', '', 'nurturing'],
      ['Call answered', 'Wants a price. 20 chairs', 'contacted'],
      ['Given to Priya S', "By the shop's rule 1", null],
      ['Lead added', 'Walk-in: “Chairs”', null],
    ]);
  });

  it('shows each status on what caused it when a call and a change follow each other at once', () => {
    const second = (n: number) => new Date(2026, 11, 29, 9, 0, n).toISOString();
    const items = historyOf([
      event('qualified', 'STATUS', second(3), { toStatusKey: 'qualified', rule: 'All needed answers are filled in' }),
      event('changed', 'CHANGED', second(3), { data: { fields: 'budget' } }),
      event('contacted', 'STATUS', second(1), { toStatusKey: 'contacted', rule: 'The person answered' }),
      { kind: 'ACTIVITY', id: 'call', type: 'CALL', at: second(1), by: 'Priya S', outcome: 'WANTS_PRICE', body: null, dueAt: null, doneAt: null },
    ], setup());
    expect(items.map((one) => [one.title, one.statusKey])).toEqual([['Details changed', 'qualified'], ['Call answered', 'contacted']]);
  });

  it('tells the old and the new value, a person before, and a status before', () => {
    const changes = [{ field: 'budget', from: '50000', to: 80000 }, { field: 'neededBy', from: null, to: '2027-02-01' }, { field: 'visit', from: false, to: true }, { field: 'organisation', from: 'Old Traders', to: null }];
    const items = historyOf([
      event('a', 'CHANGED', at(12, 29, 10), { data: { fields: 'budget, neededBy, visit, organisation', changes } }),
      event('b', 'OWNER', at(12, 29, 9), { data: { to: 'Arun M', from: 'Priya S' } }),
      event('c', 'STATUS', at(12, 29, 8), { fromStatusKey: 'new', toStatusKey: 'nurturing' }),
    ], setup());
    expect(items.map((one) => one.text)).toEqual(['Budget: ₹50,000 → ₹80,000\nNeeded by: empty → 1 Feb 2027\nWants a visit: no → yes\nCompany: Old Traders → empty', 'Before: Priya S', 'Before: New']);
  });

  it('names changed fields in words, and survives an event it does not know', () => {
    const items = historyOf([event('a', 'CHANGED', at(12, 29), { data: { fields: 'budget, visit, organisationId' } }), event('b', 'SOMETHING_NEW', at(12, 28), { data: null })], setup());
    expect(items.map((one) => [one.title, one.text])).toEqual([['Details changed', 'budget, Wants a visit, company'], ['Changed', '']]);
  });
});

describe('keys of new entries', () => {
  const allowed = /^[a-z][a-z0-9_]{0,39}$/;
  it.each([['Trade fair 2027', 'trade_fair_2027'], ['2nd shop', 'nd_shop'], ['  ', 'field'], ['மரம்', 'field'], ['A very long name that goes on and on and on for ever', 'a_very_long_name_that_goes_on_an']])('%s', (name, key) => {
    expect(newKey(name, [], 'field')).toBe(key);
    expect(newKey(name, [key], 'field')).toMatch(allowed);
    expect(newKey(name, [key], 'field')).not.toBe(key);
  });
});
