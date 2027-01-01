import { expect, it } from 'vitest';
import { inShop } from './in-shop';

it('always names a shop, or the request client would put in the one that the person works in', () => {
  expect([inShop('town'), inShop(null), inShop('')]).toEqual([{ 'X-Shop-Id': 'town' }, { 'X-Shop-Id': 'none' }, { 'X-Shop-Id': 'none' }]);
});
