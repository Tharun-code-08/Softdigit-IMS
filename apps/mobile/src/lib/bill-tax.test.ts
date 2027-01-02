import { expect, it } from 'vitest';
import { taxRows } from './bill-tax';

it('the tax of a bill is shown by its kinds, those that are on it', () => {
  expect(taxRows({ taxAmount: 90, cgst: 45, sgst: 45, igst: 0, cess: 0 })).toEqual([{ label: 'CGST', amount: 45 }, { label: 'SGST', amount: 45 }]);
  expect(taxRows({ taxAmount: 30.3, igst: 18.1, cess: 12.2 })).toEqual([{ label: 'IGST', amount: 18.1 }, { label: 'Cess', amount: 12.2 }]);
});

it('a bill without them keeps its tax as a whole, and so does one that they do not add up for', () => {
  expect(taxRows({ taxAmount: 90, cgst: 0, sgst: 0, igst: 0, cess: 0 })).toEqual([{ label: 'Tax', amount: 90 }]);
  expect(taxRows({ taxAmount: 90, cgst: 40, sgst: 40 })).toEqual([{ label: 'Tax', amount: 90 }]);
  expect(taxRows({ taxAmount: 90 })).toEqual([{ label: 'Tax', amount: 90 }]);
});

it('a bill without tax has no line for it', () => expect([taxRows({}), taxRows({ taxAmount: 0, cgst: 0 })]).toEqual([[], []]));
