import { parseSalesRequest } from './sales-request';

describe('parseSalesRequest', () => {
  it.each([
    ['invoice SO 42', '42'],
    ['Invoice sales order 42', '42'],
    ['create invoice for SO-00042', '00042'],
    ['please make an invoice for the sales order no. 17', '17'],
    ['invoice so42', '42'],
  ])('%s asks to invoice order %s', (text, number) => {
    expect(parseSalesRequest(text)).toEqual({ type: 'invoice-order', number });
  });

  it.each(['invoice a sales order', 'create invoice from sales order', 'invoice sales orders'])('%s asks to pick the order to invoice', (text) => {
    expect(parseSalesRequest(text)).toEqual({ type: 'invoice-order' });
  });

  it.each([
    ['confirm SO 42', '42'],
    ['Confirm the sales order SO-00042', 'SO-00042'],
    ['please confirm sales order #7!', '7'],
  ])('%s asks to confirm order %s', (text, number) => {
    expect(parseSalesRequest(text)).toEqual({ type: 'confirm-order', number });
  });

  it.each([
    ['payment status of invoice 42', '42'],
    ['payment history for invoice INV-00042', 'INV-00042'],
    ['payments on the invoice no. 42', '42'],
    ['status of invoice 42?', '42'],
    ['has invoice 42 been paid?', '42'],
    ['is invoice INV-42 paid', 'INV-42'],
    ['invoice 42 payment status', '42'],
    ['invoice 42 payments', '42'],
  ])('%s asks for the payment status of invoice %s', (text, number) => {
    expect(parseSalesRequest(text)).toEqual({ type: 'payment-status', number });
  });

  it('leaves everything else to the assistant, including questions and the document requests the menu already handles', () => {
    for (const text of ['send invoice 42', 'how much did Kumar pay last month?', 'payment status', 'status of invoice', 'invoice Kumar for 5000', 'confirm', 'confirm SO', 'has Kumar paid?', 'invoice 42', 'create an invoice', 'I want to create an invoice for SO 42 and email it', 'hi', '']) {
      expect(parseSalesRequest(text)).toBeNull();
    }
  });
});
