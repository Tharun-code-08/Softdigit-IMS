import { Controller, Get, Header, Headers, Query, Res } from '@nestjs/common';
import { ApiOperation, ApiQuery, ApiTags } from '@nestjs/swagger';
import type { Response } from 'express';
import { readAppVersion } from '../../common/auth/app-version';
import { Public } from '../../common/decorators/public.decorator';
import { phoneOffFor } from './phone-switches';
import { PlatformReleasesService } from './platform-releases.service';

/**
 * The lowest phone and desktop app versions the platform still serves (release 12). Public: an app asks before
 * sign-in. Below the minimum, the app asks the person to update. No minimum set: every version is null.
 * `phoneOff` names the sections of the phone app that are switched off for the version asking.
 */
@ApiTags('app')
@Controller('app/minimum-version')
export class AppVersionsController {
  constructor(private readonly releases: PlatformReleasesService) {}

  @Public()
  @Get()
  @Header('Cache-Control', 'private, max-age=60')
  @ApiOperation({ summary: 'Minimum supported app version for Android, iOS and desktop (x.y.z, or null), and the phone app sections switched off' })
  @ApiQuery({ name: 'version', required: false, description: 'The phone app version asking; without it, X-App-Version' })
  async minimum(
    @Query('version') version: string | undefined,
    @Headers() headers: Record<string, string | string[] | undefined>,
    @Res({ passthrough: true }) res: Response,
  ) {
    res.vary('X-App-Version');
    const { min, switches } = await this.releases.phoneRules();
    // The "+" before a build number arrives as a space when the query did not encode it.
    const asked = typeof version === 'string' && version ? version.trim().replace(/ /g, '+') : headers['x-app-version'];
    return { ...min, phoneOff: phoneOffFor(switches, readAppVersion({ 'x-app-version': asked })) };
  }
}
