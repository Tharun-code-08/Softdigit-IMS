import { Body, Controller, Get, Post, Req, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import type { Request } from 'express';
import { readNativeClient } from '../../common/auth/app-session';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { NativeOrCsrfGuard } from '../../common/guards/csrf.guard';
import type { RequestContextRequest } from '../../common/types/request-context';
import type { RequestUser } from '../../common/types/request-user';
import { PhoneStartDto, PhoneVerifyDto } from './dto/phone-code.dto';
import { PhoneNumberService } from './phone-number.service';

/** The signed-in person's own mobile number (mobile roadmap A3). */
@ApiTags('Auth')
@ApiBearerAuth()
@Controller('me/phone')
export class PhoneNumberController {
  constructor(private readonly phones: PhoneNumberService) {}

  private requestCtx(req: Request) {
    const native = readNativeClient(req.headers);
    return {
      ip: req.ip ?? null,
      userAgent: (req.headers['user-agent'] as string | undefined) ?? null,
      deviceId: native.deviceId,
      requestId: (req as unknown as RequestContextRequest).requestId,
    };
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
}
