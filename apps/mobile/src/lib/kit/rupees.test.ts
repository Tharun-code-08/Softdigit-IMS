import { expect, it } from 'vitest';
import { money, rupees } from './rupees';

it('an amount never has half a decimal', () => {
  expect([money('6400.00'), money('6400.5'), money(null), money('')]).toEqual(['6,400', '6,400.50', '—', '—']);
  expect([rupees('410000'), rupees('-4295.00'), rupees(0), rupees(undefined)]).toEqual(['₹4,10,000', '-₹4,295', '₹0', '—']);
});
