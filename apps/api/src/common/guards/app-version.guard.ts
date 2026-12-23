import { CanActivate, ExecutionContext, HttpException, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { HR_APP_CLIENT, readNativeClient } from '../auth/app-session';
import { hrAppMinVersion, isOlderVersion, readAppVersion } from '../auth/app-version';
import { SIGN_OUT_PATH } from './company-suspension.guard';

export const APP_TOO_OLD = 'APP_TOO_OLD';
const UPGRADE_REQUIRED = 426;

/**
 * An HR app below HR_APP_MIN_VERSION is told to update, on every address but sign-out. Runs before authentication, so an
 * app whose sign-in has ended hears it too. Without the setting, or with a version that cannot be read, nothing is refused.
 */
@Injectable()
export class AppVersionGuard implements CanActivate {
  constructor(private readonly config: ConfigService) {}

  canActivate(context: ExecutionContext): boolean {
    if (context.getType() !== 'http') return true;
    const minVersion = hrAppMinVersion(this.config);
    if (!minVersion) return true;
    const req = context.switchToHttp().getRequest<{ headers: Record<string, string | string[] | undefined>; path?: string }>();
    if (readNativeClient(req.headers).client !== HR_APP_CLIENT || !isOlderVersion(readAppVersion(req.headers), minVersion)) return true;
    if (SIGN_OUT_PATH.test(req.path ?? '')) return true;
    throw new HttpException(
      { statusCode: UPGRADE_REQUIRED, code: APP_TOO_OLD, message: 'This version of the app is too old. Update the app to go on.', details: { minVersion } },
      UPGRADE_REQUIRED,
    );
  }
}
