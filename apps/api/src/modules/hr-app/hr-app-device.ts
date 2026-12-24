import { BadRequestException } from '@nestjs/common';
import { HR_APP_CLIENT, readNativeClient } from '../../common/auth/app-session';
import { readAppVersion } from '../../common/auth/app-version';
import type { RequestUser } from '../../common/types/request-user';
import type { PhoneDevice } from '../staff-logins/staff-phones.service';

/** The phone the access token was given to. A token used with other headers, or from the website, is not the HR app. */
export function deviceOf(user: RequestUser, headers: Record<string, string | string[] | undefined>): PhoneDevice {
  const app = readNativeClient(headers);
  if (app.client !== HR_APP_CLIENT || !app.deviceId || app.deviceId !== user.appDeviceId) throw new BadRequestException('This works in the HR app.');
  return { deviceId: app.deviceId, name: app.deviceName, appVersion: readAppVersion(headers) };
}
