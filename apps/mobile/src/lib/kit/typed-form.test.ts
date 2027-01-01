import { describe, expect, it } from 'vitest';
import { valuesOf } from './form-values';
import { bringBack, fillIn, fillOver, goOnWith, markForm, startForm, typeIn } from './typed-form';

type Order = { shopId: string; customer: string; lines: { quantity: string }[] };
const empty: Order = { shopId: '', customer: '', lines: [] };

describe('a form while it is filled in', () => {
  it('knows what the person has typed, and forgets it when it is typed back', () => {
    const one = typeIn(startForm(empty), { customer: 'c1' });
    expect([one.typed, valuesOf(one.record, one.typed)]).toEqual([{ customer: 'c1' }, { ...empty, customer: 'c1' }]);
    expect(typeIn(one, { customer: '' }).typed).toEqual({});
  });

  it('does not take for typed what it filled in by itself', () => {
    const one = fillIn(startForm(empty), { shopId: 's1' });
    expect([one.typed, one.record.shopId]).toEqual([{}, 's1']);
  });

  it('keeps what is typed when it fills in the same field', () => {
    const one = fillIn(typeIn(startForm(empty), { shopId: 's2' }), { shopId: 's1' });
    expect(valuesOf(one.record, one.typed).shopId).toBe('s2');
  });

  it('takes the place of what is typed where nothing else is possible', () => {
    const one = fillOver(typeIn(startForm(empty), { shopId: 'closed', customer: 'c1' }), { shopId: 's1' });
    expect([valuesOf(one.record, one.typed).shopId, one.typed]).toEqual(['s1', { customer: 'c1' }]);
  });

  it('goes on over a newer record', () => {
    const one = goOnWith(typeIn(startForm(empty), { customer: 'c1', shopId: 's2' }), { ...empty, shopId: 's2', lines: [{ quantity: '4' }] });
    expect(one.typed).toEqual({ customer: 'c1' });
    expect(valuesOf(one.record, one.typed)).toEqual({ shopId: 's2', customer: 'c1', lines: [{ quantity: '4' }] });
  });

  it('comes back with a draft, and with nothing else that was typed', () => {
    expect(bringBack(typeIn(startForm(empty), { shopId: 's2' }), { ...empty, customer: 'c1' }).typed).toEqual({ customer: 'c1' });
  });
});

describe('marks', () => {
  const marked = markForm(typeIn(startForm(empty), { lines: [{ quantity: '1' }, { quantity: '2' }] }), { customer: 'Choose', 'lines.0.quantity': 'Too many', 'lines.1.quantity': 'None' });

  it('are shown each time there are some', () => {
    expect([marked.looks, markForm(marked, { customer: 'Choose' }).looks, markForm(marked, {}).looks]).toEqual([1, 2, 1]);
  });

  it('go with what is typed in their place', () => {
    expect(typeIn(marked, { lines: [{ quantity: '1' }, { quantity: '5' }] }).marks).toEqual({ customer: 'Choose', 'lines.0.quantity': 'Too many' });
    expect(fillIn(marked, { customer: 'c1' }).marks).toEqual({ 'lines.0.quantity': 'Too many', 'lines.1.quantity': 'None' });
  });
});
