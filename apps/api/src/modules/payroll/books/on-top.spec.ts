import { Prisma } from '@prisma/client';
import { booked } from './books.testing';
import { onTopOf } from './on-top';

const D = (amount: number) => new Prisma.Decimal(amount);
const row = { pension: D(1_499), pfEmployer: D(661), insurance: D(90), esiEmployer: D(585) };
const missed = (paidBy: 'COMPANY' | 'EMPLOYEE') => booked('PF_MISSED', 0, null, { of: 'PF_MISSED', month: '2026-12', wages: '18000.00', employee: '2160.00', pension: '1499.00', employer: '661.00', insurance: '90.00', paidBy, consent: null });
const read = (...args: Parameters<typeof onTopOf>) => { const { pf, esi, welfareFund } = onTopOf(...args); return [pf, esi, welfareFund].map((amount) => amount.toFixed(2)); };

it('is PF, pension and insurance together, and ESI', () => {
  expect(read([row], [booked('BASIC', 18_000)])).toEqual(['2250.00', '585.00', '0.00']);
  expect(read([row, { ...row, esiEmployer: null }], [])).toEqual(['4500.00', '585.00', '0.00']);
  expect(read([], [])).toEqual(['0.00', '0.00', '0.00']);
});

it('has PF of an earlier month, with the share of the employee only when the company pays it', () => {
  expect(read([row], [missed('COMPANY')])[0]).toBe('6660.00');
  expect(read([row], [missed('EMPLOYEE')])[0]).toBe('4500.00');
});
