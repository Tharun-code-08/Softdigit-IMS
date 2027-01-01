import { Prisma } from '@prisma/client';
import { shownChanges } from '../access/hidden-fields';
import { changesOf } from './changes';

describe('what the history says of a change', () => {
  it('names the old and the new value, and only of what differs', () => {
    expect(changesOf({ need: 'chairs', budget: new Prisma.Decimal('50000.00'), neededBy: null, city: 'Chennai' }, { need: '20 chairs', budget: 50000, neededBy: new Date('2027-02-01'), city: null })).toEqual([
      { field: 'need', from: 'chairs', to: '20 chairs' }, { field: 'neededBy', from: null, to: '2027-02-01' }, { field: 'city', from: 'Chennai', to: null },
    ]);
  });

  it('writes an id as the name it has now, and cuts a long text', () => {
    const names = new Map([['a', { name: 'Arun' }], ['b', { name: 'Divya' }]]);
    expect(changesOf({ helper: 'a', note: 'x'.repeat(500) }, { helper: 'b', note: null }, names)).toEqual([{ field: 'helper', from: 'Arun', to: 'Divya' }, { field: 'note', from: `${'x'.repeat(199)}…`, to: null }]);
  });

  it('tells nothing of a hidden field, not even that it changed', () => {
    const data = { fields: 'need, budget', changes: [{ field: 'need', from: null, to: 'x' }, { field: 'budget', from: 1, to: 2 }] };
    expect(shownChanges(data, new Set(['budget']))).toEqual({ fields: 'need', changes: [{ field: 'need', from: null, to: 'x' }] });
    expect(shownChanges(data, new Set())).toBe(data);
  });
});
