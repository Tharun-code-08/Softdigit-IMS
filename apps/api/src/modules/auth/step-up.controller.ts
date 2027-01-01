import { Body, Controller, Get, Post, Req } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { IsOptional, IsString, Length, Matches } from 'class-validator';
import { OnboardingStage } from '@prisma/client';
import type { Request } from 'express';
import { readNativeClient } from '../../common/auth/app-session';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { AllowHrAlone } from '../../common/decorators/allow-hr-alone.decorator';
import { AllowDuringOnboarding } from '../../common/decorators/onboarding-stage.decorator';
import type { RequestUser } from '../../common/types/request-user';
import { StepUpService } from './step-up.service';

const BASE64URL = /^[A-Za-z0-9_-]+$/;

export class StepUpKeyDto {
  /** Ed25519 public key, 32 bytes, base64url. */
  @IsString() @Length(43, 43) @Matches(BASE64URL) publicKey!: string;
}
export class StepUpVerifyDto {
  @IsString() @Length(43, 43) @Matches(BASE64URL) nonce!: string;
  /** Ed25519 signature, 64 bytes, base64url. */
  @IsString() @Length(86, 86) @Matches(BASE64URL) signature!: string;
}
export class StepUpCodeDto {
  @IsString() @Matches(/^\d{6}$/) code!: string;
  /** The emailed code's ticket; without it the code is the authenticator's. */
  @IsOptional() @IsString() @Length(43, 43) @Matches(BASE64URL) ticket?: string;
}

/**
 * Step-up for the phone app (mobile roadmap A10): confirm it's you before a sensitive action. Only
 * phone-app sessions use these; the pass they return goes in `X-Step-Up` for 5 minutes.
 */
@ApiTags('Auth')
@ApiBearerAuth()
@Controller('me/step-up')
export class StepUpController {
  constructor(private readonly stepUp: StepUpService) {}

  private ctx(req: Request) {
    return {
      ip: req.ip ?? null,
      userAgent: (req.headers['user-agent'] as string | undefined) ?? null,
      deviceName: readNativeClient(req.headers).deviceName ?? null,
      headers: req.headers as Record<string, unknown>,
    };
  }

  // Confirming it is you is open during onboarding (not registering a key): closing a workspace asks for it.
  @AllowHrAlone()
  @AllowDuringOnboarding(OnboardingStage.PROFILE, OnboardingStage.PLAN, OnboardingStage.SECURITY)
  @Get()
  @ApiOperation({ summary: 'Phone app: what this phone can use to confirm (its key, an authenticator, an emailed code)' })
  options(@CurrentUser() user: RequestUser) {
    return this.stepUp.options(user);
  }

  @Throttle({ auth: { ttl: 60_000, limit: 10 } })
  @AllowHrAlone()
  @Post('key')
  @ApiOperation({ summary: 'Phone app: register this phone’s key (within 10 minutes of a full sign-in, or with a pass from a code)' })
  registerKey(@CurrentUser() user: RequestUser, @Body() dto: StepUpKeyDto, @Req() req: Request) {
    return this.stepUp.registerKey(user, dto.publicKey, this.ctx(req));
  }

  @Throttle({ auth: { ttl: 60_000, limit: 20 } })
  @AllowHrAlone()
  @AllowDuringOnboarding(OnboardingStage.PROFILE, OnboardingStage.PLAN, OnboardingStage.SECURITY)
  @Post('challenge')
  @ApiOperation({ summary: 'Phone app: a one-time challenge to sign after fingerprint / face / PIN (60 seconds)' })
  challenge(@CurrentUser() user: RequestUser, @Req() req: Request) {
    return this.stepUp.challenge(user, this.ctx(req));
  }

  @Throttle({ auth: { ttl: 60_000, limit: 20 } })
  @AllowHrAlone()
  @AllowDuringOnboarding(OnboardingStage.PROFILE, OnboardingStage.PLAN, OnboardingStage.SECURITY)
  @Post('verify')
  @ApiOperation({ summary: 'Phone app: the signed challenge; returns a 5-minute step-up pass' })
  verify(@CurrentUser() user: RequestUser, @Body() dto: StepUpVerifyDto) {
    return this.stepUp.verify(user, dto.nonce, dto.signature);
  }

  @Throttle({ auth: { ttl: 60_000, limit: 3 } })
  @AllowHrAlone()
  @AllowDuringOnboarding(OnboardingStage.PROFILE, OnboardingStage.PLAN, OnboardingStage.SECURITY)
  @Post('email/start')
  @ApiOperation({ summary: 'Phone app: email a code to confirm (when this phone has no key and two-step is off)' })
  startEmail(@CurrentUser() user: RequestUser, @Req() req: Request) {
    return this.stepUp.startEmailCode(user, this.ctx(req));
  }

  @Throttle({ auth: { ttl: 60_000, limit: 10 } })
  @AllowHrAlone()
  @AllowDuringOnboarding(OnboardingStage.PROFILE, OnboardingStage.PLAN, OnboardingStage.SECURITY)
  @Post('code')
  @ApiOperation({ summary: 'Phone app: confirm with the emailed code (with its ticket) or the authenticator code; returns a 5-minute pass' })
  code(@CurrentUser() user: RequestUser, @Body() dto: StepUpCodeDto) {
    return this.stepUp.verifyCode(user, dto.code, dto.ticket);
  }
}
