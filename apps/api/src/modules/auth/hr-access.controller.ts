import { Body, Controller, Get, HttpCode, Post, Req } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import type { Request } from 'express';
import { IDLE_HEADER } from '../../common/auth/hr-door.guard';
import { parseIdleMs } from '../../common/auth/session-policy';
import { AllowHrAlone } from '../../common/decorators/allow-hr-alone.decorator';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import type { RequestUser } from '../../common/types/request-user';
import { MfaChannelDto } from './dto/mfa-phone.dto';
import { MfaSettingsVerifyDto } from './dto/mfa-settings-verify.dto';
import { HrAccessService } from './hr-access.service';

/** Opens and locks the HR pages of this sign-in. Never behind the door itself, or nobody could open it. */
@ApiTags('hr-access')
@ApiBearerAuth()
@Controller('auth/hr-access')
export class HrAccessController {
  constructor(private readonly access: HrAccessService) {}

  @AllowHrAlone()
  @Get()
  @ApiOperation({ summary: 'Whether HR is open for this sign-in, and how to open it; with X-Idle-Ms it also counts as a use' })
  status(@CurrentUser() user: RequestUser, @Req() req: Request) {
    return this.access.status(user, parseIdleMs(req.headers[IDLE_HEADER]));
  }

  @Throttle({ auth: { ttl: 60_000, limit: 5 } })
  @AllowHrAlone()
  @Post('code')
  @HttpCode(200)
  @ApiOperation({ summary: 'Send a code to the mobile number of the account' })
  sendCode(@CurrentUser() user: RequestUser, @Body() dto: MfaChannelDto) {
    return this.access.sendCode(user, dto.channel);
  }

  @Throttle({ auth: { ttl: 60_000, limit: 10 } })
  @AllowHrAlone()
  @Post('confirm')
  @HttpCode(200)
  @ApiOperation({ summary: 'Open HR with a code from the mobile or the authenticator app (30 minutes from the last use; 5 minutes for steps that need a fresh code)' })
  confirm(@CurrentUser() user: RequestUser, @Body() dto: MfaSettingsVerifyDto) {
    return this.access.confirm(user, dto.code, dto.method);
  }

  @AllowHrAlone()
  @Post('lock')
  @HttpCode(200)
  @ApiOperation({ summary: 'Lock HR for this sign-in now' })
  lock(@CurrentUser() user: RequestUser) {
    return this.access.lock(user);
  }
}
