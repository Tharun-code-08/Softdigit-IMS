import { BadRequestException, Body, Controller, Delete, Get, Post, Req, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import type { Request } from 'express';
import { readNativeClient } from '../../common/auth/app-session';
import { RequireStepUp } from '../../common/auth/step-up';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { NativeOrCsrfGuard } from '../../common/guards/csrf.guard';
import type { RequestContextRequest } from '../../common/types/request-context';
import type { RequestUser } from '../../common/types/request-user';
import { PhoneStartDto, PhoneVerifyDto } from './dto/phone-code.dto';
import { PhoneNumberService } from './phone-number.service';
import { AuthenticatedOnly } from '../../common/decorators/authenticated-only.decorator';

/** The signed-in person's own mobile number (mobile roadmap A3). */
@ApiTags('Auth')
@ApiBearerAuth()
@AuthenticatedOnly('The caller\'s own mobile number')
@Controller('me/phone')
export class PhoneNumberController {
  constructor(private readonly phones: PhoneNumberService) {}

  private requestCtx(req: Request) {
    const native = readNativeClient(req.headers);
    return {
      ip: req.ip ?? null,
      userAgent: (req.headers['user-agent'] as string | undefined) ?? null,
      deviceId: native.deviceId,
      deviceName: native.deviceName ?? null,
      requestId: (req as unknown as RequestContextRequest).requestId,
    };
  }

  /** Changing or removing a number needs a step-up pass, which only the phone app can get (A11). */
  private phoneAppOnly(user: RequestUser) {
    if (!user.appDeviceId) throw new BadRequestException('Changing your mobile number works in the SoftdigitIMS phone app.');
  }

  @Get()
  @ApiOperation({ summary: 'The account mobile number (masked) and whether one can be added' })
  status(@CurrentUser() user: RequestUser) {
    return this.phones.status(user.id);
  }

  @UseGuards(NativeOrCsrfGuard)
  @Throttle({ auth: { ttl: 60_000, limit: 5 } })
  @Post('start')
  @ApiOperation({ summary: 'Send a code to a number to add it to the account; returns a ticket' })
  start(@CurrentUser() user: RequestUser, @Body() dto: PhoneStartDto, @Req() req: Request) {
    const ctx = this.requestCtx(req);
    return this.phones.start(user, dto.phone, { deviceId: ctx.deviceId, ip: ctx.ip });
  }

  @UseGuards(NativeOrCsrfGuard)
  @Throttle({ auth: { ttl: 60_000, limit: 10 } })
  @Post('verify')
  @ApiOperation({ summary: 'Add the number with the code that was sent to it' })
  verify(@CurrentUser() user: RequestUser, @Body() dto: PhoneVerifyDto, @Req() req: Request) {
    return this.phones.verify(user, dto.ticket, dto.code, this.requestCtx(req));
  }

  @UseGuards(NativeOrCsrfGuard)
  @RequireStepUp()
  @Throttle({ auth: { ttl: 60_000, limit: 5 } })
  @Post('change/start')
  @ApiOperation({ summary: 'Phone app: change the account number (step-up); a code goes to the new number' })
  startChange(@CurrentUser() user: RequestUser, @Body() dto: PhoneStartDto, @Req() req: Request) {
    this.phoneAppOnly(user);
    const ctx = this.requestCtx(req);
    return this.phones.startChange(user, dto.phone, { deviceId: ctx.deviceId, ip: ctx.ip });
  }

  @UseGuards(NativeOrCsrfGuard)
  @Throttle({ auth: { ttl: 60_000, limit: 10 } })
  @Post('change/verify')
  @ApiOperation({ summary: 'Phone app: the code from the new number; replaces the number (moves it from another account, which is told)' })
  verifyChange(@CurrentUser() user: RequestUser, @Body() dto: PhoneVerifyDto, @Req() req: Request) {
    this.phoneAppOnly(user);
    return this.phones.verifyChange(user, dto.ticket, dto.code, this.requestCtx(req));
  }

  @UseGuards(NativeOrCsrfGuard)
  @RequireStepUp()
  @Throttle({ auth: { ttl: 60_000, limit: 5 } })
  @Delete()
  @ApiOperation({ summary: 'Phone app: remove the account number (step-up); it can no longer sign in' })
  remove(@CurrentUser() user: RequestUser, @Req() req: Request) {
    this.phoneAppOnly(user);
    return this.phones.remove(user, this.requestCtx(req));
  }
}
