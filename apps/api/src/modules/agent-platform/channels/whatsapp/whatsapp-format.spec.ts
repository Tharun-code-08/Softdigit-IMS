import { toWhatsAppText } from './whatsapp-format';

describe('toWhatsAppText', () => {
  it('turns Markdown marks into the ones WhatsApp shows', () => {
    expect(toWhatsAppText('- PO-1 – **One Time Supplier**, ₹10')).toBe('- PO-1 – *One Time Supplier*, ₹10');
    expect(toWhatsAppText('## Stock\n__note__ and ***very***')).toBe('*Stock*\n_note_ and *very*');
    expect(toWhatsAppText('See [the order](https://app.example.com/po/1)')).toBe('See the order (https://app.example.com/po/1)');
  });

  it('leaves ordinary text, and what is already right, alone', () => {
    const text = '*Bold* and _italic_: 2 ** 3, a__b__c, SKU__9 and 5 * 4 * 2';
    expect(toWhatsAppText(text)).toBe(text);
  });
});
