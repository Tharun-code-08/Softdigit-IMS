import { checkInvoiceAnswer } from './invoice-answer';

const offered = { customers: ['cu-1', 'cu-2'] };
const today = '2026-12-16';
const good = { customer: 'cu-1', total: '12,400', due_date: '31/12/2026', remarks: 'Net 15' };

describe('checkInvoiceAnswer', () => {
  it('reads a good answer: the customer, the total as a number, the due date as an ISO date', () => {
    expect(checkInvoiceAnswer(good, offered, today)).toEqual({ ok: true, value: { customerId: 'cu-1', total: 12400, dueDate: '2026-12-31', remarks: 'Net 15' } });
  });

  it('the due date and remarks are optional; a due date of today is fine', () => {
    expect(checkInvoiceAnswer({ customer: 'cu-2', total: '500' }, offered, today)).toEqual({ ok: true, value: { customerId: 'cu-2', total: 500, dueDate: null, remarks: '' } });
    expect(checkInvoiceAnswer({ ...good, due_date: '16/12/2026' }, offered, today)).toMatchObject({ ok: true, value: { dueDate: '2026-12-16' } });
  });

  it('a customer the form did not offer is refused, keeping everything else', () => {
    const out = checkInvoiceAnswer({ ...good, customer: 'someone-elses' }, offered, today);
    expect(out).toMatchObject({ ok: false, problems: ['Choose a customer from the list.'], prefill: { total: '12,400', dueDate: '31/12/2026', remarks: 'Net 15' } });
    expect(out.ok === false && out.prefill.customerId).toBeUndefined();
    expect(checkInvoiceAnswer({ ...good, customer: '' }, offered, today)).toMatchObject({ ok: false });
  });

  it.each(['', '0', '-5', 'abc', '1e9', '12.345678', '₹'])('the total %p is not an amount above zero', (total) => {
    expect(checkInvoiceAnswer({ ...good, total }, offered, today)).toMatchObject({ ok: false, problems: [expect.stringContaining('amount above zero')] });
  });

  it('the due date must be a real date, and not before today', () => {
    expect(checkInvoiceAnswer({ ...good, due_date: '31/02/2026' }, offered, today)).toMatchObject({ ok: false, problems: [expect.stringContaining('not a date')] });
    expect(checkInvoiceAnswer({ ...good, due_date: 'next week' }, offered, today)).toMatchObject({ ok: false, problems: [expect.stringContaining('not a date')] });
    expect(checkInvoiceAnswer({ ...good, due_date: '15/12/2026' }, offered, today)).toMatchObject({ ok: false, problems: ['The due date cannot be before today.'] });
  });

  it('says every problem at once, and bounds remarks', () => {
    const out = checkInvoiceAnswer({ customer: 'x', total: 'no', due_date: 'soon', remarks: 'r'.repeat(201) }, offered, today);
    expect(out.ok === false && out.problems).toHaveLength(4);
  });

  it('accepts the total as a number as well as text, and without an offer trusts nothing it cannot check later', () => {
    expect(checkInvoiceAnswer({ ...good, total: 450 }, offered, today)).toMatchObject({ ok: true, value: { total: 450 } });
    expect(checkInvoiceAnswer(good, null, today)).toMatchObject({ ok: true });
  });
});
