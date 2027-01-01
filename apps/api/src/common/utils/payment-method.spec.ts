import { RequestContextStore } from '../context/request-context';
import { assertPaymentMethodFromPhone } from './payment-method';

describe('a payment method from the phone app', () => {
  const as = (client: string | null, method?: string) => () =>
    RequestContextStore.run({ requestId: 'r', client }, () => assertPaymentMethodFromPhone(method));

  it('is required of the phone app only', () => {
    expect(as('mobile-app')).toThrow('Choose how it was paid.');
    expect(as('mobile-app', '  ')).toThrow('Choose how it was paid.');
    expect(as('mobile-app', 'CASH')).not.toThrow();
    expect(as(null)).not.toThrow();
    expect(as('hr-app')).not.toThrow();
    expect(() => assertPaymentMethodFromPhone(undefined)).not.toThrow();
  });
});
