import { AllowHrAlone } from '../../common/decorators/allow-hr-alone.decorator';
import { Body, Controller, Get, Headers, HttpStatus, Param, Put, Res } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import type { Response } from 'express';
import { MOBILE_APP_CLIENT, readNativeClient } from '../../common/auth/app-session';
import { readAppVersion } from '../../common/auth/app-version';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import type { RequestUser } from '../../common/types/request-user';
import { MeConfigService } from './me-config.service';
import { CustomFieldsPassthrough } from '../../common/config/custom-field-values';
import { phoneOffFor } from '../platform-notifications/phone-switches';
import { PlatformReleasesService } from '../platform-notifications/platform-releases.service';

@ApiTags('me')
@CustomFieldsPassthrough()
@Controller('me')
export class MeConfigController {
  constructor(
    private readonly meConfig: MeConfigService,
    private readonly releases: PlatformReleasesService,
  ) {}

  @AllowHrAlone()
  @Get('config')
  @ApiOperation({ summary: "The current user's modules, sidebar and preferences; supports If-None-Match" })
  async config(
    @CurrentUser() user: RequestUser,
    @Headers('if-none-match') ifNoneMatch: string | undefined,
    @Headers() headers: Record<string, string | string[] | undefined>,
    @Res({ passthrough: true }) res: Response,
  ) {
    const version = this.phoneVersion(headers);
    const { body, etag } =
      version === null
        ? await this.meConfig.build(user)
        : await this.meConfig.build(user, await this.phoneOff(version), await this.meConfig.planSummary(user), await this.meConfig.mayChangeLogins(user), await this.meConfig.gstPortal(user));
    res.setHeader('ETag', etag);
    res.setHeader('Cache-Control', 'private, no-cache');
    if (ifNoneMatch?.split(',').some((tag) => tag.trim().replace(/^W\//, '') === etag)) {
      res.status(HttpStatus.NOT_MODIFIED);
      return undefined;
    }
    return body;
  }

  /**
   * The version of the phone app that asks; null for everyone else, whose answer gets no phone fields. A build that names
   * no version gets none either: installed builds of that kind compare the whole answer to tell whether a queued document
   * still fits, so a new field would turn their queued documents into conflicts.
   */
  private phoneVersion(headers: Record<string, string | string[] | undefined>): string | null {
    const version = readAppVersion(headers);
    return version !== null && readNativeClient(headers).client === MOBILE_APP_CLIENT ? version : null;
  }

  /** The sections switched off for this build of the phone app. */
  private async phoneOff(version: string) {
    const { switches } = await this.releases.phoneRules();
    return phoneOffFor(switches, version);
  }

  @AllowHrAlone()
  @Put('preferences/:scope')
  @ApiOperation({ summary: "Replace the current user's preferences for one scope (module key or 'sidebar')" })
  setPreferences(
    @CurrentUser() user: RequestUser,
    @Param('scope') scope: string,
    // Validated by the strict zod schema in UserPreferenceService, not class-validator.
    @Body() prefs: Record<string, unknown>,
  ) {
    return this.meConfig.setPreferences(user, scope, prefs);
  }
}
