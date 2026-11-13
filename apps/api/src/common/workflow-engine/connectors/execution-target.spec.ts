import { executionTarget } from './execution-target';

describe('executionTarget', () => {
  it('records a URL without its query string or user info', () => {
    expect(executionTarget('webhook', { url: 'https://user:pw@hooks.example.com:8443/in/v2?token=abc#frag' })).toEqual({
      connection: null,
      target: 'https://hooks.example.com:8443/in/v2',
    });
  });

  it('records a connection by name, with the path but not its query string', () => {
    expect(executionTarget('webhook', { connection: 'erp', path: '/orders?sig=abc' })).toEqual({ connection: 'erp', target: '/orders' });
    expect(executionTarget('webhook', { connection: 'erp' })).toEqual({ connection: 'erp', target: null });
  });

  it("records an adapter sync's connection, and for Shopify stock its location, never a tax map", () => {
    expect(executionTarget('shopify.inventory.sync', { connection: 'shop', locationId: 'gid://shopify/Location/7' })).toEqual({ connection: 'shop', target: 'gid://shopify/Location/7' });
    expect(executionTarget('woocommerce.invoice.sync', { connection: 'woo' })).toEqual({ connection: 'woo', target: null });
    expect(executionTarget('zoho.invoice.sync', { connection: 'books', taxes: { 'intra:18': '9001' } })).toEqual({ connection: 'books', target: null });
  });

  it("records an email's mail server and who it is to, never its text", () => {
    expect(executionTarget('smtp.send', { connection: 'mail', to: 'accounts@example.com, owner@example.com', subject: 'Overdue', text: 'Balance 41.50' })).toEqual({
      connection: 'mail',
      target: 'accounts@example.com, owner@example.com',
    });
  });

  it('records nothing for other actions, or for a webhook with no usable destination', () => {
    expect(executionTarget('crm.update', { url: 'https://crm.example.com' })).toEqual({ connection: null, target: null });
    expect(executionTarget('webhook', undefined)).toEqual({ connection: null, target: null });
    expect(executionTarget('webhook', { url: 'not a url' })).toEqual({ connection: null, target: null });
    expect(executionTarget('webhook', { url: 42 })).toEqual({ connection: null, target: null });
  });
});
