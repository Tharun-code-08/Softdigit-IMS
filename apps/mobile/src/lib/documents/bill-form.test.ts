import { describe, expect, it } from 'vitest';
import type { CompanyField, CompanyRules } from '@/lib/company-fields';
import { restoredValues } from '@/lib/kit/form-values';
import { heldForm } from '@/lib/kit/kept-form';
import { anew, asksOnEveryBill, billBody, billCore, billExtras, billProblems, emptyBill, extrasProblems, isEmptyBill, noExtras, withBuyer, type BillForm } from './bill-form';
import { addProductLine, freeLine } from './sale-lines';
import { fieldLabel, isAsked, isShown } from './standard-fields';

const TODAY = '2027-01-02';
const ravi = { id: 'c1', customerName: 'Ravi Stores', customerCode: 'C-1', shopId: 'town', shopName: 'Town shop' };
const lines = addProductLine([], { id: 'p1', productCode: 'RICE', description: 'Rice', uom: 'KG', sellingPrice: 50 });
const filled = (more: Partial<BillForm> = {}): BillForm => ({ ...emptyBill('town', TODAY), customer: ravi, lines, ...more });
const walkIn = (more: Partial<BillForm> = {}) => filled({ customer: null, isWalkIn: true, walkInName: 'Meena', ...more });

describe('a new bill', () => {
  const items = [{ productId: 'p1', quantity: 1, uom: 'KG' }];

  it('is previewed with what its totals and its due date hang on', () => {
    expect(billCore(filled({ remarks: 'x', dueDate: '2027-02-01', own: { grade: 'A' } }))).toEqual({ shopId: 'town', customerId: 'c1', invoiceDate: TODAY, items });
    expect(billCore(filled({ terms: { id: 't1', name: 'Net 30' }, overLimit: 'Over' }))).toMatchObject({ paymentTermsTemplateId: 't1', overrideCreditLimit: true });
  });

  it('is saved with its notes and its due date', () => {
    const form = filled({ remarks: ' Call first ', dueDate: '2027-02-01' });
    expect(billBody(billCore(form)!, form)).toEqual({ shopId: 'town', customerId: 'c1', invoiceDate: TODAY, items, remarks: 'Call first', dueDate: '2027-02-01' });
  });

  it('marks everything that is missing at once, and a due date before the bill', () => {
    expect(billProblems(emptyBill('', TODAY))).toEqual({ shopId: 'Choose the shop', customer: 'Choose the customer', lines: 'Add at least one line' });
    expect(billProblems(filled({ dueDate: '2027-01-01', lines: [freeLine('f')] }))).toEqual({ dueDate: 'Not before the invoice date', 'lines.0.description': 'Say what it is for', 'lines.0.unitPrice': 'Enter the price' });
    expect(billProblems(filled({ dueDate: TODAY }))).toEqual({});
  });

  it('is worth keeping once something is in it', () => {
    const empty = emptyBill('town', TODAY);
    expect([empty, { ...empty, remarks: 'x' }, { ...empty, own: { grade: 'A' } }, { ...empty, isWalkIn: true }, filled()].map(isEmptyBill)).toEqual([true, false, false, false, false]);
  });

  it('comes back from a draft and an unfinished save of the page before', () => {
    const shown = { shopId: 'town', customer: ravi, invoiceDate: '2027-01-01', lines };
    const back = { ...emptyBill('main', TODAY), ...shown };
    expect(restoredValues(emptyBill('main', TODAY), { ...shown, key: 'm-1', unconfirmed: false })).toEqual(back);
    expect(restoredValues(emptyBill('main', TODAY), heldForm({ request: {}, shown }).shown)).toEqual(back);
  });
});

describe('a bill to a walk-in customer', () => {
  it('asks for the totals under one name, and is saved with the buyer’s', () => {
    const core = billCore(walkIn());
    expect(core).toEqual(billCore(walkIn({ walkInName: 'Me', walkInPhone: '98' })));
    expect(core).not.toHaveProperty('customerId');
    expect(billBody(core!, walkIn({ walkInPhone: ' 98765 43210 ' }))).toMatchObject({ walkIn: true, walkInName: 'Meena', walkInPhone: '98765 43210' });
    expect(billBody(core!, walkIn())).not.toHaveProperty('walkInPhone');
  });

  it('needs a name, and a mobile number only as one', () => {
    expect(billProblems(walkIn({ walkInName: ' ' }))).toEqual({ walkInName: 'Enter the customer’s name' });
    expect(Object.keys(billProblems(walkIn({ walkInPhone: '12' })))).toEqual(['walkInPhone']);
    expect(billProblems(walkIn())).toEqual({});
  });

  it('is what the shop’s own record for them stands for', () => {
    const record = { id: 'w', customerName: 'Walk-in', customerCode: 'WALK-IN', shopId: 'town' };
    expect(withBuyer(record, true)).toMatchObject({ customer: null, isWalkIn: true, shopId: 'town' });
    expect(withBuyer(record, false)).toMatchObject({ customer: record, isWalkIn: false });
    expect(withBuyer(ravi, true)).toMatchObject({ customer: ravi, isWalkIn: false, shopId: 'town' });
  });
});

it('a "yes" to the credit limit does not count for another amount', () => {
  expect({ ...filled({ overLimit: 'Over' }), ...anew({ lines: [] }) }).toMatchObject({ lines: [], overLimit: '' });
  expect(withBuyer(ravi, true)).toMatchObject({ overLimit: '' });
});

describe('a bill of an order', () => {
  const grade: CompanyField = { fieldKey: 'grade', label: 'Grade', fieldType: 'text', required: true, sortOrder: 0, writable: true };
  const rules = (more: { mandatory?: string[]; hidden?: string[]; own?: CompanyField[] } = {}): CompanyRules => ({ own: more.own ?? [], mandatory: new Set(more.mandatory), hidden: new Set(more.hidden) });

  it('takes one tap, unless the company asks for something that nobody has answered', () => {
    expect([rules(), rules({ own: [{ ...grade, required: false }] }), rules({ own: [{ ...grade, defaultValue: 'A' }] }), rules({ own: [{ ...grade, writable: false }] }), rules({ mandatory: ['dueDate'], hidden: ['dueDate'] })].map(asksOnEveryBill)).toEqual([false, false, false, false, false]);
    expect([rules({ own: [grade] }), rules({ mandatory: ['dueDate'] }), rules({ mandatory: ['remarks'] })].map(asksOnEveryBill)).toEqual([true, true, true]);
  });

  it('is due no day before it is made', () => {
    expect([extrasProblems({ ...noExtras(), dueDate: '2027-01-01' }, TODAY), extrasProblems(noExtras(), TODAY)]).toEqual([{ dueDate: 'Not before the invoice date' }, {}]);
    expect(billExtras(noExtras())).toEqual({});
  });

  it('marks what the company asks for, and leaves out what it has hidden', () => {
    const asked = rules({ mandatory: ['dueDate', 'remarks'], hidden: ['remarks'] });
    expect([fieldLabel(asked, 'dueDate'), isAsked(asked, 'remarks'), isShown(asked, 'remarks'), fieldLabel(rules(), 'dueDate')]).toEqual(['Due date *', false, false, 'Due date']);
  });
});
