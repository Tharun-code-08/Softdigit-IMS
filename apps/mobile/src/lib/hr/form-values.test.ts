import { expect, it } from 'vitest';
import { hasChanges, onNewerRecord, valuesOf, withTyped } from './form-values';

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
