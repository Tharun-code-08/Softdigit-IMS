import { describe, expect, it } from 'vitest';
import { deviceRegistrationBody } from './device-registration';

const phone = { deviceId: 'd-1', platform: 'ANDROID' as const, deviceName: 'Pixel', osVersion: '16' };

describe('deviceRegistrationBody', () => {
  it('registers the phone with its version, with or without a push token', () => {
    expect(deviceRegistrationBody({ ...phone, appVersion: '1.0.0+4' })).toEqual({ ...phone, appVersion: '1.0.0+4' });
    expect(deviceRegistrationBody({ ...phone, appVersion: '1.0.0+4', pushToken: 'ExponentPushToken[x]' })).toEqual({
      ...phone,
      appVersion: '1.0.0+4',
      pushToken: 'ExponentPushToken[x]',
    });
  });

  it('leaves out what it does not have instead of sending it empty', () => {
    const body = deviceRegistrationBody({ ...phone, appVersion: null, pushToken: null });
    expect(body).toEqual(phone);
    expect(body).not.toHaveProperty('pushToken');
    expect(body).not.toHaveProperty('appVersion');
  });
});
