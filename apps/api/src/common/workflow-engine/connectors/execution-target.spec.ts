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

  it('records nothing for other actions, or for a webhook with no usable destination', () => {
    expect(executionTarget('crm.update', { url: 'https://crm.example.com' })).toEqual({ connection: null, target: null });
    expect(executionTarget('webhook', undefined)).toEqual({ connection: null, target: null });
    expect(executionTarget('webhook', { url: 'not a url' })).toEqual({ connection: null, target: null });
    expect(executionTarget('webhook', { url: 42 })).toEqual({ connection: null, target: null });
  });
});
