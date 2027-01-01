import { describe, expect, it, vi } from 'vitest';
import { restoredValues } from '@/lib/kit/form-values';
import { heldForm } from '@/lib/kit/kept-form';
import { emptyQuote, isEmptyQuote, quoteCore, quoteExtras, quoteProblems, repriceWords, sendRepriced, wishText, type QuoteForm } from './quote-form';
import { addProductLine } from './sale-lines';

const TODAY = '2027-01-02';
const ravi = { id: 'c1', customerName: 'Ravi Stores', customerCode: 'C-1', shopId: 'town', shopName: 'Town shop' };
const lines = addProductLine([], { id: 'p1', productCode: 'RICE', description: 'Rice', uom: 'KG', sellingPrice: 50 });
const filled = (more: Partial<QuoteForm> = {}): QuoteForm => ({ ...emptyQuote('town', TODAY), customer: ravi, lines, ...more });

describe('a new quote', () => {
  it('is previewed without what changes no total, and saved with it', () => {
    expect(quoteCore(filled({ validUntil: '2027-01-31', remarks: 'x' }))).toEqual({ customerId: 'c1', quoteDate: TODAY, items: [{ productId: 'p1', quantity: 1, unitPrice: 50, uom: 'KG' }] });
    expect([quoteExtras(filled({ validUntil: '2027-01-31', remarks: ' Call first ' })), quoteExtras(filled())]).toEqual([{ validUntil: '2027-01-31', remarks: 'Call first' }, {}]);
  });

  it('marks everything that is missing at once', () => {
    expect(quoteProblems(emptyQuote('', ''), true)).toEqual({ customer: 'Choose the customer', quoteDate: 'Choose a date', lines: 'Add at least one product' });
    for (const more of [{ customer: null }, { lines: [] }, { quoteDate: '' }]) expect(quoteCore(filled(more))).toBeNull();
  });

  it('is worth keeping once something is in it', () => {
    expect([emptyQuote('town', TODAY), filled({ lines: [] }), { ...emptyQuote('town', TODAY), remarks: 'x' }, { ...emptyQuote('town', TODAY), validUntil: TODAY }].map(isEmptyQuote)).toEqual([true, false, false, false]);
  });

  it('comes back from a draft and an unfinished save of the page before', () => {
    const shown = { shopId: 'town', customer: ravi, quoteDate: '2027-01-01', validUntil: '2027-01-31', lines };
    expect(restoredValues(emptyQuote('main', TODAY), { ...shown, key: 'm-1', unconfirmed: false })).toEqual({ ...shown, remarks: '' });
    const request = { customerId: 'c1' };
    expect(restoredValues(emptyQuote('main', TODAY), heldForm({ request, shown }).shown)).toEqual({ ...shown, remarks: '' });
  });
});

it('says what the customer wants to pay', () => {
  const money = (value: number) => `₹${value}`;
  expect(wishText({ status: 'USER_REQUESTED', customerRequestedTotal: 9000 }, money)).toBe('The customer asked for ₹9000.');
  expect(wishText({ status: 'USER_REQUESTED', customerRequestedTotal: null }, money)).toBe('The customer asked for another price.');
  expect(wishText({ status: 'SENT', customerRequestedTotal: 9000 }, money)).toBeNull();
});

describe('sending a quote whose new price is saved', () => {
  const fails = (error: unknown) => async () => { throw error; };
  const noAnswer = { isAxiosError: true, message: 'Network Error' };
  const refused = { response: { status: 400, data: { error: { message: 'Customer has no email address.' } } } };
  const asked = async () => ({ status: 'USER_REQUESTED' });

  it('says what carried it', async () => {
    const read = vi.fn(asked);
    const end = await sendRepriced({ send: async () => ({ emailDelivery: { to: 'a@b.in' } }), read });
    expect([repriceWords(end, 'email'), read.mock.calls.length]).toEqual(['Quote emailed to a@b.in', 0]);
  });

  it('never says that it was sent when it was not', async () => {
    const end = await sendRepriced({ send: fails(refused), read: asked });
    expect([end.end, repriceWords(end, 'email')]).toEqual(['not-sent', 'The new price is saved, but not sent. Customer has no email address. Send it from the quote.']);
    expect(await sendRepriced({ send: fails(noAnswer), read: asked })).toEqual({ end: 'unknown' });
    expect(await sendRepriced({ send: fails(noAnswer), read: fails(noAnswer) })).toEqual({ end: 'unknown' });
  });

  it('takes it from the quote when the answer got lost, or when somebody else was faster', async () => {
    for (const error of [noAnswer, refused]) expect(await sendRepriced({ send: fails(error), read: async () => ({ status: 'SENT' }) })).toEqual({ end: 'sent', reply: null });
  });
});
