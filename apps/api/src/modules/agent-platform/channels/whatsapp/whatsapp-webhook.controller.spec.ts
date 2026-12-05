import { isPlatformNumber } from './whatsapp-webhook.controller';

describe('isPlatformNumber', () => {
  it('passes events received on the platform number to the assistant', () => {
    expect(isPlatformNumber('111', '111')).toBe(true);
  });

  it('keeps events for a workspace’s own number away from the assistant', () => {
    expect(isPlatformNumber('222', '111')).toBe(false);
    expect(isPlatformNumber('222', '')).toBe(false);
  });

  it('treats an event without a receiving number as the platform’s', () => {
    expect(isPlatformNumber(undefined, '111')).toBe(true);
  });
});
