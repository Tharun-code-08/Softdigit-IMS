import { parseReceiveRequest } from './receive-request';

describe('parseReceiveRequest', () => {
  it.each([
    ['receive PO 42', '42'],
    ['Receive po-00042', '00042'],
    ['receive goods for PO-00042', '00042'],
    ['receive goods against purchase order 17', '17'],
    ['please receive the goods for PO #17.', '17'],
    ['receive purchase order no. 9', '9'],
  ])('%s is a request for order %s', (text, number) => {
    expect(parseReceiveRequest(text)).toEqual({ number });
  });

  it.each(['receive goods', 'Receive goods!', 'please receive goods'])('%s is a request with no order named', (text) => {
    expect(parseReceiveRequest(text)).toEqual({});
  });

  it('leaves longer sentences to the assistant, including the menu’s own fallback text', () => {
    for (const text of ['I want to receive goods against a purchase order.', 'receive goods from Kumar Traders', 'we received goods for PO 42', 'did we receive PO 42?', 'receive', 'receive PO', 'receive PO 42 and pay it']) {
      expect(parseReceiveRequest(text)).toBeNull();
    }
  });
});
