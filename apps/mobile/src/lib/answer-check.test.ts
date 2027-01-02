import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { amount, amounts, list, moment, one, text, z } from '@/contracts/shape';
import { supplierBillOne } from '@/contracts/supplier-bill';
import { answerOf, checked, forgetTold } from './answer-check';
import { safeError, scrubEvent } from './crash-scrub';
import { setErrorReporter } from './error-reporting';

const bill = one('bill.one', 'GET', '/bills/:id', z.object({ id: text, buyer: z.nullable(z.object({ name: text })), total: amount, remarks: z.nullable(text), items: z.array(z.object({ gstRate: amount })) }));
const good = { id: 'b1', buyer: { name: 'Ravi Kumar' }, total: '4500.50', remarks: null, items: [{ gstRate: 18 }, { gstRate: '5' }] };

const told: unknown[] = [];
const words = () => told.map((error) => (error as Error).message);
beforeEach(() => {
  forgetTold();
  told.length = 0;
  setErrorReporter((_report, error) => void told.push(error));
});
afterEach(() => setErrorReporter(null));

describe('an answer that is another one', () => {
  it('is told once for each field, without the number of the line', () => {
    const renamed = { ...good, items: [{ taxRate: 18 }, { taxRate: 5 }] };
    checked(bill, { success: true, data: renamed });
    checked(bill, { success: true, data: { ...renamed, total: 'about 4500' } });
    expect(words()).toEqual(['bill.one: items.gstRate expected amount, got missing', 'bill.one: total expected amount, got text']);
  });

  it('is handed on as it is, also one that is no answer at all', () => {
    const body = { data: { ...good, total: undefined, more: 1 } };
    expect(answerOf(bill, body)).toBe(body.data);
    for (const nothing of [undefined, null, '', '<html>', 7, []]) expect(() => checked(bill, nothing)).not.toThrow();
    const cannotBeRead = { get data(): unknown { throw new Error('Ravi Kumar'); } };
    expect(() => checked(bill, cannotBeRead)).not.toThrow();
  });

  it('says nothing about a good one, whatever else stands in it', () => {
    checked(bill, { data: { ...good, buyer: null, newField: { any: 'thing' } } });
    expect(told).toEqual([]);
  });

  it('says nothing about a field that the company has hidden, and does when it holds something else', () => {
    const { remarks: _hidden, ...without } = good;
    checked(bill, { data: without });
    expect(told).toEqual([]);
    checked(bill, { data: { ...good, remarks: 12 } });
    expect(words()).toEqual(['bill.one: remarks expected text, got number']);
  });

  it('is told ten times in one run at most', () => {
    const wide = one('wide.one', 'GET', '/wide', z.object(Object.fromEntries([...'abcdefghijklmnop'].map((name) => [name, text]))));
    checked(wide, { data: {} });
    checked(bill, { data: {} });
    expect(told).toHaveLength(10);
  });
});

describe('a list', () => {
  const rows = (items: unknown[], meta: object = { hasMore: false, nextCursor: null }) => ({ success: true, data: items, meta });
  const bills = list('bill.list', '/bills', z.object({ id: text, total: amount }));

  it('is looked at by its first row, and by what says that there is more', () => {
    checked(bills, rows([{ id: 'b1', total: 1 }, { id: 'b2' }]));
    checked(bills, rows([]));
    expect(told).toEqual([]);
    checked(bills, rows([{ id: 'b1' }], { more: true }));
    expect(words()).toEqual(['bill.list: rows.total expected amount, got missing', 'bill.list: paging.hasMore expected boolean, got missing', 'bill.list: paging.nextCursor expected text, got missing']);
  });
});

describe('a report', () => {
  /** As it leaves the phone: through both looks of lib/crash-scrub. */
  const sent = () => told.map((error) => {
    const { name, message } = safeError(error);
    return scrubEvent({ exception: { values: [{ type: name, value: message }] } }).exception.values[0].value;
  });

  it('says which field it is about, also one with a long name', () => {
    checked(supplierBillOne, { data: {} });
    expect(sent()).toContain('supplierBill.one: billNumber expected text, got missing');
    expect(sent()).toContain('supplierBill.one: supplierInvoiceNumber expected text, got missing');
  });

  it('never holds what stood in the answer, nor the names that a company or a person has given', () => {
    const shift = list('shift.list', '/shifts', z.object({ buyer: z.object({ name: text }), total: amount, day: moment, paid: amounts, stock: amounts }), 'whole');
    checked(shift, { data: [{ buyer: { name: 98400 }, total: 'Ravi Kumar 98400 12345', day: 'Ravi', paid: { Ravi: 'Kumar', CASH: 10 }, stock: { Anna: null } }] });
    expect(sent()).toEqual([
      'shift.list: rows.buyer.name expected text, got number',
      'shift.list: rows.total expected amount, got text',
      'shift.list: rows.day expected date, got text',
      'shift.list: rows.paid expected amounts, got object',
      'shift.list: rows.stock expected amounts, got object',
    ]);
    for (const secret of ['Ravi', 'Kumar', 'Anna', 'CASH', '98400', '12345']) expect(JSON.stringify(words())).not.toContain(secret);
  });
});
