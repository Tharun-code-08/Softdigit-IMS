import { CanActivate, ExecutionContext, HttpException, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PlatformReleasesService } from '../../modules/platform-notifications/platform-releases.service';
import { HR_APP_CLIENT, MOBILE_APP_CLIENT, readNativeClient } from '../auth/app-session';
import { hrAppMinVersion, isOlderVersion, isReadableVersion, readAppVersion, readPhonePlatform } from '../auth/app-version';
import { SIGN_OUT_PATH } from './company-suspension.guard';

export const APP_TOO_OLD = 'APP_TOO_OLD';
const UPGRADE_REQUIRED = 426;
/** The phone asks here which version it needs, so it is never refused there. */
const MINIMUM_VERSION_PATH = /^\/api\/v1\/app\/minimum-version\/?$/;
/** Signing out with a run-out access token renews it first, so the other phone app is not refused there either. */
const RENEWAL_PATH = /^\/api\/v1\/auth\/mobile\/refresh\/?$/;

type AppRequest = { headers: Record<string, string | string[] | undefined>; path?: string };

const tooOld = (minVersion: string) =>
  new HttpException(
    { statusCode: UPGRADE_REQUIRED, code: APP_TOO_OLD, message: 'This version of the app is too old. Update the app to go on.', details: { minVersion } },
    UPGRADE_REQUIRED,
  );

/**
 * A phone app below its minimum version is told to update, on every address but sign-out. Runs before authentication, so
 * an app whose sign-in has ended hears it too.
 * - HR app: HR_APP_MIN_VERSION. Without the setting, or with a version that cannot be read, nothing is refused.
 * - The other phone app (`mobile-app`): the minimum the platform admin set for Android or iOS. Without one nothing is
 *   refused; with one, a build that sends no readable version is too old as well. Renewing the sign-in is let through
 *   too, so that "Sign out" on the update screen reaches the server.
 */
@Injectable()
export class AppVersionGuard implements CanActivate {
  constructor(
    private readonly config: ConfigService,
    private readonly releases: PlatformReleasesService,
  ) {}

  canActivate(context: ExecutionContext): boolean | Promise<boolean> {
    if (context.getType() !== 'http') return true;
    const req = context.switchToHttp().getRequest<AppRequest>();
    const { client } = readNativeClient(req.headers);
    if (client === HR_APP_CLIENT) return this.hrApp(req);
    return client === MOBILE_APP_CLIENT ? this.mobileApp(req) : true;
  }

  private hrApp(req: AppRequest): boolean {
    const minVersion = hrAppMinVersion(this.config);
    if (!minVersion || !isOlderVersion(readAppVersion(req.headers), minVersion)) return true;
    if (SIGN_OUT_PATH.test(req.path ?? '')) return true;
    throw tooOld(minVersion);
  }

  private async mobileApp(req: AppRequest): Promise<boolean> {
    const path = req.path ?? '';
    if (SIGN_OUT_PATH.test(path) || MINIMUM_VERSION_PATH.test(path) || RENEWAL_PATH.test(path)) return true;
    const minVersion = (await this.releases.phoneRules()).min[readPhonePlatform(req.headers)];
    if (!minVersion) return true;
    const version = readAppVersion(req.headers);
    if (isReadableVersion(version) && !isOlderVersion(version, minVersion)) return true;
    throw tooOld(minVersion);
  }
}
