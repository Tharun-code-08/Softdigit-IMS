/**
 * The body of `POST /devices/register`. The server refuses fields it does not know, so this is the
 * whole list. Pure, tested in device-registration.test.ts.
 */
export type DeviceRegistrationBody = {
  deviceId: string;
  platform: 'ANDROID' | 'IOS';
  deviceName: string;
  osVersion: string;
  /** "1.0.0+123". */
  appVersion?: string;
  pushToken?: string;
};

export function deviceRegistrationBody(input: {
  deviceId: string;
  platform: 'ANDROID' | 'IOS';
  deviceName: string;
  osVersion: string;
  appVersion: string | null;
  pushToken?: string | null;
}): DeviceRegistrationBody {
  const { appVersion, pushToken, ...rest } = input;
  // Left out rather than sent empty: the server then keeps a token it already has.
  return { ...rest, ...(appVersion ? { appVersion } : {}), ...(pushToken ? { pushToken } : {}) };
}
