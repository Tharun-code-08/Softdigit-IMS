import { Body, Controller, Get, HttpCode, Post, Req, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { IsOptional, IsString, Length, Matches } from 'class-validator';
import type { Request } from 'express';
import { CurrentUser } from '@/common/decorators/current-user.decorator';
import type { RequestUser } from '@/common/types/request-user';
import { PlatformAdminGuard } from '../platform/platform-admin.guard';
import { PlatformStepUpService } from '../auth/platform-step-up.service';

export class PlatformStepUpVerifyDto {
  @IsString() @Matches(/^\d{6}$/) code!: string;
  /** The emailed code's ticket; without it the code is the authenticator's. */
  @IsOptional() @IsString() @Length(43, 43) @Matches(/^[A-Za-z0-9_-]+$/) ticket?: string;
}

/**
 * Control Center step-up (release 13): confirm it's you before a money or account change. The pass these return goes
 * in `X-Platform-Step-Up` for 5 minutes and works only with the sign-in that asked for it.
 */
@ApiTags('platform')
@ApiBearerAuth()
@Controller('platform/step-up')
@UseGuards(PlatformAdminGuard)
export class PlatformStepUpController {
  constructor(private readonly stepUp: PlatformStepUpService) {}

  private ctx(req: Request) {
    return { authorization: req.headers.authorization, ip: req.ip ?? null, userAgent: (req.headers['user-agent'] as string | undefined) ?? null };
  }

  @Get()
  @ApiOperation({ summary: 'What this admin can confirm with: an authenticator app, an emailed code' })
  options(@CurrentUser() admin: RequestUser) {
    return this.stepUp.options(admin);
  }

  @Post('email-code')
  @HttpCode(200)
  @Throttle({ global: { ttl: 10 * 60_000, limit: 5 } })
  @ApiOperation({ summary: 'Email a 6-digit code to this admin, for this sign-in only (10 minutes)' })
  emailCode(@CurrentUser() admin: RequestUser, @Req() req: Request) {
    return this.stepUp.startEmailCode(admin, this.ctx(req));
  }

  @Post('verify')
  @HttpCode(200)
  @Throttle({ global: { ttl: 60_000, limit: 10 } })
  @ApiOperation({ summary: 'A fresh authenticator code, or the emailed code with its ticket: a 5-minute pass for this sign-in' })
  verify(@CurrentUser() admin: RequestUser, @Body() dto: PlatformStepUpVerifyDto, @Req() req: Request) {
    return this.stepUp.verify(admin, dto.code, dto.ticket, this.ctx(req));
  }
}
