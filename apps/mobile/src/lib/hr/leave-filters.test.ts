import { expect, it } from 'vitest';
import { shownText } from './leave-filters';

it('says which leave is shown, also while the names are not there yet', () => {
  const known = { types: [{ id: 'casual', name: 'Casual leave' }], shops: [{ id: 's1', name: 'Main shop' }] };
  expect([shownText({}, known), shownText({ typeId: 'casual', shopId: 's1' }, known), shownText({ shopId: 'none' }, known), shownText({ typeId: 'casual', shopId: 's1' }, {})]).toEqual(['All types, all shops', 'Casual leave, Main shop', 'All types, people without a shop', 'One type, one shop']);
});
