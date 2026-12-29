import { Body, Controller, Get, HttpCode, Post } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { AllowHrAlone } from '../../common/decorators/allow-hr-alone.decorator';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import type { RequestUser } from '../../common/types/request-user';
import { MfaChannelDto } from './dto/mfa-phone.dto';
import { MfaSettingsVerifyDto } from './dto/mfa-settings-verify.dto';
import { HrAccessService } from './hr-access.service';

/** The code for steps on the HR pages that need a fresh one. Never behind the door itself, or nobody could type it. */
@ApiTags('hr-access')
@ApiBearerAuth()
@Controller('auth/hr-access')
export class HrAccessController {
  constructor(private readonly access: HrAccessService) {}

  @AllowHrAlone()
  @Get()
  @ApiOperation({ summary: 'Whether HR is open for this sign-in, and how to type a code' })
  status(@CurrentUser() user: RequestUser) {
    return this.access.status(user);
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
  @ApiOperation({ summary: 'A code from the mobile or the authenticator app, for steps that need a fresh one (5 minutes)' })
  confirm(@CurrentUser() user: RequestUser, @Body() dto: MfaSettingsVerifyDto) {
    return this.access.confirm(user, dto.code, dto.method);
  }
}
