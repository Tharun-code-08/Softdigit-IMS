import { expect, it } from 'vitest';
import { EWAY_LIST, lapsingRoute, lapsingText, toLapsing, type Lapsing } from './eway-lapsing';

const lapsing = (soon: number, over: number, bills: Lapsing['bills'] = []): Lapsing => ({ soon, over, bills });

it('says how many end soon and how many are over, and nothing when there are none', () => {
  expect([[0, 0], [1, 0], [2, 0], [0, 1], [0, 3], [2, 1], [1, 4]].map(([soon, over]) => lapsingText(lapsing(soon, over)))).toEqual([
    null, '1 e-way bill ends within a day', '2 e-way bills end within a day', '1 e-way bill is over', '3 e-way bills are over', '2 e-way bills end within a day, and 1 is over', '1 e-way bill ends within a day, and 4 are over',
  ]);
});

it('reads what the server counts, also where e-way bills are switched off', () => {
  const bill = (id: string) => ({ id, shopId: 'main', validUpto: null });
  expect(toLapsing({ ewayBills: { expiringIn24h: 1, lapsed: 1, expiring: [bill('a')], lapsedList: [bill('b')] } })).toEqual(lapsing(1, 1, [bill('a'), bill('b')]));
  expect([toLapsing({ ewayBills: null }), toLapsing({})]).toEqual([lapsing(0, 0), lapsing(0, 0)]);
});

it('opens the only one by itself, and several in the list that shows them', () => {
  const [a, b] = [{ id: 'a', shopId: 'main' }, { id: 'b', shopId: 'town' }];
  expect(lapsingRoute(lapsing(1, 0, [a]), 'town')).toBe('/eway-bills/a?shop=main');
  expect(lapsingRoute(lapsing(1, 1, [a, b]), null)).toBe(EWAY_LIST);
  expect(lapsingRoute(lapsing(1, 1, [a, b]), 'town')).toBe(EWAY_LIST);
  // None of them would be in the list.
  expect(lapsingRoute(lapsing(1, 1, [a, b]), 'third')).toBe('/eway-bills/a?shop=main');
  // An older server does not say whose it is, and the server looks for one in the shop that it is asked for.
  expect(lapsingRoute(lapsing(1, 0, [{ id: 'a' }]), null)).toBe(EWAY_LIST);
});
