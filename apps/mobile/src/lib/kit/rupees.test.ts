import { expect, it } from 'vitest';
import { exactRupees, money, rupees, shortRupees } from './rupees';

it('an amount never has half a decimal', () => {
  expect([money('6400.00'), money('6400.5'), money(null), money('')]).toEqual(['6,400', '6,400.50', '—', '—']);
  expect([rupees('410000'), rupees('-4295.00'), rupees(0), rupees(undefined)]).toEqual(['₹4,10,000', '-₹4,295', '₹0', '—']);
});

it('on a bill an amount always has its paise, and nothing is ₹0.00', () => {
  expect([exactRupees('410000'), exactRupees(-4295.5), exactRupees(0), exactRupees(null), exactRupees(''), exactRupees('none')]).toEqual(['₹4,10,000.00', '-₹4,295.50', '₹0.00', '₹0.00', '₹0.00', '₹0.00']);
});

it('on a narrow tile it is short', () => {
  expect([0, 850.4, 5200, 120_000, 34_000_000, 1_23_45_678].map(shortRupees)).toEqual(['₹0', '₹850', '₹5.2K', '₹1.2 L', '₹3.4 Cr', '₹1.2 Cr']);
  expect([shortRupees('-120000'), shortRupees(null), shortRupees('')]).toEqual(['-₹1.2 L', '—', '—']);
  // Rounded, each of them is the next size.
  expect([999.6, 99_960, 9_999_000].map(shortRupees)).toEqual(['₹1K', '₹1 L', '₹1 Cr']);
});
