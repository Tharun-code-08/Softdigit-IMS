import { describe, expect, it } from 'vitest';
import { clashesOf, hasChanges, onNewerRecord, restoredValues, typedOver, valuesOf, withTyped } from './form-values';

type Form = { name: string; shopId: string; days: string[]; version: number };
const record: Form = { name: 'Asha Rao', shopId: 's1', days: ['SUN'], version: 3 };

it('a form sends only what is another value than that of the record', () => {
  const typed = withTyped(record, {}, { name: 'Asha R', days: ['SUN'] });
  expect(typed).toEqual({ name: 'Asha R' });
  expect(hasChanges(typed)).toBe(true);
  expect(valuesOf(record, typed)).toEqual({ ...record, name: 'Asha R' });
});

it('a value that was typed back is no change any more', () => {
  const typed = withTyped(record, { name: 'Asha R', shopId: 's2' }, { name: 'Asha Rao' });
  expect(typed).toEqual({ shopId: 's2' });
  expect(hasChanges(withTyped(record, typed, { shopId: 's1' }))).toBe(false);
});

it('a list counts as another one when something in it is', () => {
  expect(withTyped(record, {}, { days: ['SUN', 'SAT'] })).toEqual({ days: ['SUN', 'SAT'] });
});

it('what is typed stays over the record that somebody else has changed, and the rest is as they have made it', () => {
  const newer: Form = { name: 'Asha R', shopId: 's9', days: [], version: 4 };
  const typed = onNewerRecord(newer, { name: 'Asha R', days: ['SAT'] });
  expect(typed).toEqual({ days: ['SAT'] });
  expect(valuesOf(newer, typed)).toEqual({ name: 'Asha R', shopId: 's9', days: ['SAT'], version: 4 });
});

it('a field can have a rule of its own for what is the same', () => {
  type Order = { lines: { id: string; quantity: number }[] };
  const order: Order = { lines: [{ id: 'a', quantity: 2 }] };
  const same = { lines: (one: Order['lines'], other: Order['lines']) => one.length === other.length && one.every((line, index) => line.quantity === other[index].quantity) };
  expect(withTyped(order, {}, { lines: [{ id: 'b', quantity: 2 }] }, same)).toEqual({});
  expect(withTyped(order, {}, { lines: [{ id: 'a', quantity: 3 }] }, same)).toEqual({ lines: [{ id: 'a', quantity: 3 }] });
  expect(onNewerRecord({ lines: [{ id: 'c', quantity: 3 }] }, { lines: [{ id: 'a', quantity: 3 }] }, same)).toEqual({});
});

it('says which typed fields somebody else has changed too', () => {
  const newer: Form = { name: 'Asha Rani', shopId: 's9', days: ['SAT'], version: 4 };
  // The name became another one, the days are what was typed, and the shop was not typed over.
  expect(clashesOf(record, newer, { name: 'Asha R', days: ['SAT'] })).toEqual(['name']);
  expect(clashesOf(record, { ...record, version: 4 }, { name: 'Asha R' })).toEqual([]);
});

describe('a field that holds several values', () => {
  type Card = { own: Record<string, string> };
  const own = (typed: Card['own'], began: Card['own'], now: Card['own']) => ({ ...now, ...Object.fromEntries(Object.entries(typed).filter(([key, value]) => value !== began[key])) });
  const sorted = { own: (one: Card['own'], other: Card['own']) => JSON.stringify(Object.entries(one).sort()) === JSON.stringify(Object.entries(other).sort()) };
  const began: Card = { own: { route: 'East', tier: 'Gold' } };
  const typed: Partial<Card> = { own: { route: 'West', tier: 'Gold' } };

  it('keeps what somebody else has changed beside it', () => {
    const now: Card = { own: { route: 'East', tier: 'Silver' } };
    expect(typedOver(typed, began, now, { own })).toEqual({ own: { route: 'West', tier: 'Silver' } });
    expect(typedOver(typed, began, now)).toEqual(typed);
    expect(clashesOf(began, now, typed, sorted, { own })).toEqual([]);
    // Without the rule the whole field is one.
    expect(clashesOf(began, now, typed, sorted)).toEqual(['own']);
  });

  it('is a clash when both have changed the same value, also once it lies over the newer record', () => {
    const now: Card = { own: { route: 'North', tier: 'Silver' } };
    expect(clashesOf(began, now, typed, sorted, { own })).toEqual(['own']);
    expect(clashesOf(began, now, typedOver(typed, began, now, { own }), sorted, { own })).toEqual(['own']);
    expect(clashesOf(began, { own: { route: 'West', tier: 'Silver' } }, typed, sorted, { own })).toEqual([]);
  });
});

describe('a form that was kept', () => {
  const start = { shopId: '', customer: null as { id: string } | null, lines: [] as string[], remarks: '' };

  it('comes back as it was', () => {
    const kept = { shopId: 's1', customer: { id: 'c1' }, lines: ['a'], remarks: 'Call first' };
    expect(restoredValues(start, kept)).toEqual(kept);
  });

  it('by an older version has what was not there as in an empty form, and nothing that is not known any more', () => {
    expect(restoredValues(start, { shopId: 's1', lines: ['a'], unconfirmed: true, key: 'k' })).toEqual({ shopId: 's1', customer: null, lines: ['a'], remarks: '' });
  });

  it('never has a value of another kind, or the form could not be drawn', () => {
    expect(restoredValues(start, { shopId: 5, lines: 'a', remarks: null, customer: null })).toEqual(start);
    for (const kept of [null, undefined, 'x', ['a']]) expect(restoredValues(start, kept)).toEqual(start);
    // What was chosen can be taken out again.
    expect(restoredValues({ ...start, customer: { id: 'c1' } }, { customer: null, lines: null })).toEqual(start);
  });
});
