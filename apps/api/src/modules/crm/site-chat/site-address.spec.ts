import { siteAddress, textOn } from './site-address';

describe('the addresses of a chat box', () => {
  it('keeps the protocol, the host and the port', () => {
    expect(['https://www.Shop.in/contact?x=1', 'shop.in', 'http://shop.in:8080/', 'localhost:5173'].map(siteAddress)).toEqual(['https://www.shop.in', 'https://shop.in', 'http://shop.in:8080', 'https://localhost:5173']);
  });
  it('takes nothing that could say more than an address in a header', () => {
    for (const wrong of ['', '*', 'https://*', 'https://*.shop.in', 'https://shop.in; script-src *', 'https://shop.in https://evil.test', 'javascript:alert(1)', 'https://user:secret@shop.in', 'shop', 'https://shop_.in', '//']) {
      const kept = siteAddress(wrong);
      // Whatever is kept is one plain address; what comes after the host is dropped or refused.
      if (kept !== null) expect([wrong, kept]).toEqual([wrong, 'https://shop.in']);
      expect(kept ?? '').not.toMatch(/[;*\s]/);
    }
    for (const wrong of ['', '*', 'https://*.shop.in', 'https://user:secret@shop.in', 'shop', 'https://shop_.in']) expect([wrong, siteAddress(wrong)]).toEqual([wrong, null]);
  });
  it('chooses a colour of the words that can be read', () => {
    expect(['#1d4ed8', '#000000', '#ffff00', '#ffffff'].map(textOn)).toEqual(['#ffffff', '#ffffff', '#000000', '#000000']);
  });
});
