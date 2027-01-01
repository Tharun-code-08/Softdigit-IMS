import { withoutRequestContent } from './sentry';

describe('what Sentry gets', () => {
  it('never holds what somebody sent', () => {
    const event = { message: 'x', request: { method: 'PATCH', url: '/api/v1/employees/1', data: '{"bankAccountNumber":"123456789012"}', cookies: { a: 'b' }, query_string: 'token=1' } };
    expect(withoutRequestContent(event)).toEqual({ message: 'x', request: { method: 'PATCH', url: '/api/v1/employees/1' } });
    expect(withoutRequestContent({ message: 'no request' } as { message: string; request?: object })).toEqual({ message: 'no request' });
  });

  it('cuts the query off the address and off the page it was asked from', () => {
    const event = { request: { url: 'https://x.test/api/v1/customers?search=Ravi', headers: { Referer: 'https://x.test/delete-account?token=abc', 'user-agent': 'phone' } } };
    expect(withoutRequestContent(event).request).toEqual({ url: 'https://x.test/api/v1/customers', headers: { Referer: 'https://x.test/delete-account', 'user-agent': 'phone' } });
  });
});
