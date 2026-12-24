import { Body, Controller, Post, Req, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiProperty, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { IsEmail, IsString, Length, MaxLength } from 'class-validator';
import type { Request } from 'express';
import { RequireStepUp } from '../../common/auth/step-up';
import { AllowHrAlone } from '../../common/decorators/allow-hr-alone.decorator';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { Public } from '../../common/decorators/public.decorator';
import { SystemAccess } from '../../common/decorators/system-access.decorator';
import { SameOriginGuard } from '../../common/guards/csrf.guard';
import type { RequestUser } from '../../common/types/request-user';
import { EmailChangeService } from './email-change.service';

export class EmailChangeStartDto {
  @ApiProperty({ example: 'new.address@example.com' })
  @IsEmail()
  @MaxLength(254)
  newEmail!: string;
}

export class EmailChangeVerifyDto {
  @ApiProperty()
  @IsString()
  @MaxLength(200)
  ticket!: string;

  @ApiProperty({ example: '123456' })
  @IsString()
  @Length(6, 6)
  code!: string;
}

export class EmailChangeConfirmDto {
  @ApiProperty()
  @IsString()
  @MaxLength(200)
  token!: string;
}

/** Changing your own sign-in email (email plan slice 4b); see EmailChangeService. */
@ApiTags('auth')
@Controller('auth')
export class EmailChangeController {
  constructor(private readonly emailChange: EmailChangeService) {}

  @ApiBearerAuth()
  @RequireStepUp()
  @Throttle({ auth: { ttl: 60_000, limit: 5 } })
  @AllowHrAlone()
  @Post('me/email-change/start')
  @ApiOperation({ summary: 'Start changing the sign-in email: sends a code to the current address' })
  start(@CurrentUser() user: RequestUser, @Body() dto: EmailChangeStartDto) {
    return this.emailChange.start(user.id, dto.newEmail);
  }

  @ApiBearerAuth()
  @Throttle({ auth: { ttl: 60_000, limit: 10 } })
  @AllowHrAlone()
  @Post('me/email-change/verify')
  @ApiOperation({ summary: 'Check the code from the current address: sends a confirmation link to the new address' })
  verify(@CurrentUser() user: RequestUser, @Body() dto: EmailChangeVerifyDto) {
    return this.emailChange.verifyCurrent(user.id, dto.ticket, dto.code);
  }

  @Public()
  @SystemAccess('Confirms an email change from the link in the new inbox, before any sign-in or tenant context')
  @Throttle({ auth: { ttl: 60_000, limit: 10 } })
  @UseGuards(SameOriginGuard)
  @Post('email-change/confirm')
  @ApiOperation({ summary: 'Finish changing the sign-in email from the link sent to the new address' })
  confirm(@Req() req: Request, @Body() dto: EmailChangeConfirmDto) {
    const userAgent = req.headers['user-agent'];
    return this.emailChange.confirm(dto.token, {
      ip: req.ip ?? null,
      userAgent: typeof userAgent === 'string' ? userAgent.slice(0, 512) : null,
    });
  }
}
